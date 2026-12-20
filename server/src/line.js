import { createHmac, timingSafeEqual } from 'node:crypto';

/** x-line-signature＝HMAC-SHA256(channel secret, 原始 body) 的 base64 */
export function verifySignature(secret, body, sig) {
  if (!secret || !sig) return false;
  const a = createHmac('sha256', secret).update(body).digest(), b = Buffer.from(sig, 'base64');
  return a.length === b.length && timingSafeEqual(a, b);
}

export class LineClient {
  constructor(token, base) { this.token = token; this.base = base || 'https://api.line.me'; }
  async call(method, path, body, headers = {}) {
    const r = await fetch(this.base + path, { method, headers: { Authorization: `Bearer ${this.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch { /* 空白或非 JSON */ }
    return { ok: r.ok, status: r.status, body: j };
  }
  reply(replyToken, messages) { return this.call('POST', '/v2/bot/message/reply', { replyToken, messages }); }
  push(to, messages, retryKey) { return this.call('POST', '/v2/bot/message/push', { to, messages }, { 'X-Line-Retry-Key': retryKey }); }
  get(path) { return this.call('GET', path); }
}

/* ---------- 訊息樣板 ---------- */
const cut = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
export const text = (t, qr) => ({ type: 'text', text: cut(t, 4900) || '—', ...(qr?.length ? { quickReply: { items: qr.slice(0, 13).map(action => ({ type: 'action', action })) } } : {}) });
export const say = (label, t = label) => ({ type: 'message', label: cut(label, 20), text: t });
export const post = (label, data, displayText = label) => ({ type: 'postback', label: cut(label, 20), data, displayText });
export const link = (label, uri) => ({ type: 'uri', label: cut(label, 20), uri });
/** 卡片：標題＋內文＋按鈕（第一顆是主要動作） */
export function card({ title, body, buttons = [], color = '#5b4fc4', qr }) {
  const t = (s, o) => ({ type: 'text', text: s, wrap: true, ...o });
  const b = { type: 'bubble', body: { type: 'box', layout: 'vertical', spacing: 'md', contents: [...(title ? [t(cut(title, 200), { weight: 'bold', size: 'md' })] : []), ...(body ? [t(cut(body, 1500), { size: 'sm', color: '#555555' })] : [])] } };
  if (buttons.length) b.footer = { type: 'box', layout: 'vertical', spacing: 'sm', contents: buttons.map((action, i) => ({ type: 'button', height: 'sm', action, ...(i ? { style: 'secondary' } : { style: 'primary', color }) })) };
  return { type: 'flex', altText: cut([title, body].filter(Boolean).join('\n'), 400), contents: b, ...(qr?.length ? { quickReply: { items: qr.map(action => ({ type: 'action', action })) } } : {}) };
}
