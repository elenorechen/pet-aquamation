/* =========================================================
   員工通知：兩個 LINE 官方帳號
   - 飼主帳號（對外、需認證）：通知飼主，c.notices
   - 員工帳號（內部、不需認證）：只推「緊急」，其餘只進系統收件匣（免費）
     · 推 LINE：警示、上報、當天接體、12 小時內開始的派工、非 LINE 來源的新諮詢、
       未確認任務的催促（同一人合併成一則）、每日異常彙整（每人每天一則）
     · 只進系統：一般派工、轉階段、開工前提醒（手機行事曆也會提醒）、明日行程
     · 員工在 LINE 傳「明天／今天／待辦」，系統用回覆訊息回答，不計推播額度
   兩個帳號要建在同一個 Provider 底下，員工的 LINE userId 才會一致
   正式版：由後端排程（cron）執行同樣的規則，經 Messaging API 推播／回覆
   ========================================================= */
'use strict';

const NOTIFY_KIND = { task: '任務', remind: '提醒', alert: '警示', digest: '明日行程', info: '通知', escalate: '上報', reply: '回覆' };
const NOTIFY_ICON = { task: 'pin', remind: 'alarm', alert: 'alert', digest: 'calday', info: 'chat', escalate: 'urgent', reply: 'chat' };
// LINE 官方帳號台灣方案（2026-11-01 起，未稅）；推播按「收件人數」計則
const OA_NAME = { staff: '安息水化・員工專用', owner: '安息水化' };
const VIA_LABEL = { line: 'LINE 推播・計費', reply: 'LINE 回覆・免費', app: '僅系統收件匣・免費' };
const OA_PLANS = [{ name: '輕用量', fee: 0, quota: 200 }, { name: '中用量', fee: 1000, quota: 3000 }, { name: '高用量', fee: 1400, quota: 6000 }];

function ensureNotifyState() {
  S.staffMsgs ??= [];
  S.sent ??= {};          // 排程去重：同一件事只推一次
  S.jobs ??= {};          // 各排程最後執行時間
  S.escalateMin ??= 30;   // 任務多久沒按「收到」就上報店長
  S.staffMsgs.forEach(m => { m.via ??= 'line'; });   // 舊資料：當時都是推播
}
/** 12 小時內（或已過）要開始 */
const isSoon = (dt, h = 12) => dt && parseDT(dt) - new Date() < h * 36e5;

const staffByRole = role => { const all = S.staff.filter(s => s.role === role && isActive(s)), on = all.filter(s => worksOn(s, today())); return on.length ? on : all; };
const managers = () => S.staff.filter(s => isAdmin(s) && isActive(s));
/** 還等著員工按「收到」（案件取消後，相關任務會關閉） */
const pendingAck = m => m.needAck && !m.ackAt && !m.voidAt;

/** 通知一位員工。一律進系統收件匣；via='line' 才同時推到員工 LINE 帳號（計費）。
 *  actions：open | ack | inbox | pickupDone | groomDone */
