/* =========================================================
   飼主前台：官網首頁、線上諮詢預約、進度查詢、祝福商城、追思紀念頁
   ========================================================= */
'use strict';
const P = {};

function portalShell(active, inner) {
  const nav = [['home', '首頁'], ['consult', '線上諮詢'], ['track', '查詢進度']];
  return `<div class="portal"><div class="p-nav"><span class="logo">${ico('leaf')} 安息水化・寵物生命紀念</span><span class="sp"></span>
    ${nav.map(([k, l]) => `<a href="#/p/${k}" class="${active === k ? 'on' : ''}">${l}</a>`).join('')}</div>${inner}
    <p class="small muted" style="text-align:center;margin-top:40px">這是飼主看到的前台示範頁面（品牌名稱為暫定）</p></div>`;
}
/** 進度頁登入：這次瀏覽（session）或飼主選擇「在這台裝置記住我」（存在飼主自己的瀏覽器） */
const TRACK_KEY = 'aqua-track';
const remembered = () => { try { return JSON.parse(localStorage.getItem(TRACK_KEY)) || []; } catch (e) { return []; } };
const portalAuthed = id => sessionStorage.getItem('portal_' + id) === '1' || remembered().includes(id);
function portalLogin(id, keep) {
  sessionStorage.setItem('portal_' + id, '1');
  if (keep && !remembered().includes(id)) localStorage.setItem(TRACK_KEY, JSON.stringify([...remembered(), id]));
}
P.forget = id => { localStorage.setItem(TRACK_KEY, JSON.stringify(remembered().filter(x => x !== id))); sessionStorage.removeItem('portal_' + id); toast('已從這台裝置登出'); location.hash = '#/p/track'; render(); };

function pHome() {
  const flow = STAGES.slice(1, 6);
  return portalShell('home', `
    <div class="hero"><h1>陪牠走完最後一段溫柔的路</h1>
      <p>以水化取代火化，溫和、潔淨、低碳。從接體、美容淨身、告別式到骨灰返家，每一步都會透過 LINE 讓您知道。</p>
      <div class="row" style="margin-top:18px"><a class="btn pbtn lg" href="#/p/consult">線上諮詢預約</a><a class="btn pbtn ghost lg" href="#/p/track">查詢案件進度</a></div></div>
    <h2>服務流程</h2>
    <div class="flow" style="margin-bottom:24px">${flow.map(s => `<div style="--c:${s.c}">${s.owner}</div>`).join('')}</div>
    <h2>服務方案</h2>
    <div class="grid g3">${S.plans.map(p => `<div class="plan-card"><h3>${esc(p.name)}</h3><div class="price">${money(p.base)} 起</div><div class="small muted">${p.baseKg} kg 以內；超過每公斤 +${p.perKg}</div><p>${esc(p.desc)}</p></div>`).join('')}</div>
    <p class="small muted" style="margin-top:10px">冰存 ${FREE_FREEZER_DAYS} 日內免費，讓家人有時間好好道別。</p>`);
}

