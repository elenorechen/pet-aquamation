/* =========================================================
   排班（月曆輪休）＋ LINE 打卡
   - 班別：早班、晚班與自訂班別存在 S.shifts，可以改時間、可以依職務設不同時間；夜間待命 21–08；休假：例假、休息日、特休、請假
     改時間從當天起算（vers 記生效日），過去的遲到與工時不會被改掉
   - 自動排班：每週 2 天休（1 例假＋1 休息日），休假日每週往後輪一天；
     同職務每天至少保留 S.minCover 人；已有派工的日子不排休；已核准的劃休優先
   - 規則檢查：一例一休、連續上班不超過 6 天、各職務最低人力、派工落在休假或班外
   - 打卡：員工在員工 LINE 帳號按「上班／下班打卡」（正式版用 LIFF 取 GPS），
     距店面超過 200 公尺標記異常；上班 15 分鐘後未打卡，提醒本人並通知店長
   - 補登／修改：店長更正時原始打卡不刪除（標記作廢並保留），每次更正寫入 S.punchLog（誰、何時、原因）
   ========================================================= */
'use strict';

const SHIFTS = {
  早: { name: '早班', start: '08:00', end: '17:00', work: true },
  晚: { name: '晚班', start: '12:00', end: '21:00', work: true },
  夜: { name: '夜班（舊）', start: '21:00', end: '08:00', work: true, oncall: true },   // 舊資料；夜間待命改為 S.oncall 疊在白天班上
  例: { name: '例假' }, 休: { name: '休息日' }, 特: { name: '特休' }, 假: { name: '請假' }, 離: { name: '已離職' },
  班: { name: '固定班（舊）', start: '08:00', end: '21:00', work: true },   // 尚未排月班表時的退路
};
/** 班別設定：code → { name, off?, vers: [{ from 生效日, start, end, by: { 職務: { start, end } } }] }，vers 由舊到新 */
const newShift = (name, start, end) => ({ name, vers: [{ from: '', start, end, by: {} }] });
/** 某個班別在某天、某職務的實際時間 */
function shiftDef(code, role, date) {
  const x = S?.shifts?.[code]; if (!x) return SHIFTS[code] || { name: code };
  const d = date || today(), v = [...x.vers].reverse().find(v => v.from <= d) || x.vers[0], t = v.by?.[role] || v;
  return { name: x.name, start: t.start, end: t.end, work: true };
}
const shiftOf = (st, date) => shiftDef(rosterCode(st, date), st.role, date);
/** 今天起生效的那一版（沒有就從最新版複製一份），改時間都改這一版 */
function shiftEdit(code) {
  const v = S.shifts[code].vers, last = v[v.length - 1], d = today(); if (last.from === d) return last;
  const n = structuredClone(last); n.from = d; v.push(n); return n;
}
/** role 空白＝預設時間；t 為 null＝取消這個職務的特別時間。回傳錯誤訊息或空字串 */
function setShiftTime(code, role, t) {
  if (t && !(/^\d\d:\d\d$/.test(t.start) && /^\d\d:\d\d$/.test(t.end) && t.start < t.end)) return '下班時間要晚於上班時間（跨午夜請用夜間待命）';
  const v = shiftEdit(code); v.by ??= {};
  if (!role) Object.assign(v, t); else if (t) v.by[role] = { start: t.start, end: t.end }; else delete v.by[role];
  return '';
}
const RESERVED_CODES = ['夜', '例', '休', '特', '假', '離', '班', '固'];
function addShift(code, name, start, end) {
  code = (code || '').trim(); name = (name || '').trim();
  if (!/^[\p{L}\p{N}]$/u.test(code)) return '代號請填一個字，例如「中」';
  if (RESERVED_CODES.includes(code) || S.shifts[code]) return `代號「${code}」已經使用`;
  if (!name) return '請填班別名稱';
  if (!(start && end && start < end)) return '下班時間要晚於上班時間（跨午夜請用夜間待命）';
  S.shifts[code] = newShift(name, start, end); return '';
}
const brushCodes = () => [...Object.keys(S.shifts).filter(k => !S.shifts[k].off), '例', '休', '特', '假'];
const ONCALL_HOURS = '21:00–隔天 08:00';
const ONCALL_ROLE_CHOICES = ['司機', '禮儀師', '水化技師', '客服'];
/** 夜間待命：S.oncall[date][role] = staffId。下班後在家待命，被叫出勤時用 LINE 按「待命出勤」計加班 */
const oncallOf = (date, role) => S.oncall?.[date]?.[role] || null;
const isOncall = (sid, date) => Object.values(S.oncall?.[date] || {}).includes(sid);
const COVER_ROLES = ['司機', '禮儀師', '水化技師'];
const STORE = { name: '安息水化本店', radius: 200 };
const LATE_GRACE = 5;      // 遲到寬限（分鐘）
const NO_PUNCH_ALERT = 15; // 上班後幾分鐘沒打卡要提醒