function staffNotify(to, { kind = 'info', title, body = '', caseId = null, actions, needAck, key, urgent = false, via, job }) {
  if (!to) return null;
  if (key) { if (S.sent[key]) return null; S.sent[key] = nowDT(); }
  needAck ??= kind === 'task' || kind === 'escalate';
  actions ??= [caseId ? 'open' : null, needAck ? 'ack' : null].filter(Boolean);
  via ??= urgent || kind === 'alert' || kind === 'escalate' ? 'line' : 'app';
  // 同一件工作重新派給同一人（例如改時間）：舊的那則不用再回覆
  if (job && caseId) voidTasks(caseId, to, [job]);
  const m = { id: uid(), to, at: nowDT(), kind, title, body, caseId, actions, needAck, via, job: job || null, readAt: null, ackAt: null, nudgedAt: null, escalatedAt: null };
  S.staffMsgs.push(m);
  if (to === S.actorId && document.body.dataset.mode === 'admin') { toast(`${via === 'line' ? 'LINE' : '系統'}｜${NOTIFY_KIND[kind]}：${title}`, NOTIFY_ICON[kind]); setTimeout(updateBell); }
  return m;
}
const notifyMany = (ids, opt) => [...new Set(ids.filter(Boolean))].forEach(id => staffNotify(id, { ...opt, key: opt.key ? opt.key + ':' + id : undefined }));
/** 關掉某人在某案件上還沒按「收到」的任務（job：pickup／ceremony／groom／aqua／ret／owner:s2…） */
function voidTasks(caseId, sid, jobs) {
  let n = 0;
  S.staffMsgs.forEach(m => { if (m.caseId === caseId && (sid == null || m.to === sid) && jobs.includes(m.job) && pendingAck(m)) { m.voidAt = nowDT(); n++; } });
  return n;
}
/** 工作改派給別人或取消：通知原本的人，並關掉他的舊任務。quiet＝只進系統收件匣 */
function onUnassigned(c, sid, jobs, what, when, quiet = false) {
  if (!sid) return;
  voidTasks(c.id, sid, jobs);
  staffNotify(sid, { urgent: !quiet && !!when && isSoon(when), kind: 'info', title: `不用處理了：${c.pet.name}・${what}`, body: `${what}${when ? `（${when.length > 10 ? nice(when) : when}）` : ''}已改由其他人負責或取消。\n案件 ${c.no}`, caseId: c.id, needAck: false });
}

/* ---------- 事件觸發 ---------- */
const nextTodo = c => checklist(c).find(x => !x.ok)?.t;
function onStageEnter(c) {
  const o = c.owners[c.status];
  if (c.status === 'closed') { notifyMany(managers().map(m => m.id), { kind: 'info', title: `${c.pet.name} 已結案`, body: `收款 ${money(paid(c))}${c.share?.amount ? `，特約商分潤 ${money(c.share.amount)}` : ''}`, caseId: c.id }); return; }
  staffNotify(o, { kind: 'task', title: `${c.pet.name} 進入「${stage(c.status).name}」`, body: `你是這個階段的負責人。\n下一步：${nextTodo(c) || '—'}\n案件 ${c.no}`, caseId: c.id, job: 'owner:' + c.status });
}
function onCaseCancelled(c, im, reason) {
  const body = `原因：${reason}\n${im.items.length ? '已取消：\n' + im.items.map(x => '・' + x).join('\n') : ''}\n原本排給你的工作不用再處理。`;
  const soon = c.pickup && !c.pickup.doneAt && c.pickup.date <= today();
  notifyMany(im.staffIds, { urgent: soon, kind: 'info', title: `${c.pet.name} 已取消`, body, caseId: c.id, needAck: false });
  notifyMany(managers().map(m => m.id).filter(id => id !== actor().id && !im.staffIds.includes(id)), { kind: 'info', title: `${c.pet.name} 已取消（${actor().name}）`, body: body + (c.cancel.refund ? `\n退款 ${money(c.cancel.refund)}` : ''), caseId: c.id, needAck: false });
}
function onOwnerChange(c, id) { staffNotify(id, { kind: 'task', title: `${c.pet.name} 改由你負責`, body: `階段：${stage(c.status).name}\n下一步：${nextTodo(c) || '—'}`, caseId: c.id, job: 'owner:' + c.status }); }
function routeText(c) {
  const stops = [c, ...routeMates(c)];
  return stops.map((x, i) => `${i + 1}. ${x.pet.name}（${x.pet.species} ${x.pet.weight}kg）${x.pickup.address}${x.pickup.doneAt ? '（已接）' : ''}`).join('\n');
}
function onPickupDispatched(c) {
  const p = c.pickup; const n = routeMates(c).length + 1;
  staffNotify(p.driverId, { urgent: p.date <= today(), kind: 'task', title: `接體派單：${p.date} ${PICKUP_SLOTS[p.slot].name}${n > 1 ? `（併車 ${n} 點）` : ''}`, body: routeText(c) + `\n\n地圖：https://maps.google.com/?q=${encodeURIComponent(p.address)}`, caseId: c.id, actions: ['open', 'pickupDone', 'ack'], job: 'pickup' });
}
function onCeremonyLocked(c) {
  const cer = c.ceremony;
  notifyMany(cer.staffIds, { urgent: isSoon(cer.start), kind: 'task', title: `告別式派工：${nice(cer.start)}`, body: `${c.pet.name}・${resource(cer.hallId)?.name}\n備品：${cerItems(c).map(([, l]) => l).join('、')}\n飼主 ${c.customer.name} ${c.customer.phone}`, caseId: c.id, job: 'ceremony' });
  if (c.groom && !c.groom.doneAt) staffNotify(c.groom.groomerId, { urgent: isSoon(c.groom.start), kind: 'task', title: `美容派工：${nice(c.groom.start)}`, body: `${c.pet.name}（${c.pet.species} ${c.pet.weight}kg）\n告別式在 ${nice(cer.start)}`, caseId: c.id, actions: ['open', 'groomDone', 'ack'], job: 'groom' });
}
function onAquaLocked(c) {
  if (!c.aqua.techId) return notifyMany(managers().map(m => m.id), { kind: 'info', title: `水化還沒指派技師：${c.pet.name}`, body: `${nice(c.aqua.start)}・${resource(c.aqua.machineId)?.name}\n機台已鎖定，請指派技師或安排值班人員`, caseId: c.id, needAck: false });
  staffNotify(c.aqua.techId, { urgent: isSoon(c.aqua.start), kind: 'task', title: `水化派工：${nice(c.aqua.start)}`, body: `${c.pet.name}・${resource(c.aqua.machineId)?.name}\n開始前須在現場掃碼核對（LINE 上不能代按開始）`, caseId: c.id, job: 'aqua' }); }