function pConsult() {
  return portalShell('consult', `<div class="pcard" style="max-width:640px;margin:0 auto">
    <h2>線上諮詢</h2><p class="muted">留下資料，專人會在 30 分鐘內與您聯繫，夜間也有人值班。</p>
    <form id="pForm" novalidate onsubmit="event.preventDefault();P.submit()" oninput="P.clearErr(event)" onchange="P.clearErr(event)">
      <div class="choice"><label><input type="radio" name="intent" value="ask" checked onchange="P.intent()"><span>先了解方案</span></label><label><input type="radio" name="intent" value="book" onchange="P.intent()"><span>需要盡快安排接體</span></label></div>
      <div class="form-grid two">
        <label class="fld"><span>您的稱呼 *</span><input name="cname" autocomplete="name" maxlength="20"></label>
        <label class="fld"><span>手機 *</span><input name="phone" type="tel" inputmode="numeric" autocomplete="tel" maxlength="13" placeholder="0912345678"></label>
        <label class="fld"><span>寶貝的名字 *</span><input name="pname" maxlength="20"></label>
        <label class="fld"><span>種類</span><select name="species">${['狗', '貓', '兔', '鼠', '鳥', '其他'].map(s => opt(s, s)).join('')}</select></label>
      </div>
      <label class="fld hidden" id="addrBox" style="margin-top:10px"><span>接體地址 *</span><input name="address" autocomplete="street-address" maxlength="80" placeholder="住家或醫院地址"></label>
      <label class="fld" style="margin-top:10px"><span>LINE ID（填了之後，進度會用 LINE 通知您）</span><input name="line" maxlength="30"></label>
      <details class="pmore" id="pMore"><summary>補充其他資料（選填）</summary>
        <div class="form-grid two" style="margin-top:8px">
          <label class="fld"><span>約略體重 (kg)</span><input name="weight" type="number" step="0.1" min="0" max="100" inputmode="decimal"></label>
          <label class="fld"><span>轉介醫院</span><select name="hospital"><option value="">無</option>${S.hospitals.map(h => opt(h.id, h.name)).join('')}</select></label>
        </div>
        <label class="fld" style="margin-top:10px"><span>想詢問的事</span><textarea name="note" rows="3" maxlength="500"></textarea></label></details>
      <label class="consent"><input type="checkbox" name="consent"> 我同意提供以上資料，用於與我聯繫及安排服務。<a href="javascript:void(0)" onclick="event.preventDefault();P.privacy()">個資說明</a></label>
      <div class="row end" style="margin-top:12px"><button class="btn pbtn lg">送出</button></div>
    </form><div id="pDone"></div></div>`);
}
P.intent = () => { $('#addrBox').classList.toggle('hidden', $('#pForm').intent.value !== 'book'); };
P.privacy = () => openModal(`<h2>個人資料使用說明</h2>
  <p>您留下的稱呼、手機、LINE ID 與地址，只會用在：</p>
  <ul><li>回覆您的諮詢、安排接體與後續服務</li><li>透過 LINE 或電話通知服務進度</li><li>開立電子發票</li></ul>
  <p>資料只有負責您案件的同仁看得到，不會提供給其他單位或用於廣告。若是醫院轉介，醫院只會知道服務是否完成。</p>
  <p>您隨時可以在 LINE 或來電要求查看、更正或刪除資料。</p>
  <div class="row end"><button class="btn pbtn" onclick="closeModal()">我知道了</button></div>`);
P.clearErr = e => {
  const el = e.target; if (!el.name) return;
  if (el.name === 'intent') { const a = $('#pForm').address; a.classList.remove('bad'); a.removeAttribute('aria-invalid'); a.closest('label').querySelector('.ferr')?.remove(); return; }
  el.classList.remove('bad'); el.removeAttribute('aria-invalid'); el.closest('label')?.querySelector('.ferr')?.remove();
};
P.submit = () => {
  const f = $('#pForm'), v = k => f[k].value.trim();
  $('#pDone').innerHTML = '';
  const phone = v('phone').replace(/[\s-]/g, ''), book = f.intent.value === 'book';
  const w = f.weight.value === '' ? 0 : +f.weight.value;
  const errs = {};
  if (!v('cname')) errs.cname = '請留下怎麼稱呼您';
  if (!phone) errs.phone = '請留下手機，方便我們聯繫您';
  else if (!/^09\d{8}$/.test(phone)) errs.phone = '手機號碼是 09 開頭的 10 碼數字';
  if (!v('pname')) errs.pname = '請告訴我們寶貝的名字';
  if (f.weight.validity.badInput || !(w >= 0 && w <= 100)) errs.weight = '體重請填 0 到 100 之間的數字，不確定可以空白';
  if (book && !v('address')) errs.address = '需要接體的話，請填寫地址（在醫院也可以填醫院名稱）';
  if (!f.consent.checked) errs.consent = '請先勾選同意，我們才能用這些資料與您聯繫';
  f.querySelectorAll('.ferr').forEach(e => e.remove());
  f.querySelectorAll('.bad').forEach(e => { e.classList.remove('bad'); e.removeAttribute('aria-invalid'); });
  const ks = Object.keys(errs);
  if (ks.length) {
    ks.forEach(k => { const el = f[k]; el.closest('details')?.setAttribute('open', ''); el.classList.add('bad'); el.setAttribute('aria-invalid', 'true'); el.closest('label').insertAdjacentHTML('beforeend', `<span class="ferr">${errs[k]}</span>`); });
    f[ks[0]].focus(); return;
  }
  // 同一支電話、同一隻寶貝還在潛客名單（例如先在 LINE 問過）：補進原本那筆，不另外開一筆
  let c = S.cases.find(x => x.status === 'lead' && normPhone(x.customer.phone) === phone && (!x.pet.name || x.pet.name === v('pname')));
  if (c) {
    const fill = (o, k, val) => { if (val && !o[k]) o[k] = val; };
    fill(c.customer, 'name', v('cname')); fill(c.customer, 'line', v('line')); fill(c.customer, 'address', v('address'));
    fill(c.pet, 'weight', w); fill(c, 'hospitalId', f.hospital.value); c.consentAt ||= nowDT();
    if (book) c.pet.passed ||= today();
    c.note = [c.note, (book ? '【需要盡快接體】' : '') + (v('note') ? '官網再次留言：' + v('note') : book ? '官網再次留言' : '')].filter(Boolean).join('\n');
    addLog(c, `飼主再次從官網留言（${book ? '需盡快接體' : '先了解方案'}），合併到原本的潛客`, '飼主');
    notifyMany(staffByRole('客服').map(s => s.id), { urgent: true, kind: 'task', title: `飼主再次留言：${c.pet.name}`, body: `${c.customer.name} ${c.customer.phone}${book ? '\n需要盡快接體' : ''}\n${v('note')}`, caseId: c.id });
  } else {
    // 先了解方案的飼主，寶貝可能還在身邊：離世日留空，轉單時再確認
    const prev = samePhone(phone);
    c = newCase({ source: '官網', hospitalId: f.hospital.value, note: (book ? '【需要盡快接體】' : '') + v('note'), consentAt: nowDT(),
      customer: { name: v('cname'), phone, line: v('line'), address: v('address') },
      pet: { name: v('pname'), species: f.species.value, breed: '', weight: w, birth: '', passed: book ? today() : '' } });
    addLog(c, `官網表單進線（${book ? '需盡快接體' : '先了解方案'}），已同意個資使用說明`, '飼主');
    if (prev.length) addLog(c, `同一支電話之前有：${prev.map(x => `${x.pet.name}（${x.no || '潛客'}）`).join('、')}`, '系統');
    S.cases.push(c); onNewLead(c);
  }
  if (c.customer.line) notify(c, `已收到${c.pet.name}的諮詢，專人會在 30 分鐘內與您聯繫。之後可以在官網「案件進度查詢」用寶貝的名字和手機查看。`);
  portalLogin(c.id, false); save();
  f.reset(); P.intent(); f.classList.add('hidden'); window.scrollTo(0, 0);
  $('#pDone').innerHTML = `<div class="okbox" style="margin-top:12px">已收到${esc(c.pet.name)}的資料。專人會在 30 分鐘內${c.customer.line ? '以 LINE 或電話' : '以電話'}與您聯繫${book ? '，安排接體' : ''}。
    <div style="margin-top:6px">之後可以到「案件進度查詢」，用寶貝的名字「${esc(c.pet.name)}」和手機查看進度；正式建檔後，也會${c.customer.line ? '在 LINE ' : ''}給您案件編號。</div>
    <div class="row end" style="margin-top:8px"><a class="btn pbtn sm" href="#/p/case/${c.id}">查看進度</a></div></div>`;
};

