/* =========================================================
   飼主前台：官網首頁、線上諮詢預約、進度查詢、祝福商城、追思紀念頁
   ========================================================= */
'use strict';
const P = {};

function portalShell(active, inner) {
  const nav = [['home', '首頁'], ['consult', '線上諮詢預約'], ['track', '案件進度查詢']];
  return `<div class="portal"><div class="p-nav"><span class="logo">${ico('leaf')} 安息水化・寵物生命紀念</span><span class="sp"></span>
    ${nav.map(([k, l]) => `<a href="#/p/${k}" class="${active === k ? 'on' : ''}">${l}</a>`).join('')}</div>${inner}
    <p class="small muted" style="text-align:center;margin-top:40px">這是飼主看到的前台示範頁面（品牌名稱為暫定）</p></div>`;
}
const portalAuthed = id => sessionStorage.getItem('portal_' + id) === '1';

function pHome() {
  const flow = STAGES.slice(1, 6);
  return portalShell('home', `
    <div class="hero"><h1>陪牠走完最後一段溫柔的路</h1>
      <p>以水化取代火化，溫和、潔淨、低碳。從接體、美容淨身、告別式到骨灰返家，每一步都會透過 LINE 讓您知道。</p>
      <div class="row" style="margin-top:18px"><a class="btn pbtn lg" href="#/p/consult">線上諮詢預約</a><a class="btn pbtn ghost lg" href="#/p/track">查詢案件進度</a></div></div>
    <h2>服務流程</h2>
    <div class="flow" style="margin-bottom:24px">${flow.map(s => `<div style="--c:${s.c}">${s.name}</div>`).join('')}</div>
    <h2>服務方案</h2>
    <div class="grid g3">${S.plans.map(p => `<div class="plan-card"><h3>${esc(p.name)}</h3><div class="price">${money(p.base)} 起</div><div class="small muted">${p.baseKg} kg 以內；超過每公斤 +${p.perKg}</div><p>${esc(p.desc)}</p></div>`).join('')}</div>
    <p class="small muted" style="margin-top:10px">冰存 ${FREE_FREEZER_DAYS} 日內免費，讓家人有時間好好道別。</p>`);
}

function pConsult() {
  return portalShell('consult', `<div class="pcard" style="max-width:640px;margin:0 auto">
    <h2>線上諮詢預約</h2><p class="muted">留下資料後，專人會在 30 分鐘內以 LINE 或電話與您聯繫。夜間也有人值班。</p>
    <form id="pForm" onsubmit="event.preventDefault();P.submit()">
      <div class="form-grid">
        <label class="fld"><span>您的稱呼 *</span><input name="cname" required></label>
        <label class="fld"><span>手機 *</span><input name="phone" required pattern="09\\d{8}" placeholder="0912345678"></label>
        <label class="fld"><span>LINE ID</span><input name="line"></label>
        <label class="fld"><span>寶貝的名字 *</span><input name="pname" required></label>
        <label class="fld"><span>種類</span><select name="species">${['狗', '貓', '兔', '鼠', '鳥', '其他'].map(s => opt(s, s)).join('')}</select></label>
        <label class="fld"><span>約略體重 (kg)</span><input name="weight" type="number" step="0.1" min="0"></label>
        <label class="fld"><span>轉介醫院</span><select name="hospital"><option value="">無</option>${S.hospitals.map(h => opt(h.id, h.name)).join('')}</select></label>
      </div>
      <label class="fld" style="margin-top:10px"><span>接體地址</span><input name="address"></label>
      <label class="fld" style="margin-top:10px"><span>想詢問的事</span><textarea name="note" rows="3"></textarea></label>
      <div class="row" style="margin-top:10px"><label><input type="radio" name="intent" value="ask" checked> 先了解方案</label><label><input type="radio" name="intent" value="book"> 需要盡快安排接體</label><span class="sp"></span><button class="btn pbtn">送出</button></div>
    </form><div id="pDone"></div></div>`);
}
P.submit = () => {
  const f = $('#pForm');
  const c = newCase({ source: '官網', hospitalId: f.hospital.value, note: (f.intent.value === 'book' ? '【需要盡快接體】' : '') + f.note.value,
    customer: { name: f.cname.value.trim(), phone: f.phone.value.trim(), line: f.line.value.trim(), address: f.address.value.trim() },
    pet: { name: f.pname.value.trim(), species: f.species.value, breed: '', weight: +f.weight.value || 0, passed: today() } });
  addLog(c, `官網表單進線（${f.intent.value === 'book' ? '需盡快接體' : '先了解方案'}）`, '飼主');
  S.cases.push(c); onNewLead(c); save();
  f.reset();
  $('#pDone').innerHTML = `<div class="okbox" style="margin-top:12px">已收到 ${esc(c.pet.name)} 的資料，專人將盡快與您聯繫。（後台「潛客名單」已出現這筆）</div>`;
};

