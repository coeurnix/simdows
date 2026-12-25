// DefWindowProc, non-client drawing, scroll bars and modal tracking.
import { K, P, T, A, W, u8, r32, r16, w32, w16, wn, malloc, mfree, now, lit } from './rt.js';
import * as rg from './rgn.js';
import * as th from './theme.js';
import { fill, frame, text, drawText, patblt, stockObj, G, rectR, rectW, screen, blit, select, tmpDC } from './dll/gdi32.js';
import { WN, Q, send, post, wdc, rel, scr, org, bord, capt, edge, insets, ncclient, inval, setPos, showWin, activate, setFocus, destroy, desk, hsync, next, dispatch, winrect, SBW, minmax, isIn, bump, visrgn, shown } from './win.js';
import { drawBar, track, trackBar, menuH, mnemonic } from './menu.js';

const lo = v => v << 16 >> 16, hi = v => v >> 16, xy = (x, y) => x & 0xffff | y << 16;
export const brushOf = b => !b ? null : b >>> 0 <= 31 ? th.SYSBR(b - 1) : G(b);
// ---- scroll bars -----------------------------------------------------------------------------------
export const sbi = (w, bar) => bar === 2 ? w.sbc ??= { min: 0, max: 100, page: 0, pos: 0 } : w.sb[bar] ??= { min: 0, max: 100, page: 0, pos: 0 };
/** Scroll bar rectangles in window coordinates. */
export function sbrect(w, bar) { const b = bord(w.style, w.ex) + edge(w.ex), c = w.c; if (bar === 2) return [c[0], c[1], c[2], c[3]]; if (bar === 1) { const x = w.ex & 0x4000 ? c[0] - SBW : c[2]; return [x, c[1], x + SBW, c[3]]; } return [c[0], c[3], c[2], c[3] + SBW]; }
export const hasbar = (w, b) => b === 2 || !!(w.style & (b ? 0x200000 : 0x100000)) && !w.sb[b]?.hid;
export function drawsb(w, bar, hot, dc) { if (!shown(w)) return; const d = dc ?? wdc(w, 1), i = sbi(w, bar), v = bar === 1 || bar === 2 && w.style & 1; th.scrollbar(d, sbrect(w, bar), v, bar === 2 && w.style & 0x8000000 ? { ...i, dis: true } : i, hot); if (!dc) rel(d); }
export function* setscroll(w, bar, ch, redraw = true) { const i = sbi(w, bar), hid0 = i.hid; Object.assign(i, ch); if (i.max < i.min) i.max = i.min; const n = i.max - i.min + 1; i.page = Math.max(0, Math.min(i.page, n)); const top = i.max - Math.max(0, i.page - 1); i.pos = Math.max(i.min, Math.min(i.pos, Math.max(i.min, top)));
  if (bar < 2 && ('max' in ch || 'page' in ch)) { const need = i.page ? i.page < n : i.max > i.min; if (ch.keep) { i.dis = !need; delete i.keep; } else { i.dis = false; const f = bar ? 0x200000 : 0x100000, was = !!(w.style & f); if (need !== was) { yield* showbar(w, bar, need); return i.pos; } } } if (redraw && hasbar(w, bar)) drawsb(w, bar); return i.pos; }
