/* =========================================================
   寵物水化營運系統 — 原型核心：資料模型、商業規則、共用工具
   資料存在 localStorage（單一瀏覽器），正式版需改為後端資料庫
   ========================================================= */
'use strict';
const LS_KEY = 'aqua-ops-v1';

/* ---------- 共用工具 ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n, l = 2) => String(n).padStart(l, '0');
const fmtDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmtDT = d => `${fmtDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const parseDate = s => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const parseDT = s => { const d = parseDate(s); const t = (s.split('T')[1] || '00:00').split(':').map(Number); d.setHours(t[0], t[1] || 0, 0, 0); return d; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const addMin = (d, n) => new Date(d.getTime() + n * 60000);
const today = () => fmtDate(new Date());
const nowDT = () => fmtDT(new Date());
const dayOffset = n => fmtDate(addDays(new Date(), n));
const nice = s => s ? s.replace('T', ' ') : '—';
const hm = s => s ? s.slice(11, 16) : '';
const money = n => 'NT$ ' + Math.round(n || 0).toLocaleString();
const uid = () => Math.random().toString(36).slice(2, 9);
const daysBetween = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 86400000);
const WD = ['日', '一', '二', '三', '四', '五', '六'];
const dowLabel = s => '週' + WD[parseDate(s).getDay()];
const overlap = (aS, aE, bS, bE) => aS < bE && bS < aE;
const getP = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
const setP = (o, p, v) => { const ks = p.split('.'); let t = o; ks.slice(0, -1).forEach(k => { t[k] ??= {}; t = t[k]; }); t[ks.at(-1)] = v; };

function toast(msg, icon) { const d = document.createElement('div'); if (icon) d.innerHTML = ico(icon); d.append(msg); $('#toast').appendChild(d); setTimeout(() => d.remove(), 2600); }
function openModal(html) { $('#modalBody').innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); }

/* ---------- 流程定義（對應架構圖五大階段） ---------- */
const STAGES = [
  { key: 'lead', name: '潛客名單', short: '潛客', role: '客服', c: 'var(--lead)', owner: '諮詢中', ownerShort: '諮詢' },
  { key: 's1', name: '1. 諮詢與建檔', short: '諮詢建檔', role: '客服', c: 'var(--s1)', owner: '確認服務內容', ownerShort: '確認服務' },
  { key: 's2', name: '2. 接體與冰存', short: '接體冰存', role: '司機', c: 'var(--s2)', owner: '接寶貝回來、安置', ownerShort: '接回安置' },
  { key: 's3', name: '3. 美容、儀式與收費', short: '美容儀式收費', role: '禮儀師', c: 'var(--s3)', owner: '美容淨身與告別', ownerShort: '美容告別' },
  { key: 's4', name: '4. 水化與撿骨', short: '水化撿骨', role: '水化技師', c: 'var(--s4)', owner: '水化與骨骼整理', ownerShort: '水化' },
  { key: 's5', name: '5. 精工、返家與結案', short: '精工返家', role: '精工', c: 'var(--s5)', owner: '製作紀念品、陪牠回家', ownerShort: '回家' },
  { key: 'closed', name: '已結案', short: '結案', role: null, c: 'var(--closed)', owner: '已平安回家', ownerShort: '完成' },
];
const ORDER = STAGES.map(s => s.key);
const CANCELLED = { key: 'cancelled', name: '已取消', short: '已取消', role: null, c: 'var(--closed)' };
const stage = k => STAGES.find(s => s.key === k) || (k === 'cancelled' ? CANCELLED : undefined);
/** 已結案或已取消：不再派工、催辦、計費 */
const isDone = c => c.status === 'closed' || c.status === 'cancelled';
/** 給飼主看的階段名稱：不出現「收費」「撿骨」這類內部用語 */
const ownerStage = k => { const s = stage(k); return s?.owner || s?.name || ''; };
const stageIdx = k => ORDER.indexOf(k);

const PICKUP_SLOTS = {
  am: { name: '上午 09:00–12:00', start: '09:00', end: '12:00' },
  pm: { name: '下午 13:00–17:00', start: '13:00', end: '17:00' },
  ev: { name: '晚間 18:00–21:00', start: '18:00', end: '21:00' },
  nt: { name: '夜間 21:00 後（待命司機）', start: '21:00', end: '23:59', night: true },
};
/** 給飼主看的時段說法（夜間不提「待命」） */
const slotForOwner = k => PICKUP_SLOTS[k]?.night ? '晚間 21:00 後' : PICKUP_SLOTS[k]?.name || '';
const ROUTE_CAP = 4;            // 司機每趟併車上限（點）
const FREE_FREEZER_DAYS = 7;    // 冰存免費天數
const FREEZER_FEE = 200;        // 超過後每日費用
const DUR = { ceremony: 90, groom: 60, aqua: 240, ret: 60 }; // 分鐘
const CHECK_ITEMS = { photo: '點燈照', slides: '追思投影片', props: '祝福備品' };
const ADDON_CATS = ['骨灰罐', '紀念品', '儀式', '紙紮代燒'];
/** 方案含的告別式分鐘數（0＝不含告別式）；舊的價格快照沒有這個欄位時看價目表 */
const planCer = c => planOf(c)?.cer ?? plan(c.planId)?.cer ?? 0;
const cerDur = c => planCer(c) || 60;
/** 要準備追思投影片：方案內含，或另外加購 */
const needSlides = c => !!(planOf(c)?.slides ?? plan(c.planId)?.slides) || c.addons.some(a => addon(a.addonId)?.slides);
const cerItems = c => Object.entries(CHECK_ITEMS).filter(([k]) => k !== 'slides' || needSlides(c));
const cerChecked = c => cerItems(c).every(([k]) => c.ceremony?.checklist?.[k]);
/** 電話只留數字，比對重複客戶用 */
const normPhone = s => String(s || '').replace(/\D/g, '');
const samePhone = (phone, exceptId) => { const p = normPhone(phone); return p.length < 8 ? [] : S.cases.filter(x => x.id !== exceptId && normPhone(x.customer.phone) === p); };
/** 祝福商城可以訂到什麼時候：紙紮要在水化前代燒、腳印與毛髮要在水化前取，鮮花要在告別式前布置 */
const SHOP_WHEN = { body: '水化開始前', ceremony: '告別式前', open: '結案前都可以' };
const shopWhen = a => a.when || (a.cat === '紙紮代燒' || a.cat === '紀念品' ? 'body' : a.cat === '儀式' ? 'ceremony' : 'open');
/** 現在不能在商城訂購的原因；可以訂購時回傳空字串 */
function shopBlock(c, a) {
  if (isDone(c)) return '服務已結束';
  const now = new Date(), w = shopWhen(a);
  if (w === 'body') {
    if (c.aqua?.doneAt || stageIdx(c.status) > stageIdx('s4')) return '水化已完成';
    if (c.aqua?.startedAt) return '水化已開始';
    if (c.aqua?.start && parseDT(c.aqua.start) - now < 2 * 36e5) return '水化即將開始，來不及準備';
  }
  if (w === 'ceremony') {
    const cer = c.ceremony;
    if (cer?.type === '不儀式') return '這次沒有舉行告別式';
    if (cer?.doneAt) return '告別式已結束';
    if (!cer?.start) return '告別式時間確定後就可以訂購';
    if (parseDT(cer.start) - now < 3 * 36e5) return '告別式快開始了，來不及準備';
  }
  return '';
}
/** 骨骼確認要給飼主看的照片：水化完成之後拍的 */
const bonePhotos = c => c.aqua?.doneAt ? c.photos.filter(p => p.at >= c.aqua.doneAt) : [];
const SOURCES = ['LINE', 'AI客服', '電話', '官網', '特約商轉介'];
const RET_METHODS = ['司機送回', '自取', '宅配'];
const PAY_METHODS = ['現金', '刷卡', '轉帳', 'LINE Pay'];

/* ---------- 狀態 ---------- */
let S;
/** 接上後端（真的 LINE）時才有值：{ owner: Set(已綁定的飼主電話), staff: Set(已綁定的員工 id) }；示範版是 null */
let LIVE = null;
/** 飼主收不收得到 LINE：示範版看有沒有填 LINE ID，接上後端後看有沒有真的綁定 */
const hasLine = cust => LIVE ? LIVE.owner.has(normPhone(cust.phone)) : !!cust.line;
function save() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(S)); }
  catch (e) { toast('瀏覽器儲存空間已滿，請刪除部分照片或重置資料'); }
}
/** 舊版資料把 emoji 存在加購品與通知內文，改成 SVG 圖示名稱 */
function migrateIcons() {
  const EM = { '🏺': 'urn', '📦': 'box', '💎': 'gem', '🖼': 'photo', '🌸': 'flower', '🎞': 'movie', '🕯': 'candle', '💐': 'plant', '🏠': 'cottage', '🍖': 'cookie', '🎁': 'gift' };
  S.addons.forEach(a => { if (!ICONS[a.icon]) a.icon = EM[a.icon] || 'gift'; });
  const strip = t => typeof t === 'string' ? t.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]\u{FE0F}?\s?/gu, '') : t;
  (S.staffMsgs || []).forEach(m => { m.title = strip(m.title); m.body = strip(m.body); });
}
function load() {
  const raw = localStorage.getItem(LS_KEY);
  if (raw) { try { S = JSON.parse(raw); ensureNotifyState(); migrateIcons(); ensureRosterState(); ensureCaseState(); return; } catch (e) { /* 損毀則重建 */ } }
  S = seed(); ensureNotifyState(); ensureRosterState(); ensureCaseState(); seedStaffMsgs(); save();
}