function pTrack() {
  return portalShell('track', `<div class="pcard" style="max-width:480px;margin:0 auto">
    <h2>案件進度查詢</h2><p class="muted">請輸入 LINE 通知中的案件編號與您的手機號碼。</p>
    <form onsubmit="event.preventDefault();P.track()">
      <label class="fld"><span>案件編號</span><input id="tNo" class="mono" placeholder="PA-20261202-001"></label>
      <label class="fld" style="margin-top:8px"><span>手機號碼</span><input id="tPhone" placeholder="0912345678"></label>
      <div class="row end" style="margin-top:12px"><button class="btn pbtn">查詢</button></div>
    </form><div id="tErr"></div>
    <hr><div class="small muted">示範：${S.cases.filter(c => ['s2', 's3', 's4', 's5'].includes(c.status)).slice(0, 4).map(c => `<a href="javascript:void(0)" onclick="document.getElementById('tNo').value='${c.no}';document.getElementById('tPhone').value='${c.customer.phone}'">${esc(c.pet.name)}</a>`).join('、')}（點一下帶入）</div></div>`);
}
P.track = () => {
  const no = normCode($('#tNo').value), ph = $('#tPhone').value.replace(/\D/g, '');
  const c = S.cases.find(x => x.no && (normCode(x.no) === no || x.code === no) && x.customer.phone.replace(/\D/g, '') === ph);
  if (!c) { $('#tErr').innerHTML = '<div class="errbox" style="margin-top:10px">查無資料，請確認編號與手機是否正確。</div>'; return; }
  sessionStorage.setItem('portal_' + c.id, '1'); location.hash = '#/p/case/' + c.id;
};

