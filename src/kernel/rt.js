// Simdows runtime: processes, threads, scheduler, guest memory, API thunks.
//
// A guest process is one instance of core.wasm with its own linear memory. All processes share this
// JS heap (the "kernel"). API functions are plain JS; ones that call back into guest code or block are
// generators which yield either [address, ...args] (call guest) or {test, until, to} (wait).

export let u8, s8, u16, s16, u32, s32, f32, f64, dv;
export let P = null; // current process
export let T = null; // current thread
export let R;        // guest registers of the current process (Int32Array): eax ecx edx ebx esp ebp esi edi eip
export let SP = 0;   // esp at entry of the API call in progress
export const K = {   // machine-wide state shared by subsystems
  procs: new Map(), threads: [], nextId: 1000, named: new Map(), vfs: null, reg: null, cfg: {}, host: { post() {}, log() {} },
  hooks: { tick: [], idle: [], exit: [], threadExit: [] }, t0: Date.now(), exitCode: undefined,
};
export const now = () => performance.now();

// ---- memory access ----------------------------------------------------------------------------
function views() {
  const b = P.memory.buffer;
  u8 = new Uint8Array(b); s8 = new Int8Array(b); u16 = new Uint16Array(b); s16 = new Int16Array(b);
  u32 = new Uint32Array(b); s32 = new Int32Array(b); f32 = new Float32Array(b); f64 = new Float64Array(b); dv = new DataView(b);
  R = P.R = new Int32Array(b, P.cpu, 24);
}
export const r32 = a => a & 3 ? dv.getInt32(a, true) : s32[a >> 2];
export const r16 = a => a & 1 ? dv.getUint16(a, true) : u16[a >> 1];
export const w32 = (a, v) => { if (a & 3) dv.setInt32(a, v, true); else s32[a >> 2] = v; };
export const w16 = (a, v) => { if (a & 1) dv.setUint16(a, v, true); else u16[a >> 1] = v; };
export const rf32 = a => dv.getFloat32(a, true), rf64 = a => dv.getFloat64(a, true);
export const wf32 = (a, v) => dv.setFloat32(a, v, true), wf64 = (a, v) => dv.setFloat64(a, v, true);
export const r64 = a => dv.getBigInt64(a, true), w64 = (a, v) => dv.setBigInt64(a, BigInt.asIntN(64, BigInt(v)), true);
export const arg = i => s32[(SP >> 2) + 1 + i];
/** Fill consecutive dwords. */
export const wn = (a, ...v) => { for (const x of v) { w32(a, x); a += 4; } };

// windows-1252
const HI = '\u20ac\x81\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\x8d\u017d\x8f\x90\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\x9d\u017e\u0178';
export const a2c = b => b >= 0x80 && b < 0xa0 ? HI[b - 0x80] : String.fromCharCode(b);
const REV = new Map([...HI].map((c, i) => [c.charCodeAt(0), i + 0x80]));
export const c2a = c => c < 0x80 || c >= 0xa0 && c < 0x100 ? c : REV.get(c) ?? 63;
export function rsn(p, n) { let s = ''; for (let i = 0; i < n; i++) { const b = u8[p + i]; s += b >= 0x80 && b < 0xa0 ? HI[b - 0x80] : String.fromCharCode(b); } return s; }
export function rwn(p, n) { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(r16(p + 2 * i)); return s; }
export const slen = p => { const e = u8.indexOf(0, p); return (e < 0 ? u8.length : e) - p; };
export const wlen = p => { let n = 0; while (r16(p + 2 * n)) n++; return n; };
export const rs = p => p ? rsn(p, slen(p)) : null;
export const rw = p => p ? rwn(p, wlen(p)) : null;
/** Character codecs behind the A/W halves of the API. */
export const A = {
  w: 0, sz: 1, x: 'A', s: rs, sn: rsn, len: slen, get: p => u8[p],
  put(p, s) { for (let i = 0; i < s.length; i++) u8[p + i] = c2a(s.charCodeAt(i)); u8[p + s.length] = 0; return s.length; },
  raw(p, s) { for (let i = 0; i < s.length; i++) u8[p + i] = c2a(s.charCodeAt(i)); return s.length; },
};
export const W = {
  w: 1, sz: 2, x: 'W', s: rw, sn: rwn, len: wlen, get: p => r16(p),
  put(p, s) { for (let i = 0; i < s.length; i++) w16(p + 2 * i, s.charCodeAt(i)); w16(p + 2 * s.length, 0); return s.length; },
  raw(p, s) { for (let i = 0; i < s.length; i++) w16(p + 2 * i, s.charCodeAt(i)); return s.length; },
};
for (const C of [A, W]) {
  /** Copy with truncation to max chars including NUL; returns chars copied. */
  C.cp = (p, s, max) => { if (max <= 0 || !p) return 0; if (s.length >= max) s = s.slice(0, max - 1); return C.put(p, s); };
  /** Win32 "return required size when too small" convention. */
  C.sized = (p, s, max) => { if (!p || max < s.length + 1) return s.length + 1; C.put(p, s); return s.length; };
}

