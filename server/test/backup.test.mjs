// 備份與還原：真的 Worker＋本機模擬的 R2。含「整個資料庫不見」再還原
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, execSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngine } from '../src/engine.gen.js';
import { dailyBackup, merge } from '../src/backup.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), PORT = 8795, LP = 8796, W = `http://127.0.0.1:${PORT}`, dir = mkdtempSync(join(tmpdir(), 'aqua-bk-')), sent = [], sleep = ms => new Promise(r => setTimeout(r, ms));
const V = seed => ({ SEED: seed, STAFF_CHANNEL_SECRET: 's', STAFF_ACCESS_TOKEN: 'st', OWNER_CHANNEL_SECRET: 'o', OWNER_ACCESS_TOKEN: 'ot', SETUP_CODE: 'test-setup-code-1', LINE_API: `http://127.0.0.1:${LP}`, PUBLIC_URL: W });
let proc, line;
const start = async seed => {
  proc = spawn(process.execPath, [join(root, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--port', PORT, '--ip', '127.0.0.1', '--persist-to', dir, '--test-scheduled', '--show-interactive-dev-session=false', ...Object.entries(V(seed)).flatMap(([k, v]) => ['--var', `${k}:${v}`])], { cwd: root, env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } });
  proc.log = ''; proc.stdout.on('data', d => proc.log += d); proc.stderr.on('data', d => proc.log += d);
  for (let i = 0; i < 400; i++) { try { if ((await fetch(W + '/line/staff')).status === 405) return; } catch { /* 還沒好 */ } await sleep(100); }
  throw new Error(proc.log);
};
const stop = async () => { try { process.platform === 'win32' ? execSync(`taskkill /PID ${proc.pid} /T /F`, { stdio: 'ignore' }) : proc.kill('SIGKILL'); } catch { /* 已經停了 */ } await sleep(1200); };
before(async () => { line = http.createServer((q, s) => { let b = ''; q.on('data', d => b += d); q.on('end', () => { sent.push({ url: q.url, ...JSON.parse(b || '{}') }); s.writeHead(200, { 'Content-Type': 'application/json' }); s.end('{}'); }); }).listen(LP, '127.0.0.1'); await start('demo'); }, { timeout: 60000 });
after(async () => { await stop(); line.close(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows 檔案還沒放開 */ } });
const say = async (uid, t) => { const ev = { mode: 'active', source: { type: 'user', userId: uid }, webhookEventId: randomUUID(), replyToken: randomUUID(), type: 'message', message: { type: 'text', id: '1', text: t } }, body = JSON.stringify({ events: [ev] }); await fetch(W + '/line/staff', { method: 'POST', body, headers: { 'x-line-signature': createHmac('sha256', 's').update(body).digest('base64') } }); for (let i = 0; i < 80; i++) { const r = sent.find(x => x.replyToken === ev.replyToken); if (r) return r.messages; await sleep(50); } throw new Error('沒有回覆'); };
const login = async uid => { const m = await say(uid, '登入'); let ck = ''; const c = async (p, b) => { const r = await fetch(W + p, { method: b ? 'POST' : 'GET', headers: { Cookie: ck, ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b && JSON.stringify(b) }); if (r.headers.get('set-cookie')) ck = r.headers.get('set-cookie').split(';')[0]; return p.includes('/file') || p.startsWith('/blob') ? { http: r.status, buf: Buffer.from(await r.arrayBuffer()) } : { http: r.status, ...await r.json() }; }; assert.ok((await c('/api/login', { token: m[0].contents.footer.contents[0].action.uri.split('/login/')[1] })).ok); return c; };
const map = s => new Map(s.docs.filter(d => d[1]).map(d => [d[0], d[1]]));
const put = async (c, k, f) => { const s = await c('/api/state'), x = s.docs.find(d => d[0] === k); return c('/api/sync', { rev: s.rev, changes: [{ k, base: x?.[2] || 0, v: f === null ? null : JSON.stringify(f(x?.[1] && JSON.parse(x[1]))) }] }); };
const BOSS = 'U' + 'b'.repeat(32), DRV = 'U' + 'd'.repeat(32), PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
let boss, drv, orig, photo, key;

test('手動備份、下載；司機不能看、不能下載、不能還原', async () => {
  await say(BOSS, 'test-setup-code-1'); boss = await login(BOSS);
  const code = (await boss('/api/code', { kind: 'staff', id: 'u2' })).code; await say(DRV, code); drv = await login(DRV);
  const k = [...map(await boss('/api/state')).keys()].find(x => x.startsWith('cases/'));
  assert.equal((await put(boss, k, c => ({ ...c, photos: [{ id: 'ph', src: PNG, at: '2026-12-30T10:00', label: 'x' }] }))).http, 200);
  orig = map(await boss('/api/state')); photo = JSON.parse(orig.get(k)).photos[0].src; assert.match(photo, /^\/blob\//);
  assert.equal((await drv('/api/backup')).http, 403); assert.equal((await drv('/api/backup', { act: 'now' })).http, 403);
  const r = await boss('/api/backup', { act: 'now' }); assert.ok(r.ok); assert.equal(r.left, 0); key = r.key;
  assert.equal((await drv('/api/backup', { act: 'restore', k: key })).http, 403); assert.equal((await drv('/api/backup/file?k=' + key)).http, 404); assert.equal((await fetch(W + '/api/backup/file?k=' + key)).status, 404); assert.equal((await fetch(W + '/api/backup')).status, 401);
  assert.equal((await boss('/api/backup/file?k=photo/' + photo.slice(6))).http, 404); assert.equal((await boss('/api/backup', { act: 'restore', k: '../x' })).http, 404);
  const f = await boss('/api/backup/file?k=' + key), b = JSON.parse(gunzipSync(f.buf)); assert.deepEqual(new Map(b.docs), orig); assert.ok(!/"key"|sessions|tokens/.test(Object.keys(b).join())); assert.equal(b.photos.length, 1);
});
test('還原：資料回到備份當時；員工與權限不變、編號不倒退、舊通知不重傳；反悔可以還原回來', async () => {
  const ks = [...orig.keys()].filter(x => x.startsWith('cases/')), lead = ks.find(k => JSON.parse(orig.get(k)).status === 'lead'), other = ks.find(k => k !== lead);
  await put(boss, lead, null); await put(boss, other, c => ({ ...c, note: '改壞了' })); await put(boss, 'cases/newone', () => ({ ...JSON.parse(orig.get(lead)), id: 'newone' }));
  await put(boss, '~counters', c => ({ ...c, invoice: c.invoice + 5 })); await put(boss, '~staff', l => l.map(s => s.id === 'u2' ? { ...s, leftAt: '2026-01-01' } : s)); await put(boss, 'sent/x1', () => '2026-12-30T10:00');
  const mid = map(await boss('/api/state')), pushes = sent.filter(x => x.url.endsWith('push')).length;
  const r = await boss('/api/backup', { act: 'restore', k: key }); assert.ok(r.ok, JSON.stringify(r)); assert.equal(r.lost, 0);
  const now = map(await boss('/api/state')), diff = [...new Set([...now.keys(), ...orig.keys()])].filter(k => now.get(k) !== orig.get(k)).sort();
  assert.deepEqual(diff, ['sent/x1', '~counters', '~staff']); assert.equal(JSON.parse(now.get('~counters')).invoice, JSON.parse(orig.get('~counters')).invoice + 5); assert.equal((await drv('/api/state')).http, 401);
  await sleep(500); assert.equal(sent.filter(x => x.url.endsWith('push')).length, pushes);
  assert.ok((await boss('/api/backup', { act: 'restore', k: r.before })).ok); const back = map(await boss('/api/state')); assert.deepEqual([...back].sort(), [...mid].sort());
  assert.ok((await boss('/api/backup')).restored.by); assert.ok((await boss('/api/backup', { act: 'restore', k: key })).ok);
});
for (const [name, uid] of [['同一支手機', BOSS], ['店長換了新手機', 'U' + 'e'.repeat(32)]]) test(`整個資料庫不見（${name}）：重新綁定店長後，從備份還原全部資料、照片和 LINE 連結`, async () => {
  await stop(); const v3 = join(dir, 'v3'); assert.ok(readdirSync(v3).includes('r2')); rmSync(join(v3, 'do'), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); await start('blank');
  await say(uid, 'test-setup-code-1'); boss = await login(uid); assert.equal([...map(await boss('/api/state')).keys()].filter(k => k.startsWith('cases/')).length, 0);
  const l = await boss('/api/backup'); assert.ok(l.items.some(x => x.k === key)); const r = await boss('/api/backup', { act: 'restore', k: key }); assert.ok(r.ok, JSON.stringify(r)); assert.equal(r.lost, 0);
  assert.equal((await boss('/api/state')).http, 401);   // 舊的登入要失效，避免變成別人的身分
  boss = await login(uid); const s = await boss('/api/state'); assert.equal(s.me, 'u9'); assert.deepEqual([...map(s)].sort(), [...orig].sort()); assert.ok(s.links.staff.includes('u2')); assert.equal((await boss(photo)).http, 200); assert.equal((await (await login(DRV))('/api/state')).me, 'u2'); assert.equal((await boss('/api/backup')).http, 200);
});
test('排程每天做一份，同一天不重複；每月另留一份', async () => {
  const cron = () => fetch(W + '/__scheduled?cron=*/10+*+*+*+*'); await cron(); await cron();
  const n = p => l.items.filter(x => x.k.startsWith(p)).length, l = await boss('/api/backup'), late = new Date(Date.now() + 288e5).getUTCHours() >= 3;
  assert.equal(n('daily/'), late ? 1 : 0); assert.equal(n('monthly/'), late ? 1 : 0); assert.ok(l.at);
});
test('一直失敗會通知管理職（一天一次）；過期的才刪，每月的留著', async () => {
  const D = 864e5, t0 = Date.parse('2026-12-01T20:00:00Z'), E = createEngine(() => clock); let clock = t0, broken = true; E.seed(); E.ensureNotifyState(); E.S.staffMsgs = [];
  const box = new Map(), meta = {}, need = () => { if (broken) throw new Error('R2 壞了'); };
  const o = { E, rev: 1, docs: new Map([['~staff', { v: '[]' }]]), all: () => [], one: () => null, commit() {}, meta: (k, v) => v === undefined ? meta[k] : meta[k] = v, env: { BACKUP: { put: async (k, b, x) => { need(); box.set(k, { key: k, customMetadata: x.customMetadata, uploaded: clock }); }, head: async k => box.get(k) || null, list: async ({ prefix }) => ({ objects: [...box.values()].filter(x => x.key.startsWith(prefix)) }), delete: async l => l.forEach(k => box.delete(k)) } } };
  const log = console.error; console.error = () => {}; for (let h = 0; h < 40; h++) { clock = t0 + h * 36e5; await dailyBackup(o, clock); } console.error = log;
  const alerts = E.S.staffMsgs.filter(m => m.title === '自動備份沒有成功'); assert.ok(alerts.length >= 1 && alerts.length <= 2 * E.managers().length); assert.equal(alerts[0].via, 'line');
  broken = false; for (let d = 2; d < 72; d++) { clock = t0 + d * D; await dailyBackup(o, clock); }
  const ks = [...box.keys()]; assert.ok(ks.filter(k => k.startsWith('daily/')).length <= 36 && ks.filter(k => k.startsWith('daily/')).length >= 35); assert.equal(ks.filter(k => k.startsWith('monthly/')).length, 3);
  assert.deepEqual(merge(new Map([['~staff', 'A'], ['a', '1']]), [['~staff', 'B'], ['b', '2']], true), new Map([['~staff', 'B'], ['b', '2']]));
});