const getCase = id => S.cases.find(c => c.id === id);
const staff = id => S.staff.find(s => s.id === id);
const staffName = id => staff(id)?.name || '—';
const plan = id => S.plans.find(p => p.id === id);
const addon = id => S.addons.find(a => a.id === id);
const hospital = id => S.hospitals.find(h => h.id === id);
const resource = id => S.resources.find(r => r.id === id);
const actor = () => staff(S.actorId) || S.staff[0];
/* ---------- 權限：依登入者的職務 ---------- */
const ROLES = ['客服', '司機', '美容師', '禮儀師', '水化技師', '精工', '店長', '管理員'];
/** 管理職：可以代替任何人完成步驟、調整權限，也會收到主管通知 */
const ADMIN_ROLES = ['店長', '管理員'];
const isAdmin = st => ADMIN_ROLES.includes(st?.role);
/* roles 是預設值；在「員工與設定 → 權限」勾選後存在 S.perms，前端與後端都看同一份。店長固定有全部權限，避免所有人都被鎖在外面 */
const PERMS = {
  pay: { roles: [...ADMIN_ROLES, '客服', '禮儀師'], name: '收款與開立電子發票' },
  refund: { roles: ADMIN_ROLES, name: '取消案件、退款、作廢發票' },
  back: { roles: ADMIN_ROLES, name: '退回上一階段、更正已完成的步驟、變更方案' },
  reopen: { roles: ADMIN_ROLES, name: '重新開啟已結案的案件' },
  delLead: { roles: [...ADMIN_ROLES, '客服'], name: '刪除潛客' },
  customers: { roles: [...ADMIN_ROLES, '客服'], name: '客戶與寵物名單' },
  price: { roles: ADMIN_ROLES, name: '方案、價格與商城上架' },
  payout: { roles: ADMIN_ROLES, name: '營運報表與特約商撥款' },
  roster: { roles: ADMIN_ROLES, name: '排班、班別、核准劃休、補登打卡、夜間待命' },
  staff: { roles: ADMIN_ROLES, name: '員工、職務、特約商與設備' },
};
const permRoles = k => S.perms?.[k] || PERMS[k].roles;
const mayRole = (role, k) => role === '店長' || permRoles(k).includes(role);
const can = k => mayRole(actor().role, k);
const permNote = k => `「${PERMS[k].name}」只有${permRoles(k).join('、')}可以操作`;
/** 當天（傳日期）或該時刻（傳日期時間）是否在班；班表在 roster.js */
const worksOn = (st, x) => x.length > 10 ? worksAt(st, x, x) : isWork(rosterCode(st, x));
/** 還在職（leftAt＝離職生效日，那天起不再排班派工） */
const isActive = (st, d = today()) => !!st && (!st.leftAt || d < st.leftAt);
/** 可以接新工作的人：已設定離職日的人不再接新的負責案件 */
const assignable = st => !!st && !st.leftAt;
/** 冰櫃空格 */
function freeFreezerSlots(exceptId) {
  const used = S.cases.filter(x => x.id !== exceptId && x.freezer?.inAt && !x.freezer.outAt).map(x => x.freezer.slot);
  return Array.from({ length: S.freezerSlots }, (_, i) => i + 1).filter(n => !used.includes(n));
}

function addLog(c, text, by) { c.log.unshift({ at: nowDT(), by: by ?? actor().name, text }); }
/** 這個步驟原本排給誰 */
function assignees(c, step) {
  const own = c.owners[c.status];
  const x = { pickup: [c.pickup?.driverId], groom: [c.groom?.groomerId], ceremony: c.ceremony?.staffIds, aqua: [c.aqua?.techId], ret: [c.ret?.driverId] }[step];
  const ids = (x || []).filter(Boolean); return ids.length ? ids : [own].filter(Boolean);
}
/** 完成步驟的紀錄：不是原本負責的人做的，註明是代替誰操作（by 是實際執行的人） */
function doLog(c, step, text) {
  const who = assignees(c, step);
  addLog(c, text + (who.length && !who.includes(actor().id) ? `（代操作，原負責人 ${who.map(staffName).join('、')}）` : ''));
}
/** 通知飼主（飼主 LINE 帳號）。沒有 LINE 的飼主送不到：標記起來，提醒員工改用電話告知
 *  extra：{ photos:[照片 id], act:'bone' } 接上後端時，照片和確認按鈕會直接放進 LINE 訊息 */
function notify(c, msg, extra) {
  const noLine = !hasLine(c.customer), short = msg.length > 40 ? msg.slice(0, 40) + '…' : msg;
  c.notices.push({ id: uid(), at: nowDT(), msg, ...(extra || {}), ...(noLine ? { noLine: true } : {}) });
  addLog(c, noLine ? `飼主沒有 LINE，這則通知沒送出，請改用電話或簡訊告知：「${short}」` : `已透過 LINE 通知飼主：「${short}」`, '系統');
}
const unsent = c => c.notices.filter(n => n.noLine && !n.calledAt);

/* ---------- 案件編號＋防錯條碼 ---------- */
function assignNumber(c, dateStr = today()) {
  if (c.no) return;
  const key = dateStr.replace(/-/g, '');
  S.counters.case[key] = (S.counters.case[key] || 0) + 1;
  c.no = `PA-${key}-${pad(S.counters.case[key], 3)}`;
  c.code = makeCode(c.no);
}
function makeCode(no) {
  // 檢查碼：數字由右往左交替乘 3／1（同 EAN 規則），用來擋掉手誤或掃錯案件
  const digits = no.replace(/\D/g, '').split('').reverse().map(Number);
  const sum = digits.reduce((s, d, i) => s + d * (i % 2 === 0 ? 3 : 1), 0);
  return no.replace(/-/g, '') + ((10 - sum % 10) % 10);
}
const normCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function verifyScan(c, input) { return normCode(input) === c.code; }

const C39 = {
  '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn', '4': 'nnnwwnnnw', '5': 'wnnwwnnnn', '6': 'nnwwwnnnn', '7': 'nnnwnnwnw', '8': 'wnnwnnwnn', '9': 'nnwwnnwnn',
  'A': 'wnnnnwnnw', 'P': 'nnwnwnnwn', '-': 'nwnnnnwnw', '*': 'nwnnwnwnn',
};
function barcodeSVG(text, h = 56) {
  const s = '*' + text + '*'; let x = 12; const N = 2, W = 5, rects = [];
  for (const ch of s) {
    const p = C39[ch]; if (!p) continue;
    for (let i = 0; i < 9; i++) { const w = p[i] === 'w' ? W : N; if (i % 2 === 0) rects.push(`<rect x="${x}" y="6" width="${w}" height="${h}"/>`); x += w; }
    x += N;
  }
  const vw = x + 12;
  return `<svg class="barcode" viewBox="0 0 ${vw} ${h + 26}" xmlns="http://www.w3.org/2000/svg"><rect width="${vw}" height="${h + 26}" fill="#fff"/><g fill="#000">${rects.join('')}</g><text x="${vw / 2}" y="${h + 21}" text-anchor="middle" font-size="13" font-family="Consolas,monospace">${text}</text></svg>`;
}

/* ---------- 計價與帳務 ---------- */
/* 價格鎖在案件上：選方案、加購的當下記下單價，之後改價目表不影響已建立的案件 */
const snapOf = p => p ? { id: p.id, name: p.name, base: p.base, baseKg: p.baseKg, perKg: p.perKg, cer: p.cer ?? 0, slides: !!p.slides, at: nowDT() } : null;
function snapPlan(c) { c.planSnap = snapOf(plan(c.planId)); }
const planOf = c => c.planSnap?.id === c.planId ? c.planSnap : plan(c.planId);
const priceFor = (p, w) => p ? p.base + Math.max(0, Math.ceil((+w || 0) - p.baseKg)) * p.perKg : 0;
const planPrice = c => priceFor(planOf(c), c.pet.weight);
const linePrice = a => a.price ?? addon(a.addonId)?.price ?? 0;
const lineName = a => addon(a.addonId)?.name || a.name || '已下架品項';
/** 報價確認時記下的方案與金額；之後改方案或體重要請飼主重新確認 */
const quoteOf = c => ({ at: nowDT(), planId: c.planId, weight: +c.pet.weight || 0, planAmt: planPrice(c), total: billTotal(c) });
const quoteChanged = c => !!c.quote && (c.quote.planId !== c.planId || c.quote.planAmt !== planPrice(c));

