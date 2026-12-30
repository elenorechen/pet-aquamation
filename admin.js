/* =========================================================
   員工後台
   ========================================================= */
'use strict';
const A = {}; // 所有按鈕動作
const UI = { boardQ: '', week: null, day: null, month: null, lineTab: 'line', vol: 60, rosterMonth: null, brush: '休', where: 'store', attDate: null };

/* 導覽：日常用的放上面；管理頁依權限顯示（網址仍可進入，權限另外擋） */
const NAV = [
  ['日常', [['dash', 'dash', '今天'], ['board', 'board', '案件'], ['calendar', 'calendar', '行事曆'], ['roster', 'roster', '排班與出勤']]],
  ['管理', [['customers', 'users', '客戶與寵物', 'customers'], ['catalog', 'flower', '方案與加購品', 'price'], ['reports', 'chart', '營運報表', 'payout'], ['settings', 'settings', '員工與設定', 'staff']]],
];
const isBoss = () => can('roster');
function adminShell(active, inner) {
  const r = actor().role, link = ([k, i, l]) => `<a href="#/${k}" class="${active === k ? 'on' : ''}">${ico(i)} ${l}</a>`;
  const groups = NAV.map(([g, items]) => [g, items.filter(x => !x[3] || can(x[3]))]).filter(([, items]) => items.length);
  return `<div class="layout"><aside class="side">
    ${r === '客服' || isAdmin(actor()) ? `<a class="btn side-new" href="#/new">${ico('plus')} 新增諮詢</a>` : ''}
    ${groups.map(([g, items]) => `<div class="side-g">${groups.length > 1 ? `<div class="side-gh">${g}</div>` : ''}${items.map(link).join('')}</div>`).join('')}
    <div class="side-foot">${LIVE ? link(['line', 'bell', '通知']) : `<div class="side-gh">示範工具</div>${link(['line', 'mobile', '員工 LINE 模擬'])}<div class="small muted" style="padding:4px 12px">資料只存在這個瀏覽器</div>`}</div></aside><main class="main">${inner}</main></div>`;
}
/** 頁內分頁：一頁只放一件事（網址可以直接連到分頁） */
const tabs = (base, cur, list) => `<nav class="tabs">${list.map(([k, l, n]) => `<a href="#/${base}${k ? '/' + k : ''}" class="${cur === k ? 'on' : ''}" ${cur === k ? 'aria-current="page"' : ''}>${l}${n ? ` <span class="badge red">${n}</span>` : ''}</a>`).join('')}</nav>`;
/** 收合區：重畫之後維持原本的開合 */
UI.det = {};
const det = (k, def) => `${(UI.det[k] ?? def) ? 'open' : ''} ontoggle="UI.det['${k}']=this.open"`;
const pill = st => `<span class="pill ${st}">${stage(st)?.short || st}</span>`;
const opt = (v, l, cur) => `<option value="${esc(v)}" ${String(v) === String(cur ?? '') ? 'selected' : ''}>${esc(l)}</option>`;
/** 指派人員的選單。指定職務時，下面另外列出管理職，方便代班 */
const staffOpts = (role, cur, date) => {
  const one = s => opt(s.id, s.name + (s.leftAt ? '（離職）' : date && !worksOn(s, date) ? '（休）' : ''), cur), ok = s => assignable(s) || s.id === cur;
  const main = S.staff.filter(s => (!role || s.role === role) && ok(s)), sub = role ? S.staff.filter(s => s.role !== role && (isAdmin(s) || s.id === cur) && ok(s)) : [];
  return `<option value="">— 選擇 —</option>${main.map(one).join('')}${sub.length ? `<optgroup label="代班">${sub.map(one).join('')}</optgroup>` : ''}`;
};
/** 按鈕不能按時，說明還缺什麼 */
const whyNot = miss => miss.length ? `<span class="why">還缺：${miss.map(esc).join('、')}</span>` : '';
/* 權限：沒有權限的按鈕直接停用並說明；動作函式也再擋一次 */
const lockAttr = k => can(k) ? '' : `disabled title="${esc(permNote(k))}"`;
function guard(k) { if (can(k)) return true; toast(`${permNote(k)}（目前登入：${actor().name}・${actor().role}）`, 'lock'); return false; }
const roBanner = (k, what) => can(k) ? '' : `<div class="infobox">${ico('lock')} 目前登入身分是 <b>${esc(actor().name)}（${actor().role}）</b>：${what}</div>`;
function fld(c, label, path, type = 'text', extra = '') {
  const v = getP(c, path) ?? '';
  return `<label class="fld"><span>${label}</span><input type="${type}" value="${esc(v)}" onchange="A.setF('${c.id}','${path}',this.value,${type === 'number'})" ${extra}></label>`;
}
function selF(c, label, path, options, extra = '') {
  const v = getP(c, path);
  return `<label class="fld"><span>${label}</span><select onchange="A.setF('${c.id}','${path}',this.value)" ${extra}>${options.map(o => Array.isArray(o) ? opt(o[0], o[1], v) : opt(o, o, v)).join('')}</select></label>`;
}
A.setF = (id, path, v, num) => {
  const c = getCase(id); const before = getP(c, path);
  if (path === 'customer.phone') v = normPhone(v) || v.trim();
  setP(c, path, num ? +v : v);
  if (path === 'planId') snapPlan(c);   // 選方案的當下鎖定單價
  if (['planId', 'pet.weight'].includes(path) && String(before) !== String(getP(c, path)) && c.status === 's1' && c.quoteConfirmed) {
    c.quoteConfirmed = false; c.quote = null;
    addLog(c, '方案或體重變更，報價需要飼主重新確認'); toast('方案或體重變了，請重新傳報價給飼主確認', 'alert');
  }
  save(); render();
};

/* ---------- 警示 ---------- */
function alerts() {
  const a = []; const now = new Date();
  S.cases.forEach(c => {
    if (isDone(c)) return;
    if (fzAccruing(c)) {
      const d = freezerBillDays(c);
      if (d > FREE_FREEZER_DAYS) a.push({ lv: 'red', c, t: `冰存第 ${d} 天，已超過免費期，每日加收 ${FREEZER_FEE}` });
      else if (d >= FREE_FREEZER_DAYS - 1) a.push({ lv: 'amber', c, t: `冰存第 ${d} 天，${FREE_FREEZER_DAYS} 日免費期即將到期` });
    }
    if (unsent(c).length) a.push({ lv: 'amber', c, t: `飼主沒有 LINE，${unsent(c).length} 則通知要改用電話告知` });
    if (quoteChanged(c)) a.push(c.quoteResentAt ? { lv: 'blue', wait: true, c, t: '已傳新報價，等飼主確認' } : { lv: 'amber', c, t: '方案或體重變了，需請飼主重新確認報價' });
    if (c.status === 'lead' && daysBetween(c.createdAt, today()) >= 2) a.push({ lv: 'amber', c, t: `潛客已 ${daysBetween(c.createdAt, today())} 天未轉單，建議追蹤` });
    if (c.status === 's3' && !c.ceremony?.type) a.push({ lv: 'blue', c, t: '尚未與飼主約定儀式' });
    if (c.status === 's3' && c.ceremony?.type === '告別式' && c.ceremony.start && !c.ceremony.doneAt) {
      const h = (parseDT(c.ceremony.start) - now) / 36e5;
      if (h < 36 && !cerChecked(c)) a.push({ lv: 'amber', c, t: `告別式 ${nice(c.ceremony.start)}，${cerItems(c).filter(([k]) => !c.ceremony.checklist?.[k]).map(([, l]) => l).join('／')}尚未檢核` });
      if (h < 36 && due(c) > 0) a.push({ lv: 'blue', info: true, c, t: `告別式當天需收費 ${money(due(c))}` });
    }
    if (c.bone?.method === '線上' && c.bone.requestedAt && !c.bone.confirmedAt) a.push(c.bone.question && !c.bone.question.resolvedAt ? { lv: 'red', c, t: '飼主對骨骼照片有疑問，請盡快聯繫說明' } : { lv: 'blue', wait: true, c, t: '等待飼主線上確認骨骼' });
    if (c.status === 's4' && c.aqua?.start && !c.aqua.startedAt && !c.aqua.techId) a.push({ lv: 'amber', c, t: `${nice(c.aqua.start).slice(5)} 的水化還沒有指派技師` });
    c.subOrders.forEach(o => { if (o.status !== '已交付' && o.orderedAt && daysBetween(o.orderedAt, today()) >= 5) a.push({ lv: 'amber', c, t: `委外子單「${o.name}」（${o.vendor}）已 ${daysBetween(o.orderedAt, today())} 天未交付` }); });
    if (c.status === 's2' && c.pickup?.date === today() && !c.pickup.doneAt) a.push({ lv: 'blue', info: true, c, t: `今日${PICKUP_SLOTS[c.pickup.slot].name}待接體（${staffName(c.pickup.driverId)}）` });
  });
  const rank = { red: 0, amber: 1, blue: 2 };
  return a.sort((x, y) => rank[x.lv] - rank[y.lv]);
}
const caseAlerts = c => alerts().filter(a => a.c.id === c.id);

/* ---------- 今天 ----------
   依注意力原則：第一眼只看到「我現在要做什麼」，其他收起來或放到後面。 */
/** 案件的下一步：本階段第一個還沒完成的項目 */
const nextStep = c => isDone(c) ? '' : checklist(c).find(x => !x.ok)?.t || '可以進入下一階段';
/** 把同一案件的多個提醒合成一列（避免同一件事重複出現） */
function groupAlerts(list) {
  const m = new Map(), rank = { red: 0, amber: 1, blue: 2 };
  list.forEach(a => { const g = m.get(a.c.id) || { c: a.c, lv: a.lv, ts: [] }; if (rank[a.lv] < rank[g.lv]) g.lv = a.lv; g.ts.push(a.t); m.set(a.c.id, g); });
  return [...m.values()].sort((x, y) => rank[x.lv] - rank[y.lv]);
}
const alertRow = g => `<a class="arow ${g.lv}" href="#/case/${g.c.id}"><span class="dot"></span><b>${esc(g.c.pet.name)}</b><span class="t">${g.ts.map(esc).join('；')}</span>${pill(g.c.status)}</a>`;
const myCases = () => S.cases.filter(c => !isDone(c) && c.status !== 'lead' && c.owners[c.status] === S.actorId);
/** 這件工作做完了嗎；時間過了但還沒回報完成的要標出來，不能當成已經過去 */
const EV_STAGE = { pickup: 's2', groom: 's3', ceremony: 's3', aqua: 's4', ret: 's5' };
const evDone = e => stageIdx(e.c.status) > stageIdx(EV_STAGE[e.kind]) || !!(e.kind === 'ret' ? e.c.sign?.at : e.c[e.kind]?.doneAt);
const evLate = e => !evDone(e) && e.end <= nowDT();
const evCls = e => evDone(e) ? 'past' : evLate(e) ? 'late' : '';
const evTime = e => e.kind === 'pickup' && PICKUP_SLOTS[e.c.pickup.slot].night ? '21:00 後' : hm(e.start) + '–' + hm(e.end);
function viewDash() {
  const me = actor(), boss = isBoss(), now = nowDT();
  const ev = events().filter(e => e.start.startsWith(today())).sort((a, b) => a.start.localeCompare(b.start));
  const myEv = ev.filter(e => e.staff.includes(me.id)), nextEv = myEv.find(e => !evDone(e));
  const mine = myCases(), al = alerts();
  const act = groupAlerts(al.filter(a => !a.wait && !a.info)), wait = groupAlerts(al.filter(a => a.wait));
  const myAl = id => groupAlerts(al.filter(a => a.c.id === id && !a.info))[0];
  const hello = +now.slice(11, 13) < 11 ? '早安' : +now.slice(11, 13) < 18 ? '午安' : '晚安';
  /* 焦點卡：一次只給一件事 */
  const focus = nextEv ? `<a class="focus" href="#/case/${nextEv.c.id}"><div class="fk ${evLate(nextEv) ? 'tardy' : ''}">${evLate(nextEv) ? '時間已過，還沒回報完成' : '接下來'}</div>
      <div class="ft">${evTime(nextEv)}　${EV_LABEL[nextEv.kind]}・${esc(nextEv.c.pet.name)}</div>
      <div class="fm">${nextEv.res ? esc(resource(nextEv.res)?.name) + '・' : ''}${nextEv.kind === 'pickup' ? esc(nextEv.c.pickup.address || nextEv.c.customer.address || '') : '飼主 ' + esc(nextEv.c.customer.name || '')}</div></a>`
    : mine.length ? `<a class="focus" href="#/case/${mine[0].id}"><div class="fk">接下來</div><div class="ft">${esc(mine[0].pet.name)}：${esc(nextStep(mine[0]))}</div><div class="fm">${esc(stage(mine[0].status).name)}</div></a>`
    : `<div class="focus calm"><div class="fk">接下來</div><div class="ft">今天沒有排到你的工作</div><div class="fm">有新任務時會用 LINE 通知你</div></div>`;
  const myList = `<div class="card"><h3>${ico('board')} 我負責的案件 <span class="badge">${mine.length}</span></h3>
      ${mine.length ? mine.map(c => { const g = myAl(c.id); return `<a class="mrow" href="#/case/${c.id}"><span class="dot ${g?.lv || ''}"></span><b>${esc(c.pet.name)}</b><span class="t">${g ? esc(g.ts.join('；')) : '<span class="muted">下一步：</span>' + esc(nextStep(c))}</span>${pill(c.status)}</a>`; }).join('') : '<div class="empty">目前沒有輪到你的案件</div>'}</div>`;
  const schedule = list => `<div class="card"><h3>${ico('calendar')} ${boss ? '今天的排程' : '我今天的排程'} <span class="sp"></span><a class="btn sec sm" href="#/calendar">行事曆</a></h3>
      ${list.length ? `<div class="slist">${list.map(e => `<a class="srow ${e.staff.includes(me.id) ? 'mine' : ''} ${evCls(e)}" href="#/case/${e.c.id}"><span class="mono">${evTime(e)}</span><span class="ev ${e.kind}">${EV_LABEL[e.kind]}</span><b>${esc(e.c.pet.name)}</b><span class="muted small">${evLate(e) ? '<span class="tardy">未回報</span> ' : evDone(e) ? '完成・' : ''}${e.staff.map(staffName).join('、')}</span></a>`).join('')}</div>` : `<div class="empty">${boss ? '今天沒有排程' : '今天沒有排到你'}</div>`}</div>`;
  const fz = S.cases.filter(c => c.freezer?.inAt && !c.freezer.outAt).length;
  const actN = S.cases.filter(c => !isDone(c) && c.status !== 'lead').length;
  const dueSum = S.cases.filter(c => !isDone(c) && c.status !== 'lead').reduce((s, c) => s + Math.max(0, paid(c) > 0 || ['s4', 's5'].includes(c.status) ? due(c) : 0), 0);
  const head = `<div class="page-head"><div><h1>${hello}，${esc(me.name)}</h1><div class="muted">${today()} ${dowLabel(today())}・${me.role}</div></div><span class="sp"></span>
      ${boss ? `<div class="stats"><a href="#/board"><b>${actN}</b> 進行中</a><a href="#/calendar"><b>${ev.length}</b> 今日排程</a><span class="${fz >= S.freezerSlots - 1 ? 'warn' : ''}"><b>${fz}/${S.freezerSlots}</b> 冰櫃</span><span><b>${money(dueSum)}</b> 應收未收</span></div>` : ''}</div>`;
  if (!boss) return adminShell('dash', `${head}${focus}<div class="cols">${myList}<div>${schedule(myEv)}</div></div>`);
  return adminShell('dash', `${head}
    <div class="cols">
      <div><div class="card"><h3>${ico('alert')} 需要處理 <span class="badge ${act.some(g => g.lv === 'red') ? 'red' : ''}">${act.length}</span></h3>
        ${act.length ? act.map(alertRow).join('') : '<div class="empty">目前沒有需要處理的事</div>'}
        ${wait.length ? `<details class="waitbox"><summary>等飼主回覆（${wait.length}）</summary>${wait.map(alertRow).join('')}</details>` : ''}</div>
        ${mine.length ? myList : ''}</div>
      <div>${schedule(ev)}${dashAttendance()}</div>
    </div>`);
}
/** 今天的出勤：只列出要處理的例外，沒事就一行帶過 */
function dashAttendance() {
  const d = today(), crew = S.staff.filter(s => isActive(s));
  const on = crew.filter(s => isDay(rosterCode(s, d)));
  const miss = crew.filter(s => attendanceOf(s.id, d).flags.includes('未打卡'));
  const pend = S.leaveReqs.filter(r => r.status === 'pending').length;
  const past = monthDates(monthOf(d)).filter(x => x < d && x >= dayOffset(-7));
  const fix = crew.flatMap(s => past.map(x => attendanceOf(s.id, x)).filter(a => a.flags.some(f => ['未打卡', '缺下班卡', '位置異常'].includes(f))));
  const oc = S.oncallRoles.map(r => [r, oncallOf(d, r)]);
  const items = [miss.length && `<b>${miss.length}</b> 人還沒打上班卡：${miss.map(s => esc(s.name)).join('、')}`, pend && `<b>${pend}</b> 筆劃休等你核准`, fix.length && `近 7 天 <b>${fix.length}</b> 筆打卡要補登`, ...oc.filter(([, s]) => !s).map(([r]) => `今晚${r}待命<b class="red">還沒排</b>`)].filter(Boolean);
  return `<div class="card"><h3>${ico('usercheck')} 出勤 <span class="muted small" style="font-weight:400">在班 ${on.length} 人</span><span class="sp"></span><a class="btn sec sm" href="#/roster">排班與出勤</a></h3>
    ${items.length ? `<ul class="plain">${items.map(x => `<li>${x}</li>`).join('')}</ul>` : '<div class="muted small">出勤都正常</div>'}
    <div class="small muted" style="margin-top:6px">${ico('moon')} 今晚待命：${oc.map(([r, s]) => `${r} ${s ? staffName(s) : '—'}`).join('・') || '—'}</div></div>`;
}

/* ---------- 看板 ---------- */
function viewBoard(only) {
  if (!stage(only) || only === 'cancelled') only = null;
  const q = UI.boardQ.trim().toLowerCase();
  const match = c => !q || [c.pet.name, c.no, c.customer.name, c.customer.phone].some(v => String(v || '').toLowerCase().includes(q));
  return adminShell('board', `
    <div class="page-head"><div><h1>案件</h1></div><span class="sp"></span>
      <input placeholder="搜尋寵物／編號／飼主／電話" value="${esc(UI.boardQ)}" oninput="UI.boardQ=this.value;clearTimeout(window._bq);window._bq=setTimeout(()=>{render();const i=document.querySelector('.page-head input');i.focus();i.setSelectionRange(i.value.length,i.value.length)},250)" style="width:260px">
      <a class="btn" href="#/new">＋ 新增諮詢</a></div>
    <div class="chips" style="margin-bottom:10px"><a class="chip ${only ? '' : 'on'}" href="#/board">全部</a>${STAGES.map(s => `<a class="chip ${only === s.key ? 'on' : ''}" href="#/board/${s.key}" style="--c:${s.c}">${s.short} <span class="n">${S.cases.filter(c => c.status === s.key).length}</span></a>`).join('')}</div>
    <div class="board ${only ? 'one' : ''}">${STAGES.filter(s => !only || s.key === only).map(s => {
      const list = S.cases.filter(c => (c.status === s.key || (s.key === 'closed' && c.status === 'cancelled')) && match(c)).sort((a, b) => (b.closedAt || b.cancel?.at || b.createdAt).localeCompare(a.closedAt || a.cancel?.at || a.createdAt));
      const shown = s.key === 'closed' && !only ? list.slice(0, 8) : list;
      return `<div class="col"><div class="col-h" style="--c:${s.c}">${s.name}<span class="sp"></span><span class="badge">${list.length}</span></div>
        ${shown.map(c => { const g = groupAlerts(caseAlerts(c).filter(a => !a.info))[0], mineC = c.owners[c.status] === S.actorId && !isDone(c); return `<div class="ccard ${mineC ? 'mine' : ''}" title="${c.no || '尚未建檔'}" onclick="location.hash='#/case/${c.id}'">
          <div class="row"><span class="t">${esc(c.pet.name || '（未命名）')}</span><span class="muted small">${esc(c.pet.species)}${c.pet.weight ? '・' + c.pet.weight + 'kg' : ''}</span>${c.status === 'cancelled' ? '<span class="badge red">已取消</span>' : ''}</div>
          <div class="m">${!isDone(c) && c.status !== 'lead' ? `${mineC ? '<b>我負責</b>' : staffName(c.owners[c.status]) || '未指派'}` : esc(c.customer.name || '—')}</div>
          ${g ? `<div class="sig ${g.lv}"><span class="dot"></span>${esc(g.ts[0])}${g.ts.length > 1 ? `<span class="more">+${g.ts.length - 1}</span>` : ''}</div>` : ''}
        </div>`; }).join('') || '<div class="empty small">—</div>'}
        ${list.length > shown.length ? `<div class="small muted" style="text-align:center">另有 ${list.length - shown.length} 件，見客戶頁</div>` : ''}
      </div>`;
    }).join('')}</div>`);
}

/* ---------- 新增諮詢（含 LINE/AI 收單模擬） ---------- */
function viewNew() {
  return adminShell('new', `
    <div class="page-head"><div><h1>新增諮詢</h1></div></div>
    <div class="cols">
      <div class="card"><form id="newForm" onsubmit="event.preventDefault();A.createCase()">
        <h3>飼主</h3>
        <div class="form-grid">
          <label class="fld"><span>姓名 *</span><input name="cname" required></label>
          <label class="fld"><span>電話 *</span><input name="phone" required inputmode="tel" placeholder="0912345678" oninput="A.dupCheck(this.value)"></label>
          <label class="fld"><span>LINE ID</span><input name="line"></label>
          <label class="fld"><span>從哪裡來</span><select name="source">${SOURCES.map(s => opt(s, s, '電話')).join('')}</select></label>
        </div>
        <div id="dupBox"></div>
        <h3 style="margin-top:14px">寵物</h3>
        <div class="form-grid">
          <label class="fld"><span>名字 *</span><input name="pname" required></label>
          <label class="fld"><span>種類</span><select name="species">${['狗', '貓', '兔', '鼠', '鳥', '其他'].map(s => opt(s, s)).join('')}</select></label>
          <label class="fld"><span>體重 (kg)</span><input name="weight" type="number" step="0.1" min="0"></label>
        </div>
        <details class="mini" id="newMore" style="margin-top:12px"><summary>地址、品種、轉介特約商、備註（可以之後再補）</summary>
          <div class="form-grid" style="margin-top:6px">
            <label class="fld" style="grid-column:1/-1"><span>地址（接體地點）</span><input name="address"></label>
            <label class="fld"><span>品種</span><input name="breed"></label>
            <label class="fld"><span>轉介特約商</span><select name="hospital"><option value="">無</option>${S.hospitals.map(h => opt(h.id, h.name)).join('')}</select></label>
            <label class="fld" style="grid-column:1/-1"><span>備註</span><textarea name="note" rows="2"></textarea></label>
          </div></details>
        <input type="hidden" name="intent" value="lead">
        <div class="advbar"><span class="sp"></span><button class="btn sec" onclick="this.form.intent.value='lead'">只是諮詢，先存潛客</button><button class="btn" onclick="this.form.intent.value='s1'">確定服務，開始報價 ${ico('right')}</button></div>
      </form></div>
      <div class="card"><h3>${ico('robot')} 貼上 LINE 對話，自動填表（模擬）</h3>
        <textarea id="aiText" rows="6" aria-label="LINE 對話內容">您好，我是陳小姐，我家的貓咪叫芝麻，今天早上在家離開了…牠大概 4.5 公斤，之前都在安心動物醫院看診。想問水化的方案跟價格，電話 0928-123-456，謝謝。</textarea>
        <div class="row end" style="margin-top:8px"><button class="btn sec" onclick="A.aiParse()">${ico('left')} 填入表單</button></div>
        <div id="aiOut"></div>
      </div>
    </div>`);
}
A.aiParse = () => {
  const t = $('#aiText').value; const f = $('#newForm');
  const got = [];
  const phone = t.match(/09\d{2}[-\s]?\d{3}[-\s]?\d{3}/); if (phone) { f.phone.value = phone[0].replace(/\D/g, ''); got.push('電話'); }
  const w = t.match(/(\d+(?:\.\d+)?)\s*(kg|KG|公斤)/); if (w) { f.weight.value = w[1]; got.push('體重'); }
  const sp = [['貓', '貓'], ['狗', '狗'], ['兔', '兔'], ['鼠', '鼠'], ['鳥', '鳥']].find(([k]) => t.includes(k)); if (sp) { f.species.value = sp[1]; got.push('種類'); }
  const pn = t.match(/(?:叫|名字是|名叫)\s*([A-Za-z]{1,12}|[一-龥]{1,3})/); if (pn) { f.pname.value = pn[1]; got.push('寵物名字'); }
  const cn = t.match(/我是\s*([一-龥]{1,2}(?:先生|小姐|太太))/); if (cn) { f.cname.value = cn[1]; got.push('飼主'); }
  const hp = S.hospitals.find(h => t.includes(h.name) || t.includes(h.name.replace('動物醫院', ''))); if (hp) { f.hospital.value = hp.id; got.push('轉介特約商'); }
  f.source.value = 'AI客服'; f.note.value = 'AI 收單原文：' + t.slice(0, 120); $('#newMore').open = true;
  if (/價格|方案|問/.test(t) && !/確定|預約/.test(t)) f.intent.value = 'lead';
  A.dupCheck(f.phone.value);
  $('#aiOut').innerHTML = `<div class="okbox">已擷取：${got.join('、') || '（無）'}。請確認表單後儲存。</div>`;
};
const dupLine = x => `<a href="#/case/${x.id}">${esc(x.pet.name || '（未命名）')}</a>（${[x.no, x.status === 'cancelled' ? '已取消' : stage(x.status).short, x.createdAt.slice(0, 10)].filter(Boolean).join('・')}）`;
A.dupCheck = v => {
  const box = $('#dupBox'); if (!box) return;
  const m = samePhone(v);
  box.innerHTML = m.length ? `<div class="warnbox small" style="margin-top:8px">這支電話已有 ${m.length} 筆紀錄：${m.map(dupLine).join('、')}<br>${m.some(x => x.status === 'lead') ? '還在潛客名單的那筆可能就是同一次諮詢，儲存時可以選擇合併。' : '可能是回頭客，或同一位飼主的另一隻寶貝。'}</div>` : '';
};
A.createCase = () => {
  const f = $('#newForm'); const intent = f.intent.value, phone = normPhone(f.phone.value) || f.phone.value.trim(), pname = f.pname.value.trim();
  // 同一支電話、同一隻寶貝還在潛客名單：問要不要合併，避免同一位飼主拆成兩筆
  const lead = samePhone(phone).find(x => x.status === 'lead' && (!x.pet.name || x.pet.name === pname));
  if (lead && confirm(`這支電話已在潛客名單：${lead.pet.name || '（未命名）'}・${lead.customer.name}（${lead.createdAt.slice(0, 10)} 建立）。\n\n按「確定」合併到那一筆（補上這次填的資料）\n按「取消」另外新增一筆`)) {
    const fill = (o, k, v) => { if (v && !o[k]) o[k] = v; };
    fill(lead.customer, 'name', f.cname.value.trim()); fill(lead.customer, 'line', f.line.value.trim()); fill(lead.customer, 'address', f.address.value.trim());
    fill(lead.pet, 'name', pname); fill(lead.pet, 'breed', f.breed.value.trim()); fill(lead.pet, 'weight', +f.weight.value || 0); fill(lead, 'hospitalId', f.hospital.value);
    if (f.note.value.trim()) lead.note = [lead.note, f.note.value.trim()].filter(Boolean).join('\n');
    addLog(lead, `${f.source.value} 再次進線，合併到這筆潛客`);
    if (intent === 's1') { lead.pet.passed ||= today(); advance(lead); if (actor().role === '客服') lead.owners.s1 = actor().id; }
    save(); toast(intent === 's1' ? `已合併並建檔：${lead.no}` : '已合併到原本的潛客');
    location.hash = '#/case/' + lead.id; return;
  }
  const c = newCase({
    source: f.source.value, hospitalId: f.hospital.value, note: f.note.value, status: 'lead',
    customer: { name: f.cname.value.trim(), phone, line: f.line.value.trim(), address: f.address.value.trim() },
    pet: { name: pname, species: f.species.value, breed: f.breed.value.trim(), weight: +f.weight.value || 0, passed: today() },
  });
  c.owners.lead = S.actorId;
  const prev = samePhone(phone);
  S.cases.push(c);
  addLog(c, `${c.source} 進線建立${intent === 'lead' ? '潛客' : '案件'}`);
  if (prev.length) addLog(c, `同一支電話之前有：${prev.map(x => `${x.pet.name}（${x.no || '潛客'}）`).join('、')}`, '系統');
  if (intent === 's1') { advance(c); c.owners.s1 = actor().role === '客服' ? actor().id : c.owners.s1; }
  save(); toast(intent === 's1' ? `已建檔：${c.no}` : '已加入潛客名單');
  location.hash = '#/case/' + c.id;
};

