// Window manager core: tree, surfaces, clipping, queues, input, activation, sizing.
import { cap, K, P, T, TH, A, W, u8, r32, r16, w32, w16, wn, s32, malloc, mfree, within, wake, now, newHandle, fail, Fatal, thunk, def } from './rt.js';
import * as rg from './rgn.js';
import { DC, Surf, mksurf, blit, fill, screen, stockObj, select, rgb, objDel, patblt, compat, del, _setS } from './dll/gdi32.js';
import * as th from './theme.js';

export const wins = new Map(); let nextH = 0x10014, GEN = 1;
export const bump = () => { GEN++; };
K.work = [0, 0, screen.w, screen.h]; K.mouse = { x: 0, y: 0 }; K.keys = new Uint8Array(256); K.fg = null; K.showc = 0;
export class Win {
  constructor(h) { this.h = h; this.kids = []; this.r = [0, 0, 0, 0]; this.c = [0, 0, 0, 0]; this.style = 0; this.ex = 0; this.text = ''; this.id = 0; this.ud = 0; this.props = new Map(); this.upd = null; this.erase = false; this.ncp = false; this.x = null; this.sb = [null, null]; this.icon = [0, 0]; this.dead = false; }
  get C() { return this.uni ? W : A; } get visible() { return !!(this.style & 0x10000000); } get child() { return (this.style & 0xc0000000) === 0x40000000; } get top() { let w = this; while (w.parent && w.parent !== desk) w = w.parent; return w; }
  get cw() { return this.c[2] - this.c[0]; } get ch() { return this.c[3] - this.c[1]; } get w() { return this.r[2] - this.r[0]; } get hh() { return this.r[3] - this.r[1]; }
}
/** Folders shown by the file manager. Its windows are not real ones, but installers look for them (class CabinetWClass) and close them. */
K.folders = new Map(); export const openFolder = path => { for (const [h, p] of K.folders) if (p.toLowerCase() === path.toLowerCase()) K.folders.delete(h); K.folders.set(0x7f0000 + (K.foldn = (K.foldn ?? 0) + 2), path); K.host.post({ t: 'folder', path }); };
export const desk = new Win(0x10010); desk.style = 0x10000000; desk.cls = { name: '#32769', atom: 0x8001, style: 0, extra: [], bg: 0 }; desk.proc = 0; wins.set(desk.h, desk);
export function setScreen(w, h, tb = 0) { screen.w = w; screen.h = h; desk.r = [0, 0, w, h]; desk.c = [0, 0, w, h]; K.work = [0, 0, w, h - tb]; }
setScreen(1024, 768);
export const WN = h => wins.get(h) ?? null;

// ---- frame metrics (caption and outer borders of top-level windows are drawn by the host) --------
export const bord = (s, ex) => s & 0x40000 ? 4 : (s & 0xc00000) === 0xc00000 || ex & 1 || s & 0x400000 ? 3 : s & 0x800000 ? 1 : 0;
export const capt = (s, ex) => (s & 0xc00000) === 0xc00000 ? ex & 0x80 ? 20 : 26 : 0;
export const edge = ex => (ex & 0x200 ? 2 : 0) + (ex & 0x20000 ? 1 : 0);
const chr = w => w.parent !== desk && w.parent; // chrome drawn inside the parent's surface
export function insets(w, menuh = w.child || !w.menu ? 0 : w.mh ?? 20) { const b = bord(w.style, w.ex), e = edge(w.ex), max = w.child && w.style & 0x1000000 ? 0 : 0; return [b + e, b + capt(w.style, w.ex) + menuh + e, b + e, b + e]; }
export const SBW = 16;
export function ncclient(w, r) { const i = insets(w); let [l, t, R, b] = [r[0] + i[0], r[1] + i[1], r[2] - i[2], r[3] - i[3]]; if (w.style & 0x200000 && R - l >= SBW && !(w.sb[1]?.hid)) { if (w.ex & 0x4000) l += SBW; else R -= SBW; } if (w.style & 0x100000 && b - t > SBW && !(w.sb[0]?.hid)) b -= SBW; return [l, t, Math.max(l, R), Math.max(t, b)]; }
/** Surface coordinates of a window's rectangle origin. */
export function org(w) { let x = 0, y = 0; while (w.parent && w.parent !== desk) { x += w.r[0] + w.parent.c[0]; y += w.r[1] + w.parent.c[1]; w = w.parent; } const b = bord(w.style, w.ex); return [x - b, y - b - capt(w.style, w.ex)]; }
/** Screen position of the client origin / window origin. */
export function scr(w, nc) { let x = 0, y = 0; if (w === desk) return [0, 0]; if (!nc) { x = w.c[0]; y = w.c[1]; } for (;;) { x += w.r[0]; y += w.r[1]; if (!w.parent || w.parent === desk) return [x, y]; w = w.parent; x += w.c[0]; y += w.c[1]; } }
export const winrect = w => { const [x, y] = scr(w, true); return [x, y, x + w.w, y + w.hh]; };
export const shown = w => { for (; w && w !== desk; w = w.parent) if (!w.visible || w.style & 0x20000000) return false; return true; };
/** Visible region in surface coordinates. flags: 1 window DC, 2 clip children, 4 no sibling clip */
export function visrgn(w, f) {
  if (!shown(w) || !w.top.surf) return []; const s = w.top.surf; const [x, y] = org(w); let r = [f & 1 ? [x, y, x + w.w, y + w.hh] : [x + w.c[0], y + w.c[1], x + w.c[2], y + w.c[3]]]; r = rg.inter(r, [[0, 0, s.w, s.h]]);
  let ox = x, oy = y; if (w.rgn) r = rg.inter(r, rg.off(w.rgn, x, y));
  if (f & 2) for (const k of w.kids) if (k.visible && !(k.ex & 0x20)) r = rg.sub(r, area(k, x + w.c[0], y + w.c[1]));
  for (let c = w; c.parent && c.parent !== desk && r.length; c = c.parent) { const p = c.parent, px = ox - c.r[0], py = oy - c.r[1]; r = rg.inter(r, [[px, py, px + p.cw, py + p.ch]]); if (c.style & 0x4000000) for (const k of p.kids) { if (k === c) break; if (k.visible) r = rg.sub(r, area(k, px, py)); } ox = px - p.c[0]; oy = py - p.c[1]; }
  return r;
}
const area = (k, x, y) => k.rgn ? rg.off(k.rgn, x + k.r[0], y + k.r[1]) : [[k.r[0] + x, k.r[1] + y, k.r[2] + x, k.r[3] + y]];
const sync = d => { if (d.gen === GEN) return; d.gen = GEN; const w = d.w, s = w.dead ? null : w.top.surf; if (!s || w.top.p !== P) { d.vis = []; d._c = null; return; } const [x, y] = org(w); d.s = s; d.sx = 0; const nc = d.f & 1; d.ox = x + (nc ? 0 : w.c[0]); d.oy = y + (nc ? 0 : w.c[1]); [d.sx, d.sy] = scr(w, nc); d.vis = visrgn(w, d.f); if (d.lim) d.vis = rg.inter(d.vis, rg.off(d.lim, d.ox, d.oy)); d._c = null; };
let dummy = () => P.dums ??= mksurf(4, 4, 32);
/** Device context for a window. f: 1 window, 2 clip children, 4 = clip siblings (implied) */
export function wdc(w, f = 0, lim = null) {
  const own = w.cls?.style & 0x60; let d = own && !(f & 1) ? w.odc : null;
  if (!d) { d = new DC(w.top.surf && w.top.p === P ? w.top.surf : dummy(), []); d.w = w; d.sync = sync; if (own && !(f & 1)) { w.odc = d; d.own = true; } }
  d.f = f | (w.style & 0x2000000 ? 2 : 0); d.lim = lim; d.gen = 0; sync(d); return d;
}
export const rel = d => { if (d && !d.own) objDel(d.h); else if (d) { d.lim = null; d.gen = 0; } };

