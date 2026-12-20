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
