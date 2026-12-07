/* =========================================================
   員工通知（模擬 LINE 官方帳號／LINE WORKS Bot 推播）
   - 事件觸發：階段交接、派工、飼主線上動作、掃碼異常
   - 排程觸發：明日行程（每晚 20:00）、開工前 1 小時、逾期檢查、未回應上報
   正式版：由後端排程（cron）執行同樣的規則，經 Messaging API / Bot API 推播
   ========================================================= */
'use strict';

const NOTIFY_KIND = { task: '任務', remind: '提醒', alert: '警示', digest: '明日行程', info: '通知', escalate: '上報' };
const NOTIFY_ICON = { task: 'pin', remind: 'alarm', alert: 'alert', digest: 'calday', info: 'chat', escalate: 'urgent' };
// LINE 官方帳號台灣方案（2026-11-01 起，未稅）；推播按「收件人數」計則
const OA_PLANS = [{ name: '輕用量', fee: 0, quota: 200 }, { name: '中用量', fee: 1000, quota: 3000 }, { name: '高用量', fee: 1400, quota: 6000 }];

function ensureNotifyState() {
  S.staffMsgs ??= [];
  S.sent ??= {};          // 排程去重：同一件事只推一次
  S.jobs ??= {};          // 各排程最後執行時間
  S.escalateMin ??= 30;   // 任務多久沒按「收到」就上報店長
  S.channel ??= 'LINE 官方帳號';
}

const staffByRole = role => { const on = S.staff.filter(s => s.role === role && worksOn(s, today())); return on.length ? on : S.staff.filter(s => s.role === role); };
const managers = () => S.staff.filter(s => s.role === '管理者');

/** 推播給一位員工。actions：open | ack | pickupDone | groomDone | aquaDone */
function staffNotify(to, { kind = 'info', title, body = '', caseId = null, actions, needAck, key }) {
  if (!to) return null;
  if (key) { if (S.sent[key]) return null; S.sent[key] = nowDT(); }
  needAck ??= kind === 'task' || kind === 'escalate';
  actions ??= [caseId ? 'open' : null, needAck ? 'ack' : null].filter(Boolean);
  const m = { id: uid(), to, at: nowDT(), kind, title, body, caseId, actions, needAck, readAt: null, ackAt: null, escalatedAt: null };
  S.staffMsgs.push(m);
  if (to === S.actorId && document.body.dataset.mode === 'admin') { toast(`${NOTIFY_KIND[kind]}：${title}`, NOTIFY_ICON[kind]); setTimeout(updateBell); }
  return m;
}
const notifyMany = (ids, opt) => [...new Set(ids.filter(Boolean))].forEach(id => staffNotify(id, { ...opt, key: opt.key ? opt.key + ':' + id : undefined }));

