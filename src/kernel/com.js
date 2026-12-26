// COM objects implemented in JS: per-process vtables of API thunks, reference counting and QueryInterface.
import { K, P, u8, r32, r16, w32, w16, wn, malloc, mfree, def, thunk, dv } from './rt.js';
const hx = (v, n) => (v >>> 0).toString(16).padStart(n, '0');
export const guid = p => { let s = `${hx(r32(p), 8)}-${hx(r16(p + 4), 4)}-${hx(r16(p + 6), 4)}-`; for (let i = 8; i < 16; i++) s += hx(u8[p + i], 2) + (i === 9 ? '-' : ''); return s; };
export const wguid = (p, s) => { s = s.replace(/[{}]/g, ''); const h = s.replace(/-/g, ''); w32(p, parseInt(h.slice(0, 8), 16)); w16(p + 4, parseInt(h.slice(8, 12), 16)); w16(p + 6, parseInt(h.slice(12, 16), 16)); for (let i = 0; i < 8; i++) u8[p + 8 + i] = parseInt(h.substr(16 + 2 * i, 2), 16); return p; };
export const E_NOTIMPL = 0x80004001 | 0, E_NOINTERFACE = 0x80004002 | 0, E_FAIL = 0x80004005 | 0, E_POINTER = 0x80004003 | 0, E_INVALIDARG = 0x80070057 | 0, CLASS_E_NOTREG = 0x80040154 | 0, E_OUTOFMEMORY = 0x8007000e | 0;
/** Describe an interface. Layout lists methods in vtable order; "Name3" is an unimplemented method with 3
 *  arguments, "Name3=0" one that succeeds; bare names come from impl, called as f(object, ...args). */
export const ALL = [];
export function itf(name, base, iid, layout, impl = {}) {
  const m = base ? base.m.slice() : []; const I = { name, iid, m, base };
  for (const e of layout.trim().split(/\s+/).filter(Boolean)) {
    let [, n, c, r] = e.match(/^([A-Za-z_]\w*?)(\d+)?(?:=(-?\w+))?$/); if (c && impl[n + c]) { n += c; c = undefined; } const f = impl[n]; if (!f && c === undefined) throw new Error(`${name}.${n} missing`);
    const k = f ? f.length : +c + 1, v = r !== undefined ? Number(r) | 0 : E_NOTIMPL; const d = def(`${name}::${n}`, () => 0, k * 4, 'com'); d.n = k;
    d.f = !f ? () => { if (v === E_NOTIMPL && K.cfg.debug) K.host.log(`not implemented ${name}::${n}`); return v; } : k === 1 ? a => f(P.com.get(a)) : k === 2 ? (a, b) => f(P.com.get(a), b) : k === 3 ? (a, b, c_) => f(P.com.get(a), b, c_) : k === 4 ? (a, b, c_, d_) => f(P.com.get(a), b, c_, d_) : (a, ...r_) => f(P.com.get(a), ...r_);
    d.key = n; const i = m.findIndex(x => x.key === n); if (i >= 0) m[i] = d; else m.push(d);
  }
  ALL.push(I); return I;
}
export const IUnknown = itf('IUnknown', null, '00000000-0000-0000-c000-000000000046', 'QueryInterface AddRef Release', {
  QueryInterface(o, iid, pp) { if (!pp) return E_POINTER; const g = guid(iid), I = o.query(g); if (!I) { w32(pp, 0); if (globalThis.TRACEQI) console.error('no interface', g, o.constructor.name); return E_NOINTERFACE; } if (typeof I === 'number') { w32(pp, I); return 0; } o.refs++; w32(pp, o.as(I)); return 0; },
  AddRef(o) { return ++o.refs; }, Release(o) { if (!o) return 0; const n = --o.refs; const t = o.cont ?? o; return n <= 0 && !t.gone && !t.pins ? finish(t) : Math.max(0, n); },
});
function finish(o) { o.gone = true; const r = o.free(); const fin = () => { for (const p of o.ptrs.values()) { P.com.delete(p); mfree(p); } o.ptrs.clear(); }; if (r?.next) return (function* () { yield* r; fin(); return 0; })(); fin(); return 0; }
/** Internal references keep an object usable after the application has released it. */
export const pin = o => { if (o) o.pins = (o.pins | 0) + 1; return o; }, unpin = o => { if (o && !--o.pins && o.refs <= 0 && !o.gone) finish(o); };
export function vtable(I) { const t = P.vts ??= new Map(); let v = t.get(I); if (!v) { v = malloc(4 * I.m.length); I.m.forEach((d, i) => w32(v + 4 * i, thunk(d))); t.set(I, v); } return v; }
export class Com {
  constructor() { this.refs = 1; this.ptrs = new Map(); this.own = P; }
  /** Interfaces in priority order; override. */
  get ifs() { return []; }
  query(g) { if (g === IUnknown.iid) return this.ifs[0]; for (const I of this.ifs) for (let k = I; k && k !== IUnknown; k = k.base) if (k.iid === g || Array.isArray(k.iid) && k.iid.includes(g)) return I; return null; }
  as(I = this.ifs[0]) { let p = this.ptrs.get(I); if (!p) { p = malloc(16); w32(p, vtable(I)); (P.com ??= new Map()).set(p, this); this.ptrs.set(I, p); } return p; }
  get ptr() { return this.as(); }
  free() {}
}
export const O = p => p ? P.com?.get(p) ?? null : null;
export const vcall = (p, i, ...a) => [r32(r32(p) + 4 * i), p, ...a];
export const addref = function* (p) { if (p) { const o = O(p); if (o) o.refs++; else yield vcall(p, 1); } }, relref = function* (p) { if (p) { const o = O(p); if (o) { const r = IUnknown.m[2].f(p); if (r?.next) yield* r; } else yield vcall(p, 2); } };
/** Built-in class objects by CLSID: (iid, outer) -> Com */
export const CLSIDS = new Map();