function onReturnDispatched(c) { staffNotify(c.ret.driverId, { urgent: isSoon(c.ret.start), kind: 'task', title: `返家派車：${nice(c.ret.start)}`, body: `送 ${c.pet.name} 回家\n${c.customer.address}\n飼主 ${c.customer.name} ${c.customer.phone}`, caseId: c.id, job: 'ret' }); }
function onScanMismatch(c, where, input) {
  notifyMany(managers().map(m => m.id), { kind: 'alert', title: `掃碼不符：${c.pet.name}（${where}）`, body: `操作者 ${actor().name} 輸入「${input || '空白'}」，系統已擋下作業。請確認是否拿錯遺體袋。`, caseId: c.id, needAck: true });
}
function onOwnerAction(c, text) { staffNotify(c.owners[c.status] || managers()[0]?.id, { kind: 'info', title: `飼主動作：${c.pet.name}`, body: text, caseId: c.id }); }
// LINE 來的諮詢，客服已經在官方帳號管理 App 收到聊天通知（免費），不用再推一次
function onNewLead(c) {
  // 夜間（21:00–08:00）同時通知今晚的待命人員
  const h = new Date().getHours();
  if (h >= 21 || h < 8) { const d = h < 8 ? dayOffset(-1) : today(); (S.oncallRoles || []).forEach(role => { const id = oncallOf(d, role); if (id) staffNotify(id, { urgent: true, kind: 'task', title: `夜間諮詢：${c.pet.name}`, body: `你是今晚的待命${role}，可能需要出勤\n${c.customer.name} ${c.customer.phone}\n${c.customer.address || ''}`, caseId: c.id }); }); }
  notifyMany(staffByRole('客服').map(s => s.id), { urgent: c.source !== 'LINE', kind: 'task', title: `新的${c.source}諮詢：${c.pet.name}`, body: `${c.customer.name} ${c.customer.phone}\n${c.note || ''}`, caseId: c.id }); }