function pCase(id) {
  const c = getCase(id);
  if (!c || !portalAuthed(id)) return pTrack();
  const si = stageIdx(c.status);
  const steps = STAGES.slice(1);
  const shop = S.addons.filter(a => a.shop);
  const canShop = !isDone(c);
  const bonePending = c.bone?.method === '線上' && c.bone.requestedAt && !c.bone.confirmedAt;
  return portalShell('track', `
    <div class="pcard">
      <div class="row"><h2 style="margin:0">${esc(c.pet.name)} 的旅程</h2><span class="sp"></span><span class="mono muted">${c.no}</span></div>
      ${c.status === 'cancelled' ? '' : `<div class="p-steps">${steps.map(s => { const i = stageIdx(s.key); return `<div class="${i < si ? 'done' : i === si ? 'cur' : ''}">${s.short}</div>`; }).join('')}</div>`}
      <div class="infobox" style="background:#f6efe6;color:#5a4a3a">目前：<b>${stage(c.status).name}</b>${pStatusLine(c)}</div>
    </div>
    ${bonePending ? `<div class="pcard" style="border-color:#c9a27c"><h3>${ico('bone')} 請確認${esc(c.pet.name)}的骨骼</h3><p class="muted">我們已細心清理並排列骨骼，請查看下方照片。確認無誤後，我們將進行磨粉入罐。</p>
      <div class="photos" style="margin-bottom:10px">${c.photos.slice(-2).map(p => `<figure><img src="${p.src}"><figcaption>${esc(p.caption)}</figcaption></figure>`).join('')}</div>
      <div class="row end"><button class="btn pbtn" onclick="P.boneOk('${c.id}')">確認無誤</button></div></div>` : ''}
    <div class="grid g2">
      <div class="pcard"><h3>${ico('chat')} LINE 通知紀錄</h3><div class="chat">${c.notices.map(n => `<div class="msg">${esc(n.msg)}<div class="w">${nice(n.at)}</div></div>`).join('') || '<div class="muted small">尚無訊息</div>'}</div></div>
      <div class="pcard"><h3>${ico('camera')} 照片</h3>${c.photos.length ? `<div class="photos">${c.photos.map(p => `<figure onclick="openModal('<img src=&quot;${p.src}&quot; style=&quot;width:100%;border-radius:10px&quot;>')"><img src="${p.src}"><figcaption>${esc(p.caption)}</figcaption></figure>`).join('')}</div>` : '<div class="muted small">照片上傳後會出現在這裡</div>'}</div>
    </div>
    <div class="pcard"><h3>${ico('receipt')} 費用明細</h3>
      <table>${billItems(c).map(i => `<tr><td>${esc(i.name)}</td><td class="num">${money(i.amt)}</td></tr>`).join('')}<tr><th>合計</th><th class="num">${money(billTotal(c))}</th></tr><tr><td>已付款</td><td class="num">${money(paid(c))}</td></tr></table>
      ${c.invoices.length ? `<div class="small muted" style="margin-top:6px">電子發票：${c.invoices.map(i => i.no).join('、')}</div>` : ''}</div>
    ${canShop ? `<div class="pcard"><h3>${ico('candle')} 遠距祝福商城</h3><p class="muted small">無法親自到場也能為${esc(c.pet.name)}送上心意。紙紮由我們代為焚化，紀念品完成後隨骨灰一同返家。</p>
      <div class="shop">${shop.map(a => `<div class="it"><div class="ico">${ico(a.icon || 'gift')}</div><b>${esc(a.name)}</b><div class="small muted">${a.cat}</div><div style="margin:6px 0">${money(a.price)}</div><button class="btn pbtn sm" onclick="P.buy('${c.id}','${a.id}')">送出心意</button></div>`).join('')}</div></div>` : ''}
    <div class="pcard"><h3>${ico('heart')} 追思紀念頁</h3><p class="muted">親友可以在這裡為${esc(c.pet.name)}留言。</p><a class="btn pbtn ghost" href="#/p/memorial/${c.id}">開啟紀念頁</a></div>`);
}
function pStatusLine(c) {
  const s = c.status;
  if (s === 's1') return '・專人正在為您準備報價';
  if (s === 's2') return c.freezer?.inAt ? `・已安置於冰櫃（第 ${freezerDays(c)} 天）` : c.pickup?.driverId ? `・預計 ${c.pickup.date} ${PICKUP_SLOTS[c.pickup.slot].name}接體` : '・正在安排接體';
  if (s === 's3') return c.ceremony?.start ? `・告別式 ${nice(c.ceremony.start)}，${resource(c.ceremony.hallId)?.name}` : c.ceremony?.type === '不儀式' ? '・待完成付款後排程水化' : '・將與您確認告別儀式';
  if (s === 's4') return c.aqua?.doneAt ? '・水化完成，進行骨骼確認與入罐' : c.aqua?.start ? `・預計 ${nice(c.aqua.start)} 進行水化` : '・正在安排水化時段';
  if (s === 's5') return c.ret?.method ? `・返家方式：${c.ret.method}${c.ret.start ? ' ' + nice(c.ret.start) : ''}` : '・正在準備紀念品';
  if (s === 'closed') return '・已平安回家';
  if (s === 'cancelled') return `・服務已取消${refunded(c) ? `，已退款 ${money(refunded(c))}` : ''}`;
  return '';
}
P.boneOk = id => { const c = getCase(id); c.bone.confirmedAt = nowDT(); addLog(c, '飼主於進度頁線上確認骨骼', '飼主'); onOwnerAction(c, '飼主已在線上確認骨骼，可以進行清洗排列與磨粉入罐。'); save(); render(); toast('謝謝您，我們會細心完成後續'); };
P.buy = (id, aid) => {
  const a = addon(aid);
  openModal(`<h2>${ico(a.icon)} ${esc(a.name)}</h2><p>${money(a.price)}・${a.cat === '紙紮代燒' ? '將由專人於水化前代為焚化，並拍照回傳' : a.cat === '紀念品' ? '製作完成後隨骨灰一同返家' : '由現場人員為您完成'}</p>
    <label class="fld"><span>想對牠說的話（選填）</span><textarea id="buyMsg" rows="2"></textarea></label>
    <div class="row end" style="margin-top:12px"><button class="btn pbtn" onclick="P.pay('${id}','${aid}')">LINE Pay 付款（模擬）</button></div>`);
};
P.pay = (id, aid) => {
  const c = getCase(id); const a = addon(aid); const msg = $('#buyMsg').value.trim();
  const line = addAddon(c, aid, 1, true);
  if (stageIdx(c.status) >= stageIdx('s5')) syncSubOrders(c);
  const inv = takePayment(c, { amount: a.price, method: 'LINE Pay', items: [{ name: a.name + '（線上商城）', amt: a.price }], online: true });
  addLog(c, `飼主於祝福商城購買「${a.name}」${msg ? '，留言：' + msg : ''}`, '飼主');
  if (msg) c.memorial.messages.push({ name: c.customer.name || '家人', text: msg, at: nowDT() });
  notify(c, `已收到您為${c.pet.name}送出的「${a.name}」，電子發票 ${inv.no} 已開立。`);
  onOwnerAction(c, `飼主在祝福商城購買「${a.name}」${a.cat === '紙紮代燒' ? '，請於水化前代燒並拍照回傳' : a.cat === '紀念品' ? '，已開立委外需求' : ''}${msg ? `\n留言：${msg}` : ''}`);
  save(); closeModal(); render(); toast('已送出心意');
};

