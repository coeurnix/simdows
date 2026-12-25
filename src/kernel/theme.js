// Visual language for in-window elements: flat, soft-edged, indigo accent.
import { fill, frame, text, drawText, stockObj, mkfont, patblt } from './dll/gdi32.js';
import { P } from './rt.js';
const c = h => (h & 0xff) << 16 | h & 0xff00 | h >> 16 & 0xff;
/** GetSysColor table as COLORREF. */
export const SYS = [0xe9e9f1, 0x1c1d30, 0x23243a, 0x8d8fa8, 0xfcfcfe, 0xffffff, 0xa3a5bd, 0x1b1d2a, 0x1b1d2a, 0xffffff, 0xd9dae6, 0xe6e6ef, 0xc4c5d6, 0x5b5bd6, 0xffffff, 0xf1f1f6, 0xb4b6ca, 0x9a9cb0, 0x1b1d2a, 0xe8e8f4, 0xffffff, 0x70728a, 0xdcdde8, 0x1b1d2a, 0xfffceb, 0xe9e9f1, 0x4a4ac4, 0x3a3b5c, 0xa3a5bd, 0x5b5bd6, 0xf1f1f6].map(c);
export const COL = { accent: c(0x5b5bd6), accent2: c(0x7c7ce4), soft: c(0xe6e6fb), line: c(0xc3c5d8), dim: c(0x9a9cb0), text: c(0x1b1d2a), face: c(0xf1f1f6), white: 0xffffff, btn: c(0xffffff), btnh: c(0xf4f4ff), btnd: c(0xdedef6), thumb: c(0xb9bbd0), track: c(0xe9e9f1) };
export const SYSBR = i => { const k = P.sysbr ??= {}; return k[i] ??= Object.assign(new (stockObj(0).constructor)(0, SYS[i]), { stock: true }); };
export const guiFont = () => P.guifont ??= Object.assign(mkfont('Tahoma', -11), { stock: true });
export const mark = (dc, x, y, pts, color) => { for (const [a, b, w, h] of pts) fill(dc, [x + a, y + b, x + a + (w ?? 1), y + b + (h ?? 1)], color); };
/** dir: 0 up 1 down 2 left 3 right */
export function arrow(dc, r, dir, color) { const cx = r[0] + r[2] >> 1, cy = r[1] + r[3] >> 1; for (let i = 0; i < 4; i++) { if (dir === 0) fill(dc, [cx - i - 1, cy - 2 + i, cx + i, cy - 1 + i], color); else if (dir === 1) fill(dc, [cx - i - 1, cy + 1 - i, cx + i, cy + 2 - i], color); else if (dir === 2) fill(dc, [cx - 2 + i, cy - i - 1, cx - 1 + i, cy + i], color); else fill(dc, [cx + 1 - i, cy - i - 1, cx + 2 - i, cy + i], color); } }
/** Rounded 1px box with fill. */
export function box(dc, r, bg, line) { const [l, t, R, b] = r; if (bg !== null) fill(dc, [l + 1, t + 1, R - 1, b - 1], bg); fill(dc, [l + 2, t, R - 2, t + 1], line); fill(dc, [l + 2, b - 1, R - 2, b], line); fill(dc, [l, t + 2, l + 1, b - 2], line); fill(dc, [R - 1, t + 2, R, b - 2], line); mark(dc, 0, 0, [[l + 1, t + 1], [R - 2, t + 1], [l + 1, b - 2], [R - 2, b - 2]], line); }
/** state bits: 1 pressed 2 disabled 4 default 8 focus 0x10 hot */
export function button(dc, r, st) { box(dc, r, st & 2 ? COL.face : st & 1 ? COL.btnd : st & 0x10 ? COL.btnh : COL.btn, st & 2 ? c(0xd9dae6) : st & 5 ? COL.accent : st & 8 ? COL.accent2 : COL.line); if (st & 4 && !(st & 2)) frame(dc, [r[0] + 1, r[1] + 1, r[2] - 1, r[3] - 1], c(0xc9c9f4)); }
export function check(dc, r, st, radio) { // st: 0 off 1 on 2 mixed, |4 disabled |8 pressed
  const s = 13, x = r[0], y = r[1] + (r[3] - r[1] - s >> 1), on = st & 3, dis = st & 4, line = dis ? c(0xcfd0de) : on ? COL.accent : c(0x9496b0), bg = dis ? COL.face : on ? COL.accent : st & 8 ? COL.btnd : COL.white, q = [x, y, x + s, y + s];
  if (radio) { const w = [5, 9, 11, 11, 13, 13, 13, 13, 13, 11, 11, 9, 5]; w.forEach((n, i) => { const a = x + (s - n >> 1); fill(dc, [a, y + i, a + n, y + i + 1], line); }); const wi = [0, 5, 9, 9, 11, 11, 11, 11, 11, 9, 9, 5, 0]; wi.forEach((n, i) => { if (n) { const a = x + (s - n >> 1); fill(dc, [a, y + i, a + n, y + i + 1], on ? COL.white : bg); } }); if (on) { const d = [3, 5, 7, 7, 7, 5, 3]; d.forEach((n, i) => { const a = x + (s - n >> 1); fill(dc, [a, y + 3 + i, a + n, y + 4 + i], dis ? COL.dim : COL.accent); }); } return; }
  box(dc, q, bg, line); const k = dis ? COL.dim : COL.white; if (on === 1) for (let i = 0; i < 7; i++) { const yy = i < 3 ? 6 + i : 10 - i; fill(dc, [x + 3 + i, y + yy, x + 4 + i, y + yy + 2], k); } else if (on === 2) fill(dc, [x + 3, y + 6, x + 10, y + 8], k);
}
export function scrollbar(dc, r, vert, i, hot) { // i: {min,max,page,pos,dis}; returns nothing
  const { a1, a2, t0, t1 } = sbparts(r, vert, i), dis = i.dis; fill(dc, r, COL.track); arrow(dc, a1, vert ? 0 : 2, dis ? COL.line : c(0x50526e)); arrow(dc, a2, vert ? 1 : 3, dis ? COL.line : c(0x50526e));
  if (t1 > t0 && !dis) { const q = vert ? [r[0] + 3, t0 + 1, r[2] - 3, t1 - 1] : [t0 + 1, r[1] + 3, t1 - 1, r[3] - 3]; box(dc, q, hot === 5 ? COL.accent : COL.thumb, hot === 5 ? COL.accent : COL.thumb); }
}
export function sbparts(r, vert, i) {
  const len = vert ? r[3] - r[1] : r[2] - r[0], s0 = vert ? r[1] : r[0], bt = Math.min(vert ? r[2] - r[0] : r[3] - r[1], len >> 1), a1 = vert ? [r[0], s0, r[2], s0 + bt] : [s0, r[1], s0 + bt, r[3]], a2 = vert ? [r[0], s0 + len - bt, r[2], s0 + len] : [s0 + len - bt, r[1], s0 + len, r[3]];
  const tr = len - 2 * bt, range = i.max - i.min + 1; let th = i.page ? Math.max(12, Math.round(tr * Math.min(1, i.page / range))) : bt; const span = Math.max(0, range - Math.max(i.page, 1)); if (tr < th + 2 || (i.page && i.page >= range)) th = 0;
  const p = i.track ?? i.pos, t0 = s0 + bt + (span && th ? Math.round((tr - th) * (p - i.min) / span) : 0); return { a1, a2, t0: th ? Math.max(s0 + bt, Math.min(t0, s0 + bt + tr - th)) : 0, t1: th ? Math.max(s0 + bt, Math.min(t0, s0 + bt + tr - th)) + th : 0, bt, tr, th, span, s0 };
}
export const focusRect = (dc, r) => { const p = [[r[0], r[1], r[2] - r[0], 1], [r[0], r[3] - 1, r[2] - r[0], 1], [r[0], r[1], 1, r[3] - r[1]], [r[2] - 1, r[1], 1, r[3] - r[1]]]; P.dots ??= (() => { const a = new Uint32Array(64); for (let i = 0; i < 64; i++) a[i] = (i ^ i >> 3) & 1 ? 0xffffff : 0; return { style: 3, pat: a }; })(); for (const q of p) patblt(dc, ...q, P.dots, 0x5a); };