/* ---------- 排程觸發 ---------- */
const evText = e => `${e.kind === 'pickup' ? PICKUP_SLOTS[e.c.pickup.slot].name : hm(e.start) + '–' + hm(e.end)} ${EV_LABEL[e.kind]}${e.res ? '・' + resource(e.res)?.name : ''}・${e.c.pet.name}`;

function scheduleText(sid, date) {
  const mine = events().filter(e => e.start.startsWith(date) && e.staff.includes(sid)).sort((a, b) => a.start.localeCompare(b.start));
  const oc = isOncall(sid, date) ? `\n夜間待命 ${ONCALL_HOURS}（被叫出勤時請按「待命出勤」）` : '';
  return (mine.length ? mine.map(evText).join('\n') : '目前沒有排定的工作，有新派工會再通知你。') + oc;
}
/** 每晚 20:00：明日行程放進系統收件匣（不推 LINE；想在 LINE 看就傳「明天」） */
function jobDigest() {
  const tmr = dayOffset(1); let n = 0;
  S.staff.filter(s => worksOn(s, tmr)).forEach(s => {
    if (staffNotify(s.id, { kind: 'digest', title: `明日行程 ${tmr.slice(5)} ${dowLabel(tmr)}`, body: scheduleText(s.id, tmr), key: `dig:${tmr}:${s.id}`, actions: [], needAck: false, via: 'app' })) n++;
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
    e.staff.forEach(sid => { if (staffNotify(sid, { via: 'app', kind: 'remind', title: `${Math.round((st - now) / 60000)} 分鐘後：${EV_LABEL[e.kind]}`, body: evText(e), caseId: e.c.id, key: `rem:${e.kind}:${e.c.id}:${e.start}:${sid}`, actions: ['open', quick].filter(Boolean), needAck: false })) n++; });
  });
  return n;
}
/** 每小時：逾期與異常。每件進系統收件匣；LINE 只推一則「今日彙整」給每位相關人員（每天一次） */
function jobOverdue() {
  const d = today(), before = S.staffMsgs.length;
  const notifyMany = (ids, opt) => [...new Set(ids.filter(Boolean))].forEach(id => staffNotify(id, { ...opt, via: 'app', key: opt.key ? opt.key + ':' + id : undefined }));
  S.cases.forEach(c => {
    if (isDone(c)) return;
    if (fzAccruing(c) && freezerBillDays(c) >= FREE_FREEZER_DAYS - 1) {
      notifyMany([...staffByRole('客服'), ...managers()].map(s => s.id), { kind: 'alert', title: `冰存第 ${freezerDays(c)} 天：${c.pet.name}`, body: freezerBillDays(c) > FREE_FREEZER_DAYS ? `已超過免費期，每日加收 ${FREEZER_FEE}，請聯絡飼主。` : '免費期即將到期，請聯絡飼主約定儀式或水化時間。', caseId: c.id, key: `fz:${c.id}:${d}`, needAck: true });
      // 飼主也要知道：到期前一天提醒一次、開始計費那天再說一次
      const left = FREE_FREEZER_DAYS - freezerBillDays(c);
      const k = left > 0 ? `fzown:${c.id}:soon` : `fzown:${c.id}:fee`;
      if (!S.sent[k]) { S.sent[k] = nowDT(); notify(c, left > 0 ? `${c.pet.name}在冰櫃安置的免費期剩 ${left} 天（共 ${FREE_FREEZER_DAYS} 天）。約定好告別式或水化日期後就不再加收，方便時請回覆我們，或來電討論。` : `${c.pet.name}的冰櫃安置已超過 ${FREE_FREEZER_DAYS} 天免費期，從今天起每日加收 ${money(FREEZER_FEE)}，約定好告別式或水化日期後就停止計費。`); }
    }
    if (c.status === 'lead' && daysBetween(c.createdAt, d) >= 2)
      notifyMany([c.owners.lead || staffByRole('客服')[0]?.id], { kind: 'alert', title: `潛客 ${daysBetween(c.createdAt, d)} 天未跟進：${c.pet.name}`, body: `${c.customer.name} ${c.customer.phone}`, caseId: c.id, key: `lead:${c.id}:${d}` });
    if (c.bone?.method === '線上' && c.bone.requestedAt && !c.bone.confirmedAt && !(c.bone.question && !c.bone.question.resolvedAt) && (new Date() - parseDT(c.bone.requestedAt)) / 36e5 >= 24)
      notifyMany(staffByRole('客服').map(s => s.id), { kind: 'alert', title: `飼主超過 24 小時未確認骨骼：${c.pet.name}`, body: `請致電 ${c.customer.name} ${c.customer.phone}`, caseId: c.id, key: `bone:${c.id}:${d}`, needAck: true });
    if (c.status === 's3' && c.ceremony?.type === '告別式' && c.ceremony.start && !c.ceremony.doneAt && (parseDT(c.ceremony.start) - new Date()) / 36e5 < 36 && !cerChecked(c))
      notifyMany(c.ceremony.staffIds, { kind: 'alert', title: `告別式備品未檢核：${c.pet.name}`, body: `${nice(c.ceremony.start)}\n未完成：${cerItems(c).filter(([k]) => !c.ceremony.checklist?.[k]).map(([, v]) => v).join('、')}`, caseId: c.id, key: `chk:${c.id}:${d}` });
    c.subOrders.forEach(o => {
      if (o.status !== '已交付' && o.orderedAt && daysBetween(o.orderedAt, d) >= 5)
        notifyMany([c.owners.s5, ...staffByRole('精工').map(s => s.id)], { kind: 'alert', title: `委外子單逾期：${o.name}`, body: `${c.pet.name}・${o.vendor}・已 ${daysBetween(o.orderedAt, d)} 天（${o.status}）`, caseId: c.id, key: `sub:${o.id}:${d}` });
    });
  });
  S.staffMsgs.slice(before).forEach(m => { m.ovd = true; });
  // LINE 彙整：每人每天一則，只發給「現在在班」的人；半夜或下班後產生的異常，留到他下次上班一起發
  const h = new Date().getHours(), by = {};
  if (h >= 8 && h < 21) {
    const since = fmtDT(addDays(new Date(), -2));
    S.staffMsgs.filter(m => m.ovd && !m.summed && m.at >= since).forEach(m => (by[m.to] ??= []).push(m));
    Object.entries(by).forEach(([to, list]) => {
      if (S.sent[`ovd:${d}:${to}`] || !dutySince(to)) return;
      list.forEach(m => { m.summed = true; });
      staffNotify(to, { kind: 'alert', title: `今日待處理異常 ${list.length} 件`, body: list.map(m => '・' + m.title).join('\n') + '\n詳情請到系統收件匣處理', key: `ovd:${d}:${to}`, actions: ['inbox'], needAck: false, via: 'line' });
    });
  }
  return S.staffMsgs.length - before;
}
/** 每 10 分鐘：沒按「收到」的任務
 *  只在系統裡的 → 超過門檻先用 LINE 催本人（同一人合併成一則）
 *  已推過 LINE（或催過）→ 再超過門檻就上報店長
 *  下班、休假中的人不催：等他上班（或開始夜間待命）後才開始計時 */