// ---- surfaces ------------------------------------------------------------------------------------
export function resurf(w) {
  if (w.parent !== desk || w.p.dead) return; const b = bord(w.style, w.ex), c = capt(w.style, w.ex), W_ = Math.max(1, w.w - 2 * b), H_ = Math.max(1, w.hh - 2 * b - c), o = w.surf; if (o && o.w === W_ && o.h === H_ || w.style & 0x20000000) return;
  within(w.p, () => {
    if (o && o.cw >= W_ && o.chh >= H_ && W_ * H_ * 3 > o.cw * o.chh) { const s = w.surf = new Surf(o.p, o.stride, 32, W_, H_); s.cw = o.cw; s.chh = o.chh; s.wnd = w; } else {
      const s = mksurf(Math.min(W_ + 32, 8192), Math.min(H_ + 32, 8192), 32); if (!s) throw new Fatal('out of memory for window surface'); const n = w.surf = new Surf(s.p, s.stride, 32, W_, H_); n.cw = W_ + 32; n.chh = H_ + 32; n.wnd = w;
      const d = new DC(n); fill(d, [0, 0, W_, H_], th.SYS[15]); if (o) { blit(d, 0, 0, Math.min(o.w, W_), Math.min(o.h, H_), o, 0, 0, Math.min(o.w, W_), Math.min(o.h, H_)); P.vm.free(o.p); } objDel(d.h);
    } w.dirty = [0, 0, W_, H_];
  }); bump();
}
// ---- host synchronisation ------------------------------------------------------------------------
const hs = new Set(); let zd = false, last = 0;
export const hsync = w => { if (w && w.parent === desk) { hs.add(w); wake(); } };
export const zsync = () => { zd = true; };
export function flush(force) {
  const t = now(); if (!force && t - last < 14) return; let any = false; const post = K.host.post;
  if (hs.size) { for (const w of hs) { if (w.dead) { post({ t: 'win', h: w.h, dead: 1 }); continue; } if (!w.surf) continue; const b = bord(w.style, w.ex), c = capt(w.style, w.ex); post({ t: 'win', h: w.h, pid: w.p.id, app: w.p.appId, x: w.r[0], y: w.r[1], w: w.w, H: w.hh, b, c, iw: w.surf.w, ih: w.surf.h, style: w.style, ex: w.ex, title: w.text, vis: w.visible, owner: w.owner?.h ?? 0, cls: w.cls.name, on: !(w.style & 0x8000000), rgn: w.rgn ?? null, alpha: w.alpha ?? 255, key: w.key, menu: w.cls.name === '#32768', noclose: w.noclose, icon: w.icb ?? null }); } hs.clear(); any = true; }
  if (zd) { zd = false; post({ t: 'z', z: desk.kids.map(w => w.h), fg: K.fg?.h ?? 0 }); }
  for (const w of desk.kids) if (paint(w)) any = true;
  if (any) last = t;
}
function paint(w) { const d = w.dirty; if (!d || !w.visible || !w.surf || w.p.dead) return false; w.dirty = null; const s = w.surf, l = Math.max(0, d[0]), t0 = Math.max(0, d[1]), r = Math.min(s.w, d[2]), b = Math.min(s.h, d[3]); if (l >= r || t0 >= b || !K.host.paint) return false; within(w.p, () => { const n = (r - l) * (b - t0) * 4, buf = scratch(n); if (!buf) return; _setS(16, s); P.x.to_rgba(l, t0, r - l, b - t0, buf, 0); if (w.key !== undefined && w.key !== null) { const k = rgb(w.key), q = buf >> 2, m = n >> 2, kk = 0xff000000 | (k & 0xff) << 16 | k & 0xff00 | k >> 16 & 0xff; for (let i = 0; i < m; i++) if (s32[q + i] === (kk | 0)) s32[q + i] = 0; } K.host.paint(w, l, t0, r - l, b - t0, new Uint8ClampedArray(P.memory.buffer, buf, n)); }); return true; }
/** Draw a GPU canvas into the client area of a window (dr: client rectangle, default all of it). */
K.present = (w, cv, sx, sy, sw, sh, dr) => { if (!w || w.dead || !shown(w)) return; const t = w.top; if (!t.surf) return; paint(t); const p = scr(w), q = scr(t, true), b = bord(t.style, t.ex), l = p[0] - q[0] - b, u = p[1] - q[1] - b - capt(t.style, t.ex); dr ??= [0, 0, w.cw, w.ch]; K.host.gpaint?.(t, cv, sx, sy, sw, sh, l + dr[0], u + dr[1], dr[2] - dr[0], dr[3] - dr[1]); K.frames = (K.frames | 0) + 1; };
const scratch = n => { if ((P.scr?.n ?? 0) < n) { if (P.scr) P.vm.free(P.scr.p); n = Math.ceil(n * 1.25); P.scr = { p: P.vm.alloc(0, n, 4, 'present', 4096), n }; } return P.scr.p; };
export const pend = () => hs.size || zd || desk.kids.some(w => w.dirty && w.visible && w.surf);
K.hooks.tick.push(() => flush()); K.hooks.idle.push(() => pend() ? Math.max(now() + 1, last + 14) : Infinity);

