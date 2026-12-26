// The standard OLE font and picture objects (StdFont, StdPicture): IFont, IPicture, their IDispatch forms and IPersistStream.
import { K, P, DLLS, W, u8, r32, r16, w32, w16, w64, malloc, mfree } from '../rt.js';
import { itf, IUnknown, Com, CLSIDS, O, guid, wguid, vcall, E_NOTIMPL, E_FAIL, E_NOINTERFACE } from '../com.js';
import { mkfont, G, del, blit } from './gdi32.js'; import * as ico from '../icons.js';
import { bstr, bs, vget, vset, decodeImage, toBmp } from './ole32.js';
const HM = 2540 / 96, unhm = v => Math.round(v / HM), gdi = (n, ...a) => DLLS.gdi32.fns.get(n).f(...a);
export function* sread(s, n) { const o = O(s); if (o?.d) { const b = o.d.bytes().slice(o.pos, o.pos + n); o.pos += b.length; return b; } const q = malloc(n + 4); w32(q + n, 0); yield vcall(s, 3, q, n, q + n); const b = u8.slice(q, q + r32(q + n)); mfree(q); return b; }
export function* swrite(s, b) { const q = malloc(b.length + 4); u8.set(b, q); const r = yield vcall(s, 4, q, b.length, 0); mfree(q); return r; }
const nameOf = (o, s) => { s = s.toLowerCase(); for (const id in o.props) if (o.props[id][0].toLowerCase() === s) return +id; return -1; };
/** Properties as {dispid: [name, VARIANT type, getter, setter]}. */
const IDispatch = itf('IDispatch', IUnknown, '00020400-0000-0000-c000-000000000046', 'GetTypeInfoCount GetTypeInfo3 GetIDsOfNames Invoke', {
  GetTypeInfoCount(o, p) { w32(p, 0); return 0; },
  GetIDsOfNames(o, r, names, n, l, ids) { let e = 0; for (let i = 0; i < n; i++) { const d = i ? -1 : nameOf(o, W.s(r32(names))); w32(ids + 4 * i, d); if (d < 0) e = 0x80020006 | 0; } return e; },
  Invoke(o, id, r, l, fl, dp, res, ex, err) {
    const d = o.props[id]; if (!d) return 0x80020003 | 0; const [, t, get, set] = d;
    if (fl & 12) { if (!set) return 0x80020003 | 0; if (r32(dp + 8) < 1) return 0x8002000e | 0; const v = vget(r32(dp)); set(o, t === 8 ? String(v ?? '') : Number(v)); o.h &&= o.keep ? o.h : 0; return 0; }
    if (res) { w32(res, 0); return vset(res, t, get(o)); } return 0;
  } });
const persist = (name, load, save) => itf(name, itf('IPersist', IUnknown, '0000010c-0000-0000-c000-000000000046', 'GetClassID', { GetClassID(o, p) { wguid(p, o.clsid); return 0; } }), ['00000109-0000-0000-c000-000000000046', '7fd52380-4e07-101b-ae2d-08002b2ec713'], 'IsDirty0=1 Load Save GetSizeMax InitNew0=0', {
  *Load(o, s) { return yield* load(o, s); }, *Save(o, s, c) { return yield* swrite(s, save(o)); }, GetSizeMax(o, p) { w64(p, BigInt(save(o).length)); return 0; } });