// ---- API registry -----------------------------------------------------------------------------
export const DLLS = Object.create(null); // name -> {fns: Map(name -> def), ords, data}
export const TH = [];                    // global thunk table: index -> def
const lib = n => DLLS[n] ??= { name: n, fns: new Map(), ords: new Map(), data: new Map() };
export function def(name, f, clean = f.length * 4, dll = '') { const d = { name, f, n: f.length, clean, id: 0, dll }; return d; }
export function thunk(d) { if (!d.id) { d.id = TH.length; TH.push(d); } return P.hle + d.id * 8; }
/** Register stdcall exports; argument count is the JS arity. */
export function api(dll, fns, opt = {}) {
  const L = lib(dll);
  for (const k of Object.keys(fns)) L.fns.set(k, def(k, fns[k], opt.cdecl ? 0 : fns[k].length * 4, dll));
}
/** Register both ANSI and Unicode variants. */
export function api2(dll, mk) { for (const C of [A, W]) { const o = mk(C), q = {}; for (const k in o) q[k + C.x] = o[k]; api(dll, q); } }
export function alias(dll, map) { const L = lib(dll); for (const k in map) { const [d, n] = map[k].includes('.') ? map[k].split('.') : [dll, map[k]]; const f = lib(d).fns.get(n); if (f) L.fns.set(k, f); } }
export function ordinals(dll, map) { const L = lib(dll); for (const k in map) L.ords.set(+k, map[k]); }
/** "Name3 Other0": accepted calls that do nothing and return v. */
export function stubs(dll, list, v = 0, cdecl) {
  const L = lib(dll);
  for (const m of list.trim().split(/\s+/)) { const [, n, c] = m.match(/^(.*?):?(\d+)$/); if (!L.fns.has(n)) L.fns.set(n, { name: n, f: () => v, n: 0, clean: cdecl ? 0 : c * 4, id: 0, dll, stub: 1 }); }
}
/** Exported data; mk() returns the guest address (allocated per process). */
export function data(dll, o) { for (const k in o) lib(dll).data.set(k, o[k]); }
export const fnAddr = (dll, name) => { const d = lib(dll).fns.get(name); return d ? thunk(d) : 0; };

/** Names that only exist in Windows Vista and later: programs importing them never ran on Windows XP. */
export const NEWER = 'This program was built for Windows Vista or later. Simdows runs programs made for Windows XP and earlier; an older release of the program may work.', newer = n => /^(api-ms-win|ext-ms|bcrypt|ncrypt|dwmapi|dwrite|d2d1|d3d1[01]|dxgi|mfplat|propsys|dxva2|wevtapi|kernelbase|ucrtbase)|SRWLock|ConditionVariable|^InitOnce|^Try(Submit|Acquire)|Threadpool|^(CompareString|LCMapString|GetLocaleInfo|GetDateFormat|GetTimeFormat|InitializeCriticalSection|CreateEvent|CreateMutex|CreateSemaphore)Ex|^GetTickCount64|^K32|FileInformationByHandleEx|^QueryFullProcessImageName|^TaskDialog|DpiAware/i.test(n);

/** Missing imports terminate the guest with a precise diagnostic when (and only when) called. */
export function missing(dll, name) {
  const L = lib(dll), k = '?' + name;
  if (!L.fns.has(k)) L.fns.set(k, { name, dll, n: 0, clean: 0, id: 0, f() { throw newer(name) ? new Fatal(NEWER) : new Fatal(`The program called ${dll}.${name}, which Simdows does not implement yet.`, dll + '.' + name); } });
  return thunk(L.fns.get(k));
}
export class Fault { constructor(code, info, jit) { this.code = code; this.info = info; this.jit = jit; } }
export class Fatal extends Error { constructor(m, api) { super(m); this.api = api; } }
/** A per-process resource ceiling was hit: the running API call returns 0 with this last-error code. */
export class Limit { constructor(code) { this.code = code; } }
export class Exit { constructor(code) { this.code = code; } }

TH.push(
  { name: '<return>', f() {}, n: 0, clean: 0, id: 0 },
);