function pTrack() {
  const mine = remembered().map(getCase).filter(Boolean);
  return portalShell('track', `<div class="pcard" style="max-width:480px;margin:0 auto">
    <h2>案件進度查詢</h2>
    ${mine.length ? `<div class="sub" style="margin-bottom:12px"><h4>這台裝置記住的</h4>${mine.map(c => `<div class="row" style="padding:4px 0"><a class="btn pbtn ghost sm" href="#/p/case/${c.id}">${esc(c.pet.name)} 的旅程</a><span class="sp"></span><a href="javascript:void(0)" class="small" onclick="P.forget('${c.id}')">登出</a></div>`).join('')}</div>` : ''}
    <p class="muted">填寶貝的名字或案件編號，加上您的手機。</p>
    <form onsubmit="event.preventDefault();P.track()">
      <label class="fld"><span>寶貝的名字或案件編號</span><input id="tNo" placeholder="球球" autocomplete="off"></label>
      <label class="fld" style="margin-top:8px"><span>手機號碼</span><input id="tPhone" type="tel" inputmode="numeric" placeholder="0912345678"></label>
      <label class="consent"><input type="checkbox" id="tKeep" checked> 在這台裝置記住我（公用電腦請取消勾選）</label>
      <div class="row end" style="margin-top:12px"><button class="btn pbtn">查詢</button></div>
    </form><div id="tErr"></div>
    <p class="small muted" style="margin-top:12px">查不到？直接在 LINE 問我們就可以。</p></div>`);
}
P.track = () => {
  const raw = $('#tNo').value.trim(), no = normCode(raw), ph = normPhone($('#tPhone').value);
  const hit = x => (x.no && (normCode(x.no) === no || x.code === no)) || (raw && x.pet.name.trim() === raw);
  const c = ph && S.cases.filter(x => normPhone(x.customer.phone) === ph && hit(x)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!c) { $('#tErr').innerHTML = '<div class="errbox" style="margin-top:10px">查無資料，請確認編號（或寶貝的名字）與手機是否正確。</div>'; return; }
  portalLogin(c.id, $('#tKeep').checked); location.hash = '#/p/case/' + c.id;
};

