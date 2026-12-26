// COM between processes: class objects of server programs, proxies, and argument marshalling driven by type libraries.
// A value travels as plain JS data: read from the caller's memory, written into the server's, and back for [out] arguments.
import { K, P, T, DLLS, W, u8, r32, r16, w32, w16, malloc, mfree, api, createThread, wake, now, def, SP } from '../rt.js';
import { Com, IUnknown, guid, wguid, vcall, addref, relref, E_FAIL, E_NOINTERFACE, E_NOTIMPL, CLASS_E_NOTREG } from '../com.js';
import { Q, poke, runSent } from '../win.js'; import { samk } from './ole32.js'; import { expand } from './kernel32.js'; import { spawn } from '../boot.js';
import { UNK, DISP, regLib, plain, base, sizeOf } from './typelib.js';
const DEAD = 0x800706ba | 0, FACT = '00000001-0000-0000-c000-000000000046';
// ---- type codes: a VARTYPE, 1000+n for n plain bytes, {p} pointer, {i: iid} interface, {f: [[offset, code]], n} structure,
//      {a, n} array, {d, k} array counted by argument k, {r: k} interface whose IID is argument k, {sa} SAFEARRAY, {dp} DISPPARAMS ----
const SZ = { 2: 2, 5: 8, 6: 8, 7: 8, 11: 2, 12: 16, 14: 16, 16: 1, 17: 1, 18: 2, 20: 8, 21: 8 };
const size = c => typeof c === 'number' ? c >= 1000 ? c - 1000 : SZ[c] ?? 4 : c.f ? c.n : c.a !== undefined ? size(c.a) * c.n : c.dp ? 16 : 4;
const flat = c => typeof c === 'number' ? c !== 8 && c !== 12 && c !== 30 && c !== 31 : c.a !== undefined && flat(c.a);
const cstr = (p, w) => { let e = p; if (w) while (r16(e)) e += 2; else while (u8[e]) e++; return u8.slice(p, e + 1 + w); }, put = b => { const q = malloc(b.length || 1); u8.set(b, q); return q; };
function* rd(c, a, x) {
  if (flat(c)) return u8.slice(a, a + size(c));
  if (c === 12) { const t = r16(a), h = u8.slice(a, a + 16); if (t === 0x400c) return { h, by: yield* rd(12, r32(a + 8), x), c: 12 }; const e = t & 0x2000 ? { sa: 1 } : (t & 0xfff) === 8 ? 8 : (t & 0xfff) === 9 ? { i: DISP } : (t & 0xfff) === 13 ? { i: UNK } : (t & 0x4000) ? t & 0xfff : 0; return !e ? { h } : t & 0x4000 ? { h, by: yield* rd(e, r32(a + 8), x), c: e } : { h, v: yield* rd(e, a + 8, x), c: e }; }
  if (c.f) { const v = { h: u8.slice(a, a + c.n), v: [] }; for (const [o, k] of c.f) v.v.push(yield* rd(k, a + o, x)); return v; } if (c.a !== undefined) return yield* many(c.a, a, c.n, x);
  if (c.dp) { const n = r32(a + 8), m = r32(a + 12); return { v: yield* many(12, r32(a), n, x), nm: u8.slice(r32(a + 4), r32(a + 4) + 4 * m), n, m }; }
  const p = r32(a); if (!p) return null; if (c === 8) return u8.slice(p, p + r32(p - 4)); if (c === 30 || c === 31) return cstr(p, c - 30); if (c.i) return yield* exp(p, c.i); if (c.r !== undefined) return yield* exp(p, x.iid(c.r)); if (c.p !== undefined) return c.p.d !== undefined ? yield* many(c.p.d, p, x.n(c.p.k), x) : yield* rd(c.p, p, x);
  const n = r16(p), es = r32(p + 4), vt = r32(p - 4), dims = []; let k = 1; for (let i = n - 1; i >= 0; i--) { const e = r32(p + 16 + 8 * i); k *= e; dims.push([e, r32(p + 20 + 8 * i)]); } const e = vt === 8 || vt === 12 ? vt : vt === 9 ? { i: DISP } : vt === 13 ? { i: UNK } : 1000 + es; return { vt, es, dims, e, v: yield* many(e, r32(p + 12), k, x) };
}
function* many(c, a, n, x) { if (flat(c)) return u8.slice(a, a + n * size(c)); const v = []; for (let i = 0; i < n; i++) v.push(yield* rd(c, a + i * size(c), x)); return v; }
function* manyw(c, a, v) { if (flat(c)) u8.set(v, a); else for (let i = 0; i < v.length; i++) yield* wr(c, a + i * size(c), v[i]); }
const len = (c, v) => flat(c) ? v.length : v.length * size(c);
function* wr(c, a, v) {
  if (flat(c)) { u8.set(v, a); return; } if (c === 12) { u8.set(v.h, a); if (v.by !== undefined) { const q = malloc(16); yield* wr(v.c, q, v.by); w32(a + 8, q); } else if (v.c) yield* wr(v.c, a + 8, v.v); return; }
  if (c.f) { u8.set(v.h, a); for (let i = 0; i < c.f.length; i++) yield* wr(c.f[i][1], a + c.f[i][0], v.v[i]); return; } if (c.a !== undefined) return yield* manyw(c.a, a, v);
  if (c.dp) { const q = malloc(16 * v.n || 1); yield* manyw(12, q, v.v); w32(a, q); w32(a + 4, put(v.nm)); w32(a + 8, v.n); w32(a + 12, v.m); return; }
  if (v === null || v === undefined) { w32(a, 0); return; } if (c === 8) { const q = malloc(v.length + 6) + 4; w32(q - 4, v.length); u8.set(v, q); w16(q + v.length, 0); w32(a, q); } else if (c === 30 || c === 31) w32(a, put(v)); else if (c.i || c.r !== undefined) w32(a, yield* imp(v)); else if (c.p !== undefined) { const d = c.p.d, q = malloc(Math.max(1, d !== undefined ? len(d, v) : size(c.p))); if (d !== undefined) yield* manyw(d, q, v); else yield* wr(c.p, q, v); w32(a, q); } else { const p = samk(v.vt, v.dims, v.es); yield* manyw(v.e, r32(p + 12), v.v); w32(a, p); }
}
/** Release what a value in memory owns. x gives array counts. */
function* fr(c, a, x) {
  if (flat(c)) return; if (c === 12) { const t = r16(a); if (t & 0x4000) { const q = r32(a + 8); const e = (t & 0xfff) === 12 ? 12 : t & 0x2000 ? { sa: 1 } : (t & 0xfff) === 8 ? 8 : [9, 13].includes(t & 0xfff) ? { i: UNK } : 0; if (e) yield* fr(e, q, x); mfree(q); } else yield* K.vclear(a); w16(a, 0); return; } if (c.f) { for (const [o, k] of c.f) yield* fr(k, a + o, x); return; } if (c.a !== undefined) { for (let i = 0; i < c.n; i++) yield* fr(c.a, a + i * size(c.a), x); return; }
  if (c.dp) { for (let i = 0; i < r32(a + 8); i++) yield* fr(12, r32(a) + 16 * i, x); mfree(r32(a)); mfree(r32(a + 4)); return; } const p = r32(a); w32(a, 0); if (!p) return; if (c === 8) mfree(p - 4); else if (c === 30 || c === 31) mfree(p); else if (c.i || c.r !== undefined) yield* relref(p); else if (c.sa) yield* K.sadel(p); else { if (c.p.d !== undefined) { if (!flat(c.p.d)) for (let i = 0; i < x.n(c.p.k); i++) yield* fr(c.p.d, p + i * size(c.p.d), x); } else yield* fr(c.p, p, x); mfree(p); }
}
// ---- object references ----
/** The exporting side of an object: the thread it lives on and one held reference per interface used remotely. */
class Stub { constructor(id) { this.p = P; this.t = T; this.id = id; this.ifs = new Map(); this.n = 0; } drop() { if (--this.n > 0) return; this.p.stubs?.delete(this.id); const l = [...this.ifs.values(), this.id]; if (!this.p.dead) post(this, function* () { for (const q of l) yield* relref(q); }); } }
export function* exp(ptr, iid) { const o = P.com?.get(ptr); if (o instanceof Proxy_) { const s = o.s; s.n++; return { s, iid }; } const q = malloc(20); wguid(q, UNK); if ((yield vcall(ptr, 0, q, q + 16)) < 0) { mfree(q); return null; } const id = r32(q + 16), m = P.stubs ??= new Map(); let s = m.get(id); mfree(q); if (s) yield* relref(id); else m.set(id, s = new Stub(id)); s.n++; if (iid !== UNK && !s.ifs.has(iid)) { yield* addref(ptr); s.ifs.set(iid, ptr); } return { s, iid }; }
export function* imp({ s, iid }) { if (s.p === P) { const q = s.ifs.get(iid) ?? s.id; yield* addref(q); s.drop(); return q; } const m = P.prox ??= new Map(); let o = m.get(s); if (o) { s.n--; } else { o = new Proxy_(s); o.refs = 0; m.set(s, o); } const I = sig(iid); if (!I) { K.host.log(`[${P.name}] no marshalling information for interface {${iid}}`); if (!o.refs) { o.gone = true; o.free(); } return 0; } o.refs++; return o.as(I); }
class Proxy_ extends Com { constructor(s) { super(); this.s = s; } free() { P.prox.delete(this.s); this.s.drop(); } get ifs() { return [sig(UNK)]; } }
K.hooks.exit.push(p => { if (p.prox) for (const s of p.prox.keys()) s.drop(); for (const m of [K.classes, K.active]) if (m) for (const [g, e] of m) if (e.v.s.p === p) m.delete(g); });
function post(s, f) { const e = { call: f, w: {}, done: false }; if (s.t.dead || s.t.mta) createThread(s.p, function* () { try { yield* f(); } finally { e.done = true; wake(); } return 0; }); else { const q = Q(s.t); q.sent.push(e); poke(q); } return e; }
/** Run f in the server's apartment and wait, serving incoming calls meanwhile. */
function* invoke(s, f) { if (s.p.dead) return undefined; let r; const e = post(s, function* () { r = yield* f(); }), me = Q(); while (!e.done) { if (s.p.dead) return undefined; if (me.sent.length) { yield* runSent(me); continue; } yield { test: () => e.done || s.p.dead || me.sent.length || undefined, until: Infinity, to: -1 }; } return r; }
// ---- interface signatures: per method, its arguments as [code, 1 in | 2 out] ----
const G = { p: 1016 }, U4 = 19, i = (...a) => a.map(c => [c, 1]), o = c => [{ p: c }, 2], itf = (g, b, ...m) => [g, { b, m }], me = 1;
const BASIC = new Map([itf(UNK, null), itf(FACT, UNK, [...i({ i: UNK }, G), o({ r: 1 })], i(3)),
  itf(DISP, UNK, [o(U4)], [...i(U4, U4), o({ i: '00020401-0000-0000-c000-000000000046' })], [...i(G, { p: { d: 31, k: 2 } }, U4, U4), [{ p: { d: 3, k: 2 } }, 2]], [...i(3, G, U4, 18), [{ p: { dp: 1 } }, 1], o(12), o({ f: [[4, 8], [8, 8], [12, 8]], n: 32 }), o(U4)]),
  itf('00020404-0000-0000-c000-000000000046', UNK, [[U4, 1], [{ p: { d: 12, k: 0 } }, 2], o(U4)], i(U4), [], [o({ i: '00020404-0000-0000-c000-000000000046' })]), itf('00000100-0000-0000-c000-000000000046', UNK, [[U4, 1], [{ p: { d: { i: UNK }, k: 0 } }, 2], o(U4)], i(U4), [], [o({ i: '00000100-0000-0000-c000-000000000046' })]),
  itf('df0b3d60-548f-101b-8e65-08002b2bd119', UNK, i(G)), itf('6d5140c1-7436-11ce-8034-00aa006009fa', UNK, [...i(G, G), o({ r: 1 })]), itf('0000010c-0000-0000-c000-000000000046', UNK, [o(1016)]),
  itf('b196b284-bab4-101a-b69c-00aa00341d07', UNK, [o({ i: 'b196b285-bab4-101a-b69c-00aa00341d07' })], [...i(G), o({ i: 'b196b286-bab4-101a-b69c-00aa00341d07' })]), itf('b196b286-bab4-101a-b69c-00aa00341d07', UNK, [o(1016)], [o({ i: 'b196b284-bab4-101a-b69c-00aa00341d07' })], [...i({ i: UNK }), o(U4)], i(U4), [o({ i: 'b196b287-bab4-101a-b69c-00aa00341d07' })]),
]);
function code(L, t) { const [X, d, y] = plain(L, t); if (y) { if (y.kind === 3 || y.kind === 4) return { i: y.guid }; if (y.kind === 5) { const m = y.impls.find(m => m.fl & 1) ?? y.impls[0], r = m && plain(X, [29, m.ref])[2]; return { i: r?.guid ?? UNK }; } if (y.kind !== 1) return 1000 + y.size; const f = y.vars.map(v => [v.off, code(X, v.t)]).filter(([, c]) => !flat(c)); return f.length ? { f, n: y.size } : 1000 + y.size; } if (d === 9) return { i: DISP }; if (d === 13) return { i: UNK }; if (d === 24) return 19; if (typeof d === 'number') return d; if (d[0] === 27) return { sa: 1 }; if (d[0] === 28) return { a: code(X, d[1]), n: d[2].reduce((a, [n]) => a * n, 1) }; const c = code(X, d[1]); return c.i && !Array.isArray(plain(X, d[1])[1]) ? c : Array.isArray(plain(X, d[1])[1]) || !c.i ? plain(X, d[1])[2] && c.i ? c : { p: c } : { p: c }; }
/** Methods of an interface from its registered type library, in vtable order from slot 3. */
function fromLib(iid) {
  const k = K.reg.at(`HKCR\\Interface\\{${iid}}\\TypeLib`), g = k?.get('')?.d; let L = null, t = null; if (g) { const [a, b] = (k.get('Version')?.d ?? '').split('.').map(x => parseInt(x, 16)); L = regLib(g.replace(/[{}\0]/g, '').toLowerCase(), a >= 0 ? a : -1, b >= 0 ? b : -1); t = L?.types.find(t => t.guid === iid); }
  if (!t) for (const n of K.reg.at('HKCR\\TypeLib')?.keys.values() ?? []) { L = regLib(n.name.replace(/[{}]/g, '').toLowerCase()); if (t = L?.types.find(t => t.guid === iid)) break; } // its own proxy DLL, but some registered library describes it
  if (!t) return null; const m = []; let r = [L, t];
  while (r && r[1].guid !== UNK) { if (r[1].guid === DISP) { BASIC.get(DISP).m.forEach((x, i) => { m[i] ??= x; }); break; } for (const f of r[1].funcs) { const s = (f.ovft >> 2) - 3; if (s < 0) continue; const args = m[s] ??= []; if (args.length) continue; f.args.forEach((x, n) => { let c = code(r[0], x.t); const v = f.args.slice(0, n).findLastIndex(y => { const p = plain(r[0], y.t)[1]; return p[0] === 26 && plain(r[0], p[1])[2]?.name === 'GUID'; }); if (x.fl & 2 && x.t[0] === 26 && x.t[1][0] === 26 && x.t[1][1] === 24 && v >= 0) c = { p: { r: v } }; args.push([c, x.fl & 3 || 1]); }); } r = base(...r); }
  return { b: UNK, m };
}
function sig(iid) {
  const S = K.sigs ??= new Map(); if (S.has(iid)) return S.get(iid); const d = BASIC.get(iid) ?? fromLib(iid); if (!d) return null; const I = { name: iid, iid, m: [], base: null }; S.set(iid, I); const add = (n, c, f) => { const x = def(`{${iid.slice(0, 8)}}::${n}`, f, 4 * c, 'com'); x.n = c; I.m.push(x); };
  add('QueryInterface', 3, qi); add('AddRef', 1, a => ++P.com.get(a).refs); add('Release', 1, a => IUnknown.m[2].f(a)); [...d.m].forEach((a, n) => { a ??= []; let w = 1; const off = a.map(([c]) => { const o = 4 * w; w += size(c) + 3 >> 2; return o; }); add(n + 3, w, () => call(iid, n + 3, a, off, 4 * w)); }); return I;
}
function* qi(a, riid, pp) { const o = P.com.get(a), g = guid(riid), s = o.s; w32(pp, 0); if (g !== UNK) { if (!sig(g)) return E_NOINTERFACE; if (!s.ifs.has(g)) { const r = yield* invoke(s, function* () { const q = malloc(20); wguid(q, g); const r = yield vcall(s.id, 0, q, q + 16); if (r >= 0) { if (s.ifs.has(g)) yield* relref(r32(q + 16)); else s.ifs.set(g, r32(q + 16)); } mfree(q); return r; }); if (r === undefined) return DEAD; if (r < 0) return r; } } o.refs++; w32(pp, o.as(sig(g))); return 0; }
function* call(iid, n, args, off, bytes) {
  const f = SP + 4, s = P.com.get(r32(f)).s, x = { n: k => r32(f + off[k]), iid: k => guid(r32(f + off[k])) }, cnt = args.map((_, k) => r32(f + off[k])), ids = args.map(([c], k) => c.p === 1016 && r32(f + off[k]) ? guid(r32(f + off[k])) : null), v = [], there = args.map(([c], k) => c.p !== undefined && r32(f + off[k]) !== 0), y = { n: k => cnt[k], iid: k => ids[k] };
  for (let k = 0; k < args.length; k++) v.push(args[k][1] & 1 ? yield* rd(args[k][0], f + off[k], x) : null);
  const r = yield* invoke(s, function* () {
    const q = malloc(bytes), out = []; u8.fill(0, q, q + bytes); w32(q, s.ifs.get(iid) ?? s.id);
    for (let k = 0; k < args.length; k++) { const [c, io] = args[k]; if (io & 1) yield* wr(c, q + off[k], v[k]); else if (there[k]) { const m = c.p.d !== undefined ? cnt[c.p.k] * size(c.p.d) : size(c.p), z = malloc(m || 1); u8.fill(0, z, z + m); w32(q + off[k], z); } }
    const a = []; for (let k = 0; k < bytes; k += 4) a.push(r32(q + k)); const hr = yield [r32(r32(a[0]) + 4 * n), ...a];
    for (let k = 0; k < args.length; k++) { const [c, io] = args[k]; if (io & 2 && there[k]) out[k] = yield* rd(c, q + off[k], y); else if (c.p?.dp) { out[k] = []; for (let j = 0; j < v[k].n; j++) { const e = v[k].v[j]; if (e.by !== undefined) out[k][j] = yield* rd(e.c, r32(r32(r32(q + off[k])) + 16 * j + 8), y); } } yield* fr(c, q + off[k], y); }
    mfree(q); return { hr, out };
  });
  if (!r) { for (let k = 0; k < args.length; k++) if (args[k][1] & 2 && there[k] && args[k][0].p.d === undefined) u8.fill(0, cnt[k], cnt[k] + size(args[k][0].p)); return DEAD; }
  for (let k = 0; k < args.length; k++) { const [c, io] = args[k], w = r.out[k]; if (w === undefined) continue; if (c.p.dp) { for (let j = 0; j < w.length; j++) if (w[j] !== undefined) { const q = r32(r32(cnt[k]) + 16 * j + 8); yield* fr(v[k].v[j].c, q, y); yield* wr(v[k].v[j].c, q, w[j]); } } else if (c.p.d !== undefined) yield* manyw(c.p.d, cnt[k], w); else { if (io & 1) yield* fr(c.p, cnt[k], y); yield* wr(c.p, cnt[k], w); } }
  return r.hr;
}
// ---- class objects of server programs ----
/** Find or start the server of a class; returns its registration or null. */
function* server(g) {
  const C = K.classes ??= new Map(); if (C.has(g)) return C.get(g); const l = K.reg.at(`HKCR\\CLSID\\{${g}}\\LocalServer32`)?.get('')?.d; if (!l) return null;
  const p = spawn(null, expand(l.replace(/\0+$/, '')) + ' -Embedding', { parent: P }); if (typeof p === 'number') { K.host.log(`COM server ${l} did not start (${p})`); return null; } wake(); yield { test: () => C.has(g) || p.dead || undefined, until: now() + 120000, to: 0 }; return C.get(g) ?? null;
}
export const outside = g => K.classes?.has(g) || !!K.reg.at(`HKCR\\CLSID\\{${g}}\\LocalServer32`)?.get('')?.d;
/** Create an instance (or, with no iid2, fetch the class object) in another process. */
export function* activate(g, iid, pp, create) {
  const e = yield* server(g); w32(pp, 0); if (!e) return CLASS_E_NOTREG; const { s } = e.v, want = create ? iid : FACT; if (e.once) K.classes.delete(g); s.n++;
  const r = yield* invoke(s, function* () { const q = malloc(24); wguid(q, FACT); let r = yield vcall(s.id, 0, q, q + 16), v = null; if (r >= 0) { const f = r32(q + 16); if (create) { wguid(q, iid); r = yield vcall(f, 3, 0, q, q + 20); if (r >= 0) { v = yield* exp(r32(q + 20), iid); yield* relref(r32(q + 20)); } } else v = yield* exp(f, FACT); yield* relref(f); } mfree(q); return { r, v }; });
  s.n--; if (e.once) s.drop(); if (!r) return DEAD; if (r.r < 0) return r.r; if (!r.v) return E_FAIL; const o = yield* imp(r.v); w32(pp, o); return o ? 0 : E_NOINTERFACE;
}
let cookie = 0x100; const reg = (m, g, e) => { e.ck = ++cookie; m.set(g, e); wake(); return e.ck; }, revoke = (m, ck) => { if (m) for (const [g, e] of m) if (e.ck === ck) { m.delete(g); e.v.s.drop(); return 1; } return 0; };
api('ole32', {
  *CoRegisterClassObject(c, u, x, f, p) { const g = guid(c), l = P.clsreg ??= new Map(); yield* addref(u); let ck = ++cookie; if (x & 3 || f === 1) l.set(g, u); if (x & 4) ck = reg(K.classes ??= new Map(), g, { v: yield* exp(u, UNK), once: !(f & 3) }); (P.clsck ??= new Map()).set(ck, [g, u]); w32(p, ck); return 0; },
  *CoRevokeClassObject(ck) { revoke(K.classes, ck); const e = P.clsck?.get(ck); if (!e) return E_FAIL; P.clsck.delete(ck); if (P.clsreg.get(e[0]) === e[1]) P.clsreg.delete(e[0]); yield* relref(e[1]); return 0; },
  CoAddRefServerProcess() { return P.srv = (P.srv | 0) + 1; }, CoReleaseServerProcess() { return P.srv = Math.max(0, (P.srv | 0) - 1); },
  *CoLockObjectExternal(u, f, l) { if (f) yield* addref(u); else yield* relref(u); return 0; },
  CoInitializeEx(p, m) { if (T.coin && !!T.mta === !!(m & 2)) return 0x80010106 | 0; if (!(m & 2)) T.mta = true; T.coin = (T.coin | 0) + 1; return T.coin > 1 ? 1 : 0; }, CoInitialize(p) { return coin(2); }, OleInitialize(p) { return coin(2); }, CoUninitialize() { uncoin(); }, OleUninitialize() { uncoin(); },
});
function coin(m) { return DLLS.ole32.fns.get('CoInitializeEx').f(0, m); } function uncoin() { if (T.coin && !--T.coin) T.mta = false; }
api('oleaut32', { *RegisterActiveObject(u, c, f, p) { w32(p, reg(K.active ??= new Map(), guid(c), { v: yield* exp(u, UNK) })); return 0; }, RevokeActiveObject(ck, p) { return revoke(K.active, ck) ? 0 : E_FAIL; }, *GetActiveObject(c, r, q) { const e = K.active?.get(guid(c)); if (!e) { w32(q, 0); return 0x800401e3 | 0; } e.v.s.n++; w32(q, yield* imp({ ...e.v })); return 0; } });
