// PE32 loader, module list, export resolution and resources.
import * as rt from './rt.js';
import { OFFS, CODE } from './fast.js';
import { P, T, K, R, u8, u16, u32, s32, r32, r16, w32, w16, rs, rsn, rwn, wn, A, W, DLLS, thunk, missing, Fatal, api, malloc, teb } from './rt.js';

export class PE {
  /** Parse headers of raw file bytes. */
  constructor(b) {
    this.b = b; const d = this.d = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const pe = b.length > 0x40 && d.getUint16(0, true) === 0x5a4d ? d.getUint32(0x3c, true) : 0;
    this.ok = !!pe && pe + 0xf8 < b.length && d.getUint32(pe, true) === 0x4550;
    if (!this.ok) { this.why = b[0] === 0x4d && b[1] === 0x5a ? 'This is a 16-bit MS-DOS or Windows 3.x program; only 32-bit Windows programs are supported.' : 'This is not a valid Win32 application.'; return; }
    this.pe = pe; this.machine = d.getUint16(pe + 4, true); this.chars = d.getUint16(pe + 22, true);
    const o = this.opt = pe + 24; const g = x => d.getUint32(o + x, true);
    if (this.machine !== 0x14c || d.getUint16(o, true) !== 0x10b) { this.ok = false; this.why = 'This program was built for a different processor (for example 64-bit); only 32-bit x86 programs are supported.'; return; }
    this.entry = g(16); this.base = g(28); this.size = g(56) + 4095 & ~4095; this.hdr = g(60); this.sub = d.getUint16(o + 68, true); this.stack = g(72); this.ndir = g(92);
    this.dir = i => i < this.ndir && i < 16 && g(96 + i * 8) < this.size ? [g(96 + i * 8), g(100 + i * 8)] : [0, 0];
    const n = d.getUint16(pe + 6, true), so = o + d.getUint16(pe + 20, true);
    this.sec = [];
    for (let i = 0; i < n; i++) { const q = so + i * 40, h = x => d.getUint32(q + x, true); this.sec.push({ name: String.fromCharCode(...b.subarray(q, q + 8)).replace(/\0+$/, ''), vs: h(8), va: h(12), rs: h(16), ro: h(20), ch: h(36) }); }
    // Everything the loader later walks must lie inside the image.
    if (n > 96 || so + n * 40 > b.length || this.size <= 0 || this.size > 0x60000000 || this.base & 0xffff || this.hdr > this.size || this.sec.some(s => s.va >= this.size || s.va + s.vs > this.size + 4095 || s.va + s.rs < s.va || s.ro > b.length && s.rs)) { this.ok = false; this.why = 'This program file is damaged.'; return; }
    this.dotnet = this.dir(14)[0] !== 0;
  }
}
const prot = c => c & 0x20000000 ? c & 0x80000000 ? 0x40 : 0x20 : c & 0x80000000 ? 4 : 2;
/** Map an image into the current process and apply relocations. */
export function map(pe, fixed) {
  const vm = P.vm;
  let base = vm.alloc(pe.base, pe.size, 4, 'image');
  if (!base) { /* a file that is not marked as stripped simply has nothing to adjust, such as one with resources only */ if (pe.chars & 1 && (!pe.dir(5)[0] || fixed)) throw new Fatal(`Image base 0x${pe.base.toString(16)} is unavailable and the file has no relocations.`); base = vm.alloc(0, pe.size, 4, 'image'); if (!base) throw new Fatal('Not enough memory to load image.'); }
  u8.set(pe.b.subarray(0, Math.min(pe.hdr, pe.b.length)), base);
  for (const s of pe.sec) { const n = Math.min(s.rs, (s.vs || s.rs) + 4095 & ~4095, pe.b.length - s.ro, pe.size - s.va); if (n > 0) u8.set(pe.b.subarray(s.ro, s.ro + n), base + s.va); }
  const delta = base - pe.base, [ra, rn] = pe.dir(5);
  if (delta && ra) {
    // Some old MinGW files hold the whole table twice; a repeated block must not be applied again.
    const seen = new Map();
    for (let p = base + ra, e = Math.min(p + rn, base + pe.size); p < e;) {
      const pg = base + r32(p), sz = r32(p + 4); if (sz < 8) break;
      const was = seen.get(pg); seen.set(pg, p);
      if (was && r32(was + 4) === sz && u8.subarray(p, p + sz).every((x, i) => x === u8[was + i])) { p += sz; continue; }
      for (let q = p + 8; q < p + sz; q += 2) { const v = r16(q), a = pg + (v & 0xfff); if (v >> 12 === 3) w32(a, r32(a) + delta); }
      p += sz;
    }
  }
  w32(base + pe.opt + 28, base);
  return base;
}
function seal(pe, base) { for (const s of pe.sec) { const n = Math.min(Math.max(s.vs, s.rs), pe.size - s.va); if (n > 0) { P.vm.flags(base + s.va, n, prot(s.ch)); const r = P.vm.find(base); r.sub ??= new Map(); for (let q = base + s.va >>> 12; q <= base + s.va + n - 1 >>> 12; q++) r.sub.set(q, prot(s.ch)); } } }