/* ---------- 案件詳情 ---------- */
function viewCase(id) {
  const c = getCase(id);
  if (!c) return adminShell('board', '<div class="card empty">找不到此案件</div>');
  const si = stageIdx(c.status === 'cancelled' ? c.cancel.from : c.status);
  const role = stage(c.status)?.role;
  const cl = checklist(c); const allOk = cl.every(x => x.ok);
  const al = caseAlerts(c);
  const lvTop = al.some(a => a.lv === 'red') ? 'errbox' : al.some(a => a.lv === 'amber') ? 'warnbox' : 'infobox';
  const done = cl.filter(x => x.ok).length, steps = !['lead', 's1'].includes(c.status);
  const more = [c.code && `<button onclick="A.showLabel('${c.id}')">${ico('tag')} 防錯條碼標籤</button>`,
    c.no && !LIVE && `<a href="#/p/case/${c.id}" onclick="sessionStorage.setItem('portal_${c.id}','1')">${ico('eye')} 看飼主進度頁</a>`,
    canBack(c) && `<button ${lockAttr('back')} onclick="A.back('${c.id}')">${ico('left')} 退回或更正</button>`,
    ['s2', 's3', 's4', 's5'].includes(c.status) && `<button ${lockAttr('back')} onclick="A.changePlan('${c.id}')">${ico('flower')} 變更方案</button>`,
    !isDone(c) && c.status !== 'lead' && `<button ${lockAttr('refund')} onclick="A.cancelCase('${c.id}')">${ico('x')} 取消案件</button>`].filter(Boolean);
  return adminShell('board', `
    <div class="case-head">
      <a href="#/board" class="btn sec sm" title="回到案件">${ico('left')}</a>
      <span class="pet">${esc(c.pet.name || '（未命名）')}</span>${pill(c.status)}
      <span class="mono muted small">${c.no || '尚未建檔'}</span>
      <span class="sp"></span>
      ${!isDone(c) && role ? `<label class="owner-sel">負責 <select onchange="A.setOwner('${c.id}',this.value)">${staffOpts(null, c.owners[c.status])}</select></label>` : ''}
      ${more.length ? `<details class="more"><summary class="btn sec sm">更多</summary><div class="menu">${more.join('')}</div></details>` : ''}
    </div>
    ${c.status !== 'lead' ? `<div class="stepper">${STAGES.slice(1).map(s => { const i = stageIdx(s.key); const cls = i < si ? 'done' : i === si && c.status !== 'cancelled' ? 'cur' : ''; return `<div class="step ${cls}" title="${s.name}${c.owners[s.key] ? '｜' + staffName(c.owners[s.key]) : ''}">${s.short}${c.owners[s.key] && s.key !== 'closed' && cls === 'cur' ? `<div class="small" style="opacity:.85">${staffName(c.owners[s.key])}</div>` : ''}</div>`; }).join('')}</div>` : ''}
    ${c.status === 'cancelled' ? `<div class="errbox">${ico('x')} 本案已於 ${nice(c.cancel.at)} 由 ${esc(c.cancel.by)} 取消（原階段：${esc(stage(c.cancel.from).name)}）・原因：${esc(c.cancel.reason)}</div>` : ''}
    ${al.length ? `<div class="${lvTop} casealert">${al.length === 1 ? esc(al[0].t) : `<ul>${al.map(a => `<li>${esc(a.t)}</li>`).join('')}</ul>`}</div>` : ''}
    <div class="cols">
      <div>
        <div class="card stage-card">
          <h3>${stage(c.status).name}<span class="sp"></span>${!isDone(c) ? `<span class="muted small" style="font-weight:400">完成 ${done}/${cl.length}</span>` : ''}</h3>
          ${!isDone(c) && steps ? `<div class="prog"><i style="width:${Math.round(done / cl.length * 100)}%"></i></div>` : ''}
          ${!isDone(c) && !steps ? `<ul class="checklist">${cl.map(x => `<li class="${x.ok ? 'ok' : ''}"><span class="ck">${x.ok ? ico('check') : ''}</span><span class="t">${esc(x.t)}</span></li>`).join('')}</ul>` : ''}
          ${stagePanel(c)}
          ${!isDone(c) ? `<div class="advbar"><span class="muted small">${allOk ? '本階段都完成了' : whyNot(cl.filter(x => !x.ok).map(x => x.t))}</span><span class="sp"></span>
            ${c.status === 'lead' ? `<button class="btn sec" ${lockAttr('delLead')} onclick="A.delCase('${c.id}')">刪除潛客</button>` : ''}
            ${canBack(c) && can('back') ? `<button class="btn sec" onclick="A.back('${c.id}')">退回或更正</button>` : ''}
            <button class="btn" ${allOk ? '' : 'disabled title="完成上方所有項目後才能進入下一階段"'} onclick="A.advance('${c.id}')">${ADVANCE_LABEL[c.status]} ${ico('right')}</button></div>` : ''}
        </div>
        ${photoCard(c)}
      </div>
      <div>
        ${infoCard(c)}
        ${c.status !== 'lead' ? billCard(c) : ''}
        ${noticeCard(c)}
        <details class="card logcard"><summary><h3>${ico('receipt')} 操作紀錄 <span class="badge">${c.log.length}</span></h3></summary><div class="log">${c.log.map(l => `<div><span class="when">${nice(l.at)}</span><b>${esc(l.by)}</b>｜${esc(l.text)}</div>`).join('')}</div></details>
      </div>
    </div>`);
}
/** 有前面的階段可以退、或這個階段有已完成的步驟可以改回 */
const canBack = c => !isDone(c) && c.status !== 'lead' && (backTargets(c).length || undoable(c).length);
A.back = id => {
  if (!guard('back')) return;
  const c = getCase(id), un = undoable(c), to = backTargets(c).reverse();
  openModal(`<h2>退回或更正</h2><p class="muted small">${esc(c.pet.name)}・目前在「${esc(stage(c.status).name)}」</p>
    <label class="fld"><span>要改哪裡</span><select id="bkTo" onchange="A.backPreview('${id}')">
      ${to.length ? `<optgroup label="退回前面的階段">${to.map(s => opt('to:' + s, stage(s).name)).join('')}</optgroup>` : ''}
      ${un.length ? `<optgroup label="這個階段已完成的步驟">${un.map(([k, l]) => opt('un:' + k, `「${l}」改回未完成`)).join('')}</optgroup>` : ''}</select></label>
    <div id="bkPrev" style="margin-top:8px"></div>
    <label class="fld" style="margin-top:8px"><span>原因（必填，會留在操作紀錄）</span><input id="bkWhy" placeholder="例如：飼主想改成舉行告別式"></label>
    <div class="row end" style="margin-top:12px"><button class="btn sec" onclick="closeModal()">取消</button><button class="btn" onclick="A.backSave('${id}')">確定</button></div>`);
  A.backPreview(id);
};
A.backPreview = id => {
  const c = getCase(id), [t, k] = $('#bkTo').value.split(':'), more = t === 'un' ? undoWith(c, k).slice(1).map(x => x[1]) : [];
  const wet = c.aqua?.startedAt && (t === 'to' ? k !== 's4' : k === 'aquaStart');
  $('#bkPrev').innerHTML = `<div class="${wet ? 'warnbox' : 'infobox'} small">${t === 'to' ? '已填的資料、收款、派工和預約都會保留。退回後可以把那個階段已完成的步驟改回未完成，再重新處理。' : more.length ? `後面的「${more.map(esc).join('」「')}」也會一起改回未完成。` : '只會改這一個步驟，其他資料不變。'}${wet ? '<br><b>水化已經開始，請先確認現場狀況。</b>' : ''}</div>`;
};
A.backSave = id => {
  if (!guard('back')) return;
  const c = getCase(id), [t, k] = $('#bkTo').value.split(':'), why = $('#bkWhy').value.trim(); if (!why) return toast('請填寫原因', 'alert');
  const ok = t === 'to' ? stepBack(c, k, why) : undoStep(c, k, why); if (!ok) return toast('案件狀態已經改變，請重新開啟這個視窗', 'alert');
  save(); closeModal(); render(); toast(t === 'to' ? `已退回：${stage(k).name}` : '已改回未完成', 'check');
};
A.changePlan = id => {
  if (!guard('back')) return;
  const c = getCase(id), now = planPrice(c), alts = activePlans().filter(p => p.id !== c.planId);
  openModal(`<h2>變更方案</h2><p class="muted small">${esc(c.pet.name)}・目前「${esc(planOf(c)?.name || '—')}」${money(now)}・已收 ${money(paid(c))}</p>
    ${alts.map((p, i) => { const d = priceFor(p, c.pet.weight) - now; return `<label class="row planpick"><input type="radio" name="cpTo" value="${p.id}" ${i ? '' : 'checked'}><b>${esc(p.name)}</b><span class="muted small">${p.cer ? `含 ${p.cer} 分鐘告別式` : '不含告別式'}</span><span class="sp"></span><b>${money(priceFor(p, c.pet.weight))}</b><span class="small muted">${d ? `${d > 0 ? '+' : '−'}${money(Math.abs(d))}` : '同價'}</span></label>`; }).join('') || '<div class="empty">沒有其他開放的方案</div>'}
    <label class="fld" style="margin-top:10px"><span>原因（必填，只留在內部紀錄）</span><input id="cpWhy" placeholder="例如：飼主來電改選"></label>
    <ul class="small muted" style="padding-left:18px"><li>會自動傳新報價給飼主，飼主確認前不能收款。</li><li>新方案比較便宜、已經多收的，會在「報價與帳務」顯示溢收，可以退款。</li>${stageIdx(c.status) > stageIdx('s3') ? '<li>要補辦或取消告別式，改完方案後再按「退回或更正」回到儀式階段。</li>' : ''}</ul>
    <div class="row end"><button class="btn sec" onclick="closeModal()">取消</button><button class="btn" ${alts.length ? '' : 'disabled'} onclick="A.changePlanSave('${id}')">變更方案</button></div>`);
};
A.changePlanSave = id => {
  if (!guard('back')) return;
  const c = getCase(id), pid = document.querySelector('[name=cpTo]:checked')?.value, why = $('#cpWhy').value.trim();
  if (!why) return toast('請填寫原因', 'alert'); if (!plan(pid)) return;
  switchPlan(c, pid, why, true); save(); closeModal(); render(); toast('已變更方案，並傳新報價給飼主', 'check');
};
A.setOwner = (id, v) => {
  const c = getCase(id), old = c.owners[c.status]; if (old === v) return;
  c.owners[c.status] = v; addLog(c, `負責人改為 ${staffName(v)}${old ? `（原本 ${staffName(old)}）` : ''}`);
  if (old) onUnassigned(c, old, ['owner:' + c.status], `${stage(c.status).name}負責人`);
  if (v) onOwnerChange(c, v); save(); render();
};
A.advance = id => {
  const c = getCase(id); if (!checklist(c).every(x => x.ok)) return;
  const next = ORDER[stageIdx(c.status) + 1], msg = advanceMsg(c, next), o = next !== 'closed' ? c.owners[next] || defaultOwner(c, next) : null;
  openModal(`<h2>${esc(ADVANCE_LABEL[c.status])}</h2>
    <p>${esc(c.pet.name)} 將進入「<b>${esc(stage(next).name)}</b>」${o ? `，負責人 <b>${esc(staffName(o))}</b>` : ''}。</p>
    ${next === 'closed' ? `<div class="warnbox small">結案後${c.hospitalId ? '會計入特約商分潤，' : ''}案件就不能再修改；之後需要補做，只有${permRoles('reopen').join('、')}可以重新開啟。</div>` : ''}
    ${msg ? `<label class="consent"><input type="checkbox" id="advTell" ${passedBefore(c, next) ? '' : 'checked'}> 傳 LINE 通知飼主${hasLine(c.customer) ? '' : '（飼主沒有 LINE，會提醒你改打電話）'}</label>
      ${passedBefore(c, next) ? '<div class="small muted">這個案件曾經退回，飼主之前已經收過這則通知，所以先不勾選。</div>' : ''}
      <div class="infobox small" style="margin-top:6px">${esc(msg)}</div>` : ''}
    <div class="row end" style="margin-top:12px"><button class="btn sec" onclick="closeModal()">取消</button><button class="btn" onclick="A.advanceGo('${c.id}')">確定 ${ico('right')}</button></div>`);
};
A.advanceGo = id => {
  const c = getCase(id), tell = $('#advTell') ? $('#advTell').checked : true; closeModal(); if (!checklist(c).every(x => x.ok)) return render();
  advance(c, tell); save(); toast(`已進入：${stage(c.status).name}`); render();
};
A.delCase = id => { if (!guard('delLead') || !confirm('確定刪除這筆潛客？')) return; S.cases = S.cases.filter(c => c.id !== id); save(); location.hash = '#/board'; };
A.showLabel = id => {
  const c = getCase(id);
  openModal(`<h2>防錯條碼標籤</h2><p class="muted small">貼在遺體袋、冰櫃格、水化籃與骨灰罐上；每個交接點都要掃碼，核對錯誤會擋下作業。</p>
    <div style="border:1px dashed #999;padding:14px;border-radius:8px;text-align:center">
      <div style="font-size:18px;font-weight:700">${esc(c.pet.name)}｜${esc(c.pet.species)} ${c.pet.weight}kg</div>
      <div class="small">飼主 ${esc(c.customer.name)}　${c.no}</div>${barcodeSVG(c.code)}</div>
    <div class="row end noprint" style="margin-top:12px"><button class="btn" onclick="window.print()">列印</button></div>`);
};

function infoCard(c) {
  const dup = samePhone(c.customer.phone, c.id);
  const editing = UI.editInfo === c.id, form = ['lead', 's1'].includes(c.status) || editing;
  if (!form) {
    const v = (x, miss = '未填') => x ? esc(x) : `<span class="missing">${miss}</span>`;
    return `<div class="card"><h3>${ico('contact')} 飼主與寵物<span class="sp"></span><button class="btn sec sm" onclick="UI.editInfo='${c.id}';render()">編輯</button></h3>
      ${dup.length ? `<div class="small muted" style="margin-bottom:6px">同一支電話還有：${dup.map(dupLine).join('、')}</div>` : ''}
      <dl class="kv">
        <dt>飼主</dt><dd>${v(c.customer.name)}・${v(c.customer.phone)}・${LIVE ? liveOwnerLine(c) : c.customer.line ? 'LINE ' + esc(c.customer.line) : '<span class="missing">沒有 LINE</span>'}</dd>
        <dt>地址</dt><dd>${v(c.customer.address)}</dd>
        <dt>寵物</dt><dd>${v(c.pet.name)}・${esc(c.pet.species || '')}${c.pet.breed ? '・' + esc(c.pet.breed) : ''}・${c.pet.weight ? c.pet.weight + ' kg' : '<span class="missing">體重未填</span>'}</dd>
        <dt>離世日</dt><dd>${v(c.pet.passed)}${c.pet.birth ? `<span class="muted small">　生日 ${c.pet.birth}</span>` : ''}</dd>
        ${c.hospitalId ? `<dt>轉介特約商</dt><dd>${esc(hospital(c.hospitalId)?.name || '')}</dd>` : ''}
        ${c.note ? `<dt>備註</dt><dd>${esc(c.note)}</dd>` : ''}
      </dl></div>`;
  }
  return `<div class="card"><h3>${ico('contact')} 飼主與寵物${editing ? `<span class="sp"></span><button class="btn sm" onclick="UI.editInfo=null;render()">完成</button>` : ''}</h3>
    ${dup.length ? `<div class="infobox small">同一支電話還有：${dup.map(dupLine).join('、')}</div>` : ''}
    <div class="form-grid">
      ${fld(c, '飼主', 'customer.name')}${fld(c, '電話', 'customer.phone')}${fld(c, 'LINE ID', 'customer.line')}
      ${selF(c, '來源', 'source', SOURCES)}
    </div>
    <div style="margin-top:8px">${fld(c, '地址', 'customer.address')}</div>
    <div class="form-grid" style="margin-top:8px">
      ${fld(c, '寵物名字', 'pet.name')}${selF(c, '種類', 'pet.species', ['狗', '貓', '兔', '鼠', '鳥', '其他'])}${fld(c, '品種', 'pet.breed')}${fld(c, '體重 kg', 'pet.weight', 'number', 'step="0.1" min="0"')}
      ${fld(c, '生日', 'pet.birth', 'date')}${fld(c, '離世日', 'pet.passed', 'date')}
      ${selF(c, '轉介特約商', 'hospitalId', [['', '無'], ...S.hospitals.map(h => [h.id, h.name])])}
    </div>
    <label class="fld" style="margin-top:8px"><span>備註</span><textarea rows="2" onchange="A.setF('${c.id}','note',this.value)">${esc(c.note)}</textarea></label>
  </div>`;
}