// ---- queues ----------------------------------------------------------------------------------------
export class Queue { constructor(t) { this.t = t; this.post = []; this.sent = []; this.hw = []; this.timers = new Map(); this.quit = null; this.focus = null; this.active = null; this.cap = null; this.key = new Uint8Array(256); this.ch = {}; this.hooks = new Map(); this.n = 0; this.pos = 0; this.time = 0; this.click = null; this.over = null; this.track = null; this.extra = 0; this.caret = null; this.tid = 1; } }
export const Q = (t = T) => t.q ??= new Queue(t);
export const poke = q => { q.n++; wake(); };
export function post(w, m, wp, lp, t = w.t) { const q = Q(t); if (q.post.length > 10000) return false; q.post.push({ w: w?.h ?? 0, m, wp, lp, time: ms(), pos: mpos() }); poke(q); return true; }
export const ms = () => now() - 0 & 0x7fffffff; export const mpos = () => K.mouse.x & 0xffff | K.mouse.y << 16;
export const nextTimer = q => { let n = Infinity; for (const t of q.timers.values()) if (t.next < n) n = t.next; return n; };
const xy = (x, y) => x & 0xffff | y << 16;

// ---- calling window procedures ---------------------------------------------------------------------
export function* callProc(a, w, m, wp, lp, C) {
  if (!a) return 0;
  if (a >= P.hle && a < P.hle + 0x20000) { const d = TH[a - P.hle >> 3]; if (d?.win) return yield* d.win(w, m, wp, lp, C); }
  const u = P.wprocs?.get(a) ?? C.w; if (u !== C.w) return yield* conv(a, w, m, wp, lp, C, u ? W : A);
  return yield [a, w.h, m, wp, lp];
}
function* conv(a, w, m, wp, lp, C, D) {
  switch (m) {
    case 0xc: { const s = lp ? C.s(lp) : '', p = malloc((s.length + 1) * D.sz); D.put(p, s); const r = yield [a, w.h, m, wp, p]; mfree(p); return r; }
    case 0xd: { const p = malloc((wp + 1) * D.sz); const r = yield [a, w.h, m, wp, p]; const n = C.cp(lp, D.sn(p, r), wp); mfree(p); return n; }
    case 0x81: case 1: { const q = malloc(48), t = r32(lp + 36), c = r32(lp + 40); u8.copyWithin(q, lp, lp + 48); const f = p => { if (!p || !(p >>> 16)) return p; const s = C.s(p), z = malloc((s.length + 1) * D.sz); D.put(z, s); return z; }; w32(q + 36, f(t)); w32(q + 40, f(c)); const r = yield [a, w.h, m, wp, q]; return r; }
    case 0x102: case 0x106: return yield [a, w.h, m, D.w ? C.w ? wp : A2W(wp) : C.w ? W2A(wp) : wp, lp];
    case 0x180: case 0x181: case 0x143: case 0x14a: case 0x14c: case 0x158: case 0x14d: case 0x18f: case 0x1a2: case 0x18c: case 0xc2: if (lp >>> 16 && !(w.style & 0x30 && w.cls.name !== 'edit')) { const s = C.s(lp), p = malloc((s.length + 1) * D.sz); D.put(p, s); const r = yield [a, w.h, m, wp, p]; mfree(p); return r; }
  }
  return yield [a, w.h, m, wp, lp];
}
const A2W = c => { const p = malloc(8); u8[p] = c; const s = A.sn(p, 1).charCodeAt(0); mfree(p); return s; }, W2A = c => { const p = malloc(8); A.put(p, String.fromCharCode(c)); const s = u8[p]; mfree(p); return s; };
export function* hook(id, code, wp, lp, q = T.q) { const l = q?.hooks.get(id); if (!l?.length) return 0; const h = l.at(-1); q.hk = h; const r = yield [h.f, code, wp, lp]; q.hk = null; return r; }
/** Synchronous message delivery with parameters in codec C. */
export function* send(w, m, wp = 0, lp = 0, C = w.C) {
  if (!w || w.dead && m !== 0x82 || !w.proc) return 0;
  if (w.t !== T) return yield* xsend(w, m, wp, lp, C);
  if (T.q?.hooks.get(4)) { const s = malloc(16); wn(s, lp, wp, m, w.h); yield* hook(4, 0, 0, s); mfree(s); }
  if (K.wtrace) K.wtrace(w, m, wp, lp); return yield* callProc(w.proc, w, m, wp, lp, C);
}
function* xsend(w, m, wp, lp, C, ms = -1) {
  if (w.t.dead) return 0; const e = { w, m, wp, lp, C, done: false, r: 0, from: T, p: P };
  if (w.t.p !== P && (m === 0xc || m === 0xd || m === 0x4a)) { if (m === 0xc) e.str = lp ? C.s(lp) : ''; else if (m === 0x4a) e.cd = [r32(lp), u8.slice(r32(lp + 8), r32(lp + 8) + r32(lp + 4))]; else { const s = w.text; return C.cp(lp, s, wp); } }
  const q = Q(w.t), me = Q(); q.sent.push(e); poke(q); const lim = ms < 0 ? Infinity : now() + ms;
  while (!e.done) { if (w.dead || w.t.dead) return 0; if (me.sent.length) { yield* runSent(me); continue; } const r = yield { test: () => e.done || w.dead || w.t.dead || me.sent.length || undefined, until: lim, to: -1 }; if (r === -1) { e.to = true; return null; } }
  return e.r;
}
export const sendTimeout = xsend;
export function* runSent(q) {
  while (q.sent.length) { const e = q.sent.shift(); if (e.call) { try { yield* e.call(); } finally { e.done = true; wake(); } continue; } if (e.to || e.w.dead) { e.done = true; continue; } let lp = e.lp, C = e.C, f = null; if (e.str !== undefined) { C = W; lp = f = malloc(e.str.length * 2 + 2); W.put(lp, e.str); } if (e.cd) { f = lp = malloc(16 + e.cd[1].length); u8.set(e.cd[1], lp + 16); wn(lp, e.cd[0], e.cd[1].length, lp + 16); } const old = q.cur; q.cur = e; const r = yield* send(e.w, e.m, e.wp, lp, C); if (!e.done) { e.r = r; e.done = true; } q.cur = old; if (f) mfree(f); wake(); }
}
// ---- invalidation & painting -------------------------------------------------------------------------
export function inval(w, r, erase, nokids) { // r: list of rects in client coordinates or null
  if (w.dead || !w.cls) return; const c = [[0, 0, w.cw, w.ch]]; const q = r ? rg.inter(c, r) : c; if (q.length) w.upd = w.upd ? rg.union(w.upd, q) : q; if (erase) w.erase = true; if (shown(w) && w.t) poke(Q(w.t));
  if (!nokids) for (const k of w.kids) if (k.visible) { const kr = r ? rg.off(rg.inter(r, [k.r]), -k.r[0] - k.c[0], -k.r[1] - k.c[1]) : null; if (kr === null || kr.length) { if (kr === null || rg.inter(r, [k.r]).length) k.ncp = true; inval(k, kr, true); } }
}
export const needs = w => w.upd?.length || w.ncp;
export function findPaint(w, t) { if (!w.visible || w.style & 0x20000000) return null; if (w.t === t && needs(w) && w.surfok !== false) return w; let tr = null; for (const k of w.kids) { const f = findPaint(k, t); if (f && !(k.ex & 0x20)) return f; tr = f ?? tr; } return tr; } // transparent windows after what lies beneath them
export const paintable = t => { for (const k of desk.kids) if (k.p === t.p) { const f = findPaint(k, t); if (f) return f; } return null; };
/** Perform NC paint and background erase if pending; returns true if erased. */
export function* prep(w, dc) { if (w.ncp) { w.ncp = false; yield* send(w, 0x85, 1, 0); } if (w.erase && w.upd) { w.erase = false; const d = dc ?? wdc(w, 0, w.upd); const r = yield* send(w, 0x14, d.h, 0); if (!dc) rel(d); if (!r) w.erase = true; w.noer = !r; return r; } return 1; }
export function* update(w, all = true) { if (!shown(w)) return; if (needs(w)) { yield* prepnc(w); if (w.upd?.length) yield* send(w, 0xf); } if (all) for (const k of w.kids.filter(k => !(k.ex & 0x20)).concat(w.kids.filter(k => k.ex & 0x20).reverse())) if (k.t === T) yield* update(k); }
export function* prepnc(w) { if (w.ncp) { w.ncp = false; yield* send(w, 0x85, 1, 0); } }