/** An API implementation threw. Limits, and arguments it could not digest (usually NULL or stray pointers), fail the call as Windows would; anything else propagates. */
const E_ARG = 0x80070057 | 0, BADARG = { com: 0x80004003 | 0, ole32: E_ARG, oleaut32: E_ARG, gdiplus: 2, msi: 87, ws2_32: -1, wsock32: -1, dsound: E_ARG, dinput: E_ARG, dinput8: E_ARG, ddraw: E_ARG };
function failed(e, d) {
  if (e instanceof Limit) return fail(e.code);
  if (!(e instanceof TypeError || e instanceof RangeError && !/call stack/i.test(e.message)) || !d?.dll || K.cfg?.strict) throw e;
  if (!d.warned) { d.warned = true; K.host.log(`${d.dll}!${d.name} rejected its arguments: ${e.message}${K.cfg?.debug ? '\n' + e.stack : ''}`); }
  if (d.dll === 'msvcrt') throw new Fault(0xC0000005 | 0, 0);
  return fail(87, /^(CreateFile|FindFirst|GetFileAttr|SetFilePointer|GetFileSize|_l|OpenFile)/.test(d.name) ? -1 : BADARG[d.dll] ?? 0);
}
function hle(eip) {
  const d = TH[eip - P.hle >> 3];
  const sp = SP = R[4], q = sp >> 2;
  if (d === TH[0]) return resume(R[0]);
  let v;
  try { switch (d.n) {
    case 0: v = d.f(); break;
    case 1: v = d.f(s32[q + 1]); break;
    case 2: v = d.f(s32[q + 1], s32[q + 2]); break;
    case 3: v = d.f(s32[q + 1], s32[q + 2], s32[q + 3]); break;
    case 4: v = d.f(s32[q + 1], s32[q + 2], s32[q + 3], s32[q + 4]); break;
    case 5: v = d.f(s32[q + 1], s32[q + 2], s32[q + 3], s32[q + 4], s32[q + 5]); break;
    default: v = d.f(...s32.subarray(q + 1, q + 1 + d.n));
  } } catch (e) { v = failed(e, d); }
  if (K.trace) K.trace(d, v, q);
  const ret = s32[q];
  if (typeof v === 'object' && v !== null && v.next) {
    const f = { g: v, sp, ret, clean: d.clean, d, sv: [R[3], R[5], R[6], R[7]] }, fr = T.frames;
    while (fr.length && fr[fr.length - 1].sp < sp) fr.pop();
    fr.push(f);
    return advance(f, undefined);
  }
  if (v === REDIRECT) return 0;
  R[4] = sp + 4 + d.clean;
  setret(v, d);
  return ret;
}
/** Returned by APIs that replaced the CPU context themselves (longjmp, NtContinue, ...). */
export const REDIRECT = Symbol();
function setret(v, d) {
  if (typeof v === 'number') {
    if (d.fp) { fpush(v); return; }
    R[0] = v;
  } else if (typeof v === 'bigint') { R[0] = Number(BigInt.asIntN(32, v)); R[2] = Number(BigInt.asIntN(32, v >> 32n)); }
  else R[0] = v ? 1 : 0;
}
export function fpush(v) { R[16] = R[16] + 7 & 7; f64[(P.cpu + 96 >> 3) + R[16]] = v; }
export function fpop() { const v = f64[(P.cpu + 96 >> 3) + R[16]]; R[16] = R[16] + 1 & 7; return v; }

/** Step the top API frame; returns the next guest eip or 0 to unwind. */
function advance(f, val) {
  const t = T;
  let r;
  try { r = f.g.next(val); } catch (e) { try { if (f.first) throw e; r = { done: true, value: failed(e, f.d) }; } catch (e) { const i = t.frames.indexOf(f); if (i >= 0) t.frames.length = i; throw e; } }
  if (r.done) {
    if (f.first) { endThread(t, r.value | 0); R[8] = P.hle; R[20] = 1; return 0; }
    const i = t.frames.indexOf(f); t.frames.length = i;
    if (r.value === REDIRECT) { if (f.stop) R[20] = 1; return 0; }
    if (f.sv) [R[3], R[5], R[6], R[7]] = f.sv; // callee-saved registers
    R[4] = f.sp + 4 + f.clean; setret(r.value, f.d);
    R[8] = f.ret; return f.ret;
  }
  const y = r.value;
  if (Array.isArray(y)) {
    let sp = (y.sp ?? f.sp) >> 2;
    for (let i = y.length - 1; i > 0; i--) s32[--sp] = y[i];
    s32[--sp] = P.hle;
    R[4] = sp << 2; R[8] = y[0];
    if (y.regs) for (const k in y.regs) R[k] = y.regs[k];
    return y[0];
  }
  t.wait = y; if (y.until === undefined) y.until = Infinity;
  R[8] = P.hle; R[20] = 1; // stop
  return 0;
}
/** Start generator g on the current thread as if called from eip `ret` with stack pointer sp. */
export function inject(g, sp, ret, name = 'inject') {
  const f = { g, sp: sp & ~3, ret, clean: -4, d: { name } };
  T.frames.push(f); const e = advance(f, undefined); if (e) R[8] = e;
}
function resume(v) {
  const fr = T.frames, sp = R[4];
  while (fr.length && fr[fr.length - 1].sp < sp) fr.pop(); // frames abandoned by unwinding
  if (!fr.length) throw new Fatal('corrupted call stack');
  return advance(fr[fr.length - 1], v);
}