function jobEscalate() {
  const now = new Date(), lim = S.escalateMin * 60000, nudge = {}; let n = 0;
  S.staffMsgs.filter(m => pendingAck(m) && !m.escalatedAt && m.kind !== 'escalate').forEach(m => {
    const since = dutySince(m.to); if (!since) return;
    const t0 = Math.max(parseDT(m.nudgedAt || m.at), since);
    if (m.via === 'app' && !m.nudgedAt) { if (now - t0 >= lim) (nudge[m.to] ??= []).push(m); return; }
    if (managers().some(x => x.id === m.to) || now - t0 < lim) return;
    m.escalatedAt = nowDT();
    const onMg = managers().filter(x => dutySince(x.id));
    (onMg.length ? onMg : managers()).forEach(mg => { staffNotify(mg.id, { kind: 'escalate', title: `${staffName(m.to)} 超過 ${S.escalateMin} 分鐘未回應`, body: `${NOTIFY_KIND[m.kind]}：${m.title}\n發送於 ${nice(m.at)}`, caseId: m.caseId }); n++; });
  });
  Object.entries(nudge).forEach(([to, list]) => {
    const t = nowDT(); list.forEach(m => { m.nudgedAt = t; });
    staffNotify(to, { kind: 'remind', title: `你有 ${list.length} 則任務還沒按「收到」`, body: list.map(m => '・' + m.title).join('\n') + `\n請到系統收件匣確認，再 ${S.escalateMin} 分鐘沒回應會上報店長`, actions: ['inbox'], needAck: false, via: 'line' }); n++;
  });
  return n;
}
const JOBS = {
  digest: { name: '明日行程（系統內）', when: '每晚 20:00', fn: jobDigest },
  remind: { name: '開工前 1 小時提醒（系統內）', when: '每 10 分鐘', fn: jobReminders },
  overdue: { name: '逾期與異常（LINE 每日彙整）', when: '每小時', fn: jobOverdue },
  escalate: { name: '未確認任務：催促與上報', when: '每 10 分鐘', fn: jobEscalate },
  attendance: { name: '上班未打卡提醒', when: '每 10 分鐘', fn: () => jobAttendance() },
};
function runJob(k) { const n = JOBS[k].fn(); S.jobs[k] = { at: nowDT(), n }; return n; }
/** 模擬後端排程：開頁面時與每分鐘跑一次；明日行程只在 20:00 後自動發 */
function autoScheduler() {
  const before = S.staffMsgs.length;
  ensureRosterMonths();
  runJob('remind'); runJob('overdue'); runJob('escalate'); runJob('attendance');
  if (new Date().getHours() >= 20) runJob('digest');
  if (S.staffMsgs.length !== before) { save(); if (typeof render === 'function' && !$('#modal:not(.hidden)') && !document.activeElement?.matches('input,textarea,select')) render(); }
}