// ---- z-order, geometry -------------------------------------------------------------------------------
export function link(w, p, after) { // after: null top, 1 bottom, Win
  const k = p.kids, q = w.parent?.kids ?? k, i = q.indexOf(w); if (i >= 0) q.splice(i, 1); w.parent = p;
  if (p !== desk) { if (after === 1) k.push(w); else if (after) k.splice(k.indexOf(after) + 1, 0, w); else k.unshift(w); bump(); return; }
  const tm = w.ex & 8; let j; if (after === 1) j = k.length; else if (after && k.includes(after)) j = k.indexOf(after) + 1; else j = 0;
  const nt = k.filter(x => x.ex & 8).length; if (tm) j = Math.min(j, nt); else j = Math.max(j, nt); if (w.owner && k.includes(w.owner)) j = Math.min(j, k.indexOf(w.owner)); k.splice(j, 0, w);
  const low = k.slice(j + 1).filter(x => isOwned(x, w)); if (low.length) { for (const x of low) k.splice(k.indexOf(x), 1); k.splice(k.indexOf(w), 0, ...low); } // owned windows stay above their owner
  zsync();
}
const SM = (w, m, wp, lp) => send(w, m, wp, lp);
export function* calc(w, r, old) { // WM_NCCALCSIZE: r in parent coordinates -> client rect relative to window
  const p = malloc(96); wn(p, ...r, ...(old ? w.r : r), ...(old ? [w.r[0] + w.c[0], w.r[1] + w.c[1], w.r[0] + w.c[2], w.r[1] + w.c[3]] : r), p + 52); wn(p + 52, w.h, 0, r[0], r[1], r[2] - r[0], r[3] - r[1], 0); yield* send(w, 0x83, old ? 1 : 0, p); const o = [r32(p) - r[0], r32(p + 4) - r[1], r32(p + 8) - r[0], r32(p + 12) - r[1]]; mfree(p); if (o[2] < o[0]) o[2] = o[0]; if (o[3] < o[1]) o[3] = o[1]; return o;
}
export function* setPos(w, after, x, y, cx, cy, f) {
  if (w.dead) return 0; if (f & 1) { cx = w.w; cy = w.hh; } if (f & 2) { x = w.r[0]; y = w.r[1]; }
  if (after === undefined) f |= 4;
  if (!(f & 0x400)) { const p = malloc(28); wn(p, w.h, after?.h ?? 0, x, y, cx, cy, f); yield* send(w, 0x46, 0, p); if (w.dead) { mfree(p); return 0; } x = r32(p + 8); y = r32(p + 12); cx = r32(p + 16); cy = r32(p + 20); f = r32(p + 24); mfree(p); }
  cx = Math.max(0, Math.min(cx, 8192)); cy = Math.max(0, Math.min(cy, 8192)); if (f & 1) { cx = w.w; cy = w.hh; } if (f & 2) { x = w.r[0]; y = w.r[1]; }
  const old = w.r, oc = w.c, mv = x !== old[0] || y !== old[1], sz = cx !== w.w || cy !== w.hh, was = shown(w), pz = !(f & 4) && w.parent;
  if (pz) { const o = w.parent.kids.indexOf(w); if (after === -1) w.ex |= 8; else if (after === -2) w.ex &= ~8; link(w, w.parent, after === -1 || after === -2 ? null : after); if (after === -1 || after === -2) hsync(w); if (w.parent !== desk && o !== w.parent.kids.indexOf(w) && w.visible) { w.ncp = true; inval(w, null, true); } }
  const nr = [x, y, x + cx, y + cy];
  if (mv || sz || f & 0x20) { const nc = sz || f & 0x20 ? yield* calc(w, nr, true) : oc; if (w.dead) return 0; w.r = nr; w.c = nc; bump(); resurf(w); hsync(w); }
  const csz = w.cw !== oc[2] - oc[0] || w.ch !== oc[3] - oc[1];
  if (f & 0x40 && !w.visible) { w.style |= 0x10000000; bump(); resurf(w); hsync(w); zsync(); } else if (f & 0x80 && w.visible) { w.style &= ~0x10000000; bump(); hsync(w); zsync(); }
  const vis = shown(w);
  if (!(f & 8)) {
    if (w.parent !== desk && w.parent) { if (was && (!vis || mv || sz)) inval(w.parent, vis ? rg.sub([old], [nr]) : [old], true); if (vis && (!was || mv || sz || f & 0x20)) { w.ncp = true; if (!was || mv || f & 0x100 || w.cls.style & 3 && csz || oc.join() !== w.c.join() && (oc[0] !== w.c[0] || oc[1] !== w.c[1])) inval(w, null, true); else if (csz) inval(w, rg.sub([[0, 0, w.cw, w.ch]], [[0, 0, oc[2] - oc[0], oc[3] - oc[1]]]), true); } }
    else if (vis && (!was || sz || f & 0x20)) { w.ncp = true; if (!was || w.cls.style & 3 && csz || oc[0] !== w.c[0] || oc[1] !== w.c[1]) inval(w, null, true); else if (csz) inval(w, rg.sub([[0, 0, w.cw, w.ch]], [[0, 0, oc[2] - oc[0], oc[3] - oc[1]]]), true); }
  }
  if (sz || mv || csz || (f & 0x400 ? 0 : (f & 0xe4) !== 4)) { const p = malloc(28); wn(p, w.h, after?.h ?? 0, x, y, cx, cy, f | (csz ? 0 : 0x800) | (mv ? 0 : 0x1000) | (mv ? 0 : 2) | (sz ? 0 : 1)); yield* send(w, 0x47, 0, p); mfree(p); }
  if (f & 0x80 && !w.dead) yield* hidden(w);
  if (!(f & 0x10) && !w.child && f & 0x40 && !w.dead) yield* activate(w); else if (!(f & 0x10) && !(f & 4) && !w.child && w.visible && !w.dead) yield* activate(w);
  return 1;
}
function* hidden(w) { const q = Q(w.t); if (q.focus && isIn(q.focus, w)) yield* setFocus(null); if (q.cap && isIn(q.cap, w)) q.cap = null; if (q.active === w || K.fg === w) yield* nextActive(w); }
export const isIn = (a, w) => { for (; a; a = a.parent) if (a === w) return true; return false; };
export function* nextActive(w) { const q = Q(w.t); if (q.active === w) q.active = null; let n = w.owner?.visible && !(w.owner.style & 0x8000000) ? w.owner.top : null; n ??= desk.kids.find(k => k !== w && k.t === w.t && k.visible && !(k.style & 0x28000000) && !(k.ex & 0x8000000) && k.cls.name !== '#32768'); if (n) yield* activate(n); else if (K.fg === w) { K.fg = null; const o = desk.kids.find(k => k !== w && k.visible && !(k.style & 0x28000000)); if (o) { Q(o.t).hw.push({ k: 'act', w: o }); poke(Q(o.t)); } zsync(); } }
/** Activate a top-level window of the current thread. click: 1 if by mouse */
export function* activate(w, click) {
  w = w.top; if (!w || w === desk || w.dead || w.style & 0x8000000) return 0; if (w.t !== T) { Q(w.t).hw.push({ k: 'act', w }); poke(Q(w.t)); return 1; }
  const q = Q(), old = q.active; const fgold = K.fg; if (old === w && fgold === w) return 1;
  if (q.hooks.get(5)) { const r = yield* hook(5, 5, w.h, 0); if (r) return 0; }
  if (fgold && fgold !== w && fgold.t !== T && !fgold.t.dead) { Q(fgold.t).hw.push({ k: 'deact', w: fgold, to: w }); poke(Q(fgold.t)); }
  if (old && old !== w && !old.dead) { yield* send(old, 0x86, 0, 0); yield* send(old, 6, 0, w.h); }
  const app = !fgold || fgold.p !== P || !old; q.active = w; K.fg = w; if (w.visible) link(w, desk, null); zsync();
  if (app) for (const k of desk.kids.slice()) if (k.p === P && k.t === T && !k.dead) yield* send(k, 0x1c, 1, fgold?.t.id ?? 0);
  if (w.dead || q.active !== w) return 1; yield* send(w, 0x86, 1, 0); yield* send(w, 6, click ? 2 : 1, old?.h ?? 0); hsync(w); return 1;
}
export function* deactivate(w, to) { const q = Q(); if (q.active !== w || w.dead) return; yield* send(w, 0x86, 0, 0); yield* send(w, 6, 0, to?.h ?? 0); q.active = null; if (q.cap) { const c = q.cap; q.cap = null; yield* send(c, 0x215, 0, 0); } yield* setFocus(null); if (to?.p !== P) for (const k of desk.kids.slice()) if (k.t === T && !k.dead) yield* send(k, 0x1c, 0, to?.t.id ?? 0); hsync(w); }
export function* setFocus(w) { const q = Q(), old = q.focus; if (old === w) return old?.h ?? 0; if (w) { if (w.style & 0x8000000 || w.dead) return 0; const t = w.top; if (q.active !== t && t.parent === desk) { q.focus = w; const a = yield* activate(t); if (q.focus !== w) return old?.h ?? 0; q.focus = old; } } q.focus = w; if (old && !old.dead) yield* send(old, 8, w?.h ?? 0, 0); if (w && q.focus === w && !w.dead) yield* send(w, 7, old?.dead ? 0 : old?.h ?? 0, 0); return old?.h ?? 0; }

