/* =========================================================
   排班（月曆輪休）＋ LINE 打卡
   - 班別：早 08–17、晚 12–21、夜間待命 21–08；休假：例假、休息日、特休、請假
   - 自動排班：每週 2 天休（1 例假＋1 休息日），休假日每週往後輪一天；
     同職務每天至少保留 S.minCover 人；已有派工的日子不排休；已核准的劃休優先
   - 規則檢查：一例一休、連續上班不超過 6 天、各職務最低人力、派工落在休假或班外
   - 打卡：員工在員工 LINE 帳號按「上班／下班打卡」（正式版用 LIFF 取 GPS），
     距店面超過 200 公尺標記異常；上班 15 分鐘後未打卡，提醒本人並通知店長
   ========================================================= */
'use strict';

const SHIFTS = {
  早: { name: '早班', start: '08:00', end: '17:00', work: true },
  晚: { name: '晚班', start: '12:00', end: '21:00', work: true },
  夜: { name: '夜間待命', start: '21:00', end: '08:00', work: true, oncall: true },
  例: { name: '例假' }, 休: { name: '休息日' }, 特: { name: '特休' }, 假: { name: '請假' },
  班: { name: '固定班（舊）', start: '08:00', end: '21:00', work: true },   // 尚未排月班表時的退路
};
const BRUSH_CODES = ['早', '晚', '夜', '例', '休', '特', '假'];
const COVER_ROLES = ['司機', '禮儀師', '水化技師'];
const STORE = { name: '安息水化本店', radius: 200 };
const LATE_GRACE = 5;      // 遲到寬限（分鐘）
const NO_PUNCH_ALERT = 15; // 上班後幾分鐘沒打卡要提醒