/* ---------- 從 LINE 訊息上直接操作 ---------- */
const QUICK = {
  pickupDone: { label: '完成接體', ok: c => c.status === 's2' && c.pickup?.driverId && !c.pickup.doneAt, run: c => { c.pickup.doneAt = nowDT(); addLog(c, '完成接體（從 LINE 回報）'); } },
  groomDone: { label: '美容完成', ok: c => c.groom && !c.groom.doneAt, run: c => { c.groom.doneAt = nowDT(); addLog(c, '美容淨身完成（從 LINE 回報）'); } },
};
/** 員工回覆「收到」（where：LINE／系統） */
function ackMsg(m, where = 'LINE') {
  if (m.ackAt || m.voidAt) return false;
  m.ackAt = nowDT(); m.readAt ||= m.ackAt;
  const c = m.caseId && getCase(m.caseId);
  if (c && m.kind === 'task') addLog(c, `${staffName(m.to)} 在 ${where} 回覆「收到」：${m.title}`, staffName(m.to));
  return true;
}
/** 從訊息上直接回報完成；以收件人的身分寫入紀錄 */
function quickMsg(m, a) {
  const c = getCase(m.caseId); if (!c || !QUICK[a]?.ok(c)) return false;
  const prev = S.actorId; S.actorId = m.to; QUICK[a].run(c); S.actorId = prev;
  m.ackAt ||= nowDT(); return true;
}
/** 飼主確認骨骼／提出疑問（進度頁與 LINE 共用） */
const boneWaiting = c => !!(c.bone?.method === '線上' && c.bone.requestedAt && !c.bone.confirmedAt) && c.status !== 'cancelled';
function ownerBoneOk(c, where) {
  if (!boneWaiting(c)) return false;
  c.bone.confirmedAt = nowDT();
  if (c.bone.question && !c.bone.question.resolvedAt) { c.bone.question.resolvedAt = nowDT(); c.bone.question.by = '飼主確認'; }
  addLog(c, `飼主於${where}線上確認骨骼`, '飼主'); onOwnerAction(c, `飼主已在${where}確認骨骼。請與飼主確認骨灰處理方式，再掃碼入罐。`);
  return true;
}
function ownerBoneAsk(c, t) {
  if (!boneWaiting(c)) return false;
  c.bone.question = { text: t, at: nowDT() };
  addLog(c, `飼主對骨骼照片有疑問：${t}`, '飼主');
  notifyMany([...new Set([c.owners.s4, c.owners.s1].filter(Boolean))], { urgent: true, kind: 'task', title: `飼主對骨骼照片有疑問：${c.pet.name}`, body: `${t}\n請致電 ${c.customer.name} ${c.customer.phone} 說明`, caseId: c.id, job: 'boneq' });
  return true;
}
const inInbox = m => m.via === 'line' || m.via === 'app';
function staffUnread(id) { return S.staffMsgs.filter(m => m.to === id && inInbox(m) && !m.readAt).length; }