// ---- creation and destruction -------------------------------------------------------------------------
export function mkwin(cls, style, ex, parent, owner, text, id, inst, C) { cap(wins, nextH >> 1); const w = new Win(nextH += 2); w.cls = cls; w.style = style; w.ex = ex; w.p = P; w.t = T; w.owner = owner; w.text = text; w.id = id; w.inst = inst; w.uni = cls.C.w; w.proc = typeof cls.proc === 'function' ? cls.proc() : cls.proc; w.bytes = new Uint8Array(cls.wx || 0); w.parent = parent; wins.set(w.h, w); return w; }
export function* destroy(w) {
  if (w.dead || w.dying) return 0; w.dying = true; const q = Q(w.t);
  if (q.hooks.get(5)) yield* hook(5, 4, w.h, 0);
  for (const o of desk.kids.filter(k => k.owner === w)) if (o.t === T) yield* destroy(o);
  if (w.visible) yield* setPosHide(w); if (w.child && !(w.ex & 4) && w.parent !== desk) yield* send(w.parent, 0x210, 2 | w.id << 16, w.h);
  yield* dtree(w); return 1;
}
function* setPosHide(w) { yield* setPos(w, undefined, 0, 0, 0, 0, 0x97); }
function* dtree(w) { yield* fell(w); yield* reap(w); }
function* fell(w) { if (w.felled) return; w.felled = true; yield* send(w, 2); for (const k of w.kids.slice()) yield* fell(k); }
function* reap(w) { for (const k of w.kids.slice()) yield* reap(k); if (w.dead) return; const q = Q(w.t); if (q.active === w) yield* nextActive(w); yield* send(w, 0x82); bury(w); }
export function bury(w) {
  w.dead = true; const q = w.t.q; if (q) { for (const k of ['focus', 'active', 'cap', 'over']) if (q[k] === w) q[k] = null; if (q.caret?.w === w) q.caret = null; for (const [k, t] of q.timers) if (t.w === w) q.timers.delete(k); q.post = q.post.filter(m => m.w !== w.h); }
  const i = w.parent?.kids.indexOf(w) ?? -1; if (i >= 0) w.parent.kids.splice(i, 1); if (w.parent === desk) { hs.add(w); zsync(); } wins.delete(w.h); if (K.fg === w) K.fg = null; if (w.menu && !w.child) K.delmenu?.(w.menu); if (w.surf && !w.p.dead) within(w.p, () => { P.vm.free(w.surf.p); if (w.odc) objDel(w.odc.h); }); w.surf = null; bump();
}
K.hooks.exit.push(p => { for (const w of [...wins.values()]) if (w.p === p) bury(w); });
K.hooks.threadExit.push(t => { for (const w of [...wins.values()]) if (w.t === t && !w.dead) bury(w); });

