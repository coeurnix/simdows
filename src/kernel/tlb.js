// Type library files, both formats: MSFT (MIDL, Visual C++ 5 and later) and the older SLTG (mktyplib, Visual Basic).
// parse(bytes) -> { name, guid, lcid, major, minor, sys, flags, doc, types: [...] }. A type descriptor is a VT number,
// [26 pointer | 27 safearray, T], [28, T, dims] or [29, ref]; a ref is an index into `types` or { lib, major, minor, i | guid }.
const hex = (v, n) => (v >>> 0).toString(16).padStart(n, '0');
export const NOGUID = '00000000-0000-0000-0000-000000000000';
class Rd {
  constructor(b) { this.b = b; this.d = new DataView(b.buffer, b.byteOffset, b.length); }
  u8(o) { return this.b[o]; } u16(o) { return this.d.getUint16(o, true); } i32(o) { return this.d.getInt32(o, true); } u32(o) { return this.d.getUint32(o, true); }
  guid(o) { let s = `${hex(this.u32(o), 8)}-${hex(this.u16(o + 4), 4)}-${hex(this.u16(o + 6), 4)}-`; for (let i = 8; i < 16; i++) s += hex(this.b[o + i], 2) + (i === 9 ? '-' : ''); return s; }
  str(o, n) { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(this.b[o + i]); return s; }
  sz(o) { let e = o; while (this.b[e]) e++; return this.str(o, e - o); }
}
export function parse(b) { const r = new Rd(b), m = r.str(0, 4); if (m === 'MSFT') return msft(r); if (m === 'SLTG') return sltg(r); throw new Error('Not a type library'); }
/** Libraries refer to others by GUID and version, or by a file path string. */
const extern = s => { const m = /\{?([0-9a-f-]{36})\}?#([0-9a-f]+)\.([0-9a-f]+)#/i.exec(s); return m ? { lib: m[1].toLowerCase(), major: parseInt(m[2], 16), minor: parseInt(m[3], 16) } : { lib: null }; };

function msft(r) {
  const n = r.i32(0x20), seg0 = 0x54 + (r.u32(0x14) & 0x100 ? 4 : 0), S = i => r.i32(seg0 + 4 * n + 16 * i), [TI, IMP, FILE, REF, , GUIDS, , NAME, STR, TD, ARR, CD] = Array.from({ length: 12 }, (_, i) => S(i));
  const name = o => o < 0 ? '' : r.str(NAME + o + 12, r.u8(NAME + o + 8)), str = o => o < 0 ? '' : r.str(STR + o + 2, r.u16(STR + o)), guid = o => o < 0 ? NOGUID : r.guid(GUIDS + o);
  const con = x => { if (x < 0) { const vt = x >> 26 & 31, v = x << 6 >> 6; return { vt, v: vt === 11 ? v & 0xffff : v }; } const vt = r.u16(CD + x); return { vt, v: vt === 8 ? 0 : r.i32(CD + x + 2) }; };
  const ref = h => { if (h === -1) return null; if (!(h & 1)) return h / 0x64 | 0; const p = IMP + (h & ~3), f = FILE + r.i32(p + 4), v = r.u32(f + 8), x = { lib: guid(r.i32(f)), major: v & 0xffff, minor: v >>> 16 }; if (r.i32(p) & 0x10000) x.guid = guid(r.i32(p + 8)); else x.i = r.i32(p + 8); return x; };
  const type = t => { if (t < 0) return t & 0xfff; const o = TD + t, vt = r.u16(o) & 0xfff; if (vt === 26 || vt === 27) return [vt, r.i32(o + 4) < 0 ? r.i32(o + 4) & 0xfff : type(r.i32(o + 4))]; if (vt === 28) { const a = ARR + r.i32(o + 4), d = []; for (let i = 0; i < r.u16(a + 4); i++) d.push([r.u32(a + 8 + 8 * i), r.i32(a + 12 + 8 * i)]); return [28, type(r.i32(a)), d]; } if (vt === 29) return [29, ref(r.i32(o + 4))]; return vt; };
  const types = []; for (let i = 0; i < n; i++) {
    const p = TI + i * 0x64, k = r.u32(p), ver = r.u32(p + 0x38), nf = r.u16(p + 0x18), nv = r.u16(p + 0x1a), t = { name: name(r.i32(p + 0x34)), kind: k & 15, align: k >> 11 & 31, guid: guid(r.i32(p + 0x2c)), flags: r.u32(p + 0x30), major: ver & 0xffff, minor: ver >>> 16, doc: str(r.i32(p + 0x3c)), help: r.u32(p + 0x44), vft: r.u16(p + 0x4e), size: r.i32(p + 0x50), funcs: [], vars: [], impls: [] }, d1 = r.i32(p + 0x54), ni = r.u16(p + 0x4c);
    if (t.kind === 6) t.alias = type(d1); else if (t.kind === 5) for (let o = d1; o >= 0; o = r.i32(REF + o + 12)) t.impls.push({ ref: ref(r.i32(REF + o)), fl: r.i32(REF + o + 4) }); else if (ni && d1 !== -1) t.impls.push({ ref: ref(d1), fl: 0 });
    let o = r.i32(p + 4); if (nf + nv && o >= 0) { const end = o + 4 + r.i32(o), id = j => r.i32(end + 4 * j), nm = j => name(r.i32(end + 4 * (nf + nv + j))); o += 4;
      for (let j = 0; j < nf; j++) { const len = r.u16(o), K = r.u32(o + 16), na = r.u16(o + 20), a0 = o + len - 12 * na, f = { name: nm(j), id: id(j), kind: K & 7, inv: K >> 3 & 15, cc: K >> 8 & 15, opt: r.u16(o + 22) << 16 >> 16, ovft: r.u16(o + 12) & ~1, fl: r.u32(o + 8), ret: type(r.i32(o + 4)), args: [] }; for (let a = 0; a < na; a++) f.args.push({ t: type(r.i32(a0 + 12 * a)), name: name(r.i32(a0 + 12 * a + 4)), fl: r.u32(a0 + 12 * a + 8), ...(K & 0x1000 && r.u32(a0 + 12 * a + 8) & 0x20 ? { def: con(r.i32(a0 - 4 * na + 4 * a)).v } : {}) }); if (len - 12 * na > 28) f.help = r.u32(o + 24); t.funcs.push(f); o += len; }
      for (let j = 0; j < nv; j++) { const len = r.u16(o), v = { name: nm(nf + j), id: id(nf + j), t: type(r.i32(o + 4)), fl: r.u32(o + 8), kind: r.u16(o + 12) & 7 }, x = r.i32(o + 16); if (v.kind === 2) v.val = con(x); else v.off = x; t.vars.push(v); o += len; } }
    types.push(t);
  }
  const ver = r.u32(0x18); return { name: name(r.i32(0x38)), guid: guid(r.i32(8)), lcid: r.u32(0xc), major: ver & 0xffff, minor: ver >>> 16, sys: r.u32(0x14) & 15, flags: r.u32(0x1c), doc: str(r.i32(0x24)), types };
}

function sltg(r) {
  // Block table, then the block names, then the blocks in chain order; the last one describes the library.
  const n = r.u16(4) - 1, E = i => 0x24 + 8 * i, names = E(n), at = new Map(); let p = names; for (let i = 0; i < n; i++) p = Math.max(p, names + r.u16(E(i) + 4)); while (r.u8(p)) p++; p += 10;
  let last = p; for (let i = r.u16(10); i; i = r.u16(E(i - 1) + 6)) { at.set(r.sz(names + r.u16(E(i - 1) + 4)), p); last = p; p += r.u32(E(i - 1)); }
  let o = last + 4; const s = () => { const l = r.u16(o); o += 2; if (l === 0xffff) return ''; const x = r.str(o, l); o += l; return x; };
  const nm0 = r.u16(o); o += 2; if (r.u16(o) === 0xffff) o += 2; const lib = { doc: s() }; s(); lib.sys = r.u16(o + 4); lib.lcid = 0; lib.flags = r.u16(o + 12); lib.major = r.u16(o + 14); lib.minor = r.u16(o + 16); lib.guid = r.guid(o + 18); o += 34;
  const entry = q => { const l = r.u16(q); return l > 0 && l < 64 && at.has(r.str(q + 2, l)); }; while (o < p && !entry(o)) o += 2;
  const heads = []; while (o < p && entry(o)) { const h = { block: at.get(s()) }; s(); s(); h.nm = r.u16(o); o += 2; s(); s(); h.help = r.u32(o); h.guid = r.guid(o + 6); h.kind = r.u16(o + 22); o += 24; heads.push(h); }
  // Names: a table of hash heads (marker, 1, size 0x200), then marker, 1, size and the names, each after an 8-byte header.
  let nb = o; while (!(r.u16(nb) === 0xffff && r.u8(nb + 2) === 1 && r.u32(nb + 3) === 0x200)) nb++; nb += 7 + 0x200 + 2 + 15; const name = q => q === 0xffff ? '' : r.sz(nb + q); lib.name = name(nm0);
  lib.types = heads.map(h => {
    const b = h.block, M = b + r.u32(b + 10) + 9, refs = [], h0 = r.u32(b + 2); if (h0 !== 0xffffffff) { let q = b + h0 + 68; const c = r.u32(q) / 8; q += 4 + 8 * c + 7; for (let i = 0; i < c; i++) { const x = r.str(q + 2, r.u16(q)), m = /\\R([0-9a-f]+)\*#([0-9a-f]+)/i.exec(x), l = parseInt(m?.[1] ?? 'ffff', 16), k = parseInt(m?.[2] ?? '0', 16); refs.push(l === 0xffff ? k : { ...extern(name(l)), i: k }); q += 2 + r.u16(q); } }
    const type = q => { const w = r.u16(q), vt = w & 63; let t = vt; if (vt === 26 || vt === 27) t = [vt, type(q + 2 * vt - 50)]; else if (vt === 29) t = [29, refs[r.u16(q + 2) >> 2] ?? null]; else if (vt === 28) { const a = M + r.u16(q + 2), d = []; for (let i = 0; i < r.u16(a); i++) d.push([r.u32(a + 16 + 8 * i), r.i32(a + 20 + 8 * i)]); t = [28, type(q + 4), d]; } return (w & 0xe00) === 0xe00 ? [26, t] : t; }, T = M + r.u32(b + r.u32(b + 10) + 5), W = i => r.u16(T + 2 * i);
    const t = { name: name(h.nm), kind: h.kind, align: W(17), guid: h.guid, flags: r.u16(b + 0x1a) >> 3 | (r.u8(b + 0x1c) & 0xfd) << 13, major: r.u16(b + 0x12), minor: r.u16(b + 0x14), doc: '', help: h.help, size: W(16), vft: W(20), funcs: [], vars: [], impls: [] }; if (h.kind === 6) { t.alias = type(M); return t; }
    let q = M; for (let c = W(2); c > 0; c--) { t.impls.push({ ref: refs[r.u16(q + 20) >> 2] ?? null, fl: r.u8(q + 1) >> 0 & 15 }); const x = r.u16(q + 2); q = x === 0xffff ? q + 22 : M + x; } const nf = W(0), nv = W(1);
    for (let i = 0; i < nf; i++) {
      const k = r.u8(q + 1), c = r.u8(q + 16), f = { name: name(r.u16(q + 4)), id: r.i32(q + 6), kind: r.u8(q) & 0x80 ? 4 : 1, inv: k >> 4 || 1, cc: c & 7, opt: r.u8(q + 17) >> 1 & 63, ovft: r.u16(q + 20) > 0xfff0 ? 0 : r.u16(q + 20) & ~1, fl: 0, ret: r.u8(q + 17) & 128 ? type(q + 18) : type(M + r.u16(q + 18)), args: [] }; let a = M + r.u16(q + 14);
      for (let j = c >> 3; j > 0; j--) { const v = r.u16(a), z = v & 1 ? a + 2 : M + r.u16(a + 2), w = r.u16(z); a += 4; f.args.push({ name: name(v & ~1), t: type(z), fl: (w & 0x8000 ? 3 : w & 0x4000 ? 2 : 1) | (w & 0x80 ? 8 : 0) }); } t.funcs.push(f); q = M + r.u16(q + 2); if (q === M + 0xffff) break;
    }
    for (let i = 0; i < nv && r.u8(q) === 10; i++) { const f = r.u8(q + 1), w = r.u16(q + 8), v = { name: name(r.u16(q + 4)), id: r.i32(q + 10), t: f & 2 ? type(q + 8) : type(M + w), fl: 0, kind: 0, off: r.u16(q + 6) }; if (f & 16) { v.kind = 2; v.val = { vt: 3, v: f & 4 ? v.off << 16 >> 16 : r.i32(M + v.off) }; } t.vars.push(v); const x = r.u16(q + 2); if (x === 0xffff) break; q = M + x; }
    return t;
  }); return lib;
}
