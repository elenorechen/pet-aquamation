/* =========================================================
   接上後端時（server/ 建出來的版本）才會啟用：登入、同步、LINE 連結。
   示範版（GitHub Pages）不會執行這裡，資料仍然只在瀏覽器裡。
   - 畫面照舊直接改 S，再呼叫 save()；這裡把改到的部分送到後端
   - 同一筆資料剛好有別人先改了：放棄這次的修改、換成最新的，並告訴使用者
   ========================================================= */
'use strict';
const Sync = { base: new Map(), rev: 0, me: null, busy: false, dirty: false, timer: 0, retry: 0, late: false };

async function api(path, body) {
  const r = await fetch('/api/' + path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json(); if (r.status === 401 && path !== 'login') { liveLogin(); throw Object.assign(new Error('401'), { auth: true }); }
  if (r.status >= 500) throw new Error('server'); return Object.assign(j, { status: r.status });
}
const liveLinks = l => { LIVE = { owner: new Set(l.owner), staff: new Set(l.staff) }; };
/** 現在能不能重畫：開著視窗、正在打字或有未送出的表單時先不動，等下一次 */
const liveIdle = () => $('#modal').classList.contains('hidden') && !document.activeElement?.matches('input,textarea,select') && !location.hash.startsWith('#/new');
function liveRefresh() { if (liveIdle()) { Sync.late = false; render(); } else Sync.late = true; }

/** 收下後端傳來的更新。本機還沒送出的修改保留在上面；那幾筆的版本號不更新，下次送出時後端就會判斷有沒有衝突。
 *  force：放棄本機修改，全部以後端為準 */
function liveTake(r, force) {
  const unsent = new Map(); let n = 0;
  if (!force) { const cur = splitState(S); cur.forEach((v, k) => { if (Sync.base.get(k)?.v !== v) unsent.set(k, v); }); Sync.base.forEach((b, k) => { if (!cur.has(k)) unsent.set(k, null); }); }
  r.docs.forEach(([k, v, rev]) => {
    if (unsent.has(k) && unsent.get(k) !== v) return;
    unsent.delete(k); const b = Sync.base.get(k); if ((b?.v ?? null) !== v) n++;
    if (v === null) Sync.base.delete(k); else Sync.base.set(k, { v, rev });
  });
  Sync.rev = r.rev;
  const same = (a, b) => a.size === b.length && b.every(x => a.has(x)), linked = !same(LIVE.owner, r.links.owner) || !same(LIVE.staff, r.links.staff);
  liveLinks(r.links);
  if (n || force) {
    const m = new Map([...Sync.base].map(([k, d]) => [k, d.v])); unsent.forEach((v, k) => { if (v === null) m.delete(k); else m.set(k, v); });
    const jobs = S?.jobs || {}; S = joinState(m); S.actorId = Sync.me; S.jobs = jobs; ensureNotifyState();
  }
  return n > 0 || linked;
}
async function livePush() {
  if (Sync.busy || !Sync.me) return; Sync.busy = true; Sync.dirty = false;
  const cur = splitState(S), changes = [];
  cur.forEach((v, k) => { const b = Sync.base.get(k); if (b?.v !== v) changes.push({ k, base: b?.rev || 0, v }); });
  Sync.base.forEach((b, k) => { if (!cur.has(k)) changes.push({ k, base: b.rev, v: null }); });
  try {
    if (changes.length) {
      const r = await api('sync', { rev: Sync.rev, changes });
      if (r.conflict) { liveTake(r, true); closeModal(); render(); toast('同一筆資料剛好有別人先改了，剛才的動作沒有存。已換成最新內容，請再確認一次', 'alert'); }
      else if (r.status !== 200) {
        const all = await api('state'); Sync.base.clear(); liveTake(all, true); closeModal(); render(); toast(r.why ? r.why + '，剛才的動作沒有存' : '這次的修改沒有存成功，請再試一次', 'lock');
      } else {
        changes.forEach(({ k, v }) => { if (v === null) Sync.base.delete(k); else Sync.base.set(k, { v, rev: r.rev }); });
        if (liveTake(r)) liveRefresh();
      }
    }
    Sync.retry = 0; liveNet(true);
  } catch (e) { if (!e.auth) { Sync.dirty = true; Sync.retry = Math.min(Sync.retry + 1, 5); liveNet(false); } }
  Sync.busy = false;
  if (Sync.dirty) { clearTimeout(Sync.timer); Sync.timer = setTimeout(livePush, Sync.retry ? 2000 * 2 ** Sync.retry : 50); }
}
async function livePull() {
  if (Sync.late && liveIdle()) liveRefresh();
  if (Sync.busy || Sync.dirty || document.hidden || !Sync.me) return;
  Sync.busy = true;
  try { const r = await api('state?since=' + Sync.rev); if (r.status === 200 && liveTake(r)) liveRefresh(); liveNet(true); } catch (e) { if (!e.auth) liveNet(false); }
  Sync.busy = false; if (Sync.dirty) livePush();
}
function liveNet(ok) {
  let el = $('#netbar'); if (ok) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'netbar'; el.setAttribute('role', 'status'); document.body.append(el); }
  el.textContent = Sync.dirty ? '連線中斷，剛才的修改還沒存。請不要關閉這個頁面，恢復連線後會自動送出' : '連線中斷，畫面可能不是最新的';
}