const isWork = code => !!shiftDef(code).work;
/** 白天班（含自訂班別）；不含舊的夜班 */
const isDay = code => isWork(code) && code !== '夜';
const monthOf = d => d.slice(0, 7);
const monthDates = m => { const n = new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate(); return Array.from({ length: n }, (_, i) => `${m}-${pad(i + 1)}`); };
const monShift = (m, k) => { const d = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1 + k, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const dowMon = d => (parseDate(d).getDay() + 6) % 7;   // 週一 = 0

function rosterCode(st, date) {
  if (st.leftAt && date >= st.leftAt) return '離';
  const c = S.roster?.[st.id]?.[date];
  if (c) return c;
  return st.days?.includes(parseDate(date).getDay()) ? '班' : '休';
}
/** 該時段是否在班（夜間待命跨日） */
function worksAt(st, start, end) {
  const date = start.slice(0, 10), sh = shiftOf(st, date);
  if (!sh?.work) return false;
  const s = start.slice(11, 16) || sh.start, e = (end || start).slice(11, 16) || s;
  if (s >= '21:00' && isOncall(st.id, date)) return true;   // 白天班的人當晚排夜間待命：21:00 後可以派
  if (sh.oncall) return s >= sh.start;               // 夜間待命：當晚 21:00 之後
  return s >= sh.start && e <= sh.end && (end || start).slice(0, 10) === date;
}
const shiftText = (code, role, date) => { const sh = shiftDef(code, role, date); return sh.start ? `${sh.name} ${sh.start}–${sh.end}` : sh.name; };

function ensureRosterState() {
  S.shifts ??= {}; S.shifts.早 ??= newShift('早班', '08:00', '17:00'); S.shifts.晚 ??= newShift('晚班', '12:00', '21:00');
  S.roster ??= {};
  S.punches ??= [];
  S.punchLog ??= [];
  S.leaveReqs ??= [];
  S.minCover ??= { 司機: 1, 禮儀師: 1, 水化技師: 1 };
  S.oncallRoles ??= ['司機'];
  const fresh = !S.oncall; S.oncall ??= {};
  // 舊資料的「夜」班改成晚班＋夜間待命
  Object.entries(S.roster).forEach(([sid, days]) => Object.entries(days).forEach(([d, c]) => { if (c === '夜') { days[d] = '晚'; const st = staff(sid); if (st) (S.oncall[d] ??= {})[st.role] = sid; } }));
  S.rostered ??= {};
  ensureRosterMonths(fresh);
  if (S.noDemo) return;   // 正式資料：不產生示範打卡與劃休
  if (!S.punches.length) seedPunches();
  if (!S.fixDemo) { seedMissingOut(); S.fixDemo = true; }
  if (!S.leaveReqs.length && !S.leaveSeeded) { seedLeave(); S.leaveSeeded = true; }
}

/** 這個月和下個月還沒排過就自動排。用 S.rostered 記錄，不再用「有沒有任何一格」判斷
 *  （以前只要先核准一筆下個月的劃休，那個月就永遠不會自動排） */
function ensureRosterMonths(fresh = false) {
  const m = monthOf(today());
  [m, monShift(m, 1)].forEach(mm => {
    if (S.rostered[mm]) return;
    const full = S.staff.filter(s => monthDates(mm).filter(d => S.roster[s.id]?.[d]).length >= 20).length;
    if (full >= S.staff.length / 2) { S.rostered[mm] = 'migrated'; if (fresh) assignOncall(mm); return; }   // 舊資料：其實已經排過
    autoRoster(mm);
  });
}
/** 現在是否在值勤（白天班時段內，或夜間待命中）。回傳這段值勤開始的時間；不在班回傳 null */
function dutySince(sid, now = new Date()) {
  const st = staff(sid); if (!st) return null;
  const d = fmtDate(now), t = fmtDT(now), sh = shiftOf(st, d), h = now.getHours(), hh = t.slice(11, 16);
  if (sh?.work && !sh.oncall && hh >= sh.start && hh <= sh.end) return parseDT(`${d}T${sh.start}`);
  if (h >= 21 && isOncall(sid, d)) return parseDT(`${d}T21:00`);
  const y = fmtDate(addDays(now, -1));
  if (h < 8 && isOncall(sid, y)) return parseDT(`${y}T21:00`);
  return null;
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
  // 第一次排這個月：之前手動標的休假（例如提前請的特休）保留下來
  // 月初前就離職的人不排
  const crew = S.staff.filter(s => !s.leftAt || s.leftAt > dates[0]);
  if (!S.rostered[month]) crew.forEach(s => dates.forEach(d => { const c = S.roster[s.id]?.[d]; if (c && !isWork(c)) (leave[s.id] ??= {})[d] ??= c; }));
  const byRole = {}; crew.forEach(s => (byRole[s.role] ??= []).push(s));
  const off = {}; crew.forEach(s => { off[s.id] = {}; });
  const weeks = []; dates.forEach(d => { if (!weeks.length || dowMon(d) === 0) weeks.push([]); weeks.at(-1).push(d); });
  const base = Math.round((parseDate(dates[0]) - parseDate('2026-01-05')) / 6048e5);   // 跨月延續輪替
  const prevDates = monthDates(monShift(month, -1)).slice(-7);
  // d 之前最近的休假日（含上個月月底）；用來避免連續上班超過 6 天
  const lastOffBefore = (sid, d) => {
    const mine = Object.keys(off[sid]).filter(x => x < d && off[sid][x] !== '特').sort();
    if (mine.length) return mine.at(-1);
    return prevDates.filter(x => S.roster[sid]?.[x] && !isWork(S.roster[sid][x])).at(-1) || null;
  };
  crew.forEach((st, si) => weeks.forEach((wk, wi) => {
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
      // 避免連休 3 天以上：人少的職務（例如只有 2 位司機）另一人會被迫連續待命
      const offAt = x => off[st.id][x] || (x < dates[0] && S.roster[st.id]?.[x] && !isWork(S.roster[st.id][x]));
      let run = 1; for (let x = addDays(parseDate(d), -1); offAt(fmtDate(x)); x = addDays(x, -1)) run++;
      for (let x = addDays(parseDate(d), 1); offAt(fmtDate(x)); x = addDays(x, 1)) run++;
      const longOff = run >= 3 ? 40 : 0;
      return tooLong + short + longOff + mateOff * 20 + (dowMon(d) - pref + 7) % 7;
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
        code = x ? (x.e > shiftDef('早', st.role, d).end && x.s >= shiftDef('晚', st.role, d).start ? '晚' : '早') : (k % 2 ? '晚' : '早');
        k++;
      }
      (S.roster[st.id] ??= {})[d] = code;
    });
  }));
  assignOncall(month);
  S.rostered[month] = nowDT();
}