/* ---------- 員工在 LINE 主動查詢（回覆訊息，不計推播額度） ---------- */
const QUERIES = ['明天', '今天', '待辦'];
function staffQuery(sid, text) {
  const q = text.trim(); if (!q) return;
  const at = nowDT();
  S.staffMsgs.push({ id: uid(), to: sid, at, kind: 'me', title: q, body: '', actions: [], via: 'in', readAt: at });
  let title, body;
  if (q.includes('明')) { const d = dayOffset(1); title = `明日行程 ${d.slice(5)} ${dowLabel(d)}`; body = `班別：${shiftText(rosterCode(staff(sid), d), staff(sid).role, d)}\n` + (worksOn(staff(sid), d) ? scheduleText(sid, d) : '明天休假，好好休息'); }
  else if (q.includes('今')) { const d = today(); title = `今日行程 ${d.slice(5)} ${dowLabel(d)}`; body = `班別：${shiftText(rosterCode(staff(sid), d), staff(sid).role, d)}\n` + scheduleText(sid, d); }
  else if (q.includes('待辦') || q.includes('任務')) {
    const pend = S.staffMsgs.filter(m => m.to === sid && pendingAck(m));
    const mine = S.cases.filter(c => !isDone(c) && c.owners[c.status] === sid).map(c => `・${c.pet.name}（${stage(c.status).name}）下一步：${nextTodo(c) || '—'}`);
    title = '你的待辦'; body = [pend.length ? `未確認任務 ${pend.length} 則：\n` + pend.map(m => '・' + m.title).join('\n') : '沒有未確認的任務', mine.length ? `你負責的案件：\n${mine.join('\n')}` : ''].filter(Boolean).join('\n\n');
  } else { title = '可以這樣問我'; body = '傳「明天」看明日行程\n傳「今天」看今日行程\n傳「待辦」看還沒確認的任務'; }
  S.staffMsgs.push({ id: uid(), to: sid, at, kind: 'reply', title, body, actions: ['inbox'], via: 'reply', readAt: at });
}

