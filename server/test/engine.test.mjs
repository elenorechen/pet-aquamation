import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createEngine } from '../src/engine.gen.js';
import { taipeiDate } from '../src/shim.js';
import { verifySignature } from '../src/line.js';
import { distance } from '../src/bot.js';

test('日期一律是台北時間（跨日、跨月、跨年）', () => {
  const D = taipeiDate(() => Date.parse('2026-12-31T16:30:00Z')), d = new D();
  assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getDay()], [2027, 0, 1, 0, 5]);
  const x = new D(2026, 1, 28); x.setDate(x.getDate() + 1); assert.deepEqual([x.getMonth(), x.getDate(), x.getHours()], [2, 1, 0]);
  assert.equal(new D(2026, 12, 0).getDate(), 31);
  assert.equal(new D('2026-12-20T10:00').getHours(), 10);
  x.setHours(21, 5, 0, 0); assert.equal(x.toISOString(), '2026-03-01T13:05:00.000Z');
});
test('拆開再組回來，內容完全一樣；排程跑得動', () => {
  const E = createEngine(() => Date.parse('2026-12-21T02:30:00Z'));
  assert.equal(E.nowDT(), '2026-12-21T10:30');
  E.seed(); E.ensureNotifyState(); E.ensureRosterState(); E.ensureCaseState(); E.seedStaffMsgs();
  const a = E.splitState(E.S), b = E.splitState(E.joinState(a));
  assert.ok(a.size > 100); assert.deepEqual([...b].sort(), [...a].sort());
  for (const k of Object.keys(E.JOBS)) assert.equal(typeof E.runJob(k), 'number');
});
test('簽章：內容或金鑰不同就拒絕', () => {
  const s = createHmac('sha256', 'k').update('{"a":1}').digest('base64');
  assert.ok(verifySignature('k', Buffer.from('{"a":1}'), s));
  assert.ok(!verifySignature('k', Buffer.from('{"a":2}'), s)); assert.ok(!verifySignature('x', Buffer.from('{"a":1}'), s));
  assert.ok(!verifySignature('', Buffer.from('{"a":1}'), s)); assert.ok(!verifySignature('k', Buffer.from('{}'), null));
});
test('距離（公尺）', () => { const d = distance(25.0330, 121.5654, 25.0478, 121.5170); assert.ok(d > 4900 && d < 5300, String(d)); });
test('做完的工作不再占住人和機台；派不到會說原因', () => {
  const D = '2026-12-23', E = createEngine(() => Date.parse(`${D}T07:33:00Z`)); E.seed();
  const base = E.S.cases.find(c => c.status === 's5'), k = { ...structuredClone(base), pickup: { date: D, slot: 'pm', driverId: 'd1', doneAt: null }, ret: { method: '司機送回' }, sign: null, groom: null, ceremony: null, aqua: { machineId: 'm1', techId: 't1', start: `${D}T13:00`, doneAt: null } };
  Object.assign(E.S, { cases: [k], staff: [{ id: 'd1', name: '甲', role: '司機', days: [3] }, { id: 't1', name: '乙', role: '水化技師', days: [3] }], roster: { d1: { [D]: '早' }, t1: { [D]: '早' } }, oncall: {} });
  const a = [`${D}T15:35`, `${D}T16:35`], drv = () => E.autoStaff('司機', ...a, 'other', 'ret')?.id, why = () => E.noStaffWhy('司機', ...a, 'other', 'ret').join();
  assert.equal(drv(), undefined); assert.match(why(), /甲：13:00–17:00 有「.+」接體/); assert.equal(E.resourceConflicts('m1', ...a, 'other', 'aqua').length, 1);
  k.pickup.doneAt = `${D}T15:15`; k.aqua.doneAt = `${D}T15:20`;
  assert.equal(drv(), 'd1'); assert.equal(E.resourceConflicts('m1', ...a, 'other', 'aqua').length, 0); assert.equal(E.autoStaff('水化技師', ...a, 'other', 'aqua')?.id, 't1');
  k.ret = { method: '司機送回', start: `${D}T15:30`, driverId: 'd1' }; assert.equal(drv(), undefined); assert.match(why(), /返家/);
  k.sign = { at: `${D}T15:33` }; assert.equal(drv(), 'd1');
  E.S.roster.d1[D] = '休'; assert.equal(drv(), undefined); assert.match(why(), /甲：當天休息日/);
  E.S.staff = []; assert.match(why(), /沒有在職的司機/);
});
const boot = (at = '2026-12-29T02:00:00Z', role = '店長') => { const E = createEngine(() => Date.parse(at)); E.seed(); E.ensureNotifyState(); E.S.noDemo = true; E.ensureRosterState(); E.ensureCaseState(); E.S.actorId = E.S.staff.find(s => s.role === role)?.id || 'u9'; return E; };
test('水化機台只看機台有沒有空，不看員工下班時間；沒有技師也排得到', () => {
  const E = boot(), D = '2026-12-30', c = E.S.cases.find(x => x.status === 's4'); E.S.cases = [c]; c.aqua = null; c.groom = c.ceremony = c.pickup = c.ret = null;
  E.S.staff = [{ id: 't1', name: '乙', role: '水化技師', days: [] }]; E.S.roster = { t1: { [D]: '早' } }; E.S.oncall = {};
  assert.equal(E.autoStaff('水化技師', `${D}T15:00`, `${D}T19:00`, 'x', 'aqua'), null); assert.equal(E.pickTech(`${D}T15:00`, `${D}T19:00`, 'x')?.id, 't1'); assert.equal(E.pickTech(`${D}T20:00`, `${D}T23:59`, 'x'), null);
  c.aqua = { machineId: 'm1', start: `${D}T15:00`, techId: 't1' }; assert.match(E.techNotes(c).join(), /超過 乙 的班別/); assert.equal(E.resourceConflicts('m1', `${D}T18:00`, `${D}T22:00`, 'x', 'aqua').length, 1); assert.equal(E.resourceConflicts('m1', `${D}T19:00`, `${D}T23:00`, 'x', 'aqua').length, 0);
  c.aqua.techId = ''; assert.match(E.techNotes(c).join(), /還沒有指派技師/);
  E.S.staff = []; const s = E.suggestMachine(c); assert.equal(s.staffId, ''); assert.ok(s.resId && s.start >= '2026-12-29T10:00');
});
test('班別可以改時間、依職務不同、新增；改時間不動過去的出勤', () => {
  const E = boot('2026-12-29T02:00:00Z'), y = '2026-12-28', d = '2026-12-29', st = E.staff('u2'); E.S.roster.u2 = { [y]: '早', [d]: '早', '2026-12-30': '早' };
  E.S.punches = [{ id: 'a', staffId: 'u2', type: 'in', at: `${y}T08:20`, ok: true }, { id: 'b', staffId: 'u2', type: 'in', at: `${d}T08:20`, ok: true }];
  assert.equal(E.attendanceOf('u2', y).late, 20);
  assert.equal(E.setShiftTime('早', '司機', { start: '09:00', end: '18:00' }), '');
  assert.equal(E.attendanceOf('u2', y).late, 20); assert.equal(E.attendanceOf('u2', d).late, 0);
  assert.equal(E.shiftDef('早', '禮儀師', d).start, '08:00'); assert.equal(E.shiftDef('早', '司機', y).start, '08:00'); assert.match(E.shiftText('早', '司機', d), /09:00–18:00/);
  assert.ok(!E.worksAt(st, `${d}T08:00`, `${d}T08:30`)); assert.ok(E.worksAt(st, `${d}T17:10`, `${d}T17:50`));
  assert.ok(E.setShiftTime('早', '', { start: '18:00', end: '09:00' })); assert.equal(E.addShift('中', '中班', '10:00', '19:00'), ''); assert.ok(E.addShift('中', '重複', '10:00', '19:00')); assert.ok(E.addShift('休', '休', '10:00', '19:00'));
  E.S.roster.u2['2026-12-30'] = '中'; assert.ok(E.worksAt(st, '2026-12-30T18:00', '2026-12-30T19:00')); assert.ok(!E.worksAt(st, '2026-12-30T18:00', '2026-12-30T19:30'));
  E.setShiftTime('早', '司機', null); assert.equal(E.shiftDef('早', '司機', d).start, '08:00');
  assert.equal(typeof E.runJob('attend' in E.JOBS ? 'attend' : Object.keys(E.JOBS)[0]), 'number');
});
test('權限可以勾選；管理員預設和店長一樣；店長不會被鎖在外面', () => {
  const E = boot(); assert.ok(E.mayRole('管理員', 'back') && E.mayRole('店長', 'back') && !E.mayRole('客服', 'back'));
  E.S.perms.back = ['店長', '客服']; assert.ok(E.mayRole('客服', 'back') && !E.mayRole('管理員', 'back')); E.S.perms.pay = []; assert.ok(E.mayRole('店長', 'pay') && !E.mayRole('客服', 'pay'));
});
test('退回與更正：要有權限，後面的步驟一起改回，留下紀錄', () => {
  const E = boot('2026-12-29T02:00:00Z', '司機'), c = E.S.cases.find(x => x.status === 's5'); assert.equal(E.stepBack(c, 's4', '測試'), false); assert.equal(c.status, 's5');
  E.S.actorId = 'u9'; assert.equal(E.stepBack(c, 'closed', 'x'), false); assert.ok(E.stepBack(c, 's4', '飼主想改')); assert.equal(c.status, 's4'); assert.match(c.log[0].text, /退回.+飼主想改/); assert.equal(c.log[0].by, '鄭店長');
  assert.deepEqual(E.undoStep(c, 'wash', '重做'), ['清洗與排列', '家屬確認', '骨灰處理方式', '掃碼入罐']); assert.equal(c.bone, null); assert.equal(c.processing.urn, false); assert.ok(c.aqua.doneAt); assert.equal(c.backs.length, 2);
  assert.deepEqual(E.checklist(c).filter(x => !x.ok).map(x => x.t), ['清洗與排列', '家屬確認（現場撿骨／線上確認）', '選擇骨灰處理方式', '掃碼入罐']);
  E.undoStep(c, 'aquaStart', '誤按'); assert.equal(c.aqua.startedAt, null); assert.equal(c.freezer.outAt, null);
});
test('特約商固定金額：改方案價格不影響；已撥款的重新開啟後不會再算一次', () => {
  const E = boot(), c = E.S.cases.find(x => x.status === 's5' && x.hospitalId), h = E.S.hospitals.find(x => x.id === c.hospitalId); h.fee = null;
  E.S.plans.forEach(p => { p.base *= 2; }); E.advance(c, false); assert.equal(c.status, 'closed'); assert.equal(c.share.amount, null); assert.equal(E.setSharePaid(c, true), false);
  assert.equal(E.setFee(h, 900), 1); assert.equal(c.share.amount, 900); E.setFee(h, 1500); assert.equal(c.share.amount, 900);
  assert.ok(E.setSharePaid(c, true)); assert.equal(c.share.paidBy, '鄭店長'); E.reopenCase(c, '補做'); assert.equal(c.share, null); E.advance(c, false); assert.equal(c.share.amount, 900); assert.ok(c.share.paidAt);
  assert.ok(E.setSharePaid(c, false)); E.reopenCase(c, '再補'); E.advance(c, false); assert.equal(c.share.amount, 1500); assert.ok(!c.share.paidAt);
});
test('舊資料自動轉換：醫院百分比、磨粉、來源、班別', () => {
  const E = boot(), S = E.S, c = S.cases.find(x => x.status === 'closed'), k = S.cases.find(x => x.status === 's4'); delete S.perms; delete S.shifts; S.hospitals = [{ id: 'hp1', name: '甲醫院', share: 10 }];
  c.source = '醫院轉介'; c.share = { hospitalId: 'hp1', rate: 10, base: 6800, amount: 680 }; c.processing = { wash: true, grind: true, urn: true }; k.processing = { wash: false, grind: false, urn: false };
  E.ensureRosterState(); E.ensureCaseState(); const once = JSON.stringify(S); E.ensureRosterState(); E.ensureCaseState(); assert.equal(JSON.stringify(S), once);
  assert.equal(S.hospitals[0].fee, null); assert.equal(c.share.amount, 680); assert.equal(c.source, '特約商轉介'); assert.equal(c.processing.use, 'grind'); assert.equal(k.processing.use, ''); assert.equal(S.shifts.早.vers[0].start, '08:00');
});