// ---- virtual memory ---------------------------------------------------------------------------
export const PAGE = 4096;
const up = (v, a) => Math.ceil(v / a) * a;
export class VM {
  constructor(p) { this.p = p; this.rg = []; this.high = 0; } // regions sorted by base: {b, n, prot, kind}
  grow(end) {
    const m = this.p.memory, cur = m.buffer.byteLength;
    if (end <= cur) return true;
    const want = Math.min(this.p.maxMem, Math.max(end, Math.min(cur * 1.25, cur + (64 << 20))));
    if (end > this.p.maxMem) return false;
    try { m.grow(up(want - cur, 65536) / 65536); } catch { try { m.grow(up(end - cur, 65536) / 65536); } catch { return false; } }
    if (this.p === P) views();
    return true;
  }
  find(a) { let lo = 0, hi = this.rg.length - 1; while (lo <= hi) { const m = lo + hi >> 1, r = this.rg[m]; if (a < r.b) hi = m - 1; else if (a >= r.b + r.n) lo = m + 1; else return r; } return null; }
  flags(b, n, prot) { /* readable memory is executable, as on XP processors without data execution prevention */ u8.fill(prot === 0 || prot & 1 ? 0 : 6 | (prot & 0xcc ? 1 : 0), this.p.pages + (b >>> 12), this.p.pages + (b + n + 4095 >>> 12)); }
  /** Allocate; at=0 picks an address. prot uses PAGE_* values. Returns 0 on failure. */
  alloc(at, n, prot = 4, kind = 'private', gran = 65536) {
    n = up(n || 1, PAGE);
    let i = 0, b;
    if (at) {
      b = at - at % PAGE;
      if (b < 0x400000) return 0;
      for (; i < this.rg.length && this.rg[i].b < b; i++);
      if (i && this.rg[i - 1].b + this.rg[i - 1].n > b || i < this.rg.length && this.rg[i].b < b + n) return 0;
    } else {
      b = this.p.base;
      for (; i < this.rg.length; i++) { const r = this.rg[i]; if (r.b >= b + n) break; b = Math.max(b, up(r.b + r.n, gran)); }
    }
    if (!this.grow(b + n)) return 0;
    if (b < this.high) u8.fill(0, b, Math.min(b + n, this.high));
    this.high = Math.max(this.high, b + n);
    this.rg.splice(i, 0, { b, n, prot, kind, name: '' });
    this.flags(b, n, prot);
    return b;
  }
  free(b) {
    const i = this.rg.findIndex(r => r.b === b);
    if (i < 0) return false;
    const r = this.rg[i];
    this.rg.splice(i, 1); this.flags(b, r.n, 0);
    this.p.x.invalidate(b, b + r.n);
    return true;
  }
  protect(a, n, prot) {
    const r = this.find(a); if (!r) return 0;
    const old = r.sub?.get(a >>> 12) ?? r.prot;
    const w = u8[this.p.pages + (a >>> 12)] & 1;
    this.flags(a, n, prot);
    if (w || prot & 0xcc) this.p.x.invalidate(a, a + n);
    for (let q = a >>> 12, e = a + n - 1 >>> 12; q <= e; q++) (r.sub ??= new Map()).set(q, prot);
    return old;
  }
  ok(a, n = 1) { return a >= 0x400000 && a + n <= u8.length && !!(u8[this.p.pages + (a >>> 12)] & 4); }
}

