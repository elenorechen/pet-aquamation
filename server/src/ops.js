/* 營運資料的唯一一份：資料存在 Durable Object 的 SQLite，所有修改都排隊經過這裡，不會互相蓋掉。
   負責：前端同步、員工登入、身分綁定、LINE 訊息處理、推播佇列（失敗重試）、定時排程。 */
import { DurableObject } from 'cloudflare:workers';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createEngine } from './engine.gen.js';
import { LineClient, text, card, post, link } from './line.js';
import { staffEvent, ownerEvent } from './bot.js';
import { backupNow, dailyBackup, backupList, backupFile, restore } from './backup.js';

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // 不含容易看錯的 I O 0 1
const code6 = () => [...randomBytes(6)].map(b => ALPHA[b % 32]).join('');
const token = () => randomBytes(32).toString('base64url');
const sha = s => createHash('sha256').update(s).digest('hex');
const same = (a, b) => { const x = Buffer.from(sha(a)), y = Buffer.from(sha(b)); return timingSafeEqual(x, y); };
const MIN = 60000, DAY = 864e5;
const STAFF_KEYS = /^(cases|staffMsgs)\/[\w-]{1,40}$|^sent\/.{1,200}$|^~counters$/s;                 // 每位員工都能改
// 管理資料 → 需要的權限（任一個符合即可）；權限表本身只有店長和管理員能改
const BOSS_KEYS = [
  [/^(leaveReqs|punches|punchLog)\/[\w-]{1,40}$|^~(minCover|oncallRoles|rostered|shifts)$/s, ['roster']],
  [/^(roster|oncall|oncallPending)\/.{1,60}$/s, ['roster', 'staff']],   // 新增員工、離職時也會動到班表
  [/^~(plans|addons)$/, ['price']],
  [/^~(staff|hospitals|resources|freezerSlots|escalateMin)$/, ['staff']],
];