/* ---------- 啟動與登入 ---------- */
async function liveBoot() {
  document.body.classList.add('live'); document.body.dataset.mode = 'admin'; $('.top-right').innerHTML = '';   // 示範用的切換身分與重置按鈕
  save = () => { Sync.dirty = true; clearTimeout(Sync.timer); Sync.timer = setTimeout(livePush, 50); };
  const t = location.hash.match(/^#\/login\/([\w-]+)$/)?.[1];
  if (t) return liveLoginLink(t);
  let r; try { r = await api('state'); } catch (e) { if (!e.auth) $('#app').innerHTML = '<div class="livebox card"><h2>連不上系統</h2><p class="muted">請檢查網路，再重新整理。</p><button class="btn" onclick="location.reload()">重新整理</button></div>'; return; }
  Sync.me = r.me; LIVE = { owner: new Set(), staff: new Set() }; liveTake(r, true);
  $('.top-right').innerHTML = `<a href="#/line" id="bell" class="bell" aria-label="通知"></a><span class="small">${esc(actor().name)}・${actor().role}</span><button class="btn ghost sm" onclick="liveLogout()">登出</button>`;
  const next = sessionStorage.getItem('next'); sessionStorage.removeItem('next'); if (next && next !== location.hash) location.hash = next; else render();
  setInterval(livePull, 15000); document.addEventListener('visibilitychange', livePull);
  window.addEventListener('beforeunload', e => { if (Sync.dirty || Sync.busy) e.preventDefault(); });
}
function liveLoginLink(t) {
  history.replaceState(null, '', '#/dash');   // 一次性連結不留在網址列
  $('#app').innerHTML = `<div class="livebox card"><h2>登入營運系統</h2><p class="muted">這是你從 LINE 開啟的登入連結。</p><button class="btn" id="liGo">登入</button></div>`;
  $('#liGo').onclick = async () => { const r = await api('login', { token: t }); if (r.ok) location.reload(); else liveLogin('這個登入連結已經用過或過期了，請在 LINE 再傳一次「登入」。'); };
}
let pairTimer = 0;
async function liveLogin(msg) {
  if (Sync.me) { Sync.me = null; $('.top-right').innerHTML = ''; }
  clearInterval(pairTimer); if (!location.hash.startsWith('#/login') && location.hash) sessionStorage.setItem('next', location.hash);
  $('#app').innerHTML = `<div class="livebox card"><h2>登入營運系統</h2>${msg ? `<div class="warnbox">${esc(msg)}</div>` : ''}<p><b>用手機：</b>在員工 LINE 帳號傳「登入」，按回覆裡的按鈕。</p><p><b>用電腦：</b>在員工 LINE 帳號傳下面這行，這個畫面會自動登入。</p><div class="paircode" id="pairCode">…</div><p class="small muted">10 分鐘內有效。還沒綁定 LINE 的話，先跟店長拿連結碼。</p></div>`;
  const p = await api('pair', {}); if (!p.code) { $('#pairCode').textContent = '目前登入人數太多，請稍後再試'; return; }
  $('#pairCode').textContent = `登入 ${p.code}`;
  const t0 = Date.now();
  pairTimer = setInterval(async () => {
    if (document.hidden) return; if (Date.now() - t0 > 9.5 * 60000) { clearInterval(pairTimer); return liveLogin(); }
    try { const r = await api('login', { token: p.secret }); if (r.ok) { clearInterval(pairTimer); location.reload(); } } catch (e) { /* 下一輪再試 */ }
  }, 3000);
}
async function liveLogout() { if (Sync.dirty || Sync.busy) { toast('還有修改正在儲存，請稍等一下再登出', 'alert'); return; } await api('logout', {}); location.reload(); }

/* ---------- LINE 連結 ---------- */
const liveOwnerLine = c => hasLine(c.customer) ? '<span class="badge green">LINE 已連結</span>' : `<span class="missing">LINE 未連結</span> <button class="linkbtn" onclick="A.liveCode('owner','${c.id}')">產生連結碼</button>`;
const liveStaffLine = s => LIVE.staff.has(s.id) ? `<span class="badge green">已連結</span> <button class="linkbtn" onclick="A.liveUnlink('${s.id}')">解除</button>` : isActive(s) ? `<button class="btn sec sm" onclick="A.liveCode('staff','${s.id}')">產生連結碼</button>` : '';
A.liveCode = async (kind, id) => {
  if (Sync.dirty || Sync.busy) await new Promise(r => setTimeout(r, 600));   // 剛改的電話或新員工先存好
  const r = await api('code', { kind, id }); if (!r.code) return toast(r.why || '產生失敗，請再試一次', 'alert');
  const own = kind === 'owner', name = own ? getCase(id).customer.name : staffName(id);
  const msg = own ? `${name}您好，這裡是安息水化。\n請加入我們的 LINE 官方帳號${r.add ? '：' + r.add : ''}\n加入後把這組連結碼傳給我們：${r.code}\n之後接送安排和照片都會傳到 LINE 給您。`
    : `${name}，請加入員工 LINE 帳號${r.add ? '：' + r.add : ''}\n加入後把這組連結碼傳過去：${r.code}`;
  openModal(`<h2>LINE 連結碼</h2><p class="muted">${esc(name)}・${r.days} 天內有效，只能用一次</p><div class="paircode">${r.code}</div>
    <label class="fld"><span>可以直接貼給${own ? '飼主' : '員工'}的文字</span><textarea id="lkMsg" rows="5" readonly>${esc(msg)}</textarea></label>
    ${r.add ? '' : '<div class="warnbox">官方帳號還沒接上，文字裡沒有加好友的連結。</div>'}
    <div class="row end" style="margin-top:10px"><button class="btn" onclick="navigator.clipboard.writeText($('#lkMsg').value).then(()=>toast('已複製','check'),()=>{$('#lkMsg').select();toast('請手動複製')})">複製文字</button></div>`);
};
A.liveUnlink = async id => { if (!confirm(`解除 ${staffName(id)} 的 LINE 連結？\n會同時登出所有裝置，之後收不到 LINE 通知，要重新綁定才能登入。`)) return; const r = await api('unlink', { kind: 'staff', ref: id }); if (r.links) { liveLinks(r.links); render(); } else toast(r.why || '沒有成功', 'alert'); };

function liveInbox(list) {
  if (isBoss()) setTimeout(liveStatus);
  return adminShell('line', `<div class="page-head"><div><h1>通知</h1></div></div><div class="${isBoss() ? 'cols' : ''}"><div class="card liveinbox">${list || '<div class="empty">還沒有通知</div>'}</div>${isBoss() ? '<div class="card" id="liveSt"><h3>LINE 狀態</h3><div class="muted small">讀取中…</div></div>' : ''}</div>`);
}
async function liveStatus() {
  const r = await api('line').catch(() => null), el = $('#liveSt'); if (!r?.staff || !el) return;
  const acc = (n, a) => `<div class="arow"><span class="dot ${a.ok ? 'green' : 'amber'}"></span><b>${n}</b><span class="t">${!a.set ? '還沒設定金鑰' : !a.ok ? '連不上，請檢查 Access Token' : `${esc(a.name)} ${esc(a.basicId)}<div class="small muted">本月已用 ${a.used ?? '—'}${a.quota ? `／${a.quota}` : ''} 則</div>`}</span></div>`;
  const act = S.staff.filter(s => isActive(s)), no = act.filter(s => !LIVE.staff.has(s.id));
  el.innerHTML = `<h3>LINE 狀態</h3>${acc('員工帳號', r.staff)}${acc('飼主帳號', r.owner)}
    <div class="arow"><span class="dot ${no.length ? 'amber' : 'green'}"></span><b>員工綁定</b><span class="t">${act.length - no.length}／${act.length} 人${no.length ? `<div class="small muted">還沒：${no.map(s => esc(s.name)).join('、')}</div>` : ''}</span>${no.length ? '<a class="btn sec sm" href="#/settings">去綁定</a>' : ''}</div>
    ${r.fails.length ? `<h4>近 7 天沒送到</h4>${r.fails.map(f => `<div class="arow"><span class="dot red"></span><span class="t">${f.acct === 'staff' ? '員工' : '飼主'}・${esc(f.err)}</span><b>${f.n} 則</b></div>`).join('')}` : ''}${r.wait ? `<p class="small muted">${r.wait} 則等待重送</p>` : ''}`;
}