// ---- heap: segregated fits, 8-byte header [size|class, heap id], 16-byte aligned payloads --------
const cls = n => n <= 1024 ? n >> 4 : 64 + 4 * (Math.log2(n) - 10 | 0) + ((n >> (Math.log2(n) - 2 | 0)) & 3) + 1;
const clsSize = c => { if (c <= 64) return c << 4; const k = c - 65, e = 10 + (k >> 2); return (1 << e) + ((k & 3) + 1) * (1 << e - 2); };
export class Heap {
  constructor(id = 1) { this.id = id; this.bins = []; this.cur = 0; this.end = 0; this.chunks = []; this.big = new Set(); this.used = 0; }
  alloc(n, zero) {
    n >>>= 0;
    const need = n + 23 & ~15;
    if (n > 0x7ff00000) return 0;
    if (need > 0x20000) {
      const b = P.vm.alloc(0, need + 16, 4, 'heap', PAGE); if (!b) return 0;
      u32[b + 8 >> 2] = n; u32[b + 12 >> 2] = 0x80000000 | this.id; this.big.add(b); this.used += n; return b + 16;
    }
    const c = cls(need), sz = clsSize(c), bin = this.bins[c];
    let b;
    if (bin?.length) { b = bin.pop(); if (zero) u8.fill(0, b, b + sz - 8); }
    else {
      if (this.cur + sz > this.end) {
        const q = Math.max(0x40000, Math.min(0x400000, this.used >> 2 & ~0xffff));
        const g = P.vm.alloc(0, q, 4, 'heap', PAGE); if (!g) return 0;
        this.chunks.push(g); this.cur = g + 8; this.end = g + q - 8;
      }
      b = this.cur + 8; this.cur += sz;
    }
    u32[b - 8 >> 2] = n; u32[b - 4 >> 2] = c << 16 | this.id; this.used += n;
    return b;
  }
  size(b) { return u32[b - 8 >> 2]; }
  valid(b) { return b >= 0x400000 && !(b & 7) && b < u8.length && (u32[b - 4 >> 2] & 0xffff) === this.id; }
  free(b) {
    if (!b) return true;
    const h = u32[b - 4 >> 2];
    if ((h & 0xffff) !== this.id) return false;
    this.used -= u32[b - 8 >> 2];
    u32[b - 4 >> 2] = 0;
    if (h >>> 31) { this.big.delete(b - 16); P.vm.free(b - 16); } else (this.bins[h >> 16] ??= []).push(b);
    return true;
  }
  realloc(b, n, zero, inplace) {
    if (!b) return this.alloc(n, zero);
    const old = this.size(b), h = u32[b - 4 >> 2];
    const cap = h >>> 31 ? up(old + 32, PAGE) - 16 : clsSize(h >> 16) - 8;
    if (n <= cap && (h >>> 31 ? n > cap / 2 : 1)) { if (zero && n > old) u8.fill(0, b + old, b + n); u32[b - 8 >> 2] = n; this.used += n - old; return b; }
    if (inplace) return 0;
    const q = this.alloc(n, zero); if (!q) return 0;
    u8.copyWithin(q, b, b + Math.min(n, old)); this.free(b);
    return q;
  }
  destroy() { for (const b of [...this.chunks, ...this.big]) P.vm.free(b); }
}
export const malloc = n => P.heap.alloc(n, true), mfree = p => P.heap.free(p);
/** Kernel-side guest string literal (cached per process). */
export function lit(s, C = A) { const k = C.x + s; let p = P.lits.get(k); if (!p) { p = malloc((s.length + 1) * C.sz); C.put(p, s); P.lits.set(k, p); } return p; }

// ---- kernel objects ---------------------------------------------------------------------------
export class Obj { constructor(type) { this.type = type; this.refs = 0; this.name = null; } signaled() { return true; } take() {} close() {} }
export class Event extends Obj { constructor(manual, set) { super('Event'); this.manual = manual; this.set = !!set; } signaled() { return this.set; } take() { if (!this.manual) this.set = false; } }
export class Mutex extends Obj { constructor(t) { super('Mutex'); this.owner = t || null; this.n = t ? 1 : 0; } signaled(t) { return !this.owner || this.owner === t || this.owner.dead; } take(t) { const ab = this.owner?.dead; if (this.owner !== t) this.n = 0; this.owner = t; this.n++; return ab ? 0x80 : 0; } }
export class Semaphore extends Obj { constructor(n, max) { super('Semaphore'); this.n = n; this.max = max; } signaled() { return this.n > 0; } take() { this.n--; } }

export function newHandle(o, p = P) { const t = p.handles; if (t.length > 65536 && !p.hfree.length) throw new Limit(1450); o.refs++; let i = p.hfree.pop() ?? t.length; t[i] = o; return i * 4; }
export const H = (h, type) => { const o = h === -1 ? P : h === -2 ? T : P.handles[h >> 2]; return o && !(h & 3 && h > 0) && (!type || o.type === type) ? o : null; };
export function closeHandle(h, p = P) {
  const o = p.handles[h >> 2]; if (!o || h & 3) return false;
  p.handles[h >> 2] = undefined; p.hfree.push(h >> 2); p.hinh?.delete(h >> 2); release(o); return true;
}
export function release(o) { if (--o.refs <= 0) { if (o.name && K.named.get(o.name) === o) K.named.delete(o.name); o.close(); } }