function freezerDays(c) {
  if (!c.freezer?.inAt) return 0;
  const end = c.freezer.outAt ? c.freezer.outAt.slice(0, 10) : today();
  return daysBetween(c.freezer.inAt, end) + 1;
}
/** 飼主決定好的日子：告別式那天、或選「不儀式」那天。之後等水化排程是我們的事，不再收冰存費 */
const fzDecided = c => c.ceremony?.type === '告別式' ? c.ceremony.start?.slice(0, 10) : c.ceremony?.type === '不儀式' ? c.ceremony.at?.slice(0, 10) : null;
function freezerBillEnd(c) { return [fzDecided(c), c.freezer?.outAt?.slice(0, 10), c.cancel?.at.slice(0, 10), today()].filter(Boolean).sort()[0]; }
const freezerBillDays = c => c.freezer?.inAt ? Math.max(0, daysBetween(c.freezer.inAt, freezerBillEnd(c)) + 1) : 0;
/** 還在累計冰存費（每天會多一筆） */
const fzAccruing = c => !!c.freezer?.inAt && !c.freezer.outAt && !isDone(c) && !(fzDecided(c) && fzDecided(c) <= today());
const freezerFee = c => Math.max(0, freezerBillDays(c) - FREE_FREEZER_DAYS) * FREEZER_FEE;
function billItems(c) {
  const items = []; const p = planOf(c);
  if (p) items.push({ key: 'plan', name: `${p.name}（${c.pet.weight || 0} kg）`, amt: planPrice(c), kind: 'plan' });
  c.addons.forEach(a => {
    const ad = addon(a.addonId); const cat = ad?.cat || a.cat;
    items.push({ key: 'ad:' + a.lineId, name: lineName(a) + (a.qty > 1 ? ` ×${a.qty}` : '') + (cat === '紙紮代燒' ? '（外購代燒費）' : '') + (a.online ? '〔線上商城〕' : ''), amt: linePrice(a) * a.qty, kind: cat, online: !!a.online });
  });
  const ff = freezerFee(c);
  if (ff) items.push({ key: 'freezer', name: `冰存逾 ${FREE_FREEZER_DAYS} 日（${freezerBillDays(c) - FREE_FREEZER_DAYS} 日 × ${FREEZER_FEE}）`, amt: ff, kind: 'freezer' });
  return items;
}
const billTotal = c => billItems(c).reduce((s, i) => s + i.amt, 0);
const paid = c => c.payments.reduce((s, p) => s + p.amount, 0);
const refunded = c => -c.payments.filter(p => p.amount < 0).reduce((s, p) => s + p.amount, 0);
const due = c => c.status === 'cancelled' ? 0 : billTotal(c) - paid(c);

const liveInv = c => c.invoices.filter(i => !i.voidAt);
const invNet = inv => inv.total - (inv.allow || []).reduce((s, a) => s + a.amt, 0);
/** 電子發票每兩個月一期；同期內可以作廢，跨期只能開折讓單 */
const invPeriod = s => s.slice(0, 4) + '-' + Math.ceil(+s.slice(5, 7) / 2);
const canVoidInv = inv => !inv.voidAt && !(inv.allow || []).length && invPeriod(inv.at) === invPeriod(nowDT());
function issueInvoice(c, items, total, carrier) {
  S.counters.invoice += 1;
  const sales = Math.round(total / 1.05);
  const inv = { no: 'PA' + pad(S.counters.invoice, 8), at: nowDT(), items, total, sales, tax: total - sales, buyer: c.customer.name || '個人', carrier: carrier || '' };
  c.invoices.push(inv);
  addLog(c, `電子發票 ${inv.no} 開立 ${money(total)}`, '系統');
  return inv;
}
function takePayment(c, { amount, method, carrier, items, online }) {
  if (amount <= 0) return null;
  let invItems = items;
  if (!invItems) {
    // 只開這次新增或變動的項目（例如補收冰存費），不會寫成籠統的「追加項目」
    const billed = {};
    liveInv(c).forEach(inv => inv.items.forEach(it => { if (it.key) billed[it.key] = (billed[it.key] || 0) + it.amt; }));
    invItems = billItems(c).filter(i => !i.online).map(i => ({ key: i.key, name: i.name + (billed[i.key] ? '（差額）' : ''), amt: i.amt - (billed[i.key] || 0) })).filter(i => i.amt);
    const sum = invItems.reduce((s, i) => s + i.amt, 0);
    if (sum !== amount) invItems = [{ name: '服務費用', amt: amount }];
  }
  const inv = issueInvoice(c, invItems, amount, carrier);
  c.payments.push({ id: uid(), amount, method, at: nowDT(), by: online ? '飼主（線上）' : actor().name, byId: online ? null : actor().id, invoiceNo: inv.no, online: !!online });
  addLog(c, `收款 ${money(amount)}（${method}）`, online ? '飼主' : undefined);
  return inv;
}

/** 退款：同期發票整張作廢，其餘開折讓單（從最新的發票開始沖） */
function refundCase(c, amount, method, reason) {
  const now = nowDT(), done = []; let left = amount;
  [...liveInv(c)].reverse().forEach(inv => {
    if (left <= 0) return;
    const x = Math.min(left, invNet(inv)); if (x <= 0) return;
    if (x === inv.total && canVoidInv(inv)) { inv.voidAt = now; inv.voidReason = reason; done.push(`作廢發票 ${inv.no}`); }
    else { S.counters.allow = (S.counters.allow || 0) + 1; (inv.allow ??= []).push({ no: 'AL' + pad(S.counters.allow, 6), amt: x, at: now, reason }); done.push(`發票 ${inv.no} 開立折讓 ${money(x)}`); }
    left -= x;
  });
  c.payments.push({ id: uid(), amount: -amount, method, at: now, by: actor().name, byId: actor().id, refund: true, reason, note: done.join('、') });
  addLog(c, `退款 ${money(amount)}（${method}）：${done.join('、') || '無發票可沖'}・原因：${reason}`);
  return done;
}
/** 發票開錯（載具、品名）：同期作廢並重開一張同金額的 */
function reissueInvoice(c, no, carrier) {
  const old = c.invoices.find(i => i.no === no); if (!old || !canVoidInv(old)) return null;
  old.voidAt = nowDT(); old.voidReason = '作廢重開';
  const inv = issueInvoice(c, old.items.map(i => ({ ...i })), old.total, carrier ?? old.carrier);
  inv.replaces = old.no; old.replacedBy = inv.no;
  c.payments.filter(p => p.invoiceNo === old.no).forEach(p => { p.invoiceNo = inv.no; });
  addLog(c, `電子發票 ${old.no} 作廢，重開 ${inv.no}`);
  return inv;
}

/** 取消案件會影響的排程、冰櫃、子單與員工（取消前先算給店長看） */
function cancelImpact(c) {
  const now = new Date(), items = [], staffIds = new Set();
  events().filter(e => e.c.id === c.id && parseDT(e.end) > now).forEach(e => {
    const done = (e.kind === 'pickup' && c.pickup.doneAt) || (e.kind === 'groom' && c.groom.doneAt) || (e.kind === 'ceremony' && c.ceremony.doneAt) || (e.kind === 'aqua' && c.aqua.startedAt);
    if (done) return;
    items.push(`${EV_LABEL[e.kind]} ${e.kind === 'pickup' ? e.c.pickup.date + ' ' + PICKUP_SLOTS[e.c.pickup.slot].name : nice(e.start)}${e.res ? '・' + resource(e.res)?.name : ''}${e.staff.length ? '（' + e.staff.map(staffName).join('、') + '）' : ''}`);
    e.staff.forEach(id => staffIds.add(id));
  });
  if (c.freezer?.inAt && !c.freezer.outAt) items.push(`釋放冰櫃 ${pad(c.freezer.slot)} 號`);
  const subs = c.subOrders.filter(o => o.status !== '已交付');
  if (subs.length) items.push(`委外子單 ${subs.length} 筆改為已取消${subs.some(o => o.orderedAt) ? '（已下單的請聯絡廠商）' : ''}`);
  const o = c.owners[c.status]; if (o) staffIds.add(o);
  const tasks = S.staffMsgs.filter(m => m.caseId === c.id && m.needAck && !m.ackAt && !m.voidAt).length;
  if (tasks) items.push(`關閉 ${tasks} 則未確認的員工任務`);
  return { items, staffIds: [...staffIds] };
}
function cancelCase(c, { reason, refund = 0, method = '現金', tellOwner = true }) {
  const im = cancelImpact(c), now = nowDT();
  if (refund > 0) refundCase(c, refund, method, '案件取消：' + reason);
  c.cancel = { at: now, by: actor().name, byId: actor().id, reason, from: c.status, refund, released: im.items };
  c.status = 'cancelled';
  if (c.freezer?.inAt && !c.freezer.outAt) c.freezer.outAt = now;
  c.subOrders.forEach(o => { if (o.status !== '已交付') o.status = '已取消'; });
  S.staffMsgs.forEach(m => { if (m.caseId === c.id && m.needAck && !m.ackAt) m.voidAt = now; });
  addLog(c, `取消案件（原階段：${stage(c.cancel.from).name}）・原因：${reason}${im.items.length ? '・' + im.items.join('、') : ''}`);
  if (tellOwner) notify(c, `${c.pet.name}的服務已經取消${refund ? `，退款 ${money(refund)} 將以${method}退回` : ''}。謝謝您曾經信任我們，如有任何需要，歡迎隨時聯繫。`);
  onCaseCancelled(c, im, reason);
  return im;
}