const SHOP_HINT = { body: '水化開始前可訂', ceremony: '告別式前可訂' };
function pCase(id) {
  const c = getCase(id);
  if (!c || !portalAuthed(id)) return pTrack();
  const si = stageIdx(c.status);
  const steps = STAGES.slice(1);
  const shop = S.addons.filter(a => a.shop).map(a => ({ a, why: shopBlock(c, a) })).sort((x, y) => !!x.why - !!y.why);
  const bonePending = c.bone?.method === '線上' && c.bone.requestedAt && !c.bone.confirmedAt;
  const bp = bonePhotos(c), q = c.bone?.question;
  const pend = c.memorial.messages.filter(m => m.pending).length;
  const fig = p => `<figure onclick="P.zoom('${c.id}','${p.id}')"><img src="${p.src}" alt=""><figcaption>${esc(p.caption)}</figcaption></figure>`;
  const news = c.notices.slice().reverse(), dueBox = pDue(c), billed = c.planId && c.status !== 'lead';
  const msg = n => `<div class="msg">${esc(n.msg)}<div class="w">${nice(n.at)}</div></div>`;
  return portalShell('track', `
    <div class="pcard now-card">
      <div class="row"><h2 style="margin:0">${esc(c.pet.name)}</h2><span class="sp"></span><span class="mono muted small">${c.no || '諮詢中'}</span></div>
      <div class="now-line"><span class="muted">現在</span>${ownerStage(c.status)}${pStatusLine(c)}</div>
      ${c.status === 'cancelled' ? '' : `<div class="p-steps">${steps.map(s => { const i = stageIdx(s.key); return `<div class="${i < si ? 'done' : i === si ? 'cur' : ''}">${s.ownerShort}</div>`; }).join('')}</div>`}
    </div>
    ${bonePending ? `<div class="pcard ask"><div class="ask-k">需要您確認</div><h3>${ico('bone')} 請確認${esc(c.pet.name)}的骨骼</h3><p class="muted">我們已細心清理並排列骨骼，請查看照片。確認無誤後，我們將進行磨粉入罐。有任何想再確認的地方，請按「我有疑問」，專人會與您聯繫說明。</p>
      ${bp.length ? `<div class="photos" style="margin-bottom:10px">${bp.map(fig).join('')}</div>` : '<div class="muted small" style="margin-bottom:10px">照片整理中，完成後會出現在這裡。</div>'}
      ${q && !q.resolvedAt ? `<div class="infobox">已收到您的疑問（${nice(q.at)}）：「${esc(q.text)}」。專人會盡快與您聯繫，說明清楚後再按確認就可以。</div>` : ''}
      <div class="row end"><button class="btn pbtn ghost" onclick="P.boneAsk('${c.id}')">我有疑問</button><button class="btn pbtn" ${bp.length ? '' : 'disabled'} onclick="P.boneOk('${c.id}')">確認無誤</button></div></div>` : ''}
    ${dueBox ? `<div class="pcard ${quoteChanged(c) || c.ceremony?.type === '不儀式' ? 'ask' : ''}"><div class="ask-k">${quoteChanged(c) ? '需要您確認' : '付款'}</div>${dueBox}</div>` : ''}
    <div class="pcard"><h3>${ico('chat')} 最新消息</h3>
      ${news.length ? `<div class="chat">${news.slice(0, 2).map(msg).join('')}</div>
        ${news.length > 2 ? `<details class="pmore"><summary>看之前的 ${news.length - 2} 則</summary><div class="chat" style="margin-top:8px">${news.slice(2).map(msg).join('')}</div></details>` : ''}` : '<div class="muted small">還沒有消息，有進展時會透過 LINE 告訴您。</div>'}</div>
    ${c.photos.length ? `<div class="pcard"><h3>${ico('camera')} 照片</h3><div class="photos">${c.photos.map(fig).join('')}</div></div>` : ''}
    ${billed ? `<details class="pcard pfold"><summary><span>${ico('receipt')} 費用</span><span class="muted small">合計 ${money(billTotal(c))}・已付 ${money(paid(c))}</span></summary>
      <table style="margin-top:10px">${billItems(c).map(i => `<tr><td>${esc(i.name)}</td><td class="num">${money(i.amt)}</td></tr>`).join('')}<tr><th>合計</th><th class="num">${money(billTotal(c))}</th></tr><tr><td>已付款</td><td class="num">${money(paid(c))}</td></tr></table>
      ${c.invoices.length ? `<div class="small muted" style="margin-top:6px">電子發票：${c.invoices.map(i => i.no).join('、')}</div>` : ''}</details>` : ''}
    ${c.status === 'lead' ? '' : `<div class="pcard"><h3>${ico('heart')} 追思紀念頁</h3><p class="muted">親友可以在這裡為${esc(c.pet.name)}留言。您可以換上喜歡的封面照片，也可以隱藏不想公開的留言。</p>
      ${pend ? `<div class="infobox">有 ${pend} 則新留言等您同意</div>` : ''}<a class="btn pbtn ghost" href="#/p/memorial/${c.id}">開啟紀念頁</a></div>`}
    ${!isDone(c) && c.status !== 'lead' && shop.length ? `<details class="pcard pfold"><summary><span>${ico('candle')} 為${esc(c.pet.name)}送上心意</span><span class="muted small">遠距祝福・${shop.filter(x => !x.why).length} 項可訂</span></summary><p class="muted small">無法親自到場也能送上心意。紙紮由我們代為焚化，紀念品完成後隨骨灰一同返家。</p>
      <div class="shop">${shop.map(({ a, why }) => `<div class="it ${why ? 'off' : ''}"><div class="ico">${ico(a.icon || 'gift')}</div><b>${esc(a.name)}</b><div class="small muted">${a.cat}</div><div style="margin:6px 0">${money(a.price)}</div>
        ${why ? `<div class="small muted">${why}</div>` : `<button class="btn pbtn sm" onclick="P.buy('${c.id}','${a.id}')">送出心意</button>${SHOP_HINT[shopWhen(a)] ? `<div class="small muted" style="margin-top:4px">${SHOP_HINT[shopWhen(a)]}</div>` : ''}`}</div>`).join('')}</div></details>` : ''}
    ${remembered().includes(c.id) ? `<p class="small" style="text-align:center"><a href="javascript:void(0)" onclick="P.forget('${c.id}')">在這台裝置登出</a></p>` : ''}`);
}
/** 還沒付的錢：什麼時候要付、怎麼付 */
function pDue(c) {
  const d = due(c);
  if (d <= 0 || isDone(c) || ['lead', 's1'].includes(c.status)) return '';
  const when = c.ceremony?.type === '不儀式' ? '不舉行儀式的話，請在水化前完成付款，我們才會安排水化時間。' : c.ceremony?.type === '告別式' ? '可以在告別式當天付款，也可以先在線上付款。' : '服務期間都可以付款。';
  return `<div>尚未付款 <b>${money(d)}</b>。${quoteChanged(c) ? '費用有更新，請先在 LINE 回覆確認新的報價，之後就可以付款。' : when}
    ${quoteChanged(c) ? '' : `<div class="row end" style="margin-top:8px"><button class="btn pbtn sm" onclick="P.payDue('${c.id}')">LINE Pay 付款 ${money(d)}</button></div>`}
    <div class="small muted" style="margin-top:4px">也可以轉帳、到店刷卡或付現，在 LINE 告訴我們就好。</div></div>`;
}
P.payDue = id => {
  const c = getCase(id); if (!portalAuthed(id)) return;
  openModal(`<h2>付款 ${money(due(c))}</h2><p>${esc(c.pet.name)}的服務費用，付款後會開立電子發票，並傳到您的 LINE。</p>
    <label class="fld"><span>手機條碼載具（選填）</span><input id="pdCarrier" class="mono" placeholder="/ABC1234"></label>
    <div class="row end" style="margin-top:12px"><button class="btn pbtn ghost" onclick="closeModal()">取消</button><button class="btn pbtn" onclick="P.payDueGo('${c.id}')">LINE Pay 付款（模擬）</button></div>`);
};
P.payDueGo = id => {
  const c = getCase(id), d = due(c), carrier = $('#pdCarrier')?.value.trim() || ''; closeModal();
  if (!portalAuthed(id) || d <= 0 || quoteChanged(c) || isDone(c)) return render();
  const inv = takePayment(c, { amount: d, method: 'LINE Pay', carrier, online: true });
  notify(c, `已收到您的付款 ${money(d)}，電子發票 ${inv.no} 已開立。謝謝您。`);
  onOwnerAction(c, `飼主在進度頁以 LINE Pay 付清 ${money(d)}（發票 ${inv.no}）`); save(); render(); toast('付款完成，謝謝您');
};
function pStatusLine(c) {
  const s = c.status;
  if (s === 'lead') return '・專人會盡快與您聯繫，確認方案後就會正式建檔';
  if (s === 's1') return '・專人正在為您準備報價';
  if (s === 's2') return c.freezer?.inAt ? `・已安置於冰櫃（第 ${freezerDays(c)} 天）` : c.pickup?.driverId ? `・預計 ${c.pickup.date} ${slotForOwner(c.pickup.slot)}接${esc(c.pet.name)}回來` : '・正在安排接回時間';
  if (s === 's3') return c.ceremony?.start ? `・告別式 ${nice(c.ceremony.start)}，${resource(c.ceremony.hallId)?.name}` : c.ceremony?.type === '不儀式' ? '・完成付款後會安排水化時間' : '・將與您確認告別儀式';
  if (s === 's4') return c.aqua?.doneAt ? '・水化完成，正在整理骨骼' : c.aqua?.start ? `・預計 ${nice(c.aqua.start)} 進行水化` : '・正在安排水化時段';
  if (s === 's5') {
    const r = c.ret || {};
    if (r.method === '宅配') return r.shippedAt ? `・已寄出，宅配單號 ${esc(r.tracking)}` : '・正在準備，寄出後會傳宅配單號給您';
    if (r.method === '自取') return r.pickAt ? `・已為您保留 ${nice(r.pickAt)} 到店取件` : '・正在準備，會與您約定取件時間';
    if (r.method === '司機送回') return r.start ? `・${nice(r.start)} 由專人送${esc(c.pet.name)}回家` : '・正在安排送回時間';
    return '・正在準備紀念品';
  }
  if (s === 'closed') return '';
  if (s === 'cancelled') return `・服務已取消${refunded(c) ? `，已退款 ${money(refunded(c))}` : ''}`;
  return '';
}
P.zoom = (id, pid) => { const p = getCase(id)?.photos.find(x => x.id === pid); if (p) openModal(`<img src="${p.src}" alt="" style="width:100%;border-radius:10px"><div class="small muted" style="margin-top:6px">${esc(p.caption)}・${nice(p.at)}</div>`); };
P.boneOk = id => {
  const c = getCase(id); c.bone.confirmedAt = nowDT();
  if (c.bone.question && !c.bone.question.resolvedAt) { c.bone.question.resolvedAt = nowDT(); c.bone.question.by = '飼主確認'; }
  addLog(c, '飼主於進度頁線上確認骨骼', '飼主'); onOwnerAction(c, '飼主已在線上確認骨骼，可以進行磨粉入罐。'); save(); render(); toast('謝謝您，我們會細心完成後續');
};
P.boneAsk = id => {
  const c = getCase(id);
  openModal(`<h2>想再確認的地方</h2><p class="muted">請告訴我們哪裡想再確認，例如某個部位、照片看不清楚，或想親自來看。專人會盡快與您聯繫。</p>
    <label class="fld"><span>您的疑問</span><textarea id="boneQ" rows="3" maxlength="300"></textarea></label>
    <div class="row end" style="margin-top:12px"><button class="btn pbtn ghost" onclick="closeModal()">取消</button><button class="btn pbtn" onclick="P.boneAskSave('${c.id}')">送出</button></div>`);
  setTimeout(() => $('#boneQ')?.focus());
};
P.boneAskSave = id => {
  const c = getCase(id), t = $('#boneQ').value.trim();
  if (!t) { toast('請寫下想確認的地方'); return; }
  c.bone.question = { text: t, at: nowDT() };
  addLog(c, `飼主對骨骼照片有疑問：${t}`, '飼主');
  notifyMany([...new Set([c.owners.s4, c.owners.s1].filter(Boolean))], { urgent: true, kind: 'task', title: `飼主對骨骼照片有疑問：${c.pet.name}`, body: `${t}\n請致電 ${c.customer.name} ${c.customer.phone} 說明`, caseId: c.id, job: 'boneq' });
  notify(c, `已收到您對${c.pet.name}骨骼照片的疑問，專人會盡快與您聯繫說明。`);
  save(); closeModal(); render(); toast('已送出，專人會盡快與您聯繫');
};
P.buy = (id, aid) => {
  const c = getCase(id), a = addon(aid), why = shopBlock(c, a);
  if (why) { toast(why); return render(); }
  openModal(`<h2>${ico(a.icon)} ${esc(a.name)}</h2><p>${money(a.price)}・${a.cat === '紙紮代燒' ? '將由專人於水化前代為焚化，並拍照回傳' : a.cat === '紀念品' ? '製作完成後隨骨灰一同返家' : '由現場人員為您完成'}</p>
    <label class="fld"><span>想對牠說的話（選填）</span><textarea id="buyMsg" rows="2" maxlength="300"></textarea></label>
    <label class="consent"><input type="checkbox" id="buyPub"> 也放到追思紀念頁（親友看得到）</label>
    <div class="row end" style="margin-top:12px"><button class="btn pbtn" onclick="P.pay('${id}','${aid}')">LINE Pay 付款（模擬）</button></div>`);
};
P.pay = (id, aid) => {
  const c = getCase(id); const a = addon(aid); const msg = $('#buyMsg').value.trim(), pub = $('#buyPub').checked;
  const why = shopBlock(c, a);
  if (why) { closeModal(); toast(why); return render(); }
  addAddon(c, aid, 1, true);
  if (stageIdx(c.status) >= stageIdx('s5')) syncSubOrders(c);
  const inv = takePayment(c, { amount: a.price, method: 'LINE Pay', items: [{ name: a.name + '（線上商城）', amt: a.price }], online: true });
  addLog(c, `飼主於祝福商城購買「${a.name}」${msg ? `，留言${pub ? '（公開於紀念頁）' : ''}：` + msg : ''}`, '飼主');
  if (msg && pub) c.memorial.messages.push({ id: uid(), name: c.customer.name || '家人', text: msg, at: nowDT() });
  notify(c, `已收到您為${c.pet.name}送出的「${a.name}」，電子發票 ${inv.no} 已開立。`);
  onOwnerAction(c, `飼主在祝福商城購買「${a.name}」${a.cat === '紙紮代燒' ? '，請於水化前代燒並拍照回傳' : a.cat === '紀念品' ? '，已開立委外需求' : ''}${msg ? `\n留言：${msg}` : ''}`);
  save(); closeModal(); render(); toast('已送出心意');
};