function payTable(c) {
  if (!c.payments.length) return '';
  const inv = no => c.invoices.find(i => i.no === no);
  return `<details class="mini"><summary>收款與電子發票（${c.payments.length}）</summary><table>${c.payments.map(p => p.refund
    ? `<tr><td class="small">${nice(p.at)}<br>退款・${p.method}・${esc(p.by)}<div class="muted">${esc(p.reason || '')}${p.note ? '・' + esc(p.note) : ''}</div></td><td class="num" style="color:var(--red)">−${money(-p.amount).slice(4)}</td><td></td></tr>`
    : `<tr><td class="small">${nice(p.at)}<br>${p.method}${p.online ? '（線上）' : ''}・${esc(p.by)}</td><td class="num">${money(p.amount)}</td><td><a href="javascript:A.showInvoice('${c.id}','${p.invoiceNo}')" class="mono small" ${inv(p.invoiceNo)?.voidAt ? 'style="text-decoration:line-through"' : ''}>${p.invoiceNo}</a>${inv(p.invoiceNo)?.voidAt ? '<div class="small" style="color:var(--red)">已作廢</div>' : (inv(p.invoiceNo)?.allow || []).length ? '<div class="small" style="color:var(--amber)">已折讓</div>' : ''}</td></tr>`).join('')}</table></details>`;
}
function billCard(c) {
  if (c.status === 'cancelled') return `<div class="card"><h3>${ico('coins')} 帳務（已取消）</h3>
    <table><tr><td>收款</td><td class="num">${money(paid(c) + refunded(c))}</td></tr><tr><td>退款</td><td class="num">${money(refunded(c))}</td></tr><tr><th>實收</th><th class="num">${money(paid(c))}</th></tr></table>
    ${payTable(c)}${paid(c) > 0 ? `<div class="row end" style="margin-top:8px"><button class="btn sec sm" ${lockAttr('refund')} onclick="A.refund('${c.id}')">再退款</button></div>` : ''}</div>`;
  const items = billItems(c); const d = due(c); const qc = quoteChanged(c) && c.status !== 's1';
  const fzNote = c.freezer?.inAt ? (fzAccruing(c) ? `冰存費每日累計中：第 ${freezerBillDays(c)} 天（${FREE_FREEZER_DAYS} 天內免費）` : `冰存費計到 ${freezerBillEnd(c)}（${fzDecided(c) ? '飼主約定的日子' : '出冰櫃'}），之後不再加收`) : '';
  return `<div class="card"><h3>${ico('coins')} 報價與帳務</h3>
    ${qc ? `<div class="warnbox">報價確認後${c.quote.planId !== c.planId ? '方案' : '體重'}有變更：方案金額 ${money(c.quote.planAmt)} → ${money(planPrice(c))}。${c.quoteResentAt ? `已於 ${nice(c.quoteResentAt).slice(5)} 傳送新報價，等飼主回覆。` : '請先傳新報價給飼主確認，確認前不能收款。'}
      <div class="row end" style="margin-top:6px">${c.quoteResentAt ? `<button class="btn sm" onclick="A.requoteOk('${c.id}')">${ico('check')} 飼主已確認新報價</button>` : `<button class="btn sm" onclick="A.requote('${c.id}')">傳送新報價（LINE）</button>`}</div></div>` : ''}
    <div class="billsum"><div><span>合計</span><b>${money(billTotal(c))}</b></div><div><span>已收</span><b>${money(paid(c))}</b></div><div class="${d > 0 ? 'owe' : d < 0 ? 'over' : 'ok'}"><span>${d >= 0 ? '未收' : '溢收'}</span><b>${money(Math.abs(d))}</b></div></div>
    <details class="mini"><summary>費用明細（${items.length} 項）</summary><table>${items.map(i => `<tr><td>${esc(i.name)}</td><td class="num">${money(i.amt)}</td></tr>`).join('') || '<tr><td class="empty">尚未選擇方案</td></tr>'}</table></details>
    ${fzNote ? `<div class="small muted" style="margin-top:4px">${ico('snow')} ${fzNote}</div>` : ''}
    ${payTable(c)}
    ${d > 0 && c.status !== 's1' ? `<div class="sub"><h4>收款${c.ceremony?.type === '不儀式' ? '（不儀式：水化前先收）' : c.ceremony?.type === '告別式' ? '（告別式當天收）' : ''}</h4>
      ${LIVE ? '<div class="small amber-t">還沒接電子發票：系統裡的發票號碼只是內部紀錄，正式發票請另外開立。</div>' : ''}<div class="row"><select id="payMethod">${PAY_METHODS.map(m => opt(m, m)).join('')}</select><input id="payCarrier" placeholder="手機條碼載具（選填）" style="width:150px"><span class="sp"></span><button class="btn" ${qc ? 'disabled title="飼主確認新報價後才能收款"' : lockAttr('pay')} onclick="A.pay('${c.id}')">收款 ${money(d)} 並開立電子發票</button></div>
      ${!can('pay') ? `<div class="small muted" style="margin-top:4px">${esc(permNote('pay'))}</div>` : ''}</div>` : ''}
    ${d < 0 ? `<div class="sub"><h4>溢收 ${money(-d)}</h4><div class="row"><span class="small muted">例如移除了已收款的加購品；退款會自動作廢或折讓發票</span><span class="sp"></span><button class="btn sec" ${lockAttr('refund')} onclick="A.refund('${c.id}',${-d})">退還溢收</button></div></div>` : ''}
    <div class="row end" style="margin-top:8px"><a href="javascript:void(0)" class="small" onclick="A.showQuote('${c.id}')">檢視報價單</a></div>
  </div>`;
}
A.requote = id => {
  const c = getCase(id); const p = planOf(c);
  notify(c, `${c.pet.name}的報價有更新：${p?.name || ''}（${c.pet.weight} kg）方案金額 ${money(c.quote.planAmt)} → ${money(planPrice(c))}，目前合計 ${money(billTotal(c))}。請回覆確認，謝謝您。`);
  c.quoteResentAt = nowDT(); addLog(c, `傳送更新報價：方案金額 ${money(c.quote.planAmt)} → ${money(planPrice(c))}`); save(); render(); toast('已傳送新報價');
};
A.requoteOk = id => { const c = getCase(id); addLog(c, `飼主確認新報價，方案金額 ${money(planPrice(c))}，合計 ${money(billTotal(c))}`); c.quote = quoteOf(c); c.quoteResentAt = null; save(); render(); };
A.pay = id => {
  if (!guard('pay')) return;
  const c = getCase(id); if (quoteChanged(c)) return toast('飼主確認新報價後才能收款', 'alert');
  const inv = takePayment(c, { amount: due(c), method: $('#payMethod').value, carrier: $('#payCarrier').value.trim() });
  notify(c, LIVE ? `已收到款項 ${money(inv.total)}，謝謝您。` : `已收到款項 ${money(inv.total)}，電子發票 ${inv.no} 已開立${inv.carrier ? '並存入您的載具' : ''}。`);
  save(); render(); A.showInvoice(id, inv.no);
};
A.showInvoice = (id, no) => {
  const c = getCase(id); const inv = c.invoices.find(i => i.no === no); if (!inv) return;
  const st = inv.voidAt ? `<div class="errbox">已於 ${nice(inv.voidAt)} 作廢（${esc(inv.voidReason || '')}）${inv.replacedBy ? `・改開 <a href="javascript:A.showInvoice('${id}','${inv.replacedBy}')" class="mono">${inv.replacedBy}</a>` : ''}</div>`
    : (inv.allow || []).length ? `<div class="warnbox">已開折讓單：${inv.allow.map(a => `${a.no} ${money(a.amt)}（${nice(a.at).slice(5)}）`).join('、')}</div>` : '';
  openModal(`${st}<div class="invoice"><div class="ih">電子發票證明聯</div><div style="text-align:center" class="small">（${LIVE ? '系統內部紀錄，不是正式發票' : '原型模擬；正式版經加值中心上傳財政部'}）</div><hr>
    <div class="kv"><dt>發票號碼</dt><dd class="mono">${inv.no.slice(0, 2)}-${inv.no.slice(2)}</dd><dt>開立時間</dt><dd>${nice(inv.at)}</dd><dt>買受人</dt><dd>${esc(inv.buyer)}</dd><dt>載具</dt><dd>${esc(inv.carrier || '—（紙本／會員載具）')}</dd><dt>案件</dt><dd class="mono">${c.no}</dd></div><hr>
    <table>${inv.items.map(i => `<tr><td>${esc(i.name)}</td><td class="num">${money(i.amt)}</td></tr>`).join('')}
    <tr><td>銷售額</td><td class="num">${money(inv.sales)}</td></tr><tr><td>營業稅 5%</td><td class="num">${money(inv.tax)}</td></tr><tr><th>總計</th><th class="num">${money(inv.total)}</th></tr></table></div>
    <div class="row end noprint" style="margin-top:10px">${canVoidInv(inv) && c.status !== 'cancelled' ? `<input id="reCarrier" placeholder="新的載具（選填）" value="${esc(inv.carrier)}" style="width:150px"><button class="btn ghost" ${lockAttr('refund')} onclick="A.reissue('${id}','${no}')">作廢並重開</button><span class="sp"></span>` : ''}<button class="btn sec" onclick="window.print()">列印</button></div>
    ${!inv.voidAt && !canVoidInv(inv) ? '<p class="small muted noprint">已跨期（電子發票兩個月一期），不能作廢；要退款請用「退款」開折讓單。</p>' : ''}`);
};
A.reissue = (id, no) => {
  if (!guard('refund') || !confirm(`作廢發票 ${no} 並重開一張同金額的發票？`)) return;
  const inv = reissueInvoice(getCase(id), no, $('#reCarrier').value.trim()); if (!inv) return toast('這張發票不能作廢', 'alert');
  save(); render(); A.showInvoice(id, inv.no); toast(`已作廢 ${no}，改開 ${inv.no}`, 'check');
};
const CANCEL_REASONS = ['飼主改選其他業者', '家人意見不同', '寵物狀況好轉', '重複建檔', '費用考量'];
A.cancelCase = id => {
  if (!guard('refund')) return;
  const c = getCase(id), im = cancelImpact(c), pd = paid(c);
  openModal(`<h2>${ico('x')} 取消案件</h2><p class="muted small">${esc(c.pet.name)}・${c.no}・目前在「${esc(stage(c.status).name)}」</p>
    ${c.aqua?.startedAt ? '<div class="warnbox">水化已經開始，取消前請先和飼主確認後續（骨灰是否仍要返家）。</div>' : ''}
    <div class="sub"><h4>取消後會自動處理</h4>${im.items.length ? `<ul class="small" style="margin:0;padding-left:18px">${im.items.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<div class="small muted">沒有排程或資源需要釋放</div>'}
      ${im.staffIds.length ? `<div class="small" style="margin-top:6px">會通知：${im.staffIds.map(staffName).join('、')}</div>` : ''}</div>
    ${pd > 0 ? `<div class="sub"><h4>退款（已收 ${money(pd)}）</h4><div class="row"><input type="number" id="cxRefund" min="0" max="${pd}" value="${pd}" style="width:110px"><select id="cxMethod">${PAY_METHODS.map(m => opt(m, m, c.payments.find(p => p.amount > 0)?.method)).join('')}</select></div>
      <div class="small muted" style="margin-top:4px">已發生的費用（例如已完成接體）可以扣下不退。同期發票整張作廢，跨期或部分退款開折讓單。</div></div>` : ''}
    <label class="fld" style="margin-top:10px">取消原因（必填，會留在操作紀錄）<input id="cxReason" placeholder="例如：飼主決定改到家附近的業者"></label>
    <div class="row reasons">${CANCEL_REASONS.map(r => `<button class="todochip" onclick="$('#cxReason').value='${r}'">${r}</button>`).join('')}</div>
    <label class="small row" style="margin-top:8px"><input type="checkbox" id="cxTell" ${hasLine(c.customer) ? 'checked' : ''}> 用 LINE 通知飼主${hasLine(c.customer) ? '' : '（這位飼主沒有 LINE，請改用電話）'}</label>
    <div class="row end" style="margin-top:10px"><button class="btn ghost" onclick="closeModal()">返回</button><button class="btn danger" onclick="A.cancelSave('${id}')">確定取消案件</button></div>`);
};
A.cancelSave = id => {
  if (!guard('refund')) return;
  const c = getCase(id), reason = $('#cxReason').value.trim(), pd = paid(c), refund = Math.round(+($('#cxRefund')?.value || 0));
  if (!reason) return toast('請填寫取消原因', 'alert');
  if (refund < 0 || refund > pd) return toast(`退款金額要在 0 到 ${money(pd)} 之間`, 'alert');
  cancelCase(c, { reason, refund, method: $('#cxMethod')?.value, tellOwner: $('#cxTell').checked });
  closeModal(); save(); render(); toast(`已取消${refund ? `，退款 ${money(refund)}` : ''}`, 'check');
};
A.refund = (id, amt) => {
  if (!guard('refund')) return;
  const c = getCase(id), pd = paid(c), v = Math.min(pd, amt || pd);
  openModal(`<h2>${ico('coins')} 退款</h2><p class="muted small">${esc(c.pet.name)}・${c.no}・已收 ${money(pd)}</p>
    <div class="row"><input type="number" id="rfAmt" min="1" max="${pd}" value="${v}" style="width:110px"><select id="rfMethod">${PAY_METHODS.map(m => opt(m, m, c.payments.find(p => p.amount > 0)?.method)).join('')}</select></div>
    <label class="fld" style="margin-top:10px">退款原因（必填）<input id="rfReason" placeholder="例如：移除已收款的紀念相框"></label>
    <p class="small muted">同期發票整張退款會作廢，其餘開立折讓單。</p>
    <div class="row end"><button class="btn ghost" onclick="closeModal()">返回</button><button class="btn" onclick="A.refundSave('${id}')">確定退款</button></div>`);
};
A.refundSave = id => {
  if (!guard('refund')) return;
  const c = getCase(id), amt = Math.round(+$('#rfAmt').value), reason = $('#rfReason').value.trim();
  if (!reason) return toast('請填寫退款原因', 'alert');
  if (!(amt > 0) || amt > paid(c)) return toast(`退款金額要在 1 到 ${money(paid(c))} 之間`, 'alert');
  const done = refundCase(c, amt, $('#rfMethod').value, reason);
  if (c.status !== 'cancelled') notify(c, `已退還 ${money(amt)}（${$('#rfMethod').value}）${LIVE ? '' : done.some(d => d.startsWith('作廢')) ? '，原發票已作廢' : done.length ? '，已開立發票折讓單' : ''}。`);
  closeModal(); save(); render(); toast(`已退款 ${money(amt)}`, 'check');
};
A.showQuote = id => {
  const c = getCase(id); const p = planOf(c);
  openModal(`<h2>報價單</h2><div class="muted small">${c.no || '（潛客）'}・${today()}</div>
    <div class="kv" style="margin:10px 0"><dt>飼主</dt><dd>${esc(c.customer.name)}　${esc(c.customer.phone)}</dd><dt>寵物</dt><dd>${esc(c.pet.name)}（${esc(c.pet.species)}／${esc(c.pet.breed)}／${c.pet.weight} kg）</dd><dt>方案</dt><dd>${p ? esc(p.name) + '：' + esc(p.desc) : '—'}</dd></div>
    <table>${billItems(c).map(i => `<tr><td>${esc(i.name)}</td><td class="num">${money(i.amt)}</td></tr>`).join('')}<tr><th>合計（含稅）</th><th class="num">${money(billTotal(c))}</th></tr></table>
    <p class="small muted">冰存 ${FREE_FREEZER_DAYS} 日內免費，之後每日 ${money(FREEZER_FEE)}。紙紮為外購代燒，費用一併開立發票。</p>
    <div class="row end noprint"><button class="btn sec" onclick="window.print()">列印</button>${c.status === 's1' ? `<button class="btn" onclick="A.sendQuote('${c.id}')">傳送報價給飼主（LINE）</button>` : ''}</div>`);
};
A.sendQuote = id => { const c = getCase(id); notify(c, `${c.pet.name}的服務報價：${planOf(c)?.name || ''}，合計 ${money(billTotal(c))}。確認後請回覆，我們即安排接體。`); c.quoteSentAt = nowDT(); save(); closeModal(); render(); toast('已傳送報價'); };

function photoCard(c) {
  return `<div class="card"><h3>${ico('camera')} 照片影片（自動歸檔）<span class="sp"></span>
      <label class="btn sec sm">上傳照片<input type="file" accept="image/*" multiple hidden onchange="A.upload('${c.id}',this.files)"></label>
      ${LIVE ? '' : `<button class="btn sec sm" onclick="A.fakePhoto('${c.id}')">產生示範照片</button>`}</h3>
    <div class="row small" style="margin-bottom:8px"><label><input type="checkbox" id="notifyPhoto" checked> 上傳後自動回傳飼主</label></div>
    ${c.photos.length ? `<div class="photos">${c.photos.map(p => `<figure onclick="A.viewPhoto('${c.id}','${p.id}')"><img src="${p.src}" alt=""><figcaption>${esc(p.caption)}・${nice(p.at).slice(5)}</figcaption></figure>`).join('')}</div>` : '<div class="empty small">尚無照片</div>'}
  </div>`;
}
const PHOTO_CAPTION = { lead: '諮詢', s1: '建檔', s2: '安置照', s3: '美容／儀式', s4: '骨骼排列', s5: '成品', closed: '紀念' };
function afterPhoto(c, n) {
  addLog(c, `上傳 ${n} 張照片（${PHOTO_CAPTION[c.status]}）`);
  if ($('#notifyPhoto')?.checked) notify(c, `${c.pet.name}的${PHOTO_CAPTION[c.status]}照片${LIVE ? '，請您看看。' : '已上傳，可在進度頁查看。'}`, { photos: c.photos.slice(-Math.min(n, 4)).map(p => p.id) });
  save(); render();
}
A.upload = async (id, files) => {
  const c = getCase(id); let n = 0;
  for (const f of files) { try { c.photos.push({ id: uid(), src: await readPhoto(f), caption: PHOTO_CAPTION[c.status], at: nowDT() }); n++; } catch (e) { toast('無法讀取 ' + f.name); } }
  if (n) afterPhoto(c, n);
};
A.fakePhoto = id => { const c = getCase(id); c.photos.push({ id: uid(), src: placeholderPhoto(c.pet.name + '・' + PHOTO_CAPTION[c.status], Math.random() * 360 | 0), caption: PHOTO_CAPTION[c.status], at: nowDT() }); afterPhoto(c, 1); };
A.viewPhoto = (id, pid) => { const c = getCase(id); const p = c.photos.find(x => x.id === pid); openModal(`<img src="${p.src}" style="width:100%;border-radius:10px"><div class="row" style="margin-top:8px"><span>${esc(p.caption)}・${nice(p.at)}</span><span class="sp"></span><button class="btn danger sm" onclick="A.delPhoto('${id}','${pid}')">刪除</button></div>`); };
A.delPhoto = (id, pid) => { const c = getCase(id); c.photos = c.photos.filter(p => p.id !== pid); addLog(c, '刪除一張照片'); save(); closeModal(); render(); };

function noticeCard(c) {
  const k = Math.max(0, c.notices.length - 3), miss = unsent(c).length;
  return `<div class="card"><h3>${ico('chat')} 通知飼主 <span class="small muted">（飼主 LINE 帳號）</span></h3>
    ${!hasLine(c.customer) ? `<div class="warnbox">${LIVE ? '這位飼主還沒連結 LINE' : '這位飼主沒有 LINE ID'}，系統訊息送不到。請改用電話或簡訊告知，告知後按「已電話告知」${miss ? `（還有 ${miss} 則）` : ''}；${LIVE ? '連結之後' : '補上 LINE ID 後'}，之後的通知就會自動送出。${LIVE ? `<div style="margin-top:6px"><button class="btn sec sm" onclick="A.liveCode('owner','${c.id}')">產生 LINE 連結碼</button></div>` : ''}</div>` : ''}
    ${c.notices.length > 3 ? `<div class="small muted" style="margin-bottom:4px">最近 3 則，共 ${c.notices.length} 則（完整內容見操作紀錄）</div>` : ''}<div class="chat" style="max-height:220px">${c.notices.slice(-3).map((n, i) => `<div class="msg ${n.noLine ? 'unsent' : ''}">${esc(n.msg)}<div class="w">${nice(n.at)}${n.noLine ? (n.calledAt ? `・已電話告知 ${nice(n.calledAt).slice(5)}（${esc(n.calledBy || '')}）` : ` ・<b>沒送出</b>${n.err ? `（${esc(n.err)}）` : ''} <button class="btn ghost sm" onclick="A.called('${c.id}',${k + i})">已電話告知</button>`) : ''}</div></div>`).join('') || '<div class="muted small">尚無通知</div>'}</div>
    <div class="row" style="margin-top:8px"><input id="noticeTxt" placeholder="${hasLine(c.customer) ? '輸入訊息傳給飼主…' : '飼主沒有 LINE，記下要電話告知的內容…'}" style="flex:1"><button class="btn sec" onclick="A.sendNotice('${c.id}')">${hasLine(c.customer) ? '傳送' : '記錄'}</button></div></div>`;
}
A.called = (id, i) => { const c = getCase(id), n = c.notices[i]; n.calledAt = nowDT(); n.calledBy = actor().name; addLog(c, `已電話告知飼主：「${n.msg.length > 30 ? n.msg.slice(0, 30) + '…' : n.msg}」`); save(); render(); };
A.sendNotice = id => { const v = $('#noticeTxt').value.trim(); if (!v) return; notify(getCase(id), v); save(); render(); };

/* ---------- 各階段操作面板 ----------
   步驟框：現在要做的展開並框起來；做完的收成一行摘要；還不能做的淡化。點標題可以展開來修改。 */
UI.open = {};
function stH(c, k, n, state, title, sum = '') {
  const key = c.id + ':' + k, open = state !== 'now' && UI.open[key];
  return `<div class="sub stp ${state}${open ? ' open' : ''}"><h4 ${state === 'now' ? '' : `onclick="A.stp('${key}')" title="${open ? '收起' : '展開'}"`}><span class="stp-n">${state === 'done' ? ico('check') : n}</span><span class="stp-t">${title}</span>${sum && state !== 'now' ? `<span class="stp-s">${sum}</span>` : ''}</h4>`;
}
A.stp = key => { UI.open[key] = !UI.open[key]; render(); };
function stagePanel(c) {
  switch (c.status) {
    case 'lead': return `<div class="infobox">潛客：尚未確定服務。可在右側補齊資料，確定後轉為正式建檔，系統會產生案件編號與防錯條碼。</div>${c.note ? `<div class="sub"><h4>諮詢內容</h4>${esc(c.note)}</div>` : ''}`;
    case 's1': return panelS1(c);
    case 's2': return panelS2(c);
    case 's3': return panelS3(c);
    case 's4': return panelS4(c);
    case 's5': return panelS5(c);
    case 'closed': return panelClosed(c);
    case 'cancelled': return panelCancelled(c);
  }
  return '';
}

function panelS1(c) {
  return `<div class="sub"><h4>選擇方案（依體重計價）</h4>
    ${S.plans.filter(p => !p.off || p.id === c.planId).map(p => { const sel = c.planId === p.id, price = priceFor(sel ? planOf(c) : p, c.pet.weight), now = priceFor(p, c.pet.weight); return `<label class="row" style="padding:6px 0;border-bottom:1px dashed var(--line)"><input type="radio" name="plan" ${sel ? 'checked' : ''} onchange="A.setF('${c.id}','planId','${p.id}')"><b>${esc(p.name)}</b><span class="muted small">${esc(p.desc)}</span><span class="sp"></span><b>${money(price)}</b>${sel && now !== price ? `<span class="small muted">（價目表已改為 ${money(now)}，本案維持原價）</span>` : ''}</label>`; }).join('')}
    <div class="small muted" style="margin-top:4px">計價：基本價含 ${activePlans().map(p => `${p.name} ${p.baseKg}kg`).join('／')}，超過每公斤加價</div></div>
    ${addonEditor(c)}
    <div class="row">${c.quoteSentAt ? `<span class="badge green">報價已傳送 ${nice(c.quoteSentAt).slice(5)}</span>` : ''}<span class="sp"></span>
      ${c.planId ? '' : whyNot(['選擇方案'])}<button class="btn sec" ${c.planId ? '' : 'disabled'} onclick="A.showQuote('${c.id}')">產生報價單</button>
      <button class="btn ${c.quoteConfirmed ? 'sec' : ''}" ${c.planId ? '' : 'disabled'} onclick="A.toggleQuote('${c.id}')">${c.quoteConfirmed ? '取消確認' : ico('check') + ' 飼主已確認報價'}</button></div>`;
}
A.toggleQuote = id => { const c = getCase(id); c.quoteConfirmed = !c.quoteConfirmed; c.quote = c.quoteConfirmed ? quoteOf(c) : null; addLog(c, c.quoteConfirmed ? `飼主確認報價 ${money(billTotal(c))}` : '取消報價確認'); save(); render(); };
function addonEditor(c, asStep) {
  return `${asStep ? stH(c, 'ad', '+', 'opt', '加購品（選填）', c.addons.length ? `${c.addons.length} 項` : '') : '<div class="sub"><h4>加購品</h4>'}
    ${c.addons.length ? `<table>${c.addons.map(a => { const ad = addon(a.addonId) || {}; return `<tr><td>${ico(ad.icon || 'gift')} ${esc(lineName(a))} <span class="badge">${a.cat || ad.cat}</span>${ad.outsourced ? '<span class="badge amber">委外</span>' : ''}${a.online ? '<span class="badge blue">線上商城</span>' : ''}</td><td style="width:70px"><input type="number" min="1" value="${a.qty}" style="width:56px" ${a.online ? 'disabled' : ''} onchange="A.addonQty('${c.id}','${a.lineId}',this.value)"></td><td class="num">${money(linePrice(a) * a.qty)}</td><td>${a.online ? '' : `<button class="btn ghost sm" onclick="A.addonDel('${c.id}','${a.lineId}')">移除</button>`}</td></tr>`; }).join('')}</table>` : '<div class="muted small">尚無</div>'}
    <div class="row" style="margin-top:8px"><select id="addonPick">${ADDON_CATS.map(cat => `<optgroup label="${cat}">${S.addons.filter(a => a.cat === cat).map(a => opt(a.id, `${a.name}（${money(a.price)}）`)).join('')}</optgroup>`).join('')}</select><button class="btn sec sm" onclick="A.addonAdd('${c.id}')">＋ 加入</button></div></div>`;
}
A.addonAdd = id => { const c = getCase(id); const ad = addon($('#addonPick').value); addAddon(c, ad.id); addLog(c, `加購 ${ad.name}`); if (stageIdx(c.status) >= stageIdx('s5')) syncSubOrders(c); save(); render(); };
A.addonQty = (id, lid, v) => { const c = getCase(id); const a = c.addons.find(x => x.lineId === lid); a.qty = Math.max(1, +v || 1); save(); render(); };
A.addonDel = (id, lid) => { const c = getCase(id); const a = c.addons.find(x => x.lineId === lid); addLog(c, `移除加購 ${lineName(a)}`); c.addons = c.addons.filter(x => x.lineId !== lid); c.subOrders = c.subOrders.filter(o => o.lineId !== lid); save(); render(); };

function panelS2(c) {
  const p = c.pickup || {}; const mates = routeMates(c);
  const free = freeFreezerSlots(c.id);
  const fd = freezerDays(c);
  const st1 = p.doneAt ? 'done' : 'now', st2 = c.freezer?.inAt ? 'done' : p.doneAt ? 'now' : 'later', st3 = c.photos.length ? 'done' : p.doneAt ? 'now' : 'later';
  return `${stH(c, 'pu', 1, st1, '預約接體 → 依班表自動派單', p.doneAt ? `${p.date.slice(5)} ${PICKUP_SLOTS[p.slot].name}・${staffName(p.driverId)}・已接回` : '')}
      <div class="form-grid">
        <label class="fld"><span>日期</span><input type="date" id="puDate" value="${p.date || today()}" ${p.doneAt ? 'disabled' : ''}></label>
        <label class="fld"><span>時段</span><select id="puSlot" ${p.doneAt ? 'disabled' : ''}>${Object.entries(PICKUP_SLOTS).map(([k, v]) => opt(k, v.name, p.slot)).join('')}</select></label>
        <label class="fld" style="grid-column:span 2"><span>接體地點</span><input id="puAddr" value="${esc(p.address || c.customer.address)}" ${p.doneAt ? 'disabled' : ''}></label>
      </div>
      ${p.doneAt ? '' : `<div class="row" style="margin-top:8px"><button class="btn" onclick="A.dispatch('${c.id}')">依班表自動派單</button><span class="muted small">或指定司機</span><select onchange="A.setDriver('${c.id}',this.value)">${staffOpts('司機', p.driverId, p.date)}</select></div><div id="puWhy"></div>`}
      ${p.driverId ? `<div class="okbox" style="margin-top:8px">${ico('truck')} ${p.date} ${PICKUP_SLOTS[p.slot].name}・司機 <b>${staffName(p.driverId)}</b>${mates.length ? `<br>併車路線（${mates.length + 1}/${ROUTE_CAP} 點）：${[c, ...mates].map(x => `${esc(x.pet.name)}（${esc(x.pickup.address)}）`).join(' → ')}` : '・單點接體'}</div>` : ''}
      ${p.driverId && !p.doneAt ? `<div class="row end"><button class="btn" onclick="A.pickupDone('${c.id}')">${ico('check')} 完成接體</button></div>` : ''}
      ${p.doneAt ? `<div class="small muted">已於 ${nice(p.doneAt)} 完成接體</div>` : ''}
    </div>
    ${stH(c, 'fz', 2, st2, `掃碼入冰櫃（${FREE_FREEZER_DAYS} 日免費計時）`, c.freezer?.inAt ? `冰櫃 ${pad(c.freezer.slot)} 號・第 ${fd} 天` : '')}
      ${c.freezer?.inAt ? `<div class="okbox">${ico('snow')} 冰櫃 ${pad(c.freezer.slot)} 號・入櫃 ${nice(c.freezer.inAt)}・第 ${fd} 天${freezerFee(c) ? `（冰存費 ${money(freezerFee(c))}）` : fzAccruing(c) ? `（免費期剩 ${FREE_FREEZER_DAYS - freezerBillDays(c)} 天）` : ''}</div>`
      : !free.length ? `<div class="errbox">${ico('snow')} 冰櫃已滿（${S.freezerSlots} 格都在使用），不能入櫃。請先安排其他案件水化出櫃，或到「員工與設定」增加冰櫃格數。</div>`
      : `<div class="row"><select id="fzSlot">${free.map(n => opt(n, `冰櫃 ${pad(n)} 號`)).join('')}</select><input id="fzScan" placeholder="掃描或輸入條碼" class="mono" style="width:190px" onkeydown="if(event.key==='Enter')A.freezerIn('${c.id}')"><button class="btn" ${p.doneAt ? '' : 'disabled'} onclick="A.freezerIn('${c.id}')">核對並入櫃</button>${p.doneAt ? '' : whyNot(['完成接體'])}</div>
        ${free.length <= 2 ? `<div class="warnbox small">冰櫃只剩 ${free.length} 格</div>` : ''}
        <div class="small muted" style="margin-top:4px">${p.doneAt ? `示範用：本案條碼 <a href="javascript:void(0)" class="mono" onclick="document.getElementById('fzScan').value='${c.code}'">${c.code}</a>（點一下填入）` : '完成接體後才能入櫃'}</div>`}
    </div>
    ${stH(c, 'ph', 3, st3, '拍照上傳回傳飼主', c.photos.length ? `${c.photos.length} 張` : '')}<div class="small muted">在下方「照片影片」上傳安置照，勾選自動回傳即會以 LINE 通知飼主。</div></div>`;
}
/** 派不到人：在按鈕下面列出每個人的原因，不會一閃就消失 */
function showWhy(sel, role, why, tip) {
  const el = $(sel); if (!el) return toast(`這個時段沒有可派的${role}`, 'alert');
  el.innerHTML = `<div class="warnbox small" role="alert" style="margin-top:8px"><b>這個時段沒有可派的${role}</b><ul style="margin:4px 0;padding-left:18px">${why.map(w => `<li>${esc(w)}</li>`).join('')}</ul>${tip}</div>`;
}
A.dispatch = id => {
  const c = getCase(id); const date = $('#puDate').value, slot = $('#puSlot').value, address = $('#puAddr').value.trim();
  const d = dispatchPickup(c, date, slot);
  if (!d) { const sl = PICKUP_SLOTS[slot]; return showWhy('#puWhy', '司機', noStaffWhy('司機', `${date}T${sl.start}`, `${date}T${sl.end}`, c.id, 'pickup'), sl.night ? '可以到班表安排夜間待命，或自己指定司機。' : '可以換時段，或自己指定司機。'); }
  const old = c.pickup?.driverId, oldOwner = c.owners.s2;
  c.pickup = { date, slot, address, driverId: d.id }; c.owners.s2 = d.id;
  if (old && old !== d.id) onUnassigned(c, old, ['pickup', 'owner:s2'], '接體', `${date} ${PICKUP_SLOTS[slot].name}`);
  else if (oldOwner && oldOwner !== d.id) onUnassigned(c, oldOwner, ['owner:s2'], `${stage('s2').name}負責人`);
  const mates = routeMates(c);
  addLog(c, `自動派單：${date} ${PICKUP_SLOTS[slot].name} → ${d.name}${mates.length ? `（與 ${mates.map(m => m.pet.name).join('、')} 併車）` : ''}`);
  notify(c, `已安排 ${date} ${slotForOwner(slot)}前往接${c.pet.name}，司機 ${d.name} 出發前會先來電。`);
  onPickupDispatched(c);
  save(); render();
};
A.setDriver = (id, v) => {
  const c = getCase(id); if (!v) return;
  const date = $('#puDate').value, slot = $('#puSlot').value, sl = PICKUP_SLOTS[slot], st = staff(v), s = `${date}T${sl.start}`, e = `${date}T${sl.end}`;
  // 手動指派也要檢查班表、撞期與併車上限；有問題要店長確認才派
  const warn = [];
  if (!worksAt(st, s, e)) warn.push(sl.night ? `${st.name} ${date} 晚上沒有排夜間待命` : `${st.name} ${date} 排「${shiftOf(st, date).name}」，${sl.name}不在班`);
  staffConflicts(v, s, e, c.id, 'pickup', true).forEach(x => warn.push(`${st.name} 同時段已有「${x.c.pet.name}」${EV_LABEL[x.kind]}`));
  const route = S.cases.filter(x => x.id !== c.id && x.pickup?.date === date && x.pickup.slot === slot && x.pickup.driverId === v && !x.pickup.doneAt).length;
  if (route >= ROUTE_CAP) warn.push(`${st.name} 這趟已經 ${route} 點，達到併車上限 ${ROUTE_CAP}`);
  if (warn.length && !confirm(warn.join('\n') + '\n\n仍要指派嗎？')) return render();
  const old = c.pickup?.driverId, oldOwner = c.owners.s2;
  c.pickup = { date, slot, address: $('#puAddr').value.trim(), driverId: v }; c.owners.s2 = v;
  addLog(c, `手動指派司機 ${st.name}${warn.length ? `（已確認：${warn.join('；')}）` : ''}`);
  if (old && old !== v) onUnassigned(c, old, ['pickup', 'owner:s2'], '接體', `${date} ${sl.name}`);
  else if (oldOwner && oldOwner !== v) onUnassigned(c, oldOwner, ['owner:s2'], `${stage('s2').name}負責人`);
  notify(c, `已安排 ${date} ${slotForOwner(slot)}前往接${c.pet.name}，司機 ${st.name} 出發前會先來電。`);
  onPickupDispatched(c); save(); render();
};
A.pickupDone = id => { const c = getCase(id); c.pickup.doneAt = nowDT(); doLog(c, 'pickup', '完成接體'); save(); render(); };
A.freezerIn = id => {
  const c = getCase(id); const scan = $('#fzScan').value;
  if (!verifyScan(c, scan)) { toast('條碼不符！請確認是否為本案件的遺體袋', 'x'); addLog(c, `入櫃掃碼失敗（輸入：${scan || '空白'}）`); onScanMismatch(c, '入冰櫃', scan); save(); return; }
  const slot = +$('#fzSlot')?.value;
  if (!slot || !freeFreezerSlots(c.id).includes(slot)) { toast('冰櫃已滿或這一格已經有人使用，請重新整理後再選', 'alert'); return render(); }
  c.freezer = { slot, inAt: nowDT() }; doLog(c, 'pickup', `掃碼核對成功，入冰櫃 ${pad(c.freezer.slot)} 號`); save(); render();
};

function panelS3(c) {
  const cer = c.ceremony || {}; const g = c.groom;
  const pn = planOf(c)?.name || '未選方案', pc = planCer(c);
  const typeSel = `<div class="small muted" style="margin-bottom:4px">方案：${esc(pn)}${pc ? `（含 ${pc} 分鐘告別式）` : '（不含告別式）'}${cer.keepPlan ? '・不舉行儀式，飼主同意維持原方案' : ''}</div><div class="row"><b>儀式安排：</b>${['告別式', '不儀式'].map(t => `<label><input type="radio" name="cerType" ${cer.type === t ? 'checked' : ''} onchange="A.cerType('${c.id}','${t}')"> ${t === '告別式' ? '舉行告別式（當天收費）' : '不舉行儀式（先收費）'}</label>`).join('')}</div>`;
  const typeStep = st => `${stH(c, 'ct', 1, st, '儀式安排', cer.type === '告別式' ? '舉行告別式' : cer.type ? '不舉行儀式' : '')}${typeSel}</div>`;
  if (!cer.type) return typeStep('now');
  const paidUp = paid(c) > 0 && due(c) <= 0;
  if (cer.type === '不儀式') return `${typeStep('done')}${stH(c, 'pay', 2, paidUp ? 'done' : 'now', '水化前先收費', paidUp ? '已收清' : '')}<div class="small">請在右側「報價與帳務」收費並開立電子發票，收清後才能進入水化排程。</div></div>`;
  const start = cer.start || ''; const locked = !!cer.start;
  const cerMiss = [!locked && '鎖定告別式時間', locked && !g?.doneAt && '美容完成', ...cerItems(c).filter(([k]) => !cer.checklist?.[k]).map(([, l]) => l)].filter(Boolean);
  return `${typeStep('done')}
    ${stH(c, 'lk', 2, locked ? 'done' : 'now', '鎖定儀式時間＋場地＋人員（防撞期）', locked ? `${nice(cer.start).slice(5)}・${esc(resource(cer.hallId)?.name || '')}・${cer.staffIds.map(staffName).join('、')}` : '')}
      <div class="form-grid">
        <label class="fld"><span>開始時間（${cerDur(c)} 分鐘）</span><input type="datetime-local" id="cerStart" value="${start}" ${cer.doneAt ? 'disabled' : ''}></label>
        <label class="fld"><span>場地</span><select id="cerHall" ${cer.doneAt ? 'disabled' : ''}>${S.resources.filter(r => r.type === 'hall').map(r => opt(r.id, r.name, cer.hallId)).join('')}</select></label>
        <label class="fld"><span>禮儀師（留空＝自動派）</span><select id="cerStaff" ${cer.doneAt ? 'disabled' : ''}>${staffOpts('禮儀師', cer.staffIds?.[0], start.slice(0, 10) || today())}</select></label>
      </div>
      ${cer.doneAt ? '' : `<div class="row" style="margin-top:8px"><button class="btn sec" onclick="A.suggestCer('${c.id}')">建議最近可用時段</button><span class="sp"></span><button class="btn" onclick="A.lockCer('${c.id}')">${locked ? '更新鎖定' : ico('lock') + ' 鎖定'}</button></div>`}
      <div id="cerMsg"></div>
      ${locked ? `<div class="okbox">${ico('candle')} ${nice(cer.start)}・${resource(cer.hallId)?.name}・${cer.staffIds.map(staffName).join('、')}</div>` : ''}
    </div>
    ${stH(c, 'gr', 3, g?.doneAt ? 'done' : g ? 'now' : 'later', '儀式前 1–3 天自動派工美容', g?.doneAt ? `${staffName(g.groomerId)}・${nice(g.doneAt).slice(5)} 完成` : '')}
      ${g ? `<div class="${g.doneAt ? 'okbox' : 'infobox'}">${ico('scissors')} ${nice(g.start)}・美容師 <b>${staffName(g.groomerId)}</b>${g.doneAt ? `・已完成 ${nice(g.doneAt).slice(5)}` : ''}</div>${g.doneAt ? '' : `<div class="row end"><button class="btn" onclick="A.groomDone('${c.id}')">${ico('check')} 美容完成</button></div>`}` : `<div class="muted small">${locked ? '這幾天沒有可派的美容師，請直接指定' : '鎖定儀式後自動派工'}</div>`}
      ${locked && !g?.doneAt ? `<div class="row" style="margin-top:8px"><span class="muted small">${g ? '改派' : '指定'}</span><input type="datetime-local" id="grStart" aria-label="美容時間" value="${g?.start || ''}"><select id="grStaff" aria-label="美容師">${staffOpts('美容師', g?.groomerId, g?.start?.slice(0, 10))}</select><button class="btn sec sm" onclick="A.groomAssign('${c.id}')">指派</button></div>` : ''}
    </div>
    ${stH(c, 'ck', 4, cerChecked(c) ? 'done' : locked ? 'now' : 'later', '儀式備品檢核', cerChecked(c) ? '都準備好了' : '')}
      <div class="row">${cerItems(c).map(([k, l]) => `<label><input type="checkbox" ${cer.checklist?.[k] ? 'checked' : ''} ${locked ? '' : 'disabled'} onchange="A.cerCheck('${c.id}','${k}',this.checked)"> ${l}</label>`).join('')}</div>
      ${needSlides(c) ? '' : '<div class="small muted" style="margin-top:4px">本案沒有追思投影片（方案不含，也沒有加購），不用準備</div>'}
    </div>
    ${stH(c, 'cd', 5, cer.doneAt ? 'done' : cerMiss.length ? 'later' : 'now', '告別式', cer.doneAt ? `${nice(cer.doneAt).slice(5)} 完成` : '')}
      ${cer.doneAt ? `<div class="okbox">已於 ${nice(cer.doneAt)} 完成</div>` : (() => {
        const miss = cerMiss;
        return `<div class="row"><span class="muted small">當天請於右側收費（含外購紙紮代燒費）並開立電子發票</span><span class="sp"></span>${whyNot(miss)}<button class="btn" ${miss.length ? 'disabled' : ''} onclick="A.cerDone('${c.id}')">${ico('check')} 告別式完成</button></div>`; })()}
    </div>
    ${addonEditor(c, true)}`;
}
A.cerType = (id, t) => {
  const c = getCase(id), pc = planCer(c);
  // 經典水化不含告別式；含告別式的方案改成不舉行儀式，價格也該跟著調
  if (t === '告別式' ? pc > 0 : !pc || c.ceremony?.type === '不儀式') return A.cerTypeGo(id, t, '');
  const now = planPrice(c), alts = activePlans().filter(p => t === '告別式' ? (p.cer || 0) > 0 : !p.cer);
  const btns = alts.map(p => { const d = priceFor(p, c.pet.weight) - now; return `<button class="btn" onclick="A.cerTypeGo('${id}','${t}','${p.id}')">改成「${esc(p.name)}」${d ? `（${d > 0 ? '+' : '−'}${money(Math.abs(d))}）` : ''}</button>`; });
  openModal(`<h2>${t === '告別式' ? '目前方案不含告別式' : '目前方案含告別式'}</h2>
    <p>${esc(c.pet.name)}選的是「${esc(planOf(c)?.name || '—')}」（${money(now)}），${t === '告別式' ? '不含告別式。要舉行告別式，請改成含告別式的方案：' : `含 ${pc} 分鐘告別式。不舉行儀式的話，可以改成不含告別式的方案：`}</p>
    <div class="row" style="flex-wrap:wrap;gap:8px">${btns.join('') || '<span class="muted small">價目表沒有適合的方案，請店長到「方案與加購品」設定</span>'}</div>
    ${t === '不儀式' ? `<div class="row" style="margin-top:8px"><button class="btn sec" onclick="A.cerTypeGo('${id}','不儀式','keep')">維持原方案（飼主同意）</button></div>` : ''}
    <p class="small muted" style="margin-top:10px">改方案後會自動傳新報價給飼主確認，確認前不能收款。</p>
    <div class="row end"><button class="btn ghost" onclick="closeModal();render()">取消</button></div>`);
};
A.cerTypeGo = (id, t, pid) => {
  const c = getCase(id), cer = c.ceremony, g = c.groom && !c.groom.doneAt ? c.groom : null;
  closeModal();
  if (t === '不儀式' && cer?.type === '告別式') {
    if (cer.doneAt) { toast('告別式已經完成，不能改成不舉行儀式', 'alert'); return render(); }
    const parts = [cer.start && `告別式 ${nice(cer.start)}・${resource(cer.hallId)?.name}・${(cer.staffIds || []).map(staffName).join('、')}`, g && `美容 ${nice(g.start)}・${staffName(g.groomerId)}`].filter(Boolean);
    if (parts.length && !confirm(`改成「不舉行儀式」會取消：\n${parts.join('\n')}\n\n並通知相關人員。確定嗎？`)) return render();
    if (cer.start) (cer.staffIds || []).forEach(sid => onUnassigned(c, sid, ['ceremony'], '告別式', cer.start));
    if (g) onUnassigned(c, g.groomerId, ['groom'], '美容', g.start);
    if (parts.length) addLog(c, `取消：${parts.join('；')}`);
  }
  c.ceremony = t === '不儀式' ? { type: t, at: nowDT() } : Object.assign({ checklist: {} }, cer?.type === '告別式' ? cer : {}, { type: t });
  if (t === '不儀式' && !c.groom?.doneAt) c.groom = null;
  addLog(c, `儀式安排：${t}`);
  if (pid === 'keep') { c.ceremony.keepPlan = true; addLog(c, `不舉行儀式，飼主同意維持「${planOf(c)?.name}」方案`); }
  else if (pid) { switchPlan(c, pid, t === '告別式' ? '要舉行告別式' : '不舉行儀式'); toast('已改方案並傳新報價給飼主'); }
  save(); render();
};
A.suggestCer = id => {
  const c = getCase(id); const s = suggestSlot('hall', '禮儀師', cerDur(c), 'ceremony', c, dayOffset(1));
  if (!s) { $('#cerMsg').innerHTML = '<div class="errbox">兩週內找不到可用時段</div>'; return; }
  $('#cerStart').value = s.start; $('#cerHall').value = s.resId; $('#cerStaff').value = s.staffId;
  $('#cerMsg').innerHTML = `<div class="infobox">建議：${nice(s.start)}・${resource(s.resId).name}・${staffName(s.staffId)}，確認後按「鎖定」</div>`;
};
A.lockCer = id => {
  const c = getCase(id); const start = $('#cerStart').value, hallId = $('#cerHall').value; let sid = $('#cerStaff').value;
  if (!start) { $('#cerMsg').innerHTML = '<div class="errbox">請選擇時間</div>'; return; }
  const end = fmtDT(addMin(parseDT(start), cerDur(c))); const errs = [], warn = [];
  resourceConflicts(hallId, start, end, c.id, 'ceremony').forEach(e => errs.push(`${resource(hallId).name} 已被「${e.c.pet.name}」${EV_LABEL[e.kind]}佔用（${hm(e.start)}–${hm(e.end)}）`));
  if (sid) {
    const st = staff(sid);
    if (!worksAt(st, start, end)) warn.push(`${st.name} 這個時段不在班（${dowLabel(start)} ${shiftText(rosterCode(st, start.slice(0, 10)), st.role, start.slice(0, 10))}）`);
    staffConflicts(sid, start, end, c.id, 'ceremony').forEach(e => errs.push(`${st.name} 同時段已有「${e.c.pet.name}」${EV_LABEL[e.kind]}`));
  } else { const st = autoStaff('禮儀師', start, end, c.id, 'ceremony'); if (st) sid = st.id; else errs.push('此時段沒有可派的禮儀師', ...noStaffWhy('禮儀師', start, end, c.id, 'ceremony')); }
  if (errs.length) { $('#cerMsg').innerHTML = `<div class="errbox">${ico('x')} 無法鎖定：<br>${errs.map(esc).join('<br>')}${sid ? '' : '<br>可以換時間，或在「禮儀師」直接指定人員（可選管理職代班）。'}</div>`; return; }
  if (warn.length && !confirm(warn.join('\n') + '\n\n仍要指派嗎？')) return;
  const prev = { start: c.ceremony.start, staffIds: c.ceremony.staffIds || [], groomer: !c.groom?.doneAt && c.groom?.groomerId, groomAt: c.groom?.start, owner: c.owners.s3 };
  c.ceremony = Object.assign(c.ceremony, { start, hallId, staffIds: [sid] }); c.owners.s3 = sid;
  prev.staffIds.filter(x => x !== sid).forEach(x => onUnassigned(c, x, ['ceremony', 'owner:s3'], '告別式', prev.start));
  if (prev.owner && prev.owner !== sid && !prev.staffIds.includes(prev.owner)) onUnassigned(c, prev.owner, ['owner:s3'], `${stage('s3').name}負責人`);
  addLog(c, `鎖定告別式 ${nice(start)}・${resource(hallId).name}・${staffName(sid)}${warn.length ? `（已確認：${warn.join('；')}）` : ''}`);
  if (!c.groom?.doneAt) {
    const g = autoGroom(c);
    if (g) { c.groom = g; addLog(c, `自動派工美容 ${nice(g.start)} → ${staffName(g.groomerId)}`, '系統'); }
    else { c.groom = null; toast('找不到可派的美容師，請在美容步驟直接指定人員', 'alert'); }
  }
  if (prev.groomer && prev.groomer !== c.groom?.groomerId) onUnassigned(c, prev.groomer, ['groom'], '美容', prev.groomAt);
  notify(c, `${c.pet.name}的告別式已安排在 ${nice(start)}，地點 ${resource(hallId).name}。`);
  onCeremonyLocked(c);
  save(); render();
};
A.cerCheck = (id, k, v) => { const c = getCase(id); c.ceremony.checklist ??= {}; c.ceremony.checklist[k] = v; doLog(c, 'ceremony', `${v ? '完成' : '取消'}檢核：${CHECK_ITEMS[k]}`); save(); render(); };
A.groomAssign = id => {
  const c = getCase(id), start = $('#grStart').value, sid = $('#grStaff').value; if (!start || !sid) return toast('請選擇美容時間和人員', 'alert');
  const st = staff(sid), end = fmtDT(addMin(parseDT(start), DUR.groom)), warn = [];
  if (end > c.ceremony.start) warn.push(`美容會做到 ${nice(end)}，晚於告別式開始時間`);
  if (!worksAt(st, start, end)) warn.push(`${st.name} ${nice(start)} 不在班（${shiftText(rosterCode(st, start.slice(0, 10)), st.role, start.slice(0, 10))}）`);
  staffConflicts(sid, start, end, c.id, 'groom').forEach(x => warn.push(`${st.name} 同時段已有「${x.c.pet.name}」${EV_LABEL[x.kind]}`));
  if (warn.length && !confirm(warn.join('\n') + '\n\n仍要指派嗎？')) return;
  const old = c.groom; c.groom = { start, groomerId: sid };
  if (old && old.groomerId !== sid) onUnassigned(c, old.groomerId, ['groom'], '美容', old.start);
  addLog(c, `手動派工美容 ${nice(start)} → ${st.name}${warn.length ? `（已確認：${warn.join('；')}）` : ''}`);
  staffNotify(sid, { urgent: isSoon(start), kind: 'task', title: `美容派工：${nice(start)}`, body: `${c.pet.name}（${c.pet.species} ${c.pet.weight}kg）\n告別式在 ${nice(c.ceremony.start)}`, caseId: c.id, actions: ['open', 'groomDone', 'ack'], job: 'groom' });
  save(); render();
};
A.groomDone = id => { const c = getCase(id); c.groom.doneAt = nowDT(); doLog(c, 'groom', '美容淨身完成'); save(); render(); };
A.cerDone = id => { const c = getCase(id); c.ceremony.doneAt = nowDT(); doLog(c, 'ceremony', '告別式完成'); save(); render(); };

function panelS4(c) {
  const a = c.aqua || {}, b = c.bone || {}, pr = c.processing, notes = techNotes(c), tech = a.techId ? staffName(a.techId) : '還沒指派';
  const urn = c.addons.map(x => addon(x.addonId)).find(x => x?.cat === '骨灰罐');
  return `${stH(c, 'am', 1, a.machineId ? 'done' : 'now', `鎖定水化機台（${DUR.aqua / 60} 小時，防撞期）`, a.machineId ? `${esc(resource(a.machineId)?.name || '')}・${nice(a.start).slice(5)}・${tech}` : '')}
      ${a.startedAt ? `<div class="okbox">${ico('drop')} ${resource(a.machineId)?.name}・${nice(a.start)}・技師 ${tech}</div>` : `
      <div class="form-grid">
        <label class="fld"><span>開始時間</span><input type="datetime-local" id="aqStart" value="${a.start || ''}"></label>
        <label class="fld"><span>機台</span><select id="aqMachine">${S.resources.filter(r => r.type === 'machine').map(r => opt(r.id, r.name, a.machineId)).join('')}</select></label>
        <label class="fld"><span>技師（可以之後再指派）</span><select id="aqTech">${staffOpts('水化技師', a.techId, (a.start || today()).slice(0, 10))}</select></label>
      </div>
      <div class="row" style="margin-top:8px"><button class="btn sec" onclick="A.suggestAqua('${c.id}')">建議最近可用時段</button><span class="sp"></span><button class="btn" onclick="A.lockAqua('${c.id}')">${a.machineId ? '更新鎖定' : ico('lock') + ' 鎖定機台'}</button></div>
      <div id="aqMsg"></div>
      ${a.machineId ? `<div class="okbox">已鎖定：${resource(a.machineId)?.name}・${nice(a.start)}・技師 ${tech}</div>` : ''}`}
      ${notes.length ? `<div class="warnbox small" style="margin-top:6px">${notes.map(esc).join('<br>')}</div>` : a.machineId ? '' : '<div class="small muted" style="margin-top:4px">只檢查機台有沒有空，不受員工上下班時間限制。技師留空會先找當班的人，沒有人也能先鎖機台。</div>'}
    </div>
    ${stH(c, 'ar', 2, a.doneAt ? 'done' : a.machineId ? 'now' : 'later', '掃碼核對 → 執行水化', a.doneAt ? `${nice(a.doneAt).slice(5)} 完成` : '')}
      ${a.doneAt ? `<div class="okbox">已完成：${nice(a.startedAt)} – ${nice(a.doneAt).slice(11)}</div>`
      : a.startedAt ? `<div class="infobox">水化進行中（開始於 ${nice(a.startedAt)}）</div><div class="row end"><button class="btn" onclick="A.aquaDone('${c.id}')">${ico('check')} 水化完成</button></div>`
      : `<div class="row"><input id="aqScan" class="mono" placeholder="掃描遺體袋條碼" style="width:200px" onkeydown="if(event.key==='Enter')A.aquaStart('${c.id}')"><button class="btn" ${a.machineId ? '' : 'disabled'} onclick="A.aquaStart('${c.id}')">核對並開始水化</button>${a.machineId ? '' : whyNot(['鎖定水化機台'])}</div>
         <div class="small muted" style="margin-top:4px">${a.machineId ? `示範用：<a href="javascript:void(0)" class="mono" onclick="document.getElementById('aqScan').value='${c.code}'">${c.code}</a>（點一下填入）；開始後自動登記出冰櫃` : '請先鎖定機台'}</div>`}
    </div>
    ${stH(c, 'ws', 3, pr.wash ? 'done' : a.doneAt ? 'now' : 'later', '清洗與排列', pr.wash ? '已完成' : '')}
      <label><input type="checkbox" ${pr.wash ? 'checked' : ''} ${a.doneAt && !(pr.wash && (b.requestedAt || b.confirmedAt)) ? '' : 'disabled'} onchange="A.proc('${c.id}','wash',this.checked)"> 骨骼已清洗、排列完成</label>
      <div class="small muted" style="margin-top:4px">${a.doneAt ? '完成後拍照上傳，再請家屬確認' : '水化完成後進行'}</div>
    </div>
    ${stH(c, 'bn', 4, b.confirmedAt ? 'done' : pr.wash || b.requestedAt ? 'now' : 'later', '家屬確認', b.confirmedAt ? (b.method === '線上' ? '飼主線上確認' : '飼主現場確認') : '')}
      ${b.confirmedAt ? `<div class="okbox">${ico('check')} ${b.method === '線上' ? '飼主線上確認' : '飼主現場撿骨確認'}・${nice(b.confirmedAt)}</div>`
      : !pr.wash && !b.requestedAt ? '<div class="muted small">清洗與排列完成後進行</div>'
      : `<div class="row"><label><input type="radio" name="bm" ${b.method === '現場' ? 'checked' : ''} onchange="A.boneMethod('${c.id}','現場')"> 現場撿骨</label><label><input type="radio" name="bm" ${b.method === '線上' ? 'checked' : ''} onchange="A.boneMethod('${c.id}','線上')"> 線上確認（傳骨骼照片）</label></div>
        ${b.method === '現場' ? `<div class="row end"><button class="btn" onclick="A.boneConfirm('${c.id}')">${ico('check')} 飼主現場確認完成</button></div>` : ''}
        ${b.method === '線上' ? (b.requestedAt ? `<div class="infobox">已於 ${nice(b.requestedAt)} 傳送 ${bonePhotos(c).length} 張骨骼照片，等待飼主在進度頁按下確認。</div>
          ${b.question && !b.question.resolvedAt ? `<div class="warnbox">${ico('alert')} 飼主有疑問（${nice(b.question.at)}）：「${esc(b.question.text)}」<br>請致電 ${esc(c.customer.name)} ${esc(c.customer.phone)} 說明；需要的話補拍照片後再傳一次。</div>
            <div class="row end"><button class="btn sec sm" onclick="A.boneRequest('${c.id}')">補拍後重新傳送</button><button class="btn sec sm" onclick="A.boneQDone('${c.id}')">已向飼主說明</button></div>` : ''}
          ${b.question?.resolvedAt ? `<div class="small muted">飼主曾提出疑問：「${esc(b.question.text)}」，${esc(b.question.by || '')}・${nice(b.question.resolvedAt)}</div>` : ''}
          <div class="row end"><button class="btn sec sm" onclick="A.boneConfirm('${c.id}')">飼主以電話確認（代為登記）</button></div>`
          : `<div class="row end"><button class="btn" ${bonePhotos(c).length ? '' : 'disabled title="請先上傳骨骼排列照片"'} onclick="A.boneRequest('${c.id}')">傳送骨骼照片請飼主確認</button></div>${bonePhotos(c).length ? `<div class="small muted">會傳送水化完成後上傳的 ${bonePhotos(c).length} 張照片</div>` : '<div class="small muted">請先於下方上傳骨骼排列照片（只有水化完成後上傳的照片會給飼主看）</div>'}`) : ''}`}
    </div>
    ${stH(c, 'us', 5, pr.use ? 'done' : b.confirmedAt ? 'now' : 'later', '骨灰處理方式', pr.use ? esc(boneUseText(pr)) : '')}
      <div class="row">${Object.entries(BONE_USE).map(([k, l]) => `<label><input type="radio" name="buse" ${pr.use === k ? 'checked' : ''} ${b.confirmedAt && !pr.urn ? '' : 'disabled'} onchange="A.boneUse('${c.id}','${k}')"> ${l}</label>`).join('')}</div>
      ${pr.use === 'part' ? `<label class="fld" style="margin-top:8px"><span>要保留哪些骨骼（選填）</span><input value="${esc(pr.keep || '')}" ${pr.urn ? 'disabled' : ''} placeholder="例如：頭骨、尾巴，其餘磨成粉" onchange="A.boneKeep('${c.id}',this.value)"></label>` : ''}
      ${b.confirmedAt ? '' : '<div class="small muted" style="margin-top:4px">家屬確認後，依家屬的意思選擇</div>'}
    </div>
    ${stH(c, 'ur', 6, pr.urn ? 'done' : pr.use && b.confirmedAt ? 'now' : 'later', '掃碼入罐', pr.urn ? '已入罐' : '')}
      ${(() => { const go = pr.use && b.confirmedAt, box = urn ? esc(urn.name) : '方案標準罐'; return pr.urn ? `<div class="okbox">${ico('check')} 已掃碼核對並入罐（${box}・${esc(boneUseText(pr) || '—')}）${pr.urnAt ? '・' + nice(pr.urnAt) : ''}</div>`
      : `<div class="row"><input id="urnScan" class="mono" placeholder="掃描水化籃上的條碼" style="width:200px" ${go ? '' : 'disabled'} onkeydown="if(event.key==='Enter')A.urnScan('${c.id}')"><button class="btn" ${go ? '' : 'disabled'} onclick="A.urnScan('${c.id}')">核對並入罐（${box}）</button>${go ? '' : whyNot(['選擇骨灰處理方式'])}</div>
        <div class="small muted" style="margin-top:4px">骨灰罐貼上本案標籤後，掃描水化籃條碼核對相同才入罐${go ? `。示範用：<a href="javascript:void(0)" class="mono" onclick="document.getElementById('urnScan').value='${c.code}'">${c.code}</a>（點一下填入）` : ''}</div>`; })()}
    </div>`;
}
A.suggestAqua = id => {
  const c = getCase(id), s = suggestMachine(c);
  if (!s) { $('#aqMsg').innerHTML = '<div class="errbox">兩週內機台都排滿了</div>'; return; }
  $('#aqStart').value = s.start; $('#aqMachine').value = s.resId; $('#aqTech').value = s.staffId;
  $('#aqMsg').innerHTML = `<div class="infobox">建議：${nice(s.start)}・${resource(s.resId).name}・${s.staffId ? staffName(s.staffId) : '目前沒有當班的技師，可以先鎖機台'}，確認後按「鎖定機台」</div>`;
};
A.lockAqua = id => {
  const c = getCase(id); const start = $('#aqStart').value, mid = $('#aqMachine').value; let tid = $('#aqTech').value;
  if (!start) { $('#aqMsg').innerHTML = '<div class="errbox">請選擇時間</div>'; return; }
  const end = fmtDT(addMin(parseDT(start), DUR.aqua)), busy = resourceConflicts(mid, start, end, c.id, 'aqua');   // 只看機台有沒有空
  if (busy.length) { $('#aqMsg').innerHTML = `<div class="errbox">${ico('x')} 機台撞期，無法鎖定：<br>${busy.map(e => esc(`${resource(mid).name} 已排「${e.c.pet.name}」（${nice(e.start).slice(5)}–${hm(e.end)}）`)).join('<br>')}</div>`; return; }
  tid ||= pickTech(start, end, c.id)?.id || '';
  const oldT = c.aqua?.techId, oldO = c.owners.s4;
  c.aqua = { machineId: mid, start, techId: tid }; if (tid) c.owners.s4 = tid;
  if (oldT && oldT !== tid) onUnassigned(c, oldT, ['aqua', 'owner:s4'], '水化', start);
  else if (tid && oldO && oldO !== tid) onUnassigned(c, oldO, ['owner:s4'], `${stage('s4').name}負責人`);
  const nt = techNotes(c);
  addLog(c, `鎖定 ${resource(mid).name} ${nice(start)}・${tid ? `技師 ${staffName(tid)}` : '技師還沒指派'}${tid && nt.length ? `（${nt.join('；')}）` : ''}`); onAquaLocked(c); save(); render();
  toast(nt.length ? '機台已鎖定，人力請看提醒' : '機台已鎖定', nt.length ? 'alert' : 'check');
};
A.aquaStart = id => {
  const c = getCase(id); const scan = $('#aqScan').value;
  if (!verifyScan(c, scan)) { toast('條碼不符！禁止開始水化', 'x'); addLog(c, `水化前掃碼失敗（輸入：${scan || '空白'}）`); onScanMismatch(c, '水化前', scan); save(); return; }
  if (!c.aqua.techId) { c.aqua.techId = actor().id; c.owners.s4 = actor().id; }   // 沒有指派技師：由掃碼開始的人負責
  c.aqua.startedAt = nowDT(); if (c.freezer && !c.freezer.outAt) c.freezer.outAt = nowDT();
  doLog(c, 'aqua', `掃碼核對成功，${resource(c.aqua.machineId).name} 開始水化；出冰櫃（共 ${freezerDays(c)} 天）`); save(); render();
};
A.aquaDone = id => { const c = getCase(id); c.aqua.doneAt = nowDT(); doLog(c, 'aqua', '水化作業完成'); save(); render(); };
A.boneMethod = (id, m) => { const c = getCase(id); c.bone = { method: m }; save(); render(); };
A.boneRequest = id => {
  const c = getCase(id), again = !!c.bone.requestedAt;
  if (!bonePhotos(c).length) return toast('請先上傳骨骼排列照片');
  c.bone.requestedAt = nowDT(); boneQClose(c, '已補拍照片重新傳送');
  const see = (LIVE ? '請看這裡的照片，沒問題的話按下「確認無誤」。' : '請至進度頁查看照片並按下「確認」。') + (again ? '' : '也請告訴我們，骨灰想要磨成粉、保留部分完整骨骼，還是全部完整保留。');
  notify(c, again ? `已補上${c.pet.name}的骨骼照片，${see}` : `${c.pet.name}的骨骼已清理排列，${see}`, { act: 'bone', photos: bonePhotos(c).slice(-4).map(p => p.id) });
  addLog(c, again ? '重新傳送骨骼照片給飼主確認' : '傳送骨骼照片請飼主確認'); save(); render();
};
A.boneConfirm = id => { const c = getCase(id); c.bone.confirmedAt = nowDT(); boneQClose(c, '已電話說明'); doLog(c, 'aqua', `家屬確認完成（${c.bone.method === '現場' ? '現場撿骨' : '線上確認，由員工代為登記'}）`); save(); render(); };
function boneQClose(c, how) {
  const q = c.bone?.question; if (!q || q.resolvedAt) return;
  q.resolvedAt = nowDT(); q.by = `${actor().name}${how}`;
  voidTasks(c.id, null, ['boneq']);
}
A.boneQDone = id => { const c = getCase(id); boneQClose(c, '已向飼主說明'); addLog(c, '已向飼主說明骨骼照片的疑問'); save(); render(); toast('已記錄，等飼主在進度頁確認'); };
A.urnScan = id => {
  const c = getCase(id), scan = $('#urnScan').value;
  if (!c.processing.use || !c.bone?.confirmedAt) return;
  if (!verifyScan(c, scan)) { toast('條碼不符！請確認骨灰是否來自本案的水化籃', 'x'); addLog(c, `入罐掃碼失敗（輸入：${scan || '空白'}）`); onScanMismatch(c, '入罐', scan); save(); return; }
  c.processing.urn = true; c.processing.urnAt = nowDT(); doLog(c, 'aqua', `掃碼核對成功，骨灰入罐（${boneUseText(c.processing)}）`); save(); render();
};
A.proc = (id, k, v) => { const c = getCase(id); if (!v && (c.bone?.requestedAt || c.bone?.confirmedAt)) return render(); c.processing[k] = v;   /* 已請家屬確認後不能取消（用「退回或更正」），但還沒勾的可以補勾 */ doLog(c, 'aqua', `${v ? '完成' : '取消'}：清洗與排列`); save(); render(); };
A.boneUse = (id, v) => { const c = getCase(id); if (!c.bone?.confirmedAt || c.processing.urn) return render(); c.processing.use = v; if (v !== 'part') c.processing.keep = ''; doLog(c, 'aqua', `骨灰處理方式：${BONE_USE[v]}`); save(); render(); };
A.boneKeep = (id, v) => { const c = getCase(id); c.processing.keep = v.trim(); addLog(c, `要保留的骨骼：${v.trim() || '未指定'}`); save(); render(); };

/** 簽收前要先完成的事 */
const signMissing = c => { const r = c.ret || {}; return [!r.method && '選擇返家方式', r.method === '司機送回' && !r.driverId && '派司機', r.method && !r.scanAt && '交付前掃碼', r.method === '宅配' && !r.shippedAt && '寄出並通知飼主'].filter(Boolean); };
function panelS5(c) {
  const r = c.ret || {}, rp = c.reopens?.at(-1);
  const signMiss = signMissing(c);
  return `${rp ? `<div class="warnbox">${ico('alert')} 本案曾於 ${nice(rp.closedAt || rp.at)} 結案，${esc(rp.by)} 在 ${nice(rp.at)} 重新開啟：${esc(rp.reason)}</div>` : ''}
    ${stH(c, 'so', 1, c.subOrders.every(o => o.status === '已交付') ? 'done' : 'now', '委外紀念品子單追蹤', c.subOrders.length ? '全部交付' : '沒有委外')}
      ${c.subOrders.length ? `<table><tr><th>品項</th><th>廠商</th><th>狀態</th><th></th></tr>${c.subOrders.map(o => { const i = SUB_FLOW.indexOf(o.status); return `<tr><td>${esc(o.name)}</td><td><input value="${esc(o.vendor)}" style="width:100px" onchange="A.subVendor('${c.id}','${o.id}',this.value)"></td><td><span class="badge ${o.status === '已交付' ? 'green' : 'amber'}">${o.status}</span>${o.orderedAt ? `<div class="small muted">下單 ${nice(o.orderedAt).slice(5, 10)}</div>` : ''}</td><td>${i < SUB_FLOW.length - 1 ? `<button class="btn sec sm" onclick="A.subNext('${c.id}','${o.id}')">→ ${SUB_FLOW[i + 1]}</button>` : ''}</td></tr>`; }).join('')}</table>` : '<div class="muted small">本案沒有委外紀念品</div>'}
    </div>
    ${stH(c, 'rm', 2, r.method && (r.method !== '司機送回' || r.driverId) ? 'done' : 'now', '返家安排', r.method ? r.method + (r.method === '司機送回' && r.start ? `・${nice(r.start).slice(5)}` : r.method === '自取' && r.pickAt ? `・${nice(r.pickAt).slice(5)}` : '') : '')}
      <div class="row">${RET_METHODS.map(m => `<label><input type="radio" name="ret" ${r.method === m ? 'checked' : ''} ${r.shippedAt ? 'disabled' : ''} onchange="A.retMethod('${c.id}','${m}')"> ${m}</label>`).join('')}</div>
      ${r.method === '司機送回' ? `<div class="row" style="margin-top:8px"><input type="datetime-local" id="retStart" value="${r.start || ''}"><button class="btn sec" onclick="A.retDispatch('${c.id}')">依班表派司機</button><label class="nowrap"><span class="muted small">或指定司機</span> <select id="retDrv" aria-label="指定送回司機" onchange="A.retDriver('${c.id}',this.value)">${staffOpts('司機', r.driverId, r.start?.slice(0, 10))}</select></label></div><div id="retWhy"></div>${r.driverId ? `<div class="okbox">${ico('home')} ${nice(r.start)} 由 ${staffName(r.driverId)} 送回 ${esc(c.customer.address)}</div>` : ''}` : ''}
      ${r.method === '自取' ? `<div class="row" style="margin-top:8px"><span class="muted small">約定取件</span><input type="datetime-local" id="retPick" value="${r.pickAt || ''}"><button class="btn sec" onclick="A.retPickup('${c.id}')">${r.pickAt ? '改時間並通知飼主' : '通知飼主取件時間'}</button></div>${r.pickAt ? `<div class="okbox">${ico('home')} ${nice(r.pickAt)} 到店取件・${hasLine(c.customer) ? '已通知飼主' : '飼主沒有 LINE，請電話告知'}</div>` : ''}` : ''}
    </div>
    ${stH(c, 'rs', 3, r.scanAt && (r.method !== '宅配' || r.shippedAt) ? 'done' : r.method ? 'now' : 'later', '交付前掃碼核對骨灰罐', r.method === '宅配' && r.shippedAt ? `已寄出・${esc(r.tracking || '')}` : r.scanAt ? '核對無誤' : '')}
      ${!r.method ? '<div class="muted small">先選返家方式</div>' : r.scanAt ? `<div class="okbox">${ico('check')} ${esc(r.scanBy || '')} 於 ${nice(r.scanAt)} 核對無誤</div>`
      : `<div class="row"><input id="retScan" class="mono" placeholder="掃描骨灰罐上的條碼" style="width:200px" onkeydown="if(event.key==='Enter')A.retScan('${c.id}')"><button class="btn" onclick="A.retScan('${c.id}')">核對</button></div>
        <div class="small muted" style="margin-top:4px">${r.method === '宅配' ? '裝箱前' : r.method === '司機送回' ? '司機出發前' : '交給飼主前'}掃描，避免拿錯。示範用：<a href="javascript:void(0)" class="mono" onclick="document.getElementById('retScan').value='${c.code}'">${c.code}</a>（點一下填入）</div>`}
      ${r.method === '宅配' ? `<div class="row" style="margin-top:8px"><input id="retTrack" placeholder="宅配單號" value="${esc(r.tracking || '')}" ${r.shippedAt ? 'disabled' : ''}>${r.shippedAt ? `<span class="badge green">已寄出 ${nice(r.shippedAt).slice(5)}・${hasLine(c.customer) ? '已通知飼主' : '飼主沒有 LINE，請電話告知'}</span>` : `<button class="btn sec" ${r.scanAt ? '' : 'disabled'} onclick="A.retShip('${c.id}')">寄出並通知飼主</button>${r.scanAt ? '' : whyNot(['交付前掃碼'])}`}</div>` : ''}
    </div>
    ${stH(c, 'sg', 4, c.sign?.at ? 'done' : signMiss.length ? 'later' : 'now', r.method === '宅配' ? '飼主收到確認' : '簽收', c.sign?.at ? `${esc(c.sign.by)}・${nice(c.sign.at).slice(5)}` : '')}
      ${c.sign?.at ? `<div class="okbox">${ico('check')} ${esc(c.sign.by)} 於 ${nice(c.sign.at)} ${r.method === '宅配' ? '確認收到' : '簽收'}</div>` : `<div class="row"><input id="signer" placeholder="簽收人姓名" value="${esc(c.customer.name)}"><button class="btn" ${signMiss.length ? 'disabled' : ''} onclick="A.sign('${c.id}')">${ico('check')} ${r.method === '宅配' ? '飼主已收到' : '簽收'}</button>${whyNot(signMiss)}</div>`}
      ${hospital(c.hospitalId) ? `<div class="small muted" style="margin-top:6px">${c.sharePaid?.hospitalId === c.hospitalId ? '特約商分潤先前已撥款，結案時不會重複計算' : `結案時會計入特約商分潤：${esc(hospital(c.hospitalId).name)} ${hospital(c.hospitalId).fee == null ? '（金額還沒設定）' : money(hospital(c.hospitalId).fee)}`}</div>` : ''}
    </div>`;
}
A.subNext = (id, oid) => { const c = getCase(id); const o = c.subOrders.find(x => x.id === oid); const i = SUB_FLOW.indexOf(o.status); o.status = SUB_FLOW[i + 1]; if (o.status === '委外製作中') o.orderedAt = nowDT(); doLog(c, 'owner', `委外子單「${o.name}」→ ${o.status}`); if (o.status === '已回件') notify(c, `${c.pet.name}的「${o.name}」已完成製作。`); save(); render(); };
A.subVendor = (id, oid, v) => { const c = getCase(id); c.subOrders.find(x => x.id === oid).vendor = v; save(); };
A.retMethod = (id, m) => { const c = getCase(id), old = c.ret?.driverId, at = c.ret?.start; if (c.ret?.shippedAt) return render(); c.ret = { method: m, scanAt: c.ret?.scanAt, scanBy: c.ret?.scanBy }; addLog(c, `返家方式：${m}`); if (old) onUnassigned(c, old, ['ret'], '返家送回', at); save(); render(); };
A.retDispatch = id => {
  const c = getCase(id); const start = $('#retStart').value; if (!start) return toast('請選擇送回時間');
  const end = fmtDT(addMin(parseDT(start), DUR.ret)), st = autoStaff('司機', start, end, c.id, 'ret');
  if (!st) return showWhy('#retWhy', '司機', noStaffWhy('司機', start, end, c.id, 'ret'), '可以換時間，或自己指定司機。');
  retAssign(c, start, st, '依班表');
};
A.retDriver = (id, v) => {
  const c = getCase(id), start = $('#retStart').value, back = () => { $('#retDrv').value = c.ret?.driverId || ''; };
  if (!v) return back();
  if (!start) { back(); return toast('請先選擇送回時間'); }
  const st = staff(v), end = fmtDT(addMin(parseDT(start), DUR.ret)), warn = [];
  if (!worksAt(st, start, end)) warn.push(`${st.name} ${nice(start)} 不在班（${shiftText(rosterCode(st, start.slice(0, 10)), st.role, start.slice(0, 10))}）`);
  staffConflicts(v, start, end, c.id, 'ret').forEach(x => warn.push(`${st.name} 同時段已有「${x.c.pet.name}」${EV_LABEL[x.kind]}`));
  if (warn.length && !confirm(warn.join('\n') + '\n\n仍要指派嗎？')) return back();
  retAssign(c, start, st, `手動指派${warn.length ? `，已確認：${warn.join('；')}` : ''}`);
};
function retAssign(c, start, st, how) {
  const old = c.ret?.driverId;
  c.ret = { ...c.ret, method: '司機送回', start, driverId: st.id }; addLog(c, `返家派車 ${nice(start)} → ${st.name}（${how}）`);
  if (old && old !== st.id) onUnassigned(c, old, ['ret'], '返家送回', start);
  notify(c, `將於 ${nice(start)} 由 ${st.name} 送${c.pet.name}回家。`); onReturnDispatched(c); save(); render();
}
A.retScan = id => {
  const c = getCase(id), scan = $('#retScan').value;
  if (!verifyScan(c, scan)) { toast('條碼不符！這不是本案的骨灰罐', 'x'); addLog(c, `交付前掃碼失敗（輸入：${scan || '空白'}）`); onScanMismatch(c, '返家交付前', scan); save(); return; }
  c.ret.scanAt = nowDT(); c.ret.scanBy = actor().name; doLog(c, 'ret', '交付前掃碼核對骨灰罐成功'); save(); render();
};
A.retShip = id => {
  const c = getCase(id), no = $('#retTrack').value.trim();
  if (!c.ret.scanAt) return toast('請先掃碼核對骨灰罐');
  if (!no) return toast('請填宅配單號');
  Object.assign(c.ret, { tracking: no, shippedAt: nowDT() }); doLog(c, 'owner', `宅配寄出，單號 ${no}`);
  notify(c, `${c.pet.name}已經寄出，宅配單號 ${no}，預計 1–2 天送達。收到後請確認包裝完好，有任何問題請直接回覆我們。`); save(); render();
};
A.retPickup = id => {
  const c = getCase(id), at = $('#retPick').value; if (!at) return toast('請選擇取件時間');
  const again = !!c.ret.pickAt; c.ret.pickAt = at; addLog(c, `${again ? '改約' : '約定'}自取 ${nice(at)}`);
  notify(c, `${again ? '取件時間已改為' : `${c.pet.name}可以回家了，已為您保留`} ${nice(at)} 到店取件，請攜帶證件。需要改時間請直接回覆 LINE。`); save(); render();
};
A.sign = id => { const c = getCase(id), miss = signMissing(c); if (miss.length) return toast('簽收前還缺：' + miss.join('、'), 'alert'); c.sign = { at: nowDT(), by: $('#signer').value.trim() || c.customer.name }; doLog(c, 'ret', `飼主簽收（${c.sign.by}）`); save(); render(); };

function panelClosed(c) {
  return `<div class="okbox">已於 ${nice(c.closedAt)} 結案</div>
    <div class="kv" style="margin-top:8px"><dt>方案</dt><dd>${esc(planOf(c)?.name || '—')}</dd><dt>總收款</dt><dd>${money(paid(c))}</dd><dt>冰存天數</dt><dd>${freezerDays(c)} 天</dd>
    <dt>特約商分潤</dt><dd>${c.share ? `${esc(hospital(c.share.hospitalId)?.name || '')} ${c.share.amount == null ? '金額還沒設定' : money(c.share.amount)}・${c.share.paidAt ? '已撥款' : '待撥款'}` : '—'}</dd><dt>骨灰處理</dt><dd>${esc(boneUseText(c.processing) || '—')}</dd><dt>返家</dt><dd>${esc(c.ret?.method || '—')}</dd><dt>紀念頁</dt><dd><a href="#/p/memorial/${c.id}">開啟追思頁</a></dd></div>
    ${c.reopens?.length ? `<div class="small muted" style="margin-top:6px">曾重新開啟：${c.reopens.map(r => `${nice(r.at)} ${esc(r.by)}（${esc(r.reason)}）`).join('；')}</div>` : ''}
    <div class="row end" style="margin-top:8px"><span class="small muted">紀念品要重做、資料要更正時使用</span><button class="btn sec sm" ${lockAttr('reopen')} onclick="A.reopen('${c.id}')">重新開啟</button></div>`;
}
const REOPEN_REASONS = ['紀念品要重做或補做', '飼主要求更正資料或發票', '返家物品有問題', '誤按結案'];
A.reopen = id => {
  if (!guard('reopen')) return;
  const c = getCase(id);
  openModal(`<h2>重新開啟 ${esc(c.pet.name)}</h2><p class="muted small">案件會回到「${stage('s5').name}」，處理完再簽收結案。${c.share ? c.share.paidAt ? '特約商分潤已撥款，重新結案時不會再算一次。' : '特約商分潤會先取消，重新結案時再計算。' : ''}</p>
    <label class="fld"><span>原因</span><select id="roWhy">${REOPEN_REASONS.map(r => opt(r, r)).join('')}${opt('其他', '其他')}</select></label>
    <label class="fld" style="margin-top:8px"><span>說明</span><textarea id="roNote" rows="2" placeholder="例如：吊墜刻字錯誤，廠商重做"></textarea></label>
    <div class="row end" style="margin-top:12px"><button class="btn sec" onclick="closeModal()">取消</button><button class="btn" onclick="A.reopenSave('${c.id}')">重新開啟</button></div>`);
};
A.reopenSave = id => {
  if (!guard('reopen')) return;
  const c = getCase(id), why = $('#roWhy').value, note = $('#roNote').value.trim();
  if (why === '其他' && !note) return toast('請寫下重新開啟的原因');
  const reason = [why === '其他' ? '' : why, note].filter(Boolean).join('：');
  reopenCase(c, reason);
  staffNotify(c.owners.s5, { kind: 'task', title: `${c.pet.name} 重新開啟`, body: `原因：${reason}\n回到「${stage('s5').name}」，處理完再簽收結案\n案件 ${c.no}`, caseId: c.id, job: 'owner:s5' });
  save(); closeModal(); render(); toast('已重新開啟');
};

function panelCancelled(c) {
  const x = c.cancel;
  return `<div class="kv"><dt>取消時間</dt><dd>${nice(x.at)}</dd><dt>取消人</dt><dd>${esc(x.by)}</dd><dt>原階段</dt><dd>${esc(stage(x.from).name)}</dd><dt>原因</dt><dd>${esc(x.reason)}</dd><dt>退款</dt><dd>${x.refund ? money(x.refund) : '—'}</dd></div>
    ${x.released?.length ? `<div class="sub"><h4>已自動處理</h4><ul class="small" style="margin:0;padding-left:18px">${x.released.map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>` : ''}`;
}

/* ---------- 行事曆與派工 ---------- */
function viewCalendar() {
  UI.day ||= today(); const base = parseDate(UI.week || UI.day);
  const mon = addDays(base, -((base.getDay() + 6) % 7));
  const days = Array.from({ length: 7 }, (_, i) => fmtDate(addDays(mon, i)));
  const me = actor(), now = nowDT(), mine = UI.calMine ?? !(me.role === '客服' || isAdmin(me));   // 外勤與技師預設只看自己的
  const ev = events().filter(e => !mine || e.staff.includes(me.id));
  const dayEv = d => ev.filter(e => e.start.startsWith(d)).sort((a, b) => a.start.localeCompare(b.start));
  const late = es => es.some(evLate) ? '<div class="tardy">還沒回報完成</div>' : '';
  const evLine = e => e.kind === 'pickup' ? '' : `<div class="ev ${e.kind} ${evCls(e)}" onclick="event.stopPropagation();location.hash='#/case/${e.c.id}'"><b>${hm(e.start)} ${esc(e.c.pet.name)}</b> ${EV_LABEL[e.kind]}${mine ? '' : `<div class="who">${e.staff.map(staffName).join('、')}</div>`}${late([e])}</div>`;
  const routes = d => {
    const g = {};
    ev.filter(e => e.kind === 'pickup' && e.start.startsWith(d)).forEach(e => { const k = e.c.pickup.slot + '|' + e.c.pickup.driverId; (g[k] ||= []).push(e); });
    return Object.entries(g).sort().map(([k, es]) => { const [slot, did] = k.split('|'); return `<div class="ev pickup ${es.every(evDone) ? 'past' : ''}"><b>${PICKUP_SLOTS[slot].name.split(' ')[0]} ${es.map(e => `<a href="#/case/${e.c.id}" onclick="event.stopPropagation()">${esc(e.c.pet.name)}</a>`).join(' → ')}</b> 接體${mine ? '' : `<div class="who">${staffName(did)}（${es.length}/${ROUTE_CAP}）</div>`}${late(es)}</div>`; }).join('');
  };
  const sel = UI.day, sev = dayEv(sel), all = UI.calRows;
  const rows = [...S.resources.map(r => ({ res: 1, name: r.name, lab: ico(r.type === 'machine' ? 'drop' : 'candle') + ' ' + esc(r.name), list: sev.filter(e => e.res === r.id) })),
    ...S.staff.filter(s => !isAdmin(s) && s.role !== '客服' && isActive(s, sel)).map(s => ({ name: s.name, lab: `${esc(s.name)} <span class="muted small">${s.role}</span>`, list: sev.filter(e => e.staff.includes(s.id)), off: !worksOn(s, sel), code: rosterCode(s, sel), oc: isOncall(s.id, sel) }))];
  const shown = all ? rows : rows.filter(r => r.list.length), idle = rows.filter(r => !r.list.length);
  const names = f => idle.filter(f).map(r => esc(r.name)).join('、');
  const m0 = 8 * 60, span = 13 * 60;
  const bars = list => { const g = new Map(); list.forEach(e => { const k = e.kind === 'pickup' ? 'p' + e.start : e.c.id + e.kind; g.set(k, [...(g.get(k) || []), e]); }); return [...g.values()].map(es => [es[0], es.map(e => esc(e.c.pet.name)).join(' → '), es]); };   // 同一趟併車合成一條
  const pos = e => { const s = parseDT(e.start), en = parseDT(e.end); const a = Math.min(span * .97, Math.max(0, s.getHours() * 60 + s.getMinutes() - m0)), b = Math.min(span, en.getHours() * 60 + en.getMinutes() - m0 + (en.getDate() !== s.getDate() ? 24 * 60 : 0)); return `left:${a / span * 100}%;width:${Math.max(3, (b - a) / span * 100)}%`; };
  const nm = +now.slice(11, 13) * 60 + +now.slice(14, 16) - m0, nowLine = sel === today() && nm >= 0 && nm <= span ? `<div class="nowline" style="left:calc(150px + (100% - 150px) * ${(nm / span).toFixed(4)})"></div>` : '';
  const wk = n => `UI.week=fmtDate(addDays(parseDate('${days[0]}'),${n}));UI.day=UI.week;render()`;
  return adminShell('calendar', `
    <div class="page-head"><div><h1>行事曆</h1></div><span class="sp"></span>
      <div class="seg"><button class="${mine ? 'on' : ''}" aria-pressed="${mine}" onclick="UI.calMine=true;render()">我的</button><button class="${mine ? '' : 'on'}" aria-pressed="${!mine}" onclick="UI.calMine=false;render()">全部</button></div>
      <div class="row mnav"><button class="btn sec sm" aria-label="上週" onclick="${wk(-7)}">${ico('left')}</button><b>${days[0].slice(5).replace('-', '/')} – ${days[6].slice(5).replace('-', '/')}</b><button class="btn sec sm" aria-label="下週" onclick="${wk(7)}">${ico('right')}</button>${days.includes(today()) ? '' : `<button class="btn sec sm" onclick="UI.week=null;UI.day=today();render()">回到本週</button>`}</div></div>
    <div class="week">${days.map(d => { const body = routes(d) + dayEv(d).map(evLine).join(''); return `<div class="day ${d === today() ? 'today' : ''} ${d === sel ? 'sel' : ''} ${body ? '' : 'none'}" onclick="UI.day='${d}';UI.week='${days[0]}';render()">
      <div class="dh">${+d.slice(8)} <span>${d === today() ? '今天' : dowLabel(d)}</span></div>${body}</div>`; }).join('')}</div>
    <div class="card" style="margin-top:14px"><h3>${sel === today() ? '今天' : `${sel.slice(5).replace('-', '/')} ${dowLabel(sel)}`}${mine ? '・我的工作' : '・場地與人員'}<span class="sp"></span>${mine ? '' : `<button class="linkbtn" onclick="UI.calRows=!UI.calRows;render()">${all ? '只看有排程的' : '顯示全部場地與人員'}</button>`}</h3>
      ${shown.length ? `<div class="tl"><div class="tl-grid">
        <div class="tl-hours"><div></div><div class="hs">${Array.from({ length: 13 }, (_, i) => `<div>${8 + i}:00</div>`).join('')}</div></div>
        ${shown.map(r => `<div class="tl-row ${r.off ? 'off' : ''}"><div class="lab">${r.lab}${r.code && (all || r.off) ? ` ${shBadge(r.code)}` : ''}${r.oc ? ` <span class="sh sh-oc" title="夜間待命 ${ONCALL_HOURS}">${ico('moon')}</span>` : ''}</div><div class="lane">${bars(r.list).map(([e, ns, es]) => `<div class="bar ${e.kind} ${es.every(evDone) ? 'past' : ''}" style="${pos(e)}" title="${EV_LABEL[e.kind]}｜${ns}｜${hm(e.start)}–${hm(e.end)}" onclick="location.hash='#/case/${e.c.id}'">${ns}・${EV_LABEL[e.kind]}</div>`).join('')}</div></div>`).join('')}${nowLine}
      </div></div>` : `<div class="empty">${mine ? '這天沒有排到你' : '這天沒有排程'}</div>`}
      ${mine || all ? '' : `<dl class="kv idle">${[['場地空著', names(r => r.res)], ['有空的人', names(r => !r.res && !r.off)], ['休假', names(r => !r.res && r.off)]].filter(x => x[1]).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`}</div>`);
}

/* ---------- 客戶與寵物 ---------- */
function viewCustomers() {
  const g = {}, q = (UI.custQ || '').trim().toLowerCase();
  S.cases.forEach(c => { const k = c.customer.phone || c.id; (g[k] ||= { cust: c.customer, cases: [] }).cases.push(c); });
  const list = Object.values(g).filter(x => !q || [x.cust.name, x.cust.phone, ...x.cases.flatMap(c => [c.pet.name, c.no])].some(v => String(v || '').toLowerCase().includes(q)))
    .sort((a, b) => b.cases[0].createdAt.localeCompare(a.cases[0].createdAt));
  return adminShell('customers', `
    <div class="page-head"><div><h1>客戶與寵物</h1></div><span class="sp"></span>
      <input id="custQ" placeholder="搜尋飼主／電話／寵物／編號" value="${esc(UI.custQ || '')}" oninput="UI.custQ=this.value;clearTimeout(window._cq);window._cq=setTimeout(()=>{render();const i=$('#custQ');i.focus();i.setSelectionRange(i.value.length,i.value.length)},250)" style="width:240px">
      <button class="btn sec" onclick="A.exportCSV()">匯出 CSV</button></div>
    <div class="card">${list.length ? `<table><tr><th>飼主</th><th>寵物</th><th class="num">累計消費</th></tr>
      ${list.map(x => `<tr><td><b>${esc(x.cust.name)}</b>${hasLine(x.cust) ? '' : ' <span class="badge amber">沒有 LINE</span>'}<div class="small muted mono">${esc(x.cust.phone)}</div></td>
        <td><div class="pets">${x.cases.map(c => `<a href="#/case/${c.id}" title="${c.no || '尚未建檔'}"><b>${esc(c.pet.name)}</b> ${pill(c.status)}</a>`).join('')}</div></td>
        <td class="num">${money(x.cases.reduce((s, c) => s + paid(c), 0))}</td></tr>`).join('')}</table>` : '<div class="empty">找不到符合的客戶</div>'}</div>`);
}
A.exportCSV = () => {
  const rows = [['案件編號', '狀態', '建立', '結案', '來源', '飼主', '電話', '寵物', '種類', '體重', '方案', '總額', '已收', '轉介特約商', '特約商分潤', '分潤撥款日']];
  S.cases.forEach(c => rows.push([c.no, stage(c.status).name, c.createdAt, c.closedAt || '', c.source, c.customer.name, c.customer.phone, c.pet.name, c.pet.species, c.pet.weight, planOf(c)?.name || '', billTotal(c), paid(c), hospital(c.hospitalId)?.name || '', c.share?.amount ?? '', c.share?.paidAt?.slice(0, 10) || '']));
  const csv = '' + rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `cases-${today()}.csv`; a.click();
};

/* ---------- 方案與加購品 ---------- */
/** 用過這個方案的案件數 */
const planUsed = p => S.cases.filter(c => c.planId === p.id).length;
A.addPlan = () => { if (!guard('price')) return; S.plans.push({ id: 'p' + uid(), name: '新方案', desc: '', base: 0, baseKg: 5, perKg: 0, cer: 0, slides: false, off: true }); save(); render(); toast('已新增，填好名稱和價格後再開放', 'check'); };
A.planOn = (i, on) => {
  if (!guard('price')) return render(); const p = S.plans[i];
  if (on && !(p.name.trim() && p.base > 0)) { toast('請先填好方案名稱和基本價', 'alert'); return render(); }
  if (!on && activePlans().length <= 1) { toast('至少要開放一個方案', 'alert'); return render(); }
  p.off = !on; save(); render();
};
A.planDel = i => {
  if (!guard('price')) return; const p = S.plans[i];
  if (planUsed(p) || !p.off) return toast('使用中的方案不能刪除，可以改成不開放', 'alert');
  if (!confirm(`確定刪除方案「${p.name}」？`)) return; S.plans.splice(i, 1); save(); render();
};
function viewCatalog(tab) {
  if (tab !== 'addons') tab = '';
  const num = (i, k, v, w = 80) => `<td class="num"><input type="number" min="0" value="${v ?? 0}" style="width:${w}px" onchange="A.cat('plans',${i},'${k}',+this.value)"></td>`;
  const plans = `<div class="card"><div class="row end"><button class="btn sec sm" onclick="A.addPlan()">＋ 新增方案</button></div><div class="tscroll"><table class="quiet"><tr><th>開放</th><th>方案</th><th class="num">基本價</th><th class="num">含 kg</th><th class="num">超過每 kg</th><th class="num">告別式（分鐘）</th><th>含投影片</th></tr>
      ${S.plans.map((p, i) => `<tr class="${p.off ? 'off' : ''}"><td class="nowrap"><input type="checkbox" aria-label="開放選擇" ${p.off ? '' : 'checked'} onchange="A.planOn(${i},this.checked)">${p.off && !planUsed(p) ? ` <button class="linkbtn" onclick="A.planDel(${i})">刪除</button>` : ''}</td><td style="min-width:260px"><input class="strong" value="${esc(p.name)}" aria-label="方案名稱" onchange="A.cat('plans',${i},'name',this.value)"><input class="small" value="${esc(p.desc)}" placeholder="說明（飼主看得到）" aria-label="說明" style="width:100%" onchange="A.cat('plans',${i},'desc',this.value)"></td>
        ${num(i, 'base', p.base, 90)}${num(i, 'baseKg', p.baseKg, 60)}${num(i, 'perKg', p.perKg)}${num(i, 'cer', p.cer, 70)}
        <td><input type="checkbox" aria-label="含投影片" ${p.slides ? 'checked' : ''} onchange="A.cat('plans',${i},'slides',this.checked)"></td></tr>`).join('')}</table></div>
      <details class="mini" ${det('cplan')}><summary>這些設定會影響什麼？</summary><ul class="small muted" style="margin:4px 0 0;padding-left:18px"><li>不開放的方案，新案件和飼主網頁都選不到；已經選過的案件不受影響。</li><li>告別式填 0 代表不含告別式。飼主的決定和方案對不上時，系統會請你改方案並重傳報價。</li><li>沒有含投影片、也沒加購投影片的案件，儀式前不用檢核投影片。</li></ul></details></div>`;
  const row = (a, i) => `<tr><td class="nowrap"><label class="icopick" title="換圖示">${ico(a.icon)}<select aria-label="圖示" onchange="A.cat('addons',${i},'icon',this.value)">${Object.entries(ADDON_ICONS).map(([k, l]) => opt(k, l, a.icon)).join('')}</select></label><input class="strong" value="${esc(a.name)}" aria-label="名稱" onchange="A.cat('addons',${i},'name',this.value)"></td>
        <td class="num"><input type="number" value="${a.price}" aria-label="價格" style="width:90px" onchange="A.cat('addons',${i},'price',+this.value)"></td>
        <td class="nowrap"><label><input type="checkbox" ${a.outsourced ? 'checked' : ''} onchange="A.cat('addons',${i},'outsourced',this.checked)"> 委外</label>${a.outsourced ? ` <input value="${esc(a.vendor || '')}" placeholder="廠商" aria-label="廠商" style="width:100px" onchange="A.cat('addons',${i},'vendor',this.value)">` : ''}</td>
        <td class="nowrap"><label><input type="checkbox" ${a.shop ? 'checked' : ''} onchange="A.cat('addons',${i},'shop',this.checked)"> 上架</label>${a.shop ? ` <select aria-label="商城開放到" onchange="A.cat('addons',${i},'when',this.value)">${Object.entries(SHOP_WHEN).map(([k, l]) => opt(k, l, shopWhen(a))).join('')}</select>` : ''}</td>
        <td><select aria-label="分類" onchange="A.cat('addons',${i},'cat',this.value)">${ADDON_CATS.map(c => opt(c, c, a.cat)).join('')}</select></td></tr>`;
  const addons = `<div class="card"><div class="row end"><button class="btn sec sm" onclick="A.addAddonItem()">＋ 新增品項</button></div>
      <div class="tscroll"><table class="quiet"><tr><th>品項</th><th class="num">價格</th><th>製作</th><th>飼主商城</th><th>分類</th></tr>
      ${ADDON_CATS.map(cat => { const l = S.addons.map((a, i) => [a, i]).filter(([a]) => a.cat === cat); return l.length ? `<tr class="grp"><td colspan="5">${cat}</td></tr>${l.map(([a, i]) => row(a, i)).join('')}` : ''; }).join('')}</table></div>
      <details class="mini" ${det('cadd')}><summary>這些設定會影響什麼？</summary><ul class="small muted" style="margin:4px 0 0;padding-left:18px"><li>飼主在商城只看得到「現在還來得及」的品項：紙紮與紀念品要在水化開始 2 小時前，儀式品項要在告別式 3 小時前。</li><li>委外的紀念品會在進入第 5 階段時自動開子單追蹤。</li><li>紙紮代燒是外購代燒費，與服務一起開立發票。</li></ul></details></div>`;
  return adminShell('catalog', `
    <div class="page-head"><div><h1>方案與加購品</h1><div class="muted">點文字或數字就能改。新價格只影響之後的案件</div></div></div>
    ${tabs('catalog', tab, [['', '服務方案'], ['addons', '加購品']])}
    ${roBanner('price', `這頁只能檢視。${permNote('price')}`)}
    <fieldset class="plain" ${can('price') ? '' : 'disabled'}>${tab ? addons : plans}</fieldset>`);
}
A.cat = (list, i, k, v) => { if (!guard('price')) return render(); S[list][i][k] = v; save(); render(); };
A.addAddonItem = () => { if (!guard('price')) return; S.addons.push({ id: 'a' + uid(), name: '新品項', cat: '紀念品', price: 0, outsourced: false, shop: false, icon: 'gift' }); save(); render(); };

/* ---------- 營運報表 ---------- */
const REPORT_TABS = [['', '營運總覽'], ['partners', '特約商分潤']];
/** 特約商分潤的篩選條件 */
UI.sh = { q: '', from: '', to: '', st: '' };
const shareRows = () => shareCases().filter(c => { const f = UI.sh, d = c.closedAt.slice(0, 10), nm = hospital(c.share.hospitalId)?.name || ''; return (!f.q || nm.toLowerCase().includes(f.q.trim().toLowerCase())) && (!f.from || d >= f.from) && (!f.to || d <= f.to) && (!f.st || (f.st === 'paid') === !!c.share.paidAt); });
const shareSum = l => l.reduce((s, c) => s + (c.share.amount || 0), 0);
function viewShares() {
  const f = UI.sh, l = shareRows(), done = l.filter(c => c.share.paidAt), wait = l.filter(c => !c.share.paidAt), unset = wait.filter(c => c.share.amount == null), ok = can('payout');
  const g = new Map(); l.forEach(c => g.set(c.share.hospitalId, [...(g.get(c.share.hospitalId) || []), c]));
  const sums = [...g].map(([id, cs]) => ({ id, name: hospital(id)?.name || '（已刪除）', cs, paid: shareSum(cs.filter(c => c.share.paidAt)), wait: shareSum(cs.filter(c => !c.share.paidAt)), left: cs.filter(c => !c.share.paidAt).length })).sort((x, y) => y.wait - x.wait || y.paid - x.paid);
  const months = [...new Set(shareCases().map(c => c.closedAt.slice(0, 7)))], mon = months.find(m => f.from === m + '-01' && f.to === monthDates(m).at(-1)) || '';
  return adminShell('reports', `
    <div class="page-head"><div><h1>營運報表</h1></div><span class="sp"></span><button class="btn sec" ${l.length ? '' : 'disabled'} onclick="A.exportShares()">匯出這份清單</button></div>
    ${tabs('reports', 'partners', REPORT_TABS)}${roBanner('payout', '可以查看，不能標記撥款。')}
    <div class="card"><div class="row shfilter">
      <label class="fld"><span>特約商名稱</span><input id="shQ" list="shNames" value="${esc(f.q)}" placeholder="全部" onchange="A.shSet('q',this.value)"><datalist id="shNames">${S.hospitals.map(h => `<option value="${esc(h.name)}">`).join('')}</datalist></label>
      <label class="fld"><span>結案月份</span><select onchange="A.shMonth(this.value)">${opt('', f.from || f.to ? '自訂日期' : '全部', mon)}${months.map(m => opt(m, m.replace('-', ' 年 ') + ' 月', mon)).join('')}</select></label>
      <label class="fld"><span>從</span><input type="date" value="${f.from}" max="${f.to}" onchange="A.shSet('from',this.value)"></label>
      <label class="fld"><span>到</span><input type="date" value="${f.to}" min="${f.from}" onchange="A.shSet('to',this.value)"></label>
      <label class="fld"><span>撥款狀態</span><select onchange="A.shSet('st',this.value)">${[['', '全部'], ['wait', '待撥款'], ['paid', '已撥款']].map(([v, t]) => opt(v, t, f.st)).join('')}</select></label>
      ${f.q || f.from || f.to || f.st ? '<button class="linkbtn" onclick="UI.sh={q:\'\',from:\'\',to:\'\',st:\'\'};render()">清除條件</button>' : ''}</div>
      <div class="billsum"><div class="${wait.length ? 'owe' : 'ok'}"><span>待撥款（${wait.length} 件）</span><b>${money(shareSum(wait))}</b></div><div class="ok"><span>已撥款（${done.length} 件）</span><b>${money(shareSum(done))}</b></div><div><span>合計</span><b>${money(shareSum(l))}</b></div></div>
      ${unset.length ? `<div class="warnbox small" style="margin-top:8px">有 ${unset.length} 件的特約商還沒設定固定金額，暫時算 0 元。請到<a href="#/settings/hospitals">員工與設定 → 轉介特約商</a>填寫，填好會自動補上。</div>` : ''}</div>
    <div class="card"><h3>各特約商</h3>${sums.length ? `<div class="tscroll"><table><tr><th>特約商</th><th class="num">件數</th><th class="num">待撥款</th><th class="num">已撥款</th><th>已回饋佣金</th></tr>
      ${sums.map(x => `<tr><td><button class="linkbtn" onclick="A.shPick('${x.id}')">${esc(x.name)}</button></td><td class="num">${x.cs.length}</td><td class="num"><b>${money(x.wait)}</b></td><td class="num">${money(x.paid)}</td><td><label class="nowrap"><input type="checkbox" ${x.left ? '' : 'checked'} ${ok ? '' : 'disabled'} onchange="A.sharePayAll('${x.id}',this.checked)"> ${x.left ? `還有 ${x.left} 件` : '全部已撥款'}</label></td></tr>`).join('')}</table></div>` : '<div class="empty">沒有符合條件的分潤</div>'}</div>
    ${l.length ? `<div class="card"><h3>每件案件</h3><div class="tscroll"><table><tr><th>結案日</th><th>特約商</th><th>案件</th><th class="num">固定分潤金額</th><th>已回饋佣金</th></tr>
      ${l.map(c => `<tr><td class="nowrap">${c.closedAt.slice(0, 10)}</td><td>${esc(hospital(c.share.hospitalId)?.name || '（已刪除）')}</td><td><a href="#/case/${c.id}">${esc(c.pet.name)}</a> <span class="muted small mono">${c.no}</span></td><td class="num">${c.share.amount == null ? '<span class="badge amber">還沒設定</span>' : money(c.share.amount)}${c.share.rate ? `<div class="small muted">舊制 ${c.share.rate}% 計算</div>` : ''}</td>
        <td class="nowrap"><label><input type="checkbox" ${c.share.paidAt ? 'checked' : ''} ${ok && c.share.amount != null ? '' : 'disabled'} onchange="A.sharePay('${c.id}',this.checked)"> ${c.share.paidAt ? `<span class="small">${c.share.paidAt.slice(0, 10)}・${esc(c.share.paidBy || '')}</span>` : '<span class="small muted">待撥款</span>'}</label></td></tr>`).join('')}</table></div></div>` : ''}
    <p class="small muted">金額在結案當下依特約商的固定金額記錄，之後調整金額或方案價格都不會改到已結案的案件。勾選只是記錄，實際匯款請另外處理。</p>`);
}
A.shSet = (k, v) => { UI.sh[k] = v; render(); };
A.shPick = id => { UI.sh.q = hospital(id)?.name || ''; render(); };
A.shMonth = m => { Object.assign(UI.sh, m ? { from: m + '-01', to: monthDates(m).at(-1) } : { from: '', to: '' }); render(); };
A.sharePay = (id, on) => {
  if (!guard('payout')) return render(); const c = getCase(id);
  if (!on && !confirm(`把「${c.pet.name}」的分潤 ${money(c.share.amount)} 改回待撥款？`)) return render();
  setSharePaid(c, on); save(); render();
};
A.sharePayAll = (hid, on) => {
  if (!guard('payout')) return render();
  const l = shareRows().filter(c => c.share.hospitalId === hid && !!c.share.paidAt !== on && c.share.amount != null), name = hospital(hid)?.name || '這家特約商';
  if (!l.length) { toast('金額還沒設定，不能標記撥款', 'alert'); return render(); }
  if (!confirm(`${name}：把目前清單裡的 ${l.length} 件、共 ${money(shareSum(l))}，${on ? '標記為已撥款' : '改回待撥款'}？`)) return render();
  l.forEach(c => setSharePaid(c, on)); save(); render(); toast(`已更新 ${l.length} 件`, 'check');
};
const csvSave = (rows, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n')], { type: 'text/csv' })); a.download = name; a.click(); };
A.exportShares = () => csvSave([['結案日', '特約商', '案件編號', '寵物', '固定分潤金額', '撥款狀態', '撥款日', '標記人'], ...shareRows().map(c => [c.closedAt.slice(0, 10), hospital(c.share.hospitalId)?.name, c.no, c.pet.name, c.share.amount ?? '', c.share.paidAt ? '已撥款' : '待撥款', c.share.paidAt?.slice(0, 10), c.share.paidBy])], `特約商分潤-${today()}.csv`);
function viewReports(tab) {
  if (tab === 'partners') return viewShares();
  const months = [...new Set(S.cases.flatMap(c => [c.createdAt.slice(0, 7), ...c.payments.map(p => p.at.slice(0, 7))]))].sort().reverse();
  if (!UI.month) { // 本月還沒有結案時，預設看上個月，避免第一眼是空報表
    const cur = today().slice(0, 7), prev = fmtDate(addDays(parseDate(cur + '-01'), -1)).slice(0, 7);
    UI.month = S.cases.some(c => c.closedAt?.startsWith(cur)) ? cur : prev;
  }
  const m = UI.month;
  const pays = S.cases.flatMap(c => c.payments.filter(p => p.at.startsWith(m)).map(p => ({ ...p, c })));
  const rev = pays.reduce((s, p) => s + p.amount, 0);
  const closed = S.cases.filter(c => c.closedAt?.startsWith(m));
  const created = S.cases.filter(c => c.createdAt.startsWith(m));
  const group = (arr, key, val) => { const g = {}; arr.forEach(x => { const k = key(x); g[k] = (g[k] || 0) + val(x); }); return Object.entries(g).sort((a, b) => b[1] - a[1]); };
  const bars = (rows, fmt = v => v, key = '') => {   // 只先看前 5 名，其餘收起來
    const max = Math.max(1, ...rows.map(r => r[1])), one = ([k, v]) => `<div class="hbar"><span>${esc(k)}</span><div class="track"><div class="fill" style="width:${v / max * 100}%"></div></div><span class="val">${fmt(v)}</span></div>`;
    const cut = rows.length > 6 ? 5 : 6, rest = rows.slice(cut);
    return rows.length ? rows.slice(0, cut).map(one).join('') + (rest.length ? `<details class="mini" ${det('bar' + key)}><summary>其他 ${rest.length} 項，共 ${fmt(rest.reduce((s, r) => s + r[1], 0))}</summary>${rest.map(one).join('')}</details>` : '') : '<div class="empty small">這個月沒有資料</div>';
  };
  const pm = monShift(m, -1), prevRev = S.cases.flatMap(c => c.payments).filter(p => p.at.startsWith(pm)).reduce((s, p) => s + p.amount, 0);
  const byMethod = group(pays.filter(p => p.amount > 0), p => p.method + (p.online ? '（線上）' : ''), p => p.amount);
  const refundSum = -pays.filter(p => p.amount < 0).reduce((s, p) => s + p.amount, 0);
  const byPlan = group(closed, c => planOf(c)?.name || '未選', () => 1);
  const bySource = group(created, c => c.source, () => 1);
  const addonRows = group(S.cases.filter(c => c.status !== 'cancelled' && c.payments.some(p => p.at.startsWith(m))).flatMap(c => c.addons), a => lineName(a), a => linePrice(a) * a.qty);
  const shc = closed.filter(c => c.share), shw = shc.filter(c => !c.share.paidAt);
  const conv = created.length ? Math.round(created.filter(c => c.status !== 'lead').length / created.length * 100) : 0;
  const avgFz = closed.length ? (closed.reduce((s, c) => s + freezerDays(c), 0) / closed.length).toFixed(1) : '—';
  return adminShell('reports', `
    <div class="page-head"><div><h1>營運報表</h1></div><span class="sp"></span>
      <select aria-label="月份" onchange="UI.month=this.value;render()">${(months.includes(m) ? months : [m, ...months]).map(x => opt(x, x.replace('-', ' 年 ') + ' 月', m)).join('')}</select>
      <button class="btn sec" onclick="A.exportCSV()">匯出 CSV</button></div>
    ${tabs('reports', '', REPORT_TABS)}
    <div class="card rhero"><div><div class="muted small">${+m.slice(5)} 月營收${m === today().slice(0, 7) ? '（到今天）' : ''}</div><div class="big">${money(rev)}</div>
        <div class="small muted">上個月整月 ${money(prevRev)}${refundSum ? `・已扣退款 ${money(refundSum)}` : ''}</div></div>
      <dl>${[['新進線', created.length + ' 件'], ['轉成案件', conv + '%'], ['結案', closed.length + ' 件'], ['平均冰存', avgFz === '—' ? avgFz : avgFz + ' 天']].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></div>
    <div class="grid g2">
      <div class="card"><h3>飼主從哪裡來</h3>${bars(bySource, v => v + ' 件', 's')}</div>
      <div class="card"><h3>結案的方案</h3>${bars(byPlan, v => v + ' 件', 'p')}</div>
      <div class="card"><h3>加購品銷售</h3>${bars(addonRows, money, 'a')}</div>
      <div class="card"><h3>收款方式</h3>${bars(byMethod, money, 'm')}</div>
    </div>
    <div class="card"><h3>這個月結案的特約商分潤 <span class="sp"></span><b>${money(shareSum(shc))}</b></h3>
      <div class="row"><span class="small muted">${shc.length ? `${shc.length} 件，其中待撥款 ${shw.length} 件、${money(shareSum(shw))}` : '這個月沒有分潤'}</span><span class="sp"></span><button class="btn sec sm" onclick="A.shMonth('${m}');location.hash='#/reports/partners'">對帳與撥款</button></div></div>
    <p class="small muted">營收以收款日計算，結案與分潤以結案日計算。</p>`);
}

/* ---------- 班表與設定 ---------- */
function viewSettings(tab) {
  const bk = LIVE && isAdmin(actor());   // 備份只有正式版的店長和管理員看得到
  if (!['hospitals', 'places', 'perms', ...(bk ? ['backup'] : [])].includes(tab)) tab = '';
  if (tab === 'backup') setTimeout(liveBackup);
  const srow = (s, i) => `<tr class="${isActive(s) ? '' : 'off'}"><td><input class="strong" value="${esc(s.name)}" aria-label="姓名" style="width:110px" onchange="S.staff[${i}].name=this.value;save();render()">${s.leftAt ? isActive(s) ? ` <span class="badge amber">${s.leftAt.slice(5)} 起離職</span>` : ` <span class="badge">${s.leftAt} 離職</span>` : ''}</td>
        <td><select aria-label="職務" onchange="A.setRole(${i},this.value)">${ROLES.map(r => opt(r, r, s.role)).join('')}</select></td>
        ${LIVE ? `<td class="nowrap">${liveStaffLine(s)}</td>` : ''}<td class="nowrap" style="text-align:right">${s.leftAt ? `<button class="btn sec sm" onclick="A.staffBack('${s.id}')">恢復在職</button>` : `<button class="linkbtn" onclick="A.staffLeave('${s.id}')">離職停用</button>`}</td></tr>`;
  const idx = S.staff.map((s, i) => [s, i]), act = idx.filter(([s]) => isActive(s)), left = idx.filter(([s]) => !isActive(s));
  const body = {
    '': () => `<div class="card"><h3>在職 ${act.length} 人<span class="sp"></span><button class="btn sec sm" onclick="A.addStaff()">＋ 新增員工</button></h3>
      <table class="quiet"><tr><th>姓名</th><th>職務</th>${LIVE ? '<th>LINE</th>' : ''}<th></th></tr>${act.map(([s, i]) => srow(s, i)).join('')}</table>
      ${left.length ? `<details class="mini" ${det('left')}><summary>已離職 ${left.length} 人</summary><table class="quiet">${left.map(([s, i]) => srow(s, i)).join('')}</table></details>` : ''}</div>`,
    hospitals: () => `<div class="card"><h3>轉介特約商與分潤 <span class="sp"></span><button class="btn sec sm" onclick="A.addPartner()">＋ 新增特約商</button></h3>
        ${S.hospitals.length ? `<table class="quiet"><tr><th>特約商</th><th class="num">每件固定金額（NT$）</th><th class="num">累計轉介</th></tr>
        ${S.hospitals.map((h, i) => `<tr><td><input class="strong" value="${esc(h.name)}" aria-label="特約商名稱" onchange="A.partnerName(${i},this.value)"></td><td class="num"><input type="number" min="0" step="1" value="${h.fee ?? ''}" placeholder="請填" aria-label="每件固定金額" style="width:100px" onchange="A.partnerFee(${i},this.value)">${h.fee == null ? `<div class="small amber-t">還沒設定${h.share ? `，原本是 ${h.share}%` : ''}</div>` : ''}</td><td class="num">${S.cases.filter(c => c.hospitalId === h.id).length} 件</td></tr>`).join('')}</table>` : '<div class="empty">還沒有特約商</div>'}
        <p class="small muted" style="margin-bottom:0">結案時依這裡的金額記錄，跟方案價格無關。之後改金額，不會改到已結案的案件。對帳與撥款在<a href="#/reports/partners">營運報表</a>。</p></div>`,
    places: () => `<div class="card"><h3>機台與禮廳<span class="sp"></span><button class="btn sec sm" onclick="S.resources.push({id:'m'+uid(),name:'水化機 新',type:'machine'});save();render()">＋ 水化機</button><button class="btn sec sm" onclick="S.resources.push({id:'h'+uid(),name:'禮廳 新',type:'hall'});save();render()">＋ 禮廳</button></h3>
        <table class="quiet">${S.resources.map((r, i) => `<tr><td>${ico(r.type === 'machine' ? 'drop' : 'candle')} <input class="strong" value="${esc(r.name)}" aria-label="名稱" onchange="S.resources[${i}].name=this.value;save()"></td><td class="muted">${r.type === 'machine' ? '水化機' : '禮廳'}</td></tr>`).join('')}</table></div>
      <div class="card"><h3>${ico('snow')} 冰櫃</h3><label class="row">總格數 <input type="number" min="1" value="${S.freezerSlots}" style="width:70px" onchange="A.setFreezerSlots(this.value)"><span class="muted small">目前使用 ${S.freezerSlots - freeFreezerSlots().length} 格</span></label></div>`,
    backup: () => '<div id="bkBox"><div class="card muted">讀取中…</div></div>',
    perms: () => `<div class="card"><div class="tscroll"><table class="permt"><tr><th>操作</th><th>可以操作的職務</th></tr>${Object.entries(PERMS).map(([k, p]) => `<tr><td>${p.name}</td><td><div class="permchips">${ROLES.map(r => `<label class="${mayRole(r, k) ? 'on' : ''}" ${r === '店長' ? 'title="店長固定有全部權限"' : ''}><input type="checkbox" ${mayRole(r, k) ? 'checked' : ''} ${r === '店長' ? 'disabled' : ''} onchange="A.setPerm('${k}','${r}',this.checked)"> ${r}</label>`).join('')}</div></td></tr>`).join('')}</table></div>
      <ul class="small muted" style="margin:8px 0 0;padding-left:18px"><li>勾選後馬上生效。店長固定有全部權限；只有店長和管理員可以改這一頁。</li><li>店長和管理員可以代替負責人完成每個步驟，操作紀錄會寫實際操作的人，並註明原負責人。</li><li>推進案件、派工、上傳照片、打卡、劃休，所有員工都可以做。</li>${LIVE ? '' : '<li>原型用右上角「登入身分」切換；正式版每個人用自己的帳號登入。</li>'}</ul></div>`,
  }[tab]();
  return adminShell('settings', `
    <div class="page-head"><div><h1>員工與設定</h1></div></div>
    ${tabs('settings', tab, [['', '員工'], ['hospitals', '轉介特約商'], ['places', '場地與冰櫃'], ['perms', '權限'], ...(bk ? [['backup', '備份']] : [])])}
    ${tab === 'perms' ? isAdmin(actor()) ? '' : `<div class="infobox">${ico('lock')} 只有店長和管理員可以調整權限</div>` : roBanner('staff', `這頁只能檢視。${permNote('staff')}`)}
    <fieldset class="plain" ${(tab === 'perms' ? isAdmin(actor()) : can('staff')) ? '' : 'disabled'}>${body}</fieldset>`);
}
A.setRole = (i, v) => {
  if (!guard('staff')) return render();
  const st = S.staff[i];
  if ((isAdmin(st) || ADMIN_ROLES.includes(v)) && !isAdmin(actor())) { toast('只有店長和管理員可以設定這兩個職務', 'alert'); return render(); }
  if (st.role === '店長' && v !== '店長' && S.staff.filter(s => s.role === '店長' && !s.leftAt).length <= 1) { toast('至少要保留一位店長', 'alert'); return render(); }
  st.role = v; save(); render();
};
A.setPerm = (k, r, on) => {
  if (!isAdmin(actor()) || r === '店長') { toast('只有店長和管理員可以調整權限', 'lock'); return render(); }
  const l = new Set(permRoles(k)); on ? l.add(r) : l.delete(r); l.add('店長');
  S.perms[k] = ROLES.filter(x => l.has(x)); save(); render(); toast(`${r}${on ? '可以' : '不能再'}操作「${PERMS[k].name}」`, 'check');
};
A.addPartner = () => { if (!guard('staff')) return; S.hospitals.push({ id: 'hp' + uid(), name: '新特約商', fee: null }); save(); render(); };
A.partnerName = (i, v) => { if (!guard('staff') || !v.trim()) return render(); S.hospitals[i].name = v.trim(); save(); render(); };
A.partnerFee = (i, v) => { if (!guard('staff')) return render(); if (v !== '' && !(+v >= 0)) { toast('金額不能是負數', 'alert'); return render(); } const n = setFee(S.hospitals[i], v === '' ? null : +v); save(); render(); if (n) toast(`已補上 ${n} 件還沒設定金額的分潤`, 'check'); };
A.setFreezerSlots = v => {
  if (!guard('staff')) return render();
  const used = S.cases.filter(x => x.freezer?.inAt && !x.freezer.outAt).map(x => x.freezer.slot), max = Math.max(0, ...used);
  if (!(+v >= 1)) { toast('冰櫃格數至少 1 格'); return render(); }
  if (+v < max) { toast(`冰櫃 ${pad(max)} 號還有遺體安置中，格數不能少於 ${max}`, 'alert'); return render(); }
  S.freezerSlots = +v; save(); render();
};
A.staffLeave = sid => {
  if (!guard('staff')) return;
  const st = staff(sid);
  if (sid === actor().id) return toast('不能停用自己的帳號，請由另一位店長或管理員操作', 'alert');
  if (isAdmin(st) && !isAdmin(actor())) return toast('只有店長和管理員可以停用管理職', 'alert');
  if (st.role === '店長' && S.staff.filter(s => s.role === '店長' && !s.leftAt).length <= 1) return toast('至少要保留一位店長', 'alert');
  openModal(`<h2>${ico('userx')} ${esc(st.name)} 離職停用</h2>
    <label class="fld"><span>最後上班日</span><input type="date" id="leaveLast" value="${today()}" min="${today()}" onchange="A.staffLeavePreview('${sid}')"></label>
    <div id="leavePrev" style="margin-top:10px"></div>
    <p class="small muted">隔天起不再排班、派工與排夜間待命，也不會再收到通知。過去的打卡、案件紀錄都會保留。</p>
    <div class="row end"><button class="btn ghost" onclick="closeModal()">取消</button><button class="btn danger" onclick="A.staffLeaveSave('${sid}')">確定停用</button></div>`);
  A.staffLeavePreview(sid);
};
const leaveStart = () => fmtDate(addDays(parseDate($('#leaveLast').value || today()), 1));
A.staffLeavePreview = sid => {
  const im = staffLeaveImpact(sid, leaveStart());
  $('#leavePrev').innerHTML = `<div class="${im.jobs.length || im.oncall.length || im.owned.length ? 'warnbox' : 'infobox'}">停用後會自動轉給其他人：
    <ul style="margin:4px 0 0;padding-left:20px"><li>${im.jobs.length} 個派工${im.jobs.length ? `（${im.jobs.slice(0, 4).map(e => `${e.c.pet.name}・${EV_LABEL[e.kind]}`).join('、')}${im.jobs.length > 4 ? '…' : ''}）` : ''}</li>
    <li>${im.oncall.length} 晚夜間待命</li><li>負責 ${im.owned.length} 件案件</li><li>${im.tasks} 則還沒回覆的任務會關閉</li></ul></div>`;
};
A.staffLeaveSave = sid => {
  if (!guard('staff')) return;
  const st = staff(sid), last = $('#leaveLast').value;
  if (!last || last < today()) return toast('最後上班日不能早於今天');
  const r = deactivateStaff(sid, leaveStart());
  save(); closeModal(); render();
  toast(`${st.name} 已設定離職：轉出 ${r.done.length} 項${r.fail.length ? `，${r.fail.length} 項沒有人可以接，已通知店長` : ''}`, r.fail.length ? 'alert' : 'check');
};
A.staffBack = sid => {
  if (!guard('staff')) return;
  const st = staff(sid);
  if (!confirm(`恢復 ${st.name} 在職？\n之前轉給別人的工作不會自動轉回，請到「排班與出勤」重新排班。`)) return;
  reactivateStaff(sid); save(); render(); toast(`${st.name} 已恢復在職`);
};
A.addStaff = () => { if (!guard('staff')) return; const st = { id: 'u' + uid(), name: '新員工', role: '司機', days: [1, 2, 3, 4, 5] }; S.staff.push(st); const m = monthOf(today()); [m, monShift(m, 1)].forEach(mm => monthDates(mm).forEach(d => { (S.roster[st.id] ??= {})[d] = rosterCode(st, d) === '班' ? '早' : '休'; })); save(); render(); };

/* ---------- 員工 LINE 通知（模擬手機收件匣＋排程） ---------- */
function viewLine(sel) {
  sel = !LIVE && sel && staff(sel) ? sel : S.actorId;
  const st = staff(sel), tab = LIVE ? 'app' : UI.lineTab || 'line';
  const oncallNow = !!openCallout(sel) || isOncall(sel, today()) || (new Date().getHours() < 8 && isOncall(sel, dayOffset(-1)));
  const list = S.staff.filter(s => isActive(s) || s.id === sel).map(s => ({ s, un: staffUnread(s.id), pend: S.staffMsgs.filter(m => m.to === s.id && pendingAck(m)).length }));
  const shown = S.staffMsgs.filter(m => m.to === sel && (tab === 'line' ? m.via !== 'app' : inInbox(m))).sort((a, b) => a.at.localeCompare(b.at));
  let changed = false;
  shown.forEach(m => { if (!m.readAt) { m.readAt = nowDT(); changed = true; } });
  if (changed) save();
  const stats = LIVE ? null : monthlyPushStats();
  const vol = UI.vol || 60, scen = costScenarios(vol);
  const link = t => esc(t).replace(/https?:\/\/\S+/g, u => `<a href="${u}" target="_blank" rel="noopener">${u.length > 40 ? u.slice(0, 40) + '…' : u}</a>`);
  const btn = (m, a) => {
    const c = m.caseId && getCase(m.caseId);
    if (a === 'open') return c ? `<a class="lbtn" href="#/case/${c.id}">開啟案件</a>` : '';
    if (a === 'roster') return `<a class="lbtn" href="#/roster">到排班與出勤處理</a>`;
    if (a === 'inbox') return tab === 'line' ? `<button class="lbtn" onclick="UI.lineTab='app';render()">開啟系統收件匣</button>` : '';
    if (a === 'ack') return m.ackAt || m.voidAt ? '' : `<button class="lbtn" onclick="A.lineAck('${m.id}')">收到</button>`;
    const q = QUICK[a]; if (!q || !c) return '';
    return q.ok(c) ? `<button class="lbtn primary" onclick="A.lineQuick('${m.id}','${a}')">${ico('check')} ${q.label}</button>` : `<button class="lbtn" disabled>${q.label}・已完成</button>`;
  };
  const card = m => m.kind === 'me' ? `<div class="lmsg me">${esc(m.title)}<div class="lw">${hm(m.at)}</div></div>`
    : `<div class="lmsg k-${m.kind}"><div class="lt">${ico(NOTIFY_ICON[m.kind])} ${NOTIFY_KIND[m.kind]}<span class="sp"></span><span class="via v-${m.via}">${tab === 'line' ? VIA_LABEL[m.via] : m.via === 'line' ? '已推 LINE' : '僅系統'}</span></div><div class="lh">${esc(m.title)}</div>${m.body ? `<div class="lb">${link(m.body)}</div>` : ''}
    <div class="lbtns">${m.actions.map(a => btn(m, a)).join('')}</div>
    <div class="lw">${nice(m.at).slice(5)}${m.needAck ? (m.ackAt ? `・已回覆收到 ${hm(m.ackAt)}` : m.voidAt ? '・案件已取消，不用回覆' : '・<b>尚未回覆</b>') : ''}${m.nudgedAt ? '・已用 LINE 催促' : ''}${m.escalatedAt ? '・已上報店長' : ''}</div></div>`;
  if (LIVE) return liveInbox([...shown].reverse().map(card).join(''));
  const planTxt = n => { const p = planFor(n); return `${p.name}（${p.fee ? 'NT$' + p.fee.toLocaleString() : '免費'}）`; };
  return adminShell('line', `
    <div class="page-head"><div><h1>員工 LINE 通知</h1><div class="muted">員工與飼主分開兩個 LINE 官方帳號。員工帳號只推緊急訊息，其他通知留在系統收件匣；任務超過 ${S.escalateMin} 分鐘沒按「收到」，先用 LINE 催本人，再沒回應就上報店長</div></div></div>
    <div class="line-wrap">
      <div class="card staff-list"><h3>員工</h3>${list.map(x => `<a href="#/line/${x.s.id}" class="${x.s.id === sel ? 'on' : ''}"><span>${esc(x.s.name)}<span class="muted small">　${x.s.role}</span></span><span class="sp"></span>${x.un ? `<span class="badge red">${x.un} 未讀</span>` : ''}${x.pend ? `<span class="badge amber">${x.pend} 待回覆</span>` : ''}</a>`).join('')}</div>
      <div class="phone"><div class="ph-head"><div><b>${tab === 'line' ? OA_NAME.staff : '安息水化營運系統'}</b><div class="small">${tab === 'line' ? 'LINE 官方帳號（員工專用）' : '系統收件匣（手機網頁）'}・${esc(st.name)} 的手機</div></div></div>
        <div class="ph-tabs"><button class="${tab === 'line' ? 'on' : ''}" onclick="UI.lineTab='line';render()">LINE</button><button class="${tab === 'app' ? 'on' : ''}" onclick="UI.lineTab='app';render()">系統收件匣</button></div>
        <div class="ph-body" id="phBody">${shown.map(card).join('') || '<div class="empty small">還沒有訊息</div>'}</div>
        ${tab === 'line' ? `<div class="ph-input"><div class="richmenu ${oncallNow ? 'c4' : ''}"><button onclick="A.linePunch('${sel}','in')">${ico('login')}<span>上班打卡</span></button><button onclick="A.linePunch('${sel}','out')">${ico('logout')}<span>下班打卡</span></button><button onclick="A.lineLeave('${sel}')">${ico('beach')}<span>劃休</span></button>${oncallNow ? `<button class="oc" onclick="A.lineCallout('${sel}')">${ico('moon')}<span>${openCallout(sel) ? '待命結束' : '待命出勤'}</span></button>` : ''}</div>
          <div class="row small where">${ico('mappin')} 模擬位置 <select onchange="UI.where=this.value">${[['store', '在店裡'], ['away', '外出（距店 3.2 公里）']].map(([v, l]) => opt(v, l, UI.where || 'store')).join('')}</select></div><div class="chips">${QUERIES.map(q => `<button onclick="A.lineAsk('${sel}','${q}')">${q}</button>`).join('')}</div>
          <form onsubmit="A.lineAsk('${sel}',this.q.value);return false"><input name="q" placeholder="傳訊息給員工帳號…" autocomplete="off"><button class="btn sm">傳送</button></form></div>` : ''}</div>
      <div>
        <div class="card"><h3>${ico('clock')} 自動排程（模擬後端 cron）</h3>
          <table><tr><th>排程</th><th>頻率</th><th>上次執行</th><th></th></tr>
          ${Object.entries(JOBS).map(([k, j]) => `<tr><td>${j.name}</td><td class="small">${j.when}</td><td class="small">${S.jobs[k] ? `${nice(S.jobs[k].at).slice(5)}<br>產生 ${S.jobs[k].n} 則` : '—'}</td><td><button class="btn sec sm" onclick="A.runJob('${k}')">立即執行</button></td></tr>`).join('')}</table>
          <p class="small muted">開著這個頁面時，每分鐘會自動跑「提醒／逾期／催促」；「明日行程」只在 20:00 之後自動產生。同一件事不會重複通知。</p>
          <div class="row"><span class="small">未確認門檻</span><select onchange="S.escalateMin=+this.value;save();render()">${[30, 15, 5, 1].map(v => opt(v, v + ' 分鐘' + (v === 1 ? '（示範用）' : ''), S.escalateMin)).join('')}</select></div>
        </div>
        <div class="card"><h3>${ico('chart')} 兩個官方帳號的費用</h3>
          <table><tr><th>帳號</th><th class="num">本月已推</th><th class="num">整月約</th><th>建議方案</th></tr>
            <tr><td>員工帳號<div class="small muted">另有 ${stats.staffFree} 則留在系統或用回覆，免費</div></td><td class="num">${stats.staffPush}</td><td class="num">${stats.staff}</td><td>${planTxt(stats.staff)}</td></tr>
            <tr><td>飼主帳號</td><td class="num">${stats.ownerPush}</td><td class="num">${stats.owner}</td><td>${planTxt(stats.owner)}</td></tr></table>
          <h4 style="margin:14px 0 6px">依案量試算</h4>
          <div class="row"><span class="small">每月案量</span><input type="number" min="1" value="${vol}" style="width:80px" onchange="UI.vol=Math.max(1,+this.value||60);render()"><span class="small muted">案</span></div>
          <table style="margin-top:6px"><tr><th>做法</th><th class="num">每月則數</th><th class="num">月費（未稅）</th></tr>
            ${scen.map((s, i) => `<tr class="${i === 0 ? 'cur' : ''}"><td>${s.name}</td><td class="num small">${s.acc.map(a => `${a.l} ${a.n.toLocaleString()}<br>${planTxt(a.n)}`).join('<br>')}</td><td class="num"><b>NT$${s.fee.toLocaleString()}</b></td></tr>`).join('')}</table>
          <p class="small muted">假設：飼主每案約 8 則；員工緊急推播每案約 1.8 則（當天接體、非 LINE 來源的新諮詢、催促）加每日異常彙整約 60 則；全部推 LINE 時每案約 14 則加每人每晚一則明日行程。只算推播，回覆不計。費率為 2026-11-01 起的台灣方案；高用量超過 6,000 則另計。</p>
        </div>
        <div class="card"><h3>${ico('settings')} 帳號設定重點</h3>
          <ul class="small" style="margin:0;padding-left:18px;line-height:1.8">
            <li><b>${OA_NAME.owner}</b>（飼主帳號）：對外，申請認證；客服用官方帳號管理 App 回覆飼主</li>
            <li><b>${OA_NAME.staff}</b>（員工帳號）：內部，不需認證；員工加好友後在系統綁定身分</li>
            <li>兩個帳號要建在<b>同一個 Provider</b> 底下，同一位員工在兩邊的 userId 才會一樣</li>
            <li>員工的工作行程也會同步到手機行事曆（下方），開工前 1 小時由手機提醒，不佔 LINE 額度</li>
          </ul>
        </div>
        <div class="card"><h3>${ico('calendar')} 個人行事曆</h3>
          <p class="small muted">每個派工都會同步到員工手機的行事曆，開始前 1 小時跳提醒。正式版提供每人專屬的訂閱網址，加入一次之後自動更新；原型先用下載檔示範。</p>
          <button class="btn sec" onclick="A.ics('${sel}')">下載 ${esc(st.name)} 的行事曆（.ics）</button>
        </div>
      </div>
    </div>`);
}
A.lineAsk = (sid, q) => { if (!q || !q.trim()) return; staffQuery(sid, q); save(); render(); };
A.lineAck = mid => { ackMsg(S.staffMsgs.find(x => x.id === mid), LIVE ? '系統' : 'LINE'); save(); render(); };
A.lineQuick = (mid, a) => { const m = S.staffMsgs.find(x => x.id === mid); if (!quickMsg(m, a)) return; save(); render(); toast(`${staffName(m.to)}：${QUICK[a].label}（已回寫系統）`); };
A.runJob = k => { const n = runJob(k); save(); render(); toast(`${JOBS[k].name}：發出 ${n} 則`); };
A.ics = id => {
  const { text, count } = icsFor(id);
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/calendar' })); a.download = `${staff(id).name}-工作行程.ics`; a.click();
  toast(`已匯出 ${count} 個行程`);
};

/* ---------- 排班與出勤（月曆輪休＋LINE 打卡） ---------- */
/* 三件不同的事分三個分頁：今天誰在、這個月怎麼排、月底結算。
   店長以外的人只需要自己的班表與出勤，所以沒有「今天出勤」，統計也只看自己的。 */
const shCls = code => `sh-${code}${S.shifts[code] && !['早', '晚'].includes(code) ? ' sh-x' : ''}`;
const shBadge = code => `<span class="sh ${shCls(code)}">${code === '班' ? '固' : code}</span>`;
function viewRoster(tab) {
  const boss = isBoss();
  if (boss ? !['plan', 'stats', 'shifts'].includes(tab) : tab !== 'stats') tab = boss ? '' : 'plan';
  const d0 = today(), m = UI.rosterMonth || monthOf(d0);
  const pend = S.leaveReqs.filter(r => r.status === 'pending').sort((a, b) => a.date.localeCompare(b.date));
  const todo = boss ? punchTodo(monthOf(d0)).filter(t => t.date < d0) : [];
  const ocPend = Object.entries(S.oncallPending || {}).filter(([k, from]) => k.slice(0, 10) >= d0 && oncallOf(k.slice(0, 10), k.slice(11)) !== from);
  const x = { boss, d0, m, dates: monthDates(m), pend, todo, ocPend };
  const nav = `<div class="row mnav"><button class="btn sec sm" aria-label="上個月" onclick="UI.rosterMonth=monShift('${m}',-1);render()">${ico('left')}</button><b>${m.replace('-', ' 年 ')} 月</b><button class="btn sec sm" aria-label="下個月" onclick="UI.rosterMonth=monShift('${m}',1);render()">${ico('right')}</button></div>`;
  return adminShell('roster', `
    <div class="page-head"><div><h1>排班與出勤</h1></div><span class="sp"></span>${tab && tab !== 'shifts' ? nav : ''}</div>
    ${tabs('roster', tab, boss ? [['', '今天出勤', pend.length + todo.length], ['plan', '班表'], ['stats', '月統計'], ['shifts', '班別設定']] : [['plan', '班表'], ['stats', '我的出勤']])}
    ${tab === 'plan' ? rosterPlan(x) : tab === 'stats' ? rosterStats(x) : tab === 'shifts' ? rosterShifts() : rosterToday(x)}`);
}
/* ---- 班別設定 ---- */
function rosterShifts() {
  const tm = (code, role, t) => `<input type="time" value="${t.start}" aria-label="上班時間" onchange="A.shiftTime('${code}','${role}','start',this.value)"> – <input type="time" value="${t.end}" aria-label="下班時間" onchange="A.shiftTime('${code}','${role}','end',this.value)">`;
  const used = code => Object.values(S.roster).some(d => Object.values(d).includes(code));
  const one = ([code, x]) => {
    const v = x.vers.at(-1), by = Object.entries(v.by || {}), rest = ROLES.filter(r => !v.by?.[r]), fixed = ['早', '晚'].includes(code);
    return `<div class="sub ${x.off ? 'shoff' : ''}"><h4>${shBadge(code)} <input class="strong" value="${esc(x.name)}" aria-label="班別名稱" style="width:120px" onchange="A.shiftName('${code}',this.value)"><span class="sp"></span>${fixed ? '' : x.off ? `<button class="linkbtn" onclick="A.shiftOff('${code}',false)">重新啟用</button>` : `<button class="linkbtn" onclick="A.shiftOff('${code}',true)">${used(code) ? '停用' : '刪除'}</button>`}</h4>
      <div class="shrow"><span>一般</span>${tm(code, '', v)}</div>
      ${by.map(([r, t]) => `<div class="shrow"><span>${r}</span>${tm(code, r, t)}<button class="linkbtn" onclick="A.shiftRole('${code}','${r}',false)">改回一般時間</button></div>`).join('')}
      ${rest.length ? `<div class="shrow"><select aria-label="依職務設定不同時間" onchange="if(this.value)A.shiftRole('${code}',this.value,true)"><option value="">＋ 某個職務時間不同…</option>${rest.map(r => opt(r, r)).join('')}</select></div>` : ''}</div>`;
  };
  return `<div class="cols"><div class="card"><h3>${ico('clock')} 班別</h3>${Object.entries(S.shifts).sort((p, q) => !!p[1].off - !!q[1].off).map(one).join('')}</div>
    <div><div class="card"><h3>＋ 新增班別</h3><div class="form-grid"><label class="fld"><span>代號（一個字）</span><input id="nsCode" maxlength="1" placeholder="中"></label><label class="fld"><span>名稱</span><input id="nsName" maxlength="10" placeholder="中班"></label><label class="fld"><span>上班</span><input type="time" id="nsStart" value="10:00"></label><label class="fld"><span>下班</span><input type="time" id="nsEnd" value="19:00"></label></div>
      <div class="row end" style="margin-top:8px"><button class="btn" onclick="A.shiftAdd()">新增</button></div></div>
      <div class="card small muted"><ul style="margin:0;padding-left:18px"><li>改時間從今天開始算，之前的遲到、工時和加班都不會變。</li><li>自動排班只用早班和晚班；其他班別請到「班表」按「編輯班表」點選。</li><li>改時間後如果有派工落在班外，會列在「班表」的需要確認。</li><li>跨午夜的時段請用夜間待命（${ONCALL_HOURS}）。</li></ul></div></div></div>`;
}
A.shiftTime = (code, role, k, v) => {
  if (!guard('roster')) return render();
  const cur = S.shifts[code].vers.at(-1), t = { ...(role ? cur.by[role] : { start: cur.start, end: cur.end }), [k]: v }, err = t.start < t.end && v ? setShiftTime(code, role, t) : '下班時間要晚於上班時間（跨午夜請用夜間待命）';
  if (err) toast(err, 'alert'); else { save(); toast('已更新，從今天開始算', 'check'); } render();
};
A.shiftRole = (code, role, on) => { if (!guard('roster')) return render(); const v = S.shifts[code].vers.at(-1); setShiftTime(code, role, on ? { start: v.start, end: v.end } : null); save(); render(); };
A.shiftName = (code, v) => { if (!guard('roster') || !v.trim()) return render(); S.shifts[code].name = v.trim(); save(); render(); };
A.shiftAdd = () => { if (!guard('roster')) return; const err = addShift($('#nsCode').value, $('#nsName').value, $('#nsStart').value, $('#nsEnd').value); if (err) return toast(err, 'alert'); save(); render(); toast('已新增班別，可以在編輯班表時使用', 'check'); };
A.shiftOff = (code, off) => {
  if (!guard('roster')) return; const d0 = today();
  if (off) {
    const n = Object.values(S.roster).reduce((s, d) => s + Object.entries(d).filter(([k, c]) => c === code && k >= d0).length, 0);
    if (n) return toast(`今天之後還有 ${n} 格排這個班，請先到班表改掉`, 'alert');
    if (!Object.values(S.roster).some(d => Object.values(d).includes(code))) { if (!confirm(`刪除班別「${S.shifts[code].name}」？`)) return; delete S.shifts[code]; save(); return render(); }
  }
  S.shifts[code].off = off; save(); render();
};
/* ---- 今天出勤（店長） ---- */
function rosterToday({ d0, pend, todo, ocPend }) {
  const ad = UI.attDate && UI.attDate < d0 ? UI.attDate : d0, isToday = ad === d0;
  const bad = ['未打卡', '缺下班卡', '位置異常'];
  const state = (a, st) => {
    const b = [], sh = shiftDef(a.code, st.role, ad);
    if (a.flags.includes('未打卡')) b.push('<span class="badge red">未打卡</span>');
    if (a.late) b.push(`<span class="badge amber">遲到 ${a.late} 分</span>`);
    a.flags.filter(f => !['未打卡', '已更正'].includes(f)).forEach(f => b.push(`<span class="badge amber">${f}</span>`));
    const t = [a.out ? `已下班 ${(a.worked / 60).toFixed(1)} 小時` : a.in ? '上班中' : !sh.work ? sh.name : a.flags.includes('未打卡') ? '' : '還沒到上班時間', a.ot ? `加班 ${(a.ot / 60).toFixed(1)} 小時` : '', a.oncall ? (isToday ? '今晚待命' : '當晚待命') : ''].filter(Boolean).join('・');
    return `${b.join(' ')} <span class="muted small">${t}</span>${a.fixes.length ? ` <span class="fixmark" title="${esc(a.fixes.map(fixText).join('\n'))}">已更正</span>` : ''}`;
  };
  const all = S.staff.filter(st => isActive(st, ad)).map(st => { const a = attendanceOf(st.id, ad); a.date = ad; return { st, a, bad: a.flags.some(f => bad.includes(f)) }; });
  const off = all.filter(r => !isWork(r.a.code) && !r.a.in && !r.bad), on = all.filter(r => !off.includes(r)).sort((p, q) => q.bad - p.bad || !!q.a.late - !!p.a.late);
  const row = ({ st, a, bad }) => `<tr><td><b>${esc(st.name)}</b> <span class="muted small">${st.role}</span></td><td class="nowrap">${shBadge(a.code)} <span class="small muted">${(sh => sh.start ? sh.start + '–' + sh.end : '')(shiftDef(a.code, st.role, ad))}</span></td><td class="nowrap mono">${a.in || a.out ? `${a.in ? hm(a.in) : '？'} – ${a.out ? hm(a.out) : ''}` : ''}</td><td>${state(a, st)}</td>
    <td class="nowrap" style="text-align:right"><button class="${bad ? 'btn sec sm' : 'linkbtn'}" onclick="A.fixPunch('${st.id}','${ad}')">${bad ? '處理' : '修改'}</button></td></tr>`;
  const todoRow = t => `<div class="arow"><span class="dot amber"></span><b>${esc(staffName(t.sid))}</b><span class="t">${t.date.slice(5)} ${t.flags.join('、')}</span><button class="btn sec sm" onclick="A.fixPunch('${t.sid}','${t.date}')">補登</button></div>`;
  const n = pend.length + todo.length + (ocPend.length ? 1 : 0), iss = rosterIssues(monthOf(d0)).length;
  return `<div class="cols">
    <div class="card"><h3>${ico('usercheck')} ${isToday ? '今天' : ad} <span class="muted small" style="font-weight:400">${dowLabel(ad)}・排班 ${all.filter(r => isWork(r.a.code)).length} 人</span><span class="sp"></span>${isToday ? '' : `<button class="linkbtn" onclick="UI.attDate=null;render()">回到今天</button>`}<input type="date" class="attdate" aria-label="看其他日期" value="${ad}" max="${d0}" onchange="UI.attDate=this.value;render()"></h3>
      ${on.length ? `<table class="att">${on.map(row).join('')}</table>` : '<div class="empty">這天沒有人上班</div>'}
      ${off.length ? `<details class="mini" ${det('attoff')}><summary>休假 ${off.length} 人：${off.map(r => esc(r.st.name)).join('、')}</summary><table class="att">${off.map(row).join('')}</table></details>` : ''}
      <div class="small muted" style="margin-top:8px">${ico('moon')} ${isToday ? '今晚' : '當晚'}待命：${S.oncallRoles.map(r => `${r} ${esc(staffName(oncallOf(ad, r))) || '<b class="red">還沒排</b>'}`).join('・') || '—'}</div></div>
    <div class="card"><h3>${ico('alert')} 等你處理 <span class="badge">${n}</span></h3>
      ${pend.map(r => { const im = leaveImpact(r); return `<div class="arow lv"><span class="dot ${im.short ? 'red' : 'amber'}"></span><div class="t"><b>${esc(staffName(r.staffId))}</b> 想休 ${r.date.slice(5)} ${dowLabel(r.date)}（${SHIFTS[r.type].name}）${r.note ? `<div class="small muted">${esc(r.note)}</div>` : ''}
        ${im.short ? `<div class="small red">核准後當天${staff(r.staffId).role}只剩 ${im.left} 人</div>` : ''}${im.jobs ? `<div class="small muted">當天 ${im.jobs} 個派工會自動改派</div>` : ''}
        <div class="row" style="margin-top:6px"><button class="btn sm" onclick="A.leaveDecide('${r.id}',true)">核准</button><button class="btn sec sm" onclick="A.leaveDecide('${r.id}',false)">退回</button></div></div></div>`; }).join('')}
      ${ocPend.length ? `<div class="arow"><span class="dot amber"></span><span class="t">夜間待命改了 ${ocPend.length} 天，還沒通知當事人</span><button class="btn sec sm" onclick="A.oncallNotify()">通知</button></div>` : ''}
      ${todo.slice(0, 4).map(todoRow).join('')}
      ${todo.length > 4 ? `<details class="mini" ${det('attodo')}><summary>還有 ${todo.length - 4} 筆打卡要補登</summary>${todo.slice(4).map(todoRow).join('')}</details>` : ''}
      ${n ? '' : '<div class="empty">目前沒有要處理的事</div>'}
      ${iss ? `<div class="small" style="margin-top:8px"><a href="#/roster/plan">班表有 ${iss} 項需要確認</a></div>` : ''}</div></div>`;
}
/* ---- 班表 ---- */
function rosterPlan({ boss, d0, m, dates, ocPend }) {
  const edit = boss && UI.rosterEdit, brush = UI.brush || '休', iss = rosterIssues(m), me = actor();
  const cellBad = new Set(iss.filter(x => x.sid).map(x => x.sid + '|' + x.date));
  const coverOf = (role, d) => S.staff.filter(s => s.role === role && isDay(rosterCode(s, d))).length;
  const short = role => dates.some(d => coverOf(role, d) < (S.minCover[role] || 0));
  const pst = d => d < d0 ? 'pst' : '';
  const next = Array.from({ length: 14 }, (_, i) => dayOffset(i)), reqs = S.leaveReqs.filter(r => r.staffId === me.id && r.date >= d0).sort((a, b) => a.date.localeCompare(b.date));
  const mine = boss ? '' : `<div class="card"><h3>${ico('calday')} 我接下來兩週</h3>
      <div class="myweek">${next.map(d => { const c = rosterCode(me, d), w = isWork(c); return `<div class="${w ? '' : 'rest'} ${d === d0 ? 'today' : ''}"><span>${d === d0 ? '今天' : d.slice(5)}<br>${dowLabel(d)}</span><b>${w ? shiftDef(c, me.role, d).start : SHIFTS[c].name.slice(0, 2)}</b>${isOncall(me.id, d) ? `<em>${ico('moon')} 待命</em>` : ''}</div>`; }).join('')}</div>
      ${reqs.length ? `<div class="small" style="margin-top:8px">我的劃休：${reqs.map(r => `${r.date.slice(5)} ${{ pending: '等店長核准', approved: '已核准', rejected: '已退回' }[r.status] || '已退回'}`).join('、')}</div>` : ''}
      <div class="small muted" style="margin-top:6px">打卡與劃休請用員工 LINE。</div></div>`;
  return `${mine}
    <div class="card"><h3>${ico('roster')} ${+m.slice(5)} 月班表<span class="sp"></span>${boss ? edit ? `<button class="btn sec sm" onclick="A.autoRoster('${m}')">自動排班</button><button class="btn sm" onclick="UI.rosterEdit=false;render()">完成</button>` : `<button class="btn sec sm" onclick="UI.rosterEdit=true;render()">編輯班表</button>` : ''}</h3>
      ${S.rostered[m] ? '' : `<div class="warnbox row">這個月還沒排班，下面先顯示每個人的固定上班日。${boss ? `<span class="sp"></span><button class="btn sm" onclick="A.autoRoster('${m}')">自動排班</button>` : ''}</div>`}
      ${boss && ocPend.length ? `<div class="warnbox row">夜間待命改了 ${ocPend.length} 天，還沒通知當事人。<span class="sp"></span><button class="btn sm" onclick="A.oncallNotify()">通知待命異動</button></div>` : ''}
      ${boss && iss.length ? `<details class="mini issuebox" ${det('iss', iss.length <= 3)}><summary><b>${iss.length} 項需要確認</b></summary><ul class="issues">${iss.map(x => `<li class="t-${x.type}">${x.caseId ? `<a href="#/case/${x.caseId}">${esc(x.msg)}</a>` : esc(x.msg)}</li>`).join('')}</ul></details>` : ''}
      ${edit ? `<div class="row brushes"><span class="small">先選班別，再點格子：</span>${brushCodes().map(c => `<button class="brush ${c === brush ? 'on' : ''}" aria-pressed="${c === brush}" onclick="UI.brush='${c}';render()">${shBadge(c)} ${esc(shiftText(c))}</button>`).join('')}</div>` : ''}
      <div class="roster-wrap"><table class="roster ${edit ? 'edit' : ''}"><tr><th class="nm">員工</th>${dates.map(d => `<th class="${d === d0 ? 'today' : ''} ${dowMon(d) > 4 ? 'we' : ''} ${pst(d)}">${+d.slice(8)}<br><span>${WD[parseDate(d).getDay()]}</span></th>`).join('')}<th class="sum">上班</th><th class="sum">休</th></tr>
        ${S.staff.filter(st => !st.leftAt || st.leftAt > dates[0]).sort((a, b) => boss ? 0 : (b.id === me.id) - (a.id === me.id)).map(st => `<tr class="${!boss && st.id === me.id ? 'me' : ''}"><td class="nm">${esc(st.name)}<span class="muted small"> ${st.role}${st.leftAt ? `・${st.leftAt.slice(5)} 離職` : ''}</span></td>${dates.map(d => { const c = rosterCode(st, d), oc = isOncall(st.id, d); return `<td class="rc ${shCls(c)} ${d === d0 ? 'today' : ''} ${pst(d)} ${boss && cellBad.has(st.id + '|' + d) ? 'bad' : ''} ${oc ? 'oc' : ''}" ${edit ? `onclick="A.paint('${st.id}','${d}')"` : ''} title="${esc(st.name)} ${d} ${esc(shiftText(c, st.role, d))}${oc ? '＋夜間待命' : ''}">${c === '班' ? '固' : c}</td>`; }).join('')}
          <td class="sum">${dates.filter(d => isWork(rosterCode(st, d))).length}</td><td class="sum">${dates.filter(d => !isWork(rosterCode(st, d))).length}</td></tr>`).join('')}
        ${S.oncallRoles.map(role => `<tr class="ocrow"><td class="nm small">${ico('moon')} 夜間待命・${role}</td>${dates.map(d => { const id = oncallOf(d, role); return `<td class="occ ${id ? '' : 'short'} ${pst(d)}" ${edit ? `onclick="A.cycleOncall('${d}','${role}')"` : ''} title="${d} 夜間待命：${id ? esc(staffName(id)) : '未排'}${edit ? '（點一下換人，改完再一次通知）' : ''}">${id ? esc(staffName(id).slice(0, 1)) : '—'}</td>`; }).join('')}<td class="sum nowrap" colspan="2">${S.staff.filter(s => s.role === role).map(s => `${esc(s.name.slice(0, 1))}${dates.filter(d => oncallOf(d, role) === s.id).length}`).join(' ')}</td></tr>`).join('')}
        ${!boss ? '' : COVER_ROLES.filter(role => edit || short(role)).map(role => `<tr class="cover"><td class="nm small">${role}在班人數</td>${dates.map(d => { const n = coverOf(role, d); return `<td class="${n < (S.minCover[role] || 0) ? 'short' : ''} ${pst(d)}">${n}</td>`; }).join('')}<td></td><td></td></tr>`).join('')}
      </table></div>
      <div class="legend rl">${brushCodes().map(c => `<span>${shBadge(c)} ${esc(shiftText(c))}${Object.keys(S.shifts[c]?.vers.at(-1).by || {}).length ? '（部分職務不同）' : ''}</span>`).join('')}<span><i class="ocd"></i>夜間待命</span></div>
      ${boss ? `<details class="mini" ${det('rrule')}><summary>排班規則設定</summary>
        <div class="row" style="margin-top:6px"><span class="small muted" style="width:96px">每天最低人力</span>${COVER_ROLES.map(r => `<label class="small">${r} <input type="number" min="0" max="5" value="${S.minCover[r] || 0}" style="width:48px" onchange="S.minCover['${r}']=+this.value;save();render()"></label>`).join('')}</div>
        <div class="row" style="margin-top:6px"><span class="small muted" style="width:96px">夜間待命職務</span>${ONCALL_ROLE_CHOICES.map(r => `<label class="small"><input type="checkbox" ${S.oncallRoles.includes(r) ? 'checked' : ''} onchange="A.oncallRole('${r}',this.checked,'${m}')"> ${r}</label>`).join('')}</div>
        <ul class="small muted" style="margin:8px 0 0;padding-left:18px"><li>每人每週休 2 天（1 例假＋1 休息日），休假日每週往後輪一天；已有派工的日子不排休，已核准的劃休優先。</li><li>夜間待命只排當天上白天班的人，大家輪流，盡量不連兩晚。</li><li>把有派工的日子改成休假，會自動改派給其他在班的人。</li></ul></details>` : ''}</div>`;
}
/* ---- 月統計 ---- */
function rosterStats({ boss, d0, m, dates }) {
  const me = actor().id;
  const flog = (S.punchLog || []).filter(x => monthOf(x.date) === m && (boss || x.staffId === me)).sort((a, b) => b.at.localeCompare(a.at));
  const report = S.staff.filter(st => (boss || st.id === me) && (!st.leftAt || st.leftAt > dates[0])).map(st => {
    const ds = dates.filter(d => d <= d0), att = ds.map(d => attendanceOf(st.id, d));
    return { st, sched: ds.filter(d => isWork(rosterCode(st, d))).length, days: att.filter(a => a.in).length, lateN: att.filter(a => a.late).length, lateM: att.reduce((s, a) => s + a.late, 0), ot: att.reduce((s, a) => s + a.ot, 0), oc: ds.filter(d => isOncall(st.id, d)).length, coN: att.reduce((s, a) => s + a.callouts.length, 0), coM: att.reduce((s, a) => s + a.calloutMins, 0), abn: att.reduce((s, a) => s + a.flags.filter(f => ['未打卡', '缺下班卡', '位置異常'].includes(f)).length, 0) };
  });
  const z = (v, t) => v ? t : '<span class="nil">0</span>';
  return `<div class="card"><h3>${ico('punch')} ${+m.slice(5)} 月出勤${m === monthOf(d0) ? '（到今天）' : ''}<span class="sp"></span>${boss ? `<button class="btn sec sm" onclick="A.exportPunch('${m}')">${ico('export')} 匯出 CSV</button>` : ''}</h3>
      <div class="tscroll"><table><tr><th>員工</th><th class="num">出勤／排班</th><th class="num">遲到</th><th class="num">加班</th><th class="num">夜間待命</th><th class="num">待補登</th></tr>
      ${report.map(r => `<tr><td>${esc(r.st.name)} <span class="muted small">${r.st.role}</span></td><td class="num">${r.days}／${r.sched} 天</td><td class="num">${z(r.lateN, `${r.lateN} 次・${r.lateM} 分`)}</td><td class="num">${z(r.ot, (r.ot / 60).toFixed(1) + ' 小時')}</td><td class="num">${z(r.oc, `${r.oc} 晚${r.coN ? `<div class="small muted">被叫出勤 ${r.coN} 次・${(r.coM / 60).toFixed(1)} 小時</div>` : ''}`)}</td><td class="num">${z(r.abn, `<span class="badge amber">${r.abn}</span>`)}</td></tr>`).join('')}</table></div>
      ${flog.length ? `<details class="fixlog" ${det('flog')}><summary>打卡更正紀錄（${flog.length} 筆）</summary><table><tr><th>更正時間</th><th>員工</th><th>出勤日</th><th>內容</th><th>更正人</th></tr>${flog.map(x => `<tr><td class="nowrap">${nice(x.at).slice(5)}</td><td>${esc(staffName(x.staffId))}</td><td>${x.date.slice(5)}</td><td>${esc(fixText(x))}</td><td>${esc(staffName(x.by) || '—')}</td></tr>`).join('')}</table></details>` : ''}
      <details class="mini" ${det('calc')}><summary>怎麼計算的？</summary><ul class="small muted" style="margin:4px 0 0;padding-left:18px"><li>加班從超過班別時數之後起算（最多 9 小時，含 1 小時休息）；夜間待命被叫出勤、休假日出勤全部算加班。</li><li>待命津貼依公司規定另計。</li>${boss ? '<li>勞基法第 30 條要求出勤紀錄記到分鐘並保存 5 年；匯出的 CSV 可以交給會計算薪，補登與修改的內容寫在備註欄。</li>' : ''}</ul></details></div>`;
}
A.paint = (sid, d) => {
  if (!guard('roster')) return;
  const code = UI.brush || '休', st = staff(sid);
  if (rosterCode(st, d) === code) return;
  if (isWork(code) && isWork(rosterCode(st, d))) {   // 早班↔晚班：時段對不上的派工要改派
    const bad = unfitJobs(sid, d, code);
    if (bad.length && !confirm(`${st.name} ${d} 改成「${shiftDef(code).name}」後，這些工作不在班內：\n${bad.map(e => `${hm(e.start)}–${hm(e.end)} ${EV_LABEL[e.kind]}・${e.c.pet.name}`).join('\n')}\n\n會自動改派給其他在班的人，確定嗎？`)) return;
    S.roster[sid][d] = code;
    const r = bad.length ? reassignDay(sid, d, true) : { done: [], fail: [] };
    if (r.fail.length) notifyMany(managers().map(m => m.id), { kind: 'alert', title: `改派失敗 ${r.fail.length} 件（${st.name} ${d.slice(5)} 改班）`, body: r.fail.join('\n') + '\n請手動調整', needAck: true });
    save(); render();
    if (bad.length) toast(`已改派 ${r.done.length} 件${r.fail.length ? `，${r.fail.length} 件找不到人` : ''}`, r.fail.length ? 'alert' : 'check');
    return;
  }
  if (!isWork(code)) {
    const jobs = events().filter(e => e.start.startsWith(d) && e.staff.includes(sid) && parseDT(e.start) > new Date()).length;
    if (jobs && !confirm(`${st.name} ${d} 有 ${jobs} 個派工。改成「${shiftDef(code).name}」會自動改派給其他在班的人，確定嗎？`)) return;
    const r = setLeave(sid, d, code);
    save(); render();
    if (r.done.length || r.fail.length) toast(`已改派 ${r.done.length} 件${r.fail.length ? `，${r.fail.length} 件找不到人` : ''}`, r.fail.length ? 'alert' : 'check');
    return;
  }
  (S.roster[sid] ??= {})[d] = code; save(); render();
};
A.autoRoster = m => {
  if (!guard('roster') || !confirm(`依輪休規則重新排 ${m} 的班表？\n手動調整會被覆蓋；已核准的劃休會保留，已有派工的日子不會排休。`)) return;
  autoRoster(m); save(); render();
  const n = rosterIssues(m).length; toast(n ? `已排好，還有 ${n} 項需要人工確認` : '已排好，全部符合規則', n ? 'alert' : 'check');
};
A.leaveDecide = (id, ok) => {
  if (!guard('roster')) return;
  const r = decideLeave(id, ok); save(); render();
  toast(ok ? `已核准${r?.done.length ? `，改派 ${r.done.length} 件` : ''}${r?.fail.length ? `，${r.fail.length} 件找不到人` : ''}` : '已退回', ok ? 'check' : null);
};
A.leaveToday = sid => {
  const st = staff(sid);
  if (!guard('roster') || !confirm(`把 ${st.name} 今天標記為請假？\n今天還沒開始的派工會自動改派給其他在班的人。`)) return;
  const r = setLeave(sid, today(), '假'); save(); render();
  toast(`${st.name} 今天請假：改派 ${r.done.length} 件${r.fail.length ? `，${r.fail.length} 件找不到人` : ''}`, r.fail.length ? 'alert' : 'check');
};
A.exportPunch = m => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + punchesCSV(m)], { type: 'text/csv' })); a.download = `出勤紀錄-${m}.csv`; a.click();
};
A.linePunch = (sid, t) => { staffPunch(sid, t, UI.where || 'store'); save(); render(); };
A.lineLeave = sid => openModal(`<h2>${ico('beach')} 劃休申請</h2><p class="muted small">${esc(staffName(sid))}・送出後由店長核准（正式版是 LINE 裡開啟的小表單）</p>
  <div class="form-grid"><label class="fld">日期<input type="date" id="lvDate" min="${dayOffset(1)}" value="${dayOffset(7)}"></label>
  <label class="fld">假別<select id="lvType"><option value="休">休息日</option><option value="特">特休</option></select></label></div>
  <label class="fld">原因（選填）<input id="lvNote" placeholder="例如：家裡有事"></label>
  <div class="row end" style="margin-top:10px"><button class="btn" onclick="A.lineLeaveSubmit('${sid}')">送出申請</button></div>`);
A.lineLeaveSubmit = sid => { const d = $('#lvDate').value; if (!d) return; requestLeave(sid, d, $('#lvType').value, $('#lvNote').value.trim()); closeModal(); save(); render(); };
A.cycleOncall = (d, role) => {
  if (!guard('roster')) return;
  const elig = S.staff.filter(st => st.role === role && isDay(rosterCode(st, d))).map(st => st.id);
  const cur = oncallOf(d, role), order = [...elig, null];
  const next = order[(order.indexOf(cur) + 1) % order.length];
  if (next) (S.oncall[d] ??= {})[role] = next; else if (S.oncall[d]) delete S.oncall[d][role];
  // 不是每點一下就通知：記下原本的人，改完再一次通知
  if (d >= today()) { const k = d + '|' + role; S.oncallPending ??= {}; if (!(k in S.oncallPending)) S.oncallPending[k] = cur; if (S.oncallPending[k] === next) delete S.oncallPending[k]; }
  save(); render();
  if (!elig.length) toast(`${d.slice(5)} 沒有上白天班的${role}可以排待命`, 'alert');
};
A.oncallNotify = () => {
  if (!guard('roster')) return;
  const add = {}, drop = {};
  Object.entries(S.oncallPending || {}).forEach(([k, from]) => {
    const d = k.slice(0, 10), role = k.slice(11), to = oncallOf(d, role);
    if (d < today() || to === from) return;
    if (to) (add[to] ??= []).push(d); if (from) (drop[from] ??= []).push(d);
  });
  const fmt = ds => ds.sort().map(d => `${d.slice(5)} ${dowLabel(d)}`).join('、');
  Object.entries(add).forEach(([id, ds]) => staffNotify(id, { urgent: ds.includes(today()), kind: 'task', title: `夜間待命異動：新增 ${ds.length} 晚`, body: `${fmt(ds)}\n待命時間 ${ONCALL_HOURS}`, needAck: true }));
  Object.entries(drop).forEach(([id, ds]) => staffNotify(id, { urgent: ds.includes(today()), kind: 'info', title: `夜間待命異動：取消 ${ds.length} 晚`, body: `${fmt(ds)} 改由其他人待命，你不用待命了`, needAck: false }));
  S.oncallPending = {}; save(); render();
  toast(`已通知 ${new Set([...Object.keys(add), ...Object.keys(drop)]).size} 人`, 'check');
};
A.oncallRole = (r, on, m) => {
  if (!guard('roster')) return render();
  if (!confirm(`${on ? '新增' : '取消'}「${r}」夜間待命，會重新排 ${m.slice(5)} 月全部的夜間待命，手動換過的人會被蓋掉。確定嗎？`)) return render();
  S.oncallRoles = on ? [...new Set([...S.oncallRoles, r])] : S.oncallRoles.filter(x => x !== r);
  assignOncall(m); save(); render(); toast(`已重新排 ${m.slice(5)} 月夜間待命`, 'check');
};
A.lineCallout = sid => { staffCallout(sid); save(); render(); };
const FIX_REASONS = ['忘記打卡', '手機沒電或沒網路', 'LINE 打卡失敗', '外出接體，直接到現場', '按錯上下班'];
A.fixPunch = (sid, d) => {
  if (!guard('roster')) return;
  const st = staff(sid), a = attendanceOf(sid, d), ps = punchesOf(sid, d), bad = ps.some(p => !p.ok && !p.locAck);
  const src = t => { const p = t === 'in' ? ps.find(x => x.type === t) : [...ps].reverse().find(x => x.type === t); return p ? `${hm(p.at)}・${p.via === '補登' ? '店長補登' : `LINE${p.ok ? '' : `（距店 ${(p.dist / 1000).toFixed(1)} 公里）`}`}` : '沒有打卡'; };
  openModal(`<h2>${ico('punch')} 補登／修改打卡</h2>
    <p class="muted small">${esc(st.name)}（${st.role}）・${d} ${dowLabel(d)}・${esc(shiftText(a.code, st.role, d))}</p>
    <div class="form-grid">
      <label class="fld">上班時間<input type="time" id="fxIn" value="${a.in ? hm(a.in) : ''}"><span class="small muted">目前：${src('in')}</span></label>
      <label class="fld">下班時間<input type="time" id="fxOut" value="${a.out ? hm(a.out) : ''}"><span class="small muted">目前：${src('out')}</span></label>
    </div>
    ${bad ? `<label class="small row" style="margin-top:8px"><input type="checkbox" id="fxLoc"> 打卡位置異常已確認為公務外出（例如直接到飼主家接體）</label>` : ''}
    <label class="fld" style="margin-top:10px">更正原因（必填，會留在出勤紀錄）<input id="fxReason" placeholder="例如：忘記打下班卡，已確認 18:05 離開"></label>
    <div class="row reasons">${FIX_REASONS.map(r => `<button class="todochip" onclick="$('#fxReason').value='${r}'">${r}</button>`).join('')}</div>
    ${a.fixes.length ? `<div class="small muted" style="margin-top:8px"><b>這天的更正紀錄</b><br>${a.fixes.map(x => `${nice(x.at).slice(5)} ${esc(staffName(x.by) || '')}：${esc(fixText(x))}`).join('<br>')}</div>` : ''}
    <p class="small muted">原始打卡不會刪除，會標成「已更正」保留下來；清空時間＝刪除該筆打卡。儲存後會通知${esc(st.name)}（系統收件匣，不發 LINE）。</p>
    <div class="row">${d === today() && isWork(a.code) && !a.out ? `<button class="btn sec" onclick="closeModal();A.leaveToday('${sid}')">今天請假，工作改派</button>` : ''}<span class="sp"></span><button class="btn ghost" onclick="closeModal()">取消</button><button class="btn" onclick="A.fixPunchSave('${sid}','${d}')">儲存更正</button></div>`);
};
A.fixPunchSave = (sid, d) => {
  const r = fixPunches(sid, d, { in: $('#fxIn').value, out: $('#fxOut').value }, $('#fxReason').value, !!$('#fxLoc')?.checked);
  if (r.errs.length) return toast(r.errs.join('；'), 'alert');
  closeModal(); save(); render(); toast(`已更正 ${staffName(sid)} ${d.slice(5)} 的出勤`, 'check');
};
