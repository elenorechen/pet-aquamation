/* 備份與還原：每天把整份資料存到另一個儲存空間（R2，綁定名稱 BACKUP），跟營運資料庫分開。
   - daily／manual／before：保留 35 天；monthly：每月第一份，保留約 12 個月。照片以內容雜湊存一份，不會重複，也不會刪
   - 不含登入狀態、連結碼、簽章金鑰
   這裡的 o 是 Ops（營運資料的 Durable Object） */
import { gzipSync, gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const DAY = 864e5, HOUR = 36e5, KEEP = 35 * DAY, KEEP_MONTH = 370 * DAY, LATE = 30 * HOUR, PHOTOS = 200;
export const KEY = /^(daily|monthly|manual|before)\/[\w-]{7,40}\.json\.gz$/;
const taipei = ms => new Date(ms + 8 * HOUR).toISOString();
const stamp = ms => taipei(ms).slice(0, 19).replace(/:/g, '');
const info = o => JSON.parse(o.meta('backup') || '{}');
const note = (o, x) => o.meta('backup', JSON.stringify({ ...info(o), ...x }));

/** 目前整份資料（同步組好，內容是同一個時間點） */
export function snapshot(o, now) {
  const docs = [...o.docs].map(([k, d]) => [k, d.v]), photos = new Set();
  docs.forEach(([, v]) => { for (const m of v.matchAll(/\/blob\/([0-9a-f]{64})/g)) photos.add(m[1]); });
  return { app: 'pet-aquamation', v: 1, at: now, rev: o.rev, docs, links: o.all('SELECT uid,kind,ref,name,at,blocked FROM links'), photos: [...photos] };
}
async function put(o, key, snap) {
  const body = gzipSync(JSON.stringify(snap)), n = p => snap.docs.filter(d => d[0].startsWith(p)).length;
  // 帶上雜湊，R2 收到的內容不一樣就會拒收
  await o.env.BACKUP.put(key, body, { sha256: createHash('sha256').update(body).digest('hex'), httpMetadata: { contentType: 'application/gzip' }, customMetadata: { at: String(snap.at), cases: String(n('cases/')), photos: String(snap.photos.length) } });
  return { key, at: snap.at, size: body.length };
}
async function list(o, prefix) {
  const out = []; let cursor;
  do { const r = await o.env.BACKUP.list({ prefix, cursor, include: ['customMetadata'] }); out.push(...r.objects); cursor = r.truncated ? r.cursor : null; } while (cursor);
  return out;
}
/** 補上備份空間裡還沒有的照片；一次最多 PHOTOS 張，回傳還剩幾張 */
async function putPhotos(o) {
  const have = new Set((await list(o, 'photo/')).map(x => x.key.slice(6))), need = o.all('SELECT id FROM blobs').map(r => r.id).filter(id => !have.has(id)), now = need.slice(0, PHOTOS);
  for (let i = 0; i < now.length; i += 5) await Promise.all(now.slice(i, i + 5).map(id => { const b = o.one('SELECT type,data FROM blobs WHERE id=?', id); return o.env.BACKUP.put('photo/' + id, b.data, { sha256: id, httpMetadata: { contentType: b.type } }); }));
  return need.length - now.length;
}
async function prune(o, now) {
  for (const [p, keep, min] of [['daily/', KEEP, 7], ['manual/', KEEP, 0], ['before/', KEEP, 0], ['monthly/', KEEP_MONTH, 6]]) {
    const l = (await list(o, p)).map(x => ({ key: x.key, at: +x.customMetadata?.at || +x.uploaded })).sort((a, b) => b.at - a.at);
    const old = l.slice(min).filter(x => x.at < now - keep).map(x => x.key); if (old.length) await o.env.BACKUP.delete(old);
  }
}
/** 立即備份一份。kind：daily｜manual｜before */
export async function backupNow(o, kind, now = Date.now()) {
  const snap = snapshot(o, now), r = await put(o, `${kind}/${stamp(now)}.json.gz`, snap);
  const left = await putPhotos(o);
  note(o, { at: now, left, err: null });
  return { ...r, left, rev: snap.rev };
}
/** 排程每 10 分鐘呼叫：每天凌晨 3 點後做一份；失敗下一輪再試，超過 30 小時沒有成功就通知管理職 */
export async function dailyBackup(o, now = Date.now()) {
  if (!o.env.BACKUP || o.backing) return;
  const day = taipei(now).slice(0, 10), i = info(o);
  o.backing = true;
  try {
    if (i.day !== day && +taipei(now).slice(11, 13) >= 3) {
      const snap = snapshot(o, now); await put(o, `daily/${stamp(now)}.json.gz`, snap);
      const m = `monthly/${day.slice(0, 7)}.json.gz`; if (!await o.env.BACKUP.head(m)) await put(o, m, snap);
      note(o, { day, at: now, left: 1, err: null });
      await prune(o, now);
    }
    if (info(o).left) note(o, { left: await putPhotos(o) });
  } catch (e) { console.error('backup', e.stack); note(o, { err: String(e.message).slice(0, 200), errAt: now }); }
  finally { o.backing = false; }
  if (!i.since) note(o, { since: now });   // 從沒備份成功過時，從第一次嘗試開始算
  const x = info(o), last = x.at || x.since;
  if (x.err && now - last > LATE) {
    const E = o.E; for (const m of E.managers()) E.staffNotify(m.id, { kind: 'alert', title: '自動備份沒有成功', body: `最後一次成功：${x.at ? taipei(x.at).slice(0, 16).replace('T', ' ') : '還沒有'}\n請聯絡系統人員處理`, needAck: false, key: `backup:${day}:${m.id}` });
    o.commit();
  }
}
export async function backupList(o) {
  if (!o.env.BACKUP) return { set: false };
  const all = (await Promise.all(['daily/', 'manual/', 'before/', 'monthly/'].map(p => list(o, p)))).flat();
  const { at, err, errAt, left, restored } = info(o);
  return { set: true, at, err, errAt, left, restored, photos: o.one('SELECT count(*) n FROM blobs').n, items: all.map(x => ({ k: x.key, at: +x.customMetadata?.at || +x.uploaded, size: x.size, cases: +x.customMetadata?.cases || 0 })).sort((a, b) => b.at - a.at) };
}
export async function backupFile(o, k) { const r = KEY.test(k) && o.env.BACKUP && await o.env.BACKUP.get(k); return r ? await r.arrayBuffer() : null; }

/** 還原後要放回去的內容。一般情況（同一個資料庫）：
 *  - 員工名單和權限維持現在的樣子：離職或調職的人不會因為還原又拿回權限，也不會把自己鎖在外面
 *  - 編號取大的，不會重複；「已通知過」的紀錄保留，不會重複通知
 *  fresh＝資料庫是備份之後才新建的（原本的整個沒了），就完全照備份 */
export function merge(cur, docs, fresh) {
  const to = new Map(docs); if (fresh) return to;
  const J = (m, k, d) => m.has(k) ? JSON.parse(m.get(k)) : d;
  for (const k of ['~staff', '~perms']) if (cur.has(k)) to.set(k, cur.get(k));
  const top = (a, b) => { const r = { ...a }; for (const [k, v] of Object.entries(b)) r[k] = v && typeof v === 'object' ? top(r[k] || {}, v) : Math.max(r[k] || 0, v); return r; };
  if (cur.has('~counters')) to.set('~counters', JSON.stringify(top(J(to, '~counters', {}), J(cur, '~counters', {}))));
  cur.forEach((v, k) => { if (k.startsWith('sent/') && !to.has(k)) to.set(k, v); });
  return to;
}
export async function restore(o, k, by, now = Date.now()) {
  if (!o.env.BACKUP) return { status: 400, why: '備份空間還沒設定' };
  if (o.backing) return { status: 409, why: '正在備份，請等一下再試' };
  o.backing = true;
  try {
    const buf = await backupFile(o, k); if (!buf) return { status: 404, why: '找不到這份備份' };
    let b; try { b = JSON.parse(gunzipSync(Buffer.from(buf)).toString('utf8')); } catch { return { status: 400, why: '這份備份讀不出來，資料沒有變動' }; }
    if (b.app !== 'pet-aquamation' || b.v !== 1 || !Array.isArray(b.docs) || !b.docs.some(d => d[0] === '~staff')) return { status: 400, why: '這份備份的格式不對，資料沒有變動' };
    let lost = 0;
    for (const id of b.photos) if (!o.one('SELECT 1 x FROM blobs WHERE id=?', id)) {
      const p = await o.env.BACKUP.get('photo/' + id); if (!p) { lost++; continue; }
      o.sql.exec('INSERT OR IGNORE INTO blobs(id,type,data) VALUES(?,?,?)', id, p.httpMetadata?.contentType || 'image/jpeg', await p.arrayBuffer());
    }
    // 先把現在的樣子存一份，反悔時可以再還原回來；存的期間有人改資料就重存
    let before; for (let i = 0; ; i++) { before = await backupNow(o, 'before', now + i * 1000); if (before.rev === o.rev) break; if (i >= 4) return { status: 409, why: '一直有人在修改資料，請稍後再試' }; }
    const fresh = +o.meta('born') > b.at, cur = new Map([...o.docs].map(([x, d]) => [x, d.v])), to = merge(cur, b.docs, fresh);
    o.write([...to].filter(([x, v]) => cur.get(x) !== v), [...cur.keys()].filter(x => !to.has(x)), true);   // true：還原出來的舊通知不會再傳 LINE
    // 全新的資料庫：員工編號的意思變了，LINE 連結改用備份裡的，所有裝置重新登入；換了手機的店長（備份裡沒有的 LINE）接到店長帳號
    const mine = fresh ? o.all("SELECT uid FROM links WHERE kind='staff' AND blocked=0").map(x => x.uid) : [];
    if (fresh) {
      for (const t of ['links', 'sessions', 'tokens', 'codes']) o.sql.exec(`DELETE FROM ${t}`);
      for (const l of b.links) o.sql.exec('INSERT OR IGNORE INTO links(uid,kind,ref,name,at,blocked) VALUES(?,?,?,?,?,?)', l.uid, l.kind, l.ref, l.name, l.at, l.blocked);
      o.meta('born', 1);
    }
    o.reload(); o.E.ensureRosterState(); o.E.ensureCaseState(); o.commit(true);
    const boss = o.E.S.staff.find(s => s.role === '店長' && o.E.isActive(s));
    for (const uid of mine) if (boss && !o.linkRef('staff', uid)) o.putLink('staff', uid, boss.id);
    note(o, { restored: { at: now, by, from: b.at } });
    return { ok: true, from: b.at, before: before.key, lost, relogin: fresh };
  } catch (e) { console.error('restore', e.stack); return { status: 500, why: '還原沒有完成，請重新整理後確認資料' }; }
  finally { o.backing = false; }
}
