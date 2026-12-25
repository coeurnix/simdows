// Font files. Programs that open C:\WINDOWS\Fonts\arial.ttf themselves (Java, games, PDF writers) get a TrueType
// file traced, when first read, from what the browser draws for that face. Fonts brought by programs are loaded here too.
import { K } from './rt.js';
import { MAP, fresh, loaded } from './font.js';
const S = 200, U = 2048, Q = U / S, SYM = /^(symbol|wingdings|webdings)$/i;
const FAM = [['arial', 'Arial', 15, ['', 'bd', 'i', 'bi']], ['times', 'Times New Roman', 15, ['', 'bd', 'i', 'bi']], ['cour', 'Courier New', 15, ['', 'bd', 'i', 'bi']], ['tahoma', 'Tahoma', 3, ['', 'bd']], ['verdana', 'Verdana', 15, ['', 'b', 'i', 'z']], ['symbol', 'Symbol', 1, ['']], ['wingding', 'Wingdings', 1, ['']], ['micross', 'Microsoft Sans Serif', 1, ['']]];
const SUB = ['Regular', 'Bold', 'Italic', 'Bold Italic'];
/** [file, face, style bits 1 bold | 2 italic] of every built-in font. */
export const FONTS = FAM.flatMap(([f, face, m, sf]) => sf.map((x, i) => [f + x + '.ttf', face, i]));
export const FLEN = 128 << 10;
const ranges = sym => sym ? [[0xf020, 0xf0ff]] : [[0x20, 0x7e], [0xa0, 0x17f], [0x2010, 0x2026], [0x2030, 0x203a], [0x20ac, 0x20ac], [0x2122, 0x2122], [0x25a1, 0x25a1]];
const be = (...w) => w.flatMap(x => [x >> 8 & 255, x & 255]), be4 = x => be(x >>> 16, x);
const isSym = face => SYM.test(face);
/** Character map, format 4; glyph 0 is the missing glyph. */
export function cmap(face) {
  const g = ranges(isSym(face)); let id = 1; const D = g.map(([a, b]) => { const d = id - a; id += b - a + 1; return d; }); g.push([0xffff, 0xffff]); D.push(1);
  const n = g.length, k = 31 - Math.clz32(n); return Uint8Array.from(be(0, 1, 3, isSym(face) ? 0 : 1, 0, 12, 4, 16 + 8 * n, 0, 2 * n, 2 << k, k, 2 * n - (2 << k), ...g.map(x => x[1]), 0, ...g.map(x => x[0]), ...D, ...g.map(() => 0)));
}
// Marching squares, filled side on the right: [from, to] with 0 top, 1 right, 2 bottom, 3 left; bits tl tr br bl.
const CASE = [[], [0, 3], [1, 0], [1, 3], [2, 1], [0, 3, 2, 1], [2, 0], [2, 3], [3, 2], [0, 2], [1, 0, 3, 2], [1, 2], [3, 1], [0, 1], [3, 0], []];
function trace(a, w, h) {
  const next = new Map(), e = (x, y, s) => s === 0 ? 2 * (y * w + x) : s === 1 ? 2 * (y * w + x + 1) + 1 : s === 2 ? 2 * ((y + 1) * w + x) : 2 * (y * w + x) + 1, on = (x, y) => a[4 * (y * w + x) + 3] > 127;
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) { const c = CASE[on(x, y) | on(x + 1, y) << 1 | on(x + 1, y + 1) << 2 | on(x, y + 1) << 3]; for (let i = 0; i < c.length; i += 2) next.set(e(x, y, c[i]), e(x, y, c[i + 1])); }
  const pt = k => { const i = k >> 1, x = i % w, y = i / w | 0, v = k & 1, p = a[4 * i + 3], q = a[4 * (i + (v ? w : 1)) + 3], t = (127.5 - p) / (q - p); return v ? [x, y + t] : [x + t, y]; };
  const loops = []; while (next.size) { const s = next.keys().next().value, l = []; let k = s; do { l.push(pt(k)); const n = next.get(k); next.delete(k); k = n; } while (k !== s && k !== undefined); loops.push(l); } return loops;
}
/** Drop points that lie within a fraction of a pixel of the outline (Douglas-Peucker on a closed loop). */
function thin(l) {
  const keep = new Set(), go = (a, b) => { const [x, y] = l[a], [X, Y] = l[b % l.length], n = Math.hypot(X - x, Y - y) || 1; let m = .3, k = 0; for (let i = a + 1; i < b; i++) { const p = l[i], d = n === 1 && X === x ? Math.hypot(p[0] - x, p[1] - y) : Math.abs((p[0] - x) * (Y - y) - (p[1] - y) * (X - x)) / n; if (d > m) { m = d; k = i; } } if (k) { go(a, k); keep.add(k); go(k, b); } };
  let f = 0, m = 0; l.forEach((p, i) => { const d = Math.hypot(p[0] - l[0][0], p[1] - l[0][1]); if (d > m) { m = d; f = i; } }); keep.add(0); if (f) { keep.add(f); go(0, f); go(f, l.length); } return [...keep].sort((a, b) => a - b).map(i => l[i]);
}
/** One "glyf" entry from loops in font units (y up). */
function outline(L) {
  if (!L.length) return []; const P = L.flat(), xs = P.map(p => p[0]), ys = P.map(p => p[1]); let n = -1; const F = [], X = [], Y = []; let px = 0, py = 0;
  const co = (d, out, s, m) => d === 0 ? m : Math.abs(d) < 256 ? (out.push(Math.abs(d)), s | (d > 0 ? m : 0)) : (out.push(...be(d)), 0);
  for (const [x, y] of P) { F.push(1 | co(x - px, X, 2, 16) | co(y - py, Y, 4, 32)); px = x; py = y; }
  const g = [...be(L.length, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)), ...L.flatMap(l => be(n += l.length)), 0, 0, ...F, ...X, ...Y]; while (g.length & 3) g.push(0); return g;
}
const made = new Map();
/** Build (once) the font file for a face. Returns {file, tables}. */
export function ttf(face, st) {
  const key = face + st; let r = made.get(key); if (r) return r; const css = MAP.find(x => x[0].test(face))?.[1] ?? `"${face}",sans-serif`, sym = isSym(face);
  const ctx = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(S * 2, S * 2).getContext('2d', { willReadFrequently: true }); if (ctx) ctx.font = `${st & 2 ? 'italic ' : ''}${st & 1 ? 'bold ' : ''}${S}px ${css}`;
  const glyf = [], loca = [], adv = [], lsb = [], N = v => Math.round(v), O = S >> 1, B = S * 1.45 | 0; let maxP = 0, maxC = 0, top = 0, bot = 0, left = 0, right = 0;
  const add = (L, a) => { loca.push(glyf.length); const g = outline(L); for (const b of g) glyf.push(b); const P = L.flat(), x = P.length ? Math.min(...P.map(p => p[0])) : 0; adv.push(a); lsb.push(x); for (const p of P) { top = Math.max(top, p[1]); bot = Math.min(bot, p[1]); left = Math.min(left, p[0]); right = Math.max(right, p[0]); } maxP = Math.max(maxP, P.length); maxC = Math.max(maxC, L.length); };
  add([[[100, 0], [100, 1400], [900, 1400], [900, 0]], [[200, 100], [800, 100], [800, 1300], [200, 1300]]], 1000);
  const R = ranges(sym); for (const [a, b] of R) for (let c = a; c <= b; c++) {
    if (!ctx) { add([], 1000); continue; } const s = String.fromCharCode(sym ? c & 255 : c); ctx.clearRect(0, 0, 2 * S, 2 * S); ctx.fillText(s, O, B);
    const L = s.trim() ? trace(ctx.getImageData(0, 0, 2 * S, 2 * S).data, 2 * S, 2 * S).map(l => thin(l).map(([x, y]) => [N((x + .5 - O) * Q), N((B - y - .5) * Q)])).filter(l => l.length > 2) : []; add(L, N(ctx.measureText(s).width * Q));
  }
  loca.push(glyf.length); const m = ctx?.measureText('Mg'), asc = N((m?.fontBoundingBoxAscent ?? S * .9) * Q), desc = N((m?.fontBoundingBoxDescent ?? S * .2) * Q), n = adv.length, mono = /courier/i.test(face), avg = N(adv.reduce((a, b) => a + b, 0) / n), u16 = s => be(...[...s].map(c => c.charCodeAt(0)));
  const full = face + (st ? ' ' + SUB[st] : ''), names = [[1, face], [2, SUB[st]], [3, 'Simdows ' + full], [4, full], [5, 'Version 1.00'], [6, full.replace(/ /g, '')]]; let at = 0; const rec = names.flatMap(([id, s]) => { const x = be(3, sym ? 0 : 1, 0x409, id, 2 * s.length, at); at += 2 * s.length; return x; });
  const T = {
    'OS/2': [...be(1, avg, st & 1 ? 700 : 400, 5, 0, 1434, 1331, 0, 287, 1434, 1331, 0, 977, 102, 530, 0), 2, face.startsWith('Times') ? 2 : 11, st & 1 ? 7 : 6, mono ? 9 : 4, 2, 2, 2, 2, 2, 4, ...be4(sym ? 0 : 7), ...be4(0), ...be4(0), ...be4(0), 0x53, 0x49, 0x4d, 0x44, ...be((st & 1 ? 32 : 0) | (st & 2 ? 1 : 0) || 64, R[0][0], Math.min(0xffff, R.at(-1)[1]), asc, -desc, 67, asc, desc), ...be4(sym ? 0x80000000 : 1), ...be4(0)],
    cmap: [...cmap(face)], glyf, head: [...be4(0x10000), ...be4(0x10000), ...be4(0), ...be4(0x5f0f3cf5), ...be(11, U), ...be4(0), ...be4(0xbce5a000), ...be4(0), ...be4(0xbce5a000), ...be(left, bot, right, top, st, 8, 2, 1, 0)],
    hhea: [...be4(0x10000), ...be(asc, -desc, 67, Math.max(...adv), left, 0, right, 1, 0, 0, 0, 0, 0, 0, 0, n)], hmtx: adv.flatMap((a, i) => be(a, lsb[i])), loca: loca.flatMap(be4), maxp: [...be4(0x10000), ...be(n, maxP, maxC, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0)],
    name: [...be(0, names.length, 6 + 12 * names.length), ...rec, ...names.flatMap(x => u16(x[1]))], post: [...be4(0x30000), ...be4(st & 2 ? -12 << 16 : 0), ...be(-217, 150), ...be4(mono ? 1 : 0), ...be4(0), ...be4(0), ...be4(0), ...be4(0)],
  };
  const tags = Object.keys(T).sort((a, b) => a < b ? -1 : 1), k = 31 - Math.clz32(tags.length); let o = 12 + 16 * tags.length; const dir = [...be4(0x10000), ...be(tags.length, 16 << k, k, 16 * tags.length - (16 << k))], out = [];
  const sum = b => { let s = 0; for (let i = 0; i < b.length; i += 4) s = s + ((b[i] << 24 | b[i + 1] << 16 | b[i + 2] << 8 | b[i + 3]) >>> 0) >>> 0; return s; }; let headAt = 0;
  for (const t of tags) { const b = T[t], len = b.length; while (b.length & 3) b.push(0); if (t === 'head') headAt = o; dir.push(...[...t].map(c => c.charCodeAt(0)), ...be4(sum(b)), ...be4(o), ...be4(len)); out.push(b); o += b.length; }
  const file = new Uint8Array(Math.max(o, FLEN)); let p = dir.length; file.set(dir); for (const b of out) { file.set(b, p); p += b.length; } file.set(be4(0xb1b0afba - sum(file) >>> 0), headAt + 8); if (o > FLEN) K.host.log(`font ${key} is ${o} bytes`);
  const tables = new Map(tags.map((t, i) => [t, Uint8Array.from(out[i])])); r = { file, size: o, tables }; made.set(key, r); return r;
}
/** Family names and style inside a font file (TrueType, OpenType or the first face of a collection). */
function nameOf(b) {
  const d = new DataView(b.buffer, b.byteOffset, b.length); let o = d.getUint32(0) === 0x74746366 ? d.getUint32(12) : 0; const n = d.getUint16(o + 4), out = new Set(); let st = 0;
  for (let i = 0; i < n; i++) { const e = o + 12 + 16 * i, tag = d.getUint32(e), t = d.getUint32(e + 8); if (tag === 0x68656164) st = d.getUint16(t + 44); if (tag === 0x6e616d65) { const c = d.getUint16(t + 2), s = t + d.getUint16(t + 4); for (let k = 0; k < c; k++) { const r = t + 6 + 12 * k; if (d.getUint16(r + 6) !== 1) continue; const wide = d.getUint16(r) !== 1, l = d.getUint16(r + 8), q = s + d.getUint16(r + 10); let x = ''; for (let j = 0; j < l; j += wide ? 2 : 1) x += String.fromCharCode(wide ? d.getUint16(q + j) : b[q + j]); if (x) out.add(x); } } }
  return { names: [...out], st };
}
/** Make a program's own font usable. Resolves to the number of families added. */
export async function loadFont(bytes) {
  try { const b = bytes.slice(), { names, st } = nameOf(b); if (typeof FontFace === 'undefined') return names.length; for (const n of names) { const f = new FontFace(`"${n.replace(/"/g, '')}"`, b, { weight: st & 1 ? 'bold' : 'normal', style: st & 2 ? 'italic' : 'normal' }); await f.load(); self.fonts.add(f); loaded.set(n.toLowerCase(), n); } fresh(); return names.length; } catch { return 0; }
}