export class Ops extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => this.init());
  }
  all(q, ...a) { return this.sql.exec(q, ...a).toArray(); }
  one(q, ...a) { return this.all(q, ...a)[0]; }
  meta(k, v) { if (v === undefined) return this.one('SELECT v FROM meta WHERE k=?', k)?.v; this.sql.exec('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, String(v)); return v; }

  init() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS docs(seq INTEGER PRIMARY KEY AUTOINCREMENT, k TEXT UNIQUE NOT NULL, v TEXT, rev INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS blobs(id TEXT PRIMARY KEY, type TEXT, data BLOB);
      CREATE TABLE IF NOT EXISTS links(uid TEXT, kind TEXT, ref TEXT, name TEXT, at INTEGER, blocked INTEGER DEFAULT 0, PRIMARY KEY(uid, kind));
      CREATE TABLE IF NOT EXISTS codes(code TEXT PRIMARY KEY, kind TEXT, ref TEXT, exp INTEGER);
      CREATE TABLE IF NOT EXISTS pending(uid TEXT PRIMARY KEY, v TEXT, exp INTEGER);
      CREATE TABLE IF NOT EXISTS tries(uid TEXT PRIMARY KEY, n INTEGER, exp INTEGER);
      CREATE TABLE IF NOT EXISTS tokens(h TEXT PRIMARY KEY, kind TEXT, code TEXT, staff TEXT, exp INTEGER);
      CREATE TABLE IF NOT EXISTS sessions(h TEXT PRIMARY KEY, staff TEXT, exp INTEGER);
      CREATE TABLE IF NOT EXISTS seen(id TEXT PRIMARY KEY, at INTEGER);
      CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY, acct TEXT, uid TEXT, body TEXT, retry TEXT, tries INTEGER DEFAULT 0, next INTEGER, status TEXT, err TEXT, at INTEGER);`);
    if (!this.meta('key')) this.meta('key', token());
    this.E = createEngine();
    this.rev = +(this.meta('rev') || 0);
    this.reload();
    if (!this.meta('born')) this.meta('born', this.docs.size ? 1 : Date.now());   // 資料庫建立的時間；比備份還新，代表原本的資料庫已經沒了
    if (this.docs.size) { this.E.ensureRosterState(); this.E.ensureCaseState(); this.commit(true); }   // 更新程式後，舊資料補上新欄位
    if (!this.docs.size) {
      const E = this.E; E.seed();
      if (this.env.SEED !== 'demo') {   // 正式使用：只留一位店長、預設方案與設備，沒有任何案件
        const S = E.S; Object.assign(S, { cases: [], staff: [{ id: 'u1', name: '店長', role: '店長', days: [1, 2, 3, 4, 5] }], hospitals: [], counters: { case: {}, invoice: 10000000 }, noDemo: true });
      }
      E.ensureNotifyState(); E.ensureRosterState(); E.ensureCaseState();
      if (this.env.SEED === 'demo') { E.seedStaffMsgs(); E.S.noDemo = true; }
      this.commit(true);
    }
  }
  /** 從資料庫重新組出整份狀態（啟動、同步後、或處理到一半出錯時） */
  reload() {
    this.docs = new Map(); this.dead = new Map();
    this.all('SELECT k,v,rev FROM docs ORDER BY seq').forEach(r => r.v === null ? this.dead.set(r.k, r.rev) : this.docs.set(r.k, { v: r.v, rev: r.rev }));
    this.rebuild(); this.refreshLinks();
  }
  rebuild() {
    if (!this.docs.size) return;
    const E = this.E; E.S = E.joinState([...this.docs].map(([k, d]) => [k, d.v]));
    E.S.actorId = null; E.S.jobs = JSON.parse(this.meta('jobs') || '{}');
    E.ensureNotifyState();
  }
  refreshLinks() {
    const l = this.all('SELECT kind,ref FROM links WHERE blocked=0');
    this.E.LIVE = { owner: new Set(l.filter(x => x.kind === 'owner').map(x => x.ref)), staff: new Set(l.filter(x => x.kind === 'staff').map(x => x.ref)) };
  }
  linksOut() { return { owner: [...this.E.LIVE.owner], staff: [...this.E.LIVE.staff] }; }

  /** 把這次處理改到的部分寫進資料庫，並把要推播的訊息排進佇列 */
  commit(silent = false) {
    const cur = this.E.splitState(this.E.S), set = [], del = [];
    cur.forEach((v, k) => { if (this.docs.get(k)?.v !== v) set.push([k, v]); });
    this.docs.forEach((d, k) => { if (!cur.has(k)) del.push(k); });
    this.write(set, del, silent);
    this.meta('jobs', JSON.stringify(this.E.S.jobs || {}));
  }
  write(set, del, silent = false) {
    if (!set.length && !del.length) return;
    const rev = this.rev + 1;
    this.ctx.storage.transactionSync(() => {
      set.forEach(([k, v]) => this.sql.exec('INSERT INTO docs(k,v,rev) VALUES(?,?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, rev=excluded.rev', k, v, rev));
      del.forEach(k => this.sql.exec('UPDATE docs SET v=NULL, rev=? WHERE k=?', rev, k));
      this.meta('rev', rev);
      set.forEach(([k, v]) => this.enqueue(k, v, silent));
    });
    set.forEach(([k, v]) => { this.docs.set(k, { v, rev }); this.dead.delete(k); });
    del.forEach(k => { this.docs.delete(k); this.dead.set(k, rev); });
    this.rev = rev;
  }

  /* ---------- 推播佇列 ---------- */
  enqueue(k, v, silent) {
    const add = (id, acct, ref, build, at) => {
      if (this.one('SELECT 1 x FROM outbox WHERE id=?', id)) return;
      const old = Date.parse(at + ':00+08:00') < Date.now() - DAY, uid = this.uidOf(acct, ref);
      const st = silent || old ? 'skip' : 'wait';
      this.sql.exec('INSERT INTO outbox(id,acct,uid,body,retry,next,status,at) VALUES(?,?,?,?,?,?,?,?)', id, acct, uid || '', st === 'wait' && uid ? JSON.stringify(build()) : '', randomUUID(), Date.now(), st, Date.now());
    };
    if (k.startsWith('staffMsgs/')) { const m = JSON.parse(v); if (m.via === 'line') add('m:' + m.id, 'staff', m.to, () => [this.staffCard(m)], m.at); }
    if (k.startsWith('cases/')) { const c = JSON.parse(v); (c.notices || []).forEach(n => { if (n.id && !n.noLine) add('n:' + n.id, 'owner', this.E.normPhone(c.customer.phone), () => this.ownerMsg(c, n), n.at); }); }
  }
  uidOf(kind, ref) { return this.one('SELECT uid FROM links WHERE kind=? AND ref=? AND blocked=0 ORDER BY at DESC', kind, ref)?.uid; }
  staffCard(m, qr) {
    const E = this.E, url = this.origin(), c = m.caseId && E.getCase(m.caseId), b = [];
    m.actions.forEach(a => { if (E.QUICK[a]) b.push(post(E.QUICK[a].label, `quick:${m.id}:${a}`)); });
    if (m.needAck && !m.ackAt && !m.voidAt) b.push(post('收到', `ack:${m.id}`));
    if (url && c) b.push(link('開啟案件', `${url}/#/case/${c.id}`));
    if (url && m.actions.includes('roster')) b.push(link('到排班處理', `${url}/#/roster`));
    if (url && m.actions.includes('inbox')) b.push(link('看全部通知', `${url}/#/line`));
    return card({ title: m.title, body: m.body, buttons: b, color: ['alert', 'escalate'].includes(m.kind) ? '#b3372f' : undefined, qr });
  }
  ownerMsg(c, n) {
    const url = this.origin(), out = [];
    if (url) (n.photos || []).slice(0, 4).forEach(id => { const u = this.photoUrl(url, c.photos.find(p => p.id === id)?.src); if (u) out.push({ type: 'image', originalContentUrl: u, previewImageUrl: u }); });
    out.push(n.act === 'bone' ? card({ body: n.msg, color: '#8a6748', buttons: [post('確認無誤', 'boneok:' + c.id), post('我想再確認', 'boneq:' + c.id)] }) : text(n.msg));
    return out;
  }
  async flush() {
    if (this.flushing) return; this.flushing = true;
    try {
      for (let i = 0; i < 200; i++) {
        const o = this.one("SELECT * FROM outbox WHERE status='wait' AND next<=? ORDER BY next LIMIT 1", Date.now()); if (!o) break;
        const tk = this.env[o.acct === 'staff' ? 'STAFF_ACCESS_TOKEN' : 'OWNER_ACCESS_TOKEN'];
        if (!o.uid) { this.settle(o, o.acct === 'staff' ? '還沒連結 LINE' : '飼主還沒連結 LINE'); continue; }
        if (!tk) { this.settle(o, 'LINE 帳號還沒設定'); continue; }
        let r; try { r = await new LineClient(tk, this.env.LINE_API).push(o.uid, JSON.parse(o.body), o.retry); } catch { r = { status: 0, body: {} }; }
        if (r.ok || r.status === 409) { this.settle(o, null); continue; }   // 409＝同一個重試鍵先前已經收下了
        const msg = r.body?.message || '', quota = r.status === 429 && /monthly/i.test(msg);
        if ((r.status === 0 || r.status >= 500 || (r.status === 429 && !quota)) && o.tries < 5) { this.sql.exec('UPDATE outbox SET tries=tries+1, next=?, err=? WHERE id=?', Date.now() + MIN * 2 ** o.tries, `${r.status} ${msg}`, o.id); continue; }
        this.settle(o, quota ? '本月 LINE 額度已用完' : r.status ? `LINE 拒收（${r.status}）` : '連不上 LINE');
      }
    } finally { this.flushing = false; }
    const nx = this.one("SELECT min(next) t FROM outbox WHERE status='wait'")?.t;
    if (nx) await this.ctx.storage.setAlarm(Math.max(nx, Date.now() + 1000));
  }
  /** 送出結果寫回訊息：沒送到的飼主通知會變成「要改用電話告知」 */
  settle(o, err) {
    this.sql.exec('UPDATE outbox SET status=?, err=?, body=? WHERE id=?', err ? 'fail' : 'ok', err, '', o.id);
    if (!err) return;
    const S = this.E.S, id = o.id.slice(2);
    if (o.id[0] === 'm') { const m = S.staffMsgs.find(x => x.id === id); if (m) m.lineErr = err; }
    else for (const c of S.cases) { const n = c.notices.find(x => x.id === id); if (n) { n.noLine = true; n.err = err; this.E.addLog(c, `LINE 通知沒有送到（${err}），請改用電話告知`, '系統'); break; } }
    this.commit();
  }
  async alarm() { await this.flush(); }

  /* ---------- 網址與照片 ---------- */
  origin() { return (this.env.PUBLIC_URL || this.meta('origin') || '').replace(/\/$/, ''); }
  sign(id, exp) { return createHmac('sha256', this.meta('key')).update(`${id}.${exp}`).digest('base64url').slice(0, 32); }
  photoUrl(url, src) { const id = src?.match(/^\/blob\/([0-9a-f]{64})$/)?.[1]; if (!id || !url.startsWith('https:')) return null; const exp = Math.floor((Date.now() + 60 * DAY) / 1000); return `${url}/m/${id}?e=${exp}&s=${this.sign(id, exp)}`; }
  stashPhotos(json) {
    return json.replace(/"data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)"/g, (m, t, b) => {
      const buf = Buffer.from(b, 'base64'); if (!buf.length) return m;
      const id = createHash('sha256').update(buf).digest('hex');
      this.sql.exec('INSERT OR IGNORE INTO blobs(id,type,data) VALUES(?,?,?)', id, 'image/' + t, buf);
      return `"/blob/${id}"`;
    });
  }
  blob(id, sess, signed) {
    const ok = signed ? +signed.e * 1000 > Date.now() && same(this.sign(id, signed.e), signed.s || '') : !!this.auth(sess);
    const r = ok && this.one('SELECT type,data FROM blobs WHERE id=?', id);
    return r ? { type: r.type, data: r.data } : null;
  }

  /* ---------- 身分綁定 ---------- */
  linkRef(kind, uid) { return this.one('SELECT ref FROM links WHERE uid=? AND kind=?', uid, kind)?.ref; }
  setBlocked(kind, uid, b) { this.sql.exec('UPDATE links SET blocked=? WHERE uid=? AND kind=?', b ? 1 : 0, uid, kind); this.refreshLinks(); }
  putLink(kind, uid, ref) {
    if (kind === 'staff') this.sql.exec("DELETE FROM links WHERE kind='staff' AND ref=?", ref);   // 一位員工只綁一支 LINE；換手機帳號時舊的失效
    this.sql.exec('INSERT INTO links(uid,kind,ref,at,blocked) VALUES(?,?,?,?,0) ON CONFLICT(uid,kind) DO UPDATE SET ref=excluded.ref, at=excluded.at, blocked=0', uid, kind, ref, Date.now());
    this.refreshLinks();
  }
  /** 10 分鐘內猜錯 5 次就先擋下 */
  limited(uid) { const t = this.one('SELECT n,exp FROM tries WHERE uid=?', uid); return t && t.exp > Date.now() && t.n >= 5; }
  miss(uid) { this.sql.exec('INSERT INTO tries(uid,n,exp) VALUES(?,1,?) ON CONFLICT(uid) DO UPDATE SET n=CASE WHEN exp<? THEN 1 ELSE n+1 END, exp=CASE WHEN exp<? THEN excluded.exp ELSE exp END', uid, Date.now() + 10 * MIN, Date.now(), Date.now()); }
  useCode(uid, kind, code) {
    if (this.limited(uid)) return { err: '輸入錯誤太多次，請 10 分鐘後再試' };
    const r = this.one('SELECT ref FROM codes WHERE code=? AND kind=? AND exp>?', code, kind, Date.now());
    if (!r) { this.miss(uid); return { err: '連結碼不對或已過期，請再拿一組新的' }; }
    this.sql.exec('DELETE FROM codes WHERE code=?', code);
    return { ok: true, ref: r.ref };
  }
  bindStaff(uid, t) {
    const E = this.E, su = this.env.SETUP_CODE, raw = t.replace(/^(綁定|連結)\s*/, '');
    if (su && su.length >= 12 && raw.length >= 12) {
      if (this.limited(uid)) return { err: '輸入錯誤太多次，請 10 分鐘後再試' };
      const boss = E.S.staff.find(s => s.role === '店長' && E.isActive(s));   // 用過就失效；店長換 LINE 帳號進不來時，換一組新的 SETUP_CODE 就能重綁
      if (boss && this.meta('setup') !== sha(su) && same(raw, su)) { this.endSessions(boss.id); this.putLink('staff', uid, boss.id); this.meta('setup', sha(su)); return { ok: true, ref: boss.id }; }
      this.miss(uid);
    }
    const c = raw.trim().toUpperCase(); if (!/^[A-HJ-NP-Z2-9]{6}$/.test(c)) return null;
    const r = this.useCode(uid, 'staff', c);
    if (!r.ok) return r;
    if (!E.isActive(E.staff(r.ref))) return { err: '這個帳號已經停用，請找店長' };
    this.putLink('staff', uid, r.ref); return r;
  }
  bindOwner(uid, code) { const r = this.useCode(uid, 'owner', code); if (r.ok) this.putLink('owner', uid, r.ref); return r; }
  setPending(uid, v, min) { this.sql.exec('INSERT INTO pending(uid,v,exp) VALUES(?,?,?) ON CONFLICT(uid) DO UPDATE SET v=excluded.v, exp=excluded.exp', uid, v, Date.now() + min * MIN); }
  peekPending(uid) { return this.one('SELECT v FROM pending WHERE uid=? AND exp>?', uid, Date.now())?.v; }
  takePending(uid) { const v = this.peekPending(uid); this.sql.exec('DELETE FROM pending WHERE uid=?', uid); return v; }

  /* ---------- 登入 ---------- */
  auth(sess) {
    if (!sess) return null;
    const r = this.one('SELECT staff FROM sessions WHERE h=? AND exp>?', sha(sess), Date.now()), st = r && this.E.staff(r.staff);
    return st && this.E.isActive(st) ? st : null;
  }
  newSession(sid) { const t = token(); this.sql.exec('INSERT INTO sessions(h,staff,exp) VALUES(?,?,?)', sha(t), sid, Date.now() + 30 * DAY); return t; }
  endSessions(sid) { this.sql.exec('DELETE FROM sessions WHERE staff=?', sid); this.sql.exec('DELETE FROM tokens WHERE staff=?', sid); }
  loginLink(sid) { const u = this.origin(); if (!u) return null; const t = token(); this.sql.exec("INSERT INTO tokens(h,kind,staff,exp) VALUES(?,'link',?,?)", sha(t), sid, Date.now() + 10 * MIN); return `${u}/#/login/${t}`; }
  startPair() {
    if (this.one("SELECT count(*) n FROM tokens WHERE kind='pair' AND exp>?", Date.now()).n > 200) return { status: 429 };
    const t = token(), code = code6(); this.sql.exec("INSERT INTO tokens(h,kind,code,exp) VALUES(?,'pair',?,?)", sha(t), code, Date.now() + 10 * MIN); return { secret: t, code };
  }
  approvePair(code, sid) { const r = this.one("SELECT h FROM tokens WHERE kind='pair' AND code=? AND staff IS NULL AND exp>?", code, Date.now()); if (r) this.sql.exec('UPDATE tokens SET staff=? WHERE h=?', sid, r.h); return !!r; }
  login(t) {
    const r = this.one('SELECT kind,staff FROM tokens WHERE h=? AND exp>?', sha(String(t)), Date.now());
    if (!r) return { status: 401 }; if (!r.staff) return { wait: true };
    this.sql.exec('DELETE FROM tokens WHERE h=?', sha(String(t)));
    return this.E.isActive(this.E.staff(r.staff)) ? { session: this.newSession(r.staff) } : { status: 401 };
  }
  logout(sess) { if (sess) this.sql.exec('DELETE FROM sessions WHERE h=?', sha(sess)); }

  /* ---------- 前端同步 ---------- */
  since(rev, skip = new Set()) {
    const out = []; this.docs.forEach((d, k) => { if (d.rev > rev && !skip.has(k)) out.push([k, d.v, d.rev]); });
    this.dead.forEach((r, k) => { if (r > rev) out.push([k, null, r]); }); return out;
  }
  state(sess, rev = 0) {
    const me = this.auth(sess); if (!me) return { status: 401 };
    return { me: me.id, rev: this.rev, docs: this.since(rev), links: this.linksOut() };
  }
  sync(sess, { rev = 0, changes = [] }) {
    const me = this.auth(sess); if (!me) return { status: 401 };
    if (!Array.isArray(changes) || changes.length > 5000) return { status: 400 };
    const set = [], del = [], redo = new Set(), conflict = [];
    for (const ch of changes) {
      const { k, base, v } = ch || {}; if (typeof k !== 'string' || (v !== null && typeof v !== 'string')) return { status: 400 };
      if ((this.docs.get(k)?.rev ?? this.dead.get(k) ?? 0) !== base) { conflict.push(k); continue; }
      let nv = null; if (v !== null) { try { nv = JSON.parse(v); } catch { return { status: 400 }; } }
      const i = k.indexOf('/'); if (nv && i > 0 && /^(cases|staffMsgs|leaveReqs|punches|punchLog)$/.test(k.slice(0, i)) && nv.id !== k.slice(i + 1)) return { status: 400 };
      const why = this.deny(me, k, nv); if (why) return { status: 403, why };
      if (v === null) del.push(k); else { const s = this.stashPhotos(v); if (s !== v) redo.add(k); set.push([k, s]); }
    }
    if (conflict.length) return { conflict, rev: this.rev, docs: [...this.since(rev), ...conflict.filter(k => (this.docs.get(k)?.rev ?? this.dead.get(k) ?? 0) <= rev).map(k => [k, this.docs.get(k)?.v ?? null, this.docs.get(k)?.rev ?? this.dead.get(k) ?? 0])], links: this.linksOut() };
    if (set.length || del.length) { this.write(set, del); this.rebuild(); this.ctx.waitUntil(this.flush()); }
    const mine = new Set([...set.map(x => x[0]), ...del].filter(k => !redo.has(k)));
    return { rev: this.rev, docs: this.since(rev, mine), links: this.linksOut() };
  }
  /** 後端再檢查一次權限，不只靠畫面把按鈕藏起來 */
  deny(me, k, nv) {
    const E = this.E, may = p => E.mayRole(me.role, p), no = p => `「${E.PERMS[p].name}」只有${E.permRoles(p).join('、')}可以操作`;
    if (k === '~perms') return !E.isAdmin(me) ? '只有店長和管理員可以調整權限' : nv && typeof nv === 'object' && Object.entries(nv).every(([p, l]) => E.PERMS[p] && Array.isArray(l) && l.includes('店長')) ? null : '權限設定的格式不對';
    const need = BOSS_KEYS.find(([re]) => re.test(k))?.[1];
    if (need) {
      if (!need.some(may)) return no(need[0]);
      if (k === '~staff') {
        if (!Array.isArray(nv) || !nv.some(s => s.role === '店長' && !s.leftAt)) return '至少要保留一位店長';
        const adm = l => JSON.stringify(l.filter(s => E.ADMIN_ROLES.includes(s.role)));   // 沒有管理職的人不能新增、修改或停用管理職
        if (!E.isAdmin(me) && adm(nv) !== adm(E.S.staff)) return '只有店長和管理員可以調整管理職';
      }
      return nv === null && k[0] === '~' ? '不能刪除這項資料' : null;
    }
    if (!STAFF_KEYS.test(k)) return '不能修改這項資料';
    if (!k.startsWith('cases/')) return nv === null && !k.startsWith('sent/') ? '不能刪除這項資料' : null;
    const old = this.docs.has(k) ? JSON.parse(this.docs.get(k).v) : null;
    if (nv === null) return old?.status !== 'lead' ? '已建檔的案件不能刪除' : may('delLead') ? null : no('delLead');
    const o = old || { payments: [], invoices: [] }, j = JSON.stringify;
    if (j(nv.cancel ?? null) !== j(o.cancel ?? null) || nv.payments.filter(p => p.refund).length !== o.payments.filter(p => p.refund).length) { if (!may('refund')) return no('refund'); }
    else if ((j(nv.payments) !== j(o.payments) || j(nv.invoices) !== j(o.invoices)) && !may('pay')) return no('pay');
    if (o.status === 'closed' && nv.status !== 'closed') return may('reopen') ? null : no('reopen');
    const paidOf = c => j([c.share?.paidAt, c.share?.paidById, c.sharePaid?.paidAt]);
    if (o.status === 'closed' && paidOf(o) !== paidOf(nv) && !may('payout')) return no('payout');
    // 退回階段、把已完成的步驟改回未完成、儀式階段以外變更方案
    const at = E.stageIdx(o.status), done = c => [c.pickup?.doneAt, c.freezer?.inAt, c.groom?.doneAt, c.ceremony?.doneAt, c.aqua?.startedAt, c.aqua?.doneAt, c.bone?.confirmedAt, c.sign?.at], was = done(o), now = nv.status === 'cancelled' ? was : done(nv);
    if (at > 0 && nv.status !== 'cancelled' && (E.stageIdx(nv.status) < at || was.some((x, i) => x && !now[i]) || (nv.planId !== o.planId && ['s2', 's4', 's5'].includes(o.status))) && !may('back')) return no('back');
    return null;
  }

  /* ---------- 連結碼與 LINE 狀態 ---------- */
  async makeCode(sess, kind, id) {
    const me = this.auth(sess); if (!me) return { status: 401 };
    let ref, exp;
    if (kind === 'staff') { const no = this.staffLinkNo(me, id, '產生員工的連結碼'); if (no) return no; if (!this.E.isActive(this.E.staff(id))) return { status: 400 }; ref = id; exp = DAY; }
    else { const c = this.E.getCase(id); ref = c && this.E.normPhone(c.customer.phone); if (!ref || ref.length < 8) return { status: 400, why: '請先填好飼主電話' }; kind = 'owner'; exp = 7 * DAY; }
    this.sql.exec('DELETE FROM codes WHERE kind=? AND ref=?', kind, ref);
    const code = code6(); this.sql.exec('INSERT INTO codes(code,kind,ref,exp) VALUES(?,?,?,?)', code, kind, ref, Date.now() + exp);
    const bid = (await this.account(kind)).basicId;
    return { code, days: exp / DAY, add: bid ? `https://line.me/R/ti/p/${encodeURIComponent(bid)}` : null, basicId: bid };
  }
  /** 員工的 LINE 連結等於登入權：要有員工管理權限；管理職的連結只有管理職能動，避免借別人的身分登入 */
  staffLinkNo(me, id, what) { const E = this.E; return me && E.mayRole(me.role, 'staff') && (E.isAdmin(me) || !E.isAdmin(E.staff(id))) ? null : { status: 403, why: `你的職務不能${what}` }; }
  unlink(sess, kind, ref) { const me = this.auth(sess), no = this.staffLinkNo(me, ref, '解除連結'); if (no) return no; this.sql.exec('DELETE FROM links WHERE kind=? AND ref=?', kind, ref); if (kind === 'staff') this.endSessions(ref); this.refreshLinks(); return { links: this.linksOut() }; }
  async account(acct) {
    const tk = this.env[acct === 'staff' ? 'STAFF_ACCESS_TOKEN' : 'OWNER_ACCESS_TOKEN']; if (!tk) return { set: false };
    const hit = (this.acc ??= {})[acct]; if (hit && hit.at > Date.now() - 5 * MIN) return hit;
    const L = new LineClient(tk, this.env.LINE_API), g = async p => { try { const r = await L.get(p); return r.ok ? r.body : null; } catch { return null; } };
    const [info, q, u] = await Promise.all([g('/v2/bot/info'), g('/v2/bot/message/quota'), g('/v2/bot/message/quota/consumption')]);
    return this.acc[acct] = { set: true, ok: !!info, at: Date.now(), name: info?.displayName, basicId: info?.basicId, quota: q?.type === 'limited' ? q.value : null, used: u?.totalUsage ?? null };
  }
  async lineStatus(sess) {
    const me = this.auth(sess); if (!me) return { status: 401 }; if (!this.E.isAdmin(me)) return {};
    const fails = this.all("SELECT acct,err,count(*) n FROM outbox WHERE status='fail' AND at>? GROUP BY acct,err", Date.now() - 7 * DAY);
    const [staff, owner] = await Promise.all([this.account('staff'), this.account('owner')]);
    return { staff, owner, fails, wait: this.one("SELECT count(*) n FROM outbox WHERE status='wait'").n };
  }

  /* ---------- 備份 ---------- */
  bkNo(sess) { const me = this.auth(sess); return !me ? { status: 401 } : this.E.isAdmin(me) ? null : { status: 403, why: '只有店長和管理員可以管理備份' }; }
  async backups(sess) { return this.bkNo(sess) || backupList(this); }
  async backupFile(sess, k) { return this.bkNo(sess) ? null : backupFile(this, k); }
  async backupDo(sess, { act, k }) {
    const no = this.bkNo(sess); if (no) return no;
    if (act === 'restore') return restore(this, String(k), this.auth(sess).name);
    if (act !== 'now') return { status: 400 };
    if (!this.env.BACKUP) return { status: 400, why: '備份空間還沒設定' };
    if (this.backing) return { status: 409, why: '正在備份，請等一下再試' };
    this.backing = true;
    try { return { ok: true, ...await backupNow(this, 'manual') }; } catch (e) { console.error('backup', e.stack); return { status: 400, why: '備份沒有成功，請稍後再試' }; } finally { this.backing = false; }
  }

  /* ---------- LINE 事件與排程 ---------- */
  async handle(acct, events, origin) {
    if (origin?.startsWith('https:') && !this.env.PUBLIC_URL && this.meta('origin') !== origin) this.meta('origin', origin);
    const replies = [];
    for (const ev of events) {
      if (ev.source?.type !== 'user' || ev.mode === 'standby') continue;   // 只處理一對一；群組不回應
      if (ev.webhookEventId) { if (this.one('SELECT 1 x FROM seen WHERE id=?', ev.webhookEventId)) continue; this.sql.exec('INSERT INTO seen(id,at) VALUES(?,?)', ev.webhookEventId, Date.now()); }
      let out;
      try { out = (acct === 'staff' ? staffEvent : ownerEvent)(this, ev); this.commit(); }
      catch (e) { console.error('event', acct, ev.type, e.stack); this.reload(); out = acct === 'staff' ? [text('系統剛才沒有處理成功，請再試一次；還是不行請找店長')] : null; }
      if (out?.length && ev.replyToken) replies.push([ev.replyToken, out.slice(0, 5)]);
    }
    this.ctx.waitUntil((async () => {
      const L = new LineClient(this.env[acct === 'staff' ? 'STAFF_ACCESS_TOKEN' : 'OWNER_ACCESS_TOKEN'], this.env.LINE_API);
      for (const [tk, msgs] of replies) { try { const r = await L.reply(tk, msgs); if (!r.ok) console.error('reply', acct, r.status, JSON.stringify(r.body)); } catch (e) { console.error('reply', acct, e.message); } }
      await this.flush();
    })());
  }
  async tick() {
    const E = this.E, run = k => { try { E.runJob(k); this.commit(); } catch (e) { console.error('job', k, e.stack); this.reload(); } };
    try { E.ensureRosterMonths(); this.commit(); } catch (e) { console.error('roster', e.stack); this.reload(); }
    ['remind', 'overdue', 'escalate', 'attendance'].forEach(run);
    if (+E.nowDT().slice(11, 13) >= 20) run('digest');
    const now = Date.now();
    ['codes', 'pending', 'tries', 'tokens', 'sessions'].forEach(t => this.sql.exec(`DELETE FROM ${t} WHERE exp<?`, now));
    this.sql.exec('DELETE FROM seen WHERE at<?', now - 3 * DAY);
    await this.flush();
    await dailyBackup(this); await this.flush();
  }
}