/* ---------- 行事曆事件：所有排程都由案件推導，避免兩份資料不同步 ---------- */
function events() {
  const ev = [];
  S.cases.forEach(c => {
    if (c.status === 'cancelled') return;   // 取消的案件不再佔場地、機台與人力
    if (c.pickup?.date && c.pickup.slot) {
      const sl = PICKUP_SLOTS[c.pickup.slot];
      ev.push({ kind: 'pickup', c, start: c.pickup.date + 'T' + sl.start, end: c.pickup.date + 'T' + sl.end, staff: [c.pickup.driverId].filter(Boolean), done: !!c.pickup.doneAt });
    }
    if (c.ceremony?.type === '告別式' && c.ceremony.start)
      ev.push({ kind: 'ceremony', c, start: c.ceremony.start, end: fmtDT(addMin(parseDT(c.ceremony.start), cerDur(c))), res: c.ceremony.hallId, staff: c.ceremony.staffIds || [], done: !!c.ceremony.doneAt });
    if (c.groom?.start)
      ev.push({ kind: 'groom', c, start: c.groom.start, end: fmtDT(addMin(parseDT(c.groom.start), DUR.groom)), staff: [c.groom.groomerId], done: !!c.groom.doneAt });
    if (c.aqua?.start)
      ev.push({ kind: 'aqua', c, start: c.aqua.start, end: fmtDT(addMin(parseDT(c.aqua.start), DUR.aqua)), res: c.aqua.machineId, staff: [c.aqua.techId].filter(Boolean), done: !!c.aqua.doneAt });
    if (c.ret?.method === '司機送回' && c.ret.start)
      ev.push({ kind: 'ret', c, start: c.ret.start, end: fmtDT(addMin(parseDT(c.ret.start), DUR.ret)), staff: [c.ret.driverId].filter(Boolean), done: !!c.sign?.at });
  });
  return ev;
}
const EV_LABEL = { pickup: '接體', ceremony: '告別式', groom: '美容', aqua: '水化', ret: '返家' };

/* 撞期只看還沒做完的工作：按了完成，人和機台就空出來（行事曆仍會顯示） */
function resourceConflicts(resId, start, end, caseId, kind) {
  const s = parseDT(start), e = parseDT(end);
  return events().filter(ev => !ev.done && ev.res === resId && !(ev.c.id === caseId && ev.kind === kind) && overlap(s, e, parseDT(ev.start), parseDT(ev.end)));
}
function staffConflicts(staffId, start, end, caseId, kind, ignorePickups) {
  const s = parseDT(start), e = parseDT(end);
  return events().filter(ev => !ev.done && ev.staff.includes(staffId) && !(ev.c.id === caseId && ev.kind === kind) && !(ignorePickups && ev.kind === 'pickup') && overlap(s, e, parseDT(ev.start), parseDT(ev.end)));
}
/** 依班表自動派工：該職務、該時段在班、時段不衝突，取當日工作量最少者 */
function autoStaff(role, start, end, caseId, kind) {
  const date = start.slice(0, 10);
  const load = id => events().filter(ev => ev.staff.includes(id) && ev.start.startsWith(date)).length;
  const cands = S.staff.filter(s => s.role === role && worksAt(s, start, end) && !staffConflicts(s.id, start, end, caseId, kind).length);
  cands.sort((a, b) => load(a.id) - load(b.id));
  return cands[0] || null;
}
/** 自動派工派不到時，說明每個人為什麼不行 */
function noStaffWhy(role, start, end, caseId, kind) {
  const date = start.slice(0, 10), all = S.staff.filter(s => s.role === role && isActive(s, date));
  if (!all.length) return [`沒有在職的${role}，請先到「員工與設定」新增`];
  return all.map(s => {
    if (!worksAt(s, start, end)) {
      const sh = shiftOf(s, date);
      return `${s.name}：${start.slice(11, 16) >= '21:00' ? '當晚沒有排待命' : sh?.work ? `當天是${shiftText(rosterCode(s, date), s.role, date)}，這個時段不在班` : `當天${sh?.name || '沒有排班'}`}`;
    }
    const x = staffConflicts(s.id, start, end, caseId, kind, kind === 'pickup')[0];
    if (x) return `${s.name}：${x.start.slice(11, 16)}–${x.end.slice(11, 16)} 有「${x.c.pet.name}」${EV_LABEL[x.kind]}`;
    return kind === 'pickup' ? `${s.name}：這趟已滿 ${ROUTE_CAP} 點` : null;
  }).filter(Boolean);
}
/** 接體派單：同日同時段已有路線且未滿的司機優先（併車），否則找有班的司機 */
function dispatchPickup(c, date, slot) {
  const sl = PICKUP_SLOTS[slot];
  const route = id => S.cases.filter(x => x.id !== c.id && x.pickup?.date === date && x.pickup.slot === slot && x.pickup.driverId === id && !x.pickup.doneAt);
  const cands = S.staff.filter(s => s.role === '司機' && worksAt(s, date + 'T' + sl.start, date + 'T' + sl.end) && route(s.id).length < ROUTE_CAP
    && !staffConflicts(s.id, date + 'T' + sl.start, date + 'T' + sl.end, c.id, 'pickup', true).length);
  cands.sort((a, b) => route(b.id).length - route(a.id).length);
  return cands[0] || null;
}
const routeMates = c => !c.pickup?.driverId ? [] : S.cases.filter(x => x.id !== c.id && x.pickup?.date === c.pickup.date && x.pickup.slot === c.pickup.slot && x.pickup.driverId === c.pickup.driverId);

