// Everything is a static file, except that downloads above Cloudflare's size limit are stored in parts and joined here.
import PARTS from './parts.json';
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url), name = url.pathname.startsWith('/files/') ? decodeURIComponent(url.pathname.slice(7)) : '';
    if (!Object.hasOwn(PARTS, name)) return env.ASSETS.fetch(request);
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
    const [n, size] = PARTS[name], headers = { 'content-type': 'application/octet-stream', 'content-length': String(size), 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*' };
    if (request.method === 'HEAD') return new Response(null, { headers });
    const { readable, writable } = new FixedLengthStream(size);
    ctx.waitUntil((async () => { for (let i = 0; i < n; i++) { const r = await env.ASSETS.fetch(new URL(`/parts/${encodeURIComponent(name)}.${i}`, url)); if (!r.ok) throw new Error('missing part'); await r.body.pipeTo(writable, { preventClose: i < n - 1 }); } })().catch(e => writable.abort(e).catch(() => {})));
    return new Response(readable, { headers });
  },
};