// ---- threads ----------------------------------------------------------------------------------
const CTX = 416;
export class Thread extends Obj {
  constructor(p) {
    super('Thread'); this.p = p; this.id = K.nextId += 4; this.ctx = new Uint8Array(CTX); this.frames = []; this.wait = null; this.dead = false; this.exit = 259;
    this.susp = 0; this.pri = 0; this.tls = new Map(); this.apc = []; this.t0 = now(); this.cpu = 0;
  }
  signaled() { return this.dead; }
}
export const teb = () => R[14];
export const setErr = c => { s32[R[14] + 0x34 >> 2] = c; };
/** GDI and USER objects: about 10,000 of a kind per process, recounted once per 512 creations. */
export function cap(m, n) { if (n & 511 || m.size < 10000 || !P) return; let c = 0; for (const o of m.values()) if ((o.pid ?? o.p?.id) === P.id) c++; if (c >= 9500) throw new Limit(1158); }
export const getErr = () => s32[R[14] + 0x34 >> 2];
export const fail = (c, r = 0) => { setErr(c); return r; };

const SLOW = ['EnterCriticalSection', 'LeaveCriticalSection', 'TlsGetValue'];
const GUARD = 0x10000; // inaccessible until an overflow, then room for the exception handlers
export function createThread(p, gen, stack = 0) {
  const t = new Thread(p);
  within(p, () => {
    stack = Math.max(up(stack, 65536), p.stackSize);
    t.stackBase = p.vm.alloc(0, stack + GUARD, 4, 'stack');
    if (!t.stackBase) throw new Fatal('out of memory for thread stack');
    p.vm.protect(t.stackBase, GUARD, 1);
    const tb = t.teb = p.vm.alloc(0, 0x2000, 4, 'teb');
    const top = t.stackBase + stack + GUARD;
    wn(tb, -1, top, t.stackBase + GUARD, 0, 0, 0, tb, 0, p.id, t.id, 0, tb + 0xe10, p.peb, 0);
    wn(tb + 0x1f00, 1, ...SLOW.map(n => fnAddr('kernel32', n))); // state of the guest-code library (src/guest/fast.c)
    if (!p.x) return;
    // CPU context image
    const c = new Int32Array(t.ctx.buffer);
    c[4] = top - 64; c[8] = p.hle; c[9] = 3; c[12] = 1; c[13] = 1; c[14] = tb; c[17] = 0x27f; c[19] = 0x1f80;
    t.frames.push({ g: gen(t), sp: top - 64, ret: 0, clean: 0, d: { name: 'thread' }, first: 1 });
  });
  t.first = true;
  p.threads.push(t); K.threads.push(t);
  wake();
  return t;
}
let loaded = null; // thread whose context is live in its core
function load(t) {
  if (loaded === t) return;
  if (loaded && !loaded.dead) { select(loaded.p); loaded.ctx.set(u8.subarray(P.cpu, P.cpu + CTX)); }
  select(t.p); T = t; loaded = t;
  u8.set(t.ctx, P.cpu);
}
export function select(p) { if (P !== p) { P = p; views(); } }
/** Run f with another process's memory mapped. */
export function within(p, f) { const o = P; if (o === p) return f(); P = p; views(); try { return f(); } finally { if (o) { P = o; views(); } } }

export function endThread(t, code) {
  if (t.dead) return;
  t.dead = true; t.exit = code; t.frames = []; t.wait = null;
  for (const f of K.hooks.threadExit) f(t);
  const i = K.threads.indexOf(t); if (i >= 0) K.threads.splice(i, 1);
  t.p.threads.splice(t.p.threads.indexOf(t), 1);
  if (loaded === t) loaded = null;
  within(t.p, () => { P.vm.free(t.stackBase); P.vm.free(t.teb); });
  if (!t.p.threads.length) endProcess(t.p, code);
}
export function endProcess(p, code) {
  if (p.dead) return;
  p.dead = true; p.exit = code;
  for (const t of [...p.threads]) { t.dead = true; t.exit = code; const i = K.threads.indexOf(t); if (i >= 0) K.threads.splice(i, 1); if (loaded === t) loaded = null; }
  p.threads = [];
  for (const f of K.hooks.exit) f(p);
  for (const o of p.handles) if (o) release(o);
  p.handles = []; K.procs.delete(p.id); (K.codes ??= new Map()).set(p.id, code); if (K.codes.size > 256) K.codes.delete(K.codes.keys().next().value);
  if (P === p) { P = null; T = null; }
  p.x = p.memory = p.R = null; p.heaps = null; p.vm = null;
  K.host.post({ t: 'procexit', pid: p.id, code, name: p.name, app: p.appId });
  if (p.onexit) p.onexit(code);
}