const isWork = code => !!SHIFTS[code]?.work;
const monthOf = d => d.slice(0, 7);
const monthDates = m => { const n = new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate(); return Array.from({ length: n }, (_, i) => `${m}-${pad(i + 1)}`); };
const monShift = (m, k) => { const d = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1 + k, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const dowMon = d => (parseDate(d).getDay() + 6) % 7;   // 週一 = 0

function rosterCode(st, date) {
  const c = S.roster?.[st.id]?.[date];
  if (c) return c;
  return st.days?.includes(parseDate(date).getDay()) ? '班' : '休';
}
/** 該時段是否在班（夜間待命跨日） */
function worksAt(st, start, end) {
  const date = start.slice(0, 10), code = rosterCode(st, date), sh = SHIFTS[code];
  if (!sh?.work) return false;
  const s = start.slice(11, 16) || sh.start, e = (end || start).slice(11, 16) || s;
  if (sh.oncall) return s >= sh.start;               // 夜間待命：當晚 21:00 之後
  return s >= sh.start && e <= sh.end && (end || start).slice(0, 10) === date;
}
const shiftText = code => { const sh = SHIFTS[code]; return sh.start ? `${sh.name} ${sh.start}–${sh.end}` : sh.name; };

function ensureRosterState() {
  S.roster ??= {};
  S.punches ??= [];
  S.leaveReqs ??= [];
  S.minCover ??= { 司機: 1, 禮儀師: 1, 水化技師: 1 };
  const m = monthOf(today());
  [m, monShift(m, 1)].forEach(mm => { if (!S.staff.some(s => monthDates(mm).some(d => S.roster[s.id]?.[d]))) autoRoster(mm); });
  if (!S.punches.length) seedPunches();
  if (!S.leaveReqs.length && !S.leaveSeeded) { seedLeave(); S.leaveSeeded = true; }
}

/* ---------- 自動排班（輪休） ---------- */
function autoRoster(month) {
  const dates = monthDates(month);
  const must = {};   // 已有派工的日子 → 不排休；也記下最早開始、最晚結束，用來選早／晚班
  events().forEach(e => e.staff.forEach(sid => {
    const d = e.start.slice(0, 10); if (!dates.includes(d)) return;
    const x = ((must[sid] ??= {})[d] ??= { s: '99', e: '00' });
    x.s = e.start.slice(11, 16) < x.s ? e.start.slice(11, 16) : x.s; x.e = e.end.slice(11, 16) > x.e ? e.end.slice(11, 16) : x.e;
  }));
  const leave = {};
  S.leaveReqs.filter(r => r.status === 'approved' && monthOf(r.date) === month).forEach(r => { (leave[r.staffId] ??= {})[r.date] = r.type; });
  const byRole = {}; S.staff.forEach(s => (byRole[s.role] ??= []).push(s));
  const off = {}; S.staff.forEach(s => { off[s.id] = {}; });
  const weeks = []; dates.forEach(d => { if (!weeks.length || dowMon(d) === 0) weeks.push([]); weeks.at(-1).push(d); });
  const base = Math.round((parseDate(dates[0]) - parseDate('2026-01-05')) / 6048e5);   // 跨月延續輪替
  const prevDates = monthDates(monShift(month, -1)).slice(-7);
  // d 之前最近的休假日（含上個月月底）；用來避免連續上班超過 6 天
  const lastOffBefore = (sid, d) => {
    const mine = Object.keys(off[sid]).filter(x => x < d && off[sid][x] !== '特').sort();
    if (mine.length) return mine.at(-1);
    return prevDates.filter(x => S.roster[sid]?.[x] && !isWork(S.roster[sid][x])).at(-1) || null;
  };
  S.staff.forEach((st, si) => weeks.forEach((wk, wi) => {
    const need = wk.length >= 5 ? 2 : wk.length >= 3 ? 1 : 0;
    const picked = [];
    wk.forEach(d => { const lv = leave[st.id]?.[d]; if (lv) { off[st.id][d] = lv; if (lv === '休' || lv === '例') picked.push(d); } });
    const pref = (si * 2 + base + wi) % 7;            // 每週往後輪一天
    const mates = byRole[st.role].filter(o => o.id !== st.id);
    const min = S.minCover[st.role] || 0;
    const score = d => {
      const mateOff = mates.filter(o => off[o.id][d]).length;
      const short = mates.length - mateOff < min ? 1000 : 0;
      const lo = lastOffBefore(st.id, d);
      const tooLong = lo && daysBetween(lo, d) > 7 ? 2000 + daysBetween(lo, d) * 10 : 0;   // 中間會連上 7 天以上
      return tooLong + short + mateOff * 20 + (dowMon(d) - pref + 7) % 7;
    };
    const free = wk.filter(d => !off[st.id][d] && !must[st.id]?.[d]);
    while (picked.length < need && free.length) {
      free.sort((a, b) => score(a) - score(b));
      const d = free.shift(); off[st.id][d] = '休'; picked.push(d);
    }
    picked.sort(); if (picked.length && !picked.some(d => off[st.id][d] === '例')) off[st.id][picked[0]] = '例';
  }));
  dates.forEach(d => Object.values(byRole).forEach(list => {
    let k = 0;
    list.forEach(st => {
      let code = off[st.id][d];
      if (!code) {
        const x = must[st.id]?.[d];
        code = x ? (x.e > '17:00' && x.s >= '12:00' ? '晚' : '早') : (k % 2 ? '晚' : '早');
        k++;
      }
      (S.roster[st.id] ??= {})[d] = code;
    });
  }));
}

/* ---------- 規則檢查 ---------- */
function rosterIssues(month) {
  const dates = monthDates(month), out = [];
  S.staff.forEach(st => {
    let run = 0; const prev = monthDates(monShift(month, -1)).slice(-6);
    prev.forEach(d => { run = S.roster[st.id]?.[d] && isWork(S.roster[st.id][d]) ? run + 1 : S.roster[st.id]?.[d] ? 0 : run; });
    dates.forEach(d => {
      run = isWork(rosterCode(st, d)) ? run + 1 : 0;
      if (run === 7) out.push({ type: 'law', date: d, sid: st.id, msg: `${st.name} 連續上班超過 6 天（到 ${d.slice(5)}）` });
    });
    const weeks = []; dates.forEach(d => { if (!weeks.length || dowMon(d) === 0) weeks.push([]); weeks.at(-1).push(d); });
    weeks.filter(w => w.length === 7).forEach(w => {
      const codes = w.map(d => rosterCode(st, d));
      if (!codes.includes('例')) out.push({ type: 'law', date: w[0], sid: st.id, msg: `${st.name} ${w[0].slice(5)} 那週沒有例假` });
      else if (codes.filter(c => c === '例' || c === '休').length < 2) out.push({ type: 'law', date: w[0], sid: st.id, msg: `${st.name} ${w[0].slice(5)} 那週沒有休息日` });
    });
  });
  dates.forEach(d => COVER_ROLES.forEach(role => {
    const min = S.minCover[role] || 0;
    const n = S.staff.filter(s => s.role === role && ['早', '晚', '班'].includes(rosterCode(s, d))).length;
    if (n < min) out.push({ type: 'cover', date: d, msg: `${d.slice(5)} ${dowLabel(d)} ${role}只有 ${n} 人（至少 ${min}）` });
  }));
  events().filter(e => monthOf(e.start) === month).forEach(e => e.staff.forEach(sid => {
    const st = staff(sid); if (!st || worksAt(st, e.start, e.end)) return;
    out.push({ type: 'dispatch', date: e.start.slice(0, 10), sid, caseId: e.c.id, msg: `${st.name} ${nice(e.start).slice(5)} ${EV_LABEL[e.kind]}・${e.c.pet.name}，但當天排「${SHIFTS[rosterCode(st, e.start.slice(0, 10))].name}」` });
  }));
  return out;
}

/* ---------- 請假改派：把某人當天的派工重新派給其他有班的人 ---------- */
function reassignDay(sid, date) {
  const done = [], fail = [];
  const who = () => staff(sid).name;
  S.cases.filter(c => c.status !== 'closed').forEach(c => {
    const p = c.pickup;
    if (p?.driverId === sid && p.date === date && !p.doneAt) {
      const d = dispatchPickup(c, date, p.slot);
      if (d) { p.driverId = d.id; addLog(c, `${who()} 請假，接體改派 ${d.name}`, '系統'); onPickupDispatched(c); done.push(`接體・${c.pet.name} → ${d.name}`); } else fail.push(`接體・${c.pet.name}`);
    }
    const cer = c.ceremony;
    if (cer?.start?.startsWith(date) && !cer.doneAt && cer.staffIds?.includes(sid)) {
      const d = autoStaff('禮儀師', cer.start, fmtDT(addMin(parseDT(cer.start), DUR.ceremony)), c.id, 'ceremony');
      if (d) { cer.staffIds = cer.staffIds.map(x => x === sid ? d.id : x); addLog(c, `${who()} 請假，告別式改派 ${d.name}`, '系統'); onCeremonyLocked(c); done.push(`告別式・${c.pet.name} → ${d.name}`); } else fail.push(`告別式・${c.pet.name}`);
    }
    if (c.groom?.groomerId === sid && c.groom.start.startsWith(date) && !c.groom.doneAt) {
      const g = autoGroom(c);
      if (g) { c.groom = g; addLog(c, `${who()} 請假，美容改派 ${staffName(g.groomerId)} ${nice(g.start)}`, '系統'); done.push(`美容・${c.pet.name} → ${staffName(g.groomerId)}`); } else fail.push(`美容・${c.pet.name}`);
    }
    const a = c.aqua;
    if (a?.techId === sid && a.start?.startsWith(date) && !a.startedAt) {
      const d = autoStaff('水化技師', a.start, fmtDT(addMin(parseDT(a.start), DUR.aqua)), c.id, 'aqua');
      if (d) { a.techId = d.id; addLog(c, `${who()} 請假，水化改派 ${d.name}`, '系統'); onAquaLocked(c); done.push(`水化・${c.pet.name} → ${d.name}`); } else fail.push(`水化・${c.pet.name}`);
    }
    const r = c.ret;
    if (r?.driverId === sid && r.start?.startsWith(date) && !c.sign?.at) {
      const d = autoStaff('司機', r.start, fmtDT(addMin(parseDT(r.start), DUR.ret)), c.id, 'ret');
      if (d) { r.driverId = d.id; addLog(c, `${who()} 請假，返家改派 ${d.name}`, '系統'); onReturnDispatched(c); done.push(`返家・${c.pet.name} → ${d.name}`); } else fail.push(`返家・${c.pet.name}`);
    }
    Object.entries(c.owners || {}).forEach(([k, v]) => { if (v === sid && k === c.status && date === today()) { const o = defaultOwner(c, k); if (o && o !== sid) { c.owners[k] = o; onOwnerChange(c, o); } } });
  });
  return { done, fail };
}
function setLeave(sid, date, code) {
  (S.roster[sid] ??= {})[date] = code;
  const r = reassignDay(sid, date);
  if (r.fail.length) notifyMany(managers().map(m => m.id), { kind: 'alert', title: `改派失敗 ${r.fail.length} 件（${staffName(sid)} ${date.slice(5)} 請假）`, body: r.fail.join('\n') + '\n請手動調整班表或時段', needAck: true });
  return r;
}

/* ---------- 劃休申請（員工從 LINE 送出，店長在班表頁核准） ---------- */
function requestLeave(sid, date, type, note) {
  const r = { id: uid(), staffId: sid, date, type, note: note || '', at: nowDT(), status: 'pending' };
  S.leaveReqs.push(r);
  const at = nowDT();
  S.staffMsgs.push({ id: uid(), to: sid, at, kind: 'me', title: `申請劃休 ${date.slice(5)} ${dowLabel(date)}（${SHIFTS[type].name}）${note ? '：' + note : ''}`, body: '', actions: [], via: 'in', readAt: at });
  S.staffMsgs.push({ id: uid(), to: sid, at, kind: 'reply', title: '劃休申請已送出', body: `${date} ${dowLabel(date)}・${SHIFTS[type].name}\n店長核准後，結果會放在系統收件匣`, actions: [], via: 'reply', readAt: at });
  notifyMany(managers().map(m => m.id), { kind: 'task', title: `劃休申請：${staffName(sid)} ${date.slice(5)} ${dowLabel(date)}`, body: `${SHIFTS[type].name}${note ? '\n原因：' + note : ''}`, actions: ['roster'], needAck: false });
  return r;
}
/** 核准會影響的事：派工、最低人力 */
function leaveImpact(r) {
  const st = staff(r.staffId);
  const jobs = events().filter(e => e.start.startsWith(r.date) && e.staff.includes(r.staffId)).length;
  const min = S.minCover[st.role] || 0;
  const left = S.staff.filter(s => s.role === st.role && s.id !== st.id && ['早', '晚', '班'].includes(rosterCode(s, r.date))).length;
  return { jobs, short: COVER_ROLES.includes(st.role) && left < min, left };
}
function decideLeave(id, ok) {
  const r = S.leaveReqs.find(x => x.id === id); if (!r || r.status !== 'pending') return null;
  r.status = ok ? 'approved' : 'rejected'; r.by = actor().name; r.decidedAt = nowDT();
  let res = null;
  if (ok) res = setLeave(r.staffId, r.date, r.type);
  staffNotify(r.staffId, { kind: 'info', title: `劃休${ok ? '已核准' : '未核准'}：${r.date.slice(5)} ${dowLabel(r.date)}`, body: ok ? `已排入班表（${SHIFTS[r.type].name}）${res?.done.length ? `\n當天派工已改派：\n${res.done.join('\n')}` : ''}` : '店長未核准，請再與店長討論。', needAck: false, via: 'app' });
  return res;
}

/* ---------- LINE 打卡 ---------- */
function punchesOf(sid, date) { return S.punches.filter(p => p.staffId === sid && p.at.startsWith(date)).sort((a, b) => a.at.localeCompare(b.at)); }
const minsBetween = (a, b) => Math.round((parseDT(b) - parseDT(a)) / 60000);
/** 某人某天的出勤 */
function attendanceOf(sid, date) {
  const st = staff(sid), code = rosterCode(st, date), sh = SHIFTS[code], ps = punchesOf(sid, date);
  const pin = ps.find(p => p.type === 'in'), pout = [...ps].reverse().find(p => p.type === 'out');
  const r = { code, in: pin?.at, out: pout?.at, late: 0, worked: 0, ot: 0, flags: [] };
  if (pin && sh.work && !sh.oncall) r.late = Math.max(0, minsBetween(`${date}T${sh.start}`, pin.at) - LATE_GRACE) && minsBetween(`${date}T${sh.start}`, pin.at);
  if (pin && pout) {
    r.worked = minsBetween(pin.at, pout.at);
    r.ot = sh.work && !sh.oncall ? Math.max(0, r.worked - 9 * 60) : r.worked;   // 班內含 1 小時休息；待命或休假日出勤全算加班
  }
  if (ps.some(p => !p.ok)) r.flags.push('位置異常');
  if (pin && !sh.work) r.flags.push(`${sh.name}出勤`);
  if (sh.oncall && pin) r.flags.push('待命出勤');
  if (pin && !pout && date < today()) r.flags.push('缺下班卡');
  if (!pin && sh.work && !sh.oncall && (date < today() || new Date() > addMin(parseDT(`${date}T${sh.start}`), NO_PUNCH_ALERT))) r.flags.push('未打卡');
  return r;
}
/** 員工按打卡（where：store 店內｜away 外出） */
function staffPunch(sid, type, where = 'store') {
  const at = nowDT(), d = today(), st = staff(sid), code = rosterCode(st, d), sh = SHIFTS[code];
  const dist = where === 'store' ? 20 + Math.floor(Math.random() * 60) : 3200;
  const ok = dist <= STORE.radius;
  S.punches.push({ id: uid(), staffId: sid, at, type, dist, ok, via: 'LINE' });
  const lines = [`位置：${ok ? `${STORE.name}（${dist} 公尺內）` : `距離店面 ${(dist / 1000).toFixed(1)} 公里，已通知店長確認`}`, `今日班別：${shiftText(code)}`];
  if (type === 'in') {
    if (!sh.work) lines.push('今天不是排班日，已記為休假日出勤');
    else if (sh.oncall) lines.push('夜間待命出勤，會計入加班');
    else { const late = minsBetween(`${d}T${sh.start}`, at); if (late > LATE_GRACE) lines.push(`遲到 ${late} 分鐘`); }
  } else {
    const a = attendanceOf(sid, d);
    if (a.in) lines.push(`今日工時 ${(a.worked / 60).toFixed(1)} 小時${a.ot ? `，加班 ${(a.ot / 60).toFixed(1)} 小時` : ''}`);
    else lines.push('今天沒有上班打卡紀錄，請找店長補登');
  }
  S.staffMsgs.push({ id: uid(), to: sid, at, kind: 'me', title: type === 'in' ? '上班打卡' : '下班打卡', body: '', actions: [], via: 'in', readAt: at });
  S.staffMsgs.push({ id: uid(), to: sid, at, kind: 'reply', title: `${type === 'in' ? '上班' : '下班'}打卡完成 ${hm(at)}`, body: lines.join('\n'), actions: [], via: 'reply', readAt: at });
  if (!ok) notifyMany(managers().map(m => m.id), { kind: 'alert', title: `打卡位置異常：${st.name}`, body: `${type === 'in' ? '上班' : '下班'} ${hm(at)}，距離店面 ${(dist / 1000).toFixed(1)} 公里`, needAck: true, via: 'app' });
}

/** 每 10 分鐘：上班 15 分鐘後還沒打卡 → LINE 提醒本人；店長收一則合併通知 */
function jobAttendance() {
  const d = today(); let n = 0; const miss = [];
  S.staff.forEach(st => {
    const a = attendanceOf(st.id, d);
    if (!a.flags.includes('未打卡')) return;
    const jobs = events().filter(e => e.start.startsWith(d) && e.staff.includes(st.id) && parseDT(e.start) > new Date()).length;
    miss.push(`${st.name}（${shiftText(a.code)}${jobs ? `，今天還有 ${jobs} 個派工` : ''}）`);
    if (staffNotify(st.id, { kind: 'alert', title: '你還沒打上班卡', body: `今日班別：${shiftText(a.code)}\n已到班請按選單的「上班打卡」；如果今天請假，請告訴店長`, key: `att:${d}:${st.id}`, actions: [], needAck: false, via: 'line' })) n++;
  });
  if (miss.length) managers().forEach(mg => { if (staffNotify(mg.id, { kind: 'alert', title: `上班未打卡 ${miss.length} 人`, body: miss.join('\n') + '\n可在「排班與出勤」標記請假並自動改派', key: `attm:${d}:${miss.length}:${mg.id}`, actions: ['roster'], needAck: false, via: 'line' })) n++; });
  return n;
}

/** 出勤紀錄 CSV（勞基法第 30 條：出勤紀錄記載至分鐘，保存 5 年） */
function punchesCSV(month) {
  const rows = [['日期', '姓名', '職務', '班別', '上班打卡', '下班打卡', '工時(分)', '遲到(分)', '加班(分)', '備註']];
  monthDates(month).filter(d => d <= today()).forEach(d => S.staff.forEach(st => {
    const a = attendanceOf(st.id, d);
    if (!isWork(a.code) && !a.in) return;
    rows.push([d, st.name, st.role, SHIFTS[a.code].name, a.in ? hm(a.in) : '', a.out ? hm(a.out) : '', a.worked, a.late, a.ot, a.flags.join('、')]);
  }));
  return rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
}

/* ---------- 示範資料 ---------- */
function rng(seedStr) { let h = 1779033703; for (const ch of seedStr) h = Math.imul(h ^ ch.charCodeAt(0), 3432918353) >>> 0; return () => { h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0; h = Math.imul(h ^ (h >>> 13), 3266489909) >>> 0; return ((h ^= h >>> 16) >>> 0) / 4294967296; }; }
function seedPunches() {
  const now = new Date(), d0 = today();
  const awayId = S.staff.find(s => s.role === '司機' && ['早', '晚'].includes(rosterCode(s, d0)))?.id;   // 示範：今天有一位司機在外打卡
  monthDates(monthOf(d0)).filter(d => d <= d0).forEach(d => S.staff.forEach(st => {
    const code = rosterCode(st, d), sh = SHIFTS[code];
    if (!sh.work || sh.oncall) return;
    if (d === d0 && st.role === '精工') return;                // 示範：今天有人沒打卡
    const r = rng(st.id + d);
    const late = r() < 0.06 ? 8 + Math.floor(r() * 15) : -Math.floor(r() * 14);
    const tin = addMin(parseDT(`${d}T${sh.start}`), late);
    if (tin > now) return;
    const awayIn = d === d0 && st.id === awayId;
    S.punches.push({ id: uid(), staffId: st.id, at: fmtDT(tin), type: 'in', dist: awayIn ? 1800 : 15 + Math.floor(r() * 80), ok: !awayIn, via: 'LINE' });
    const tout = addMin(parseDT(`${d}T${sh.end}`), Math.floor(r() * 75));
    if (tout <= now) S.punches.push({ id: uid(), staffId: st.id, at: fmtDT(tout), type: 'out', dist: 15 + Math.floor(r() * 80), ok: true, via: 'LINE' });
  }));
}
function seedLeave() {
  const d1 = dayOffset(9), d2 = dayOffset(16);
  [['u3', d1, '休', '家裡有事'], ['u5', d2, '特', '出國']].forEach(([sid, date, type, note]) => {
    if (!staff(sid)) return;
    S.leaveReqs.push({ id: uid(), staffId: sid, date, type, note, at: fmtDT(addMin(new Date(), -300)), status: 'pending' });
  });
}