/** 自動排夜間待命：只排當天有上白天班的人（例假、休假不排），輪流平均；
 *  避免連續兩晚、優先當天晚班或隔天不是早班的人 */
function assignOncall(month) {
  const dates = monthDates(month);
  dates.forEach(d => { if (S.oncall[d]) S.oncall[d] = {}; });
  S.oncallRoles.forEach(role => {
    const cnt = {};
    dates.forEach(d => {
      const id = pickOncall(d, role, cnt);
      if (id) { (S.oncall[d] ??= {})[role] = id; cnt[id] = (cnt[id] || 0) + 1; }
    });
  });
}
function pickOncall(d, role, cnt, exclude) {
  const prev = fmtDate(addDays(parseDate(d), -1)), next = fmtDate(addDays(parseDate(d), 1));
  if (!cnt) { cnt = {}; monthDates(monthOf(d)).forEach(x => { const id = oncallOf(x, role); if (id && x !== d) cnt[id] = (cnt[id] || 0) + 1; }); }
  const cands = S.staff.filter(st => st.role === role && st.id !== exclude && isDay(rosterCode(st, d)));
  if (!cands.length) return null;
  // 明天只剩他能排（同事休假）→ 今晚先讓別人待命，避免連排 3 晚
  const nextElig = S.staff.filter(x => x.role === role && isDay(rosterCode(x, next)));
  const soleNext = st => nextElig.length === 1 && nextElig[0].id === st.id;
  const sc = st => (cnt[st.id] || 0) * 10 + (oncallOf(prev, role) === st.id ? 25 : 0) + (soleNext(st) ? 30 : 0) + (rosterCode(st, next) === '早' ? 3 : 0) + (rosterCode(st, d) === '早' ? 1 : 0);
  return cands.sort((a, b) => sc(a) - sc(b))[0].id;
}
/** 待命的人當天變成休假 → 換人；找不到就通知店長 */
function fixOncall(date) {
  S.oncallRoles.forEach(role => {
    const cur = oncallOf(date, role);
    if (cur && isDay(rosterCode(staff(cur), date))) return;
    const id = pickOncall(date, role, null, cur);
    if (id) {
      (S.oncall[date] ??= {})[role] = id;
      staffNotify(id, { urgent: date === today(), kind: 'task', title: `改排夜間待命：${date.slice(5)} ${dowLabel(date)}`, body: `${cur ? staffName(cur) + ' 當天休假，' : ''}改由你待命（${ONCALL_HOURS}）`, needAck: true });
    } else {
      if (S.oncall[date]) delete S.oncall[date][role];
      notifyMany(managers().map(m => m.id), { kind: 'alert', title: `${date.slice(5)} 夜間沒有待命${role}`, body: '當天沒有可排待命的人，請調整班表', needAck: true });
    }
  });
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
    weeks.filter(w => w.length === 7 && !w.includes(st.leftAt) && !(st.leftAt && w[0] >= st.leftAt)).forEach(w => {   // 離職那週起不檢查
      const codes = w.map(d => rosterCode(st, d));
      if (!codes.includes('例')) out.push({ type: 'law', date: w[0], sid: st.id, msg: `${st.name} ${w[0].slice(5)} 那週沒有例假` });
      else if (codes.filter(c => c === '例' || c === '休').length < 2) out.push({ type: 'law', date: w[0], sid: st.id, msg: `${st.name} ${w[0].slice(5)} 那週沒有休息日` });
    });
  });
  dates.forEach(d => COVER_ROLES.forEach(role => {
    const min = S.minCover[role] || 0;
    const n = S.staff.filter(s => s.role === role && isDay(rosterCode(s, d))).length;
    if (n < min) out.push({ type: 'cover', date: d, msg: `${d.slice(5)} ${dowLabel(d)} ${role}只有 ${n} 人（至少 ${min}）` });
  }));
  dates.forEach(d => S.oncallRoles.forEach(role => {
    const id = oncallOf(d, role);
    if (!id) { out.push({ type: 'cover', date: d, msg: `${d.slice(5)} ${dowLabel(d)} 夜間沒有待命${role}` }); return; }
    const st = staff(id), code = rosterCode(st, d);
    if (code === '例') out.push({ type: 'law', date: d, sid: id, msg: `${st.name} ${d.slice(5)} 是例假，不能排夜間待命` });
    else if (!isWork(code)) out.push({ type: 'cover', date: d, sid: id, msg: `${st.name} ${d.slice(5)} 休假還排了夜間待命` });
    const p1 = fmtDate(addDays(parseDate(d), -1)), p2 = fmtDate(addDays(parseDate(d), -2));
    if (oncallOf(p1, role) === id && oncallOf(p2, role) === id) out.push({ type: 'cover', date: d, sid: id, msg: `${st.name} 連續 3 晚待命（到 ${d.slice(5)}）` });
  }));
  events().filter(e => monthOf(e.start) === month).forEach(e => e.staff.forEach(sid => {
    const st = staff(sid); if (!st || worksAt(st, e.start, e.kind === 'aqua' ? e.start : e.end)) return;   // 水化可以做到下班後由值班接手
    out.push({ type: 'dispatch', date: e.start.slice(0, 10), sid, caseId: e.c.id, msg: `${st.name} ${nice(e.start).slice(5)} ${EV_LABEL[e.kind]}・${e.c.pet.name}，但當天排「${shiftOf(st, e.start.slice(0, 10)).name}」` });
  }));
  return out;
}