// ---- process ----------------------------------------------------------------------------------
let coreModule;
export const setCore = m => { coreModule = m; };
let tailcalls = null;
function detectTail() {
  // (module (func (result i32) i32.const 0 return_call 0)) – validity only
  return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 127, 3, 2, 1, 0, 10, 6, 1, 4, 0, 18, 0, 11]));
}
const MATH = [x => 2 ** x - 1, (x, y) => y * Math.log2(x), x => Math.tan(x), (y, x) => Math.atan2(y, x), (x, y) => x % y,
  (x, y) => { const q = x / y; let n = Math.round(q); if (Math.abs(q % 1) === 0.5 && n % 2) n--; return x - n * y; },
  (x, y) => y * Math.log1p(x) / Math.LN2, x => Math.sin(x), x => Math.cos(x), (x, y) => x * 2 ** Math.trunc(y)];

export class Process extends Obj {
  constructor() {
    super('Process'); this.id = K.nextId += 4; this.threads = []; this.handles = [undefined]; this.hfree = []; this.mods = []; this.lits = new Map(); this.dead = false; this.exit = 259; this.heaps = new Map();
    this.t0 = Date.now(); this.stackSize = 0x40000; this.base = 0x400000;
    const mb = K.cfg.memory ?? 512;
    this.maxMem = Math.min(mb, 2047) * 1048576;
    this.memory = new WebAssembly.Memory({ initial: 160, maximum: this.maxMem / 65536 });
    const e = {
      memory: this.memory, hle,
      fault(code, info) { throw new Fault(code | 0, info); },
      math: (op, a, b) => MATH[op](a, b),
      tsc: () => now() * 1e6,
      grow: n => this.table.grow(n, this.x.enter),
      uninstall: s => { this.table.set(s, this.x.enter); },
      install: (ptr, len, slot) => {
        const bytes = new Uint8Array(this.memory.buffer, ptr, len);
        try { this.table.set(slot, new WebAssembly.Instance(new WebAssembly.Module(bytes), this.jenv).exports.f); return 1; }
        catch (er) { if (K.cfg.debug) { K.host.log('jit: ' + er.message); K.badjit = bytes.slice(); } return 0; }
      },
    };
    this.x = new WebAssembly.Instance(coreModule, { e, env: { memory: this.memory } }).exports;
    this.table = this.x.__indirect_function_table;
    this.jenv = { e: { m: this.memory, t: this.table, s: this.x.step, l: this.x.lookup, h: hle, c: this.x.cond, o: this.x.cold, v: this.x.stale } };
    this.cpu = this.x.cpu_ptr(); this.pages = this.x.pages_ptr(); this.args = this.x.args_ptr();
    this.x.jit_config(K.cfg.jit === false ? 0x7fffffff : K.cfg.hot ?? 40, (tailcalls ??= detectTail()) ? 1 : 0);
    this.vm = new VM(this);
    K.procs.set(this.id, this);
  }
  signaled() { return this.dead; }
  /** Reserve kernel areas once the image range is known. */
  init(base) {
    this.base = base;
    this.hle = this.vm.alloc(0, 0x20000, 0x20, 'thunks');
    for (let i = 0; i < 0x4000; i++) { const a = this.hle + i * 8; u8[a] = 0xb8; w16(a + 1, i); u8[a + 5] = 0x0f; u8[a + 6] = 0x0b; u8[a + 7] = 0xc3; }
    this.x.set_hle(this.hle, this.hle + 0x20000);
    this.heap = new Heap(1);
    this.peb = this.vm.alloc(0, 0x2000, 4, 'peb');
  }
}