/* ---------- 追思紀念頁：親友公開看得到；用進度頁登入的家人可以管理 ---------- */
function memorialCover(c) {
  const m = c.memorial;
  if (m.cover === 'own' && m.coverSrc) return m.coverSrc;
  return c.photos.find(p => p.id === m.cover)?.src || placeholderPhoto(c.pet.name, 30);
}
function pMemorial(id) {
  const c = getCase(id); if (!c) return portalShell('', '<div class="pcard empty">找不到紀念頁</div>');
  const own = portalAuthed(id), mm = c.memorial;
  const list = mm.messages.filter(m => own || (!m.hidden && !m.pending));
  const tools = m => !own ? '' : `<div class="row end" style="gap:6px;margin-top:4px">${m.pending
    ? `<button class="btn pbtn sm" onclick="P.memSet('${id}','${m.id}','ok')">同意公開</button><button class="btn pbtn ghost sm" onclick="P.memSet('${id}','${m.id}','hide')">不公開</button>`
    : m.hidden ? `<button class="btn pbtn ghost sm" onclick="P.memSet('${id}','${m.id}','show')">恢復顯示</button>`
    : `<button class="linkbtn" onclick="P.memSet('${id}','${m.id}','hide')">隱藏</button>`}</div>`;
  return portalShell('', `<div class="memorial">
    <img src="${memorialCover(c)}" alt="${esc(c.pet.name)}">
    <h1 style="margin-top:14px">${esc(c.pet.name)}</h1>
    <div class="muted">${esc(c.pet.species)}${c.pet.breed ? '・' + esc(c.pet.breed) : ''}　${c.pet.birth ? esc(c.pet.birth) + ' – ' : ''}${esc(c.pet.passed || '')}</div>
    <p style="margin:16px auto;max-width:420px">謝謝你來到我們的生命裡，帶來那麼多溫暖。</p>
    ${own ? `<details class="mem-tools" ${det('mem')}><summary>${ico('settings')} 管理這個頁面<span class="muted small">只有您看得到</span></summary>
      <div class="row" style="margin-top:10px"><button class="btn pbtn ghost sm" onclick="P.coverPick('${id}')">更換封面照片</button></div>
      <label class="consent"><input type="checkbox" ${mm.review ? 'checked' : ''} onchange="P.memReview('${id}',this.checked)"> 親友的新留言，要先經我同意才公開</label></details>` : ''}
    <div style="max-width:520px;margin:20px auto" class="msgs">
      ${list.map(m => `<div class="m${m.hidden ? ' hid' : ''}"><b>${esc(m.name)}</b><span class="small muted">　${nice(m.at)}</span>${m.pending ? ' <span class="pill">等您同意</span>' : m.hidden ? ' <span class="pill">已隱藏</span>' : ''}<div>${esc(m.text)}</div>${tools(m)}</div>`).join('')}
      <form class="m" onsubmit="event.preventDefault();P.msg('${c.id}')"><div class="row"><input id="mName" placeholder="您的名字" style="width:120px" maxlength="20" required><input id="mText" placeholder="想對${esc(c.pet.name)}說的話" style="flex:1" maxlength="300" required><button class="btn pbtn">留言</button></div>
        ${!own && mm.review ? '<div class="small muted" style="margin-top:6px">留言會在家人同意後顯示。</div>' : ''}</form>
    </div></div>`);
}
P.msg = id => {
  const c = getCase(id), name = $('#mName').value.trim(), text = $('#mText').value.trim();
  if (!name || !text) return;
  const wait = c.memorial.review && !portalAuthed(id);
  c.memorial.messages.push({ id: uid(), name, text, at: nowDT(), ...(wait ? { pending: true } : {}) });
  // 要審核時提醒家人，一天最多一次
  if (wait) { const k = `memq:${c.id}:${today()}`; if (!S.sent[k]) { S.sent[k] = nowDT(); notify(c, `有親友在${c.pet.name}的紀念頁留言，請到進度頁的紀念頁看看，同意後就會公開。`); } }
  save(); render(); toast(wait ? '留言已送出，家人同意後就會顯示' : '已留言');
};
P.memSet = (id, mid, k) => {
  if (!portalAuthed(id)) return;
  const m = getCase(id).memorial.messages.find(x => x.id === mid); if (!m) return;
  if (k === 'ok') { delete m.pending; delete m.hidden; }
  else if (k === 'hide') { m.hidden = true; delete m.pending; }
  else if (k === 'show') delete m.hidden;
  save(); render();
};
P.memReview = (id, on) => { if (!portalAuthed(id)) return; getCase(id).memorial.review = on; save(); render(); toast(on ? '之後的新留言要經您同意才公開' : '新留言會直接公開'); };
P.coverPick = id => {
  const c = getCase(id), cur = c.memorial.cover;
  openModal(`<h2>選擇封面照片</h2><p class="muted small">建議用一張牠生前的照片，這張照片會出現在親友看到的紀念頁。</p>
    ${c.photos.length ? `<div class="photos">${c.photos.map(p => `<figure class="${cur === p.id ? 'sel' : ''}" onclick="P.coverSet('${id}','${p.id}')"><img src="${p.src}" alt=""><figcaption>${esc(p.caption)}</figcaption></figure>`).join('')}</div>` : ''}
    <div class="row" style="margin-top:12px;gap:8px"><label class="btn pbtn sm">上傳照片<input type="file" accept="image/*" hidden onchange="P.coverUpload('${id}',this.files[0])"></label><button class="btn pbtn ghost sm" onclick="P.coverSet('${id}','')">使用預設圖</button></div>`);
};
P.coverSet = (id, pid) => { if (!portalAuthed(id)) return; const c = getCase(id); c.memorial.cover = pid || null; save(); closeModal(); render(); toast('封面已更新'); };
P.coverUpload = async (id, f) => {
  if (!f || !portalAuthed(id)) return;
  const c = getCase(id);
  try { c.memorial.coverSrc = await readPhoto(f); c.memorial.cover = 'own'; save(); closeModal(); render(); toast('封面已更新'); }
  catch (e) { toast('無法讀取這張照片'); }
};

