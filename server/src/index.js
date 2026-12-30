import { verifySignature } from './line.js';
export { Ops } from './ops.js';

const json = (o, headers = {}) => new Response(JSON.stringify(o), { status: o.status || 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
const ops = env => env.OPS.get(env.OPS.idFromName('main'), { locationHint: 'apac' });
const cookie = (url, v, age) => `aq=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${url.protocol === 'https:' ? '; Secure' : ''}`;

export default {
  async fetch(req, env) {
    const url = new URL(req.url), p = url.pathname, sess = req.headers.get('Cookie')?.match(/(?:^|;\s*)aq=([\w-]+)/)?.[1];

    const hook = p.match(/^\/line\/(staff|owner)$/)?.[1];
    if (hook) {
      if (req.method !== 'POST') return new Response('LINE webhook', { status: 405 });
      const body = Buffer.from(await req.arrayBuffer());
      if (!verifySignature(env[hook === 'staff' ? 'STAFF_CHANNEL_SECRET' : 'OWNER_CHANNEL_SECRET'], body, req.headers.get('x-line-signature'))) return new Response('bad signature', { status: 401 });
      const events = JSON.parse(body.toString('utf8')).events || [];
      if (events.length) await ops(env).handle(hook, events, url.origin);
      return new Response('ok');
    }
    const img = p.match(/^\/(blob|m)\/([0-9a-f]{64})$/);
    if (img) {
      const r = await ops(env).blob(img[2], sess, img[1] === 'm' ? { e: url.searchParams.get('e'), s: url.searchParams.get('s') } : null);
      return r ? new Response(r.data, { headers: { 'Content-Type': r.type, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" } }) : new Response('not found', { status: 404 });
    }
    if (!p.startsWith('/api/')) return env.ASSETS.fetch(req);

    if (req.method === 'GET' && p === '/api/state') return json(await ops(env).state(sess, +url.searchParams.get('since') || 0));
    if (req.method === 'GET' && p === '/api/line') return json(await ops(env).lineStatus(sess));
    if (req.method === 'GET' && p === '/api/backup') return json(await ops(env).backups(sess));
    if (req.method === 'GET' && p === '/api/backup/file') {
      const k = url.searchParams.get('k') || '', r = await ops(env).backupFile(sess, k);
      return r ? new Response(r, { headers: { 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="backup-${k.replace('/', '-')}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } }) : new Response('not found', { status: 404 });
    }
    if (req.method !== 'POST') return json({ status: 404 });
    // 擋跨站請求：只收同源、JSON 的 POST
    const o = req.headers.get('Origin'); if ((o && o !== url.origin) || !req.headers.get('Content-Type')?.startsWith('application/json')) return json({ status: 403 });
    if (+req.headers.get('Content-Length') > 2e7) return json({ status: 413 });
    let b; try { b = await req.json(); } catch { return json({ status: 400 }); }
    switch (p) {
      case '/api/sync': return json(await ops(env).sync(sess, b));
      case '/api/pair': return json(await ops(env).startPair());
      case '/api/login': { const r = await ops(env).login(b.token); return r.session ? json({ ok: true }, { 'Set-Cookie': cookie(url, r.session, 30 * 86400) }) : json(r); }
      case '/api/logout': await ops(env).logout(sess); return json({ ok: true }, { 'Set-Cookie': cookie(url, '', 0) });
      case '/api/code': return json(await ops(env).makeCode(sess, b.kind, b.id));
      case '/api/backup': return json(await ops(env).backupDo(sess, b));
      case '/api/unlink': return json(await ops(env).unlink(sess, b.kind, b.ref));
    }
    return json({ status: 404 });
  },
  async scheduled(ev, env) { await ops(env).tick(); },
};