// ---- scheduler --------------------------------------------------------------------------------
let scheduled = 0, timer = null, idx = 0, timerAt = 0;
const mc = typeof MessageChannel !== 'undefined' ? new MessageChannel() : null;
if (mc) { mc.port1.onmessage = () => { scheduled = 0; pump(); }; mc.port1.unref?.(); }
export function wake() {
  if (scheduled || K.paused) return;
  if (timer) { clearTimeout(timer); timer = null; }
  scheduled = 1; mc.port1.ref?.(); mc.port2.postMessage(0);
}
function ready(t, tm) {
  if (t.susp > 0) return false;
  const w = t.wait;
  if (!w) return true;
  if (w.alert && t.apc.length) { w.res = 0xc0; return true; }
  if (w.test) { const r = w.test(t); if (r !== undefined && r !== false) { w.res = r; return true; } }
  if (tm >= w.until) { w.res = w.to ?? 0; return true; }
  return false;
}
/** Housekeeping must never stop the machine. */
const safely = f => { try { return f(); } catch (e) { K.host.log('internal: ' + e.stack); } };
/** Execute one thread for up to one slice. */
function runThread(t, budget) {
  load(t);
  const x = P.x, sp = x.__stack_pointer.value, p = P;
  const t0 = now();
  try {
    if (t.wait) { const v = t.wait.res; t.wait = null; const f = t.frames[t.frames.length - 1]; const e = advance(f, v); if (e) R[8] = e; if (t.wait) return; if (t.redir) { if (!t.dead) u8.set(t.redir, P.cpu); t.redir = null; } }
    else if (t.first) { t.first = false; const e = advance(t.frames[0], undefined); if (e) R[8] = e; if (t.wait) return; }
    x.run(budget);
  } catch (e) {
    if (e instanceof Exit) { if (!p.dead) endProcess(p, e.code); return; }
    x.__stack_pointer.value = sp;
    if (p.dead) return;
    if (t.dead) return;
    if (K.cfg.debug && e instanceof WebAssembly.RuntimeError) K.host.log('trap: ' + e.stack.slice(0, 700));
    if (e instanceof WebAssembly.RuntimeError || e instanceof RangeError && /call stack/i.test(e.message)) e = /unreachable/.test(e.message) ? new Fatal('emulator core failure: ' + e.stack) : new Fault(/stack/i.test(e.message) ? 0xC00000FD | 0 : 0xC0000005 | 0, 0, true);
    if (e instanceof Fault && K.onfault) { try { K.onfault(t, e); return; } catch (e2) { e = e2; if (e instanceof Exit) { endProcess(p, e.code); return; } } }
    crash(p, t, e);
  } finally { t.cpu += now() - t0; }
}
/** Name a code address for a crash report: module and offset when it lies in one. */
export const place = a => { a >>>= 0; const m = P?.mods.find(m => m.base && a >= m.base && a < m.base + m.size); return m ? `${m.file ?? m.name}+0x${(a - m.base).toString(16)}` : '0x' + a.toString(16); };
export function crash(p, t, e) {
  const m = e.message ?? `unhandled exception 0x${(e.code >>> 0).toString(16)}`;
  const where = P === p && !/ in \S+\+/.test(m) ? ' in ' + place(R[8]) : '';
  K.host.log(`[${p.name}] ${m}${where}${e.stack && !(e instanceof Fatal) ? '\n' + e.stack : ''}`);
  K.host.post({ t: 'crash', pid: p.id, name: p.name, message: m + (e.code !== undefined ? where : ''), api: e.api });
  endProcess(p, e.code ?? 0xC0000001 | 0);
}
export function pump() {
  const t0 = now(); let ran = true;
  const slice = K.cfg.slice ?? 10;
  while (ran && !K.paused) {
    ran = false;
    const n = K.threads.length;
    const tm = now();
    for (let k = 0; k < n && K.threads.length; k++) {
      const t = K.threads[idx++ % K.threads.length];
      if (idx > 1e6) idx = 0;
      if (!t || t.dead) continue;
      try { if (!ready(t, tm)) continue; } catch (e) { K.host.log('wait: ' + e.stack); crash(t.p, t, e); continue; }
      ran = true;
      runThread(t, K.cfg.budget ?? 60000);
      if (now() - t0 > slice) break;
    }
    for (const f of K.hooks.tick) safely(f);
    if (now() - t0 > slice) break;
  }
  if (K.paused) return;
  if (K.cfg.cpu && K.cfg.cpu < 1 && ran) { // CPU execution limit: idle proportionally
    const d = (now() - t0) * (1 / K.cfg.cpu - 1); timer = setTimeout(() => { timer = null; pump(); }, d); return;
  }
  if (ran) return wake();
  mc.port1.unref?.();
  let next = Infinity;
  for (const t of K.threads) if (t.wait && !t.susp) next = Math.min(next, t.wait.until);
  for (const f of K.hooks.idle) next = Math.min(next, safely(f) ?? Infinity);
  if (next === Infinity) return;
  const d = next - now();
  if (d < 1.5) return wake();
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; pump(); }, Math.max(0, d - 1));
}
/** Wait helper for generator APIs. ms < 0 or 0xffffffff = infinite. */
export const until = ms => ms === -1 ? Infinity : now() + (ms >>> 0);