/** 找最近可用時段：場地/機台與人員都不衝突 */
function suggestSlot(resType, role, dur, kind, c, fromDate) {
  const now = new Date();
  for (let d = 0; d < 14; d++) {
    const date = fmtDate(addDays(parseDate(fromDate || today()), d));
    for (let m = 9 * 60; m + dur <= 21 * 60; m += 30) {
      const start = `${date}T${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
      if (parseDT(start) < now) continue;
      const end = fmtDT(addMin(parseDT(start), dur));
      for (const r of S.resources.filter(r => r.type === resType)) {
        if (resourceConflicts(r.id, start, end, c.id, kind).length) continue;
        const st = autoStaff(role, start, end, c.id, kind);
        if (st) return { start, resId: r.id, staffId: st.id };
      }
    }
  }
  return null;
}
/* 水化機台只看機台本身有沒有空，跟員工下班時間無關；技師另外指派，排不到人也能先鎖機台 */
/** 找技師：優先整段都在班的人，其次開始時在班的人（做到下班後由值班接手），都沒有回傳 null */
function pickTech(start, end, caseId) {
  const full = autoStaff('水化技師', start, end, caseId, 'aqua'); if (full) return full;
  return S.staff.find(s => s.role === '水化技師' && worksAt(s, start, start) && !staffConflicts(s.id, start, end, caseId, 'aqua').some(e => e.kind !== 'aqua')) || null;
}
/** 最近可用的機台時段：先找開始時有技師在班的，兩週內都沒有就回傳最早的空機台 */
function suggestMachine(c) {
  const now = new Date(), ms = S.resources.filter(r => r.type === 'machine'); let first = null;
  for (let d = 0; d < 14; d++) for (let m = 8 * 60; m <= 20 * 60; m += 30) {
    const start = `${dayOffset(d)}T${pad(Math.floor(m / 60))}:${pad(m % 60)}`; if (parseDT(start) < now) continue;
    const end = fmtDT(addMin(parseDT(start), DUR.aqua)), r = ms.find(r => !resourceConflicts(r.id, start, end, c.id, 'aqua').length); if (!r) continue;
    const st = pickTech(start, end, c.id); if (st) return { start, resId: r.id, staffId: st.id };
    first ??= { start, resId: r.id, staffId: '' };
  }
  return first;
}
/** 已鎖定的機台，人力上還要注意什麼（只提醒，不擋） */
function techNotes(c) {
  const a = c.aqua; if (!a?.start || a.doneAt) return [];
  const st = staff(a.techId); if (!st) return a.startedAt ? [] : ['還沒有指派技師。可以之後再指派，或由值班人員直接掃碼開始'];
  const end = fmtDT(addMin(parseDT(a.start), DUR.aqua)), out = [], d = a.start.slice(0, 10), sh = shiftText(rosterCode(st, d), st.role, d);
  if (!worksAt(st, a.start, a.start)) out.push(`${st.name} 這個時間不在班（${sh}），請改派或安排值班人員`);
  else if (!worksAt(st, a.start, end)) out.push(`水化到 ${end.slice(11, 16)} 才結束，超過 ${st.name} 的班別（${sh}），請安排值班人員接手`);
  staffConflicts(st.id, a.start, end, c.id, 'aqua').forEach(e => out.push(`${st.name} 同時段還有「${e.c.pet.name}」${EV_LABEL[e.kind]}`));
  return out;
}
/** 儀式前 1–3 天自動派工美容（優先前一天），都排不到則當天儀式前 */
function autoGroom(c) {
  const cer = parseDT(c.ceremony.start);
  const tries = [];
  [1, 2, 3].forEach(off => { const d = fmtDate(addDays(cer, -off)); if (d >= today()) ['10:00', '13:00', '15:00', '11:00', '16:00'].forEach(t => tries.push(d + 'T' + t)); });
  tries.push(fmtDT(addMin(cer, -120)));
  for (const start of tries) {
    if (parseDT(start) < new Date() && start !== tries.at(-1)) continue;
    const st = autoStaff('美容師', start, fmtDT(addMin(parseDT(start), DUR.groom)), c.id, 'groom');
    if (st) return { start, groomerId: st.id };
  }
  return null;
}

function syncSubOrders(c) {
  c.addons.forEach(a => {
    const ad = addon(a.addonId);
    if (!ad || !ad.outsourced || ad.cat !== '紀念品') return;
    if (c.subOrders.some(o => o.lineId === a.lineId)) return;
    c.subOrders.push({ id: uid(), lineId: a.lineId, name: ad.name, vendor: ad.vendor || '', status: '待下單', orderedAt: null, history: [] });
    addLog(c, `自動開立委外子單：${ad.name}`, '系統');
  });
}
const SUB_FLOW = ['待下單', '委外製作中', '已回件', '已交付'];

/* ---------- 各階段檢核（決定能否進入下一階段） ---------- */
function checklist(c) {
  switch (c.status) {
    case 'lead': return [
      { ok: !!c.customer.phone, t: '已留飼主電話' },
      { ok: !!c.pet.name, t: '已填寵物名字' }];
    case 's1': return [
      { ok: !!(c.customer.name && c.customer.phone), t: '飼主姓名與電話' },
      { ok: !!(c.pet.name && +c.pet.weight > 0), t: '寵物名字與體重' },
      { ok: !!c.pet.passed, t: '已填離世日（官網先諮詢的案件會是空白）' },
      { ok: !!c.planId, t: '已選方案並產生報價' },
      { ok: !!c.quoteConfirmed, t: '飼主已確認報價' }];
    case 's2': return [
      { ok: !!c.pickup?.driverId, t: '預約接體並派單' },
      { ok: !!c.pickup?.doneAt, t: '完成接體' },
      { ok: !!c.freezer?.inAt, t: '掃碼入冰櫃' },
      { ok: c.photos.length > 0, t: '拍照上傳並回傳飼主' }];
    case 's3': {
      const r = [{ ok: !!c.ceremony?.type, t: '與飼主確認儀式安排' }];
      if (c.ceremony?.type === '告別式') r.push(
        ...(planCer(c) ? [] : [{ ok: false, t: '目前方案不含告別式，請改成含告別式的方案' }]),
        { ok: !!(c.ceremony.start && c.ceremony.hallId && c.ceremony.staffIds?.length), t: '鎖定儀式時間＋場地＋人員' },
        { ok: !!c.groom?.groomerId, t: '儀式前自動派工美容' },
        { ok: !!c.groom?.doneAt, t: '美容完成' },
        { ok: cerChecked(c), t: '檢核' + cerItems(c).map(([, l]) => l).join('／') },
        { ok: !!c.ceremony.doneAt, t: '告別式完成' });
      r.push({ ok: paid(c) > 0 && due(c) <= 0, t: c.ceremony?.type === '不儀式' ? '不儀式：水化前先收費＋開立電子發票' : '告別式當天收費＋開立電子發票' });
      return r;
    }
    case 's4': return [
      { ok: !!c.aqua?.machineId, t: '鎖定水化機台時段（防撞期）' },
      { ok: !!c.aqua?.startedAt, t: '掃碼核對後開始水化' },
      { ok: !!c.aqua?.doneAt, t: '水化作業完成' },
      { ok: !!c.processing.wash, t: '清洗與排列' },
      { ok: !!c.bone?.confirmedAt, t: '家屬確認（現場撿骨／線上確認）' },
      { ok: !!c.processing.use, t: '選擇骨灰處理方式' },
      { ok: !!c.processing.urn, t: '掃碼入罐' }];
    case 's5': return [
      { ok: c.subOrders.every(o => o.status === '已交付'), t: '委外紀念品子單全部交付' },
      { ok: !!c.ret?.method && (c.ret.method !== '司機送回' || !!c.ret.driverId), t: '安排返家（司機送回／自取／宅配）' },
      { ok: !!c.ret?.scanAt, t: '交付前掃碼核對骨灰罐' },
      { ok: !!c.sign?.at, t: c.ret?.method === '宅配' ? '寄出並確認飼主收到' : '飼主簽收' },
      { ok: due(c) <= 0, t: '款項已結清' }];
  }
  return [];
}
/** 家屬確認之後，骨灰要怎麼處理 */
const BONE_USE = { grind: '磨成粉', part: '撿取部分完整骨骼', whole: '全部完整撿取' };
const boneUseText = p => p.use ? BONE_USE[p.use] + (p.use === 'part' && p.keep ? `（保留：${p.keep}）` : '') : '';
const ADVANCE_LABEL = { lead: '確定服務 → 轉正式建檔', s1: '報價已確認 → 進入接體', s2: '進入美容／儀式', s3: '進入水化', s4: '進入精工／返家', s5: '簽收結案' };

function defaultOwner(c, st) {
  if (st === 's2' && c.pickup?.driverId) return c.pickup.driverId;
  if (st === 's3' && c.ceremony?.staffIds?.[0]) return c.ceremony.staffIds[0];
  if (st === 's4' && c.aqua?.techId) return c.aqua.techId;
  const role = stage(st)?.role; if (!role) return null;
  const pool = S.staff.filter(s => s.role === role && assignable(s));
  return (pool.find(s => worksOn(s, today())) || pool[0] || S.staff.find(s => isAdmin(s) && assignable(s)))?.id || null;   // 沒有這個職務的人時，先由管理職負責
}

/** 進入下一階段時傳給飼主的 LINE（推進前先給員工看） */
function advanceMsg(c, next) {
  return {
    s1: `您好，已為${c.pet.name}建立服務案件，編號 ${c.no || 'PA-（建檔時產生）'}。後續進度都會透過 LINE 通知您，也可以在官網用編號和手機查詢。`,
    s2: `${c.pet.name}的報價已確認，我們將安排接體，請留意專員來電。`,
    s3: `${c.pet.name}已安置妥當，接下來將與您確認美容與告別儀式。`,
    s4: `${c.pet.name}即將進行水化，完成後會請您確認骨骼。`,
    s5: `${c.pet.name}的骨灰已入罐，正在準備紀念品與返家安排。`,
    closed: `${c.pet.name}已平安回家，謝謝您的信任。紀念頁會一直為牠保留。`,
  }[next];
}
function advance(c, tell = true) {
  const i = stageIdx(c.status); const next = ORDER[i + 1]; if (!next) return;
  if (c.status === 'lead') assignNumber(c);
  if (next === 's5') syncSubOrders(c);
  if (next === 'closed') {
    const h = hospital(c.hospitalId), old = c.sharePaid;
    // 重新開啟前已經撥款的，結案後維持已撥款，不會再算一次
    if (old && old.hospitalId === c.hospitalId) { c.share = old; addLog(c, `特約商分潤 ${money(old.amount)} 先前已撥款，不重複計算`, '系統'); }
    else if (h) { c.share = { hospitalId: h.id, amount: h.fee ?? null }; addLog(c, `轉介特約商分潤：${h.name} ${h.fee == null ? '金額還沒設定' : money(h.fee)}`, '系統'); }
    if (old) c.sharePaid = c.share === old ? null : old;
    c.closedAt = nowDT();
  }
  c.status = next;
  if (next !== 'closed') c.owners[next] ||= defaultOwner(c, next);
  addLog(c, `進入「${stage(next).name}」` + (c.owners[next] ? `，負責人：${staffName(c.owners[next])}` : '') + (tell ? '' : '（這次沒有通知飼主）'));
  const msg = advanceMsg(c, next);
  if (msg && tell) notify(c, msg);
  onStageEnter(c);
}
/** 結案後發現要補做（紀念品重做、資料更正）：店長重新開啟，回到精工／返家 */
function reopenCase(c, reason) {
  (c.reopens ??= []).push({ at: nowDT(), by: actor().name, byId: actor().id, reason, closedAt: c.closedAt });
  if (c.share?.paidAt) { c.sharePaid = c.share; addLog(c, `特約商分潤 ${money(c.share.amount)} 已於 ${nice(c.share.paidAt)} 撥款，重新結案時不會再算一次`, '系統'); }
  else if (c.share) addLog(c, `特約商分潤${c.share.amount == null ? '' : ' ' + money(c.share.amount)} 先取消，重新結案時再計算`, '系統');
  c.share = null; c.closedAt = null; c.status = 's5';
  if (!assignable(staff(c.owners.s5))) c.owners.s5 = defaultOwner(c, 's5');
  addLog(c, `重新開啟案件（回到「${stage('s5').name}」）・原因：${reason}`);
}
/* ---------- 退回階段、把已完成的步驟改回未完成（權限 back；原因必填，寫進 c.backs 與操作紀錄） ---------- */
const UNDO = {
  s2: [['pickup', '完成接體', c => c.pickup?.doneAt, c => { c.pickup.doneAt = null; }],
    ['freezer', '入冰櫃', c => c.freezer?.inAt, c => { c.freezer = null; }]],
  s3: [['groom', '美容完成', c => c.groom?.doneAt, c => { c.groom.doneAt = null; }],
    ['ceremony', '告別式完成', c => c.ceremony?.doneAt, c => { c.ceremony.doneAt = null; }]],
  s4: [['aquaStart', '開始水化', c => c.aqua?.startedAt, c => { c.aqua.startedAt = c.aqua.doneAt = null; backToFreezer(c); }],
    ['aquaDone', '水化完成', c => c.aqua?.doneAt, c => { c.aqua.doneAt = null; }],
    ['wash', '清洗與排列', c => c.processing.wash, c => { c.processing.wash = false; }],
    ['bone', '家屬確認', c => c.bone?.requestedAt || c.bone?.confirmedAt, c => { boneQVoid(c); c.bone = null; }],
    ['use', '骨灰處理方式', c => c.processing.use, c => { c.processing.use = c.processing.keep = ''; }],
    ['urn', '掃碼入罐', c => c.processing.urn, c => { c.processing.urn = false; c.processing.urnAt = null; }]],
  s5: [['scan', '交付前掃碼', c => c.ret?.scanAt, c => { c.ret.scanAt = c.ret.scanBy = null; }],
    ['ship', '宅配寄出', c => c.ret?.shippedAt, c => { c.ret.shippedAt = null; }],
    ['sign', '簽收', c => c.sign?.at, c => { c.sign = null; }]],
};
const boneQVoid = c => voidTasks(c.id, null, ['boneq']);
function backToFreezer(c) {
  if (!c.freezer?.outAt) return;
  const free = freeFreezerSlots(c.id); if (!free.length) return addLog(c, '冰櫃已滿，沒有自動登記回冰櫃', '系統');
  if (!free.includes(c.freezer.slot)) { addLog(c, `原本的冰櫃 ${pad(c.freezer.slot)} 號已有人使用，改為 ${pad(free[0])} 號`, '系統'); c.freezer.slot = free[0]; }
  c.freezer.outAt = null;
}
/** 目前階段已完成、可以改回的步驟 */
const undoable = c => (UNDO[c.status] || []).filter(x => x[2](c));
/** 改回某一步時，後面已完成的步驟會一起改回 */
const undoWith = (c, key) => { const l = UNDO[c.status] || [], i = l.findIndex(x => x[0] === key); return i < 0 ? [] : l.slice(i).filter(x => x[2](c)); };
function undoStep(c, key, reason) {
  const l = undoWith(c, key); if (!can('back') || !l.length || l[0][0] !== key) return null;
  const names = l.map(x => x[1]);
  l.slice().reverse().forEach(x => x[3](c));
  (c.backs ??= []).push({ at: nowDT(), by: actor().name, byId: actor().id, from: c.status, to: c.status, steps: names, reason });
  addLog(c, `把「${names.join('」「')}」改回未完成・原因：${reason}`);
  tellBack(c, `「${names.join('」「')}」改回未完成`, reason);
  return names;
}
const backTargets = c => isDone(c) ? [] : ORDER.slice(1, Math.max(1, stageIdx(c.status)));
function stepBack(c, to, reason) {
  if (!can('back') || !backTargets(c).includes(to)) return false;
  const from = c.status;
  voidTasks(c.id, null, ['owner:' + from]);
  c.status = to;
  if (!assignable(staff(c.owners[to]))) c.owners[to] = defaultOwner(c, to);
  (c.backs ??= []).push({ at: nowDT(), by: actor().name, byId: actor().id, from, to, reason });
  addLog(c, `從「${stage(from).name}」退回「${stage(to).name}」・原因：${reason}`);
  tellBack(c, `退回「${stage(to).name}」`, reason);
  return true;
}
function tellBack(c, what, reason) {
  const o = c.owners[c.status]; if (!o || o === actor().id) return;
  staffNotify(o, { kind: 'task', title: `${c.pet.name} ${what}`, body: `${actor().name}：${reason}\n處理完再進入下一階段\n案件 ${c.no}`, caseId: c.id, job: 'owner:' + c.status });
}
/** 退回後再次往前時，這個階段的通知飼主之前已經收過 */
const passedBefore = (c, next) => (c.backs || []).some(b => b.to !== b.from && stageIdx(b.from) >= stageIdx(next));

/* ---------- 特約商分潤 ---------- */
/** 已結案、有分潤的案件（最新的在前） */
const shareCases = () => S.cases.filter(c => c.status === 'closed' && c.share).sort((a, b) => b.closedAt.localeCompare(a.closedAt));
function setSharePaid(c, on) {
  if (!can('payout') || !c.share || !!c.share.paidAt === on || (on && c.share.amount == null)) return false;
  const name = hospital(c.share.hospitalId)?.name || '特約商';
  if (on) Object.assign(c.share, { paidAt: nowDT(), paidBy: actor().name, paidById: actor().id });
  else { delete c.share.paidAt; delete c.share.paidBy; delete c.share.paidById; }
  addLog(c, on ? `已撥款特約商分潤：${name} ${money(c.share.amount)}` : `特約商分潤改回待撥款：${name} ${money(c.share.amount)}`);
  return true;
}
/** 設定特約商的固定金額：只影響之後結案的案件；先前因為沒設定而金額空白的案件會補上 */
function setFee(h, v) {
  h.fee = v == null ? null : Math.max(0, Math.round(v)); if (h.fee == null) return 0;
  const l = shareCases().filter(c => c.share.hospitalId === h.id && c.share.amount == null && !c.share.paidAt);
  l.forEach(c => { c.share.amount = h.fee; addLog(c, `特約商分潤金額補上：${h.name} ${money(h.fee)}`); });
  return l.length;
}
/** 開放選擇的方案（停用的方案只保留給已經選過的案件） */
const activePlans = () => S.plans.filter(p => !p.off);

/** 換方案（例如經典水化改辦告別式）：價格鎖新方案；已確認過報價的，自動傳新報價請飼主確認 */
function switchPlan(c, pid, why, internal) {   // internal：原因只寫在內部紀錄，不傳給飼主
  const amt = planPrice(c), from = planOf(c)?.name || '—';
  c.planId = pid; snapPlan(c);
  addLog(c, `方案「${from}」改為「${planOf(c).name}」（${why}）：${money(amt)} → ${money(planPrice(c))}`);
  if (c.quoteConfirmed && quoteChanged(c)) {
    if (c.ceremony) delete c.ceremony.keepPlan;
    notify(c, `${internal ? '' : `因為${why}，`}${c.pet.name}的方案改為「${planOf(c).name}」，方案金額 ${money(c.quote.planAmt)} → ${money(planPrice(c))}，目前合計 ${money(billTotal(c))}。請回覆確認，謝謝您。`);
    c.quoteResentAt = nowDT();
  } else c.quoteResentAt = null;
}

function newCase(p = {}) {
  return Object.assign({
    id: uid(), no: '', code: '', status: 'lead', createdAt: nowDT(),
    customer: { name: '', phone: '', line: '', address: '' },
    pet: { name: '', species: '狗', breed: '', weight: 0, birth: '', passed: today() },
    source: '電話', hospitalId: '', planId: '', addons: [], note: '', quoteConfirmed: false,
    owners: {}, pickup: null, freezer: null, ceremony: null, groom: null,
    aqua: null, bone: null, processing: { wash: false, use: '', keep: '', urn: false },
    subOrders: [], ret: null, sign: null, share: null, closedAt: null,
    payments: [], invoices: [], photos: [], log: [], notices: [], memorial: { messages: [], review: false, cover: null },
  }, p);
}
function addAddon(c, addonId, qty = 1, online = false) {
  const ad = addon(addonId);
  const line = { lineId: uid(), addonId, qty, online, price: ad?.price ?? 0, name: ad?.name, cat: ad?.cat };
  c.addons.push(line); return line;
}

/** 舊資料補上：方案與加購單價快照、報價紀錄、不儀式的決定日 */
function ensureCaseState() {
  // 方案含不含告別式、含不含投影片；舊的價格快照補上
  S.plans.forEach(p => { p.cer ??= { p1: 0, p2: 30, p3: 90 }[p.id] ?? 60; p.slides ??= p.id === 'p3'; });
  S.addons.forEach(a => { a.slides ??= a.id === 'a6'; });
  S.cases.forEach(c => {
    if (c.planId && !c.planSnap) { snapPlan(c); c.planSnap.at = c.createdAt; }
    c.addons.forEach(a => { const ad = addon(a.addonId); a.price ??= ad?.price ?? 0; a.name ??= ad?.name; a.cat ??= ad?.cat; });
    if (c.quoteConfirmed && !c.quote) c.quote = { ...quoteOf(c), at: c.createdAt };
    if (c.ceremony?.type === '不儀式' && !c.ceremony.at) c.ceremony.at = c.payments[0]?.at || c.freezer?.outAt || null;
    c.memorial.messages.forEach(m => { m.id ??= uid(); });
  });
  S.staff.forEach(s => { if (s.role === '管理者') s.role = '店長'; });
  S.perms ??= {};
  S.hospitals.forEach(h => { h.fee ??= null; });   // 舊的百分比換不出談妥的金額，留空請店長填
  S.cases.forEach(c => {
    if (c.source === '醫院轉介') c.source = '特約商轉介';
    if (c.processing.grind && !c.processing.use) c.processing.use = 'grind';   // 舊流程一律磨粉
    c.processing.use ??= '';
  });
  S.cases.forEach(c => {
    if (c.planSnap && c.planSnap.cer === undefined) { const p = plan(c.planSnap.id); c.planSnap.cer = p?.cer ?? 0; c.planSnap.slides = !!p?.slides; }
    if (/\D/.test(c.customer.phone || '')) c.customer.phone = normPhone(c.customer.phone);
  });
  // 點燈祈福不限告別式，結案前都可以點
  S.addons.forEach(a => { if (a.id === 'a7' && !a.when) a.when = 'open'; });
}

/* ---------- 示範照片（以畫布產生，避免外部圖片） ---------- */
function placeholderPhoto(label, hue = 200) {
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 240;
  const g = cv.getContext('2d'); const gr = g.createLinearGradient(0, 0, 320, 240);
  gr.addColorStop(0, `hsl(${hue},45%,84%)`); gr.addColorStop(1, `hsl(${hue + 40},40%,70%)`);
  g.fillStyle = gr; g.fillRect(0, 0, 320, 240);
  g.save(); g.translate(124, 50); g.scale(3, 3); g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 1.6; g.lineCap = g.lineJoin = 'round';
  ICONS.paw.match(/d="[^"]+"/g).forEach(m => g.stroke(new Path2D(m.slice(3, -1)))); g.restore();
  g.textAlign = 'center';
  g.font = 'bold 20px "Microsoft JhengHei",sans-serif'; g.fillStyle = 'rgba(0,0,0,.55)'; g.fillText(label, 160, 190);
  return cv.toDataURL('image/jpeg', 0.75);
}
function readPhoto(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => { const img = new Image(); img.onload = () => { const k = Math.min(1, 640 / Math.max(img.width, img.height)); const cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); res(cv.toDataURL('image/jpeg', 0.72)); }; img.onerror = rej; img.src = r.result; };
    r.onerror = rej; r.readAsDataURL(file);
  });
}

/* ---------- 示範資料 ---------- */
function seed() {
  S = {
    actorId: 'u9',
    counters: { case: {}, invoice: 10000000 },
    staff: [
      { id: 'u1', name: '林小美', role: '客服', days: [1, 2, 3, 4, 5, 6] },
      { id: 'u2', name: '陳志明', role: '司機', days: [0, 1, 2, 3, 4, 5, 6] },
      { id: 'u3', name: '王大偉', role: '司機', days: [0, 2, 3, 4, 5, 6] },
      { id: 'u4', name: '張雅婷', role: '美容師', days: [0, 1, 2, 3, 4, 5, 6] },
      { id: 'u5', name: '李佩珊', role: '禮儀師', days: [0, 1, 2, 3, 4, 5, 6] },
      { id: 'u6', name: '黃國華', role: '禮儀師', days: [1, 2, 3, 4, 5] },
      { id: 'u7', name: '吳建宏', role: '水化技師', days: [0, 1, 2, 3, 4, 5, 6] },
      { id: 'u10', name: '蔡宜蓁', role: '水化技師', days: [1, 3, 5, 6] },
      { id: 'u8', name: '周怡君', role: '精工', days: [1, 2, 3, 4, 5, 6] },
      { id: 'u9', name: '鄭店長', role: '店長', days: [1, 2, 3, 4, 5] },
    ],
    resources: [
      { id: 'm1', name: '水化機 A', type: 'machine' }, { id: 'm2', name: '水化機 B', type: 'machine' },
      { id: 'h1', name: '追思禮廳 1', type: 'hall' }, { id: 'h2', name: '追思禮廳 2', type: 'hall' },
    ],
    freezerSlots: 12,
    hospitals: [
      { id: 'hp1', name: '安心動物醫院', fee: 800 },
      { id: 'hp2', name: '毛孩家動物醫院', fee: 600 },
      { id: 'hp3', name: '綠野貓狗專科', fee: 1200 },
    ],
    plans: [
      { id: 'p1', name: '經典水化', base: 6800, baseKg: 5, perKg: 400, desc: '個別水化、骨骼確認、標準骨灰罐，不含告別式' },
      { id: 'p2', name: '溫馨告別', base: 12800, baseKg: 5, perKg: 400, desc: '含美容淨身、30 分鐘小型告別式、個別水化' },
      { id: 'p3', name: '尊榮追思', base: 22800, baseKg: 10, perKg: 300, desc: '含美容、90 分鐘告別式、追思投影片、精工實木骨灰盒' },
    ],
    addons: [
      { id: 'a1', name: '陶瓷骨灰罐', cat: '骨灰罐', price: 1800, outsourced: false, shop: false, icon: 'urn' },
      { id: 'a2', name: '實木骨灰盒', cat: '骨灰罐', price: 2600, outsourced: false, shop: false, icon: 'box' },
      { id: 'a3', name: '毛髮水晶吊墜', cat: '紀念品', price: 2800, outsourced: true, vendor: '晶光工坊', shop: true, icon: 'gem' },
      { id: 'a4', name: '腳印紀念相框', cat: '紀念品', price: 1500, outsourced: true, vendor: '印記手作', shop: true, icon: 'photo' },
      { id: 'a5', name: '骨灰舍利花', cat: '紀念品', price: 3600, outsourced: true, vendor: '晶光工坊', shop: false, icon: 'flower' },
      { id: 'a6', name: '追思投影片製作', cat: '儀式', price: 800, outsourced: false, shop: false, icon: 'movie' },
      { id: 'a7', name: '點燈祈福（7 日）', cat: '儀式', price: 600, outsourced: false, shop: true, icon: 'candle' },
      { id: 'a8', name: '鮮花布置', cat: '儀式', price: 1500, outsourced: false, shop: true, icon: 'plant' },
      { id: 'a9', name: '紙紮豪宅', cat: '紙紮代燒', price: 1200, outsourced: true, vendor: '福田紙藝', shop: true, icon: 'cottage' },
      { id: 'a10', name: '紙紮罐罐零食組', cat: '紙紮代燒', price: 300, outsourced: true, vendor: '福田紙藝', shop: true, icon: 'cookie' },
    ],
    cases: [],
  };
  const D = n => dayOffset(n), T = (n, t) => D(n) + 'T' + t;
  const mk = (p, number = true) => {
    const c = newCase(p);
    if (number) { assignNumber(c, c.createdAt.slice(0, 10)); }
    S.cases.push(c); return c;
  };
  const photo = (c, label, hue, at) => c.photos.push({ id: uid(), src: placeholderPhoto(c.pet.name + '・' + label, hue), caption: label, at });
  const payAll = (c, method, at) => { const inv = takePayment(c, { amount: due(c), method }); inv.at = at; c.payments.at(-1).at = at; };
  const L = (c, at, by, text) => c.log.unshift({ at, by, text });

  // 潛客
  mk({ status: 'lead', source: 'LINE', createdAt: T(-1, '20:15'), customer: { name: '許先生', phone: '0912345678', line: 'hsu_0912', address: '' }, pet: { name: '小白', species: '狗', breed: '馬爾濟斯', weight: 3.2 }, note: '詢問個別水化價格與流程，狗狗目前住院中，尚未決定。' }, false);
  mk({ status: 'lead', source: 'AI客服', createdAt: T(-3, '11:02'), customer: { name: 'Amy', phone: '0987001122', line: 'amy.c', address: '' }, pet: { name: 'Lucky', species: '貓', breed: '米克斯', weight: 4.5 }, note: 'AI 客服收單：老貓 18 歲狀況不佳，先了解方案與冰存規定。' }, false);

  // 1. 建檔
  const mimi = mk({ status: 's1', source: '電話', createdAt: T(0, '09:20'), hospitalId: 'hp1', customer: { name: '劉小姐', phone: '0933222111', line: 'liu.mimi', address: '新北市板橋區文化路一段 100 號' }, pet: { name: '咪咪', species: '貓', breed: '英國短毛', weight: 4.1 }, planId: 'p2', owners: { s1: 'u1' } });
  addAddon(mimi, 'a1'); L(mimi, T(0, '09:20'), '林小美', '電話諮詢建檔，安心動物醫院轉介');

  // 2. 接體（同日同時段兩點併車）
  const doudou = mk({ status: 's2', source: 'LINE', createdAt: T(0, '08:40'), customer: { name: '陳太太', phone: '0921555666', line: 'chen_dd', address: '台北市大安區和平東路二段 50 號' }, pet: { name: '豆豆', species: '狗', breed: '柴犬', weight: 8.5 }, planId: 'p1', quoteConfirmed: true, pickup: { date: D(0), slot: 'pm', address: '台北市大安區和平東路二段 50 號', driverId: 'u2' }, owners: { s1: 'u1', s2: 'u2' } });
  addAddon(doudou, 'a4');
  const xiaohei = mk({ status: 's2', source: '特約商轉介', hospitalId: 'hp2', createdAt: T(0, '10:05'), customer: { name: '黃先生', phone: '0955777888', line: '', address: '台北市信義區松仁路 90 號' }, pet: { name: '小黑', species: '狗', breed: '拉不拉多', weight: 28 }, planId: 'p2', quoteConfirmed: true, pickup: { date: D(0), slot: 'pm', address: '毛孩家動物醫院（信義店）', driverId: 'u2' }, owners: { s1: 'u1', s2: 'u2' } });

  // 3. 儀式：已鎖定明天告別式
  const qiuqiu = mk({ status: 's3', source: 'LINE', createdAt: T(-2, '14:00'), customer: { name: '王小姐', phone: '0910101010', line: 'wang.qq', address: '台北市中山區民生東路三段 8 號' }, pet: { name: '球球', species: '狗', breed: '貴賓', weight: 6, birth: '2012-05-01' }, planId: 'p2', quoteConfirmed: true,
    pickup: { date: D(-2), slot: 'pm', address: '台北市中山區民生東路三段 8 號', driverId: 'u3', doneAt: T(-2, '15:10') }, freezer: { slot: 2, inAt: T(-2, '16:00') },
    ceremony: { type: '告別式', start: T(1, '14:00'), hallId: 'h1', staffIds: ['u5'], checklist: { photo: true, slides: false, props: false } },
    groom: { start: T(0, '15:00'), groomerId: 'u4' }, owners: { s1: 'u1', s2: 'u3', s3: 'u5' } });
  addAddon(qiuqiu, 'a6'); addAddon(qiuqiu, 'a9'); addAddon(qiuqiu, 'a3');
  photo(qiuqiu, '安置照', 30, T(-2, '16:05'));
  qiuqiu.notices.push({ at: T(-2, '16:06'), msg: '球球已安置於冰櫃，這是安置照片，請放心。' });

  // 3. 儀式：冰存第 6 天、尚未約定
  const naicha = mk({ status: 's3', source: '電話', createdAt: T(-5, '10:00'), hospitalId: 'hp3', customer: { name: '林先生', phone: '0966123123', line: 'lin_nc', address: '桃園市中壢區中正路 200 號' }, pet: { name: '奶茶', species: '貓', breed: '米克斯', weight: 5 }, planId: 'p3', quoteConfirmed: true,
    pickup: { date: D(-5), slot: 'am', address: '桃園市中壢區中正路 200 號', driverId: 'u2', doneAt: T(-5, '11:30') }, freezer: { slot: 5, inAt: T(-5, '13:00') }, owners: { s1: 'u1', s2: 'u2', s3: 'u6' } });
  photo(naicha, '安置照', 260, T(-5, '13:05'));

  // 4. 水化：不儀式先收費，已完成水化、等待線上骨骼確認
  const buding = mk({ status: 's4', source: '官網', createdAt: T(-3, '09:00'), customer: { name: '張同學', phone: '0977333444', line: 'zhang_bd', address: '台北市文山區木柵路 10 號' }, pet: { name: '布丁', species: '兔', breed: '垂耳兔', weight: 1.8 }, planId: 'p1', quoteConfirmed: true,
    pickup: { date: D(-3), slot: 'am', address: '台北市文山區木柵路 10 號', driverId: 'u3', doneAt: T(-3, '10:40') }, freezer: { slot: 8, inAt: T(-3, '11:30'), outAt: T(-1, '13:05') },
    ceremony: { type: '不儀式' }, aqua: { machineId: 'm1', start: T(-1, '13:00'), techId: 'u7', startedAt: T(-1, '13:05'), doneAt: T(-1, '17:00') },
    bone: { method: '線上', requestedAt: T(-1, '17:30') }, processing: { wash: true, use: '', keep: '', urn: false }, owners: { s1: 'u1', s2: 'u3', s3: 'u5', s4: 'u7' } });
  addAddon(buding, 'a1'); addAddon(buding, 'a7', 1, true);
  photo(buding, '安置照', 330, T(-3, '11:35')); photo(buding, '骨骼排列', 45, T(-1, '17:25'));
  payAll(buding, '轉帳', T(-2, '10:00'));

  // 4. 水化：今天排程
  const xiaomi = mk({ status: 's4', source: 'LINE', createdAt: T(-4, '16:00'), customer: { name: '趙太太', phone: '0918888999', line: 'chao.m', address: '新北市新店區北新路 30 號' }, pet: { name: '小米', species: '狗', breed: '博美', weight: 3 }, planId: 'p2', quoteConfirmed: true,
    pickup: { date: D(-4), slot: 'ev', address: '新北市新店區北新路 30 號', driverId: 'u2', doneAt: T(-4, '19:00') }, freezer: { slot: 1, inAt: T(-4, '19:40') },
    ceremony: { type: '告別式', start: T(-1, '10:00'), hallId: 'h2', staffIds: ['u5'], checklist: { photo: true, slides: true, props: true }, doneAt: T(-1, '11:30') },
    groom: { start: T(-2, '13:00'), groomerId: 'u4', doneAt: T(-2, '14:00') },
    aqua: { machineId: 'm2', start: T(0, '15:00'), techId: 'u7' }, owners: { s1: 'u1', s2: 'u2', s3: 'u5', s4: 'u7' } });
  addAddon(xiaomi, 'a2'); photo(xiaomi, '美容後', 190, T(-2, '14:05'));
  payAll(xiaomi, '刷卡', T(-1, '11:40'));

  // 5. 精工返家
  const kele = mk({ status: 's5', source: '特約商轉介', hospitalId: 'hp1', createdAt: T(-8, '12:00'), customer: { name: '吳先生', phone: '0939000111', line: 'wu.cola', address: '台北市松山區八德路四段 66 號' }, pet: { name: '可樂', species: '狗', breed: '黃金獵犬', weight: 30 }, planId: 'p3', quoteConfirmed: true,
    pickup: { date: D(-8), slot: 'pm', address: '安心動物醫院', driverId: 'u2', doneAt: T(-8, '14:30') }, freezer: { slot: 3, inAt: T(-8, '15:30'), outAt: T(-5, '09:05') },
    ceremony: { type: '告別式', start: T(-6, '15:00'), hallId: 'h1', staffIds: ['u6', 'u5'], checklist: { photo: true, slides: true, props: true }, doneAt: T(-6, '16:30') },
    groom: { start: T(-7, '10:00'), groomerId: 'u4', doneAt: T(-7, '11:00') },
    aqua: { machineId: 'm1', start: T(-5, '09:00'), techId: 'u7', startedAt: T(-5, '09:05'), doneAt: T(-5, '13:00') },
    bone: { method: '現場', requestedAt: T(-5, '13:30'), confirmedAt: T(-5, '14:00') }, processing: { wash: true, use: 'grind', keep: '', urn: true },
    ret: { method: '司機送回', start: T(2, '10:00'), driverId: 'u3' }, owners: { s1: 'u1', s2: 'u2', s3: 'u6', s4: 'u7', s5: 'u8' } });
  addAddon(kele, 'a3'); addAddon(kele, 'a5');
  photo(kele, '告別式', 20, T(-6, '15:30'));
  payAll(kele, '刷卡', T(-6, '16:40'));
  syncSubOrders(kele);
  kele.subOrders[0].status = '已回件'; kele.subOrders[0].orderedAt = T(-5, '15:00');
  kele.subOrders[1].status = '委外製作中'; kele.subOrders[1].orderedAt = T(-5, '15:00');

  // 已結案（本月與上月，供報表）
  const closedSeed = [
    ['阿福', '狗', '米克斯', 12, 'p1', 'hp1', -3, '現金', 'LINE'], ['Mochi', '貓', '布偶貓', 6, 'p2', '', -6, 'LINE Pay', '官網'],
    ['旺財', '狗', '柯基', 13, 'p3', 'hp2', -10, '刷卡', '特約商轉介'], ['花花', '貓', '三花', 3.5, 'p1', '', -15, '轉帳', 'AI客服'],
    ['Bobo', '狗', '法鬥', 11, 'p2', 'hp1', -33, '刷卡', 'LINE'], ['糖糖', '鼠', '黃金鼠', 0.2, 'p1', '', -38, '現金', '電話'],
    ['大胖', '貓', '橘貓', 7.8, 'p2', 'hp3', -45, '刷卡', '特約商轉介'],
  ];
  closedSeed.forEach(([name, sp, br, w, pl, hp, off, method, src], i) => {
    const c = mk({ status: 'closed', source: src, hospitalId: hp, createdAt: T(off - 5, '10:00'), customer: { name: ['蘇小姐', '何先生', '楊太太', '羅先生', '高小姐', '江同學', '謝先生'][i], phone: '09' + pad(10000000 + i * 1234567, 8).slice(0, 8), line: '', address: '台北市' }, pet: { name, species: sp, breed: br, weight: w }, planId: pl, quoteConfirmed: true,
      pickup: { date: D(off - 5), slot: 'am', address: '台北市', driverId: 'u2', doneAt: T(off - 5, '11:00') }, freezer: { slot: 1 + i, inAt: T(off - 5, '12:00'), outAt: T(off - 3, '09:00') },
      ceremony: { type: pl === 'p1' ? '不儀式' : '告別式' }, aqua: { machineId: 'm' + (1 + i % 2), start: T(off - 3, '09:00'), techId: 'u7', startedAt: T(off - 3, '09:00'), doneAt: T(off - 3, '13:00') },
      bone: { method: i % 2 ? '線上' : '現場', confirmedAt: T(off - 3, '15:00') }, processing: { wash: true, use: 'grind', keep: '', urn: true }, ret: { method: RET_METHODS[i % 3] }, sign: { at: T(off, '11:00'), by: '飼主' } });
    if (i % 2 === 0) addAddon(c, 'a1'); if (i % 3 === 0) addAddon(c, 'a4'); if (i === 2) addAddon(c, 'a9');
    payAll(c, method, T(off - 3, '08:30'));
    const h = hospital(hp); if (h) c.share = { hospitalId: h.id, amount: h.fee, ...(off < -20 ? { paidAt: T(off + 7, '10:00'), paidBy: '鄭店長', paidById: 'u9' } : {}) };
    c.closedAt = T(off, '11:00');
    c.memorial.messages.push({ name: '家人', text: `${name}，謝謝你陪我們走過這些年。`, at: T(off, '20:00'), id: uid() });
  });

  S.cases.forEach(c => { if (!c.log.length) c.log.push({ at: c.createdAt, by: '系統', text: '示範資料建立' }); });
  return S;
}