/* ---------- 事件觸發 ---------- */
const nextTodo = c => checklist(c).find(x => !x.ok)?.t;
function onStageEnter(c) {
  const o = c.owners[c.status];
  if (c.status === 'closed') { notifyMany(managers().map(m => m.id), { kind: 'info', title: `${c.pet.name} 已結案`, body: `收款 ${money(paid(c))}${c.share ? `，醫院分潤 ${money(c.share.amount)}` : ''}`, caseId: c.id }); return; }
  staffNotify(o, { kind: 'task', title: `${c.pet.name} 進入「${stage(c.status).name}」`, body: `你是這個階段的負責人。\n下一步：${nextTodo(c) || '—'}\n案件 ${c.no}`, caseId: c.id });
}
function onOwnerChange(c, id) { staffNotify(id, { kind: 'task', title: `${c.pet.name} 改由你負責`, body: `階段：${stage(c.status).name}\n下一步：${nextTodo(c) || '—'}`, caseId: c.id }); }
function routeText(c) {
  const stops = [c, ...routeMates(c)];
  return stops.map((x, i) => `${i + 1}. ${x.pet.name}（${x.pet.species} ${x.pet.weight}kg）${x.pickup.address}${x.pickup.doneAt ? '（已接）' : ''}`).join('\n');
}
function onPickupDispatched(c) {
  const p = c.pickup; const n = routeMates(c).length + 1;
  staffNotify(p.driverId, { kind: 'task', title: `接體派單：${p.date} ${PICKUP_SLOTS[p.slot].name}${n > 1 ? `（併車 ${n} 點）` : ''}`, body: routeText(c) + `\n\n地圖：https://maps.google.com/?q=${encodeURIComponent(p.address)}`, caseId: c.id, actions: ['open', 'pickupDone', 'ack'] });
}
function onCeremonyLocked(c) {
  const cer = c.ceremony;
  notifyMany(cer.staffIds, { kind: 'task', title: `告別式派工：${nice(cer.start)}`, body: `${c.pet.name}・${resource(cer.hallId)?.name}\n備品：${Object.values(CHECK_ITEMS).join('、')}\n飼主 ${c.customer.name} ${c.customer.phone}`, caseId: c.id });
  if (c.groom && !c.groom.doneAt) staffNotify(c.groom.groomerId, { kind: 'task', title: `美容派工：${nice(c.groom.start)}`, body: `${c.pet.name}（${c.pet.species} ${c.pet.weight}kg）\n告別式在 ${nice(cer.start)}`, caseId: c.id, actions: ['open', 'groomDone', 'ack'] });
}
function onAquaLocked(c) { staffNotify(c.aqua.techId, { kind: 'task', title: `水化派工：${nice(c.aqua.start)}`, body: `${c.pet.name}・${resource(c.aqua.machineId)?.name}\n開始前須在現場掃碼核對（LINE 上不能代按開始）`, caseId: c.id }); }
function onReturnDispatched(c) { staffNotify(c.ret.driverId, { kind: 'task', title: `返家派車：${nice(c.ret.start)}`, body: `送 ${c.pet.name} 回家\n${c.customer.address}\n飼主 ${c.customer.name} ${c.customer.phone}`, caseId: c.id }); }
function onScanMismatch(c, where, input) {
  notifyMany(managers().map(m => m.id), { kind: 'alert', title: `掃碼不符：${c.pet.name}（${where}）`, body: `操作者 ${actor().name} 輸入「${input || '空白'}」，系統已擋下作業。請確認是否拿錯遺體袋。`, caseId: c.id, needAck: true });
}
function onOwnerAction(c, text) { staffNotify(c.owners[c.status] || managers()[0]?.id, { kind: 'info', title: `飼主動作：${c.pet.name}`, body: text, caseId: c.id }); }
function onNewLead(c) { notifyMany(staffByRole('客服').map(s => s.id), { kind: 'task', title: `新的${c.source}諮詢：${c.pet.name}`, body: `${c.customer.name} ${c.customer.phone}\n${c.note || ''}`, caseId: c.id }); }

/* ---------- 排程觸發 ---------- */
const evText = e => `${e.kind === 'pickup' ? PICKUP_SLOTS[e.c.pickup.slot].name : hm(e.start) + '–' + hm(e.end)} ${EV_LABEL[e.kind]}${e.res ? '・' + resource(e.res)?.name : ''}・${e.c.pet.name}`;