function pMemorial(id) {
  const c = getCase(id); if (!c) return portalShell('', '<div class="pcard empty">找不到紀念頁</div>');
  const cover = c.photos[0]?.src || placeholderPhoto(c.pet.name, 30);
  return portalShell('', `<div class="memorial">
    <img src="${cover}" alt="">
    <h1 style="margin-top:14px">${esc(c.pet.name)}</h1>
    <div class="muted">${esc(c.pet.species)}${c.pet.breed ? '・' + esc(c.pet.breed) : ''}　${c.pet.birth ? esc(c.pet.birth) + ' – ' : ''}${esc(c.pet.passed || '')}</div>
    <p style="margin:16px auto;max-width:420px">謝謝你來到我們的生命裡，帶來那麼多溫暖。</p>
    <div style="max-width:520px;margin:20px auto" class="msgs">
      ${c.memorial.messages.map(m => `<div class="m"><b>${esc(m.name)}</b><span class="small muted">　${nice(m.at)}</span><div>${esc(m.text)}</div></div>`).join('')}
      <form class="m" onsubmit="event.preventDefault();P.msg('${c.id}')"><div class="row"><input id="mName" placeholder="您的名字" style="width:120px" required><input id="mText" placeholder="想對${esc(c.pet.name)}說的話" style="flex:1" required><button class="btn pbtn">留言</button></div></form>
    </div></div>`);
}
P.msg = id => { const c = getCase(id); c.memorial.messages.push({ name: $('#mName').value.trim(), text: $('#mText').value.trim(), at: nowDT() }); save(); render(); };

/* ---------- 路由與啟動 ---------- */
function render() {
  const h = location.hash || '#/dash';
  const [a, b, cc] = h.slice(2).split('/');
  const portal = a === 'p';
  document.body.dataset.mode = portal ? 'portal' : 'admin';
  let html;
  if (portal) html = ({ home: pHome, consult: pConsult, track: pTrack, case: () => pCase(cc), memorial: () => pMemorial(cc) }[b] || pHome)();
  else html = ({ dash: viewDash, board: viewBoard, new: viewNew, case: () => viewCase(b), calendar: viewCalendar, customers: viewCustomers, catalog: viewCatalog, reports: viewReports, settings: viewSettings, line: () => viewLine(b), roster: viewRoster }[a] || viewDash)();
  $('#app').innerHTML = html;
  $('#actor').innerHTML = S.staff.map(s => opt(s.id, `${s.name}（${s.role}）`, S.actorId)).join('');
  updateBell();
  const pb = $('#phBody'); if (pb) pb.scrollTop = pb.scrollHeight;
}
function updateBell() {
  const un = staffUnread(S.actorId);
  $('#bell').innerHTML = `${ico('bell')}${un ? `<span>${un}</span>` : ''}`;
  $('#bell').title = `${actor().name} 的 LINE 通知（${un} 則未讀）`;
}
let lastHash = '';
window.addEventListener('hashchange', () => { closeModal(); render(); if (location.hash.split('/')[1] !== lastHash.split('/')[1] || location.hash.includes('/case/')) window.scrollTo(0, 0); lastHash = location.hash; });
document.addEventListener('DOMContentLoaded', () => {
  $('.brand').insertAdjacentHTML('afterbegin', ico('paw'));
  load();
  $('#actor').onchange = e => { S.actorId = e.target.value; save(); render(); toast('已切換操作者：' + actor().name); };
  $('#resetBtn').onclick = () => { if (!confirm('清除目前所有資料並重新產生示範案件？')) return; localStorage.removeItem(LS_KEY); load(); location.hash = '#/dash'; render(); toast('已重置示範資料'); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
  autoScheduler(); save();
  render();
  setInterval(autoScheduler, 60000);
});