// ---- fonts ----
const FONT = { 0: ['Name', 8, o => o.n, (o, v) => { o.n = v; }], 2: ['Size', 6, o => o.z, (o, v) => { o.z = v; }], 3: ['Bold', 11, o => o.w > 550, (o, v) => { o.w = v ? 700 : 400; }], 4: ['Italic', 11, o => !!o.i, (o, v) => { o.i = v ? 1 : 0; }], 5: ['Underline', 11, o => !!o.u, (o, v) => { o.u = v ? 1 : 0; }], 6: ['Strikethrough', 11, o => !!o.s, (o, v) => { o.s = v ? 1 : 0; }], 7: ['Weight', 2, o => o.w, (o, v) => { o.w = v; }], 8: ['Charset', 2, o => o.c, (o, v) => { o.c = v & 255; }] };
const flag = k => [(o, p) => { w32(p, k === 'w' ? o.w > 550 ? 1 : 0 : o[k]); return 0; }, (o, v) => { if (k === 'w') o.w = v ? 700 : 400; else o[k] = v ? 1 : 0; o.h = 0; return 0; }], [gB, pB] = flag('w'), [gI, pI] = flag('i'), [gU, pU] = flag('u'), [gS, pS] = flag('s');
const same = (a, b) => ['n', 'z', 'w', 'i', 'u', 's', 'c'].every(k => a[k] === b[k]);
const hfont = o => o.h ||= mkfont(o.n, -Math.round(o.z * 96 / 72), o.w, { italic: o.i, underline: o.u, strike: o.s, cs: o.c }).h;
const IFont = itf('IFont', IUnknown, 'bef6e002-a874-101a-8bba-00aa00300cab', 'get_Name put_Name get_Size put_Size get_Bold put_Bold get_Italic put_Italic get_Underline put_Underline get_Strikethrough put_Strikethrough get_Weight put_Weight get_Charset put_Charset get_hFont Clone IsEqual SetRatio2=0 QueryTextMetrics AddRefHfont1=0 ReleaseHfont1=0 SetHdc1=0', {
  get_Name(o, p) { w32(p, bstr(o.n)); return 0; }, put_Name(o, p) { o.n = bs(p); o.h = 0; return 0; }, get_Size(o, p) { w64(p, BigInt(Math.round(o.z * 1e4))); return 0; }, put_Size(o, l, h) { o.z = (l >>> 0) / 1e4; o.h = 0; return 0; }, get_Bold: gB, put_Bold: pB, get_Italic: gI, put_Italic: pI, get_Underline: gU, put_Underline: pU, get_Strikethrough: gS, put_Strikethrough: pS,
  get_Weight(o, p) { w16(p, o.w); return 0; }, put_Weight(o, v) { o.w = v & 0xffff; o.h = 0; return 0; }, get_Charset(o, p) { w16(p, o.c); return 0; }, put_Charset(o, v) { o.c = v & 255; o.h = 0; return 0; }, get_hFont(o, p) { w32(p, hfont(o)); return 0; },
  Clone(o, p) { w32(p, new FontObj(o.n, o.z, o.w, o.i, o.u, o.s, o.c).ptr); return 0; }, IsEqual(o, q) { const x = O(q); return x && same(o, x) ? 0 : 1; },
  QueryTextMetrics(o, p) { const d = gdi('CreateCompatibleDC', 0), f = gdi('SelectObject', d, hfont(o)); gdi('GetTextMetricsW', d, p); gdi('SelectObject', d, f); gdi('DeleteDC', d); return 0; } });
const IFontDisp = itf('IFontDisp', IDispatch, 'bef6e003-a874-101a-8bba-00aa00300cab', '');
const IFontPS = persist('IFontPersist', function* (o, s) { const b = yield* sread(s, 11); if (b.length < 11) return E_FAIL; const d = new DataView(b.buffer); o.c = d.getUint16(1, true) & 255; o.i = b[3] >> 1 & 1; o.u = b[3] >> 2 & 1; o.s = b[3] >> 3 & 1; o.w = d.getUint16(4, true); o.z = d.getUint32(6, true) / 1e4; o.n = String.fromCharCode(...yield* sread(s, b[10])); o.h = 0; return 0; },
  o => { const b = new Uint8Array(11 + o.n.length), d = new DataView(b.buffer); b[0] = 1; d.setUint16(1, o.c, true); b[3] = o.i << 1 | o.u << 2 | o.s << 3; d.setUint16(4, o.w, true); d.setUint32(6, Math.round(o.z * 1e4), true); b[10] = o.n.length; for (let i = 0; i < o.n.length; i++) b[11 + i] = o.n.charCodeAt(i); return b; });
export class FontObj extends Com {
  constructor(n = 'MS Sans Serif', z = 8.25, w = 400, i, u, s, c = 0) { super(); Object.assign(this, { n, z, w: w || 400, i: i ? 1 : 0, u: u ? 1 : 0, s: s ? 1 : 0, c, h: 0 }); }
  get props() { return FONT; } get clsid() { return '0be35203-8f91-11ce-9de3-00aa004bb851'; } get ifs() { return [IFont, IFontDisp, IFontPS]; }
}
CLSIDS.set('0be35203-8f91-11ce-9de3-00aa004bb851', () => new FontObj());
// ---- pictures ----
const PIC = { 0: ['Handle', 3, o => o.h], 2: ['hPal', 3, () => 0], 3: ['Type', 2, o => o.t], 4: ['Width', 3, o => Math.round(o.size[0] * HM)], 5: ['Height', 3, o => Math.round(o.size[1] * HM)] };
const IPicture = itf('IPicture', IUnknown, '7bf80980-bf32-101a-8bbb-00aa00300cab', 'GetHandle GetHPal GetType GetWidth GetHeight Render SetHPal1=0 GetCurDC SelectPicture GetKeepOriginalFormat PutKeepOriginalFormat1=0 PictureChanged0=0 SaveAsFile GetAttributes', {
  GetHandle(o, p) { w32(p, o.h); return 0; }, GetHPal(o, p) { w32(p, 0); return 0; }, GetType(o, p) { w16(p, o.t); return 0; }, GetWidth(o, p) { w32(p, Math.round(o.size[0] * HM)); return 0; }, GetHeight(o, p) { w32(p, Math.round(o.size[1] * HM)); return 0; },
  Render(o, d, x, y, w, h, sx, sy, sw, sh, r) { const dc = G(d); if (!dc) return E_FAIL; const [W_, H_] = o.size; if (o.t === 1) { const b = G(o.h), px = unhm(sx), pw = unhm(sw) || W_, ph = Math.abs(unhm(sh)) || H_, py = sh < 0 ? H_ - unhm(sy) : unhm(sy); blit(dc, dc.X(x), dc.Y(y), w, h, b.s, px, Math.max(0, py), pw, ph); } else if (o.t === 3) K.drawicon(dc, dc.X(x), dc.Y(y), K.icon(o.h), w, h); return 0; },
  GetCurDC(o, p) { w32(p, 0); return 0; }, SelectPicture(o, d, a, b) { return E_FAIL; }, GetKeepOriginalFormat(o, p) { w32(p, 1); return 0; }, *SaveAsFile(o, s, mem, n) { const b = picbytes(o); if (!b) return E_FAIL; if (n) w32(n, b.length); return yield* swrite(s, b); }, GetAttributes(o, p) { w32(p, o.t === 3 ? 2 : 0); return 0; } });