/* ---------- 請假改派：把某人當天的派工重新派給其他有班的人 ---------- */
/** onlyUnfit：只改派「改班後時段對不上」的工作（例如早班改晚班），其餘保留 */
function reassignDay(sid, date, onlyUnfit = false) {
  const done = [], fail = [];
  const st = staff(sid), who = () => st.name, why = onlyUnfit ? '改班' : '請假';
  const keep = (s, e) => onlyUnfit && worksAt(st, s, e);
  const gone = (c, jobs, what, when) => onUnassigned(c, sid, jobs, what, when, true);
  S.cases.filter(c => !isDone(c)).forEach(c => {
    const p = c.pickup;
    if (p?.driverId === sid && p.date === date && !p.doneAt && !keep(`${date}T${PICKUP_SLOTS[p.slot].start}`, `${date}T${PICKUP_SLOTS[p.slot].end}`)) {
      const d = dispatchPickup(c, date, p.slot);
      if (d) { p.driverId = d.id; if (c.owners.s2 === sid) c.owners.s2 = d.id; addLog(c, `${who()} ${why}，接體改派 ${d.name}`, '系統'); gone(c, ['pickup', 'owner:s2'], '接體', `${date} ${PICKUP_SLOTS[p.slot].name}`); onPickupDispatched(c); done.push(`接體・${c.pet.name} → ${d.name}`); } else fail.push(`接體・${c.pet.name}`);
    }
    const cer = c.ceremony;
    if (cer?.start?.startsWith(date) && !cer.doneAt && cer.staffIds?.includes(sid) && !keep(cer.start, fmtDT(addMin(parseDT(cer.start), cerDur(c))))) {
      const d = autoStaff('禮儀師', cer.start, fmtDT(addMin(parseDT(cer.start), cerDur(c))), c.id, 'ceremony');
      if (d) { cer.staffIds = cer.staffIds.map(x => x === sid ? d.id : x); addLog(c, `${who()} ${why}，告別式改派 ${d.name}`, '系統'); gone(c, ['ceremony'], '告別式', cer.start); onCeremonyLocked(c); done.push(`告別式・${c.pet.name} → ${d.name}`); } else fail.push(`告別式・${c.pet.name}`);
    }
    if (c.groom?.groomerId === sid && c.groom.start.startsWith(date) && !c.groom.doneAt && !keep(c.groom.start, fmtDT(addMin(parseDT(c.groom.start), DUR.groom)))) {
      const old = c.groom.start, g = autoGroom(c);
      if (g) { c.groom = g; addLog(c, `${who()} ${why}，美容改派 ${staffName(g.groomerId)} ${nice(g.start)}`, '系統'); gone(c, ['groom'], '美容', old); done.push(`美容・${c.pet.name} → ${staffName(g.groomerId)}`); } else fail.push(`美容・${c.pet.name}`);
    }
    const a = c.aqua;
    if (a?.techId === sid && a.start?.startsWith(date) && !a.startedAt && !keep(a.start, a.start)) {
      const d = pickTech(a.start, fmtDT(addMin(parseDT(a.start), DUR.aqua)), c.id);
      if (d) { a.techId = d.id; if (c.owners.s4 === sid) c.owners.s4 = d.id; addLog(c, `${who()} ${why}，水化改派 ${d.name}`, '系統'); gone(c, ['aqua', 'owner:s4'], '水化', a.start); onAquaLocked(c); done.push(`水化・${c.pet.name} → ${d.name}`); } else fail.push(`水化・${c.pet.name}`);
    }
    const r = c.ret;
    if (r?.driverId === sid && r.start?.startsWith(date) && !c.sign?.at && !keep(r.start, fmtDT(addMin(parseDT(r.start), DUR.ret)))) {
      const d = autoStaff('司機', r.start, fmtDT(addMin(parseDT(r.start), DUR.ret)), c.id, 'ret');
      if (d) { r.driverId = d.id; addLog(c, `${who()} ${why}，返家改派 ${d.name}`, '系統'); gone(c, ['ret'], '返家送回', r.start); onReturnDispatched(c); done.push(`返家・${c.pet.name} → ${d.name}`); } else fail.push(`返家・${c.pet.name}`);
    }
    if (!onlyUnfit) Object.entries(c.owners || {}).forEach(([k, v]) => { if (v === sid && k === c.status && date === today()) { const o = defaultOwner(c, k); if (o && o !== sid) { c.owners[k] = o; gone(c, ['owner:' + k], `${stage(k).name}負責人`); onOwnerChange(c, o); } } });
  });
  return { done, fail };
}
/** 某人某天、還沒開始、改成 code 這個班別後時段對不上的工作 */
function unfitJobs(sid, date, code) {
  const st = staff(sid), sh = shiftDef(code, st.role, date);
  return events().filter(e => e.start.startsWith(date) && e.staff.includes(sid) && parseDT(e.start) > new Date())
    .filter(e => !(e.start.slice(11, 16) >= '21:00' && isOncall(sid, date)))   // 夜間待命的工作不受白天班別影響
    .filter(e => !sh.work || e.start.slice(11, 16) < sh.start || (e.kind === 'aqua' ? e.start.slice(11, 16) > sh.end : e.end.slice(11, 16) > sh.end || e.end.slice(0, 10) !== date));
}
/* ---------- 員工離職：設定生效日，之後的派工、夜間待命、負責案件全部轉出 ---------- */
function staffLeaveImpact(sid, leftAt) {
  return {
    jobs: events().filter(e => e.staff.includes(sid) && e.start.slice(0, 10) >= leftAt),
    oncall: Object.keys(S.oncall || {}).filter(d => d >= leftAt && isOncall(sid, d)).sort(),
    owned: S.cases.filter(c => !isDone(c) && Object.entries(c.owners || {}).some(([k, v]) => v === sid && stageIdx(k) >= stageIdx(c.status))),
    tasks: S.staffMsgs.filter(m => m.to === sid && pendingAck(m)).length,
  };
}
function deactivateStaff(sid, leftAt) {
  const st = staff(sid), im = staffLeaveImpact(sid, leftAt), done = [], fail = [];
  st.leftAt = leftAt; st.leftBy = actor().id; st.leftSetAt = nowDT();
  im.oncall.forEach(d => fixOncall(d));   // 先換夜間待命，夜間接體才派得出去
  [...new Set(im.jobs.map(e => e.start.slice(0, 10)))].sort().forEach(d => { const r = reassignDay(sid, d); done.push(...r.done); fail.push(...r.fail); });
  // 負責的案件（含之後階段預設的負責人）交給同職務的其他人
  im.owned.forEach(c => Object.entries(c.owners).forEach(([k, v]) => {
    if (v !== sid || stageIdx(k) < stageIdx(c.status)) return;
    const d0 = defaultOwner(c, k), pool = S.staff.filter(s => s.role === stage(k).role && assignable(s));
    const o = d0 && d0 !== sid && assignable(staff(d0)) ? d0 : (pool.find(s => worksOn(s, today())) || pool[0])?.id || null;
    c.owners[k] = o;
    addLog(c, `${st.name} 離職，${stage(k).name}負責人改為 ${staffName(c.owners[k]) || '（待指派）'}`, '系統');
    if (k === c.status && c.owners[k]) onOwnerChange(c, c.owners[k]);
    if (c.owners[k]) done.push(`負責・${c.pet.name}（${stage(k).short}）→ ${staffName(c.owners[k])}`); else fail.push(`負責・${c.pet.name}（${stage(k).short}）`);
  }));
  // 還沒按收到的任務、還沒核准的劃休一併關掉
  S.staffMsgs.forEach(m => { if (m.to === sid && pendingAck(m)) m.voidAt = nowDT(); });
  S.leaveReqs.forEach(r => { if (r.staffId === sid && r.status === 'pending' && r.date >= leftAt) { r.status = 'rejected'; r.by = actor().id; r.decidedAt = nowDT(); r.note = '已離職'; } });
  if (fail.length) notifyMany(managers().map(m => m.id), { kind: 'alert', title: `${st.name} 離職：${fail.length} 件沒有人可以接`, body: fail.join('\n') + '\n請手動指派或調整班表', needAck: true });
  return { done, fail };
}
function reactivateStaff(sid) { const st = staff(sid); delete st.leftAt; delete st.leftBy; delete st.leftSetAt; }