/** 每晚 20:00：發給明天有班的每位員工 */
function jobDigest() {
  const tmr = dayOffset(1); let n = 0;
  const ev = events().filter(e => e.start.startsWith(tmr)).sort((a, b) => a.start.localeCompare(b.start));
  S.staff.filter(s => worksOn(s, tmr)).forEach(s => {
    const mine = ev.filter(e => e.staff.includes(s.id));
    const m = staffNotify(s.id, { kind: 'digest', title: `明日行程 ${tmr.slice(5)} ${dowLabel(tmr)}`, body: mine.length ? mine.map(evText).join('\n') : '明天目前沒有排定的工作，有新派工會再通知你。', key: `dig:${tmr}:${s.id}`, actions: ['ack'], needAck: false });
    if (m) n++;
  });
  return n;
}
/** 每 10 分鐘：60 分鐘內要開始的工作 */
function jobReminders() {
  const now = new Date(), soon = addMin(now, 60); let n = 0;
  events().forEach(e => {
    const st = parseDT(e.start); if (!(st > now && st <= soon)) return;
    if ((e.kind === 'pickup' && e.c.pickup.doneAt) || (e.kind === 'groom' && e.c.groom.doneAt) || (e.kind === 'aqua' && e.c.aqua.startedAt) || (e.kind === 'ceremony' && e.c.ceremony.doneAt)) return;
    const quick = { pickup: 'pickupDone', groom: 'groomDone' }[e.kind];
    e.staff.forEach(sid => { if (staffNotify(sid, { kind: 'remind', title: `${Math.round((st - now) / 60000)} 分鐘後：${EV_LABEL[e.kind]}`, body: evText(e), caseId: e.c.id, key: `rem:${e.kind}:${e.c.id}:${e.start}:${sid}`, actions: ['open', quick, 'ack'].filter(Boolean), needAck: false })) n++; });
  });
  return n;
}
/** 每小時：逾期與異常，同一件事每天最多提醒一次 */
function jobOverdue() {
  const d = today(), before = S.staffMsgs.length;
  S.cases.forEach(c => {
    if (c.status === 'closed') return;
    if (c.freezer?.inAt && !c.freezer.outAt && freezerDays(c) >= FREE_FREEZER_DAYS - 1)
      notifyMany([...staffByRole('客服'), ...managers()].map(s => s.id), { kind: 'alert', title: `冰存第 ${freezerDays(c)} 天：${c.pet.name}`, body: freezerDays(c) > FREE_FREEZER_DAYS ? `已超過免費期，每日加收 ${FREEZER_FEE}，請聯絡飼主。` : '免費期即將到期，請聯絡飼主約定儀式或水化時間。', caseId: c.id, key: `fz:${c.id}:${d}`, needAck: true });
    if (c.status === 'lead' && daysBetween(c.createdAt, d) >= 2)
      notifyMany([c.owners.lead || staffByRole('客服')[0]?.id], { kind: 'alert', title: `潛客 ${daysBetween(c.createdAt, d)} 天未跟進：${c.pet.name}`, body: `${c.customer.name} ${c.customer.phone}`, caseId: c.id, key: `lead:${c.id}:${d}` });
    if (c.bone?.method === '線上' && c.bone.requestedAt && !c.bone.confirmedAt && (new Date() - parseDT(c.bone.requestedAt)) / 36e5 >= 24)
      notifyMany(staffByRole('客服').map(s => s.id), { kind: 'alert', title: `飼主超過 24 小時未確認骨骼：${c.pet.name}`, body: `請致電 ${c.customer.name} ${c.customer.phone}`, caseId: c.id, key: `bone:${c.id}:${d}`, needAck: true });
    if (c.status === 's3' && c.ceremony?.type === '告別式' && c.ceremony.start && !c.ceremony.doneAt && (parseDT(c.ceremony.start) - new Date()) / 36e5 < 36 && !Object.keys(CHECK_ITEMS).every(k => c.ceremony.checklist?.[k]))
      notifyMany(c.ceremony.staffIds, { kind: 'alert', title: `告別式備品未檢核：${c.pet.name}`, body: `${nice(c.ceremony.start)}\n未完成：${Object.entries(CHECK_ITEMS).filter(([k]) => !c.ceremony.checklist?.[k]).map(([, v]) => v).join('、')}`, caseId: c.id, key: `chk:${c.id}:${d}` });
    c.subOrders.forEach(o => {
      if (o.status !== '已交付' && o.orderedAt && daysBetween(o.orderedAt, d) >= 5)
        notifyMany([c.owners.s5, ...staffByRole('精工').map(s => s.id)], { kind: 'alert', title: `委外子單逾期：${o.name}`, body: `${c.pet.name}・${o.vendor}・已 ${daysBetween(o.orderedAt, d)} 天（${o.status}）`, caseId: c.id, key: `sub:${o.id}:${d}` });
    });
  });
  return S.staffMsgs.length - before;
}
/** 每 10 分鐘：任務超過門檻沒按「收到」→ 上報店長 */
function jobEscalate() {
  const now = new Date(); let n = 0;
  S.staffMsgs.filter(m => m.needAck && !m.ackAt && !m.escalatedAt && m.kind !== 'escalate' && !managers().some(x => x.id === m.to) && (now - parseDT(m.at)) / 60000 >= S.escalateMin).forEach(m => {
    m.escalatedAt = nowDT();
    managers().forEach(mg => { staffNotify(mg.id, { kind: 'escalate', title: `${staffName(m.to)} 超過 ${S.escalateMin} 分鐘未回應`, body: `${NOTIFY_KIND[m.kind]}：${m.title}\n發送於 ${nice(m.at)}`, caseId: m.caseId }); n++; });
  });
  return n;
}
const JOBS = {
  digest: { name: '明日行程', when: '每晚 20:00', fn: jobDigest },
  remind: { name: '開工前 1 小時提醒', when: '每 10 分鐘', fn: jobReminders },
  overdue: { name: '逾期與異常檢查', when: '每小時', fn: jobOverdue },
  escalate: { name: '未回應上報店長', when: '每 10 分鐘', fn: jobEscalate },
};
function runJob(k) { const n = JOBS[k].fn(); S.jobs[k] = { at: nowDT(), n }; return n; }
/** 模擬後端排程：開頁面時與每分鐘跑一次；明日行程只在 20:00 後自動發 */
function autoScheduler() {
  const before = S.staffMsgs.length;
  runJob('remind'); runJob('overdue'); runJob('escalate');
  if (new Date().getHours() >= 20) runJob('digest');
  if (S.staffMsgs.length !== before) { save(); if (typeof render === 'function' && !$('#modal:not(.hidden)') && !document.activeElement?.matches('input,textarea,select')) render(); }
}

