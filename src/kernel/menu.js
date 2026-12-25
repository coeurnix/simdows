// Menus: data model, bar layout and modal popup tracking.
import { cap, K, P, T, A, W, u8, r32, r16, w32, w16, wn, malloc, mfree, now } from './rt.js';
import { G, fill, frame, drawText, blit, memDC, screen, rgb, objDel, stockObj } from './dll/gdi32.js';
import { width } from './font.js';
import * as th from './theme.js';
import { WN, wins, Q, send, post, wdc, rel, scr, winrect, bord, capt, mkwin, link, desk, setPos, next, dispatch, resurf, hsync, bury, hook, inval, topAt } from './win.js';

export const menus = new Map(); let nm = 0x20001;
export class Menu { constructor() { cap(menus, nm >> 2); this.h = nm += 4; this.i = []; this.pid = P.id; menus.set(this.h, this); } }
K.hooks.exit.push(p => { for (const [h, m] of menus) if (m.pid === p.id) menus.delete(h); });
export const MN = h => menus.get(h) ?? null;
/** item: {id, t (type MFT), s (state MFS), text, sub, data, bmp} */
export const mkitem = (id, text, o = {}) => ({ id, t: 0, s: 0, text, sub: null, data: 0, bmp: 0, ...o });
/** Item by position or id, searching submenus; a popup item itself matches only when no command does. */
export const find = (m, id, pos) => { if (!m) return null; if (pos) return m.i[id] ? [m, id] : null; let alt = null; for (let k = 0; k < m.i.length; k++) { const i = m.i[k]; if (i.sub) { const r = find(i.sub, id); if (r) { if (!r[2]) return r; alt ??= r; } else if (i.id === id) alt ??= [m, k, 1]; } else if ((i.id & 0xffff) === (id & 0xffff) && !(i.t & 0x800)) return [m, k]; } return alt; };
export function kill(m) { if (!m || !menus.has(m.h)) return 0; menus.delete(m.h); for (const i of m.i) if (i.sub) kill(i.sub); return 1; }
K.delmenu = kill;
export function parse(p, C) { // MENU / MENUEX template
  const m = new Menu(); const ver = r16(p); let q = p + 4 + r16(p + 2); const str = () => { let s = ''; for (let c; c = r16(q); q += 2) s += String.fromCharCode(c); q += 2; return s; };
  if (ver === 0) { const rec = m => { for (;;) { const f = r16(q); q += 2; if (f & 0x10) { const s = str(), sub = new Menu(); m.i.push(mkitem(sub.h, s, { sub, t: f & 0x4020, s: f & 3 })); rec(sub); } else { const id = r16(q); q += 2; const s = str(); m.i.push(mkitem(id, s, { t: f & 0x800 || !s && !id ? 0x800 : f & 0x60, s: (f & 3) | f & 8 })); } if (f & 0x80) break; } }; rec(m); }
  else { const rec = m => { for (;;) { const t = r32(q), s = r32(q + 4), id = r32(q + 8), f = r16(q + 12); q += 14; const x = str(); q = q + 3 & ~3; const it = mkitem(id, x, { t, s }); m.i.push(it); if (f & 1) { q += 4; it.sub = new Menu(); rec(it.sub); } if (f & 0x80) break; } }; q = q + 3 & ~3; rec(m); } return m;
}
const F = () => th.guiFont().m; export const mnemonic = s => { const m = s?.match(/&([^&])/); return m ? m[1].toLowerCase() : null; };
const plain = s => (s ?? '').split('\t')[0].replace(/&(.)/g, '$1');
// ---- menu bar ---------------------------------------------------------------------------------------
export function layoutBar(w, cw) { const m = w.menu; let x = 0, y = 0; for (const i of m.i) { const iw = i.t & 0x100 ? (i.ow ?? 40) + 12 : i.bmp && !i.text ? 20 : width(F(), plain(i.text)) + 14; if (x && x + iw > cw || i.t & 0x60 && x) { x = 0; y += 20; } i.r = [x, y, x + iw, y + 20]; x += iw; } return y + 20; }
export const menuH = (w, cw) => w.menu?.i.length ? layoutBar(w, Math.max(cw, 20)) : 20;
export function drawBar(w, d0, hot = -1, open) { const d = d0 ?? wdc(w, 1), b = bord(w.style, w.ex), y0 = b + capt(w.style, w.ex); layoutBar(w, w.w - 2 * b); const bk = d.bkm, f = d.font; d.bkm = 1; d.font = th.guiFont(); fill(d, [b, y0, w.w - b, y0 + (w.mh ?? 20)], th.COL.face); w.menu.i.forEach((i, k) => { const r = [i.r[0] + b, i.r[1] + y0, i.r[2] + b, i.r[3] + y0]; if (k === hot) th.box(d, [r[0], r[1] + 1, r[2], r[3] - 1], open ? th.COL.accent : th.COL.soft, open ? th.COL.accent : th.COL.soft); d.tc = i.s & 3 ? th.COL.dim : k === hot && open ? 0xffffff : th.COL.text; drawText(d, i.text ?? '', r, 0x25); }); d.bkm = bk; d.font = f; if (!d0) rel(d); }
// ---- popups -----------------------------------------------------------------------------------------
const cls = { name: '#32768', atom: 0x8000, style: 0, C: W, wx: 0, bg: 0, proc: () => 0 };
function* measure(m, owner) {
  let w = 0, y = 4, ac = 0; const f = F(), h = f.h + 7; for (const i of m.i) { if (i.t & 0x100) { const p = malloc(24); wn(p, 1, 0, i.id, 0, 0, i.data); yield* send(owner, 0x2c, 0, p); i.ow = r32(p + 12); i.oh = r32(p + 16); mfree(p); w = Math.max(w, i.ow + 20); i.y = y; y += i.hh = Math.max(4, i.oh); continue; } if (i.t & 0x800) { i.y = y; i.hh = 7; y += 7; continue; } const [a, b] = (i.text ?? '').split('\t'); w = Math.max(w, width(f, a.replace(/&(.)/g, '$1'))); if (b) ac = Math.max(ac, width(f, b)); const bm = i.t & 4 ? G(i.bmp) : null; i.y = y; i.hh = bm ? Math.max(h, bm.s.h + 4) : h; if (bm) w = Math.max(w, bm.s.w + 8); y += i.hh; }
  return [Math.max(60, w + 28 + 22 + (ac ? ac + 18 : 0)), y + 4];
}
function* paint(v) {
  const { w, m, sel } = v, d = wdc(w, 1), W_ = w.w, H_ = w.hh, top = v.off; d.bkm = 1; d.font = th.guiFont(); fill(d, [0, 0, W_, H_], th.COL.white); frame(d, [0, 0, W_, H_], th.COL.line);
  for (let k = 0; k < m.i.length; k++) { const i = m.i[k], y = i.y - top, r = [3, y, W_ - 3, y + i.hh]; if (y + i.hh <= 1 || y >= H_ - 1) continue; const on = k === sel && !(i.t & 0x800); if (i.t & 0x100) { const p = malloc(48); d.font = stockObj(17); wn(p, 1, 0, i.id, 1, (on ? 1 : 0) | (i.s & 3 ? 6 : 0) | (i.s & 8 ? 8 : 0), m.h, d.h, ...r, i.data); yield* send(v.owner, 0x2b, 0, p); mfree(p); d.font = th.guiFont(); d.bkm = 1; continue; } if (i.t & 0x800) { fill(d, [28, y + 3, W_ - 8, y + 4], th.COL.line); continue; } const dis = i.s & 3; if (on) th.box(d, r, dis ? th.COL.face : th.COL.accent, dis ? th.COL.face : th.COL.accent); const c = d.tc = dis ? th.COL.dim : on ? 0xffffff : th.COL.text; if (i.s & 8) { if (i.t & 0x200) fill(d, [11, y + (i.hh >> 1) - 2, 16, y + (i.hh >> 1) + 3], c); else for (let j = 0; j < 7; j++) { const yy = j < 3 ? j : 6 - j - (j > 2 ? 2 : 0) + 0; const py = y + (i.hh >> 1) + (j < 3 ? j - 1 : 3 - j); fill(d, [10 + j, py, 11 + j, py + 2], c); } } const bm = i.t & 4 ? G(i.bmp) : null; if (bm) blit(d, 24, y + 2, bm.s.w, bm.s.h, bm.s, 0, 0, bm.s.w, bm.s.h); else { const [a, b] = (i.text ?? '').split('\t'); drawText(d, a, [26, y, W_ - 20, y + i.hh], 0x24); if (b) drawText(d, b, [26, y, W_ - 18, y + i.hh], 0x826); } if (i.sub) th.arrow(d, [W_ - 16, y, W_ - 6, y + i.hh], 3, c); }
  rel(d); w.dirty ??= [0, 0, W_, H_];
}
function* open(m, x, y, owner, alt) { // alt: rectangle to avoid
  yield* send(owner, 0x117, m.h, 0); let [w, h] = yield* measure(m, owner); const maxh = screen.h - 8; const full = h; h = Math.min(h, maxh); if (alt?.right) x -= w; if (x + w > screen.w) x = alt?.x2 !== undefined ? Math.max(0, alt.x2 - w) : Math.max(0, screen.w - w); if (y + h > screen.h) y = alt?.y2 !== undefined && alt.y2 - h >= 0 ? alt.y2 - h : Math.max(0, screen.h - h);
  const v = mkwin(cls, 0x90000000 | 0, 0x88, desk, owner.top, '', 0, 0, W); link(v, desk, null); v.r = [x, y, x + w, y + h]; v.c = [0, 0, w, h]; v.nohit = false; resurf(v); hsync(v); const o = { w: v, m, sel: -1, owner, off: 0, full, x, y }; yield* paint(o); return o;
}
const usable = i => i && !(i.t & 0x800);
/** Core modal loop. bar: menu-bar window when tracking a bar. */
function* loop(stack, owner, flags, bar) {
  const q = Q(), old = q.cap; owner.menu_ = true; q.cap = owner; let result = 0, timer = 0, done = false, hot = bar ? bar.hot : -1, moved = false; const t0 = now();
  const close = n => { while (stack.length > n) bury(stack.pop().w); };
  const step = (v, d) => { const n = v.m.i.length; let k = v.sel; for (let g = 0; g < n; g++) { k = (k + d + n) % n; if (k < 0) k = n - 1; if (usable(v.m.i[k])) return k; } return -1; };
  const select = function* (v, k) { if (v.sel === k) return; v.sel = k; const i = v.m.i[k]; if (i && v.full > v.w.hh) { if (i.y - v.off < 4) v.off = i.y - 4; if (i.y + i.hh - v.off > v.w.hh - 4) v.off = i.y + i.hh - v.w.hh + 4; } yield* paint(v); if (i) yield* send(owner, 0x11f, (i.sub ? k : i.id) & 0xffff | (i.s & 3 | i.s & 8 | (i.sub ? 0x10 : 0) | 0x80) << 16, v.m.h); };
  const sub = function* (v, first) { const i = v.m.i[v.sel]; close(stack.indexOf(v) + 1); if (!i?.sub || i.s & 3) return false; const r = winrect(v.w); const c = yield* open(i.sub, r[2] - 4, r[1] + i.y - v.off - 4, owner, { x2: r[0] + 4 }); stack.push(c); if (first) yield* select(c, step(c, 1)); return true; };
  const openBar = function* (k, first) { close(0); hot = k; const i = bar.w.menu.i[k]; if (!i) return; if (!i.sub || i.s & 3) { drawBar(bar.w, null, k, false); return; } drawBar(bar.w, null, k, true); const [x, y] = winrect(bar.w), b = bord(bar.w.style, bar.w.ex), y0 = y + b + capt(bar.w.style, bar.w.ex); const v = yield* open(i.sub, x + b + i.r[0], y0 + i.r[3], owner, { y2: y0 + i.r[1] }); stack.push(v); if (first) yield* select(v, step(v, 1)); };
  const pick = function* (v) { const i = v.m.i[v.sel]; if (!usable(i) || i.s & 3) return; if (i.sub) { yield* sub(v, true); return; } result = i.id; done = true; res = [v.m, v.sel]; }; let res = null;
  if (bar) yield* openBar(hot, bar.first);
  while (!done) {
    const g = yield* next(); if (owner.dead) break; if (g.m === 0x12) { q.quit = g.wp; break; } if (q.cap !== owner) break; const x = K.mouse.x, y = K.mouse.y;
    if (g.m === 0x200 || g.m >= 0x201 && g.m <= 0x20d) {
      const v = stack.slice().reverse().find(v => { const r = winrect(v.w); return x >= r[0] && x < r[2] && y >= r[1] && y < r[3]; });
      if (v) { const k = v.m.i.findIndex(i => y - v.w.r[1] >= i.y - v.off && y - v.w.r[1] < i.y - v.off + i.hh); if (g.m === 0x20a) { v.off = Math.max(0, Math.min(v.full - v.w.hh, v.off - (g.wp >> 16) / 3)); yield* paint(v); continue; } if (k !== v.sel) { yield* select(v, k); timer = now() + 180; close(stack.indexOf(v) + 1); if (v.m.i[k]?.sub) yield* sub(v); } if ((g.m === 0x202 || g.m === 0x205) && (now() - t0 > 250 || moved)) { if (!v.m.i[k]?.sub) yield* pick(v); } moved ||= g.m === 0x200; }
      else if (bar) { const [wx, wy] = winrect(bar.w), b = bord(bar.w.style, bar.w.ex), y0 = wy + b + capt(bar.w.style, bar.w.ex); const k = bar.w.menu.i.findIndex(i => x - wx - b >= i.r[0] && x - wx - b < i.r[2] && y - y0 >= i.r[1] && y - y0 < i.r[3]); if (k >= 0) { if (g.m === 0x201 && k === hot && stack.length) break; if (k !== hot && (stack.length || g.m === 0x201)) yield* openBar(k); else if (g.m === 0x202) { const i = bar.w.menu.i[k]; if (!i.sub && !(i.s & 3)) { result = i.id; res = [bar.w.menu, k]; done = true; } } } else if (g.m === 0x201 || g.m === 0x204) break; }
      else if (g.m === 0x201 || g.m === 0x204) { const t = topAt(x, y); break; } else if (stack.at(-1)?.sel >= 0 && g.m === 0x200) { const v = stack.at(-1); if (!v.m.i[v.sel]?.sub) yield* select(v, -1); }
    } else if (g.m === 0x100 || g.m === 0x104) { const v = stack.at(-1), nb = bar?.w.menu.i.length; q.ch[g.wp & 255] = q.ch[g.wp & 255]; switch (g.wp) { case 27: if (stack.length > (bar ? 0 : 1)) { close(stack.length - 1); if (bar && !stack.length) drawBar(bar.w, null, hot, false); } else done = true; break; case 0x12: case 0x79: done = true; break; case 40: if (v) yield* select(v, step(v, 1)); else if (bar) yield* openBar(hot, true); break; case 38: if (v) yield* select(v, v.sel < 0 ? v.m.i.length - 1 : step(v, -1)); else if (bar) yield* openBar(hot, true); break; case 39: if (v?.m.i[v.sel]?.sub) yield* sub(v, true); else if (bar) { const o = stack.length; yield* openBar((hot + 1) % nb, true); if (!o) { close(0); drawBar(bar.w, null, hot, false); } } break; case 37: if (stack.length > 1) close(stack.length - 1); else if (bar) { const o = stack.length; yield* openBar((hot + nb - 1) % nb, true); if (!o) { close(0); drawBar(bar.w, null, hot, false); } } break; case 13: if (v) yield* pick(v); else if (bar) { const i = bar.w.menu.i[hot]; if (i.sub) yield* openBar(hot, true); else { result = i.id; res = [bar.w.menu, hot]; done = true; } } break; default: { const c = q.ch[g.wp & 255]?.toLowerCase(); if (!c) break; const l = v ? v.m.i : bar.w.menu.i; const ks = l.map((i, k) => mnemonic(i.text) === c ? k : -1).filter(k => k >= 0); if (ks.length) { if (v) { yield* select(v, ks[0]); if (ks.length === 1) yield* pick(v); } else yield* openBar(ks[0], true); } } } }
    else if (g.m !== 0x101 && g.m !== 0x105 && g.m !== 0x102) yield* dispatch(g, false);
  }
  close(0); owner.menu_ = false; if (q.cap === owner) q.cap = null; if (bar && !bar.w.dead) drawBar(bar.w); q.altm = false; return res && [result, ...res];
}
export function* track(m, f, x, y, owner) { // TrackPopupMenu
  if (!m.i.length) return 0; owner ??= Q().active; if (!owner) return 0; yield* send(owner, 0x211, 1, 0); if (!(f & 0x80)) yield* send(owner, 0x116, m.h, 0); const v = yield* open0(m, x, y, owner, f); const r = yield* loop([v], owner, f); yield* send(owner, 0x11f, 0xffff0000 | 0, 0); yield* send(owner, 0x212, 1, 0); if (f & 0x100) return r ? r[0] : 0; if (r) post(owner, 0x111, r[0] & 0xffff, 0); return 1;
}
function* open0(m, x, y, owner, f) { if (f & 0x20 || f & 0x10) { const [w, h] = yield* measure(m, owner); if (f & 0x20) y -= h; if (f & 0x10) y -= h >> 1; } if (f & 4) { const [w] = yield* measure(m, owner); x -= w >> 1; } return yield* open(m, Math.max(0, x), Math.max(0, y), owner, f & 8 ? { right: 1 } : null); }
/** Menu bar interaction: by mouse (x,y screen) or keyboard (ch). */
export function* trackBar(w, x, y, ch) {
  if (!w.menu?.i.length) return; layoutBar(w, w.w - 2 * bord(w.style, w.ex)); let k = 0, first = false; if (x !== null) { const [wx, wy] = winrect(w), b = bord(w.style, w.ex), y0 = wy + b + capt(w.style, w.ex); k = w.menu.i.findIndex(i => x - wx - b >= i.r[0] && x - wx - b < i.r[2] && y - y0 >= i.r[1] && y - y0 < i.r[3]); if (k < 0) return; } else if (ch) { k = w.menu.i.findIndex(i => mnemonic(i.text) === String.fromCharCode(ch).toLowerCase()); if (k < 0) { K.host.post({ t: 'beep' }); return; } first = true; }
  yield* send(w, 0x211, 0, 0); yield* send(w, 0x116, w.menu.h, 0); if (w.dead || !w.menu) return; const r = yield* loop([], w, 0, { w, hot: k, first: first || x === null }); yield* send(w, 0x11f, 0xffff0000 | 0, 0); yield* send(w, 0x212, 0, 0); if (r) post(w, 0x111, r[0] & 0xffff, 0);
}
K.sysmenu = w => { if (w.sysm) return w.sysm; const m = w.sysm = new Menu(); const st = w.style; m.i = [mkitem(0xf120, '&Restore', { s: st & 0x21000000 ? 0 : 3 }), mkitem(0xf010, '&Move'), mkitem(0xf000, '&Size', { s: st & 0x40000 ? 0 : 3 }), mkitem(0xf020, 'Mi&nimize', { s: st & 0x20000 ? 0 : 3 }), mkitem(0xf030, 'Ma&ximize', { s: st & 0x10000 ? 0 : 3 }), mkitem(0, null, { t: 0x800 }), mkitem(0xf060, '&Close\tAlt+F4')]; return m; };
