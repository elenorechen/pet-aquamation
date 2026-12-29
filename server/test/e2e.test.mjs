// 啟動真的 Worker（wrangler dev），LINE 換成本機的假伺服器，從 webhook 一路測到推播
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), PORT = 8797, LP = 8798, W = `http://127.0.0.1:${PORT}`, dir = mkdtempSync(join(tmpdir(), 'aqua-'));
const VARS = { SEED: 'demo', STAFF_CHANNEL_SECRET: 'test-staff-secret', STAFF_ACCESS_TOKEN: 'test-staff-token', OWNER_CHANNEL_SECRET: 'test-owner-secret', OWNER_ACCESS_TOKEN: 'test-owner-token', SETUP_CODE: 'test-setup-code-1', LINE_API: `http://127.0.0.1:${LP}`, PUBLIC_URL: 'https://aqua.test', STORE_LAT: '25.0330', STORE_LNG: '121.5654' };
const sent = []; let proc, line, failNext = [];
const wait = async (f, ms = 8000) => { const t = Date.now(); for (;;) { const r = await f(); if (r) return r; if (Date.now() - t > ms) throw new Error('timeout: ' + f); await new Promise(r => setTimeout(r, 80)); } };

before(async () => {
  line = http.createServer((q, s) => { let b = ''; q.on('data', d => b += d); q.on('end', () => {
    const go = (c, o) => { s.writeHead(c, { 'Content-Type': 'application/json' }); s.end(JSON.stringify(o)); };
    if (q.url === '/v2/bot/info') return go(200, { displayName: '測試帳號', basicId: '@000test' });
    if (q.url.endsWith('/quota')) return go(200, { type: 'limited', value: 200 });
    if (q.url.endsWith('/consumption')) return go(200, { totalUsage: 7 });
    const rec = { url: q.url, auth: q.headers.authorization, retry: q.headers['x-line-retry-key'], ...JSON.parse(b || '{}') };
    if (q.url.endsWith('/push') && failNext.length) { const f = failNext.shift(); rec.failed = f[0]; sent.push(rec); return go(...f); }
    sent.push(rec); go(200, { sentMessages: [] });
  }); }).listen(LP, '127.0.0.1');
  proc = spawn(process.execPath, [join(root, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--port', PORT, '--ip', '127.0.0.1', '--persist-to', dir, '--test-scheduled', '--show-interactive-dev-session=false', ...Object.entries(VARS).flatMap(([k, v]) => ['--var', `${k}:${v}`])], { cwd: root, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
  proc.log = ''; proc.stdout.on('data', d => proc.log += d); proc.stderr.on('data', d => proc.log += d);
  await wait(async () => { if (proc.exitCode !== null) throw new Error(proc.log); try { return (await fetch(W + '/line/staff')).status === 405; } catch { return false; } }, 60000).catch(e => { throw new Error(e.message + '\n' + proc.log); });
}, { timeout: 70000 });
after(async () => { proc?.kill(); line?.close(); await new Promise(r => setTimeout(r, 800)); try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows 檔案還沒放開 */ } });

const hook = (acct, events, secret) => { const body = JSON.stringify({ destination: 'x', events }); return fetch(`${W}/line/${acct}`, { method: 'POST', body, headers: { 'x-line-signature': createHmac('sha256', secret || VARS[acct.toUpperCase() + '_CHANNEL_SECRET']).update(body).digest('base64') } }); };
const mkEv = (uid, x) => ({ mode: 'active', timestamp: Date.now(), source: { type: 'user', userId: uid }, webhookEventId: randomUUID(), deliveryContext: { isRedelivery: false }, replyToken: randomUUID(), ...x });
const ask = async (acct, uid, x) => { const ev = mkEv(uid, typeof x === 'string' ? { type: 'message', message: { type: 'text', id: '1', text: x } } : x); assert.equal((await hook(acct, [ev])).status, 200); return (await wait(() => sent.find(s => s.replyToken === ev.replyToken))).messages; };
const txt = ms => ms.map(m => m.text || m.altText).join('\n');
const client = () => { let ck = ''; const c = async (p, b) => { const r = await fetch(W + p, { method: b ? 'POST' : 'GET', headers: { Cookie: ck, ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b && JSON.stringify(b) }); const sc = r.headers.get('set-cookie'); if (sc) ck = sc.split(';')[0]; return Object.assign(await r.json(), { http: r.status }); }; return c; };
const login = async uid => { const m = await ask('staff', uid, '登入'), u = m[0].contents.footer.contents[0].action.uri; const c = client(), r = await c('/api/login', { token: u.split('/login/')[1] }); assert.ok(r.ok); return c; };
const doc = (st, f) => st.docs.filter(d => d[1]).map(d => ({ k: d[0], rev: d[2], v: JSON.parse(d[1]) })).find(f);
const push = (n = sent.length) => ({ after: f => wait(() => sent.slice(n).find(s => s.url.endsWith('/push') && f(s))) });
let boss, drv, bossC, drvC;

test('簽章不對、沒有簽章都拒絕', async () => {
  assert.equal((await hook('staff', [], 'wrong')).status, 401);
  assert.equal((await fetch(W + '/line/staff', { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await hook('staff', [])).status, 200);   // LINE 後台按「驗證」時會送空的 events
});
test('沒登入拿不到任何資料', async () => {
  const c = client(); assert.equal((await c('/api/state')).http, 401); assert.equal((await c('/api/sync', { rev: 0, changes: [] })).http, 401);
  assert.equal((await fetch(`${W}/blob/${'a'.repeat(64)}`)).status, 404);
});
test('店長用一次性密碼綁定，第二個人不能再用', async () => {
  boss = 'U' + 'b'.repeat(32); assert.match(txt(await ask('staff', boss, '你好')), /還沒有綁定/);
  assert.match(txt(await ask('staff', boss, VARS.SETUP_CODE)), /綁定完成，鄭店長/);
  assert.match(txt(await ask('staff', 'U' + 'x'.repeat(32), VARS.SETUP_CODE)), /還沒有綁定/);
  bossC = await login(boss);
});
test('登入連結只能用一次；電腦用登入碼', async () => {
  const u = (await ask('staff', boss, '登入'))[0].contents.footer.contents[0].action.uri.split('/login/')[1];
  assert.ok((await client()('/api/login', { token: u })).ok); assert.equal((await client()('/api/login', { token: u })).http, 401);
  const pc = client(), p = await pc('/api/pair', {}); assert.ok((await pc('/api/login', { token: p.secret })).wait);
  assert.match(txt(await ask('staff', boss, '登入 ' + p.code)), /電腦已登入/);
  assert.ok((await pc('/api/login', { token: p.secret })).ok); assert.equal((await pc('/api/state')).me, 'u9');
});
test('員工綁定：店長產生連結碼，只能用一次；猜太多次會擋', async () => {
  const r = await bossC('/api/code', { kind: 'staff', id: 'u2' }); assert.equal(r.code.length, 6); assert.match(r.add, /line\.me/);
  drv = 'U' + 'd'.repeat(32); assert.match(txt(await ask('staff', drv, r.code.toLowerCase())), /綁定完成，陳志明/);
  assert.match(txt(await ask('staff', 'U' + 'e'.repeat(32), r.code)), /不對或已過期/);
  const g = 'U' + 'f'.repeat(32); for (let i = 0; i < 5; i++) await ask('staff', g, 'AAAAA' + 'ABCDE'[i]);
  assert.match(txt(await ask('staff', g, 'AAAAAF')), /太多次/);
  drvC = await login(drv); assert.equal((await drvC('/api/code', { kind: 'staff', id: 'u3' })).http, 403);
});
test('查行程與待辦用回覆，不推播', async () => {
  const n = sent.length; assert.match(txt(await ask('staff', drv, '今天')), /今日行程/); assert.match(txt(await ask('staff', drv, '明天')), /明日行程/); assert.match(txt(await ask('staff', drv, '待辦')), /待辦/);
  assert.equal(sent.slice(n).filter(s => s.url.endsWith('/push')).length, 0);
});
test('打卡：用傳來的位置算距離；沒先按打卡的位置不算', async () => {
  const loc = (latitude, longitude) => ({ type: 'message', message: { type: 'location', id: '2', latitude, longitude } });
  assert.match(txt(await ask('staff', drv, loc(25.033, 121.5654))), /請先按/);
  const a = await ask('staff', drv, '下班打卡'); assert.equal(a[0].quickReply.items[0].action.type, 'location');
  assert.match(txt(await ask('staff', drv, loc(25.0331, 121.5655))), /下班打卡完成[\s\S]*公尺內/);
  await ask('staff', drv, '上班打卡'); assert.match(txt(await ask('staff', drv, loc(25.0478, 121.517))), /距離店面 5\.\d 公里/);
});
test('劃休送出後店長看得到；同一天不能重複申請', async () => {
  const date = new Date(Date.now() + 20 * 864e5 + 8 * 36e5).toISOString().slice(0, 10), ev = { type: 'postback', postback: { data: 'leave:特', params: { date } } };
  assert.equal((await ask('staff', drv, '劃休'))[0].quickReply.items[0].action.type, 'datetimepicker');
  assert.match(txt(await ask('staff', drv, ev)), /劃休申請已送出/); assert.match(txt(await ask('staff', drv, ev)), /已經申請過/);
  assert.ok(doc(await bossC('/api/state'), d => d.k.startsWith('leaveReqs/') && d.v.date === date && d.v.staffId === 'u2'));
});
test('系統派工 → LINE 推播 → 按「收到」寫回；同一則不會推兩次；別人不能代按', async () => {
  const st = await bossC('/api/state'), id = 'e2emsg1', at = new Date(Date.now() + 8 * 36e5).toISOString().slice(0, 16), c = doc(st, d => d.k.startsWith('cases/') && d.v.pet.name === '豆豆').v;
  const m = { id, to: 'u2', at, kind: 'task', title: '接體派單測試', body: '第一行\n第二行', caseId: c.id, actions: ['open', 'pickupDone', 'ack'], needAck: true, via: 'line', job: 'pickup', readAt: null, ackAt: null };
  const p = push(), r = await bossC('/api/sync', { rev: st.rev, changes: [{ k: 'staffMsgs/' + id, base: 0, v: JSON.stringify(m) }] }); assert.ok(r.rev > st.rev);
  const s = await p.after(s => s.to === drv); assert.equal(s.auth, 'Bearer test-staff-token'); assert.match(s.retry, /^[0-9a-f-]{36}$/);
  const act = s.messages[0].contents.footer.contents.map(b => b.action); assert.deepEqual(act.map(a => a.label), ['完成接體', '收到', '開啟案件']); assert.equal(act[2].uri, `https://aqua.test/#/case/${c.id}`);
  assert.match(txt(await ask('staff', boss, { type: 'postback', postback: { data: 'ack:' + id } })), /找不到/);
  assert.match(txt(await ask('staff', drv, { type: 'postback', postback: { data: 'ack:' + id } })), /收到，已記錄/);
  assert.match(txt(await ask('staff', drv, { type: 'postback', postback: { data: `quick:${id}:pickupDone` } })), /已回報「完成接體」/);
  const st2 = await bossC('/api/state'); assert.ok(doc(st2, d => d.k === 'staffMsgs/' + id).v.ackAt); const c2 = doc(st2, d => d.k === 'cases/' + c.id).v; assert.ok(c2.pickup.doneAt); assert.equal(c2.log[0].by, '陳志明');
  await new Promise(r => setTimeout(r, 400)); assert.equal(sent.filter(s => s.url.endsWith('/push') && s.to === drv && JSON.stringify(s.messages).includes('接體派單測試')).length, 1);
});
test('LINE 重送同一個事件只處理一次', async () => {
  const ev = mkEv(drv, { type: 'message', message: { type: 'text', id: '9', text: '今天' } }); await hook('staff', [ev]); await wait(() => sent.some(s => s.replyToken === ev.replyToken));
  await hook('staff', [{ ...ev, deliveryContext: { isRedelivery: true } }]); await new Promise(r => setTimeout(r, 400)); assert.equal(sent.filter(s => s.replyToken === ev.replyToken).length, 1);
});
test('兩個人改同一筆：後到的被擋下並拿到最新內容；改不同筆都會留下', async () => {
  const a = await bossC('/api/state'), b = await drvC('/api/state'), cs = a.docs.filter(d => d[0].startsWith('cases/')).slice(0, 2), ed = (d, note) => { const v = JSON.parse(d[1]); v.note = note; return { k: d[0], base: d[2], v: JSON.stringify(v) }; };
  assert.ok((await bossC('/api/sync', { rev: a.rev, changes: [ed(cs[0], '店長改的')] })).rev);
  const r = await drvC('/api/sync', { rev: b.rev, changes: [ed(cs[0], '司機改的'), ed(cs[1], '司機改的')] }); assert.deepEqual(r.conflict, [cs[0][0]]); assert.equal(JSON.parse(r.docs.find(d => d[0] === cs[0][0])[1]).note, '店長改的');
  const ok = await drvC('/api/sync', { rev: r.rev, changes: [ed(cs[1], '司機改的')] }); assert.ok(ok.rev > r.rev);
  const f = await bossC('/api/state'); assert.equal(doc(f, d => d.k === cs[0][0]).v.note, '店長改的'); assert.equal(doc(f, d => d.k === cs[1][0]).v.note, '司機改的');
});
test('權限在後端也會擋：司機不能改價格、班表、收款、刪案件', async () => {
  const s = await drvC('/api/state'), d = k => s.docs.find(x => x[0] === k), one = async (k, f) => { const x = d(k), v = f && JSON.parse(x[1]); return drvC('/api/sync', { rev: s.rev, changes: [{ k, base: x[2], v: f ? JSON.stringify(f(v)) : null }] }); };
  const ck = s.docs.find(x => x[0].startsWith('cases/') && JSON.parse(x[1]).status === 's2')[0];
  assert.equal((await one('~plans', v => (v[0].base = 1, v))).http, 403); assert.equal((await one('roster/u2', v => ({ ...v, x: '休' }))).http, 403);
  assert.equal((await one(ck, v => (v.payments.push({ id: 'p', amount: 1 }), v))).http, 403); assert.equal((await one(ck)).http, 403);
  assert.equal((await drvC('/api/sync', { rev: s.rev, changes: [{ k: '~evil', base: 0, v: '1' }] })).http, 403);
  assert.equal((await drvC('/api/line')).staff, undefined);
});
test('權限表由店長勾選，後端立刻照新的擋；退回階段、管理職、撥款都要權限', async () => {
  const put = async (cl, k, f) => { const s = await cl('/api/state'), x = s.docs.find(d => d[0] === k); return cl('/api/sync', { rev: s.rev, changes: [{ k, base: x[2], v: JSON.stringify(f(JSON.parse(x[1]))) }] }); };
  const st = await bossC('/api/state'), s4 = doc(st, d => d.k.startsWith('cases/') && d.v.pet.name === '小米').k, cl = doc(st, d => d.k.startsWith('cases/') && d.v.status === 'closed' && d.v.share).k;
  const back = v => ({ ...v, status: 's3' }), fwd = v => ({ ...v, status: 's4' }), pay = v => ({ ...v, share: { ...v.share, paidAt: '2026-12-29T10:00', paidById: 'x' } });
  assert.equal((await put(drvC, s4, back)).http, 403); assert.equal((await put(drvC, s4, v => ({ ...v, planId: 'p1' }))).http, 403); assert.equal((await put(drvC, cl, pay)).http, 403);
  assert.equal((await put(drvC, '~perms', v => ({ ...v, back: ['店長', '司機'] }))).http, 403); assert.equal((await put(bossC, '~perms', v => ({ ...v, back: [] }))).http, 403);
  assert.equal((await put(bossC, '~perms', v => ({ ...v, back: ['店長', '司機'], staff: ['店長', '司機'] }))).http, 200);
  assert.equal((await put(drvC, s4, back)).http, 200); assert.equal((await put(drvC, s4, fwd)).http, 200);
  assert.equal((await put(drvC, '~staff', l => l.map(s => s.id === 'u2' ? { ...s, role: '店長' } : s))).http, 403); assert.equal((await put(drvC, '~staff', l => l.map(s => s.role === '店長' ? { ...s, role: '客服' } : s))).http, 403); assert.equal((await drvC('/api/code', { kind: 'staff', id: 'u9' })).http, 403);
  assert.equal((await put(bossC, '~perms', () => ({}))).http, 200); assert.equal((await put(drvC, s4, back)).http, 403); assert.equal((await put(bossC, cl, pay)).http, 200);
  assert.equal((await put(drvC, '~shifts', v => v)).http, 403); assert.equal((await put(bossC, '~shifts', v => v)).http, 200);
});
test('飼主：綁定、查進度、收骨骼照片並確認；照片網址要有簽章', async () => {
  const st = await bossC('/api/state'), d = doc(st, d => d.k.startsWith('cases/') && d.v.pet.name === '布丁'), c = d.v, own = 'U' + '1'.repeat(32), other = 'U' + '2'.repeat(32);
  const code = (await drvC('/api/code', { kind: 'owner', id: c.id })).code; assert.match(txt(await ask('owner', own, '綁定 ' + code)), /連結完成/); assert.match(txt(await ask('owner', own, '進度')), /布丁/); assert.match(txt(await ask('owner', other, '進度')), /還沒連結/);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const now = new Date(Date.now() + 8 * 36e5).toISOString().slice(0, 16); c.photos.push({ id: 'ph1', src: png, caption: '骨骼', at: now }); c.bone = { method: '線上', requestedAt: now }; c.notices.push({ id: 'nt1', at: now, msg: '請確認照片', act: 'bone', photos: ['ph1'] });
  const p = push(), r = await bossC('/api/sync', { rev: st.rev, changes: [{ k: d.k, base: d.rev, v: JSON.stringify(c) }] }); assert.match(JSON.parse(r.docs.find(x => x[0] === d.k)[1]).photos.at(-1).src, /^\/blob\/[0-9a-f]{64}$/);
  const s = await p.after(s => s.to === own); assert.equal(s.auth, 'Bearer test-owner-token'); assert.equal(s.messages[0].type, 'image');
  const path = s.messages[0].originalContentUrl.replace('https://aqua.test', ''), img = await fetch(W + path); assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/png'); await img.arrayBuffer();
  assert.equal((await fetch(W + path.replace(/s=.{4}/, 's=AAAA'))).status, 404); assert.equal((await fetch(W + path.replace('/m/', '/blob/'))).status, 404);
  const pb = x => ({ type: 'postback', postback: { data: `${x}:${c.id}` } });
  assert.match(txt(await ask('owner', other, pb('boneok'))), /找不到/);
  assert.match(txt(await ask('owner', own, pb('boneq'))), /哪裡想再確認/); assert.match(txt(await ask('owner', own, '左前腳少一塊嗎')), /已經轉達/);
  assert.equal(doc(await bossC('/api/state'), x => x.k === d.k).v.bone.question.text, '左前腳少一塊嗎');
  assert.match(txt(await ask('owner', own, pb('boneok'))), /謝謝您/); assert.ok(doc(await bossC('/api/state'), x => x.k === d.k).v.bone.confirmedAt); assert.match(txt(await ask('owner', own, pb('boneok'))), /已經完成/);
  // 一般留言不回，交給客服
  const ev = mkEv(own, { type: 'message', message: { type: 'text', id: '3', text: '請問週末有開嗎' } }); await hook('owner', [ev]); await new Promise(r => setTimeout(r, 300)); assert.ok(!sent.some(x => x.replyToken === ev.replyToken));
});
test('推播失敗：額度用完 → 標成要改用電話；暫時錯誤 → 用同一個重試鍵再送', async () => {
  const now = new Date(Date.now() + 8 * 36e5).toISOString().slice(0, 16), tell = async nid => { const st = await bossC('/api/state'), d = doc(st, d => d.k.startsWith('cases/') && d.v.pet.name === '布丁'); d.v.notices.push({ id: nid, at: now, msg: '訊息' + nid }); await bossC('/api/sync', { rev: st.rev, changes: [{ k: d.k, base: d.rev, v: JSON.stringify(d.v) }] }); return d.k; };
  failNext = [[429, { message: 'You have reached your monthly limit.' }]]; const k = await tell('nq');
  const n = await wait(async () => { const x = doc(await bossC('/api/state'), d => d.k === k).v.notices.find(x => x.id === 'nq'); return x.noLine && x; }); assert.match(n.err, /額度/);
  failNext = [[500, {}]]; await tell('nr'); await wait(() => sent.some(s => s.failed === 500)); assert.equal((await bossC('/api/line')).wait, 1);
});
test('封鎖後視為沒有 LINE；排程不會出錯', async () => {
  const own = 'U' + '1'.repeat(32); await hook('owner', [mkEv(own, { type: 'unfollow', replyToken: undefined })]); assert.ok(!(await bossC('/api/state')).links.owner.includes('0977333444'));
  assert.equal((await fetch(`${W}/__scheduled?cron=*/10+*+*+*+*`)).status, 200); const l = await bossC('/api/line'); assert.equal(l.staff.used, 7); assert.ok(!/\bjob\b|roster TypeError|Error:/.test(proc.log), proc.log.slice(-1500));
});
test('解除連結後立刻登出', async () => { assert.equal((await bossC('/api/unlink', { kind: 'staff', ref: 'u2' })).http, 200); assert.equal((await drvC('/api/state')).http, 401); });
test('前台網頁由同一個 Worker 提供，且標記為接上後端', async () => { const h = await (await fetch(W + '/')).text(); assert.match(h, /AQUA_LIVE = true/); assert.doesNotMatch(h, /原型<\/span>/); });