function setLeave(sid, date, code) {
  (S.roster[sid] ??= {})[date] = code;
  fixOncall(date);   // 先換夜間待命，夜間接體才派得出去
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
  const left = S.staff.filter(s => s.role === st.role && s.id !== st.id && isDay(rosterCode(s, r.date))).length;
  return { jobs, short: COVER_ROLES.includes(st.role) && left < min, left };
}
function decideLeave(id, ok) {
  const r = S.leaveReqs.find(x => x.id === id); if (!r || r.status !== 'pending') return null;
  if (!can('roster')) return null;
  r.status = ok ? 'approved' : 'rejected'; r.by = actor().id; r.decidedAt = nowDT();
  let res = null;
  if (ok) res = setLeave(r.staffId, r.date, r.type);
  staffNotify(r.staffId, { kind: 'info', title: `劃休${ok ? '已核准' : '未核准'}：${r.date.slice(5)} ${dowLabel(r.date)}`, body: ok ? `已排入班表（${SHIFTS[r.type].name}）${res?.done.length ? `\n當天派工已改派：\n${res.done.join('\n')}` : ''}` : '店長未核准，請再與店長討論。', needAck: false, via: 'app' });
  return res;
}

/* ---------- LINE 打卡 ---------- */
const livePunch = p => !p.voidAt;   // 被店長更正掉的打卡保留在資料裡，但不再計算
function punchesOf(sid, date) { return S.punches.filter(p => p.staffId === sid && !p.callout && livePunch(p) && p.at.startsWith(date)).sort((a, b) => a.at.localeCompare(b.at)); }
/** 夜間待命被叫出勤：以待命那天為準，可跨午夜 */
function calloutsOf(sid, date) {
  const ins = S.punches.filter(p => p.staffId === sid && p.callout && livePunch(p) && p.type === 'in' && p.oncallDate === date);
  return ins.map(p => { const o = S.punches.find(q => q.callout && q.type === 'out' && q.pairId === p.id); return { in: p.at, out: o?.at || null, mins: o ? minsBetween(p.at, o.at) : 0 }; });
}
const openCallout = sid => S.punches.find(p => p.staffId === sid && p.callout && livePunch(p) && p.type === 'in' && !S.punches.some(q => q.pairId === p.id));
const minsBetween = (a, b) => Math.round((parseDT(b) - parseDT(a)) / 60000);
/** 某人某天的出勤 */
function attendanceOf(sid, date) {
  const st = staff(sid), code = rosterCode(st, date), sh = shiftDef(code, st.role, date), ps = punchesOf(sid, date);
  const pin = ps.find(p => p.type === 'in'), pout = [...ps].reverse().find(p => p.type === 'out');
  const r = { code, in: pin?.at, out: pout?.at, late: 0, worked: 0, ot: 0, flags: [] };
  if (pin && sh.work && !sh.oncall) r.late = Math.max(0, minsBetween(`${date}T${sh.start}`, pin.at) - LATE_GRACE) && minsBetween(`${date}T${sh.start}`, pin.at);
  if (pin && pout) {
    r.worked = minsBetween(pin.at, pout.at);
    r.ot = sh.work && !sh.oncall ? Math.max(0, r.worked - Math.min(540, minsBetween(`${date}T${sh.start}`, `${date}T${sh.end}`))) : r.worked;   // 超過班別時數（最多 9 小時，含 1 小時休息）；待命或休假日出勤全算加班
  }
  if (ps.some(p => !p.ok && !p.locAck)) r.flags.push('位置異常');
  if (pin && !sh.work) r.flags.push(`${sh.name}出勤`);
  if (sh.oncall && pin) r.flags.push('待命出勤');
  if (pin && !pout && date < today()) r.flags.push('缺下班卡');
  if (!pin && sh.work && !sh.oncall && (date < today() || new Date() > addMin(parseDT(`${date}T${sh.start}`), NO_PUNCH_ALERT))) r.flags.push('未打卡');
  r.oncall = isOncall(sid, date);
  r.callouts = calloutsOf(sid, date);
  r.calloutMins = r.callouts.reduce((s, x) => s + x.mins, 0);
  r.ot += r.calloutMins;   // 待命被叫出勤的時間全部算加班
  if (r.callouts.length) r.flags.push(`待命出勤 ${r.callouts.length} 次`);
  r.fixes = punchFixes(sid, date);
  if (r.fixes.length) r.flags.push('已更正');
  return r;
}
/** 待命的人按「待命出勤／待命結束」 */
function staffCallout(sid) {
  const at = nowDT(), h = new Date().getHours(), open = openCallout(sid);
  const od = h < 8 && isOncall(sid, dayOffset(-1)) ? dayOffset(-1) : isOncall(sid, today()) ? today() : null;
  S.staffMsgs.push({ id: uid(), to: sid, at, kind: 'me', title: open ? '待命結束' : '待命出勤', body: '', actions: [], via: 'in', readAt: at });
  let title, body;
  if (open) {
    S.punches.push({ id: uid(), staffId: sid, at, type: 'out', callout: true, oncallDate: open.oncallDate, pairId: open.id, ok: true, via: 'LINE' });
    const mins = minsBetween(open.at, at);
    title = `待命出勤結束 ${hm(at)}`; body = `出勤 ${hm(open.at)}–${hm(at)}，共 ${Math.floor(mins / 60)} 小時 ${mins % 60} 分\n已計入加班，辛苦了`;
  } else if (!od) {
    title = '你今晚沒有排夜間待命'; body = '如果是臨時支援，請先跟店長確認，再用一般的上班打卡';
  } else {
    S.punches.push({ id: uid(), staffId: sid, at, type: 'in', callout: true, oncallDate: od, ok: true, via: 'LINE' });
    title = `待命出勤開始 ${hm(at)}`; body = '出勤時間會全部計入加班\n處理完畢請再按一次「待命結束」';
  }
  S.staffMsgs.push({ id: uid(), to: sid, at, kind: 'reply', title, body, actions: [], via: 'reply', readAt: at });
}
/** 員工按打卡（where：store 店內｜away 外出；接上 LINE 時是離店面的實際公尺數，null＝還沒設定店面座標） */
function staffPunch(sid, type, where = 'store') {
  const at = nowDT(), d = today(), st = staff(sid), code = rosterCode(st, d), sh = shiftDef(code, st.role, d);
  const dist = where == null || typeof where === 'number' ? where : where === 'store' ? 20 + Math.floor(Math.random() * 60) : 3200;
  const ok = dist == null || dist <= STORE.radius;
  S.punches.push({ id: uid(), staffId: sid, at, type, dist, ok, via: 'LINE' });
  const lines = [`位置：${dist == null ? '已記錄（店面座標還沒設定，未比對距離）' : ok ? `${STORE.name}（${dist} 公尺內）` : `距離店面 ${(dist / 1000).toFixed(1)} 公里，已通知店長確認`}`, `今日班別：${shiftText(code, st.role, d)}`];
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
    miss.push({ id: st.id, t: `${st.name}（${shiftText(a.code, st.role, d)}${jobs ? `，今天還有 ${jobs} 個派工` : ''}）` });
    if (staffNotify(st.id, { kind: 'alert', title: '你還沒打上班卡', body: `今日班別：${shiftText(a.code, st.role, d)}\n已到班請按選單的「上班打卡」；如果今天請假，請告訴店長`, key: `att:${d}:${st.id}`, actions: [], needAck: false, via: 'line' })) n++;
  });
  // 店長：只在有「新的」未打卡的人時才推（早班一則、晚班一則），人數變動不重推
  const told = (S.sent[`attm:${d}`] || '').split(',').filter(Boolean), fresh = miss.filter(x => !told.includes(x.id));
  if (fresh.length) {
    S.sent[`attm:${d}`] = [...told, ...fresh.map(x => x.id)].join(',');
    managers().forEach(mg => { if (staffNotify(mg.id, { kind: 'alert', title: `上班未打卡 ${fresh.length} 人${told.length ? `（今天累計 ${told.length + fresh.length} 人）` : ''}`, body: fresh.map(x => x.t).join('\n') + '\n可在「排班與出勤」補登打卡，或標記請假並自動改派', actions: ['roster'], needAck: false, via: 'line' })) n++; });
  }
  return n;
}