/* ---------- 費用：兩個官方帳號 ---------- */
const planFor = n => OA_PLANS.find(p => n <= p.quota) || OA_PLANS.at(-1);
/** 本月實際推播則數，換算成整月 */
function monthlyPushStats(month = today().slice(0, 7)) {
  const days = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
  const elapsed = month === today().slice(0, 7) ? new Date().getDate() : days;
  const proj = n => Math.round(n / Math.max(1, elapsed) * days);
  const sm = S.staffMsgs.filter(m => m.at.startsWith(month));
  const staffPush = sm.filter(m => m.via === 'line').length;
  const staffFree = sm.filter(m => m.via === 'app' || m.via === 'reply').length;
  const ownerPush = S.cases.flatMap(c => c.notices).filter(x => x.at.startsWith(month)).length;
  return { staffPush, staffFree, ownerPush, staff: proj(staffPush), owner: proj(ownerPush) };
}
/** 依每月案量試算三種做法的月費（假設值見畫面說明） */
function costScenarios(cases, staffN = S.staff.length) {
  const owner = cases * 8;
  const staffUrgent = Math.round(cases * 1.8) + 60;            // 當天接體 1＋非 LINE 新諮詢 0.5＋催促 0.3／案；每日異常彙整約 2 人 × 30 天
  const staffAll = cases * 14 + staffN * 30;                    // 派工與轉階段 10＋開工前提醒 4／案；每人每晚明日行程
  const fee = arr => arr.reduce((s, x) => s + planFor(x.n).fee, 0);
  return [
    { name: '分兩個帳號，員工只推緊急（目前設定）', acc: [{ l: '員工帳號', n: staffUrgent }, { l: '飼主帳號', n: owner }] },
    { name: '合成一個帳號，員工也只推緊急', acc: [{ l: '同一帳號', n: staffUrgent + owner }] },
    { name: '合成一個帳號，員工訊息全部推 LINE', acc: [{ l: '同一帳號', n: staffAll + owner }] },
  ].map(s => ({ ...s, fee: fee(s.acc) }));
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
  if (dd) { const m = back(staffNotify(dd.pickup.driverId, { urgent: dd.pickup.date <= today(), kind: 'task', title: `接體派單：${dd.pickup.date} ${PICKUP_SLOTS.pm.name}（併車 2 點）`, body: routeText(dd), caseId: dd.id, actions: ['open', 'pickupDone', 'ack'], job: 'pickup' }), 300); m.readAt = m.ackAt = fmtDT(addMin(new Date(), -290)); }
  if (qq) { back(staffNotify(qq.groom.groomerId, { kind: 'task', title: `美容派工：${nice(qq.groom.start)}`, body: `${qq.pet.name}（${qq.pet.species} ${qq.pet.weight}kg）\n告別式在 ${nice(qq.ceremony.start)}`, caseId: qq.id, actions: ['open', 'groomDone', 'ack'], job: 'groom' }), 45); }
  if (xm) { const m = back(staffNotify(xm.aqua.techId, { kind: 'task', title: `水化派工：${nice(xm.aqua.start)}`, body: `${xm.pet.name}・${resource(xm.aqua.machineId)?.name}\n開始前須在現場掃碼核對`, caseId: xm.id, job: 'aqua' }), 600); m.readAt = m.ackAt = fmtDT(addMin(new Date(), -590)); }
  if (bd) { back(staffNotify(bd.owners.s4, { kind: 'info', title: `已傳骨骼照片給飼主：${bd.pet.name}`, body: '等待飼主線上確認，確認後會再通知你。', caseId: bd.id }), 900); }
  if (kl) { back(staffNotify(kl.owners.s5, { kind: 'task', title: `${kl.pet.name} 進入「${stage('s5').name}」`, body: `你是這個階段的負責人。\n下一步：委外紀念品子單全部交付`, caseId: kl.id }), 2000).readAt = fmtDT(addMin(new Date(), -1990)); }
  const drv = dd?.pickup.driverId || 'u2';
  staffQuery(drv, '明天'); S.staffMsgs.slice(-2).forEach(m => { m.at = fmtDT(addMin(new Date(), -120)); });
  S.staffMsgs.sort((a, b) => a.at.localeCompare(b.at));
}