export function* showbar(w, bar, on) { const f = bar === 3 ? 0x300000 : bar === 1 ? 0x200000 : bar === 0 ? 0x100000 : 0; if (bar === 2) { yield* showWin(w, on ? 5 : 0); return; } const s = on ? w.style | f : w.style & ~f; if (s === w.style) return; w.style = s; yield* setPos(w, undefined, 0, 0, 0, 0, 0x37); }
const parts = (w, bar, x, y) => { const r = sbrect(w, bar), v = bar === 1 || bar === 2 && w.style & 1, i = sbi(w, bar), p = th.sbparts(r, v, i), q = v ? y : x; const inn = x >= r[0] - 40 && x < r[2] + 40 && y >= r[1] - 40 && y < r[3] + 40; const a = v ? r[1] : r[0], b = v ? r[3] : r[2]; const part = q < a + p.bt ? 1 : q >= b - p.bt ? 4 : !p.t1 ? 0 : q < p.t0 ? 2 : q >= p.t1 ? 3 : 5; return { part, p, q, inn, i, v }; };
/** Mouse tracking on a scroll bar; x,y in window coordinates. */
export function* trackSB(w, bar, x, y) {
  const s = parts(w, bar, x, y), to = bar === 2 ? w.parent : w, m = s.v ? 0x115 : 0x114, src = bar === 2 ? w.h : 0; if (!s.part || s.i.dis) return; const q = Q(); q.cap = w; let t = now() + 300;
  const fire = c => send(to, m, c | (c === 4 || c === 5 ? s.i.track << 16 : 0), src); if (s.part === 5) { s.i.track = s.i.pos; drawsb(w, bar, 5); } else yield* fire([0, 0, 2, 3, 1][s.part]);
  const tid = 'sb'; if (s.part !== 5) q.timers.set(tid, { w: null, id: 0, ms: 60, next: t, sys: function* () { if (!w.dead) { const n = parts(w, bar, ...loc()); if (n.part === s.part && n.inn) yield* fire([0, 0, 2, 3, 1][s.part]); } } });
  const loc = () => { const [a, b] = scr(w, true); return [K.mouse.x - a, K.mouse.y - b]; };
  for (;;) { const g = yield* next(); if (w.dead || g.m === 0x12) { if (g.m === 0x12) q.quit = g.wp; break; } if (g.m === 0x202 || q.cap !== w) break; if (g.m === 0x200) { if (s.part === 5) { const n = parts(w, bar, ...loc()), span = s.p.tr - s.p.th; let v = n.inn && span > 0 ? s.i.min + Math.round((s.p.t0 - s.p.s0 - s.p.bt + n.q - s.q) * s.p.span / span) : s.i.pos; v = Math.max(s.i.min, Math.min(v, s.i.min + s.p.span)); if (v !== s.i.track) { s.i.track = v; drawsb(w, bar, 5); yield* fire(5); } } } else if (g.m < 0x100 || g.m > 0x10d) yield* dispatch(g, false); }
  q.timers.delete(tid); if (q.cap === w) q.cap = null; if (w.dead) return; if (s.part === 5) { yield* fire(4); s.i.track = undefined; drawsb(w, bar); } yield* fire(8);
}
// ---- non-client area -----------------------------------------------------------------------------------
export function ncpaint(w, dc) {
  if (!shown(w)) return; const d = dc ?? wdc(w, 1), b = bord(w.style, w.ex), W_ = w.w, H_ = w.hh, cap = capt(w.style, w.ex); let r = [b, b + cap, W_ - b, H_ - b];
  if (w.parent !== desk) { // child chrome
    if (cap) { const on = Q(w.t).active && w.actv; fill(d, [0, 0, W_, b + cap], on ? th.SYS[2] : th.SYS[11]); th.box(d, [0, 0, W_, H_], null, th.COL.line); fill(d, [1, b + cap, b, H_ - 1], th.COL.face); fill(d, [W_ - b, b + cap, W_ - 1, H_ - 1], th.COL.face); fill(d, [1, H_ - b, W_ - 1, H_ - 1], th.COL.face); const f = d.font; d.font = th.guiFont(); const bk = d.bkm; d.bkm = 1; d.tc = on ? 0xffffff : th.SYS[19] && 0x5a4a4a; drawText(d, w.text, [b + 6, b, W_ - 76, b + cap], 0x8824); if (w.style & 0x80000) { let x = W_ - b - 22; for (const [g, s] of [['×', 1], [w.style & 0x1000000 ? '❐' : '□', w.style & 0x10000], ['–', w.style & 0x20000]]) { if (s) { drawText(d, g, [x, b, x + 20, b + cap], 0x825); x -= 22; } } } d.font = f; d.bkm = bk; }
    else if (b) frame(d, [0, 0, W_, H_], w.style & 0x800000 ? th.COL.line : th.COL.face);
  } else if (w.menu && !w.child) { drawBar(w, d); r = [r[0], r[1] + w.mh, r[2], r[3]]; }
  const e = edge(w.ex); if (e) { frame(d, r, w.ex & 0x200 ? th.COL.line : th.COL.line); if (e > 1) frame(d, [r[0] + 1, r[1] + 1, r[2] - 1, r[3] - 1], w.style & 0x8000000 ? th.COL.face : th.COL.white); }
  if (hasbar(w, 1)) drawsb(w, 1, 0, d); if (hasbar(w, 0)) drawsb(w, 0, 0, d); if (hasbar(w, 0) && hasbar(w, 1)) { const v = sbrect(w, 1), h = sbrect(w, 0); fill(d, [v[0], h[1], v[2], h[3]], th.COL.track); }
  if (!dc) rel(d);
}
export function nchit(w, x, y) {
  const [l, t, r, b] = winrect(w); if (x < l || y < t || x >= r || y >= b) return 0; const cx = x - l, cy = y - t, c = w.c; if (cx >= c[0] && cx < c[2] && cy >= c[1] && cy < c[3]) return 1;
  const bd = bord(w.style, w.ex), cap = capt(w.style, w.ex); for (const bar of [1, 0]) if (hasbar(w, bar)) { const q = sbrect(w, bar); if (cx >= q[0] && cx < q[2] && cy >= q[1] && cy < q[3]) return bar ? 7 : 6; }
  if (w.style & 0x40000 && !(w.style & 0x1000000)) { const L = cx < bd, R = cx >= w.w - bd, U = cy < bd, D = cy >= w.hh - bd; if (U) return L ? 13 : R ? 14 : 12; if (D) return L ? 16 : R ? 17 : 15; if (L) return 10; if (R) return 11; }
  if (cap && cy < bd + cap) { if (w.style & 0x80000) { let q = w.w - bd - 2; if (cx >= q - 20) return 20; q -= 22; if (w.style & 0x10000) { if (cx >= q - 20) return 9; q -= 22; } if (w.style & 0x20000 && cx >= q - 20) return 8; } return 2; } if (w.menu && !w.child && cy < bd + cap + w.mh) return 5; return 18;
}
/** Modal move/size of windows whose chrome lives in the guest (children), or host-assisted for top-levels. */
function* movesize(w, ht) {
  if (w.parent === desk) { K.host.post({ t: 'drag', h: w.h, ht }); return; } const q = Q(), x0 = K.mouse.x, y0 = K.mouse.y, r0 = w.r.slice(); if (w.style & 0x1000000) return; q.cap = w; yield* send(w, 0x231);
  for (;;) { const g = yield* next(); if (w.dead) return; if (g.m === 0x202 || q.cap !== w) break; if (g.m === 0x200) { const dx = K.mouse.x - x0, dy = K.mouse.y - y0, r = r0.slice(); if (ht === 2) { r[0] += dx; r[2] += dx; r[1] += dy; r[3] += dy; } else { if ([10, 13, 16].includes(ht)) r[0] = Math.min(r[0] + dx, r[2] - 100); if ([11, 14, 17].includes(ht)) r[2] = Math.max(r[2] + dx, r[0] + 100); if ([12, 13, 14].includes(ht)) r[1] = Math.min(r[1] + dy, r[3] - 34); if ([15, 16, 17].includes(ht)) r[3] = Math.max(r[3] + dy, r[1] + 34); } yield* setPos(w, undefined, r[0], r[1], r[2] - r[0], r[3] - r[1], 0x14); } else yield* dispatch(g, false); }
  if (q.cap === w) q.cap = null; yield* send(w, 0x232);
}
const CUR = { 10: 32644, 11: 32644, 12: 32645, 15: 32645, 13: 32642, 17: 32642, 14: 32643, 16: 32643 };
export const ctlcolor = (m, dc) => { if (m === 0x133 || m === 0x134) { dc.tc = th.SYS[8]; dc.bk = th.SYS[5]; return th.SYSBR(5).h; } if (m === 0x137) return th.SYSBR(0).h; dc.tc = th.SYS[18]; dc.bk = th.SYS[15]; return th.SYSBR(15).h; };
export function* def(w, m, wp, lp, C) {
  switch (m) {
    case 0x81: { const t = r32(lp + 36); if (t) w.text = C.s(t).slice(0, 65535); return 1; }
    case 0x83: { const r = ncclient(w, rectR(lp)); if (w.menu && !w.child && w.parent === desk) { const mh = menuH(w, r[2] - r[0]); if (mh !== w.mh) { w.mh = mh; rectW(lp, ncclient(w, rectR(lp))); return 0; } } rectW(lp, r); return 0; }
    case 0x84: return nchit(w, lo(lp), hi(lp));
    case 0x85: ncpaint(w); return 0; case 0x86: if (w.parent !== desk) { w.actv = wp; w.ncp = true; ncpaint(w); w.ncp = false; } return 1;
    case 0x14: { const b = brushOf(w.cls.bg); if (!b) return 0; const d = G(wp); if (d) { const c = d.clip().length ? d : null; if (c) { const wx = d.wx, vx = d.vx; patblt(d, 0, 0, w.cw, w.ch, b); } } return 1; }
    case 0xf: { const p = malloc(64); yield* K.beginPaint(w, p); K.endPaint(w, p); mfree(p); return 0; }
    case 0x10: yield* destroy(w); return 0; case 0x11: case 0x13: return 1;
    case 0xc: { w.text = lp ? C.s(lp) : ''; if (w.parent === desk) hsync(w); else if (capt(w.style, w.ex)) { ncpaint(w); } return 1; }
    case 0xd: return wp > 0 ? C.cp(lp, w.text, wp) : 0; case 0xe: return w.text.length;
    case 0x46: { if (!w.child && w.style & 0x40000 && !(r32(lp + 24) & 1)) { const o = yield* minmax(w); w32(lp + 16, Math.max(o.mint[0], Math.min(r32(lp + 16), o.maxt[0]))); w32(lp + 20, Math.max(o.mint[1], Math.min(r32(lp + 20), o.maxt[1]))); } return 0; }
    case 0x47: { const f = r32(lp + 24); if (!(f & 0x1000)) yield* send(w, 3, 0, w.child ? xy(w.r[0] + w.c[0], w.r[1] + w.c[1]) : xy(...scr(w))); if (!(f & 0x800) || f & 0x8000) { w.sized = true; yield* send(w, 5, w.style & 0x1000000 ? 2 : 0, xy(w.cw, w.ch)); } return 0; }
    case 6: if (wp & 0xffff && !(w.style & 0x20000000)) yield* setFocus(w); return 0;
    case 0x21: if (w.child && w.parent !== desk) { const r = yield* send(w.parent, m, wp, lp); if (r) return r; } return 1;
    case 0x20: { const ht = lo(lp), c = CUR[ht]; if (w.child && w.parent !== desk && ht === 1) { const r = yield* send(w.parent, m, wp, lp); if (r) return r; } if (ht === 1) { if (w.cls.cur) K.setcur(w.cls.cur); return w.cls.cur ? 1 : 0; } K.setcur(K.loadcur(c ?? 32512)); return 1; }
    case 0x132: case 0x133: case 0x134: case 0x135: case 0x136: case 0x137: case 0x138: return G(wp) ? ctlcolor(m, G(wp)) : 0; case 0x19: return th.SYSBR(15).h;
    case 0xa1: { yield* activateIf(w, wp); switch (wp) { case 2: yield* send(w, 0x112, 0xf012, lp); break; case 5: yield* trackBar(w, lo(lp), hi(lp)); break; case 6: case 7: { const [x, y] = scr(w, true); yield* trackSB(w, wp - 6, lo(lp) - x, hi(lp) - y); break; } case 20: yield* send(w, 0x112, 0xf060, lp); break; case 8: yield* send(w, 0x112, 0xf020, lp); break; case 9: yield* send(w, 0x112, w.style & 0x1000000 ? 0xf120 : 0xf030, lp); break; default: if (wp >= 10 && wp <= 17) yield* movesize(w, wp); } return 0; }
    case 0xa3: if (wp === 2 && w.style & 0x10000) yield* send(w, 0x112, w.style & 0x1000000 ? 0xf120 : 0xf030, lp); return 0;
    case 0xa5: if (wp === 2) yield* sysmenu(w, lo(lp), hi(lp)); return 0;
    case 0x112: switch (wp & 0xfff0) { case 0xf060: yield* send(w, 0x10); break; case 0xf020: yield* showWin(w, 6); break; case 0xf030: yield* showWin(w, 3); break; case 0xf120: yield* showWin(w, 9); break; case 0xf010: yield* movesize(w, 2); break; case 0xf000: break; case 0xf100: { const t = w.top; if (lp === 32 || lp >>> 0 === 0x20) yield* sysmenu(t); else if (t.menu) yield* trackBar(t, null, null, lp); break; } case 0xf090: yield* sysmenu(w); break; case 0xf070: yield* trackSB(w, 1, ...pt(w)); break; case 0xf080: yield* trackSB(w, 0, ...pt(w)); } return 0;
    case 0x104: { const q = Q(); if (wp === 0x12) { q.altm = true; return 0; } q.altm = false; if (wp === 0x73 && lp & 1 << 29) { const t = w.top; if (!t.noclose) post(t, 0x112, 0xf060, 0); return 0; } if (wp === 0x79) q.f10 = true; return 0; }
    case 0x105: { const q = Q(); if (wp === 0x12 && q.altm || wp === 0x79 && q.f10) { if (w.top.menu) yield* send(w.top, 0x112, 0xf100, 0); } q.altm = q.f10 = false; return 0; } case 0x100: Q().altm = false; if (wp === 0x79) Q().f10 = true; return 0; case 0x101: if (wp === 0x79) Q().f10 = false; return 0;
    case 0x106: if (wp === 13 || wp === 27) return 0; if (lp & 1 << 29) { if (w.style & 0x40000000 && w.top !== w) return yield* send(w.top, 0x112, 0xf100, wp); return yield* send(w, 0x112, 0xf100, wp); } return 0;
    case 0x205: { const [x, y] = scr(w); yield* send(w, 0x7b, w.h, xy(lo(lp) + x, hi(lp) + y)); return 0; } case 0x7b: if (w.child && w.parent !== desk) return yield* send(w.parent, m, wp, lp); return 0;
    case 0x20a: if (w.child && w.parent !== desk) return yield* send(w.parent, m, wp, lp); return 0; case 0x319: case 0x20b: case 0x20c: return 0;
    case 0x80: { const i = wp & 1, o = w.icon[i]; w.icon[i] = lp; K.winicon(w); return o; } case 0x7f: return w.icon[wp & 1] || 0;
    case 0x24: return 0; case 0x2e: case 0x2f: return -1; case 0x37: return 0; case 0x18: return 0; case 0x31: return 0; case 0x55: return 1; case 0x53: if (w.child && w.parent !== desk) return yield* send(w.parent, m, wp, lp); return 0; case 0x318: { ncpaint(w, G(wp)); return 0; } case 0x317: { yield* send(w, 0x14, wp, 0); yield* send(w, 0x318, wp, lp); return 0; } case 0x128: return 0; case 0x129: return 0; case 0xa0: return 0; case 0x127: return 0; case 0x1e: if (Q().cap === w) Q().cap = null; return 0;
  }
  return 0;
}
const pt = w => { const [x, y] = scr(w, true); return [K.mouse.x - x, K.mouse.y - y]; };
function* activateIf(w, ht) { const t = w.top; if (Q().active !== t) yield* activate(t, 1); if (ht === 2 && w.parent !== desk && w.child && capt(w.style, w.ex)) yield* send(w, 0x222, 0, w.h); }
export function* sysmenu(w, x, y) { if (!(w.style & 0x80000)) return; const m = K.sysmenu(w); yield* send(w, 0x116, m.h, 0); const r = winrect(w), b = bord(w.style, w.ex); const c = yield* track(m, 0x100 | 0x80, x ?? r[0] + b, y ?? r[1] + b + capt(w.style, w.ex), w); if (c) yield* send(w, 0x112, c, 0); }