const IPictureDisp = itf('IPictureDisp', IDispatch, '7bf80981-bf32-101a-8bbb-00aa00300cab', '');
const IPicturePS = persist('IPicturePersist', function* (o, s) { const b = yield* sread(s, 8); if (b.length < 8) return E_FAIL; const n = new DataView(b.buffer).getUint32(4, true); if (!n) { o.t = 0; o.h = 0; return 0; } const r = yield* decode(yield* sread(s, n)); if (typeof r === 'number') return r; o.t = r.t; o.h = r.h; o.src = r.src; return 0; },
  o => { const b = picbytes(o) ?? new Uint8Array(0), q = new Uint8Array(8 + b.length); q.set([0x6c, 0x74]); new DataView(q.buffer).setUint32(4, b.length, true); q.set(b, 8); return q; });
/** The file a picture was read from, or a bitmap file made from its pixels. */
export function picbytes(o) {
  if (o.src || o.t !== 1) return o.src ?? null; const s = G(o.h)?.s; if (!s) return null;
  const L = s.w * 3 + 3 & ~3, h = malloc(40 + L * s.h), dc = gdi('CreateCompatibleDC', 0); u8.fill(0, h, h + 40); w32(h, 40); w32(h + 4, s.w); w32(h + 8, s.h); w16(h + 12, 1); w16(h + 14, 24); gdi('GetDIBits', dc, o.h, 0, s.h, h + 40, h, 0); gdi('DeleteDC', dc);
  const b = new Uint8Array(54 + L * s.h), d = new DataView(b.buffer); b.set([0x42, 0x4d]); d.setUint32(2, b.length, true); d.setUint32(10, 54, true); b.set(u8.subarray(h, h + 40 + L * s.h), 14); mfree(h); return b;
}
export class Picture extends Com {
  constructor(t = 0, h = 0, src = null) { super(); this.t = t; this.h = h; this.src = src; this.keep = 1; }
  get size() { if (this.t === 1) { const s = G(this.h)?.s; return s ? [s.w, s.h] : [0, 0]; } const i = this.h && K.icon(this.h); return i ? [i.w, i.h] : [0, 0]; }
  get props() { return PIC; } get clsid() { return '0be35204-8f91-11ce-9de3-00aa004bb851'; } get ifs() { return [IPicture, IPictureDisp, IPicturePS]; } free() { if (this.t === 1) { const o = G(this.h); if (o) del(o); } }
}
CLSIDS.set('0be35204-8f91-11ce-9de3-00aa004bb851', () => new Picture());
function* decode(b) {
  if (b[0] === 0x6c && b[1] === 0x74) b = b.slice(8);
  if (b[0] === 0 && (b[2] === 1 || b[2] === 2)) { const p = malloc(b.length); u8.set(b, p); const d = ico.decode(p + r32(p + 18), 0, false); mfree(p); return d ? { t: 3, h: new ico.Icon(d.w, d.h, d.px).h_, src: b } : E_FAIL; }
  const i = yield* decodeImage(b); return i ? { t: 1, h: i.bmp ?? toBmp(i), src: b } : 0x800a01e1 | 0;
}
/** Hand out a new object through the interface asked for. */
export const give = (o, iid, pp) => { const I = iid ? o.query(guid(iid)) : o.ifs[0]; if (!I) { w32(pp, 0); return E_NOINTERFACE; } w32(pp, o.as(I)); return 0; };
export function* loadpic(b, pp, iid = 0) { w32(pp, 0); const r = yield* decode(b); return typeof r === 'number' ? r : give(new Picture(r.t, r.h, r.src), iid, pp); }
