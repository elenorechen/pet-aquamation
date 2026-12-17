/* =========================================================
   員工後台
   ========================================================= */
'use strict';
const A = {}; // 所有按鈕動作
const UI = { boardQ: '', week: null, day: null, month: null, lineTab: 'line', vol: 60, rosterMonth: null, brush: '休', where: 'store', attDate: null };

/* 導覽：日常用的放上面；管理頁只給需要的職務看（網址仍可進入，權限另外擋） */
const NAV = [
  ['日常', [['dash', 'dash', '今天'], ['board', 'board', '案件'], ['calendar', 'calendar', '行事曆'], ['roster', 'roster', '排班與出勤']]],
  ['管理', [['customers', 'users', '客戶與寵物', ['店長', '客服']], ['catalog', 'flower', '方案與加購品', ['店長']], ['reports', 'chart', '營運報表', ['店長']], ['settings', 'settings', '員工與設定', ['店長']]]],
];
const isBoss = () => can('roster');
function adminShell(active, inner) {
  const r = actor().role, link = ([k, i, l]) => `<a href="#/${k}" class="${active === k ? 'on' : ''}">${ico(i)} ${l}</a>`;
  const groups = NAV.map(([g, items]) => [g, items.filter(x => !x[3] || x[3].includes(r))]).filter(([, items]) => items.length);
  return `<div class="layout"><aside class="side">
    ${['店長', '客服'].includes(r) ? `<a class="btn side-new" href="#/new">${ico('plus')} 新增諮詢</a>` : ''}
    ${groups.map(([g, items]) => `<div class="side-g">${groups.length > 1 ? `<div class="side-gh">${g}</div>` : ''}${items.map(link).join('')}</div>`).join('')}
    <div class="side-foot"><div class="side-gh">示範工具</div>${link(['line', 'mobile', '員工 LINE 模擬'])}<div class="small muted" style="padding:4px 12px">資料只存在這個瀏覽器</div></div></aside><main class="main">${inner}</main></div>`;
}
const pill = st => `<span class="pill ${st}">${stage(st)?.short || st}</span>`;
const opt = (v, l, cur) => `<option value="${esc(v)}" ${String(v) === String(cur ?? '') ? 'selected' : ''}>${esc(l)}</option>`;
const staffOpts = (role, cur, date) => `<option value="">— 選擇 —</option>` + S.staff.filter(s => (!role || s.role === role) && (assignable(s) || s.id === cur)).map(s => opt(s.id, s.name + (s.leftAt ? '（離職）' : date && !worksOn(s, date) ? '（休）' : ''), cur)).join('');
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
const evTime = e => e.kind === 'pickup' && PICKUP_SLOTS[e.c.pickup.slot].night ? '21:00 後' : hm(e.start) + '–' + hm(e.end);
function viewDash() {
  const me = actor(), boss = isBoss(), now = nowDT();
  const ev = events().filter(e => e.start.startsWith(today())).sort((a, b) => a.start.localeCompare(b.start));
  const myEv = ev.filter(e => e.staff.includes(me.id)), nextEv = myEv.find(e => e.end > now);
  const mine = myCases(), al = alerts();
  const act = groupAlerts(al.filter(a => !a.wait && !a.info)), wait = groupAlerts(al.filter(a => a.wait));
  const myAl = id => groupAlerts(al.filter(a => a.c.id === id && !a.info))[0];
  const hello = +now.slice(11, 13) < 11 ? '早安' : +now.slice(11, 13) < 18 ? '午安' : '晚安';
  /* 焦點卡：一次只給一件事 */
  const focus = nextEv ? `<a class="focus" href="#/case/${nextEv.c.id}"><div class="fk">接下來</div>
      <div class="ft">${evTime(nextEv)}　${EV_LABEL[nextEv.kind]}・${esc(nextEv.c.pet.name)}</div>
      <div class="fm">${nextEv.res ? esc(resource(nextEv.res)?.name) + '・' : ''}${nextEv.kind === 'pickup' ? esc(nextEv.c.pickup.address || nextEv.c.customer.address || '') : '飼主 ' + esc(nextEv.c.customer.name || '')}</div></a>`
    : mine.length ? `<a class="focus" href="#/case/${mine[0].id}"><div class="fk">接下來</div><div class="ft">${esc(mine[0].pet.name)}：${esc(nextStep(mine[0]))}</div><div class="fm">${esc(stage(mine[0].status).name)}</div></a>`
    : `<div class="focus calm"><div class="fk">接下來</div><div class="ft">今天沒有排到你的工作</div><div class="fm">有新任務時會用 LINE 通知你</div></div>`;
  const myList = `<div class="card"><h3>${ico('board')} 我負責的案件 <span class="badge">${mine.length}</span></h3>
      ${mine.length ? mine.map(c => { const g = myAl(c.id); return `<a class="mrow" href="#/case/${c.id}"><span class="dot ${g?.lv || ''}"></span><b>${esc(c.pet.name)}</b><span class="t">${g ? esc(g.ts.join('；')) : '<span class="muted">下一步：</span>' + esc(nextStep(c))}</span>${pill(c.status)}</a>`; }).join('') : '<div class="empty">目前沒有輪到你的案件</div>'}</div>`;
  const schedule = list => `<div class="card"><h3>${ico('calendar')} ${boss ? '今天的排程' : '我今天的排程'} <span class="sp"></span><a class="btn sec sm" href="#/calendar">行事曆</a></h3>
      ${list.length ? `<div class="slist">${list.map(e => `<a class="srow ${e.staff.includes(me.id) ? 'mine' : ''} ${e.end <= now ? 'past' : ''}" href="#/case/${e.c.id}"><span class="mono">${evTime(e)}</span><span class="ev ${e.kind}">${EV_LABEL[e.kind]}</span><b>${esc(e.c.pet.name)}</b><span class="muted small">${e.staff.map(staffName).join('、')}</span></a>`).join('')}</div>` : `<div class="empty">${boss ? '今天沒有排程' : '今天沒有排到你'}</div>`}</div>`;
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
  const on = crew.filter(s => DAY_CODES.includes(rosterCode(s, d)));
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
    <div class="page-head"><div><h1>新增諮詢</h1><div class="muted">飼主進線（LINE／AI／電話）→ 僅諮詢放潛客名單；確定服務直接建檔並產生案件編號＋防錯條碼</div></div></div>
    <div class="cols">
      <div class="card"><form id="newForm" onsubmit="event.preventDefault();A.createCase()">
        <h3>飼主資料</h3>
        <div class="form-grid">
          <label class="fld"><span>來源</span><select name="source">${SOURCES.map(s => opt(s, s, '電話')).join('')}</select></label>
          <label class="fld"><span>飼主姓名</span><input name="cname" required></label>
          <label class="fld"><span>電話</span><input name="phone" required inputmode="tel" placeholder="0912345678" oninput="A.dupCheck(this.value)"></label>
          <label class="fld"><span>LINE ID</span><input name="line"></label>
          <label class="fld" style="grid-column:span 2"><span>地址（接體地點）</span><input name="address"></label>
        </div>
        <div id="dupBox"></div>
        <h3 style="margin-top:14px">寵物資料</h3>
        <div class="form-grid">
          <label class="fld"><span>名字</span><input name="pname" required></label>
          <label class="fld"><span>種類</span><select name="species">${['狗', '貓', '兔', '鼠', '鳥', '其他'].map(s => opt(s, s)).join('')}</select></label>
          <label class="fld"><span>品種</span><input name="breed"></label>
          <label class="fld"><span>體重 (kg)</span><input name="weight" type="number" step="0.1" min="0"></label>
          <label class="fld"><span>轉介醫院</span><select name="hospital"><option value="">無</option>${S.hospitals.map(h => opt(h.id, h.name)).join('')}</select></label>
        </div>
        <label class="fld" style="margin-top:10px"><span>備註</span><textarea name="note" rows="2"></textarea></label>
        <hr>
        <div class="row"><label><input type="radio" name="intent" value="lead" checked> 僅諮詢 → 潛客名單</label><label><input type="radio" name="intent" value="s1"> 確定服務 → 報價建檔</label><span class="sp"></span><button class="btn">建立</button></div>
      </form></div>
      <div class="card"><h3>${ico('robot')} LINE／AI 客服收單（模擬）</h3>
        <p class="muted small">貼上飼主在 LINE 的對話，系統自動擷取電話、寵物名字、種類、體重與轉介醫院。正式版可接 LINE Messaging API＋LLM 擷取。</p>
        <textarea id="aiText" rows="7">您好，我是陳小姐，我家的貓咪叫芝麻，今天早上在家離開了…牠大概 4.5 公斤，之前都在安心動物醫院看診。想問水化的方案跟價格，電話 0928-123-456，謝謝。</textarea>
        <div class="row end" style="margin-top:8px"><button class="btn sec" onclick="A.aiParse()">擷取並填入表單 ${ico('right')}</button></div>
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
  const hp = S.hospitals.find(h => t.includes(h.name) || t.includes(h.name.replace('動物醫院', ''))); if (hp) { f.hospital.value = hp.id; got.push('轉介醫院'); }
  f.source.value = 'AI客服'; f.note.value = 'AI 收單原文：' + t.slice(0, 120);
  if (/價格|方案|問/.test(t) && !/確定|預約/.test(t)) f.intent.value = 'lead';
  A.dupCheck(f.phone.value);
  $('#aiOut').innerHTML = `<div class="okbox">已擷取：${got.join('、') || '（無）'}。請確認左側表單後建立。</div>`;
};
const dupLine = x => `<a href="#/case/${x.id}">${esc(x.pet.name || '（未命名）')}</a>（${[x.no, x.status === 'cancelled' ? '已取消' : stage(x.status).short, x.createdAt.slice(0, 10)].filter(Boolean).join('・')}）`;
A.dupCheck = v => {
  const box = $('#dupBox'); if (!box) return;
  const m = samePhone(v);
  box.innerHTML = m.length ? `<div class="warnbox small" style="margin-top:8px">這支電話已有 ${m.length} 筆紀錄：${m.map(dupLine).join('、')}<br>${m.some(x => x.status === 'lead') ? '還在潛客名單的那筆可能就是同一次諮詢，按「建立」時可以選擇合併。' : '可能是回頭客，或同一位飼主的另一隻寶貝。'}</div>` : '';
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
    c.no && `<a href="#/p/case/${c.id}" onclick="sessionStorage.setItem('portal_${c.id}','1')">${ico('eye')} 看飼主進度頁</a>`,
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
    ${next === 'closed' ? `<div class="warnbox small">結案後${c.hospitalId ? '會計入轉介醫院分潤，' : ''}案件就不能再修改；之後需要補做，只有店長可以重新開啟。</div>` : ''}
    ${msg ? `<label class="consent"><input type="checkbox" id="advTell" checked> 傳 LINE 通知飼主${c.customer.line ? '' : '（飼主沒有 LINE，會提醒你改打電話）'}</label>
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
        <dt>飼主</dt><dd>${v(c.customer.name)}・${v(c.customer.phone)}・${c.customer.line ? 'LINE ' + esc(c.customer.line) : '<span class="missing">沒有 LINE</span>'}</dd>
        <dt>地址</dt><dd>${v(c.customer.address)}</dd>
        <dt>寵物</dt><dd>${v(c.pet.name)}・${esc(c.pet.species || '')}${c.pet.breed ? '・' + esc(c.pet.breed) : ''}・${c.pet.weight ? c.pet.weight + ' kg' : '<span class="missing">體重未填</span>'}</dd>
        <dt>離世日</dt><dd>${v(c.pet.passed)}${c.pet.birth ? `<span class="muted small">　生日 ${c.pet.birth}</span>` : ''}</dd>
        ${c.hospitalId ? `<dt>轉介醫院</dt><dd>${esc(hospital(c.hospitalId)?.name || '')}</dd>` : ''}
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
      ${selF(c, '轉介醫院', 'hospitalId', [['', '無'], ...S.hospitals.map(h => [h.id, `${h.name}（${h.share}%）`])])}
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
      <div class="row"><select id="payMethod">${PAY_METHODS.map(m => opt(m, m)).join('')}</select><input id="payCarrier" placeholder="手機條碼載具（選填）" style="width:150px"><span class="sp"></span><button class="btn" ${qc ? 'disabled title="飼主確認新報價後才能收款"' : lockAttr('pay')} onclick="A.pay('${c.id}')">收款 ${money(d)} 並開立電子發票</button></div>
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
  notify(c, `已收到款項 ${money(inv.total)}，電子發票 ${inv.no} 已開立${inv.carrier ? '並存入您的載具' : ''}。`);
  save(); render(); A.showInvoice(id, inv.no);
};
A.showInvoice = (id, no) => {
  const c = getCase(id); const inv = c.invoices.find(i => i.no === no); if (!inv) return;
  const st = inv.voidAt ? `<div class="errbox">已於 ${nice(inv.voidAt)} 作廢（${esc(inv.voidReason || '')}）${inv.replacedBy ? `・改開 <a href="javascript:A.showInvoice('${id}','${inv.replacedBy}')" class="mono">${inv.replacedBy}</a>` : ''}</div>`
    : (inv.allow || []).length ? `<div class="warnbox">已開折讓單：${inv.allow.map(a => `${a.no} ${money(a.amt)}（${nice(a.at).slice(5)}）`).join('、')}</div>` : '';
  openModal(`${st}<div class="invoice"><div class="ih">電子發票證明聯</div><div style="text-align:center" class="small">（原型模擬；正式版經加值中心上傳財政部）</div><hr>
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
    <label class="small row" style="margin-top:8px"><input type="checkbox" id="cxTell" ${c.customer.line ? 'checked' : ''}> 用 LINE 通知飼主${c.customer.line ? '' : '（這位飼主沒有 LINE，請改用電話）'}</label>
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
  if (c.status !== 'cancelled') notify(c, `已退還 ${money(amt)}（${$('#rfMethod').value}）${done.some(d => d.startsWith('作廢')) ? '，原發票已作廢' : done.length ? '，已開立發票折讓單' : ''}。`);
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
A.sendQuote = id => { const c = getCase(id); notify(c, `${c.pet.name}的服務報價：${plan(c.planId)?.name || ''}，合計 ${money(billTotal(c))}。確認後請回覆，我們即安排接體。`); c.quoteSentAt = nowDT(); save(); closeModal(); render(); toast('已傳送報價'); };

function photoCard(c) {
  return `<div class="card"><h3>${ico('camera')} 照片影片（自動歸檔）<span class="sp"></span>
      <label class="btn sec sm">上傳照片<input type="file" accept="image/*" multiple hidden onchange="A.upload('${c.id}',this.files)"></label>
      <button class="btn sec sm" onclick="A.fakePhoto('${c.id}')">產生示範照片</button></h3>
    <div class="row small" style="margin-bottom:8px"><label><input type="checkbox" id="notifyPhoto" checked> 上傳後自動回傳飼主</label></div>
    ${c.photos.length ? `<div class="photos">${c.photos.map(p => `<figure onclick="A.viewPhoto('${c.id}','${p.id}')"><img src="${p.src}" alt=""><figcaption>${esc(p.caption)}・${nice(p.at).slice(5)}</figcaption></figure>`).join('')}</div>` : '<div class="empty small">尚無照片</div>'}
  </div>`;
}
const PHOTO_CAPTION = { lead: '諮詢', s1: '建檔', s2: '安置照', s3: '美容／儀式', s4: '骨骼排列', s5: '成品', closed: '紀念' };
function afterPhoto(c, n) {
  addLog(c, `上傳 ${n} 張照片（${PHOTO_CAPTION[c.status]}）`);
  if ($('#notifyPhoto')?.checked) notify(c, `${c.pet.name}的${PHOTO_CAPTION[c.status]}照片已上傳，可在進度頁查看。`);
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
    ${!c.customer.line ? `<div class="warnbox">這位飼主沒有 LINE ID，系統訊息送不到。請改用電話或簡訊告知，告知後按「已電話告知」${miss ? `（還有 ${miss} 則）` : ''}；補上 LINE ID 後，之後的通知就會自動送出。</div>` : ''}
    ${c.notices.length > 3 ? `<div class="small muted" style="margin-bottom:4px">最近 3 則，共 ${c.notices.length} 則（完整內容見操作紀錄）</div>` : ''}<div class="chat" style="max-height:220px">${c.notices.slice(-3).map((n, i) => `<div class="msg ${n.noLine ? 'unsent' : ''}">${esc(n.msg)}<div class="w">${nice(n.at)}${n.noLine ? (n.calledAt ? `・已電話告知 ${nice(n.calledAt).slice(5)}（${esc(n.calledBy || '')}）` : ` ・<b>沒送出</b> <button class="btn ghost sm" onclick="A.called('${c.id}',${k + i})">已電話告知</button>`) : ''}</div></div>`).join('') || '<div class="muted small">尚無通知</div>'}</div>
    <div class="row" style="margin-top:8px"><input id="noticeTxt" placeholder="${c.customer.line ? '輸入訊息傳給飼主…' : '飼主沒有 LINE，記下要電話告知的內容…'}" style="flex:1"><button class="btn sec" onclick="A.sendNotice('${c.id}')">${c.customer.line ? '傳送' : '記錄'}</button></div></div>`;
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
    ${S.plans.map(p => { const sel = c.planId === p.id, price = priceFor(sel ? planOf(c) : p, c.pet.weight), now = priceFor(p, c.pet.weight); return `<label class="row" style="padding:6px 0;border-bottom:1px dashed var(--line)"><input type="radio" name="plan" ${sel ? 'checked' : ''} onchange="A.setF('${c.id}','planId','${p.id}')"><b>${esc(p.name)}</b><span class="muted small">${esc(p.desc)}</span><span class="sp"></span><b>${money(price)}</b>${sel && now !== price ? `<span class="small muted">（價目表已改為 ${money(now)}，本案維持原價）</span>` : ''}</label>`; }).join('')}
    <div class="small muted" style="margin-top:4px">計價：基本價含 ${S.plans.map(p => `${p.name} ${p.baseKg}kg`).join('／')}，超過每公斤加價</div></div>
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
      ${p.doneAt ? '' : `<div class="row" style="margin-top:8px"><button class="btn" onclick="A.dispatch('${c.id}')">依班表自動派單</button><span class="muted small">或指定司機</span><select onchange="A.setDriver('${c.id}',this.value)">${staffOpts('司機', p.driverId, p.date)}</select></div>`}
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
A.dispatch = id => {
  const c = getCase(id); const date = $('#puDate').value, slot = $('#puSlot').value, address = $('#puAddr').value.trim();
  const d = dispatchPickup(c, date, slot);
  if (!d) { toast(PICKUP_SLOTS[slot].night ? `${date.slice(5)} 晚上沒有排待命司機（或已滿 ${ROUTE_CAP} 點），請到班表安排夜間待命` : '此時段沒有可派的司機（班表或併車已滿），請換時段'); return; }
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
  if (!worksAt(st, s, e)) warn.push(sl.night ? `${st.name} ${date} 晚上沒有排夜間待命` : `${st.name} ${date} 排「${SHIFTS[rosterCode(st, date)].name}」，${sl.name}不在班`);
  staffConflicts(v, s, e, c.id, 'pickup', true).forEach(x => warn.push(`${st.name} 同時段已有「${x.c.pet.name}」${EV_LABEL[x.kind]}`));
  const route = S.cases.filter(x => x.id !== c.id && x.pickup?.date === date && x.pickup.slot === slot && x.pickup.driverId === v).length;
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
A.pickupDone = id => { const c = getCase(id); c.pickup.doneAt = nowDT(); addLog(c, '完成接體'); save(); render(); };
A.freezerIn = id => {
  const c = getCase(id); const scan = $('#fzScan').value;
  if (!verifyScan(c, scan)) { toast('條碼不符！請確認是否為本案件的遺體袋', 'x'); addLog(c, `入櫃掃碼失敗（輸入：${scan || '空白'}）`); onScanMismatch(c, '入冰櫃', scan); save(); return; }
  const slot = +$('#fzSlot')?.value;
  if (!slot || !freeFreezerSlots(c.id).includes(slot)) { toast('冰櫃已滿或這一格已經有人使用，請重新整理後再選', 'alert'); return render(); }
  c.freezer = { slot, inAt: nowDT() }; addLog(c, `掃碼核對成功，入冰櫃 ${pad(c.freezer.slot)} 號`); save(); render();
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
      ${g ? `<div class="${g.doneAt ? 'okbox' : 'infobox'}">${ico('scissors')} ${nice(g.start)}・美容師 <b>${staffName(g.groomerId)}</b>${g.doneAt ? `・已完成 ${nice(g.doneAt).slice(5)}` : ''}</div>${g.doneAt ? '' : `<div class="row end"><button class="btn" onclick="A.groomDone('${c.id}')">${ico('check')} 美容完成</button></div>`}` : '<div class="muted small">鎖定儀式後自動派工</div>'}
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
  const now = planPrice(c), alts = S.plans.filter(p => t === '告別式' ? (p.cer || 0) > 0 : !p.cer);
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
  const end = fmtDT(addMin(parseDT(start), cerDur(c))); const errs = [];
  resourceConflicts(hallId, start, end, c.id, 'ceremony').forEach(e => errs.push(`${resource(hallId).name} 已被「${e.c.pet.name}」${EV_LABEL[e.kind]}佔用（${hm(e.start)}–${hm(e.end)}）`));
  if (sid) {
    const st = staff(sid);
    if (!worksAt(st, start, end)) errs.push(`${st.name} 這個時段不在班（${dowLabel(start)} ${shiftText(rosterCode(st, start.slice(0, 10)))}）`);
    staffConflicts(sid, start, end, c.id, 'ceremony').forEach(e => errs.push(`${st.name} 同時段已有「${e.c.pet.name}」${EV_LABEL[e.kind]}`));
  } else { const st = autoStaff('禮儀師', start, end, c.id, 'ceremony'); if (st) sid = st.id; else errs.push('此時段沒有可派的禮儀師'); }
  if (errs.length) { $('#cerMsg').innerHTML = `<div class="errbox">${ico('x')} 撞期，無法鎖定：<br>${errs.map(esc).join('<br>')}</div>`; return; }
  const prev = { start: c.ceremony.start, staffIds: c.ceremony.staffIds || [], groomer: !c.groom?.doneAt && c.groom?.groomerId, groomAt: c.groom?.start, owner: c.owners.s3 };
  c.ceremony = Object.assign(c.ceremony, { start, hallId, staffIds: [sid] }); c.owners.s3 = sid;
  prev.staffIds.filter(x => x !== sid).forEach(x => onUnassigned(c, x, ['ceremony', 'owner:s3'], '告別式', prev.start));
  if (prev.owner && prev.owner !== sid && !prev.staffIds.includes(prev.owner)) onUnassigned(c, prev.owner, ['owner:s3'], `${stage('s3').name}負責人`);
  addLog(c, `鎖定告別式 ${nice(start)}・${resource(hallId).name}・${staffName(sid)}`);
  if (!c.groom?.doneAt) {
    const g = autoGroom(c);
    if (g) { c.groom = g; addLog(c, `自動派工美容 ${nice(g.start)} → ${staffName(g.groomerId)}`, '系統'); }
    else { c.groom = null; toast('找不到可派的美容師，請至班表調整', 'alert'); }
  }
  if (prev.groomer && prev.groomer !== c.groom?.groomerId) onUnassigned(c, prev.groomer, ['groom'], '美容', prev.groomAt);
  notify(c, `${c.pet.name}的告別式已安排在 ${nice(start)}，地點 ${resource(hallId).name}。`);
  onCeremonyLocked(c);
  save(); render();
};
A.cerCheck = (id, k, v) => { const c = getCase(id); c.ceremony.checklist ??= {}; c.ceremony.checklist[k] = v; addLog(c, `${v ? '完成' : '取消'}檢核：${CHECK_ITEMS[k]}`); save(); render(); };
A.groomDone = id => { const c = getCase(id); c.groom.doneAt = nowDT(); addLog(c, '美容淨身完成'); save(); render(); };
A.cerDone = id => { const c = getCase(id); c.ceremony.doneAt = nowDT(); addLog(c, '告別式完成'); save(); render(); };

function panelS4(c) {
  const a = c.aqua || {}; const b = c.bone || {}; const pr = c.processing;
  const urn = c.addons.map(x => addon(x.addonId)).find(x => x?.cat === '骨灰罐');
  return `${stH(c, 'am', 1, a.machineId ? 'done' : 'now', `鎖定水化機台（${DUR.aqua / 60} 小時，防撞期）`, a.machineId ? `${esc(resource(a.machineId)?.name || '')}・${nice(a.start).slice(5)}・${staffName(a.techId)}` : '')}
      ${a.startedAt ? `<div class="okbox">${ico('drop')} ${resource(a.machineId)?.name}・${nice(a.start)}・技師 ${staffName(a.techId)}</div>` : `
      <div class="form-grid">
        <label class="fld"><span>開始時間</span><input type="datetime-local" id="aqStart" value="${a.start || ''}"></label>
        <label class="fld"><span>機台</span><select id="aqMachine">${S.resources.filter(r => r.type === 'machine').map(r => opt(r.id, r.name, a.machineId)).join('')}</select></label>
        <label class="fld"><span>技師（留空＝自動派）</span><select id="aqTech">${staffOpts('水化技師', a.techId, (a.start || today()).slice(0, 10))}</select></label>
      </div>
      <div class="row" style="margin-top:8px"><button class="btn sec" onclick="A.suggestAqua('${c.id}')">建議最近可用時段</button><span class="sp"></span><button class="btn" onclick="A.lockAqua('${c.id}')">${a.machineId ? '更新鎖定' : ico('lock') + ' 鎖定機台'}</button></div>
      <div id="aqMsg"></div>
      ${a.machineId ? `<div class="okbox">已鎖定：${resource(a.machineId)?.name}・${nice(a.start)}・${staffName(a.techId)}</div>` : ''}`}
    </div>
    ${stH(c, 'ar', 2, a.doneAt ? 'done' : a.machineId ? 'now' : 'later', '掃碼核對 → 執行水化', a.doneAt ? `${nice(a.doneAt).slice(5)} 完成` : '')}
      ${a.doneAt ? `<div class="okbox">已完成：${nice(a.startedAt)} – ${nice(a.doneAt).slice(11)}</div>`
      : a.startedAt ? `<div class="infobox">水化進行中（開始於 ${nice(a.startedAt)}）</div><div class="row end"><button class="btn" onclick="A.aquaDone('${c.id}')">${ico('check')} 水化完成</button></div>`
      : `<div class="row"><input id="aqScan" class="mono" placeholder="掃描遺體袋條碼" style="width:200px" onkeydown="if(event.key==='Enter')A.aquaStart('${c.id}')"><button class="btn" ${a.machineId ? '' : 'disabled'} onclick="A.aquaStart('${c.id}')">核對並開始水化</button>${a.machineId ? '' : whyNot(['鎖定水化機台'])}</div>
         <div class="small muted" style="margin-top:4px">${a.machineId ? `示範用：<a href="javascript:void(0)" class="mono" onclick="document.getElementById('aqScan').value='${c.code}'">${c.code}</a>（點一下填入）；開始後自動登記出冰櫃` : '請先鎖定機台'}</div>`}
    </div>
    ${stH(c, 'bn', 3, b.confirmedAt ? 'done' : a.doneAt ? 'now' : 'later', '骨骼確認', b.confirmedAt ? (b.method === '線上' ? '飼主線上確認' : '飼主現場確認') : '')}
      ${b.confirmedAt ? `<div class="okbox">${ico('check')} ${b.method === '線上' ? '飼主線上確認' : '飼主現場撿骨確認'}・${nice(b.confirmedAt)}</div>`
      : !a.doneAt ? '<div class="muted small">水化完成後進行</div>'
      : `<div class="row"><label><input type="radio" name="bm" ${b.method === '現場' ? 'checked' : ''} onchange="A.boneMethod('${c.id}','現場')"> 飼主到場撿骨</label><label><input type="radio" name="bm" ${b.method === '線上' ? 'checked' : ''} onchange="A.boneMethod('${c.id}','線上')"> 線上確認（傳骨骼照片）</label></div>
        ${b.method === '現場' ? `<div class="row end"><button class="btn" onclick="A.boneConfirm('${c.id}')">${ico('check')} 飼主現場確認完成</button></div>` : ''}
        ${b.method === '線上' ? (b.requestedAt ? `<div class="infobox">已於 ${nice(b.requestedAt)} 傳送 ${bonePhotos(c).length} 張骨骼照片，等待飼主在進度頁按下確認。</div>
          ${b.question && !b.question.resolvedAt ? `<div class="warnbox">${ico('alert')} 飼主有疑問（${nice(b.question.at)}）：「${esc(b.question.text)}」<br>請致電 ${esc(c.customer.name)} ${esc(c.customer.phone)} 說明；需要的話補拍照片後再傳一次。</div>
            <div class="row end"><button class="btn sec sm" onclick="A.boneRequest('${c.id}')">補拍後重新傳送</button><button class="btn sec sm" onclick="A.boneQDone('${c.id}')">已向飼主說明</button></div>` : ''}
          ${b.question?.resolvedAt ? `<div class="small muted">飼主曾提出疑問：「${esc(b.question.text)}」，${esc(b.question.by || '')}・${nice(b.question.resolvedAt)}</div>` : ''}
          <div class="row end"><button class="btn sec sm" onclick="A.boneConfirm('${c.id}')">飼主以電話確認（代為登記）</button></div>`
          : `<div class="row end"><button class="btn" ${bonePhotos(c).length ? '' : 'disabled title="請先上傳骨骼排列照片"'} onclick="A.boneRequest('${c.id}')">傳送骨骼照片請飼主確認</button></div>${bonePhotos(c).length ? `<div class="small muted">會傳送水化完成後上傳的 ${bonePhotos(c).length} 張照片</div>` : '<div class="small muted">請先於下方上傳骨骼排列照片（只有水化完成後上傳的照片會給飼主看）</div>'}`) : ''}`}
    </div>
    ${stH(c, 'ur', 4, pr.urn ? 'done' : b.confirmedAt ? 'now' : 'later', '清洗排列 → 骨灰磨粉 → 掃碼入罐', pr.urn ? '已入罐' : '')}
      <div class="row">
        <label><input type="checkbox" ${pr.wash ? 'checked' : ''} ${b.confirmedAt ? '' : 'disabled'} onchange="A.proc('${c.id}','wash',this.checked)"> 清洗排列</label>
        <label><input type="checkbox" ${pr.grind ? 'checked' : ''} ${pr.wash ? '' : 'disabled'} onchange="A.proc('${c.id}','grind',this.checked)"> 骨灰磨粉</label>
      </div>
      ${pr.urn ? `<div class="okbox">${ico('check')} 已掃碼核對並入罐（${urn ? esc(urn.name) : '方案標準罐'}）${pr.urnAt ? '・' + nice(pr.urnAt) : ''}　<a href="javascript:void(0)" class="small" onclick="A.proc('${c.id}','urn',false)">取消入罐</a></div>`
      : `<div class="row" style="margin-top:8px"><input id="urnScan" class="mono" placeholder="掃描水化籃上的條碼" style="width:200px" ${pr.grind ? '' : 'disabled'} onkeydown="if(event.key==='Enter')A.urnScan('${c.id}')"><button class="btn" ${pr.grind ? '' : 'disabled'} onclick="A.urnScan('${c.id}')">核對並入罐（${urn ? esc(urn.name) : '方案標準罐'}）</button>${pr.grind ? '' : whyNot(['骨灰磨粉'])}</div>
        <div class="small muted" style="margin-top:4px">骨灰罐貼上本案標籤後，掃描水化籃條碼核對相同才入罐${pr.grind ? `。示範用：<a href="javascript:void(0)" class="mono" onclick="document.getElementById('urnScan').value='${c.code}'">${c.code}</a>（點一下填入）` : ''}</div>`}
    </div>`;
}
A.suggestAqua = id => {
  const c = getCase(id); const s = suggestSlot('machine', '水化技師', DUR.aqua, 'aqua', c, today());
  if (!s) { $('#aqMsg').innerHTML = '<div class="errbox">兩週內找不到可用時段</div>'; return; }
  $('#aqStart').value = s.start; $('#aqMachine').value = s.resId; $('#aqTech').value = s.staffId;
  $('#aqMsg').innerHTML = `<div class="infobox">建議：${nice(s.start)}・${resource(s.resId).name}・${staffName(s.staffId)}</div>`;
};
A.lockAqua = id => {
  const c = getCase(id); const start = $('#aqStart').value, mid = $('#aqMachine').value; let tid = $('#aqTech').value;
  if (!start) { $('#aqMsg').innerHTML = '<div class="errbox">請選擇時間</div>'; return; }
  const end = fmtDT(addMin(parseDT(start), DUR.aqua)); const errs = [];
  resourceConflicts(mid, start, end, c.id, 'aqua').forEach(e => errs.push(`${resource(mid).name} 已排「${e.c.pet.name}」（${nice(e.start).slice(5)}–${hm(e.end)}）`));
  if (tid) { const st = staff(tid); if (!worksAt(st, start, end)) errs.push(`${st.name} 這個時段不在班（${dowLabel(start)} ${shiftText(rosterCode(st, start.slice(0, 10)))}）`); staffConflicts(tid, start, end, c.id, 'aqua').forEach(e => errs.push(`${st.name} 同時段已有「${e.c.pet.name}」${EV_LABEL[e.kind]}`)); }
  else { const st = autoStaff('水化技師', start, end, c.id, 'aqua'); if (st) tid = st.id; else errs.push('此時段沒有可派的水化技師'); }
  if (errs.length) { $('#aqMsg').innerHTML = `<div class="errbox">${ico('x')} 撞期，無法鎖定：<br>${errs.map(esc).join('<br>')}</div>`; return; }
  const oldT = c.aqua?.techId, oldO = c.owners.s4;
  c.aqua = { machineId: mid, start, techId: tid }; c.owners.s4 = tid;
  if (oldT && oldT !== tid) onUnassigned(c, oldT, ['aqua', 'owner:s4'], '水化', start);
  else if (oldO && oldO !== tid) onUnassigned(c, oldO, ['owner:s4'], `${stage('s4').name}負責人`);
  addLog(c, `鎖定 ${resource(mid).name} ${nice(start)}・技師 ${staffName(tid)}`); onAquaLocked(c); save(); render();
};
A.aquaStart = id => {
  const c = getCase(id); const scan = $('#aqScan').value;
  if (!verifyScan(c, scan)) { toast('條碼不符！禁止開始水化', 'x'); addLog(c, `水化前掃碼失敗（輸入：${scan || '空白'}）`); onScanMismatch(c, '水化前', scan); save(); return; }
  c.aqua.startedAt = nowDT(); if (c.freezer && !c.freezer.outAt) c.freezer.outAt = nowDT();
  addLog(c, `掃碼核對成功，${resource(c.aqua.machineId).name} 開始水化；出冰櫃（共 ${freezerDays(c)} 天）`); save(); render();
};
A.aquaDone = id => { const c = getCase(id); c.aqua.doneAt = nowDT(); addLog(c, '水化作業完成'); save(); render(); };
A.boneMethod = (id, m) => { const c = getCase(id); c.bone = { method: m }; save(); render(); };
A.boneRequest = id => {
  const c = getCase(id), again = !!c.bone.requestedAt;
  if (!bonePhotos(c).length) return toast('請先上傳骨骼排列照片');
  c.bone.requestedAt = nowDT(); boneQClose(c, '已補拍照片重新傳送');
  notify(c, again ? `已補上${c.pet.name}的骨骼照片，請至進度頁查看，確認無誤後按下「確認」。` : `${c.pet.name}的骨骼已清理排列，請至進度頁查看照片並按下「確認」。`);
  addLog(c, again ? '重新傳送骨骼照片給飼主確認' : '傳送骨骼照片請飼主確認'); save(); render();
};
A.boneConfirm = id => { const c = getCase(id); c.bone.confirmedAt = nowDT(); boneQClose(c, '已電話說明'); addLog(c, `骨骼確認完成（${c.bone.method}）`); save(); render(); };
function boneQClose(c, how) {
  const q = c.bone?.question; if (!q || q.resolvedAt) return;
  q.resolvedAt = nowDT(); q.by = `${actor().name}${how}`;
  voidTasks(c.id, null, ['boneq']);
}
A.boneQDone = id => { const c = getCase(id); boneQClose(c, '已向飼主說明'); addLog(c, '已向飼主說明骨骼照片的疑問'); save(); render(); toast('已記錄，等飼主在進度頁確認'); };
A.urnScan = id => {
  const c = getCase(id), scan = $('#urnScan').value;
  if (!c.processing.grind) return;
  if (!verifyScan(c, scan)) { toast('條碼不符！請確認骨灰是否來自本案的水化籃', 'x'); addLog(c, `入罐掃碼失敗（輸入：${scan || '空白'}）`); onScanMismatch(c, '入罐', scan); save(); return; }
  c.processing.urn = true; c.processing.urnAt = nowDT(); addLog(c, '掃碼核對成功，骨灰入罐'); save(); render();
};
A.proc = (id, k, v) => { const c = getCase(id); c.processing[k] = v; if (!v) { if (k === 'wash') c.processing.grind = c.processing.urn = false; if (k === 'grind') c.processing.urn = false; } addLog(c, `${v ? '完成' : '取消'}：${{ wash: '清洗排列', grind: '骨灰磨粉', urn: '入罐' }[k]}`); save(); render(); };

function panelS5(c) {
  const r = c.ret || {}, rp = c.reopens?.at(-1);
  const signMiss = [!r.method && '選擇返家方式', r.method && !r.scanAt && '交付前掃碼', r.method === '宅配' && !r.shippedAt && '寄出並通知飼主'].filter(Boolean);
  return `${rp ? `<div class="warnbox">${ico('alert')} 本案曾於 ${nice(rp.closedAt || rp.at)} 結案，${esc(rp.by)} 在 ${nice(rp.at)} 重新開啟：${esc(rp.reason)}</div>` : ''}
    ${stH(c, 'so', 1, c.subOrders.every(o => o.status === '已交付') ? 'done' : 'now', '委外紀念品子單追蹤', c.subOrders.length ? '全部交付' : '沒有委外')}
      ${c.subOrders.length ? `<table><tr><th>品項</th><th>廠商</th><th>狀態</th><th></th></tr>${c.subOrders.map(o => { const i = SUB_FLOW.indexOf(o.status); return `<tr><td>${esc(o.name)}</td><td><input value="${esc(o.vendor)}" style="width:100px" onchange="A.subVendor('${c.id}','${o.id}',this.value)"></td><td><span class="badge ${o.status === '已交付' ? 'green' : 'amber'}">${o.status}</span>${o.orderedAt ? `<div class="small muted">下單 ${nice(o.orderedAt).slice(5, 10)}</div>` : ''}</td><td>${i < SUB_FLOW.length - 1 ? `<button class="btn sec sm" onclick="A.subNext('${c.id}','${o.id}')">→ ${SUB_FLOW[i + 1]}</button>` : ''}</td></tr>`; }).join('')}</table>` : '<div class="muted small">本案沒有委外紀念品</div>'}
    </div>
    ${stH(c, 'rm', 2, r.method && (r.method !== '司機送回' || r.driverId) ? 'done' : 'now', '返家安排', r.method ? r.method + (r.method === '司機送回' && r.start ? `・${nice(r.start).slice(5)}` : r.method === '自取' && r.pickAt ? `・${nice(r.pickAt).slice(5)}` : '') : '')}
      <div class="row">${RET_METHODS.map(m => `<label><input type="radio" name="ret" ${r.method === m ? 'checked' : ''} ${r.shippedAt ? 'disabled' : ''} onchange="A.retMethod('${c.id}','${m}')"> ${m}</label>`).join('')}</div>
      ${r.method === '司機送回' ? `<div class="row" style="margin-top:8px"><input type="datetime-local" id="retStart" value="${r.start || ''}"><button class="btn sec" onclick="A.retDispatch('${c.id}')">依班表派司機</button></div>${r.driverId ? `<div class="okbox">${ico('home')} ${nice(r.start)} 由 ${staffName(r.driverId)} 送回 ${esc(c.customer.address)}</div>` : ''}` : ''}
      ${r.method === '自取' ? `<div class="row" style="margin-top:8px"><span class="muted small">約定取件</span><input type="datetime-local" id="retPick" value="${r.pickAt || ''}"><button class="btn sec" onclick="A.retPickup('${c.id}')">${r.pickAt ? '改時間並通知飼主' : '通知飼主取件時間'}</button></div>${r.pickAt ? `<div class="okbox">${ico('home')} ${nice(r.pickAt)} 到店取件・${c.customer.line ? '已通知飼主' : '飼主沒有 LINE，請電話告知'}</div>` : ''}` : ''}
    </div>
    ${stH(c, 'rs', 3, r.scanAt && (r.method !== '宅配' || r.shippedAt) ? 'done' : r.method ? 'now' : 'later', '交付前掃碼核對骨灰罐', r.method === '宅配' && r.shippedAt ? `已寄出・${esc(r.tracking || '')}` : r.scanAt ? '核對無誤' : '')}
      ${!r.method ? '<div class="muted small">先選返家方式</div>' : r.scanAt ? `<div class="okbox">${ico('check')} ${esc(r.scanBy || '')} 於 ${nice(r.scanAt)} 核對無誤</div>`
      : `<div class="row"><input id="retScan" class="mono" placeholder="掃描骨灰罐上的條碼" style="width:200px" onkeydown="if(event.key==='Enter')A.retScan('${c.id}')"><button class="btn" onclick="A.retScan('${c.id}')">核對</button></div>
        <div class="small muted" style="margin-top:4px">${r.method === '宅配' ? '裝箱前' : r.method === '司機送回' ? '司機出發前' : '交給飼主前'}掃描，避免拿錯。示範用：<a href="javascript:void(0)" class="mono" onclick="document.getElementById('retScan').value='${c.code}'">${c.code}</a>（點一下填入）</div>`}
      ${r.method === '宅配' ? `<div class="row" style="margin-top:8px"><input id="retTrack" placeholder="宅配單號" value="${esc(r.tracking || '')}" ${r.shippedAt ? 'disabled' : ''}>${r.shippedAt ? `<span class="badge green">已寄出 ${nice(r.shippedAt).slice(5)}・${c.customer.line ? '已通知飼主' : '飼主沒有 LINE，請電話告知'}</span>` : `<button class="btn sec" ${r.scanAt ? '' : 'disabled'} onclick="A.retShip('${c.id}')">寄出並通知飼主</button>${r.scanAt ? '' : whyNot(['交付前掃碼'])}`}</div>` : ''}
    </div>
    ${stH(c, 'sg', 4, c.sign?.at ? 'done' : signMiss.length ? 'later' : 'now', r.method === '宅配' ? '飼主收到確認' : '簽收', c.sign?.at ? `${esc(c.sign.by)}・${nice(c.sign.at).slice(5)}` : '')}
      ${c.sign?.at ? `<div class="okbox">${ico('check')} ${esc(c.sign.by)} 於 ${nice(c.sign.at)} ${r.method === '宅配' ? '確認收到' : '簽收'}</div>` : `<div class="row"><input id="signer" placeholder="簽收人姓名" value="${esc(c.customer.name)}"><button class="btn" ${signMiss.length ? 'disabled' : ''} onclick="A.sign('${c.id}')">${ico('check')} ${r.method === '宅配' ? '飼主已收到' : '簽收'}</button>${whyNot(signMiss)}</div>`}
      ${c.hospitalId ? `<div class="small muted" style="margin-top:6px">結案時將自動計入轉介醫院分潤：${hospital(c.hospitalId).name} ${hospital(c.hospitalId).share}% × 方案金額 ${money(planPrice(c))} = ${money(planPrice(c) * hospital(c.hospitalId).share / 100)}</div>` : ''}
    </div>`;
}
A.subNext = (id, oid) => { const c = getCase(id); const o = c.subOrders.find(x => x.id === oid); const i = SUB_FLOW.indexOf(o.status); o.status = SUB_FLOW[i + 1]; if (o.status === '委外製作中') o.orderedAt = nowDT(); addLog(c, `委外子單「${o.name}」→ ${o.status}`); if (o.status === '已回件') notify(c, `${c.pet.name}的「${o.name}」已完成製作。`); save(); render(); };
A.subVendor = (id, oid, v) => { const c = getCase(id); c.subOrders.find(x => x.id === oid).vendor = v; save(); };
A.retMethod = (id, m) => { const c = getCase(id), old = c.ret?.driverId, at = c.ret?.start; if (c.ret?.shippedAt) return render(); c.ret = { method: m, scanAt: c.ret?.scanAt, scanBy: c.ret?.scanBy }; addLog(c, `返家方式：${m}`); if (old) onUnassigned(c, old, ['ret'], '返家送回', at); save(); render(); };
A.retDispatch = id => {
  const c = getCase(id); const start = $('#retStart').value; if (!start) return toast('請選擇送回時間');
  const st = autoStaff('司機', start, fmtDT(addMin(parseDT(start), DUR.ret)), c.id, 'ret');
  if (!st) return toast('此時段沒有可派的司機');
  const old = c.ret?.driverId;
  c.ret = { ...c.ret, method: '司機送回', start, driverId: st.id }; addLog(c, `返家派車 ${nice(start)} → ${st.name}`);
  if (old && old !== st.id) onUnassigned(c, old, ['ret'], '返家送回', start);
  notify(c, `將於 ${nice(start)} 由 ${st.name} 送${c.pet.name}回家。`); onReturnDispatched(c); save(); render();
};
A.retScan = id => {
  const c = getCase(id), scan = $('#retScan').value;
  if (!verifyScan(c, scan)) { toast('條碼不符！這不是本案的骨灰罐', 'x'); addLog(c, `交付前掃碼失敗（輸入：${scan || '空白'}）`); onScanMismatch(c, '返家交付前', scan); save(); return; }
  c.ret.scanAt = nowDT(); c.ret.scanBy = actor().name; addLog(c, '交付前掃碼核對骨灰罐成功'); save(); render();
};
A.retShip = id => {
  const c = getCase(id), no = $('#retTrack').value.trim();
  if (!c.ret.scanAt) return toast('請先掃碼核對骨灰罐');
  if (!no) return toast('請填宅配單號');
  Object.assign(c.ret, { tracking: no, shippedAt: nowDT() }); addLog(c, `宅配寄出，單號 ${no}`);
  notify(c, `${c.pet.name}已經寄出，宅配單號 ${no}，預計 1–2 天送達。收到後請確認包裝完好，有任何問題請直接回覆我們。`); save(); render();
};
A.retPickup = id => {
  const c = getCase(id), at = $('#retPick').value; if (!at) return toast('請選擇取件時間');
  const again = !!c.ret.pickAt; c.ret.pickAt = at; addLog(c, `${again ? '改約' : '約定'}自取 ${nice(at)}`);
  notify(c, `${again ? '取件時間已改為' : `${c.pet.name}可以回家了，已為您保留`} ${nice(at)} 到店取件，請攜帶證件。需要改時間請直接回覆 LINE。`); save(); render();
};
A.sign = id => { const c = getCase(id); c.sign = { at: nowDT(), by: $('#signer').value.trim() || c.customer.name }; addLog(c, `飼主簽收（${c.sign.by}）`); save(); render(); };

function panelClosed(c) {
  return `<div class="okbox">已於 ${nice(c.closedAt)} 結案</div>
    <div class="kv" style="margin-top:8px"><dt>方案</dt><dd>${esc(planOf(c)?.name || '—')}</dd><dt>總收款</dt><dd>${money(paid(c))}</dd><dt>冰存天數</dt><dd>${freezerDays(c)} 天</dd>
    <dt>醫院分潤</dt><dd>${c.share ? `${hospital(c.share.hospitalId)?.name} ${c.share.rate}% = ${money(c.share.amount)}` : '—'}</dd><dt>返家</dt><dd>${esc(c.ret?.method || '—')}</dd><dt>紀念頁</dt><dd><a href="#/p/memorial/${c.id}">開啟追思頁</a></dd></div>
    ${c.reopens?.length ? `<div class="small muted" style="margin-top:6px">曾重新開啟：${c.reopens.map(r => `${nice(r.at)} ${esc(r.by)}（${esc(r.reason)}）`).join('；')}</div>` : ''}
    <div class="row end" style="margin-top:8px"><span class="small muted">紀念品要重做、資料要更正時使用</span><button class="btn sec sm" ${lockAttr('reopen')} onclick="A.reopen('${c.id}')">重新開啟</button></div>`;
}
const REOPEN_REASONS = ['紀念品要重做或補做', '飼主要求更正資料或發票', '返家物品有問題', '誤按結案'];
A.reopen = id => {
  if (!guard('reopen')) return;
  const c = getCase(id);
  openModal(`<h2>重新開啟 ${esc(c.pet.name)}</h2><p class="muted small">案件會回到「${stage('s5').name}」，處理完再簽收結案。${c.share ? '轉介醫院分潤會先取消，重新結案時再計算。' : ''}</p>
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
  const ev = events();
  const dayEv = d => ev.filter(e => e.start.startsWith(d)).sort((a, b) => a.start.localeCompare(b.start));
  const evLine = e => {
    if (e.kind === 'pickup') return null;
    return `<div class="ev ${e.kind}" onclick="event.stopPropagation();location.hash='#/case/${e.c.id}'">${hm(e.start)} ${EV_LABEL[e.kind]}${e.res ? '・' + resource(e.res)?.name : ''}<br><b>${esc(e.c.pet.name)}</b>・${e.staff.map(staffName).join('、')}</div>`;
  };
  const routes = d => {
    const g = {};
    ev.filter(e => e.kind === 'pickup' && e.start.startsWith(d)).forEach(e => { const k = e.c.pickup.slot + '|' + e.c.pickup.driverId; (g[k] ||= []).push(e.c); });
    return Object.entries(g).sort().map(([k, cs]) => { const [slot, did] = k.split('|'); return `<div class="ev pickup">${ico('truck')} ${PICKUP_SLOTS[slot].name.split(' ')[0]} ${staffName(did)}（${cs.length}/${ROUTE_CAP}）<br>${cs.map(x => `<a href="#/case/${x.id}" onclick="event.stopPropagation()">${esc(x.pet.name)}</a>`).join(' → ')}</div>`; }).join('');
  };
  const sel = UI.day; const sev = dayEv(sel);
  const rows = [...S.resources.map(r => ({ lab: ico(r.type === 'machine' ? 'drop' : 'candle') + ' ' + r.name, list: sev.filter(e => e.res === r.id), off: false })),
    ...S.staff.filter(s => s.role !== '店長' && s.role !== '客服' && isActive(s, sel)).map(s => ({ lab: `${s.name} <span class="muted small">${s.role}</span>`, list: sev.filter(e => e.staff.includes(s.id)), off: !worksOn(s, sel), code: rosterCode(s, sel), oc: isOncall(s.id, sel) }))];
  const pos = e => { const s = parseDT(e.start), en = parseDT(e.end); const m0 = 8 * 60, span = 13 * 60; const a = Math.max(0, s.getHours() * 60 + s.getMinutes() - m0), b = Math.min(span, en.getHours() * 60 + en.getMinutes() - m0 + (en.getDate() !== s.getDate() ? 24 * 60 : 0)); return `left:${a / span * 100}%;width:${Math.max(2, (b - a) / span * 100)}%`; };
  return adminShell('calendar', `
    <div class="page-head"><div><h1>行事曆與自動派工</h1><div class="muted">所有排程由案件推導；鎖定時段時會檢查場地、機台與人員班表，撞期即擋下</div></div><span class="sp"></span>
      <button class="btn sec" onclick="UI.week=fmtDate(addDays(parseDate('${days[0]}'),-7));render()">${ico('left')} 上週</button>
      <button class="btn sec" onclick="UI.week=null;UI.day=today();render()">本週</button>
      <button class="btn sec" onclick="UI.week=fmtDate(addDays(parseDate('${days[0]}'),7));render()">下週 ${ico('right')}</button></div>
    <div class="legend" style="margin-bottom:8px">${Object.entries(EV_LABEL).map(([k, l]) => `<span><i class="bar ${k}" style="position:static;display:inline-block"></i>${l}</span>`).join('')}</div>
    <div class="week">${days.map(d => `<div class="day ${d === today() ? 'today' : ''} ${d === sel ? 'sel' : ''}" onclick="UI.day='${d}';UI.week='${days[0]}';render()">
      <div class="dh">${d.slice(5)} ${dowLabel(d)}</div>${routes(d)}${dayEv(d).map(evLine).filter(Boolean).join('')}</div>`).join('')}</div>
    <div class="card" style="margin-top:14px"><h3>${sel} ${dowLabel(sel)}・資源與人員時間軸</h3>
      <div class="tl"><div class="tl-grid">
        <div class="tl-hours"><div></div><div class="hs">${Array.from({ length: 13 }, (_, i) => `<div>${8 + i}:00</div>`).join('')}</div></div>
        ${rows.map(r => `<div class="tl-row ${r.off ? 'off' : ''}"><div class="lab">${r.lab}${r.code ? ` <span class="sh sh-${r.code}" title="${shiftText(r.code)}">${r.code === '班' ? '固' : r.code}</span>` : ''}${r.oc ? ` <span class="sh sh-oc" title="夜間待命 ${ONCALL_HOURS}">${ico('moon')}</span>` : ''}</div><div class="lane">${r.list.map(e => `<div class="bar ${e.kind}" style="${pos(e)}" title="${EV_LABEL[e.kind]}｜${esc(e.c.pet.name)}｜${hm(e.start)}–${hm(e.end)}" onclick="location.hash='#/case/${e.c.id}'">${EV_LABEL[e.kind]}・${esc(e.c.pet.name)}</div>`).join('')}</div></div>`).join('')}
      </div></div></div>`);
}

/* ---------- 客戶與寵物 ---------- */
function viewCustomers() {
  const g = {};
  S.cases.forEach(c => { const k = c.customer.phone || c.id; (g[k] ||= { cust: c.customer, cases: [] }).cases.push(c); });
  const list = Object.values(g).sort((a, b) => b.cases[0].createdAt.localeCompare(a.cases[0].createdAt));
  return adminShell('customers', `
    <div class="page-head"><div><h1>客戶與寵物</h1><div class="muted">以電話歸戶；同一飼主多隻寵物會合併顯示</div></div><span class="sp"></span><button class="btn sec" onclick="A.exportCSV()">匯出 CSV</button></div>
    <div class="card"><table><tr><th>飼主</th><th>電話</th><th>LINE</th><th>寵物／案件</th><th class="num">累計消費</th></tr>
      ${list.map(x => `<tr><td>${esc(x.cust.name)}</td><td class="mono">${esc(x.cust.phone)}</td><td>${esc(x.cust.line || '—')}</td>
        <td>${x.cases.map(c => `<a href="#/case/${c.id}">${esc(c.pet.name)}</a> ${pill(c.status)} <span class="muted small mono">${c.no}</span>`).join('<br>')}</td>
        <td class="num">${money(x.cases.reduce((s, c) => s + paid(c), 0))}</td></tr>`).join('')}</table></div>`);
}
A.exportCSV = () => {
  const rows = [['案件編號', '狀態', '建立', '結案', '來源', '飼主', '電話', '寵物', '種類', '體重', '方案', '總額', '已收', '轉介醫院', '分潤']];
  S.cases.forEach(c => rows.push([c.no, stage(c.status).name, c.createdAt, c.closedAt || '', c.source, c.customer.name, c.customer.phone, c.pet.name, c.pet.species, c.pet.weight, plan(c.planId)?.name || '', billTotal(c), paid(c), hospital(c.hospitalId)?.name || '', c.share?.amount || '']));
  const csv = '' + rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `cases-${today()}.csv`; a.click();
};

/* ---------- 方案與加購品 ---------- */
function viewCatalog() {
  return adminShell('catalog', `
    <div class="page-head"><div><h1>方案與加購品</h1><div class="muted">改價格只影響之後新選的方案與加購；已建立的案件維持當時的價格</div></div></div>
    ${roBanner('price', '這頁只能檢視，價格與商城上架由店長調整。')}
    <fieldset class="plain" ${can('price') ? '' : 'disabled'}>
    <div class="card"><h3>服務方案（依體重計價）</h3><table><tr><th>名稱</th><th>說明</th><th class="num">基本價</th><th class="num">含 kg</th><th class="num">超過每 kg</th><th class="num">告別式（分鐘）</th><th>含投影片</th></tr>
      ${S.plans.map((p, i) => `<tr><td><input value="${esc(p.name)}" onchange="A.cat('plans',${i},'name',this.value)"></td><td><input value="${esc(p.desc)}" style="width:100%" onchange="A.cat('plans',${i},'desc',this.value)"></td>
        ${['base', 'baseKg', 'perKg', 'cer'].map(k => `<td class="num"><input type="number" min="0" value="${p[k] ?? 0}" style="width:90px" onchange="A.cat('plans',${i},'${k}',+this.value)"></td>`).join('')}
        <td><input type="checkbox" ${p.slides ? 'checked' : ''} onchange="A.cat('plans',${i},'slides',this.checked)"></td></tr>`).join('')}</table>
      <p class="small muted">告別式填 0＝不含告別式。選了不含告別式的方案又要辦告別式（或反過來），系統會請你改方案並重傳報價。沒有含投影片、也沒加購投影片的案件，儀式前不用檢核投影片。</p></div>
    <div class="card"><h3>加購品 <span class="sp"></span><button class="btn sec sm" onclick="A.addAddonItem()">＋ 新增品項</button></h3>
      <div class="tscroll"><table><tr><th>圖示</th><th>名稱</th><th>分類</th><th class="num">價格</th><th>委外</th><th>廠商</th><th>商城上架</th><th>商城開放到</th></tr>
      ${S.addons.map((a, i) => `<tr><td class="nowrap">${ico(a.icon)} <select onchange="A.cat('addons',${i},'icon',this.value)">${Object.entries(ADDON_ICONS).map(([k, l]) => opt(k, l, a.icon)).join('')}</select></td><td><input value="${esc(a.name)}" onchange="A.cat('addons',${i},'name',this.value)"></td>
        <td><select onchange="A.cat('addons',${i},'cat',this.value)">${ADDON_CATS.map(c => opt(c, c, a.cat)).join('')}</select></td>
        <td class="num"><input type="number" value="${a.price}" style="width:90px" onchange="A.cat('addons',${i},'price',+this.value)"></td>
        <td><input type="checkbox" ${a.outsourced ? 'checked' : ''} onchange="A.cat('addons',${i},'outsourced',this.checked)"></td>
        <td><input value="${esc(a.vendor || '')}" style="width:100px" onchange="A.cat('addons',${i},'vendor',this.value)"></td>
        <td><input type="checkbox" ${a.shop ? 'checked' : ''} onchange="A.cat('addons',${i},'shop',this.checked)"></td>
        <td>${a.shop ? `<select onchange="A.cat('addons',${i},'when',this.value)">${Object.entries(SHOP_WHEN).map(([k, l]) => opt(k, l, shopWhen(a))).join('')}</select>` : '<span class="muted small">—</span>'}</td></tr>`).join('')}</table></div>
      <p class="small muted">飼主在商城只看得到「現在還來得及」的品項：紙紮與紀念品（腳印、毛髮）要在水化開始 2 小時前，儀式品項要在告別式 3 小時前。<br>「紀念品＋委外」會在進入第 5 階段時自動開立子單追蹤；「紙紮代燒」為外購代燒費，與服務一起開立發票。</p></div></fieldset>`);
}
A.cat = (list, i, k, v) => { if (!guard('price')) return render(); S[list][i][k] = v; save(); render(); };
A.addAddonItem = () => { if (!guard('price')) return; S.addons.push({ id: 'a' + uid(), name: '新品項', cat: '紀念品', price: 0, outsourced: false, shop: false, icon: 'gift' }); save(); render(); };

/* ---------- 營運報表 ---------- */
function viewReports() {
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
  const bars = (rows, fmt = v => v) => { const max = Math.max(1, ...rows.map(r => r[1])); return rows.map(([k, v]) => `<div class="hbar"><span>${esc(k)}</span><div class="track"><div class="fill" style="width:${v / max * 100}%"></div></div><span class="val">${fmt(v)}</span></div>`).join('') || '<div class="empty small">無資料</div>'; };
  const byMethod = group(pays.filter(p => p.amount > 0), p => p.method + (p.online ? '（線上）' : ''), p => p.amount);
  const refundSum = -pays.filter(p => p.amount < 0).reduce((s, p) => s + p.amount, 0);
  const byPlan = group(closed, c => plan(c.planId)?.name || '未選', () => 1);
  const bySource = group(created, c => c.source, () => 1);
  const addonRows = group(S.cases.filter(c => c.status !== 'cancelled' && c.payments.some(p => p.at.startsWith(m))).flatMap(c => c.addons), a => lineName(a), a => linePrice(a) * a.qty);
  const shares = group(closed.filter(c => c.share), c => hospital(c.share.hospitalId)?.name || '?', c => c.share.amount);
  const conv = created.length ? Math.round(created.filter(c => c.status !== 'lead').length / created.length * 100) : 0;
  const avgFz = closed.length ? (closed.reduce((s, c) => s + freezerDays(c), 0) / closed.length).toFixed(1) : '—';
  return adminShell('reports', `
    <div class="page-head"><div><h1>營運報表</h1><div class="muted">以收款日計營收、結案日計案量</div></div><span class="sp"></span>
      <select onchange="UI.month=this.value;render()">${(months.includes(m) ? months : [m, ...months]).map(x => opt(x, x, m)).join('')}</select>
      <button class="btn sec" onclick="A.exportCSV()">匯出 CSV</button></div>
    <div class="grid g5" style="margin-bottom:14px">
      <div class="kpi"><div class="l">${+m.slice(5)} 月營收</div><div class="v">${money(rev)}</div>${refundSum ? `<div class="small muted">已扣退款 ${money(refundSum)}</div>` : ''}</div>
      <div class="kpi"><div class="l">結案數</div><div class="v">${closed.length}</div></div>
      <div class="kpi"><div class="l">新進線</div><div class="v">${created.length}</div></div>
      <div class="kpi"><div class="l">潛客轉單率</div><div class="v">${conv}%</div></div>
      <div class="kpi"><div class="l">平均冰存天數</div><div class="v">${avgFz}</div></div>
    </div>
    <div class="grid g2">
      <div class="card"><h3>收款方式</h3>${bars(byMethod, money)}</div>
      <div class="card"><h3>進線來源</h3>${bars(bySource, v => v + ' 件')}</div>
      <div class="card"><h3>結案方案分布</h3>${bars(byPlan, v => v + ' 件')}</div>
      <div class="card"><h3>加購品銷售</h3>${bars(addonRows, money)}</div>
    </div>
    <div class="card"><h3>轉介醫院分潤（本月結案）</h3>
      <table><tr><th>醫院</th><th>案件</th><th class="num">分潤基準</th><th class="num">分潤金額</th></tr>
      ${closed.filter(c => c.share).map(c => `<tr class="click" onclick="location.hash='#/case/${c.id}'"><td>${esc(hospital(c.share.hospitalId)?.name)}</td><td>${esc(c.pet.name)} <span class="mono small muted">${c.no}</span></td><td class="num">${money(c.share.base)} × ${c.share.rate}%</td><td class="num">${money(c.share.amount)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">本月無分潤</td></tr>'}
      ${shares.length ? `<tr><th colspan="3">合計</th><th class="num">${money(shares.reduce((s, x) => s + x[1], 0))}</th></tr>` : ''}</table></div>`);
}

/* ---------- 班表與設定 ---------- */
function viewSettings() {
  const roles = ['客服', '司機', '美容師', '禮儀師', '水化技師', '精工', '店長'];
  return adminShell('settings', `
    <div class="page-head"><div><h1>員工與設定</h1><div class="muted">員工、轉介醫院、場地與機台</div></div></div>
    ${roBanner('staff', '這頁只能檢視，員工、職務、分潤與設備由店長調整。')}
    <fieldset class="plain" ${can('staff') ? '' : 'disabled'}>
    <div class="card"><h3>員工 <span class="sp"></span><button class="btn sec sm" onclick="A.addStaff()">＋ 新增員工</button></h3>
      <table><tr><th>姓名</th><th>職務</th><th>今天班別</th><th>狀態</th><th></th></tr>
      ${S.staff.map((s, i) => `<tr class="${isActive(s) ? '' : 'off'}"><td><input value="${esc(s.name)}" style="width:110px" onchange="S.staff[${i}].name=this.value;save();render()"></td>
        <td><select onchange="A.setRole(${i},this.value)">${roles.map(r => opt(r, r, s.role)).join('')}</select></td>
        <td class="nowrap">${shiftText(rosterCode(s, today()))}</td>
        <td class="nowrap">${!s.leftAt ? '<span class="badge green">在職</span>' : isActive(s) ? `<span class="badge amber">${s.leftAt.slice(5)} 起離職</span>` : `<span class="badge">已離職（${s.leftAt}）</span>`}</td>
        <td class="nowrap" style="text-align:right">${s.leftAt ? `<button class="btn ghost sm" onclick="A.staffBack('${s.id}')">恢復在職</button>` : `<button class="btn ghost sm" onclick="A.staffLeave('${s.id}')">${ico('userx')} 離職停用</button>`}</td></tr>`).join('')}</table>
      <p class="small muted" style="margin-bottom:0">排班、劃休與打卡請到「<a href="#/roster">排班與出勤</a>」。</p></div>
    <div class="grid g2">
      <div class="card"><h3>轉介醫院與分潤 <span class="sp"></span><button class="btn sec sm" onclick="S.hospitals.push({id:'hp'+uid(),name:'新醫院',share:10});save();render()">＋ 新增</button></h3>
        <table><tr><th>醫院</th><th class="num">分潤 %</th><th class="num">累計轉介</th></tr>
        ${S.hospitals.map((h, i) => `<tr><td><input value="${esc(h.name)}" onchange="S.hospitals[${i}].name=this.value;save()"></td><td class="num"><input type="number" value="${h.share}" style="width:70px" onchange="S.hospitals[${i}].share=+this.value;save();render()"></td><td class="num">${S.cases.filter(c => c.hospitalId === h.id).length}</td></tr>`).join('')}</table>
        <p class="small muted">分潤基準：方案金額（不含加購與代燒）。可依合約調整。</p></div>
      <div class="card"><h3>場地、機台與冰櫃</h3>
        <table>${S.resources.map((r, i) => `<tr><td><input value="${esc(r.name)}" onchange="S.resources[${i}].name=this.value;save()"></td><td>${r.type === 'machine' ? '水化機' : '禮廳'}</td></tr>`).join('')}</table>
        <div class="row" style="margin-top:8px"><button class="btn sec sm" onclick="S.resources.push({id:'m'+uid(),name:'水化機 新',type:'machine'});save();render()">＋ 水化機</button><button class="btn sec sm" onclick="S.resources.push({id:'h'+uid(),name:'禮廳 新',type:'hall'});save();render()">＋ 禮廳</button>
          <span class="sp"></span>冰櫃格數 <input type="number" min="1" value="${S.freezerSlots}" style="width:70px" onchange="A.setFreezerSlots(this.value)"></div></div>
    </div></fieldset>
    <div class="card"><h3>${ico('lock')} 權限（依職務）</h3>
      <table><tr><th>操作</th><th>可以操作的職務</th></tr>${Object.values(PERMS).map(p => `<tr><td>${p.name}</td><td>${p.roles.join('、')}</td></tr>`).join('')}</table>
      <p class="small muted" style="margin-bottom:0">其他操作（推進案件、派工、上傳照片、打卡、申請劃休）所有員工都可以做，每一步都會記下是誰做的。原型用右上角「登入身分」切換；正式版是每個人用自己的帳號登入。</p></div>`);
}
A.setRole = (i, v) => {
  if (!guard('staff')) return render();
  const st = S.staff[i];
  if (st.role === '店長' && v !== '店長' && S.staff.filter(s => s.role === '店長' && !s.leftAt).length <= 1) { toast('至少要保留一位店長', 'alert'); return render(); }
  st.role = v; save(); render();
};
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
  if (sid === actor().id) return toast('不能停用自己的帳號，請由另一位店長操作', 'alert');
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
  sel = sel && staff(sel) ? sel : S.actorId;
  const st = staff(sel), tab = UI.lineTab || 'line';
  const oncallNow = !!openCallout(sel) || isOncall(sel, today()) || (new Date().getHours() < 8 && isOncall(sel, dayOffset(-1)));
  const list = S.staff.filter(s => isActive(s) || s.id === sel).map(s => ({ s, un: staffUnread(s.id), pend: S.staffMsgs.filter(m => m.to === s.id && pendingAck(m)).length }));
  const shown = S.staffMsgs.filter(m => m.to === sel && (tab === 'line' ? m.via !== 'app' : inInbox(m))).sort((a, b) => a.at.localeCompare(b.at));
  let changed = false;
  shown.forEach(m => { if (!m.readAt) { m.readAt = nowDT(); changed = true; } });
  if (changed) save();
  const stats = monthlyPushStats();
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
A.lineAck = mid => { const m = S.staffMsgs.find(x => x.id === mid); m.ackAt = nowDT(); m.readAt ||= m.ackAt; const c = m.caseId && getCase(m.caseId); if (c && m.kind === 'task') addLog(c, `${staffName(m.to)} 在 LINE 回覆「收到」：${m.title}`, staffName(m.to)); save(); render(); };
A.lineQuick = (mid, a) => {
  const m = S.staffMsgs.find(x => x.id === mid); const c = getCase(m.caseId); if (!QUICK[a].ok(c)) return;
  const prev = S.actorId; S.actorId = m.to; QUICK[a].run(c); S.actorId = prev;
  m.ackAt ||= nowDT(); save(); render(); toast(`${staffName(m.to)}：${QUICK[a].label}（已回寫系統）`);
};
A.runJob = k => { const n = runJob(k); save(); render(); toast(`${JOBS[k].name}：發出 ${n} 則`); };
A.ics = id => {
  const { text, count } = icsFor(id);
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/calendar' })); a.download = `${staff(id).name}-工作行程.ics`; a.click();
  toast(`已匯出 ${count} 個行程`);
};

/* ---------- 排班與出勤（月曆輪休＋LINE 打卡） ---------- */
function viewRoster() {
  const m = UI.rosterMonth || monthOf(today()), dates = monthDates(m), brush = UI.brush || '休', d0 = today();
  const iss = rosterIssues(m);
  const ad = UI.attDate && UI.attDate < d0 ? UI.attDate : d0, isToday = ad === d0, todo = punchTodo(monthOf(d0));
  const flog = (S.punchLog || []).filter(x => monthOf(x.date) === m).sort((a, b) => b.at.localeCompare(a.at));
  const coverBad = new Set(iss.filter(x => x.type === 'cover').map(x => x.date));
  const cellBad = new Set(iss.filter(x => x.sid).map(x => x.sid + '|' + x.date));
  const pend = S.leaveReqs.filter(r => r.status === 'pending').sort((a, b) => a.date.localeCompare(b.date));
  const hist = S.leaveReqs.filter(r => r.status !== 'pending').slice(-4).reverse();
  const L = lockAttr('roster');
  const ocPend = Object.entries(S.oncallPending || {}).filter(([k, from]) => k.slice(0, 10) >= d0 && oncallOf(k.slice(0, 10), k.slice(11)) !== from);
  const sb = code => `<span class="sh sh-${code}">${code === '班' ? '固' : code}</span>`;
  const attBadges = a => {
    const sh = SHIFTS[a.code], b = [];
    if (!sh.work && !a.in) b.push(`<span class="badge">${sh.name}</span>`);
    if (a.flags.includes('未打卡')) b.push('<span class="badge red">未打卡</span>');
    else if (a.in && !a.out) b.push('<span class="badge blue">上班中</span>');
    if (a.late) b.push(`<span class="badge amber">遲到 ${a.late} 分</span>`);
    if (a.out) b.push(`<span class="badge green">已下班 ${(a.worked / 60).toFixed(1)}h</span>`);
    if (a.ot) b.push(`<span class="badge amber">加班 ${(a.ot / 60).toFixed(1)}h</span>`);
    a.flags.filter(f => !['未打卡', '已更正'].includes(f)).forEach(f => b.push(`<span class="badge amber">${f}</span>`));
    if (a.fixes.length) b.push(`<span class="badge" title="${esc(a.fixes.map(fixText).join('\n'))}">${ico('settings')} 店長已更正</span>`);
    if (a.oncall) b.push(`<span class="badge">${ico('moon')} ${a.date === today() ? '今晚' : '當晚'}待命</span>`);
    return b.join(' ') || '<span class="muted small">尚未到上班時間</span>';
  };
  const report = S.staff.filter(st => !st.leftAt || st.leftAt > dates[0]).map(st => {
    const ds = dates.filter(d => d <= d0), att = ds.map(d => attendanceOf(st.id, d));
    return { st, sched: ds.filter(d => isWork(rosterCode(st, d))).length, days: att.filter(a => a.in).length, lateN: att.filter(a => a.late).length, lateM: att.reduce((s, a) => s + a.late, 0), ot: att.reduce((s, a) => s + a.ot, 0), oc: ds.filter(d => isOncall(st.id, d)).length, coN: att.reduce((s, a) => s + a.callouts.length, 0), coM: att.reduce((s, a) => s + a.calloutMins, 0), abn: att.reduce((s, a) => s + a.flags.filter(f => ['未打卡', '缺下班卡', '位置異常'].includes(f)).length, 0) };
  });
  return adminShell('roster', `
    <div class="page-head"><div><h1>排班與出勤</h1><div class="muted">月曆排班、每週輪休；員工用員工 LINE 帳號打卡與劃休。自動派工只會派給「該時段在班」的人</div></div>
      <div class="row"><button class="btn sec" onclick="UI.rosterMonth=monShift('${m}',-1);render()">${ico('left')} 上月</button><b style="min-width:84px;text-align:center">${m.replace('-', ' 年 ')} 月</b><button class="btn sec" onclick="UI.rosterMonth=monShift('${m}',1);render()">下月 ${ico('right')}</button></div></div>
    ${roBanner('roster', '可以查看班表與出勤；排班、核准劃休、補登打卡與夜間待命由店長操作。自己的打卡與劃休請用員工 LINE。')}
    <div class="card"><h3>${ico('usercheck')} ${isToday ? '今日出勤' : '出勤紀錄'} <input type="date" class="attdate" value="${ad}" max="${d0}" onchange="UI.attDate=this.value;render()">${isToday ? '' : ` <button class="btn ghost sm" onclick="UI.attDate=null;render()">回到今天</button>`}<span class="sp"></span><span class="small">${ico('moon')} ${isToday ? '今晚' : '當晚'}待命：${S.oncallRoles.map(r => `${r} <b>${esc(staffName(oncallOf(ad, r)) || '未排')}</b>`).join('、') || '—'}</span></h3>
      <table><tr><th>員工</th><th>班別</th><th>上班</th><th>下班</th><th>狀態</th><th></th></tr>
      ${S.staff.filter(st => isActive(st, ad)).map(st => { const a = attendanceOf(st.id, ad); a.date = ad; const fx = t => a.fixes.some(x => x.type === t) ? ` <span class="fixmark" title="店長更正">補</span>` : ''; return `<tr class="${a.flags.some(f => ['未打卡', '缺下班卡'].includes(f)) ? 'warnrow' : ''}"><td>${esc(st.name)} <span class="muted small">${st.role}</span></td><td>${sb(a.code)} <span class="small">${SHIFTS[a.code].start ? SHIFTS[a.code].start + '–' + SHIFTS[a.code].end : ''}</span></td><td>${a.in ? hm(a.in) : '—'}${fx('in')}</td><td>${a.out ? hm(a.out) : '—'}${fx('out')}</td><td>${attBadges(a)}</td>
        <td class="nowrap" style="text-align:right"><button class="btn ghost sm" ${L} onclick="A.fixPunch('${st.id}','${ad}')">補登／修改</button>${isToday && isWork(a.code) && !a.out ? ` <button class="btn ghost sm" ${L} onclick="A.leaveToday('${st.id}')">請假並改派</button>` : ''}</td></tr>`; }).join('')}</table>
      ${todo.length ? `<div class="todo"><span class="small"><b>${monthOf(d0).slice(5)} 月待補登 ${todo.length} 筆：</b></span>${todo.slice(0, 8).map(t => `<button class="todochip" ${L} onclick="UI.attDate='${t.date}';render();A.fixPunch('${t.sid}','${t.date}')">${esc(staffName(t.sid))} ${t.date.slice(5)} ${t.flags.join('、')}</button>`).join('')}${todo.length > 8 ? `<span class="small muted">還有 ${todo.length - 8} 筆</span>` : ''}</div>` : ''}</div>
    <div class="grid g2">
      <div class="card"><h3>${ico('beach')} 劃休申請 ${pend.length ? `<span class="badge red">${pend.length}</span>` : ''}</h3>
        ${pend.length ? `<table>${pend.map(r => { const im = leaveImpact(r); return `<tr><td><b>${esc(staffName(r.staffId))}</b> ${r.date.slice(5)} ${dowLabel(r.date)}・${SHIFTS[r.type].name}${r.note ? `<div class="small muted">${esc(r.note)}</div>` : ''}
          ${im.short ? `<div class="small" style="color:var(--red)">核准後當天${staff(r.staffId).role}只剩 ${im.left} 人</div>` : ''}${im.jobs ? `<div class="small" style="color:var(--amber)">當天有 ${im.jobs} 個派工，核准後自動改派</div>` : ''}</td>
          <td class="nowrap" style="text-align:right"><button class="btn sm" ${L} onclick="A.leaveDecide('${r.id}',true)">核准</button> <button class="btn ghost sm" ${L} onclick="A.leaveDecide('${r.id}',false)">退回</button></td></tr>`; }).join('')}</table>` : '<div class="muted small">沒有待審的申請</div>'}
        ${hist.length ? `<div class="small muted" style="margin-top:8px">最近處理：${hist.map(r => `${esc(staffName(r.staffId))} ${r.date.slice(5)} ${r.status === 'approved' ? '已核准' : '已退回'}${r.by ? `（${esc(staff(r.by)?.name || r.by)}）` : ''}`).join('、')}</div>` : ''}
        <p class="small muted" style="margin-bottom:0">員工在員工 LINE 帳號按「劃休」送出申請；結果放在系統收件匣。</p></div>
      <div class="card"><h3>${ico('alert')} 規則檢查 ${iss.length ? `<span class="badge red">${iss.length}</span>` : '<span class="badge green">全部符合</span>'}</h3>
        ${iss.length ? `<ul class="issues">${iss.slice(0, 12).map(x => `<li class="t-${x.type}">${x.caseId ? `<a href="#/case/${x.caseId}">${esc(x.msg)}</a>` : esc(x.msg)}</li>`).join('')}</ul>${iss.length > 12 ? `<div class="small muted">還有 ${iss.length - 12} 項</div>` : ''}` : '<div class="muted small">一例一休、連續上班、最低人力、派工時段都沒有問題</div>'}
        <div class="row" style="margin-top:8px;flex-wrap:wrap"><span class="small">夜間待命職務</span>${ONCALL_ROLE_CHOICES.map(r => `<label class="small"><input type="checkbox" ${L} ${S.oncallRoles.includes(r) ? 'checked' : ''} onchange="A.oncallRole('${r}',this.checked,'${m}')"> ${r}</label>`).join('')}</div>
        <div class="row" style="margin-top:6px;flex-wrap:wrap"><span class="small">每天最低人力</span>${COVER_ROLES.map(r => `<label class="small">${r} <input type="number" ${L} min="0" max="5" value="${S.minCover[r] || 0}" style="width:48px" onchange="S.minCover['${r}']=+this.value;save();render()"></label>`).join('')}</div></div>
    </div>
    <div class="card"><h3>${ico('roster')} ${m.slice(5)} 月班表 <span class="sp"></span><button class="btn sec sm" ${L} onclick="A.autoRoster('${m}')">自動排班（輪休）</button></h3>
      ${S.rostered[m] ? '' : `<div class="warnbox">這個月還沒排班，下面顯示的是每個人的固定上班日，也還沒有夜間待命。按「自動排班」排出輪休班表（已核准的劃休會保留）。</div>`}
      ${ocPend.length ? `<div class="warnbox row">夜間待命改了 ${ocPend.length} 天，還沒通知當事人。<span class="sp"></span><button class="btn sm" ${L} onclick="A.oncallNotify()">通知待命異動</button></div>` : ''}
      <div class="row brushes"><span class="small">點選班別，再點格子套用：</span>${BRUSH_CODES.map(c => `<button class="brush ${c === brush ? 'on' : ''}" ${L} onclick="UI.brush='${c}';render()">${sb(c)} ${shiftText(c)}</button>`).join('')}</div>
      <div class="roster-wrap"><table class="roster"><tr><th class="nm">員工</th>${dates.map(d => `<th class="${d === d0 ? 'today' : ''} ${dowMon(d) > 4 ? 'we' : ''}">${+d.slice(8)}<br><span>${WD[parseDate(d).getDay()]}</span></th>`).join('')}<th class="sum">上班</th><th class="sum">休</th></tr>
        ${S.staff.filter(st => !st.leftAt || st.leftAt > dates[0]).map(st => `<tr><td class="nm">${esc(st.name)}<span class="muted small"> ${st.role}${st.leftAt ? `・${st.leftAt.slice(5)} 離職` : ''}</span></td>${dates.map(d => { const c = rosterCode(st, d); return `<td class="rc sh-${c} ${d === d0 ? 'today' : ''} ${cellBad.has(st.id + '|' + d) ? 'bad' : ''} ${isOncall(st.id, d) ? 'oc' : ''}" onclick="A.paint('${st.id}','${d}')" title="${esc(st.name)} ${d} ${shiftText(c)}${isOncall(st.id, d) ? '＋夜間待命' : ''}">${c === '班' ? '固' : c}</td>`; }).join('')}
          <td class="sum">${dates.filter(d => isWork(rosterCode(st, d))).length}</td><td class="sum">${dates.filter(d => !isWork(rosterCode(st, d))).length}</td></tr>`).join('')}
        ${S.oncallRoles.map(role => `<tr class="ocrow"><td class="nm small">${ico('moon')} 夜間待命・${role}</td>${dates.map(d => { const id = oncallOf(d, role); return `<td class="occ ${id ? '' : 'short'}" onclick="A.cycleOncall('${d}','${role}')" title="${d} 夜間待命：${id ? esc(staffName(id)) : '未排'}（點一下換人，改完按「通知待命異動」一次通知）">${id ? esc(staffName(id).slice(0, 1)) : '—'}</td>`; }).join('')}<td class="sum">${S.staff.filter(s => s.role === role).map(s => `${esc(s.name.slice(0, 1))}${dates.filter(d => oncallOf(d, role) === s.id).length}`).join(' ')}</td><td></td></tr>`).join('')}
        ${COVER_ROLES.map(role => `<tr class="cover"><td class="nm small">${role}在班</td>${dates.map(d => { const n = S.staff.filter(s => s.role === role && ['早', '晚', '班'].includes(rosterCode(s, d))).length; return `<td class="${n < (S.minCover[role] || 0) ? 'short' : ''}">${n}</td>`; }).join('')}<td></td><td></td></tr>`).join('')}
      </table></div>
      <p class="small muted" style="margin-bottom:0">自動排班：每人每週休 2 天（1 例假＋1 休息日），休假日每週往後輪一天；已有派工的日子不排休，已核准的劃休優先。夜間待命也會自動排：只排當天有上白天班的人（例假、休假不排），大家輪流、盡量不連兩晚，月底次數平均；點「夜間待命」那一列可以換人。把有派工的日子改成休假時，會自動改派給其他在班的人。</p></div>
    <div class="card"><h3>${ico('punch')} ${m.slice(5)} 月出勤統計 <span class="sp"></span><button class="btn sec sm" onclick="A.exportPunch('${m}')">${ico('export')} 匯出出勤紀錄 CSV</button></h3>
      <table><tr><th>員工</th><th class="num">排班天數</th><th class="num">出勤天數</th><th class="num">遲到</th><th class="num">加班</th><th class="num">夜間待命</th><th class="num">異常</th></tr>
      ${report.map(r => `<tr><td>${esc(r.st.name)} <span class="muted small">${r.st.role}</span></td><td class="num">${r.sched}</td><td class="num">${r.days}</td><td class="num">${r.lateN ? `${r.lateN} 次／${r.lateM} 分` : '—'}</td><td class="num">${r.ot ? (r.ot / 60).toFixed(1) + ' h' : '—'}</td><td class="num">${r.oc ? `${r.oc} 晚${r.coN ? `<div class="small muted">出勤 ${r.coN} 次／${(r.coM / 60).toFixed(1)} h</div>` : ''}` : '—'}</td><td class="num">${r.abn ? `<span class="badge amber">${r.abn}</span>` : '—'}</td></tr>`).join('')}</table>
      ${flog.length ? `<details class="fixlog"><summary>${ico('settings')} ${m.slice(5)} 月打卡更正紀錄（${flog.length} 筆）</summary><table><tr><th>更正時間</th><th>員工</th><th>出勤日</th><th>內容</th><th>更正人</th></tr>${flog.map(x => `<tr><td class="nowrap">${nice(x.at).slice(5)}</td><td>${esc(staffName(x.staffId))}</td><td>${x.date.slice(5)}</td><td>${esc(fixText(x))}</td><td>${esc(staffName(x.by) || '—')}</td></tr>`).join('')}</table></details>` : ''}
      <p class="small muted" style="margin-bottom:0">統計到今天為止。勞基法第 30 條要求出勤紀錄記到分鐘並保存 5 年；匯出的 CSV 可交給會計算薪，店長補登或修改的內容會寫在備註欄。加班以班內 9 小時（含 1 小時休息）之後起算；夜間待命被叫出勤與休假日出勤全部算加班（已含在加班欄）。待命津貼依公司規定另計。</p></div>`);
}
A.paint = (sid, d) => {
  if (!guard('roster')) return;
  const code = UI.brush || '休', st = staff(sid);
  if (rosterCode(st, d) === code) return;
  if (isWork(code) && isWork(rosterCode(st, d))) {   // 早班↔晚班：時段對不上的派工要改派
    const bad = unfitJobs(sid, d, code);
    if (bad.length && !confirm(`${st.name} ${d} 改成「${SHIFTS[code].name}」後，這些工作不在班內：\n${bad.map(e => `${hm(e.start)}–${hm(e.end)} ${EV_LABEL[e.kind]}・${e.c.pet.name}`).join('\n')}\n\n會自動改派給其他在班的人，確定嗎？`)) return;
    S.roster[sid][d] = code;
    const r = bad.length ? reassignDay(sid, d, true) : { done: [], fail: [] };
    if (r.fail.length) notifyMany(managers().map(m => m.id), { kind: 'alert', title: `改派失敗 ${r.fail.length} 件（${st.name} ${d.slice(5)} 改班）`, body: r.fail.join('\n') + '\n請手動調整', needAck: true });
    save(); render();
    if (bad.length) toast(`已改派 ${r.done.length} 件${r.fail.length ? `，${r.fail.length} 件找不到人` : ''}`, r.fail.length ? 'alert' : 'check');
    return;
  }
  if (!isWork(code)) {
    const jobs = events().filter(e => e.start.startsWith(d) && e.staff.includes(sid) && parseDT(e.start) > new Date()).length;
    if (jobs && !confirm(`${st.name} ${d} 有 ${jobs} 個派工。改成「${SHIFTS[code].name}」會自動改派給其他在班的人，確定嗎？`)) return;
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
  const elig = S.staff.filter(st => st.role === role && DAY_CODES.includes(rosterCode(st, d))).map(st => st.id);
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
    <p class="muted small">${esc(st.name)}（${st.role}）・${d} ${dowLabel(d)}・${shiftText(a.code)}</p>
    <div class="form-grid">
      <label class="fld">上班時間<input type="time" id="fxIn" value="${a.in ? hm(a.in) : ''}"><span class="small muted">目前：${src('in')}</span></label>
      <label class="fld">下班時間<input type="time" id="fxOut" value="${a.out ? hm(a.out) : ''}"><span class="small muted">目前：${src('out')}</span></label>
    </div>
    ${bad ? `<label class="small row" style="margin-top:8px"><input type="checkbox" id="fxLoc"> 打卡位置異常已確認為公務外出（例如直接到飼主家接體）</label>` : ''}
    <label class="fld" style="margin-top:10px">更正原因（必填，會留在出勤紀錄）<input id="fxReason" placeholder="例如：忘記打下班卡，已確認 18:05 離開"></label>
    <div class="row reasons">${FIX_REASONS.map(r => `<button class="todochip" onclick="$('#fxReason').value='${r}'">${r}</button>`).join('')}</div>
    ${a.fixes.length ? `<div class="small muted" style="margin-top:8px"><b>這天的更正紀錄</b><br>${a.fixes.map(x => `${nice(x.at).slice(5)} ${esc(staffName(x.by) || '')}：${esc(fixText(x))}`).join('<br>')}</div>` : ''}
    <p class="small muted">原始打卡不會刪除，會標成「已更正」保留下來；清空時間＝刪除該筆打卡。儲存後會通知${esc(st.name)}（系統收件匣，不發 LINE）。</p>
    <div class="row end"><button class="btn ghost" onclick="closeModal()">取消</button><button class="btn" onclick="A.fixPunchSave('${sid}','${d}')">儲存更正</button></div>`);
};
A.fixPunchSave = (sid, d) => {
  const r = fixPunches(sid, d, { in: $('#fxIn').value, out: $('#fxOut').value }, $('#fxReason').value, !!$('#fxLoc')?.checked);
  if (r.errs.length) return toast(r.errs.join('；'), 'alert');
  closeModal(); save(); render(); toast(`已更正 ${staffName(sid)} ${d.slice(5)} 的出勤`, 'check');
};