/* ---------- 店長補登／修改打卡 ---------- */
const PUNCH_TYPE = { in: '上班', out: '下班', loc: '位置' };
/** 某人某天的更正紀錄（S.punchLog） */
const punchFixes = (sid, date) => (S.punchLog || []).filter(x => x.staffId === sid && x.date === date);
const fixText = x => x.type === 'loc' ? `店長確認位置異常（${x.reason}）`
  : `${x.from ? '修改' : '補登'}${PUNCH_TYPE[x.type]} ${x.from ? hm(x.from) : '無'}→${x.to ? hm(x.to) : '刪除'}（${x.reason}）`;
/**
 * 店長更正某人某天的上下班打卡。
 * vals：{ in: 'HH:MM' | '', out: 'HH:MM' | '' }（空字串＝刪除該筆），locAck：確認位置異常
 * 原始打卡不刪除，標記 voidAt／voidBy／voidReason；新的一筆 via='補登'，fixOf 指向被更正的那筆。
 */
function fixPunches(sid, date, vals, reason, locAck = false) {
  reason = (reason || '').trim();
  const by = actor().id, now = nowDT(), errs = [];
  if (!can('roster')) return { errs: [permNote('roster')] };
  if (!reason) errs.push('請填寫更正原因');
  const dt = t => t ? `${date}T${t}` : '';
  const want = { in: dt(vals.in), out: dt(vals.out) };
  if (want.in && want.out && want.out <= want.in) errs.push('下班時間要晚於上班時間（跨午夜的出勤請用「待命出勤」）');
  if (!want.in && want.out) errs.push('有下班卡就要有上班卡');
  if ([want.in, want.out].some(x => x && x > now)) errs.push('不能補登未來的時間');
  if (errs.length) return { n: 0, errs };
  const ps = punchesOf(sid, date), log = [];
  ['in', 'out'].forEach(type => {
    const mine = ps.filter(p => p.type === type);
    const cur = type === 'in' ? mine[0] : mine[mine.length - 1];
    if ((cur?.at || '') === want[type] && mine.length <= 1) return;   // 沒有變更
    mine.forEach(p => Object.assign(p, { voidAt: now, voidBy: by, voidReason: reason }));
    let np = null;
    if (want[type]) { np = { id: uid(), staffId: sid, at: want[type], type, ok: true, via: '補登', by, reason, fixOf: cur?.id || null, fixAt: now }; S.punches.push(np); }
    log.push({ id: uid(), staffId: sid, date, type, from: cur?.at || null, to: want[type] || null, reason, by, at: now });
  });
  if (locAck) {
    const bad = punchesOf(sid, date).filter(p => !p.ok && !p.locAck);
    if (bad.length) { bad.forEach(p => { p.locAck = { by, at: now, reason }; }); log.push({ id: uid(), staffId: sid, date, type: 'loc', from: null, to: null, reason, by, at: now }); }
  }
  if (!log.length) return { n: 0, errs: ['沒有變更'] };
  S.punchLog.push(...log);
  const a = attendanceOf(sid, date);
  staffNotify(sid, { kind: 'info', title: `出勤紀錄已更正：${date.slice(5)} ${dowLabel(date)}`,
    body: `${log.map(x => fixText(x)).join('\n')}\n目前：上班 ${a.in ? hm(a.in) : '—'}、下班 ${a.out ? hm(a.out) : '—'}\n由 ${staffName(by) || '店長'} 更正，有疑問請找店長`, needAck: false, via: 'app' });
  return { n: log.length, errs: [] };
}
/** 某月到今天為止還沒處理的打卡異常（給店長補登） */
function punchTodo(month) {
  const out = [];
  monthDates(month).filter(d => d <= today()).forEach(d => S.staff.forEach(st => {
    const a = attendanceOf(st.id, d), f = a.flags.filter(x => ['未打卡', '缺下班卡', '位置異常'].includes(x));
    if (f.length) out.push({ sid: st.id, date: d, flags: f });
  }));
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

/** 出勤紀錄 CSV（勞基法第 30 條：出勤紀錄記載至分鐘，保存 5 年） */
function punchesCSV(month) {
  const rows = [['日期', '姓名', '職務', '班別', '上班打卡', '下班打卡', '工時(分)', '遲到(分)', '加班(分)', '備註']];
  monthDates(month).filter(d => d <= today()).forEach(d => S.staff.forEach(st => {
    const a = attendanceOf(st.id, d);
    if (!isWork(a.code) && !a.in) return;
    rows.push([d, st.name, st.role, shiftDef(a.code).name, a.in ? hm(a.in) : '', a.out ? hm(a.out) : '', a.worked, a.late, a.ot - a.calloutMins, [...a.flags.filter(f => !f.startsWith('待命出勤') && f !== '已更正'), ...a.fixes.map(fixText)].join('、')]);
    a.callouts.forEach(x => rows.push([d, st.name, st.role, '夜間待命出勤', nice(x.in), x.out ? nice(x.out) : '', x.mins, 0, x.mins, x.out ? '' : '尚未結束']));
  }));
  return rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
}

/* ---------- 示範資料 ---------- */
function rng(seedStr) { let h = 1779033703; for (const ch of seedStr) h = Math.imul(h ^ ch.charCodeAt(0), 3432918353) >>> 0; return () => { h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0; h = Math.imul(h ^ (h >>> 13), 3266489909) >>> 0; return ((h ^= h >>> 16) >>> 0) / 4294967296; }; }
function seedPunches() {
  const now = new Date(), d0 = today();
  const awayId = S.staff.find(s => s.role === '司機' && isDay(rosterCode(s, d0)))?.id;   // 示範：今天有一位司機在外打卡
  monthDates(monthOf(d0)).filter(d => d <= d0).forEach(d => S.staff.forEach(st => {
    const code = rosterCode(st, d), sh = shiftDef(code, st.role, d);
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
  // 示範：約三成的夜晚待命司機被叫出勤
  monthDates(monthOf(d0)).filter(d => d < d0).forEach(d => S.oncallRoles.forEach(role => {
    const id = oncallOf(d, role); const r = rng('co' + d + role);
    if (!id || r() > 0.3) return;
    const tin = addMin(parseDT(`${d}T22:00`), Math.floor(r() * 120)), tout = addMin(tin, 60 + Math.floor(r() * 90));
    const pin = { id: uid(), staffId: id, at: fmtDT(tin), type: 'in', callout: true, oncallDate: d, ok: true, via: 'LINE' };
    S.punches.push(pin, { id: uid(), staffId: id, at: fmtDT(tout), type: 'out', callout: true, oncallDate: d, pairId: pin.id, ok: true, via: 'LINE' });
  }));
}
/** 示範：前幾天有人忘了打下班卡（給店長補登用） */
function seedMissingOut() {
  const d0 = today(), picks = [];
  for (let k = 1; k <= 10 && picks.length < 2; k++) {
    const d = dayOffset(-k);
    if (monthOf(d) !== monthOf(d0)) break;
    const p = S.punches.filter(p => !p.callout && p.via === 'LINE' && p.type === 'out' && p.at.startsWith(d) && staff(p.staffId)?.role !== '店長' && !picks.some(x => x.staffId === p.staffId))[k % 3];
    if (p) picks.push(p);
  }
  S.punches = S.punches.filter(p => !picks.includes(p));
}
function seedLeave() {
  const d1 = dayOffset(9), d2 = dayOffset(16);
  [['u3', d1, '休', '家裡有事'], ['u5', d2, '特', '出國']].forEach(([sid, date, type, note]) => {
    if (!staff(sid)) return;
    S.leaveReqs.push({ id: uid(), staffId: sid, date, type, note, at: fmtDT(addMin(new Date(), -300)), status: 'pending' });
  });
}
