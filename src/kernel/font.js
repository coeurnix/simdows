// Font realisation: browser text engine -> 8-bit coverage glyphs cached in guest memory.
import { P, u8, malloc } from './rt.js';
export const loaded = new Map();
export const MAP = [[/^(tahoma|ms shell dlg.*|ms sans serif|microsoft sans serif|system|segoe ui|ms ui gothic)$/i, 'Tahoma,"DejaVu Sans Condensed",Verdana,"Segoe UI",sans-serif'], [/^(arial|helv|helvetica|small fonts)/i, 'Arial,"Liberation Sans",Helvetica,sans-serif'], [/^(times|tms rmn|georgia|ms serif|roman)/i, '"Times New Roman","Liberation Serif",Times,serif'], [/^(courier|fixedsys|terminal|lucida console|consolas|monaco)/i, '"Courier New","Liberation Mono",Consolas,monospace'], [/^(verdana)/i, 'Verdana,"DejaVu Sans",sans-serif'], [/^(marlett|webdings|wingdings|symbol)/i, 'Webdings,Wingdings,Symbol,sans-serif']];
let ctx = null;
try { if (typeof OffscreenCanvas !== 'undefined') { ctx = new OffscreenCanvas(64, 64).getContext('2d', { willReadFrequently: true }); } } catch {}
const cache = new Map();
/** Forget realised fonts after new ones were loaded; the next epoch gets new glyph keys. */
let epoch = 0; export const fresh = () => { cache.clear(); epoch++; };
/** f: {face, h, w, weight, italic, pitch} -> metrics + glyph source shared by all processes */
export function realize(f) {
  const key = [epoch, f.face, f.ht, f.w, f.weight, f.italic, f.pitch].join();
  let m = cache.get(key); if (m) return m;
  const mono = (f.pitch & 3) === 1 || (f.pitch & 0xf0) === 0x30, serif = (f.pitch & 0xf0) === 0x10;
  const css0 = (loaded.has(f.face.toLowerCase()) ? 0 : MAP.find(x => x[0].test(f.face))?.[1]) || (f.face ? `"${f.face.replace(/"/g, '')}",` : '') + (mono ? '"Courier New",monospace' : serif ? '"Times New Roman",serif' : 'Arial,sans-serif');
  let em = f.ht < 0 ? -f.ht : f.ht === 0 ? 12 : f.ht / 1.17;
  const mk = em => { m = { em, css: `${f.italic ? 'italic ' : ''}${f.weight >= 600 ? 'bold ' : ''}${em}px ${css0}`, id: key, sx: 1 }; if (ctx) { ctx.font = m.css; const t = ctx.measureText('Mg'); m.asc = Math.round(t.fontBoundingBoxAscent ?? em * .93); m.desc = Math.round(t.fontBoundingBoxDescent ?? em * .22); m.ave = Math.max(1, Math.round(ctx.measureText('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ').width / 52)); m.max = Math.ceil(ctx.measureText('W').width); } else { m.asc = Math.round(em * .95); m.desc = Math.round(em * .25); m.ave = Math.round(em * .5); m.max = Math.ceil(em); } m.h = m.asc + m.desc; return m; };
  mk(em); if (f.ht > 0 && m.h !== f.ht) { mk(em * f.ht / m.h); m.asc += f.ht - m.h; m.h = f.ht; }
  m.adv = new Map(); m.lead = Math.max(0, m.h - Math.round(m.em)); m.mono = ctx ? (ctx.font = m.css, Math.abs(ctx.measureText('i').width - ctx.measureText('W').width) < .01) : mono;
  // Every character of a monospaced font advances by exactly the average width, and none is wider.
  const w = Math.abs(f.w); if (w && w !== m.ave) { m.sx = w / (m.mono && ctx ? ctx.measureText('W').width : m.ave); m.max = Math.ceil(m.max * m.sx); m.ave = w; } if (m.mono) m.max = m.ave;
  cache.set(key, m); return m;
}
export function advance(m, c) { let a = m.adv.get(c); if (a === undefined) { if (c < 32) a = 0; else if (ctx) { ctx.font = m.css; a = Math.round(ctx.measureText(String.fromCharCode(c)).width * m.sx); } else a = m.ave; m.adv.set(c, a); } return a; }
export const width = (m, s) => { let w = 0; for (let i = 0; i < s.length; i++) w += advance(m, s.charCodeAt(i)); return w; };
/** Glyph bitmap in the current process: {p, w, h, ox, oy} relative to pen position/baseline. */
export function glyph(m, c) {
  const G = (P.glyphs ??= new Map()), k = m.id + '\0' + c; let g = G.get(k); if (g) return g;
  if (c <= 32 || c === 0xa0) { g = { w: 0 }; G.set(k, g); return g; }
  if (!ctx) { const w = Math.max(1, m.ave - 1), h = Math.round(m.em * .6); g = { p: malloc(w * h), w, h, ox: 0, oy: -h }; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) u8[g.p + y * w + x] = c * (x + 3) * (y + 7) % 5 < 2 ? 255 : 0; G.set(k, g); return g; }
  ctx.font = m.css; const s = String.fromCharCode(c), t = ctx.measureText(s);
  const l = Math.ceil(t.actualBoundingBoxLeft) + 1, r = Math.ceil(t.actualBoundingBoxRight) + 1, a = Math.ceil(t.actualBoundingBoxAscent) + 1, d = Math.ceil(t.actualBoundingBoxDescent) + 1;
  const w = Math.max(1, Math.ceil((l + r) * m.sx)), h = Math.max(1, a + d), cv = ctx.canvas;
  if (cv.width < w || cv.height < h) { cv.width = Math.max(cv.width, w); cv.height = Math.max(cv.height, h); } ctx.font = m.css;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h); ctx.fillStyle = '#000'; ctx.setTransform(m.sx, 0, 0, 1, l * m.sx, a); ctx.fillText(s, 0, 0); ctx.setTransform(1, 0, 0, 1, 0, 0);
  const px = ctx.getImageData(0, 0, w, h).data, p = malloc(w * h); if (!p) return { w: 0 };
  for (let i = 0, q = p; i < w * h; i++) u8[q++] = Math.min(255, px[i * 4 + 3] * 1.12);
  g = { p, w, h, ox: -Math.round(l * m.sx), oy: -a }; G.set(k, g); return g;
}