/* ---------- 路由與啟動 ---------- */
function render() {
  const h = location.hash || '#/dash';
  const [a, b, cc] = h.slice(2).split('/');
  const portal = a === 'p';
  document.body.dataset.mode = portal ? 'portal' : 'admin';
  let html;
  if (portal) html = ({ home: pHome, consult: pConsult, track: pTrack, case: () => pCase(cc), memorial: () => pMemorial(cc) }[b] || pHome)();
  else html = ({ dash: viewDash, board: () => viewBoard(b), new: viewNew, case: () => viewCase(b), calendar: viewCalendar, customers: viewCustomers, catalog: () => viewCatalog(b), reports: viewReports, settings: () => viewSettings(b), line: () => viewLine(b), roster: () => viewRoster(b) }[a] || viewDash)();
  $('#app').innerHTML = html;
  $('#actor').innerHTML = S.staff.filter(s => isActive(s) || s.id === S.actorId).map(s => opt(s.id, `${s.name}（${s.role}）`, S.actorId)).join('');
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
  $('#actor').onchange = e => { S.actorId = e.target.value; UI.calMine = null; UI.rosterEdit = false; save(); render(); toast('已切換操作者：' + actor().name); };
  $('#resetBtn').onclick = () => { if (!confirm('清除目前所有資料並重新產生示範案件？')) return; localStorage.removeItem(LS_KEY); load(); location.hash = '#/dash'; render(); toast('已重置示範資料'); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
  autoScheduler(); save();
  render();
  setInterval(autoScheduler, 60000);
});
