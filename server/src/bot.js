/* LINE 對話：員工帳號（查行程、打卡、劃休、回覆派工、登入）與飼主帳號（綁定、查進度、確認骨骼）。
   每個函式回傳要回覆的訊息陣列（回覆不計推播額度）；回傳 null＝不回覆。 */
import { text, say, post, link, card } from './line.js';

const CODE = /^(?:(綁定|連結)\s*)?([A-HJ-NP-Z2-9]{6})$/i;
const STAFF_MENU = [say('今天'), say('明天'), say('待辦'), say('上班打卡'), say('下班打卡'), say('劃休'), say('登入')];
const HELP = '可以這樣用：\n・今天／明天：看行程\n・待辦：還沒確認的任務\n・上班打卡／下班打卡\n・劃休：申請休假\n・登入：開啟營運系統';

/** 公尺 */
export function distance(aLat, aLng, bLat, bLng) {
  const r = x => x * Math.PI / 180, h = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return Math.round(2 * 6371000 * Math.asin(Math.sqrt(h)));
}

/* ---------- 員工 ---------- */
export function staffEvent(ops, ev) {
  const E = ops.E, uid = ev.source.userId, sid = ops.linkRef('staff', uid), st = sid && E.staff(sid);
  const menu = () => [...STAFF_MENU.slice(0, 6), ...(E.isOncall(sid, E.today()) || E.isOncall(sid, E.dayOffset(-1)) || E.openCallout(sid) ? [say(E.openCallout(sid) ? '待命結束' : '待命出勤')] : []), STAFF_MENU[6]];
  if (ev.type === 'unfollow') { ops.setBlocked('staff', uid, true); return null; }
  if (ev.type === 'follow') { ops.setBlocked('staff', uid, false); return [st ? text(`${st.name}，歡迎回來`, menu()) : text('這是員工專用帳號。\n請跟店長拿 6 碼連結碼，直接傳過來就完成綁定。')]; }

  if (!st || !E.isActive(st)) {
    if (ev.type !== 'message' || ev.message.type !== 'text') return null;
    const t = ev.message.text.trim(), r = ops.bindStaff(uid, t);
    if (r?.ok) return [text(`綁定完成，${E.staffName(r.ref)}。\n之後當天派工和緊急通知會傳到這裡。\n\n${HELP}`, STAFF_MENU)];
    return [text(r?.err || '還沒有綁定身分。請跟店長拿 6 碼連結碼，直接傳過來。')];
  }

  if (ev.type === 'postback') {
    const [k, a, b] = ev.postback.data.split(':');
    if (k === 'leave') {
      const date = ev.postback.params?.date;
      if (!date || !['休', '特'].includes(a) || date <= E.today()) return [text('請選明天以後的日期', menu())];
      if (E.S.leaveReqs.some(r => r.staffId === sid && r.date === date && r.status === 'pending')) return [text(`${date} 已經申請過了，等店長核准中`, menu())];
      E.requestLeave(sid, date, a, '');
      return [text(lastReply(E, sid), menu())];
    }
    const m = E.S.staffMsgs.find(x => x.id === a);
    if (!m || m.to !== sid) return [text('找不到這則通知，可能已經過期', menu())];
    if (k === 'ack') return [text(E.ackMsg(m) ? `收到，已記錄：${m.title}` : m.voidAt ? '這件工作已經取消或改由別人負責，不用處理了' : '之前已經回覆過了', menu())];
    if (k === 'quick') { const ok = E.QUICK[b] && E.quickMsg(m, b); return [text(ok ? `已回報「${E.QUICK[b].label}」，辛苦了` : '這件事已經回報過，或案件狀態已經改變', menu())]; }
    return null;
  }
  if (ev.type !== 'message') return null;

  if (ev.message.type === 'location') {
    const p = ops.takePending(uid);
    if (!p?.startsWith('punch:')) return [text('要打卡的話，請先按「上班打卡」或「下班打卡」', menu())];
    const lat = parseFloat(ops.env.STORE_LAT), lng = parseFloat(ops.env.STORE_LNG);
    E.staffPunch(sid, p.slice(6), Number.isFinite(lat) && Number.isFinite(lng) ? distance(lat, lng, ev.message.latitude, ev.message.longitude) : null);
    return [text(lastReply(E, sid), menu())];
  }
  if (ev.message.type !== 'text') return [text('這裡只看得懂文字。案件照片請在系統裡上傳，才會歸到正確的案件。', menu())];

  const t = ev.message.text.trim();
  if (/^(上班|下班)打卡$/.test(t)) {
    ops.setPending(uid, 'punch:' + (t[0] === '上' ? 'in' : 'out'), 5);
    return [text(`${t}：請按下面的「傳送目前位置」，5 分鐘內有效`, [{ type: 'location', label: '傳送目前位置' }])];
  }
  if (t === '待命出勤' || t === '待命結束') {
    if ((t === '待命結束') !== !!E.openCallout(sid)) return [text(t === '待命結束' ? '目前沒有進行中的待命出勤' : '已經在待命出勤中，處理完請按「待命結束」', menu())];
    E.staffCallout(sid); return [text(lastReply(E, sid), menu())];
  }
  if (t.startsWith('劃休')) {
    const pick = (label, k) => ({ type: 'datetimepicker', label, data: 'leave:' + k, mode: 'date', min: E.dayOffset(1), max: E.dayOffset(90) });
    return [text('要申請哪一種？選好日期就會送給店長核准', [pick('休息日', '休'), pick('特休', '特')])];
  }
  if (/^登出/.test(t)) { ops.endSessions(sid); return [text('已登出所有裝置', menu())]; }
  const lg = t.match(/^登入\s*([A-HJ-NP-Z2-9]{6})?$/i);
  if (lg) {
    if (lg[1]) return [text(ops.approvePair(lg[1].toUpperCase(), sid) ? '電腦已登入。\n如果不是你本人在操作，請馬上傳「登出」。' : '登入碼不對或已過期，請看電腦畫面上的新登入碼', menu())];
    const url = ops.loginLink(sid);
    return [url ? card({ title: '開啟營運系統', body: '連結 10 分鐘內有效，只能用一次，請不要轉傳。\n要在電腦上用：打開系統網址，把畫面上的登入碼傳過來。', buttons: [link('登入', url)], qr: menu() }) : text('系統網址還沒設定，請聯絡店長', menu())];
  }
  if (/^(今天|明天|待辦|今日|明日|任務)/.test(t)) {
    E.staffQuery(sid, t);
    const pend = E.S.staffMsgs.filter(m => m.to === sid && E.pendingAck(m)).slice(-5);
    return [text(lastReply(E, sid), menu()), ...(/待辦|任務/.test(t) ? pend.slice(-4).map(m => ops.staffCard(m, menu())) : [])];
  }
  return [text(HELP, menu())];
}
const lastReply = (E, sid) => { const m = E.S.staffMsgs.findLast(x => x.to === sid && x.via === 'reply'); return [m.title, m.body].filter(Boolean).join('\n'); };

