// Regions as lists of disjoint [l,t,r,b] rectangles.
export const inter1 = (a, b) => { const l = Math.max(a[0], b[0]), t = Math.max(a[1], b[1]), r = Math.min(a[2], b[2]), m = Math.min(a[3], b[3]); return l < r && t < m ? [l, t, r, m] : null; };
export const inter = (A, B) => { const o = []; for (const a of A) for (const b of B) { const i = inter1(a, b); if (i) o.push(i); } return o; };
export function sub1(A, b) { const o = []; for (const a of A) { const i = inter1(a, b); if (!i) { o.push(a); continue; } if (a[1] < i[1]) o.push([a[0], a[1], a[2], i[1]]); if (a[0] < i[0]) o.push([a[0], i[1], i[0], i[3]]); if (i[2] < a[2]) o.push([i[2], i[1], a[2], i[3]]); if (i[3] < a[3]) o.push([a[0], i[3], a[2], a[3]]); } return o; }
export const sub = (A, B) => { for (const b of B) A = sub1(A, b); return A; };
export const union = (A, B) => { if (!A.length) return B.slice(); if (A.length === 1 && B.length === 1 && inside(A[0], B[0])) return A; let o = A; for (const b of B) { if (o.some(a => inside(a, b))) continue; o = sub1(o, b); o.push(b); } return o.length > 40 ? tidy(o) : o; };
export const xor = (A, B) => [...sub(A, B), ...sub(B, A)];
const inside = (a, b) => a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3];
export const off = (A, x, y) => x || y ? A.map(a => [a[0] + x, a[1] + y, a[2] + x, a[3] + y]) : A;
export const box = A => A.length ? A.reduce((o, a) => [Math.min(o[0], a[0]), Math.min(o[1], a[1]), Math.max(o[2], a[2]), Math.max(o[3], a[3])]) : [0, 0, 0, 0];
/** Merge vertically adjacent rectangles with equal spans. */
export function tidy(A) { const m = new Map(); for (const a of A.slice().sort((p, q) => p[1] - q[1])) { const k = a[0] + ',' + a[2], p = m.get(k); if (p && p.at(-1)[3] === a[1]) p.at(-1)[3] = a[3]; else if (p) p.push(a.slice()); else m.set(k, [a.slice()]); } return [...m.values()].flat(); }
export const has = (A, x, y) => A.some(a => x >= a[0] && x < a[2] && y >= a[1] && y < a[3]);
/** Scanline region of polygons. winding=true for non-zero rule. */
export function poly(ps, winding) {
  let y0 = Infinity, y1 = -Infinity; const E = [];
  for (const p of ps) for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; y0 = Math.min(y0, a[1]); y1 = Math.max(y1, a[1]); if (a[1] !== b[1]) E.push(a[1] < b[1] ? [a[1], b[1], a[0], (b[0] - a[0]) / (b[1] - a[1]), 1] : [b[1], a[1], b[0], (a[0] - b[0]) / (a[1] - b[1]), -1]); }
  const o = []; y0 = Math.max(Math.floor(y0), -4096); y1 = Math.min(Math.ceil(y1), 16384);
  for (let y = y0; y < y1; y++) { const c = y + .5, X = []; for (const e of E) if (e[0] <= c && e[1] > c) X.push([e[2] + (c - e[0]) * e[3], e[4]]); X.sort((a, b) => a[0] - b[0]); let w = 0; for (let i = 0; i + 1 < X.length; i++) { w += winding ? X[i][1] : 1; if (winding ? w : w & 1) { const l = Math.ceil(X[i][0] - .5), r = Math.ceil(X[i + 1][0] - .5); if (l < r) { const p = o.at(-1); if (p && p[3] === y && p[0] === l && p[2] === r) p[3]++; else o.push([l, y, r, y + 1]); } } } }
  return o;
}
export const ellipse = (l, t, r, b, n = 64) => { const cx = (l + r) / 2, cy = (t + b) / 2, a = (r - l) / 2, c = (b - t) / 2; const p = []; n = Math.max(16, Math.min(256, Math.ceil((a + c)))); for (let i = 0; i < n; i++) { const q = 2 * Math.PI * i / n; p.push([cx + a * Math.cos(q), cy + c * Math.sin(q)]); } return p; };
export function roundrect(l, t, r, b, ew, eh) { const a = Math.min(ew, r - l) / 2, c = Math.min(eh, b - t) / 2, p = [], N = 8; for (const [x, y, s] of [[r - a, b - c, 0], [l + a, b - c, 1], [l + a, t + c, 2], [r - a, t + c, 3]]) for (let i = 0; i <= N; i++) { const q = (s + i / N) * Math.PI / 2; p.push([x + a * Math.cos(q), y + c * Math.sin(q)]); } return p; }