// ---- message retrieval -----------------------------------------------------------------------------------
const match = (m, h, lo, hi) => (!h || (h === -1 ? !m.w : m.w === h || isIn(WN(m.w), WN(h)))) && (!lo && !hi || m.m >= lo && m.m <= hi);
export const pending = q => q.post.length || q.sent.length || q.hw.length || q.quit !== null || q.pt !== undefined || nextTimer(q) <= now();
export function* peek(h, lo, hi, rm, f = 0) {
  const q = Q(); if (q.sent.length) yield* runSent(q);
  for (let i = 0; i < q.post.length; i++) if (match(q.post[i], h, lo, hi)) return rm ? q.post.splice(i, 1)[0] : q.post[i];
  while (q.hw.length) { const e = q.hw[0]; let m = e.msg; if (!m) { if (!e.busy) { e.busy = true; m = e.msg = yield* convert(q, e); e.busy = false; } else break; } if (!m) { const i = q.hw.indexOf(e); if (i >= 0) { q.hw.splice(i, 1); if (e.k === 'mouse' && e.vk) q.key[e.vk] = e.dn ? 0x80 : 0; } if (q.post.length) return yield* peek(h, lo, hi, rm); continue; } if (!match(m, h, lo, hi)) break; if (rm) { q.hw.splice(q.hw.indexOf(e), 1); if (e.k === 'mouse' && e.vk) q.key[e.vk] = e.dn ? 0x80 | q.key[e.vk] ^ 1 : q.key[e.vk] & 1; if (m.vk !== undefined) { const u = m.m & 1; q.key[m.vk] = u ? q.key[m.vk] & 1 : 0x80 | (q.key[m.vk] & 0x80 ? q.key[m.vk] & 1 : q.key[m.vk] ^ 1) & 1; q.key[0x10] = q.key[0xa0] | q.key[0xa1] | q.key[0x10] & (m.vk === 0x10 ? 0xff : 0x7f); const hk = q.hooks.get(2); if (hk && (yield* hook(2, 0, m.wp, m.lp))) continue; } else if (q.hooks.get(7) && m.m >= 0xa0) { const s = malloc(20); const hp = [m.pos << 16 >> 16, m.pos >> 16]; wn(s, hp[0], hp[1], m.w, 1, 0); const r = yield* hook(7, 0, m.m, s); mfree(s); if (r) continue; } } return m; }
  if (q.quit !== null && (!lo && !hi || lo <= 0x12 && hi >= 0x12)) { const c = q.quit; if (rm) q.quit = null; return { w: 0, m: 0x12, wp: c, lp: 0, time: ms(), pos: mpos() }; }
  if (!lo && !hi || lo <= 0xf && hi >= 0xf) { const w = paintable(T); if (w && (!h || isIn(w, WN(h)))) { yield* prepnc(w); if (w.upd?.length) return { w: w.h, m: 0xf, wp: 0, lp: 0, time: ms(), pos: mpos() }; return yield* peek(h, lo, hi, rm); } }
  if (!lo && !hi || lo <= 0x113 && hi >= 0x113) { const t = now(); for (const x of q.timers.values()) if (x.next <= t && (!h || x.w?.h === h)) { x.next = Math.max(t, x.next + x.ms); if (x.sys) { yield* x.sys(); return yield* peek(h, lo, hi, rm); } return { w: x.w?.h ?? 0, m: 0x113, wp: x.id, lp: x.f, time: ms(), pos: mpos() }; } }
  return null;
}
export function* next(h = 0, lo = 0, hi = 0) { const q = Q(); for (;;) { const n = q.n, m = yield* peek(h, lo, hi, true); if (m) return m; if (q.n !== n) continue; yield { test: () => q.n !== n || undefined, until: Math.max(nextTimer(q), now()) }; } }
/** Dispatch one message, including TranslateMessage when tr. */
export function* dispatch(m, tr, C) { if (tr) translate(m); if (!C && (m.m === 0x102 || m.m === 0x106)) C = W; const w = WN(m.w); if (m.m === 0x113 && m.lp) { if (P.vm.ok(m.lp) || m.lp >= P.hle && m.lp < P.hle + 0x10000) return yield [m.lp, m.w, 0x113, m.wp, ms()]; return 0; } if (!w || w.t !== T) return 0; return yield* send(w, m.m, m.wp, m.lp, C); }
export function translate(m) { if (m.m !== 0x100 && m.m !== 0x104) return m.m === 0x101 || m.m === 0x105 ? 1 : 0; const c = T.q?.ch[m.wp & 255]; if (c) { const w = WN(m.w); T.q.post.unshift({ w: m.w, m: m.m + 2, wp: c.charCodeAt(0), lp: m.lp, time: ms(), pos: mpos() }); T.q.n++; } return 1; }
// ---- hit testing and raw input --------------------------------------------------------------------------
export function childAt(w, x, y, skip) { for (const k of w.kids) if (k.visible && !(skip && k.style & 0x8000000) && !k.nohit) { const [l, t, r, b] = winrect(k); if (x >= l && x < r && y >= t && y < b && (!k.rgn || rg.has(k.rgn, x - l, y - t))) return childAt(k, x, y, skip); } return w; }
export function* hit(top, x, y) { const dead = []; for (let g = 0; g < 40; g++) { const w = childAt(top, x, y, true); if (w.t !== T) return [w, 1]; const ht = yield* send(w, 0x84, 0, xy(x, y)); if (ht !== -1 || w === top) { for (const d of dead) d.nohit = false; return [w, ht]; } w.nohit = true; dead.push(w); } return [top, 1]; }
export const topAt = (x, y) => desk.kids.find(k => k.visible && !(k.style & 0x20000000) && !(k.ex & 0x20) && (([l, t, r, b]) => x >= l && x < r && y >= t && y < b && (!k.rgn || rg.has(k.rgn, x - l, y - t)))(winrect(k))) ?? null;
const mk = () => (K.keys[1] & 0x80 ? 1 : 0) | (K.keys[2] & 0x80 ? 2 : 0) | (K.keys[4] & 0x80 ? 16 : 0) | (K.keys[0x10] & 0x80 ? 4 : 0) | (K.keys[0x11] & 0x80 ? 8 : 0);
function* convert(q, e) {
  if (e.k === 'act') { if (!e.w.dead && e.w.visible) { if (e.w.style & 0x20000000) yield* showWin(e.w, 9); yield* activate(e.w); } return null; } if (e.k === 'deact') { yield* deactivate(e.w, e.to); return null; } if (e.k === 'pos') { if (!e.w.dead) yield* setPos(e.w, undefined, e.x, e.y, e.cx, e.cy, 0x14 | (e.cx === undefined ? 1 : 0)); return null; } if (e.k === 'call') { yield* e.f(); return null; } if (e.k === 'sys') { if (!e.w.dead) post(e.w, 0x112, e.c, 0); return null; } if (e.k === 'endmove') { yield* send(e.w, 0x232); return null; } if (e.k === 'remax') { if (!e.w.dead && e.w.style & 0x1000000 && !(e.w.style & 0x20000000)) { const r = maxrect(e.w); yield* setPos(e.w, undefined, r[0], r[1], r[2] - r[0], r[3] - r[1], 0x34); } return null; }
  const base = { time: e.time, pos: xy(e.x ?? K.mouse.x, e.y ?? K.mouse.y) };
  if (e.k === 'key') { let w = q.focus ?? q.active; if (!w) return null; const alt = e.alt && !e.ctrl, sys = !q.focus || alt || e.vk === 0x12 || e.vk === 0x79; const prev = q.key[e.vk] & 0x80 ? 1 : 0; if (e.down) q.ch[e.vk & 255] = e.ch; const c = q.cap?.menu_ ? q.cap : w; const g = e.vk; return { ...base, w: c.h, m: (sys ? 0x104 : 0x100) + (e.down ? 0 : 1), wp: g === 0xa0 || g === 0xa1 ? 0x10 : g === 0xa2 || g === 0xa3 ? 0x11 : g === 0xa4 || g === 0xa5 ? 0x12 : g, lp: 1 | (e.scan & 0xff) << 16 | (e.ext ? 1 << 24 : 0) | (alt ? 1 << 29 : 0) | (e.down ? prev : 1) << 30 | (e.down ? 0 : 1) << 31, vk: g }; }
  // mouse
  const { x, y } = e; let w = q.cap, ht = 1; if (!w) { const top = e.w && !e.w.dead ? e.w : topAt(x, y); if (!top) return null; if (top.style & 0x8000000) { if (e.m === 0x201) { const o = desk.kids.find(k => k.owner && isOwned(k, top) && k.visible && !(k.style & 0x8000000)); if (o) yield* activate(o); K.host.post({ t: 'beep' }); } return null; } [w, ht] = yield* hit(top, x, y); if (w.t !== T) { Q(w.t).hw.push(e); poke(Q(w.t)); return null; } }
  let m = e.m; if (m === 0x20a || m === 0x20e) { w = q.focus ?? q.active ?? w; return { ...base, w: w.h, m, wp: e.d << 16 | e.mk, lp: xy(x, y) }; }
  const dn = m === 0x201 || m === 0x204 || m === 0x207 || m === 0x20b;
  if (dn && !q.cap) { const top = w.top; for (let k = w; k.child && k.parent !== desk && !(k.ex & 4); k = k.parent) yield* send(k.parent, 0x210, m, xy(x - scr(k.parent)[0], y - scr(k.parent)[1])); if (q.active !== top || K.fg !== top) { const r = yield* send(w, 0x21, top.h, ht & 0xffff | m << 16); if (r !== 3 && r !== 4) yield* activate(top, 1); if (r === 2 || r === 4) return null; } }
  if (!q.cap) { yield* send(w, 0x20, w.h, ht & 0xffff | m << 16); if (q.over !== w) { if (q.track && q.track !== w) { post(q.track, 0x2a3, 0, 0); q.track = null; } q.over = w; } }
  if (w.dead) return null;
  if (dn) { const c = q.click; if (c && c.w === w && c.m === m && e.time - c.t < 500 && Math.abs(c.x - x) < 5 && Math.abs(c.y - y) < 5 && (w.cls.style & 8 || ht !== 1)) { m += 2; q.click = null; } else q.click = { w, m, t: e.time, x, y }; }
  if (ht !== 1 && !q.cap) return { ...base, w: w.h, m: m - 0x160, wp: ht, lp: xy(x, y), mouse: 1 }; const [sx, sy] = scr(w); return { ...base, w: w.h, m, wp: e.mk | (m >= 0x20b ? e.xb << 16 : 0), lp: xy(x - sx, y - sy), mouse: 1 };
}
const isOwned = (k, top) => { for (let o = k.owner; o; o = o.owner) if (o.top === top) return true; return false; };
// raw input: true when the program asked for no ordinary messages (RIDEV_NOLEGACY)
const RB = { 0x201: 1, 0x202: 2, 0x204: 4, 0x205: 8, 0x207: 16, 0x208: 32 }; let nraw = 0x20000;
function raw(e) {
  const f = K.fg, p = f?.p, m = e.k === 'mouse', d = p?.rid?.[m ? 2 : 6]; if (!d) return false; const t = d.w && !d.w.dead ? d.w : Q(f.t).focus ?? f, b = new Uint8Array(m ? 40 : 32), v = new DataView(b.buffer); v.setUint32(0, m ? 0 : 1, true); v.setUint32(4, b.length, true); v.setUint32(8, m ? 0x10003 : 0x10005, true);
  if (m) { const x = e.xb === 2 ? 4 : 1, fl = RB[e.m] ?? (e.m === 0x20b ? 0x40 * x : e.m === 0x20c ? 0x80 * x : e.m === 0x20a ? 0x400 : 0); if (!fl && !e.dx && !e.dy) return (d.f & 0x30) === 0x30; v.setUint16(20, fl, true); v.setInt16(22, e.m === 0x20a ? e.d : 0, true); v.setInt32(28, e.dx | 0, true); v.setInt32(32, e.dy | 0, true); }
  else { const k = e.vk; v.setUint16(16, e.scan, true); v.setUint16(18, (e.down ? 0 : 1) | (e.ext ? 2 : 0), true); v.setUint16(22, k >= 0xa0 && k <= 0xa5 ? 0x10 + (k - 0xa0 >> 1) : k, true); v.setUint32(24, e.down ? 0x100 : 0x101, true); }
  const R = p.raws ??= new Map(), h = nraw = nraw + 2 | 0; R.set(h, { b }); if (R.size > 512) R.delete(R.keys().next().value); post(t, 0xff, 0, h); return (d.f & 0x30) === 0x30;
}
/** Entry point for host input events. */
export function input(e) {
  e.time = ms();
  if (e.k === 'mouse') { K.mouse.x = e.x; K.mouse.y = e.y; K.mdx = (K.mdx | 0) + (e.dx | 0); K.mdy = (K.mdy | 0) + (e.dy | 0); const vk = { 0x201: 1, 0x204: 2, 0x207: 4, 0x20b: 4 + (e.xb | 0) }[e.m & ~0] ?? { 0x202: 1, 0x205: 2, 0x208: 4, 0x20c: 4 + (e.xb | 0) }[e.m]; if (vk) K.keys[vk] = [0x201, 0x204, 0x207, 0x20b].includes(e.m) ? 0x80 | K.keys[vk] ^ 1 : K.keys[vk] & 1; e.mk = mk(); e.vk = vk; e.dn = vk && K.keys[vk] & 0x80; for (const f of K.hooks.raw ?? []) f(e); if (raw(e)) return; let q = null; for (const t of K.threads) if (t.q?.cap) q = t.q; e.w = WN(e.h); if (!q) { const w = e.w ?? topAt(e.x, e.y); if (!w || w === desk) return; q = Q(w.t); } const l = q.hw.at(-1); if (e.m === 0x200 && l?.k === 'mouse' && l.m === 0x200 && !l.busy && !l.msg) { l.x = e.x; l.y = e.y; l.mk = e.mk; return; } if (q.hw.length < 500) q.hw.push(e); poke(q); return; }
  if (e.k === 'key') { const vk = e.vk; K.keys[vk] = e.down ? 0x80 | (K.keys[vk] & 0x80 ? K.keys[vk] : K.keys[vk] ^ 1) & 1 : K.keys[vk] & 1; for (const [g, a, b] of [[0x10, 0xa0, 0xa1], [0x11, 0xa2, 0xa3], [0x12, 0xa4, 0xa5]]) if (vk === a || vk === b) K.keys[g] = (K.keys[a] | K.keys[b]) & 0x80 | K.keys[g] & 1; e.alt = K.keys[0x12] & 0x80; e.ctrl = K.keys[0x11] & 0x80; for (const f of K.hooks.raw ?? []) f(e); if (raw(e)) return; const w = K.fg; if (!w || w.dead) return; const q = Q(w.t); if (q.hw.length < 500) q.hw.push(e); poke(q); return; }
  if (e.k === 'blur') { for (let i = 0; i < 256; i++) if (K.keys[i] & 0x80) { if (i > 7) input({ k: 'key', down: 0, vk: i, scan: 0 }); K.keys[i] = 0; } return; }
  const w = WN(e.h); if (e.k === 'deact') { const f = K.fg; K.fg = null; if (f && !f.dead) { Q(f.t).hw.push({ k: 'deact', w: f }); poke(Q(f.t)); } return; } if (!w) return; e.w = w; if (e.k === 'act') { if (K.fg === w && !(w.style & 0x20000000)) return; } const q = Q(w.t); const l = q.hw.at(-1); if (e.k === 'pos' && l?.k === 'pos' && l.w === w && !l.busy) Object.assign(l, e); else q.hw.push(e); poke(q);
}
export const setKeys = (q, f) => f(q.key);
// ---- show state --------------------------------------------------------------------------------------------
export function* showWin(w, c) {
  const was = w.visible ? 1 : 0, st = w.style; if (w.dead) return 0;
  if (!w.child && w.parent === desk && !w.once) { w.once = true; if ((c === 10 || c === 1 || c === 5) && !w.owner && P.show !== undefined && !P.showused) { P.showused = true; c = P.show; } }
  if (c === 10) c = 1; if (c === 5 && st & 0x20000000 && was) return was;
  if (c === 0) { if (was) { yield* send(w, 0x18, 0, 0); yield* setPos(w, undefined, 0, 0, 0, 0, 0x93 | (w.child ? 4 : 0)); } return was; }
  if (c === 2 || c === 6 || c === 7 || c === 11) { if (st & 0x20000000) return was; if (!w.norm || !(st & 0x1000000)) w.norm = w.r.slice(); w.wasmax = st & 0x1000000; w.style = st & ~0x1000000 | 0x30000000; bump(); hsync(w); zsync(); w.rmin = w.r.slice(); if (w.parent === desk) w.r = [-32000, -32000, -32000 + w.w, -32000 + w.hh]; yield* send(w, 5, 1, 0); if (w.parent === desk) yield* hidden(w); return was; }
  if (c === 3) { const max = !(st & 0x1000000) || st & 0x20000000; if (max) { if (!(st & 0x20000000)) w.norm = w.r.slice(); w.style = w.style & ~0x20000000 | 0x1000000; let r = maxrect(w); const p = yield* minmax(w); if (w.parent === desk && (p.max[0] !== r[2] - r[0] || p.max[1] !== r[3] - r[1] || p.pos[0] !== r[0])) r = [p.pos[0], p.pos[1], p.pos[0] + p.max[0], p.pos[1] + p.max[1]]; if (!was) yield* send(w, 0x18, 1, 0); yield* setPos(w, w.child ? undefined : null, r[0], r[1], r[2] - r[0], r[3] - r[1], 0x60); hsync(w); return was; } c = 5; }
  if (c === 1 || c === 9 || c === 4) { if (st & 0x21000000) { const max = c === 9 && st & 0x20000000 && w.wasmax; w.style &= ~0x21000000; if (max) return yield* showWin(w, 3); const r = w.norm ?? w.rmin ?? w.r; w.r = w.rmin && st & 0x20000000 ? w.rmin : w.r; bump(); yield* setPos(w, c === 4 ? undefined : null, r[0], r[1], r[2] - r[0], r[3] - r[1], 0x60 | (c === 4 ? 0x10 : 0)); hsync(w); return was; } }
  if (was) { if (c !== 4 && c !== 8 && !w.child) yield* activate(w); return was; }
  yield* send(w, 0x18, 1, 0); if (w.dead) return 0; const na = c === 4 || c === 8 || w.child || w.ex & 0x8000000; yield* setPos(w, na ? undefined : null, 0, 0, 0, 0, 0x43 | (na ? 0x14 : 0) | (w.child && c === 8 && !w.kids.length ? 0x400 : 0));
  if (!w.sized && !w.dead) { w.sized = true; yield* send(w, 5, w.style & 0x1000000 ? 2 : 0, xy(w.cw, w.ch)); yield* send(w, 3, 0, xy(...(w.child ? [w.r[0] + w.c[0], w.r[1] + w.c[1]] : scr(w)))); } return was;
}
export const maxrect = w => { if (w.parent !== desk) return [0, 0, w.parent.cw, w.parent.ch]; const b = bord(w.style, w.ex), k = (w.style & 0xc00000) === 0xc00000 ? K.work : [0, 0, screen.w, screen.h]; return [k[0] - b, k[1] - b, k[2] + b, k[3] + b]; };
export function* minmax(w) { const p = malloc(40), r = maxrect(w); wn(p, 0, 0, r[2] - r[0], r[3] - r[1], r[0], r[1], w.style & 0xc00000 ? 112 : 0, w.style & 0xc00000 ? 27 : 0, screen.w + 12, screen.h + 12); yield* send(w, 0x24, 0, p); const o = { max: [r32(p + 8), r32(p + 12)], pos: [r32(p + 16), r32(p + 20)], mint: [r32(p + 24), r32(p + 28)], maxt: [r32(p + 32), r32(p + 36)] }; mfree(p); return o; }
/** Built-in window procedures: js(w, m, wp, lp, C) generators exposed at guest-callable addresses. */
export function builtin(name, js) { const o = {}; for (const C of [A, W]) { const d = def(name + C.x, function* (h, m, wp, lp) { const w = WN(h); return w ? yield* js(w, m, wp, lp, C) : 0; }, 16, 'user32'); d.win = js; o[C.x] = d; } return C => thunk(o[C.x]); }