const base = n => n.replace(/^.*[\\/]/, '').toLowerCase();
const VC = /^(msvcr(t|\d+)d?|ucrtbase|api-ms-win-crt-.*|crtdll)$/;
export const canon = n => { n = base(n).replace(/\.(dll|drv|exe|ocx|cpl)$/, ''); return VC.test(n) && n !== "msvcp60" ? 'msvcrt' : n; };
export function findMod(name) {
  const n = base(name), full = /[\\/]/.test(name) ? P.vfsabs(/\.[^.\\/]*$/.test(name) ? name : name + '.dll').toLowerCase() : null;
  return P.mods.find(m => full ? m.path.toLowerCase() === full : m.file === n || m.file === n + '.dll' || m.lib && m.lib.name === canon(n) && !NATIVE.test(n));
}
export const modAt = h => P.mods.find(m => m.base === (h & ~3)) ?? (h === 0 ? P.mods[0] : null);

/** Create the in-memory facade of a built-in DLL, with a genuine PE export directory. */
function facade(L, file) {
  const names = [...L.fns.keys()].filter(k => k[0] !== '?' || k[1] === '?' || k.includes('@')).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  let sz = 0x400 + 40; for (const n of names) sz += n.length + 1 + 10;
  const b = P.vm.alloc(0, sz + 64, 4, 'image');
  w16(b, 0x5a4d); w32(b + 0x3c, 0x80); wn(b + 0x80, 0x4550, 0x0001014c); w16(b + 0x94, 0xe0); w16(b + 0x96, 0x210e);
  const o = b + 0x98; w16(o, 0x10b); w32(o + 28, b); w32(o + 32, 4096); w32(o + 36, 512); w16(o + 40, 5); w16(o + 42, 1); w32(o + 56, sz + 4095 & ~4095); w32(o + 60, 0x400); w32(o + 92, 16);
  const e = b + 0x400; w32(o + 96, 0x400); w32(o + 100, sz - 0x400);
  let f = e + 40, nm = f + names.length * 4, od = nm + names.length * 4, st = od + names.length * 2;
  wn(e, 0, 0, 0, 0, 1, names.length, names.length, f - b, nm - b, od - b);
  names.forEach((n, i) => { w32(f + 4 * i, thunk(L.fns.get(n)) - b); w32(nm + 4 * i, st - b); w16(od + 2 * i, i); st += A.put(st, n) + 1; });
  w32(e + 12, st - b); A.put(st, file);
  return b;
}
const blob = Uint8Array.from(atob(CODE), c => c.charCodeAt(0));
/** Address of the guest-code version of a hot function, if there is one. */
function FAST(d) {
  const o = OFFS[d.name]; if (o === undefined || d.dll !== 'msvcrt' && d.dll !== 'kernel32' || K.cfg.fast === false) return 0;
  if (!P.fast) { P.fast = P.vm.alloc(0, blob.length, 4, 'image'); if (!P.fast) return 0; u8.set(blob, P.fast); P.vm.protect(P.fast, blob.length, 0x20); }
  return P.fast + o;
}
export function sym(m, name) {
  if (m.lib) {
    const L = m.lib;
    if (typeof name === 'number') { const n = L.ords.get(name); if (!n) return 0; name = n; }
    let d = L.fns.get(name); if (d) return FAST(d) || thunk(d);
    if (L.data.has(name)) return m.data[name] ??= L.data.get(name)();
    // decorated or forwarded names shared between kernel32 and ntdll
    const alt = { kernel32: 'ntdll', ntdll: 'kernel32', wsock32: 'ws2_32' }[L.name]; d = alt && DLLS[alt]?.fns.get(name); return d ? thunk(d) : 0;
  }
  if (!m.exp) {
    m.exp = new Map(); m.ord = new Map();
    const [ea, en] = m.pe.dir(0);
    if (ea) {
      const e = m.base + ea, ob = r32(e + 16), nf = r32(e + 20), nn = r32(e + 24), f = m.base + r32(e + 28), nt = m.base + r32(e + 32), o = m.base + r32(e + 36);
      const at = i => { const v = r32(f + 4 * i); if (!v) return 0; if (v >= ea && v < ea + en) { const s = rs(m.base + v), k = s.lastIndexOf('.'), t = s.slice(k + 1); return () => { const q = P.mods.find(x => x.file === s.slice(0, k).toLowerCase() + '.dll') ?? builtin(s.slice(0, k)); return q ? sym(q, t[0] === '#' ? +t.slice(1) : t) : 0; }; } return m.base + v; };
      for (let i = 0; i < nf; i++) m.ord.set(ob + i, at(i));
      for (let i = 0; i < nn; i++) m.exp.set(rs(m.base + r32(nt + 4 * i)), at(r16(o + 2 * i)));
    }
  }
  const v = typeof name === 'number' ? m.ord.get(name) : m.exp.get(name);
  return typeof v === 'function' ? v() : v ?? 0;
}
function builtin(name) {
  const c = canon(name), L = DLLS[c]; if (!L) return null;
  let m = P.mods.find(x => x.lib === L); if (m) return m;
  let file = base(name); if (!/\.\w+$/.test(file)) file += '.dll';
  m = { file, path: 'C:\\WINDOWS\\system32\\' + file, lib: L, base: facade(L, file), refs: 1, data: {}, size: 0x1000 };
  P.mods.push(m); return m;
}
/** Libraries that a file, if there is one, replaces. */
export const native = n => NATIVE.test(base(n));
const NATIVE = /^(msvcp\d+|msvcr[789]\d|msvcr1\d\d|mfc\d+|d3dx\d.*|xaudio.*|unicows)/;
/** The newest side-by-side copy of a DLL, as version policies would choose. */
function sxs(n) {
  let best = null, top = null; for (const d of K.vfs.get('C:\\WINDOWS\\WinSxS')?.kids.values() ?? []) { const f = d.kids?.get(n.toLowerCase()), v = /_(\d+)\.(\d+)\.(\d+)\.(\d+)_/.exec(d.name)?.slice(1).map(Number) ?? [0]; if (!f?.data) continue; const i = v.findIndex((x, i) => x !== top?.[i]); if (!top || i >= 0 && v[i] > (top[i] ?? 0)) { top = v; best = f; } }
  return best?.path ?? null;
}
/** Locate a DLL file following the Win32 search order. */
export function locate(name, dirs) {
  let n = name; if (!/\.[^.\\/]*$/.test(n)) n += '.dll';
  if (/[\\/]/.test(n)) { const p = P.vfsabs(n); return K.vfs.get(p)?.data ? p : null; }
  for (const d of dirs ?? [P.dir, P.cwd, ...(P.dlldir ? [P.dlldir] : []), 'C:\\WINDOWS\\system32', 'C:\\WINDOWS\\system', 'C:\\WINDOWS', ...(P.env.get('PATH')?.[1] ?? '').split(';').filter(Boolean)]) { const p = K.vfs.abs(d + '\\' + n), q = K.vfs.get(p); if (q?.data && !(q.data.len < 4096 && DLLS[canon(n)])) return p; }
  return sxs(n);
}
/** Load a module and its dependencies; runs DllMain. Generator: yields guest calls. Returns module or null. */
export function* load(name, flags = 0) {
  if (base(name).startsWith('msvcrt')) P.ucrt = false; // classic three-digit exponents
  let m = findMod(name);
  if (m) { m.refs++; return m; }
  const c = canon(name);
  const path = DLLS[c] && !NATIVE.test(base(name)) ? null : locate(name);
  if (!path) { m = builtin(name); if (!m) P.miss = name; return m; }
  m = P.mods.find(x => x.path.toLowerCase() === K.vfs.get(path).path.toLowerCase()); if (m) { m.refs++; return m; }
  const pe = new PE(K.vfs.get(path).data.bytes());
  if (!pe.ok) return null;
  const q = [], had = P.mods.length, was = P.lost; P.lost = null; m = yield* image(pe, path, false, flags & 3 ? null : q);
  if (P.lost) { P.miss = P.lost[0]; P.lost = was; for (const d of P.mods.splice(had)) if (!d.lib) P.vm.free(d.base); return null; } P.lost = was;
  if (!(flags & 3)) for (const d of q) if (!(yield* init(d, 1, 0))) return null;
  return m;
}
export function* image(pe, path, exe, inits) {
  const b = map(pe, exe);
  const m = { file: base(path), path, base: b, size: pe.size, pe, refs: 1, entry: pe.entry ? b + pe.entry : 0, exe, tls: null };
  P.mods.push(m);
  if (!inits) { seal(pe, b); return m; }
  const inside = a => { if (!(a >= b && a < b + pe.size)) throw new Fatal(`${base(path)} is damaged.`); return a; }; const [ia] = pe.dir(1);
  if (ia) for (let d = b + ia; r32(inside(d) + 12) && r32(d + 16); d += 20) {
    const dn = rs(inside(b + r32(d + 12)));
    let dep = findMod(dn);
    if (!dep) {
      const c = canon(dn), pth = DLLS[c] && !NATIVE.test(base(dn)) ? null : locate(dn, [K.vfs.split(path)[0], P.dir, P.cwd, 'C:\\WINDOWS\\system32', 'C:\\WINDOWS']);
      if (pth) { const q = new PE(K.vfs.get(pth).data.bytes()); if (!q.ok) throw new Fatal(`${dn}: ${q.why}`); dep = yield* image(q, pth, false, inits); }
      else dep = builtin(dn);
      if (!dep) { K.host.log(`missing dll ${dn}`); P.lost = [...(P.lost ?? []), dn]; }
    } else dep.refs++;
    for (let n = b + (r32(d) || r32(d + 16)), t = b + r32(d + 16), v; v = r32(inside(n)); n += 4, t += 4) { inside(t);
      const nm = v < 0 ? v & 0xffff : rs(inside(b + v + 2));
      let a = dep ? sym(dep, nm) : 0;
      if (!a) { a = missing(canon(dn), typeof nm === 'number' ? '#' + nm : nm); if (K.cfg.debug) K.host.log(`unresolved ${dn}!${nm}`); (P.unres ??= []).push(`${canon(dn)}.${nm}`); }
      w32(t, a);
    }
  }
  const [ta] = pe.dir(9);
  if (ta) { m.tls = { a: r32(b + ta), e: r32(b + ta + 4), cb: r32(b + ta + 12), z: r32(b + ta + 16), i: P.tlsn = (P.tlsn ?? -1) + 1 }; w32(r32(b + ta + 8), m.tls.i); for (const t of P.threads) tlsBlock(t, m); }
  seal(pe, b);
  if (!exe) inits.push(m);
  return m;
}
export function tlsBlock(t, m) {
  let arr = r32(t.teb + 0x2c);
  if (arr === t.teb + 0xe10) { arr = malloc(256 * 4); w32(t.teb + 0x2c, arr); }
  const n = m.tls.e - m.tls.a, p = n >= 0 && n <= m.size && m.tls.z >= 0 && m.tls.z < 1 << 28 ? malloc(n + m.tls.z + 16) : 0; if (!p) throw new Fatal(`${m.file} has damaged thread-local storage.`);
  u8.copyWithin(p, m.tls.a, m.tls.e); w32(arr + 4 * m.tls.i, p);
}
/** Call TLS callbacks and DllMain. */
export function* init(m, why, resv) {
  if (m.tls?.cb && (why !== 1 || m.exe)) for (let c = m.tls.cb, f; f = r32(c); c += 4) yield [f, m.base, why, 0];
  if (m.exe || !m.entry || (why > 1 && m.noThread)) return 1;
  if (why === 1) m.inited = true; else if (!m.inited) return 1;
  const r = yield [m.entry, m.base, why, resv];
  return why === 1 ? r : 1;
}
// ---- resources ----------------------------------------------------------------------------------
const rid = (p, C) => p >>> 16 ? (s => s[0] === '#' ? +s.slice(1) : s.toUpperCase())(C.s(p)) : p & 0xffff;
function rdir(b, off, id) { // find entry in directory; id undefined -> first
  const n = r16(b + off + 12), k = r16(b + off + 14);
  for (let i = 0; i < n + k; i++) {
    const e = b + off + 16 + 8 * i, v = r32(e), nm = v < 0 ? rwn(b + (v & 0x7fffffff) + 2, r16(b + (v & 0x7fffffff))).toUpperCase() : v;
    if (id === undefined || nm === id) return r32(e + 4) & 0x7fffffff;
  }
  return null;
}
export function rlist(m, off = 0) { if (!m?.pe) return []; const [ra] = m.pe.dir(2); if (!ra) return []; const b = m.base + ra, o = []; const n = r16(b + off + 12) + r16(b + off + 14); for (let i = 0; i < n; i++) { const e = b + off + 16 + 8 * i, v = r32(e); o.push([v < 0 ? rwn(b + (v & 0x7fffffff) + 2, r16(b + (v & 0x7fffffff))) : v, r32(e + 4) & 0x7fffffff]); } return o; }
/** Find resource; returns {a: address, n: size, e: data entry address} or null. type/name are ids or strings. */
export function res(m, type, name, lang) {
  if (!m?.pe) return m ? K.ownres?.(m, type, name) ?? null : null;
  const [ra] = m.pe.dir(2); if (!ra) return null;
  const b = m.base + ra, up = x => typeof x === 'string' ? x.toUpperCase() : x;
  const t = rdir(b, 0, up(type)); if (t === null) return null;
  const n = name === undefined ? rdir(b, t) : rdir(b, t, up(name)); if (n === null) return null;
  let l = lang !== undefined ? rdir(b, n, lang) : null; l ??= rdir(b, n, 0x409) ?? rdir(b, n, 0) ?? rdir(b, n);
  return { a: m.base + r32(b + l), n: r32(b + l + 4), e: b + l };
}
export function resString(m, id) {
  const r = res(m, 6, (id >> 4) + 1); if (!r) return null;
  let p = r.a; for (let i = id & 15; i; i--) p += 2 + 2 * r16(p);
  return { p: p + 2, n: r16(p) };
}
/** Resource id argument: MAKEINTRESOURCE or string pointer. */
export const RID = rid;