/* ---------- 飼主 ---------- */
export function ownerEvent(ops, ev) {
  const E = ops.E, uid = ev.source.userId, phone = ops.linkRef('owner', uid);
  const cases = () => E.S.cases.filter(c => phone && E.normPhone(c.customer.phone) === phone && c.status !== 'cancelled');
  if (ev.type === 'unfollow') { ops.setBlocked('owner', uid, true); return null; }
  if (ev.type === 'follow') { ops.setBlocked('owner', uid, false); return null; }   // 歡迎訊息用官方帳號後台設定的那則
  if (ev.type === 'postback') {
    const [k, id] = ev.postback.data.split(':'), c = cases().find(x => x.id === id);
    if (!c) return [text('找不到這個案件，請直接留言，專人會協助您。')];
    if (k === 'boneok') return [text(E.ownerBoneOk(c, ' LINE ') ? `謝謝您。我們會細心完成${c.pet.name}後續的整理。` : '這份確認已經完成了，謝謝您。')];
    if (k === 'boneq') {
      if (!E.boneWaiting(c)) return [text('這份確認已經完成了。如果還有想了解的地方，請直接留言，專人會協助您。')];
      ops.setPending(uid, 'boneq:' + c.id, 60);
      return [text('請直接在這裡告訴我們哪裡想再確認，例如某個部位、照片看不清楚，或想親自來看。')];
    }
    return null;
  }
  if (ev.type !== 'message' || ev.message.type !== 'text') return null;
  const t = ev.message.text.trim(), m = t.match(CODE);
  if (m) {
    const r = ops.bindOwner(uid, m[2].toUpperCase());
    if (r.ok) return [text('連結完成。之後的安排和照片會傳到這裡給您。\n想知道目前進度，隨時傳「進度」就可以。', [say('進度')])];
    if (m[1]) return [text(r.err)];   // 只有明確寫「綁定」才回錯誤，避免把一般留言誤認成連結碼
  }
  if (/^(查詢?)?進度$/.test(t)) {
    if (!phone) return [text('還沒連結案件資料。請把我們給您的 6 碼連結碼傳過來；沒有的話請直接留言，專人會協助您。')];
    const list = cases().filter(c => c.status !== 'closed');
    return [text(list.length ? list.map(c => ownerStatus(E, c)).join('\n\n') : '目前沒有進行中的服務。', [say('進度')])];
  }
  const p = ops.peekPending(uid);
  if (p?.startsWith('boneq:')) {
    const c = cases().find(x => x.id === p.slice(6)); ops.takePending(uid);
    if (c && E.ownerBoneAsk(c, t.slice(0, 300))) return [text('已經轉達，專人會盡快與您聯繫說明。')];
  }
  return null;   // 一般對話交給客服在官方帳號管理 App 回覆
}
function ownerStatus(E, c) {
  const l = [`${c.pet.name}：${E.stage(c.status).owner}`], s = c.status;
  if (s === 's2' && c.pickup && !c.pickup.doneAt) l.push(`接送時間 ${c.pickup.date} ${E.slotForOwner(c.pickup.slot)}`);
  if (s === 's3' && c.ceremony?.start && !c.ceremony.doneAt) l.push(`告別式 ${E.nice(c.ceremony.start)}　${E.resource(c.ceremony.hallId)?.name || ''}`);
  if (s === 's4' && E.boneWaiting(c)) l.push('等待您確認骨骼照片');
  else if (s === 's4' && c.aqua?.start && !c.aqua.startedAt) l.push(`水化時間 ${E.nice(c.aqua.start)}`);
  if (s === 's5' && c.ret?.start) l.push(`送回時間 ${E.nice(c.ret.start)}`);
  if (s === 's5' && c.ret?.pickAt) l.push(`取件時間 ${E.nice(c.ret.pickAt)}`);
  if (c.no) l.push(`案件編號 ${c.no}`);
  return l.join('\n');
}