/* ---------- 從 LINE 訊息上直接操作 ---------- */
const QUICK = {
  pickupDone: { label: '完成接體', ok: c => c.status === 's2' && c.pickup?.driverId && !c.pickup.doneAt, run: c => { c.pickup.doneAt = nowDT(); addLog(c, '完成接體（從 LINE 回報）'); } },
  groomDone: { label: '美容完成', ok: c => c.groom && !c.groom.doneAt, run: c => { c.groom.doneAt = nowDT(); addLog(c, '美容淨身完成（從 LINE 回報）'); } },
};
function staffUnread(id) { return S.staffMsgs.filter(m => m.to === id && !m.readAt).length; }

/** 估算推播則數與 LINE 官方帳號方案（LINE WORKS 依人頭計費，不按則數） */
function monthlyPushStats(month = today().slice(0, 7)) {
  const n = S.staffMsgs.filter(m => m.at.startsWith(month)).length;
  const days = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
  const elapsed = month === today().slice(0, 7) ? new Date().getDate() : days;
  const projected = Math.round(n / Math.max(1, elapsed) * days);
  const plan = OA_PLANS.find(p => projected <= p.quota) || OA_PLANS.at(-1);
  return { n, projected, plan };
}

/* ---------- 個人行事曆（.ics） ---------- */
function icsFor(staffId) {
  const st = staff(staffId);
  const f = s => s.replace(/[-:]/g, '') + '00';
  const escI = s => String(s).replace(/[\\;,]/g, m => '\\' + m).replace(/\n/g, '\\n');
  const evs = events().filter(e => e.staff.includes(staffId) && parseDT(e.end) > addDays(new Date(), -7));
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//pet-aquamation//prototype//ZH', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${escI(st.name + ' 的工作行程')}`, 'X-WR-TIMEZONE:Asia/Taipei'];
  evs.forEach(e => lines.push('BEGIN:VEVENT', `UID:${e.kind}-${e.c.id}-${staffId}@pet-aquamation`, `DTSTAMP:${f(nowDT())}`, `DTSTART;TZID=Asia/Taipei:${f(e.start)}`, `DTEND;TZID=Asia/Taipei:${f(e.end)}`,
    `SUMMARY:${escI(EV_LABEL[e.kind] + '・' + e.c.pet.name)}`, `LOCATION:${escI(e.kind === 'pickup' ? e.c.pickup.address : e.kind === 'ret' ? e.c.customer.address : resource(e.res)?.name || '')}`,
    `DESCRIPTION:${escI(`案件 ${e.c.no}\n飼主 ${e.c.customer.name} ${e.c.customer.phone}`)}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:工作提醒', 'TRIGGER:-PT60M', 'END:VALARM', 'END:VEVENT'));
  lines.push('END:VCALENDAR');
  return { text: lines.join('\r\n'), count: evs.length };
}

/* ---------- 示範訊息 ---------- */
function seedStaffMsgs() {
  const back = (m, min) => { m.at = fmtDT(addMin(new Date(), -min)); return m; };
  const byName = n => S.cases.find(c => c.pet.name === n);
  const dd = byName('豆豆'), qq = byName('球球'), xm = byName('小米'), bd = byName('布丁'), kl = byName('可樂');
  if (dd) { const m = back(staffNotify(dd.pickup.driverId, { kind: 'task', title: `接體派單：${dd.pickup.date} ${PICKUP_SLOTS.pm.name}（併車 2 點）`, body: routeText(dd), caseId: dd.id, actions: ['open', 'pickupDone', 'ack'] }), 300); m.readAt = m.ackAt = fmtDT(addMin(new Date(), -290)); }
  if (qq) { back(staffNotify(qq.groom.groomerId, { kind: 'task', title: `美容派工：${nice(qq.groom.start)}`, body: `${qq.pet.name}（${qq.pet.species} ${qq.pet.weight}kg）\n告別式在 ${nice(qq.ceremony.start)}`, caseId: qq.id, actions: ['open', 'groomDone', 'ack'] }), 45); }
  if (xm) { const m = back(staffNotify(xm.aqua.techId, { kind: 'task', title: `水化派工：${nice(xm.aqua.start)}`, body: `${xm.pet.name}・${resource(xm.aqua.machineId)?.name}\n開始前須在現場掃碼核對`, caseId: xm.id }), 600); m.readAt = m.ackAt = fmtDT(addMin(new Date(), -590)); }
  if (bd) { back(staffNotify(bd.owners.s4, { kind: 'info', title: `已傳骨骼照片給飼主：${bd.pet.name}`, body: '等待飼主線上確認，確認後會再通知你。', caseId: bd.id }), 900); }
  if (kl) { back(staffNotify(kl.owners.s5, { kind: 'task', title: `${kl.pet.name} 進入「${stage('s5').name}」`, body: `你是這個階段的負責人。\n下一步：委外紀念品子單全部交付`, caseId: kl.id }), 2000).readAt = fmtDT(addMin(new Date(), -1990)); }
  S.staffMsgs.sort((a, b) => a.at.localeCompare(b.at));
}
