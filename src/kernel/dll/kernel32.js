import * as rt from '../rt.js';
import { DLLS, K, P, T, R, SP, A, W, u8, u16, s32, u32, r32, r16, w32, w16, r64, w64, wn, rs, rw, rsn, rwn, arg, api, api2, alias, stubs, fnAddr, fail, setErr, getErr, teb, newHandle, H, closeHandle, Obj, Event, Mutex, Semaphore, Heap, until, now, wake, createThread, endThread, endProcess, Exit, Fault, Fatal, malloc, mfree, lit, within, c2a, a2c } from '../rt.js';
import * as pe from '../pe.js';
import { Node, Data, short, wildcard } from '../vfs.js';
import { saveCtx, loadCtx } from '../seh.js';
import { spawn } from '../boot.js';
import { zone } from '../registry.js';
import { con } from '../console.js';

// ---- time -------------------------------------------------------------------------------------
const EPOCH = 11644473600000;
export const ft = ms => BigInt(Math.round((ms + EPOCH) * 1e4));
export const unft = v => Number(v / 10000n) - EPOCH;
export const tzo = ms => new Date(ms).getTimezoneOffset() * 60000;
const systime = (p, d) => { [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDay(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()].forEach((v, i) => w16(p + 2 * i, v)); };
const rsystime = p => Date.UTC(r16(p), r16(p + 2) - 1, r16(p + 6), r16(p + 8), r16(p + 10), r16(p + 12), r16(p + 14));
const boot = now() - 600000;
export const ticks = () => now() - boot | 0;

// ---- files ------------------------------------------------------------------------------------
export class File extends Obj {
  constructor(node, access) { super('File'); this.node = node; this.pos = 0; this.access = access; this.ftype = 1; }
  read(p, n) { const c = this.node.data.read(u8.subarray(p, p + n), this.pos); this.pos += c; return c; }
  write(p, n) { if (this.append) this.pos = this.node.size; const grew = Math.max(0, this.pos + n - this.node.size); if (grew && !K.vfs.room(grew)) return -1; this.node.data.write(u8.subarray(p, p + n), this.pos); this.pos += n; this.node.mtime = Date.now(); this.node.attr |= 0x20; K.vfs.touch(this.node, grew); return n; }
  close() { const n = this.node; n.hs?.delete(this); if (n.locks) { n.locks = n.locks.filter(l => l[0] !== this); wake(); } if (this.delete && n.parent) K.vfs.remove(n); this.node.open = (this.node.open ?? 1) - 1; }
}
/** One direction of a pipe: a queue of written chunks plus the overlapped reads waiting for them. */
export class Pipe extends Obj {
  constructor(msg) { super('File'); this.q = []; this.n = 0; this.wait = []; this.msg = msg; }
  serve() { while (this.wait.length && (this.n || this.q.length || this.wclosed)) { const w = this.wait.shift(); if (!w.p.dead) within(w.p, () => { const c = w.f.read(w.a, w.n); complete(w.f, w.ov, c, this.q.length || c ? 0 : 109); }); } wake(); }
}
export const PIPEMAX = 1 << 16;
export class PipeEnd extends Obj {
  constructor(rd, wr) { super('File'); this.pipe = rd; this.to = wr; this.ftype = 3; }
  write(p, n) { return this.put(u8.slice(p, p + n)); }
  put(b) { const o = this.to; if (!o || o.rclosed || this.srv && !this.on) return -2; if (o.n > 1 << 26) return -1; if (b.length || o.msg) { o.q.push(b); o.n += b.length; } o.serve(); return b.length; }
  full() { return this.to && this.to.n > PIPEMAX && !this.to.rclosed; }
  read(p, n) { let c = 0; const q = this.pipe.q; this.more = false; while (q.length && (c < n || !q[0].length)) { const b = q[0], k = Math.min(b.length, n - c); u8.set(b.subarray(0, k), p + c); c += k; if (k === b.length) q.shift(); else q[0] = b.subarray(k); if (this.mread) { this.more = k < b.length; break; } } const was = this.pipe.n; this.pipe.n -= c; if (was > PIPEMAX) wake(); return c; }
  avail() { return this.pipe.n || this.pipe.q.length || this.pipe.wclosed; }
  close() { if (this.to) { this.to.wclosed = true; this.to.serve(); } if (this.pipe) { this.pipe.rclosed = true; wake(); } if (this.srv) this.srv.delete(this); }
}
/** Handle inheritance: slots marked here are copied into children created with bInheritHandles. */
export const inherit = (h, on) => { if (h > 0) { const s = P.hinh ??= new Set(); on ? s.add(h >> 2) : s.delete(h >> 2); } return h; };
export const inhsa = sa => sa && r32(sa + 8);
export const abs = s => K.vfs.abs(s, P.cwd);
/** Win32 CreateFile semantics on a path string. Returns handle or -1. */
export function openFile(name, access, share, disp, flags) {
  if (/^(\\\\\.\\)?(conin\$|conout\$|con)$/i.test(name)) return newHandle(con(/in\$$/i.test(name) || (access & 0x80000000 && !/out/i.test(name)) ? 0 : 1));
  if (/^(\\\\\.\\)?nul$/i.test(name)) return newHandle(Object.assign(new File({ data: { read: () => 0, write() {}, resize() {}, len: 0 }, size: 0 }, access), { ftype: 2 }));
  if (/^\\\\\.\\pipe\\/i.test(name)) return pipeOpen(name, access, flags);
  if (/^\\\\[.?]\\(?![a-z]:\\)/i.test(name) || /^\\\\/.test(name) && !/^\\\\\?\\/.test(name)) return fail(2, -1);
  const p = abs(name), v = K.vfs; let n = v.get(p);
  if (!n) {
    if (!v.dirOf(p)) return fail(3, -1);
    if (disp === 3 || disp === 5) return fail(2, -1);
    if (/[<>"|?*]/.test(name) || !v.split(p)[1]) return fail(123, -1);
    n = v.create(p, false); if (!n) return fail(v.readonly(v.dirOf(p)) ? 19 : 5, -1);
    n.attr = flags & 0x27 || 0x20; setErr(0);
  } else {
    if (disp === 1) return fail(80, -1);
    if (n.kids) { if (!(flags & 0x02000000)) return fail(5, -1); }
    else {
      const wr = access & 0x50000000 || access & 6;
      if (wr && (v.readonly(n) || n.attr & 1)) return fail(v.readonly(n) ? 19 : 5, -1);
      const rd = access & 0xb0000000 || access & 1; if (n.hs) for (const h of n.hs) if (wr && !(h.share & 2) || rd && !(h.share & 1) || h.wr && !(share & 2) || h.rd && !(share & 1)) return fail(32, -1);
      if (disp === 2 && (n.attr & 6 & ~flags)) return fail(5, -1);
      if (disp === 2 || disp === 5) { n.data = new Data(); n.mtime = Date.now(); v.touch(n); }
      setErr(disp === 2 || disp === 4 ? 183 : 0);
    }
  }
  const f = new File(n, access); f.delete = !!(flags & 0x04000000); f.append = access === 4; f.over = !!(flags & 0x40000000);
  f.share = share; f.rd = access & 0xb0000000 || access & 1; f.wr = access & 0x50000000 || access & 6; if (f.rd || f.wr || access & 0x10000) (n.hs ??= new Set()).add(f); n.open = Math.max(0, n.open ?? 0) + 1;
  return newHandle(f);
}
function filedata(p, n, C, dirent) {
  wn(p, n.attr); w64(p + 4, ft(n.ctime)); w64(p + 12, ft(n.mtime)); w64(p + 20, ft(n.mtime)); wn(p + 28, 0, n.size);
  if (dirent) { wn(p + 36, 0, 0); C.cp(p + 44, dirent, 260); const s = n.parent ? short(n) : ''; C.put(p + 44 + 260 * C.sz, s === dirent.toUpperCase() ? '' : s.slice(0, 13)); }
}
export function listDir(path) { // [entries], with . and .. as Windows reports them
  const [d, pat] = K.vfs.split(path), dir = d ? K.vfs.get(d) : null; if (!dir?.kids) return null;
  const m = wildcard(pat), l = [];
  if (dir.parent) { if (m('.')) l.push(['.', dir]); if (m('..')) l.push(['..', dir.parent]); }
  for (const n of [...dir.kids.values()].sort((a, b) => a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)) if (m(n.name)) l.push([n.name, n]);
  return l;
}
const span = (a, b, c, d) => { const x = (a >>> 0) + (b >>> 0) * 4294967296; return [x, x + (c >>> 0) + (d >>> 0) * 4294967296]; };
const lockf = (f, a, b, c, d, ex) => { if (!f?.node) return fail(6); const [x, y] = span(a, b, c, d), l = f.node.locks ??= []; for (const [, p, q, e] of l) if (x < q && p < y && (e || ex)) return fail(33); l.push([f, x, y, !!ex]); return 1; };
const unlockf = (f, a, b, c, d) => { if (!f?.node) return fail(6); const [x, y] = span(a, b, c, d), l = f.node.locks ?? [], i = l.findIndex(k => k[0] === f && k[1] === x && k[2] === y); if (i < 0) return fail(158); l.splice(i, 1); wake(); return 1; };
/** Region of a file locked through another handle? */
export const locked = (f, pos, n, wr) => { for (const [h, a, b, ex] of f.node?.locks ?? []) if (h !== f && (ex || wr) && pos < b && a < pos + n) return true; return false; };
/** Open handles that do not share deletion; images of running programs. */
export const held = n => { if (n.hs) for (const h of n.hs) if (!(h.share & 4)) return true; return false; };
export const running = n => { const p = n.path.toLowerCase(); for (const q of K.procs.values()) if (q.path.toLowerCase() === p) return true; return false; };
const io = (h, need) => { const f = H(h); return f && (f.type === 'File' || f.type === 'Con') ? f : null; };
function overlapped(ov, n) { if (ov) { wn(ov, 0, n); const e = H(r32(ov + 16) & ~1); if (e?.type === 'Event') { e.set = true; wake(); } } }
/** Finish an overlapped operation: status block, event, completion port. */
export function complete(f, ov, n, err = 0) { overlapped(ov, n); w32(ov, err ? 0xC0000000 | err : 0); if (f.port && !(r32(ov + 16) & 1)) { f.port.q.push([n, f.pkey, ov, err]); wake(); } }
const pending = (f, ov, a, n) => { w32(ov, 0x103); const e = H(r32(ov + 16) & ~1); if (e?.type === 'Event') e.set = false; f.pipe.wait.push({ f, ov, a, n, p: P }); return fail(997); };

// ---- environment ------------------------------------------------------------------------------
export const envGet = n => P.env.get(n.toUpperCase())?.[1];
export const envSet = (n, v) => { if (v === null) P.env.delete(n.toUpperCase()); else P.env.set(n.toUpperCase(), [n, v]); };
export const expand = s => s.replace(/%([^%]+)%/g, (m, n) => envGet(n) ?? m);
const envBlock = C => { const s = [...P.env.values()].map(([k, v]) => k + '=' + v).sort((a, b) => a.toUpperCase() < b.toUpperCase() ? -1 : 1).join('\0') + '\0'; const p = malloc((s.length + 1) * C.sz); C.raw(p, s); C.w ? w16(p + 2 * s.length, 0) : u8[p + s.length] = 0; return p; };

// ---- waiting ----------------------------------------------------------------------------------
export function* waitFor(objs, all, ms, alert, extra) {
  const t = T;
  const test = () => {
    if (extra) { const e = extra(); if (e !== undefined) return e; }
    if (all) { if (objs.every(o => o.signaled(t))) { let r = 0; objs.forEach((o, i) => { if (o.take(t)) r = 0x80 + i; }); return r; } }
    else for (let i = 0; i < objs.length; i++) if (objs[i].signaled(t)) return i + (objs[i].take(t) || 0);
  };
  if (alert && t.apc.length) { yield* apcs(); return 0xc0; }
  let r = test(); if (r !== undefined) return r;
  if (ms === 0) return 0x102;
  r = yield { test, until: until(ms), to: 0x102, alert };
  if (r === 0xc0) yield* apcs();
  return r;
}
function* apcs() { const t = T; while (t.apc.length) { const [f, ...a] = t.apc.shift(); yield [f, ...a]; } }
const named = (type, name, mk) => { // create-or-open
  if (name) { const o = K.named.get(name.replace(/^(global|local)\\/i, '')); if (o) { if (o.type !== type) return fail(6); setErr(183); return newHandle(o); } }
  const o = mk(); if (name) { o.name = name.replace(/^(global|local)\\/i, ''); K.named.set(o.name, o); } setErr(0); return newHandle(o);
};
const openNamed = (type, name) => { const o = K.named.get(name?.replace(/^(global|local)\\/i, '')); return o?.type === type ? newHandle(o) : fail(2); };

// ---- code pages -------------------------------------------------------------------------------
const OEM = '\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00a2\u00a3\u00a5\u20a7\u0192\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u2310\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb\u2591\u2592\u2593\u2502\u2524\u2561\u2562\u2556\u2555\u2563\u2551\u2557\u255d\u255c\u255b\u2510\u2514\u2534\u252c\u251c\u2500\u253c\u255e\u255f\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u2567\u2568\u2564\u2565\u2559\u2558\u2552\u2553\u256b\u256a\u2518\u250c\u2588\u2584\u258c\u2590\u2580\u03b1\u00df\u0393\u03c0\u03a3\u03c3\u00b5\u03c4\u03a6\u0398\u03a9\u03b4\u221e\u03c6\u03b5\u2229\u2261\u00b1\u2265\u2264\u2320\u2321\u00f7\u2248\u00b0\u2219\u00b7\u221a\u207f\u00b2\u25a0\u00a0';
const OEMR = new Map([...OEM].map((c, i) => [c.charCodeAt(0), i + 128]));
export const oem = b => b < 128 ? String.fromCharCode(b) : OEM[b - 128];
const td = {}, dec = cp => td[cp] ??= new TextDecoder({ 65001: 'utf-8', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 1251: 'windows-1251', 1250: 'windows-1250', 1253: 'windows-1253', 1254: 'windows-1254', 1255: 'windows-1255', 1256: 'windows-1256', 1257: 'windows-1257', 1258: 'windows-1258', 874: 'windows-874', 866: 'ibm866', 28591: 'windows-1252', 20127: 'windows-1252' }[cp] ?? 'windows-1252');
const cpn = cp => { cp >>>= 0; return cp === 0 || cp === 3 ? 1252 : cp === 1 ? 437 : cp; };
const enc = new TextEncoder();

// ---- locale -----------------------------------------------------------------------------------
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const LOC = { 1: '0409', 2: 'English (United States)', 3: 'ENU', 4: 'English', 5: '1', 6: 'United States', 7: 'USA', 8: 'United States', 9: '0409', 0xa: '1', 0xb: '437', 0xc: ',', 0xd: '1', 0xe: '.', 0xf: ',', 0x10: '3;0', 0x11: '2', 0x12: '1', 0x13: '0123456789', 0x14: '$', 0x15: 'USD', 0x16: '.', 0x17: ',', 0x18: '3;0', 0x19: '2', 0x1a: '2', 0x1b: '0', 0x1c: '0', 0x1d: '/', 0x1e: ':', 0x1f: 'M/d/yyyy', 0x20: 'dddd, MMMM dd, yyyy', 0x21: '0', 0x22: '0', 0x23: '0', 0x24: '1', 0x25: '0', 0x26: '0', 0x27: '0', 0x28: 'AM', 0x29: 'PM', 0x50: '', 0x51: '-', 0x59: 'en', 0x5a: 'US', 0x1001: 'English', 0x1002: 'United States', 0x1003: 'h:mm:ss tt', 0x1004: '1252', 0x1005: '0', 0x1006: '1', 0x1009: '1', 0x100a: '0', 0x100b: '1', 0x100c: '6', 0x100d: '0', 0x1010: '1', 0x1011: '10000', 0x1012: '037' };
DAYS.forEach((d, i) => { LOC[0x2a + (i + 6) % 7] = d; LOC[0x31 + (i + 6) % 7] = d.slice(0, 3); }); MON.forEach((m, i) => { LOC[0x38 + i] = m; LOC[0x44 + i] = m.slice(0, 3); });
const p2 = v => String(v).padStart(2, '0');
export function fmtDate(f, y, m, wd, d) {
  return f.replace(/'([^']*)'|d{1,4}|M{1,4}|y{1,4}|gg?/g, (t, q) => q !== undefined ? q : t[0] === 'd' ? [d, p2(d), DAYS[wd].slice(0, 3), DAYS[wd]][t.length - 1] : t[0] === 'M' ? [m, p2(m), MON[m - 1].slice(0, 3), MON[m - 1]][t.length - 1] : t[0] === 'y' ? t.length > 2 ? y : p2(y % 100) : '');
}
const fmtTime = (f, h, m, s) => f.replace(/'([^']*)'|h{1,2}|H{1,2}|m{1,2}|s{1,2}|t{1,2}/g, (t, q) => q !== undefined ? q : ({ h: x => x[1] ? p2(h % 12 || 12) : h % 12 || 12, H: x => x[1] ? p2(h) : h, m: x => x[1] ? p2(m) : m, s: x => x[1] ? p2(s) : s, t: x => (h < 12 ? 'AM' : 'PM').slice(0, x.length) })[t[0]](t));
const HRES = { 0x80004001: 'Not implemented', 0x80004002: 'No such interface supported', 0x80004003: 'Invalid pointer', 0x80004004: 'Operation aborted', 0x80004005: 'Unspecified error', 0x8000ffff: 'Catastrophic failure', 0x80020003: 'Member not found.', 0x80020005: 'Type mismatch.', 0x80020006: 'Unknown name.', 0x80020008: 'Bad variable type.', 0x80020009: 'Exception occurred.', 0x8002000e: 'Invalid number of parameters.', 0x80040154: 'Class not registered', 0x800401f3: 'Invalid class string' };
const ERR = { 0: 'The operation completed successfully.', 1: 'Incorrect function.', 2: 'The system cannot find the file specified.', 3: 'The system cannot find the path specified.', 5: 'Access is denied.', 6: 'The handle is invalid.', 8: 'Not enough storage is available to process this command.', 13: 'The data is invalid.', 18: 'There are no more files.', 19: 'The media is write protected.', 32: 'The process cannot access the file because it is being used by another process.', 80: 'The file exists.', 87: 'The parameter is incorrect.', 112: 'There is not enough space on the disk.', 122: 'The data area passed to a system call is too small.', 126: 'The specified module could not be found.', 127: 'The specified procedure could not be found.', 183: 'Cannot create a file when that file already exists.', 193: '%1 is not a valid Win32 application.', 1400: 'Invalid window handle.' };

// ---- private profile (INI) --------------------------------------------------------------------
const ini = f => { const n = K.vfs.get(/[\\/]/.test(f) ? abs(f) : 'C:\\WINDOWS\\' + f); return n?.data ? new TextDecoder(n.data.len > 1 && n.data.bytes()[0] === 0xff ? 'utf-16le' : 'windows-1252').decode(n.data.bytes()) : null; };
export function iniParse(f) { const o = new Map(); let s = null; for (let l of (ini(f) ?? '').split(/\r?\n/)) { l = l.trim(); let m; if (m = l.match(/^\[(.*?)\]/)) { s = m[1].toLowerCase(); if (!o.has(s)) o.set(s, { n: m[1], v: new Map(), l: [] }); } else if (s !== null && l && l[0] !== ';') { const i = l.indexOf('='); o.get(s).l.push(i < 0 ? l : l.slice(0, i).trim() + '=' + l.slice(i + 1).trim()); if (i >= 0) { const k = l.slice(0, i).trim(); if (!o.get(s).v.has(k.toLowerCase())) o.get(s).v.set(k.toLowerCase(), [k, l.slice(i + 1).trim()]); } } } return o; }
function iniWrite(f, sec, key, val) {
  const L = (ini(f) ?? '').split(/\r?\n/), S = sec?.toLowerCase(); if (L.at(-1) === '') L.pop();
  let i = L.findIndex(l => l.trim().toLowerCase() === `[${S}]`);
  if (i < 0) { if (key === null || val === null) return 1; if (L.length && L.at(-1).trim()) L.push(''); L.push(`[${sec}]`, `${key}=${val}`); }
  else {
    let e = i + 1; while (e < L.length && L[e].trim()[0] !== '[') e++;
    if (key === null) L.splice(i, e - i);
    else { const j = L.findIndex((l, q) => q > i && q < e && l.split('=')[0].trim().toLowerCase() === key.toLowerCase()); if (j >= 0) val === null ? L.splice(j, 1) : L[j] = `${key}=${val}`; else if (val !== null) { while (e > i + 1 && !L[e - 1].trim()) e--; L.splice(e, 0, `${key}=${val}`); } }
  }
  const s = L.join('\r\n') + '\r\n';
  return K.vfs.put(/[\\/]/.test(f) ? abs(f) : 'C:\\WINDOWS\\' + f, Uint8Array.from(s, c => c2a(c.charCodeAt(0)))) ? 1 : fail(5);
}
const multi = (C, p, l, n) => { const s = l.join('\0') + (l.length ? '\0' : ''); if (s.length + 1 > n) { const t = s.slice(0, n - 2); C.raw(p, t); C.raw(p + t.length * C.sz, '\0\0'); return n - 2; } C.raw(p, s + '\0'); return s.length; };
const nameOf = (p, C) => p ? C.s(p) : null;
const heapOf = h => P.heaps.get(h) ?? P.heap;
const procOf = h => { const p = H(h, 'Process'); return p; };
const modOf = h => pe.modAt(h);
export const exeMod = () => P.mods.find(m => m.exe);

api('kernel32', {
  GetLastError() { return getErr(); }, SetLastError(e) { setErr(e); },
  GetTickCount() { return ticks(); },
  QueryPerformanceCounter(p) { w64(p, Math.round(now() * 3579.545)); return 1; }, QueryPerformanceFrequency(p) { w64(p, 3579545); return 1; },
  GetSystemTimeAsFileTime(p) { w64(p, ft(Date.now())); }, GetSystemTime(p) { systime(p, new Date()); }, GetLocalTime(p) { const t = Date.now(); systime(p, new Date(t - tzo(t))); },
  SetLocalTime(p) { return 1; }, SetSystemTime(p) { return 1; },
  SystemTimeToFileTime(s, f) { const t = rsystime(s); if (r16(s) < 1601 || r16(s + 2) - 1 >>> 0 > 11) return fail(87); w64(f, ft(t)); return 1; },
  FileTimeToSystemTime(f, s) { systime(s, new Date(unft(r64(f)))); return 1; },
  FileTimeToLocalFileTime(a, b) { const v = r64(a); w64(b, v - BigInt(tzo(unft(v))) * 10000n); return 1; }, LocalFileTimeToFileTime(a, b) { const v = r64(a); w64(b, v + BigInt(tzo(unft(v))) * 10000n); return 1; },
  CompareFileTime(a, b) { const x = r64(a), y = r64(b); return x < y ? -1 : x > y ? 1 : 0; },
  FileTimeToDosDateTime(f, d, t) { const x = new Date(Math.ceil(unft(r64(f)) / 2000) * 2000); w16(d, x.getUTCFullYear() - 1980 << 9 | x.getUTCMonth() + 1 << 5 | x.getUTCDate()); w16(t, x.getUTCHours() << 11 | x.getUTCMinutes() << 5 | x.getUTCSeconds() >> 1); return 1; },
  DosDateTimeToFileTime(d, t, f) { d &= 0xffff; t &= 0xffff; w64(f, ft(Date.UTC(1980 + (d >> 9), (d >> 5 & 15) - 1, d & 31, t >> 11, t >> 5 & 63, (t & 31) * 2))); return 1; },
  GetTimeZoneInformation(p) { u8.fill(0, p, p + 172); const z = zone(); w32(p, z.bias); W.put(p + 4, z.std); W.put(p + 88, z.day); w32(p + 168, z.dl); z.sd.forEach((v, i) => w16(p + 68 + 2 * i, v)); z.dd.forEach((v, i) => w16(p + 152 + 2 * i, v)); return !z.dl ? 0 : new Date().getTimezoneOffset() === z.bias ? 1 : 2; },
  SystemTimeToTzSpecificLocalTime(z, a, b) { const t = rsystime(a); systime(b, new Date(t - tzo(t))); return 1; },
  // processes & threads
  GetCurrentProcess() { return -1; }, GetCurrentThread() { return -2; }, GetCurrentProcessId() { return P.id; }, GetCurrentThreadId() { return T.id; },
  GetProcessId(h) { return procOf(h)?.id ?? 0; }, GetThreadId(h) { return H(h, 'Thread')?.id ?? 0; },
  ExitProcess: function* (code) { yield* shutdown(); throw new Exit(code); },
  TerminateProcess(h, code) { const p = procOf(h); if (!p) return fail(6); if (p === P) throw new Exit(code); endProcess(p, code); return 1; },
  CreateThread(sa, stack, start, param, flags, pid) { const t = createThread(P, t => threadMain(t, start, param), stack); if (flags & 4) t.susp = 1; if (pid) w32(pid, t.id); return newHandle(t); },
  ExitThread: function* (code) { yield* threadExit(code); },
  TerminateThread(h, code) { const t = H(h, 'Thread'); if (!t) return fail(6); const self = t === T; endThread(t, code); if (self) R[20] = 1; return 1; },
  SuspendThread(h) { const t = H(h, 'Thread'); if (!t) return fail(6, -1); const o = t.susp++; if (t === T) R[20] = 1; return o; }, ResumeThread(h) { const t = H(h, 'Thread'); if (!t) return fail(6, -1); const o = t.susp; if (o) t.susp--; wake(); return o; },
  GetExitCodeThread(h, p) { const t = H(h, 'Thread'); if (!t) return fail(6); w32(p, t.exit); return 1; }, GetExitCodeProcess(h, p) { const q = procOf(h); if (!q) return fail(6); w32(p, q.exit); return 1; },
  SetThreadPriority(h, v) { const t = H(h, 'Thread'); if (t) t.pri = v; return 1; }, GetThreadPriority(h) { return H(h, 'Thread')?.pri ?? 0x7fffffff; },
  GetThreadTimes(h, a, b, c, d) { const t = H(h, 'Thread') ?? T; w64(a, ft(Date.now() - now() + t.t0)); w64(b, 0); w64(c, 0); w64(d, Math.round(t.cpu * 1e4)); return 1; },
  GetProcessTimes(h, a, b, c, d) { w64(a, ft(P.t0)); w64(b, 0); w64(c, 0); w64(d, Math.round(T.cpu * 1e4)); return 1; },
  *Sleep(ms) { yield { until: ms === 0 ? 0 : until(ms) }; }, *SleepEx(ms, al) { if (al && T.apc.length) { yield* apcs(); return 0xc0; } const r = yield { until: ms === 0 ? 0 : until(ms), alert: al }; if (r === 0xc0) yield* apcs(); return r; },
  *SwitchToThread() { yield { until: 0 }; return 1; },
  QueueUserAPC(f, h, d) { const t = H(h, 'Thread'); if (!t) return 0; t.apc.push([f, d]); wake(); return 1; },
  // synchronisation
  *WaitForSingleObject(h, ms) { const o = H(h); if (!o) return fail(6, -1); return yield* waitFor([o], false, ms); }, *WaitForSingleObjectEx(h, ms, al) { const o = H(h); if (!o) return fail(6, -1); return yield* waitFor([o], false, ms, al); },
  *WaitForMultipleObjects(n, p, all, ms) { const l = []; for (let i = 0; i < n; i++) l.push(H(r32(p + 4 * i))); if (l.some(x => !x)) return fail(6, -1); return yield* waitFor(l, all, ms); }, *WaitForMultipleObjectsEx(n, p, all, ms, al) { const l = []; for (let i = 0; i < n; i++) l.push(H(r32(p + 4 * i))); if (l.some(x => !x)) return fail(6, -1); return yield* waitFor(l, all, ms, al); },
  *SignalObjectAndWait(a, b, ms, al) { const o = H(a); if (o.type === 'Event') o.set = true; else if (o.type === 'Mutex') { if (!--o.n) o.owner = null; } else o.n++; wake(); return yield* waitFor([H(b)], false, ms, al); },
  SetEvent(h) { const e = H(h, 'Event'); if (!e) return fail(6); e.set = true; wake(); return 1; }, ResetEvent(h) { const e = H(h, 'Event'); if (!e) return fail(6); e.set = false; return 1; }, PulseEvent(h) { const e = H(h, 'Event'); if (!e) return fail(6); e.set = true; for (const t of K.threads) if (t.wait?.test) { const r = t.wait.test(t); if (r !== undefined && r !== false) { t.wait.test = () => r; if (!e.manual) break; } } e.set = false; wake(); return 1; },
  ReleaseMutex(h) { const m = H(h, 'Mutex'); if (!m) return fail(6); if (m.owner !== T) return fail(288); if (!--m.n) { m.owner = null; wake(); } return 1; },
  ReleaseSemaphore(h, n, p) { const s = H(h, 'Semaphore'); if (!s) return fail(6); if (s.n + n > s.max) return fail(298); if (p) w32(p, s.n); s.n += n; wake(); return 1; },
  InitializeCriticalSection(p) { wn(p, 0, -1, 0, 0, 0, 0); }, InitializeCriticalSectionAndSpinCount(p, n) { wn(p, 0, -1, 0, 0, 0, 0); return 1; }, InitializeCriticalSectionEx(p, n, f) { wn(p, 0, -1, 0, 0, 0, 0); return 1; }, SetCriticalSectionSpinCount(p, n) { return 0; }, DeleteCriticalSection(p) { wn(p, 0, -1, 0, 0, 0, 0); },
  EnterCriticalSection(p) { const q = p >> 2, t = T.id; if (!s32[q + 3] || s32[q + 3] === t) { s32[q + 1]++; s32[q + 2]++; s32[q + 3] = t; return 0; } return enterCS(p); },
  TryEnterCriticalSection(p) { const o = r32(p + 12); if (o && o !== T.id) return 0; w32(p + 4, r32(p + 4) + 1); w32(p + 8, r32(p + 8) + 1); w32(p + 12, T.id); return 1; },
  LeaveCriticalSection(p) { const q = p >> 2; s32[q + 1]--; if (--s32[q + 2] <= 0) { s32[q + 2] = 0; s32[q + 3] = 0; if (P.cswait) wake(); } },
  InterlockedIncrement(p) { const v = r32(p) + 1 | 0; w32(p, v); return v; }, InterlockedDecrement(p) { const v = r32(p) - 1 | 0; w32(p, v); return v; }, InterlockedExchange(p, v) { const o = r32(p); w32(p, v); return o; }, InterlockedExchangeAdd(p, v) { const o = r32(p); w32(p, o + v); return o; }, InterlockedCompareExchange(p, x, c) { const o = r32(p); if (o === c) w32(p, x); return o; },
  QueryDepthSList(h) { let n = 0; for (let e = r32(h); e && n < 65535; e = r32(e)) n++; return n; }, InitializeSListHead(p) { w64(p, 0); }, InterlockedPushEntrySList(h, e) { const o = r32(h); w32(e, o); w32(h, e); return o; }, InterlockedPopEntrySList(h) { const o = r32(h); if (o) w32(h, r32(o)); return o; }, InterlockedFlushSList(h) { const o = r32(h); w32(h, 0); return o; },
  TlsAlloc() { const t = P.tls ??= []; let i = t.indexOf(false); if (i < 0) { i = t.length; if (i >= 1088) return fail(8, -1); } t[i] = true; for (const x of P.threads) tlsSet(x, i, 0); return i; },
  TlsFree(i) { if (!P.tls?.[i]) return fail(87); P.tls[i] = false; return 1; },
  TlsGetValue(i) { s32[R[14] + 0x34 >> 2] = 0; return i >>> 0 < 64 ? s32[(R[14] + 0xe10 >> 2) + i] : T.tls.get(i) ?? 0; }, TlsSetValue(i, v) { tlsSet(T, i, v); return 1; },
  FlsAlloc(cb) { const i = (P.fls ??= []).length; P.fls.push(cb); return i; }, FlsFree(i) { return 1; }, FlsGetValue(i) { return T.tls.get('f' + i) ?? 0; }, FlsSetValue(i, v) { T.tls.set('f' + i, v); return 1; },
  CloseHandle(h) { if (h === -1 || h === -2) return 1; return closeHandle(h) ? 1 : fail(6); },
  DuplicateHandle(sp, h, dp, out, acc, inh, opt) { const o = H(h); if (!o) return fail(6); const d = procOf(dp); if (!d) return fail(6); const v = d === P ? newHandle(o) : within(d, () => newHandle(o, d)); if (inh) within(d, () => inherit(v, 1)); if (out) w32(out, v); if (opt & 1) closeHandle(h); return 1; },
  GetHandleInformation(h, p) { if (!H(h)) return fail(6); w32(p, P.hinh?.has(h >> 2) ? 1 : 0); return 1; }, SetHandleInformation(h, m, f) { if (!H(h)) return fail(6); if (m & 1) inherit(h, f & 1); return 1; },
  // fibers
  ConvertThreadToFiber(p) { const f = malloc(16); w32(f, p); T.fiber = f; (P.fib ??= new Map()).set(f, {}); w32(teb() + 0x10, f); return f; }, 
  CreateFiber(stack, start, param) { const n = Math.max(stack, 0x10000) + 0xfff & ~0xfff, b = P.vm.alloc(0, n, 4, 'stack'), f = malloc(16); w32(f, param); const c = new Uint8Array(416), q = new Int32Array(c.buffer); const sp = b + n - 64; s32[sp >> 2] = P.hle; s32[(sp >> 2) + 1] = param; q[4] = sp; q[8] = start; q[9] = 3; q[12] = 1; q[13] = 1; q[14] = teb(); q[17] = 0x27f; q[19] = 0x1f80; (P.fib ??= new Map()).set(f, { ctx: c, frames: [], b, n, seh: -1 }); return f; },
  DeleteFiber(f) { const o = P.fib?.get(f); if (o?.b) P.vm.free(o.b); P.fib?.delete(f); mfree(f); },
  SwitchToFiber(f) { const o = P.fib.get(T.fiber), n = P.fib.get(f), sp = SP; R[4] = sp + 8; R[8] = r32(sp); o.ctx = u8.slice(P.cpu, P.cpu + 416); o.frames = T.frames; o.seh = r32(teb()); u8.set(n.ctx, P.cpu); T.frames = n.frames; w32(teb(), n.seh); if (n.b) { w32(teb() + 4, n.b + n.n); w32(teb() + 8, n.b); } T.fiber = f; w32(teb() + 0x10, f); return rt.REDIRECT; },
  // memory
  GetProcessHeap() { return P.heap.h; }, HeapCreate(f, i, m) { const h = new Heap(P.heaps.size + 1 & 0xffff), a = malloc(64); h.h = a; P.heaps.set(a, h); return a; }, HeapDestroy(h) { const o = P.heaps.get(h); if (!o || o === P.heap) return fail(6); o.destroy(); P.heaps.delete(h); return 1; },
  HeapAlloc(h, f, n) { const p = heapOf(h).alloc(n, f & 8); if (!p) { if (f & 4) throw new Fault(0xC0000017 | 0, 0); return fail(8); } return p; }, HeapFree(h, f, p) { return heapOf(h).free(p) ? 1 : fail(87); }, HeapReAlloc(h, f, p, n) { return heapOf(h).realloc(p, n >>> 0, f & 8, f & 16) || fail(8); }, HeapSize(h, f, p) { return p ? heapOf(h).size(p) : -1; }, HeapValidate(h, f, p) { return 1; }, HeapCompact(h, f) { return 0x100000; }, HeapLock(h) { return 1; }, HeapUnlock(h) { return 1; }, HeapWalk(h, p) { return fail(259); }, HeapSetInformation(h, c, p, n) { return 1; }, HeapQueryInformation(h, c, p, n, r) { if (p) w32(p, 0); return 1; }, GetProcessHeaps(n, p) { let i = 0; for (const h of P.heaps.keys()) if (i < n) w32(p + 4 * i++, h); return P.heaps.size; },
  GlobalAlloc(f, n) { return galloc(f, n); }, GlobalFree(h) { return gfree(h); }, GlobalReAlloc(h, n, f) { return grealloc(h, n, f); }, GlobalLock(h) { return h & 2 ? h & 3 ? s32[(h & ~3) >> 2] : h : h; }, GlobalUnlock(h) { return fail(0); }, GlobalSize(h) { return gsize(h); }, GlobalHandle(p) { return P.ghandles?.get(p) ?? p; }, GlobalFlags(h) { return 0; }, GlobalCompact(n) { return 0x1000000; },
  LocalAlloc(f, n) { return galloc(f, n); }, LocalFree(h) { return gfree(h); }, LocalReAlloc(h, n, f) { return grealloc(h, n, f); }, LocalLock(h) { return h & 2 ? s32[(h & ~3) >> 2] : h; }, LocalUnlock(h) { return fail(0); }, LocalSize(h) { return gsize(h); }, LocalHandle(p) { return P.ghandles?.get(p) ?? p; }, LocalFlags(h) { return 0; },
  VirtualAlloc(a, n, t, prot) {
    n >>>= 0; if (!n) return fail(87);
    const r = a ? P.vm.find(a) : null;
    if (r) { if (t & 0x1000) { const s = a - a % 4096, e = Math.min(a + n + 4095 & ~4095, r.b + r.n); if (a + n > r.b + r.n) return fail(487); P.vm.protect(s, e - s, prot & 0xff); return s; } if (t & 0x2000) return fail(487); return a; }
    const b = P.vm.alloc(a ? a & ~0xffff : 0, a ? n + (a & 0xffff) : n, prot & 0xff, 'private'); if (!b) return fail(a ? 487 : 8); if (!(t & 0x1000)) { P.vm.flags(b, n, 0); P.vm.find(b).reserve = true; } return b;
  },
  VirtualFree(a, n, t) { const r = P.vm.find(a); if (!r) return fail(487); if (t & 0x8000) return n ? fail(87) : a === r.b && P.vm.free(a) ? 1 : fail(487); n = n || r.n; const s = a & ~4095, e = Math.min(a + n + 4095 & ~4095, r.b + r.n); u8.fill(0, s, e); P.vm.flags(s, e - s, 0); return 1; },
  VirtualProtect(a, n, prot, old) { const o = P.vm.protect(a, n, prot & 0xff); if (!o) return fail(487); if (old) w32(old, o); return 1; }, VirtualProtectEx(h, a, n, prot, old) { return within(procOf(h), () => P.vm.protect(a, n, prot & 0xff)) ? 1 : fail(487); },
  VirtualQuery(a, p, n) { return vquery(a, p); }, VirtualQueryEx(h, a, p, n) { return vquery(a, p); }, VirtualLock(a, n) { return 1; }, VirtualUnlock(a, n) { return 1; },
  VirtualAllocEx(h, a, n, t, prot) { return within(procOf(h), () => P.vm.alloc(a, n, prot & 0xff)); }, VirtualFreeEx(h, a, n, t) { return within(procOf(h), () => P.vm.free(a)) ? 1 : 0; },
  ReadProcessMemory(h, a, b, n, out) { const p = procOf(h); if (!p) return fail(6); const d = within(p, () => P.vm.ok(a, n) ? u8.slice(a, a + n) : null); if (!d) return fail(299); u8.set(d, b); if (out) w32(out, n); return 1; }, WriteProcessMemory(h, a, b, n, out) { const p = procOf(h); if (!p) return fail(6); const d = u8.slice(b, b + n); within(p, () => { u8.set(d, a); P.x.invalidate(a, a + n); }); if (out) w32(out, n); return 1; },
  FlushInstructionCache(h, a, n) { if (a) P.x.invalidate(a, a + n); return 1; },
  IsBadReadPtr(p, n) { return n && !P.vm.ok(p, n) ? 1 : 0; }, IsBadWritePtr(p, n) { return n && !P.vm.ok(p, n) ? 1 : 0; }, IsBadCodePtr(p) { return P.vm.ok(p) ? 0 : 1; }, IsBadStringPtrA(p, n) { return P.vm.ok(p) ? 0 : 1; }, IsBadStringPtrW(p, n) { return P.vm.ok(p) ? 0 : 1; }, IsBadHugeReadPtr(p, n) { return n && !P.vm.ok(p, n) ? 1 : 0; }, IsBadHugeWritePtr(p, n) { return n && !P.vm.ok(p, n) ? 1 : 0; },
  GlobalMemoryStatus(p) { const m = P.maxMem; wn(p, 32, 40, m, m * .6, m * 2, m * 1.5, 0x7ffe0000, 0x70000000); }, GlobalMemoryStatusEx(p) { const m = P.maxMem; w32(p + 4, 40); [m, m * .6, m * 2, m * 1.5, 0x7ffe0000, 0x70000000, 0].forEach((v, i) => w64(p + 8 + 8 * i, Math.floor(v))); return 1; },
  GetSystemInfo(p) { wn(p, 0, 4096, 0x400000, 0x7ffeffff, 1, 1, 586, 65536, 0x0d080006); }, GetNativeSystemInfo(p) { wn(p, 0, 4096, 0x400000, 0x7ffeffff, 1, 1, 586, 65536, 0x0d080006); },
  GetProcessWorkingSetSize(h, a, b) { w32(a, 0x32000); w32(b, 0x159000); return 1; }, SetProcessWorkingSetSize(h, a, b) { return 1; }, 
  // modules
  GetProcAddress(h, name) { const m = modOf(h); if (!m) return fail(126); const n = name >>> 16 ? rs(name) : name & 0xffff, a = pe.sym(m, n); if (!a && K.cfg.debug) K.host.log(`GetProcAddress miss ${m.file}!${n}`); return a || fail(127); },
  *FreeLibrary(h) { const m = modOf(h); if (!m) return fail(126); if (--m.refs <= 0 && !m.lib && !m.exe) { yield* pe.init(m, 0, 0); P.mods = P.mods.filter(x => x !== m); P.vm.free(m.base); } return 1; },
  *FreeLibraryAndExitThread(h, code) { yield* threadExit(code); }, DisableThreadLibraryCalls(h) { const m = modOf(h); if (m) m.noThread = true; return 1; },
  FindResourceA(h, n, t) { return fres(h, t, n, A); }, FindResourceW(h, n, t) { return fres(h, t, n, W); }, FindResourceExA(h, t, n, l) { return fres(h, t, n, A, l & 0xffff || undefined); }, FindResourceExW(h, t, n, l) { return fres(h, t, n, W, l & 0xffff || undefined); },
  LoadResource(h, r) { const m = modOf(h); return r && m ? m.base + r32(r) : 0; }, LockResource(p) { return p; }, SizeofResource(h, r) { return r ? r32(r + 4) : 0; }, FreeResource(p) { return 0; },
  *EnumResourceNamesA(h, t, cb, lp) { return yield* enumres(h, t, cb, lp, A); }, *EnumResourceNamesW(h, t, cb, lp) { return yield* enumres(h, t, cb, lp, W); }, *EnumResourceTypesA(h, cb, lp) { const m = modOf(h); for (const [n] of pe.rlist(m)) if (!(yield [cb, h, typeof n === 'string' ? lit(n) : n, lp])) break; return 1; },
  *EnumResourceLanguagesA(h, t, n, cb, lp) { yield [cb, h, t, n, 0x409, lp]; return 1; }, *EnumResourceLanguagesW(h, t, n, cb, lp) { yield [cb, h, t, n, 0x409, lp]; return 1; },
  // files
  *ReadFile(h, p, n, out, ov) {
    const f = io(h); if (out) w32(out, 0); if (!f) return fail(6); if (f.node?.kids) return fail(1);
    if (ov && f.ftype === 1) f.pos = r32(ov + 8) >>> 0;
    if (f.ftype === 3 && !f.pipe) return fail(5); if (f.srv && !f.on) return fail(536); if (f.ftype === 3 && !f.avail() && ov && f.ovl) return pending(f, ov, p, n); if (f.ftype === 3 && !f.avail()) yield { test: () => f.avail() || undefined };
    if (f.type === 'Con') { n = yield* f.readText(p, n, A); }
    else { if (f.node?.locks && locked(f, f.pos, n >>> 0, 0)) return fail(33); n = f.read(p, n >>> 0); if (P.vm.find(p)?.prot & 0xf0) P.x.invalidate(p, p + n); }
    if (f.ftype === 3 && !n && f.pipe.wclosed && !f.pipe.q.length) return fail(109); if (f.more) { if (out) w32(out, n); return fail(234); } if (ov && !n && f.ftype === 1) return fail(38);
    if (out) w32(out, n); if (ov) complete(f, ov, n); return 1;
  },
  WriteFile(h, p, n, out, ov) { const f = io(h); if (!f) return fail(6); if (ov && f.ftype === 1 && r32(ov + 8) !== -1) f.pos = r32(ov + 8) >>> 0; if (f.type === 'File' && f.ftype === 1 && !(f.access & 0x50000006)) return fail(5); if (f.node?.locks && locked(f, f.pos, n >>> 0, 1)) return fail(33); const r = f.write(p, n >>> 0); if (r < 0) return fail(r === -1 ? 112 : 232); if (out) w32(out, r); if (ov) complete(f, ov, r); if (f.ftype === 3 && !ov && f.full()) return (function* () { yield { test: () => !f.full() || undefined }; return 1; })(); return 1; },
  *ReadFileEx(h, p, n, ov, cb) { const f = io(h); f.pos = r32(ov + 8) >>> 0; const c = f.read(p, n); wn(ov, 0, c); T.apc.push([cb, 0, c, ov]); return 1; },
  *GetOverlappedResult(h, ov, p, w) { if (r32(ov) === 0x103) { if (!w) return fail(996); const q = P; yield { test: () => within(q, () => r32(ov) !== 0x103) || undefined }; } if (p) w32(p, r32(ov + 4)); const e = r32(ov) & 0xffff; return e ? fail(e) : 1; }, CancelIo(h) { const f = H(h); if (f?.pipe) { const l = f.pipe.wait.filter(w => w.p === P); f.pipe.wait = f.pipe.wait.filter(w => w.p !== P); for (const w of l) complete(f, w.ov, 0, 995); } return 1; }, HasOverlappedIoCompleted(p) { return 1; },
  SetFilePointer(h, lo, hi, m) { const f = H(h, 'File'); if (!f) return fail(6, -1); const d = hi ? lo + 0 + r32(hi) * 4294967296 + (lo < 0 ? 4294967296 : 0) : lo; const p = (m === 1 ? f.pos : m === 2 ? f.node.size : 0) + (hi ? d : m ? lo : lo); if (p < 0) return fail(131, -1); f.pos = p; if (hi) w32(hi, Math.floor(p / 4294967296)); setErr(0); return p | 0; },
  SetFilePointerEx(h, lo, hi, out, m) { const f = H(h, 'File'); if (!f) return fail(6); const p = (m === 1 ? f.pos : m === 2 ? f.node.size : 0) + (lo >>> 0) + hi * 4294967296; if (p < 0) return fail(131); f.pos = p; if (out) w64(out, p); return 1; },
  SetEndOfFile(h) { const f = H(h, 'File'); if (!f) return fail(6); const grew = f.pos - f.node.size; if (!K.vfs.room(grew)) return fail(112); f.node.data.resize(f.pos); K.vfs.touch(f.node, grew); return 1; },
  GetFileSize(h, hi) { const f = H(h, 'File'); if (!f) return fail(6, -1); if (hi) w32(hi, 0); setErr(0); return f.node?.size | 0; }, GetFileSizeEx(h, p) { const f = H(h, 'File'); if (!f) return fail(6); w64(p, f.node.size); return 1; },
  GetFileType(h) { const f = io(h); return f ? f.ftype : fail(6); }, FlushFileBuffers(h) { return 1; }, LockFile(h, a, b, c, d) { return lockf(H(h), a, b, c, d, 1); }, UnlockFile(h, a, b, c, d) { return unlockf(H(h), a, b, c, d); }, *LockFileEx(h, f, r, a, b, o) { const x = H(h), g = () => lockf(x, r32(o + 8), r32(o + 12), a, b, f & 2); if (g()) return 1; if (f & 1) return fail(33); yield { test: () => g() || undefined }; return 1; }, UnlockFileEx(h, r, a, b, o) { return unlockf(H(h), r32(o + 8), r32(o + 12), a, b); },
  GetFileTime(h, c, a, w) { const f = H(h, 'File'); if (!f) return fail(6); if (c) w64(c, ft(f.node.ctime)); if (a) w64(a, ft(f.node.mtime)); if (w) w64(w, ft(f.node.mtime)); return 1; }, SetFileTime(h, c, a, w) { const f = H(h, 'File'); if (!f) return fail(6); if (c) f.node.ctime = unft(r64(c)); if (w) f.node.mtime = unft(r64(w)); K.vfs.touch(f.node); return 1; },
  GetFileInformationByHandle(h, p) { const f = H(h, 'File'); if (!f) return fail(6); filedata(p, f.node); const s = f.node.size; wn(p + 28, 0x51D05, 0, s, 1, 0, f.node.ino ??= K.nextId += 4); return 1; },
  FindNextFileA(h, p) { return fnext(h, p, A); }, FindNextFileW(h, p) { return fnext(h, p, W); }, FindClose(h) { return closeHandle(h) ? 1 : fail(6); }, FindCloseChangeNotification(h) { return 1; }, FindNextChangeNotification(h) { return 1; },
  GetLogicalDrives() { let m = 0; for (const d of K.vfs.drives.keys()) m |= 1 << d.charCodeAt(0) - 65; return m; }, SetErrorMode(m) { const o = P.emode | 0; P.emode = m; return o; }, SetHandleCount(n) { return n; }, AreFileApisANSI() { return 1; }, SetFileApisToOEM() {}, SetFileApisToANSI() {},
  CreatePipe(r, w, sa, n) { const p = new Pipe(), i = inhsa(sa); w32(r, inherit(newHandle(new PipeEnd(p, null)), i)); w32(w, inherit(newHandle(new PipeEnd(null, p)), i)); return 1; }, PeekNamedPipe(h, p, n, rd, av, left) { const f = H(h, 'File'); if (!f?.pipe) return fail(6); if (!f.pipe.n && f.pipe.wclosed) return fail(109); if (p && n) { let k = 0; for (const b of f.pipe.q) { const c = Math.min(b.length, n - k); u8.set(b.subarray(0, c), p + k); k += c; if (k >= n) break; } if (rd) w32(rd, k); } else if (rd) w32(rd, 0); if (av) w32(av, f.pipe.n); if (left) w32(left, 0); return 1; },
  MapViewOfFile(h, acc, hi, lo, n) { return mapview(h, acc, lo >>> 0, n >>> 0, 0); }, MapViewOfFileEx(h, acc, hi, lo, n, at) { return mapview(h, acc, lo >>> 0, n >>> 0, at); },
  UnmapViewOfFile(p) { const v = P.views?.get(p); if (!v) return fail(487); flushview(v); if (--v.refs) return 1; for (const [k, x] of P.views) if (x === v) P.views.delete(k); v.s.views.delete(v); P.vm.free(v.b); return 1; }, FlushViewOfFile(p, n) { const v = P.views?.get(p); if (v) flushview(v); return 1; },
  // misc
  GetVersion() { return 0x0a280105; }, IsDebuggerPresent() { return 0; }, DebugBreak() { throw new Fault(0x80000003 | 0, 0); }, CheckRemoteDebuggerPresent(h, p) { w32(p, 0); return 1; }, IsProcessorFeaturePresent(f) { return [3, 6, 8, 10, 2].includes(f) ? 1 : 0; }, IsWow64Process(h, p) { w32(p, 0); return 1; }, 
  MulDiv(a, b, c) { if (!c) return -1; const v = BigInt(a) * BigInt(b), d = BigInt(c), n = (v < 0n) !== (d < 0n), q = ((v < 0n ? -v : v) + (d < 0n ? -d : d) / 2n) / (d < 0n ? -d : d); return Number(BigInt.asIntN(32, n ? -q : q)); },
  Beep(f, d) { K.host.post({ t: 'beep', f, d }); return 1; }, GetProcessVersion(p) { return 0x40000; }, SetProcessShutdownParameters(a, b) { return 1; }, GetPriorityClass(h) { return 32; }, SetPriorityClass(h, c) { return 1; }, GetProcessAffinityMask(h, a, b) { w32(a, 1); w32(b, 1); return 1; }, SetProcessAffinityMask(h, m) { return 1; }, SetThreadAffinityMask(h, m) { return 1; }, SetThreadIdealProcessor(h, n) { return 0; }, SetProcessPriorityBoost(h, d) { return 1; }, SetThreadPriorityBoost(h, d) { return 1; }, SetThreadExecutionState(f) { return 0x80000000 | 0; }, GetSystemPowerStatus(p) { wn(p, 0x00ff8001, -1, -1); return 1; }, GetSystemDefaultLangID() { return 0x409; }, GetUserDefaultLangID() { return 0x409; }, GetSystemDefaultLCID() { return 0x409; }, GetUserDefaultLCID() { return 0x409; }, GetThreadLocale() { return 0x409; }, SetThreadLocale(l) { return 1; }, GetUserDefaultUILanguage() { return 0x409; }, GetSystemDefaultUILanguage() { return 0x409; }, ConvertDefaultLocale(l) { return 0x409; }, IsValidLocale(l, f) { return 1; }, GetACP() { return 1252; }, GetOEMCP() { return 437; }, IsValidCodePage(c) { return [437, 1252, 65001, 932, 936, 949, 950, 1250, 1251, 866, 20127, 28591, 1253, 1254, 1255, 1256, 1257, 1258].includes(c) ? 1 : 0; }, GetCPInfo(cp, p) { u8.fill(0, p, p + 20); cp = cpn(cp); const db = [932, 936, 949, 950].includes(cp); wn(p, cp === 65001 ? 4 : db ? 2 : 1, 0x3f); if (db) wn(p + 6, 0xfc81); return 1; }, IsDBCSLeadByte(b) { return 0; }, IsDBCSLeadByteEx(c, b) { b &= 255; return [932, 936, 949, 950].includes(cpn(c)) && b > 0x80 ? 1 : 0; },
  *EnumSystemLocalesA(cb, f) { yield [cb, lit('00000409')]; return 1; }, *EnumSystemLocalesW(cb, f) { yield [cb, lit('00000409', W)]; return 1; }, *EnumSystemCodePagesA(cb, f) { yield [cb, lit('1252')]; return 1; },
  MultiByteToWideChar(cp, f, p, n, o, m) { if (!p) return fail(87); const z = n === -1, len = z ? rt.slen(p) + 1 : n; cp = cpn(cp); const s = cp === 1252 ? rsn(p, len) : cp === 437 ? Array.from(u8.subarray(p, p + len), oem).join('') : dec(cp).decode(u8.subarray(p, p + len)); if (!m) return s.length; if (s.length > m) { W.raw(o, s.slice(0, m)); return fail(122); } W.raw(o, s); setErr(0); return s.length; },
  WideCharToMultiByte(cp, f, p, n, o, m, dc, ud) { if (!p) return fail(87); const s = n === -1 ? rw(p) + '\0' : rwn(p, n); cp = cpn(cp); if (ud) w32(ud, 0); const b = cp === 65001 ? enc.encode(s) : cp === 437 ? Uint8Array.from(s, c => OEMR.get(c.charCodeAt(0)) ?? (c.charCodeAt(0) < 128 ? c.charCodeAt(0) : 63)) : Uint8Array.from(s, c => c2a(c.charCodeAt(0))); if (!m) return b.length; if (b.length > m) { u8.set(b.subarray(0, m), o); return fail(122); } u8.set(b, o); setErr(0); return b.length; },
  GetConsoleCP() { return 437; }, GetConsoleOutputCP() { return P.ocp ?? 437; }, SetConsoleCP(c) { return 1; }, SetConsoleOutputCP(c) { P.ocp = c; return 1; }, AllocConsole() { P.console = true; con(1).c.attach(P); return 1; }, FreeConsole() { return 1; }, AttachConsole(p) { return 0; }, GetConsoleWindow() { return 0; }, SetConsoleCtrlHandler(f, a) { const l = P.ctrl ??= []; if (a) l.push(f); else { const i = l.lastIndexOf(f); if (i >= 0) l.splice(i, 1); } return 1; }, GenerateConsoleCtrlEvent(e, g) { return 1; },
  GetStdHandle(n) { return P.std[-10 - n] ?? fail(6, -1); }, SetStdHandle(n, h) { P.std[-10 - n] = h; return 1; }, GetConsoleMode(h, p) { const c = H(h, 'Con'); if (!c) return fail(6); w32(p, c.mode); return 1; }, SetConsoleMode(h, m) { const c = H(h, 'Con'); if (!c) return fail(6); c.mode = m; return 1; },
  SetConsoleTextAttribute(h, a) { const c = H(h, 'Con'); if (!c) return fail(6); c.c.attr = a & 0xffff; return 1; }, SetConsoleCursorPosition(h, xy) { const c = H(h, 'Con'); if (!c) return fail(6); c.c.goto(xy << 16 >> 16, xy >> 16); return 1; }, GetConsoleScreenBufferInfo(h, p) { const c = H(h, 'Con')?.c; if (!c) return fail(6); wn(p, c.w | c.h << 16, c.x | c.y << 16); w16(p + 8, c.attr); wn(p + 10, c.top << 16, c.w - 1 | c.top + c.vh - 1 << 16, c.w | c.vh << 16); return 1; }, GetConsoleCursorInfo(h, p) { wn(p, 25, 1); return 1; }, SetConsoleCursorInfo(h, p) { const c = H(h, 'Con')?.c; if (c) c.showcur(r32(p + 4)); return 1; }, SetConsoleScreenBufferSize(h, s) { return 1; }, SetConsoleWindowInfo(h, a, r) { return 1; }, GetLargestConsoleWindowSize(h) { return 80 | 50 << 16; }, FlushConsoleInputBuffer(h) { const c = H(h, 'Con')?.c; if (c) c.keys = []; return 1; }, GetNumberOfConsoleInputEvents(h, p) { w32(p, H(h, 'Con')?.c.keys.length ?? 0); return 1; }, SetConsoleActiveScreenBuffer(h) { return 1; }, CreateConsoleScreenBuffer(a, b, c, d, e) { return newHandle(con(1)); }, GetConsoleProcessList(p, n) { w32(p, P.id); return 1; }, 
  FillConsoleOutputAttribute(h, a, n, xy, p) { const c = H(h, 'Con')?.c; if (!c) return fail(6); c.fill(null, a, n, xy); if (p) w32(p, n); return 1; },
  CreateToolhelp32Snapshot(f, pid) { const o = new Obj('Snap'); o.i = 0; o.p = [...K.procs.values()]; o.m = (K.procs.get(pid) ?? P).mods; o.t = [...K.threads]; return newHandle(o); }, Process32First(h, p) { return pnext(h, p, A, 1); }, Process32Next(h, p) { return pnext(h, p, A); }, Process32FirstW(h, p) { return pnext(h, p, W, 1); }, Process32NextW(h, p) { return pnext(h, p, W); }, Module32First(h, p) { return mnext(h, p, 1); }, Module32Next(h, p) { return mnext(h, p); }, Thread32First(h, p) { return tnext(h, p, 1); }, Thread32Next(h, p) { return tnext(h, p); },
  OpenProcess(a, i, pid) { const p = K.procs.get(pid); return p ? newHandle(p) : fail(87); }, OpenThread(a, i, id) { const t = K.threads.find(t => t.id === id); return t ? newHandle(t) : fail(87); }, ProcessIdToSessionId(p, s) { w32(s, 0); return 1; }, WTSGetActiveConsoleSessionId() { return 0; },
  EncodePointer(p) { return p; }, DecodePointer(p) { return p; }, EncodeSystemPointer(p) { return p; }, DecodeSystemPointer(p) { return p; },
  CancelWaitableTimer(h) { const t = H(h, 'Timer'); if (t) t.at = Infinity; return 1; }, SetWaitableTimer(h, due, period, fn, a, res) { const t = H(h, 'Timer'); if (!t) return fail(6); const d = r64(due); t.at = now() + (d < 0n ? Number(-d) / 1e4 : unft(d) - Date.now()); t.period = period; t.set = false; wake(); return 1; },
  GetDevicePowerState(h, p) { w32(p, 1); return 1; }, GetSystemTimeAdjustment(a, b, c) { wn(a, 156250); wn(b, 156250); w32(c, 1); return 1; }, GetSystemTimes(a, b, c) { for (const p of [a, b, c]) if (p) w64(p, Math.round(now() * 1e4)); return 1; }, GetSystemRegistryQuota(a, b) { return 1; },
  *QueueUserWorkItem(f, c, fl) { createThread(P, t => threadMain(t, f, c)); return 1; }, CreateTimerQueue() { return newHandle(new Obj('TimerQueue')); }, DeleteTimerQueue(h) { return 1; }, DeleteTimerQueueEx(h, e) { return 1; },
  CreateTimerQueueTimer(out, q, cb, param, due, period, fl) { const o = new Obj('TQT'); createThread(P, function* () { yield { until: until(due) }; while (!o.dead) { yield [cb, param, 1]; if (!period) break; yield { until: until(period) }; } yield* threadExit(0); }); w32(out, newHandle(o)); return 1; }, DeleteTimerQueueTimer(q, h, e) { const o = H(h); if (o) o.dead = true; closeHandle(h); return 1; }, ChangeTimerQueueTimer(q, h, d, p) { return 1; },
  RegisterWaitForSingleObject(out, h, cb, ctx, ms, fl) { const o = new Obj('Wait'), w = H(h); createThread(P, function* () { do { const r = yield* waitFor([w], false, ms); if (o.dead) break; yield [cb, ctx, r === 0x102 ? 1 : 0]; } while (!(fl & 8)); yield* threadExit(0); }); w32(out, newHandle(o)); return 1; }, UnregisterWait(h) { const o = H(h); if (o) o.dead = true; return 1; }, UnregisterWaitEx(h, e) { const o = H(h); if (o) o.dead = true; return 1; },
  lstrlenA(p) { return p ? rt.slen(p) : 0; }, lstrlenW(p) { return p ? rt.wlen(p) : 0; }, GetSystemDEPPolicy() { return 0; }, SetProcessDEPPolicy(f) { return 1; }, SetDllDirectoryW(p) { P.dlldir = rw(p); return 1; }, SetDllDirectoryA(p) { P.dlldir = rs(p); return 1; }, SetSearchPathMode(f) { return 1; }, SetProcessMitigationPolicy(a, b, c) { return 1; },
  CreateActCtxA(p) { return 1; }, CreateActCtxW(p) { return 1; }, ActivateActCtx(h, p) { if (p) w32(p, 1); return 1; }, DeactivateActCtx(f, c) { return 1; }, ReleaseActCtx(h) {}, GetCurrentActCtx(p) { w32(p, 0); return 1; }, FindActCtxSectionStringW(f, g, k, n, d) { return actx(W.s(n), k, d); }, FindActCtxSectionStringA(f, g, k, n, d) { return actx(A.s(n), k, d); }, QueryActCtxW(a, b, c, d, e, f, g) { return fail(14007); },
  Wow64DisableWow64FsRedirection(p) { return fail(1); }, Wow64RevertWow64FsRedirection(p) { return fail(1); }, DeviceIoControl(h, c, i, n, o, m, r, ov) { return fail(1); }, GetFileInformationByHandleEx(h, c, p, n) { return fail(87); }, GetDiskFreeSpaceExA(d, a, b, c) { return dfree(a, b, c); }, GetDiskFreeSpaceExW(d, a, b, c) { return dfree(a, b, c); }, GetComputerNameExW(t, p, n) { const l = r32(n); w32(n, 7); return l > 7 ? (W.put(p, 'SIMDOWS'), 1) : fail(234); },
});
/** Portable waitable timer object. */
class Timer extends Obj { constructor(m) { super('Timer'); this.manual = m; this.at = Infinity; this.set = false; } signaled() { if (now() >= this.at) { this.set = true; this.at = this.period ? now() + this.period : Infinity; } return this.set; } take() { if (!this.manual) this.set = false; } }
K.hooks.idle.push(() => { let m = Infinity; for (const p of K.procs.values()) for (const h of p.handles) if (h?.type === 'Timer') m = Math.min(m, h.at); return m; });

const dfree = (a, b, c) => { const q = K.vfs.quota === Infinity ? 8 * 2 ** 30 : K.vfs.quota, fr = Math.max(0, q - K.vfs.usage()); if (a) w64(a, fr); if (b) w64(b, q); if (c) w64(c, fr); return 1; };
function pnext(h, p, C, first) { const o = H(h, 'Snap'); if (!o) return fail(6); if (first) o.i = 0; const q = o.p[o.i++]; if (!q) return fail(18); wn(p + 4, 0, q.id, 0, 0, q.threads.length, q.ppid ?? 0, 8, 0); C.put(p + 36, q.name); return 1; }
function mnext(h, p, first) { const o = H(h, 'Snap'); if (!o) return fail(6); if (first) o.i = 0; const m = o.m[o.i++]; if (!m) return fail(18); wn(p + 4, 1, P.id, 1, 1, m.base, m.size, m.base); A.put(p + 32, m.file); A.put(p + 288, m.path); return 1; }
function tnext(h, p, first) { const o = H(h, 'Snap'); if (!o) return fail(6); if (first) o.i = 0; const t = o.t[o.i++]; if (!t) return fail(18); wn(p + 4, 0, t.id, t.p.id, 8, 0, 0); return 1; }
function tlsSet(t, i, v) { if (i >>> 0 < 64) w32(t.teb + 0xe10 + 4 * i, v); else t.tls.set(i, v); }
function* enterCS(p) { P.cswait = (P.cswait | 0) + 1; const id = T.id; w32(p + 16, r32(p + 16) + 1); yield { test: () => r32(p + 12) === 0 && (w32(p + 12, id), true) || undefined }; P.cswait--; w32(p + 16, r32(p + 16) - 1); w32(p + 4, r32(p + 4) + 1); w32(p + 8, r32(p + 8) + 1); return 0; }
// Movable blocks: handle = cell|2, cell holds the data pointer.
const galloc = (f, n) => { n >>>= 0; if (!(f & 2)) return P.heap.alloc(n, f & 0x40) || fail(8); const d = P.heap.alloc(n || 1, f & 0x40), c = malloc(8); if (!d) return fail(8); w32(c, d); w32(c + 4, n); (P.ghandles ??= new Map()).set(d, c | 2); return c | 2; };
const gfree = h => { if (!h) return 0; if (h & 2) { const c = h & ~3, d = r32(c); P.ghandles?.delete(d); mfree(d); mfree(c); } else if (!mfree(h)) return fail(6, h); return 0; };
export const gsize = h => !h ? 0 : h & 2 ? r32((h & ~3) + 4) : P.heap.size(h);
const grealloc = (h, n, f) => { if (f & 0x80) return h; if (h & 2) { const c = h & ~3, d = P.heap.realloc(r32(c), n || 1, f & 0x40); if (!d) return fail(8); P.ghandles.delete(r32(c)); w32(c, d); w32(c + 4, n); P.ghandles.set(d, h); return h; } return P.heap.realloc(h, n, f & 0x40) || fail(8); };
const vquery = (a, p) => { const r = P.vm.find(a); a &= ~4095; if (!r) { let e = 0x7fff0000; for (const q of P.vm.rg) if (q.b > a) { e = q.b; break; } if (a >>> 0 >= 0x7fff0000) return fail(87); wn(p, a, 0, 0, e - a, 0x10000, 1, 0); return 28; } const f = q => u8[P.pages + (q >>> 12)] & 4 ? r.sub?.get(q >>> 12) ?? r.prot : 0; const pr = f(a); let e = a; while (e < r.b + r.n && f(e) === pr) e += 4096; wn(p, a, r.b, r.prot, e - a, pr ? 0x1000 : 0x2000, pr, r.kind === 'image' ? 0x1000000 : r.kind === 'map' ? 0x40000 : 0x20000); return 28; };
const fres = (h, t, n, C, l) => { const m = modOf(h), r = m && pe.res(m, pe.RID(t, C), pe.RID(n, C), l); return r ? r.e : fail(!m ? 6 : !pe.rlist(m).length ? 1812 : pe.rlist(m).some(x => x[0] === pe.RID(t, C)) ? 1814 : 1813); };
function* enumres(h, t, cb, lp, C) { const m = modOf(h), ty = pe.RID(t, C), e = pe.rlist(m).find(x => (typeof x[0] === 'string' ? x[0].toUpperCase() : x[0]) === ty); if (!e) return fail(1813); for (const [n] of pe.rlist(m, e[1])) if (!(yield [cb, h, t, typeof n === 'string' ? lit(n, C) : n, lp])) break; return 1; }
const fnext = (h, p, C) => { const f = H(h, 'Find'); if (!f) return fail(6); const e = f.l[f.i++]; if (!e) return fail(18); filedata(p, e[1], C, e[0]); return 1; };
class Section extends Obj { constructor(n, node) { super('Section'); this.n = n; this.node = node; this.views = new Set(); this.data = null; } }
/** File contents arranged the way the loader maps an image (SEC_IMAGE). */
function layout(b) { const e = new pe.PE(b); if (!e.pe || !e.sec) return null; const o = new Uint8Array(e.size); o.set(b.subarray(0, Math.min(e.hdr, b.length))); for (const s of e.sec) o.set(b.subarray(s.ro, s.ro + Math.min(s.rs, s.vs || s.rs, e.size - s.va)), s.va); return o; }
function mapview(h, acc, off, n, at) {
  const s = H(h, 'Section'); if (!s) return fail(6);
  n = n || s.n - off; if (off + n > s.n && s.node) n = s.n - off;
  if (!at) for (const v of s.views) if (v.p === P && v.off <= off && v.off + v.n >= off + n) { const q = v.b + off - v.off; v.refs++; P.views.set(q, v); return q; }
  const b = P.vm.alloc(at, n, 4, 'map'); if (!b) return fail(8);
  const v = { s, b, off, n, p: P, rw: acc & 2, refs: 1 };
  if (s.node) s.node.data.read(u8.subarray(b, b + n), off);
  else { for (const o of s.views) if (o.p !== P) { sync(o); break; } if (s.data) u8.set(s.data.subarray(off, off + n), b); }
  s.views.add(v); (P.views ??= new Map()).set(b, v); return b;
}
function flushview(v) { if (v.s.node) { if (v.rw && (v.dirty ?? true)) { const cur = new Uint8Array(v.n); v.s.node.data.read(cur, v.off); const now = u8.subarray(v.b, v.b + v.n); if (cur.some((x, i) => x !== now[i])) { v.s.node.data.write(now, v.off); K.vfs.touch(v.s.node); } } } else sync(v); }
/** Publish a view's bytes to the shared section and every other view (coherence between processes). */
function sync(v) { const s = v.s; s.data ??= new Uint8Array(s.n); const cur = within(v.p, () => u8.slice(v.b, v.b + v.n)); let d = false; const m = s.data; for (let i = 0; i < cur.length; i++) if (cur[i] !== m[v.off + i]) { m[v.off + i] = cur[i]; d = true; } if (d) for (const o of s.views) if (o !== v) within(o.p, () => u8.set(m.subarray(o.off, o.off + o.n), o.b)); }
K.hooks.tick.push(() => { if (K.procs.size < 2) return; for (const o of K.named.values()) if (o.type === 'Section' && o.views.size > 1) for (const v of o.views) if (v.p === P) sync(v); });
K.hooks.exit.push(p => { if (p.views) for (const v of p.views.values()) { try { within(p, () => flushview(v)); } catch {} v.s.views.delete(v); } });

/** Guest thread body: attach DLLs, run, detach. */
export function* threadMain(t, start, param) {
  for (const m of P.mods) if (m.tls) pe.tlsBlock(t, m);
  for (const m of [...P.mods]) yield* pe.init(m, 2, 0);
  const r = yield [start, param];
  yield* threadExit(r);
}
export function* threadExit(code) { const t = T; if (P.fls) for (const [k, v] of [...t.tls]) if (typeof k === 'string' && v && P.fls[+k.slice(1)]) yield [P.fls[+k.slice(1)], v]; for (const m of [...P.mods]) yield* pe.init(m, 3, 0); endThread(t, code); if (!P?.dead && R) R[20] = 1; yield { until: Infinity }; }
export function* shutdown() { if (P.closing) return; P.closing = true; for (const m of [...P.mods].reverse()) yield* pe.init(m, 0, 1); }

api2('kernel32', C => ({
  GetCommandLine() { return P['cmd' + C.x] ??= (() => { const p = malloc((P.cmdline.length + 1) * C.sz); C.put(p, P.cmdline); return p; })(); },
  GetModuleHandle(n) { if (!n) return P.mods[0].base; const m = pe.findMod(C.s(n)); return m ? m.base : fail(126); }, GetModuleHandleEx(f, n, out) { const m = f & 4 ? P.mods.find(m => n >= m.base && n < m.base + m.size) : n ? pe.findMod(C.s(n)) : P.mods[0]; w32(out, m ? m.base : 0); return m ? 1 : fail(126); },
  GetModuleFileName(h, p, n) { const m = h ? modOf(h) : P.mods[0]; if (!m) return fail(126); if (m.path.length >= n) { C.cp(p, m.path, n); setErr(122); return n; } return C.put(p, m.path); },
  *LoadLibrary(n) { if (!n) return fail(87); const m = yield* pe.load(C.s(n)); return m ? m.base : fail(126); }, *LoadLibraryEx(n, h, f) { const s = C.s(n), m = yield* pe.load(s, f); return m ? m.base + (f & 2 && !m.inited && !m.exe && m.refs === 1 ? 0 : 0) : fail(126); },
  *CreateProcess(app, cmd, a, b, inh, flags, env, cwd, si, pi) {
    const c = C.s(cmd), s = C.s(app); let e = null; if (env) { e = new Map(); let p = env; const D = flags & 0x400 ? W : A; for (let x; x = D.s(p); p += (x.length + 1) * D.sz) { const i = x.indexOf('=', 1); if (i > 0) e.set(x.slice(0, i).toUpperCase(), [x.slice(0, i), x.slice(i + 1)]); } }
    const std = r32(si + 44) & 0x100 ? [H(r32(si + 56)), H(r32(si + 60)), H(r32(si + 64))] : null;
    const r = spawn(s, c, { env: e ?? new Map(P.env), cwd: cwd ? C.s(cwd) : P.cwd, parent: P, std, show: r32(si + 44) & 1 ? r16(si + 48) : undefined, suspended: flags & 4, inherit: inh, newcon: flags & 0x10, nocon: flags & 0x8000008 || !P.console && r32(si + 44) & 1 && !r16(si + 48) });
    if (typeof r === 'number') return fail(r); wn(pi, newHandle(r), newHandle(r.threads[0]), r.id, r.threads[0].id); return 1;
  },
  GetStartupInfo(p) { u8.fill(0, p, p + 68); wn(p, 68, 0, lit('WinSta0\\Default', C), lit(P.name, C)); if (P.show !== undefined) { w32(p + 44, 1); w16(p + 48, P.show); } if (P.stdset) { w32(p + 44, r32(p + 44) | 0x100); wn(p + 56, P.std[0], P.std[1], P.std[2]); } },
  CreateEvent(sa, man, init, n) { return inherit(named('Event', nameOf(n, C), () => new Event(man, init)), inhsa(sa)); }, OpenEvent(a, i, n) { return openNamed('Event', C.s(n)); },
  CreateMutex(sa, own, n) { return inherit(named('Mutex', nameOf(n, C), () => new Mutex(own ? T : null)), inhsa(sa)); }, OpenMutex(a, i, n) { return openNamed('Mutex', C.s(n)); },
  CreateSemaphore(sa, i, m, n) { return inherit(named('Semaphore', nameOf(n, C), () => new Semaphore(i, m)), inhsa(sa)); }, OpenSemaphore(a, i, n) { return openNamed('Semaphore', C.s(n)); }, CreateWaitableTimer(sa, m, n) { return named('Timer', nameOf(n, C), () => new Timer(m)); },
  CreateFileMapping(h, sa, prot, hi, lo, n) { const f = h === -1 ? null : H(h, 'File'); if (h !== -1 && !f) return fail(6); const len = lo >>> 0 || f?.node.size || 0; if (!len) return fail(1006); if (prot & 0x1000000 && f) { const g = layout(f.node.data.bytes()); if (!g) return fail(193); return newHandle(new Section(g.length, { data: Data.of(g), size: g.length })); } return inherit(named('Section', nameOf(n, C), () => { if (f && len > f.node.size) f.node.data.resize(len); return new Section(len, f?.node); }), inhsa(sa)); }, OpenFileMapping(a, i, n) { return openNamed('Section', C.s(n)); },
  CreateFile(n, acc, share, sa, disp, flags, tpl) { return inherit(openFile(C.s(n), acc, share, disp, flags), inhsa(sa)); },
  FindFirstFile(n, p) { return ffirst(C.s(n), p, C); }, FindFirstFileEx(n, i, p, o, f, fl) { return ffirst(C.s(n), p, C); }, FindFirstChangeNotification(p, s, f) { return newHandle(new Event(1, 0)); },
  GetFileAttributes(n) { if (!C.s(n)) return fail(3, -1); const x = K.vfs.get(abs(C.s(n))); return x ? x.attr || 0x80 : fail(K.vfs.dirOf(abs(C.s(n))) ? 2 : 3, -1); }, SetFileAttributes(n, a) { const x = K.vfs.get(abs(C.s(n))); if (!x) return fail(2); x.attr = a & 0x27 | x.attr & 0x10; K.vfs.touch(x); return 1; }, GetFileAttributesEx(n, l, p) { const x = K.vfs.get(abs(C.s(n))); if (!x) return fail(2); filedata(p, x); if (!x.attr) w32(p, 0x80); return 1; },
  DeleteFile(n) { const x = K.vfs.get(abs(C.s(n))); if (!x) return fail(2); if (x.kids || x.attr & 1) return fail(5); if (held(x)) return fail(32); if (running(x)) return fail(5); return K.vfs.remove(x) ? 1 : fail(5); },
  CreateDirectory(n, sa) { const p = abs(C.s(n)); if (K.vfs.get(p)) return fail(183); if (!K.vfs.dirOf(p)) return fail(3); return K.vfs.create(p, true) ? 1 : fail(5); }, CreateDirectoryEx(t, n, sa) { const p = abs(C.s(n)); if (K.vfs.get(p)) return fail(183); return K.vfs.create(p, true) ? 1 : fail(3); }, RemoveDirectory(n) { const x = K.vfs.get(abs(C.s(n))); if (!x) return fail(2); if (!x.kids) return fail(267); const cp = x.path.toLowerCase(); for (const q of K.procs.values()) if (q.cwd.toLowerCase() === cp) return fail(32); if (x.kids.size) return fail(145); return K.vfs.remove(x) ? 1 : fail(5); },
  MoveFile(a, b) { return mv(C.s(a), C.s(b), 0); }, MoveFileEx(a, b, f) { if (!a) return fail(3); if (f & 4) { const k = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager', n = 'PendingFileRenameOperations', l = (K.reg.get(k, n) ?? '').replace(/\0$/, '').split('\0').filter(Boolean); l.push('\\??\\' + abs(C.s(a)), b ? '!\\??\\' + abs(C.s(b)) : '-'); K.reg.set(k, n, l); return 1; } return b ? mv(C.s(a), C.s(b), f) : fail(3); }, CopyFile(a, b, x) { return cp(C.s(a), C.s(b), x); }, *CopyFileEx(a, b, cb, d, c, f) { return cp(C.s(a), C.s(b), f & 1); }, ReplaceFile(a, b, c, f, x, y) { return mv(C.s(b), C.s(a), 1); }, CreateHardLink(a, b, s) { return cp(C.s(b), C.s(a), 1); },
  GetCurrentDirectory(n, p) { return C.sized(p, P.cwd.length === 2 ? P.cwd + '\\' : P.cwd, n); }, SetCurrentDirectory(n) { const p = abs(C.s(n)); if (!K.vfs.get(p)?.kids) return fail(2); P.cwd = p; return 1; },
  GetFullPathName(n, m, p, fp) { const s = C.s(n); if (!s) return fail(123); let r = abs(s); if (r.length === 2 || /[\\/]$/.test(s)) r += '\\'; const l = C.sized(p, r, m); if (fp && l < m) { const i = r.lastIndexOf('\\'); w32(fp, i + 1 < r.length ? p + (i + 1) * C.sz : 0); } return l; }, /** Only short names are replaced: the rest, relative or with a closing backslash, stays as it was given. */
  GetLongPathName(n, p, m) { const s = C.s(n), q = s.split(/([\\/]+)/); let x = s && K.vfs.get(abs(s)); if (!x) return fail(2); for (let i = q.length - 1; i >= 0 && q[i] !== '..'; i--) if (!(i & 1) && q[i] && q[i] !== '.' && !q[i].includes(':')) { if (q[i].includes('~')) q[i] = x.name; x = x.parent; } return C.sized(p, q.join(''), m); }, GetShortPathName(n, p, m) { let x = K.vfs.get(abs(C.s(n))); if (!x) return fail(2); const s = []; for (; x; x = x.parent) s.unshift(short(x)); return C.sized(p, s.length < 2 ? s[0] + '\\' : s.join('\\'), m); },
  GetTempPath(n, p) { const t = envGet('TMP') ?? envGet('TEMP') ?? 'C:\\WINDOWS\\Temp'; return C.sized(p, t.replace(/\\?$/, '\\'), n); }, GetTempFileName(d, pre, u, p) { const x = abs(C.s(d)); let k = u & 0xffff || ticks() & 0xffff || 1, f; for (;; k = k + 1 & 0xffff || 1) { f = `${x}\\${(C.s(pre) ?? '').slice(0, 3)}${k.toString(16).toUpperCase()}.tmp`; if (u & 0xffff || !K.vfs.get(f)) break; } if (!(u & 0xffff) && !K.vfs.create(f, false)) return fail(3); C.put(p, f); return k; },
  GetWindowsDirectory(p, n) { return C.sized(p, 'C:\\WINDOWS', n); }, GetSystemWindowsDirectory(p, n) { return C.sized(p, 'C:\\WINDOWS', n); }, GetSystemDirectory(p, n) { return C.sized(p, 'C:\\WINDOWS\\system32', n); }, GetSystemWow64Directory(p, n) { return fail(120); },
  SearchPath(path, n, ext, m, p, fp) { let s = C.s(n); if (ext && !/\.[^.\\/]*$/.test(s)) s += C.s(ext); const l = pe.locate(s + (/\./.test(s) ? '' : '.'), path ? C.s(path).split(';') : undefined) ?? null; if (!l) return fail(2); const r = C.sized(p, l, m); if (fp && r < m) w32(fp, p + (l.lastIndexOf('\\') + 1) * C.sz); return r; },
  GetDriveType(n) { const s = n ? C.s(n) : P.cwd, d = K.vfs.drives.get(s.slice(0, 2).toUpperCase()); return d ? d.info.type : 1; }, GetLogicalDriveStrings(n, p) { const s = [...K.vfs.drives.keys()].sort().map(d => d + '\\\0').join(''); if (n < s.length + 1) return s.length + 1; C.raw(p, s + '\0'); return s.length; },
  GetVolumeInformation(r, nm, nn, ser, mx, fl, fs, fn) { const s = r ? C.s(r) : P.cwd, d = K.vfs.drives.get(s.slice(0, 2).toUpperCase()); if (!d) return fail(21); if (nm) C.cp(nm, d.info.label, nn); if (ser) w32(ser, d.info.serial); if (mx) w32(mx, 255); if (fl) w32(fl, d.info.ro ? 0x80005 : 0xff); if (fs) C.cp(fs, d.info.fs, fn); return 1; }, SetVolumeLabel(r, n) { return 1; }, GetVolumeNameForVolumeMountPoint(a, p, n) { return fail(1); }, QueryDosDevice(d, p, n) { return C.sized(p, '\\Device\\HarddiskVolume1', n); },
  GetDiskFreeSpace(r, a, b, c, d) { const q = K.vfs.quota === Infinity ? 2 ** 31 - 65536 : Math.min(K.vfs.quota, 2 ** 31 - 65536); wn(a, 8); wn(b, 512); w32(c, Math.max(0, q - K.vfs.usage()) / 4096); w32(d, q / 4096); return 1; },
  GetEnvironmentVariable(n, p, m) { const v = envGet(C.s(n)); return v === undefined ? fail(203) : C.sized(p, v, m); }, SetEnvironmentVariable(n, v) { envSet(C.s(n), v ? C.s(v) : null); return 1; }, ExpandEnvironmentStrings(s, p, n) { const r = expand(C.s(s)); if (r.length + 1 <= n) C.put(p, r); return r.length + 1; }, GetEnvironmentStrings() { return envBlock(C); }, FreeEnvironmentStrings(p) { mfree(p); return 1; },
  GetVersionEx(p) { const n = r32(p); wn(p + 4, 5, 1, 2600, 2); C.put(p + 20, 'Service Pack 3'); const o = 20 + 128 * C.sz; if (n >= o + 8) { w16(p + o, 3); w16(p + o + 2, 0); w16(p + o + 4, 0x100); u8[p + o + 6] = 1; u8[p + o + 7] = 0; } return 1; }, VerifyVersionInfo(p, m, lo, hi) { return 1; },
  GetComputerName(p, n) { const l = r32(n); if (l < 8) { w32(n, 8); return fail(111); } w32(n, 7); C.put(p, 'SIMDOWS'); return 1; }, OutputDebugString(p) { if (K.cfg.debug) K.host.log('[dbg] ' + C.s(p)); }, FatalAppExit(a, p) { throw new Fatal(C.s(p)); },
  FormatMessage(f, src, id, lang, buf, n, args) {
    let s; if (f & 0x400) s = C.s(src); else { if (f & 0x800) { const r = pe.res(modOf(src), 11, 1); if (r) for (let i = 0, k = r32(r.a); i < k; i++) { const e = r.a + 4 + 12 * i; if (id >>> 0 >= r32(e) >>> 0 && id >>> 0 <= r32(e + 4) >>> 0) { let q = r.a + r32(e + 8); for (let j = r32(e); j !== id; j++) q += r16(q); s = r16(q + 2) & 1 ? rw(q + 4) : rs(q + 4); } } } if (s === undefined && f & 0x1000) { const u = id >>> 0, e = HRES[u] ?? (u < 65536 || u >>> 16 === 0x8007 ? ERR[id & 0xffff] : undefined); if (e !== undefined) s = e + '\r\n'; } if (s === undefined) return fail(317); }
    if (!(f & 0x200)) { const va = f & 0x2000 ? args : args ? r32(args) : 0; s = s.replace(/%(?:(\d{1,2})(?:!([^!]*)!)?|(.))/g, (m, i, fm, c) => { if (c) return { n: '\r\n', r: '\r', t: '\t', b: ' ', '.': '.', '!': '!', '%': '%', 0: '' }[c] ?? c; if (i === '0') return ''; const v = r32(va + 4 * (i - 1)); return !fm || /s/.test(fm) ? (/^hs|S/.test(fm ?? '') ? rs(v) : C.s(v)) ?? '(null)' : K.printf(`%${fm}`, [v]); }); }
    if (f & 0x100) { const p = malloc((s.length + 1) * C.sz); C.put(p, s); w32(buf, p); return s.length; } return s.length + 1 > n ? fail(122) : C.put(buf, s);
  },
  GetPrivateProfileString(sec, key, def, p, n, f) { const o = iniParse(C.s(f)); if (!sec) return multi(C, p, [...o.values()].map(x => x.n), n); const s = o.get(C.s(sec).toLowerCase()); if (!key) return multi(C, p, s ? [...s.v.values()].map(x => x[0]) : [], n); let v = s?.v.get(C.s(key).toLowerCase())?.[1] ?? (def ? C.s(def).trimEnd() : ''); v = v.replace(/^(['"])(.*)\1$/, '$2'); return C.cp(p, v, n); }, GetPrivateProfileInt(sec, key, def, f) { const v = iniParse(C.s(f)).get(C.s(sec).toLowerCase())?.v.get(C.s(key).toLowerCase())?.[1]; if (v === undefined) return def; return parseInt(v) || 0; }, GetPrivateProfileSection(sec, p, n, f) { const s = iniParse(C.s(f)).get(C.s(sec).toLowerCase()); return multi(C, p, s?.l ?? [], n); }, GetPrivateProfileSectionNames(p, n, f) { return multi(C, p, [...iniParse(C.s(f)).values()].map(x => x.n), n); }, WritePrivateProfileString(sec, key, v, f) { if (!sec) return 0; return iniWrite(C.s(f), C.s(sec), key ? C.s(key) : null, v ? C.s(v) : null); }, WritePrivateProfileSection(sec, v, f) { const F = C.s(f), S = C.s(sec); iniWrite(F, S, null, null); if (v) for (let x; x = C.s(v); v += (x.length + 1) * C.sz) { const i = x.indexOf('='); iniWrite(F, S, x.slice(0, i), x.slice(i + 1)); } return 1; },
  GetProfileString(sec, key, def, p, n) { const v = iniParse('win.ini').get(C.s(sec)?.toLowerCase())?.v.get(key ? C.s(key).toLowerCase() : '')?.[1] ?? (def ? C.s(def) : ''); return C.cp(p, v, n); }, GetProfileInt(sec, key, def) { const v = iniParse('win.ini').get(C.s(sec).toLowerCase())?.v.get(C.s(key).toLowerCase())?.[1]; return v === undefined ? def : parseInt(v) || 0; }, WriteProfileString(sec, key, v) { return iniWrite('win.ini', C.s(sec), key ? C.s(key) : null, v ? C.s(v) : null); }, WriteProfileSection(s, v) { return 1; },
  lstrcpy(d, s) { C.put(d, C.s(s) ?? ''); return d; }, lstrcpyn(d, s, n) { C.cp(d, C.s(s) ?? '', n); return d; }, lstrcat(d, s) { C.put(d + C.len(d) * C.sz, C.s(s)); return d; }, lstrcmp(a, b) { return cmp(C.s(a) ?? '', C.s(b) ?? ''); }, lstrcmpi(a, b) { return cmp((C.s(a) ?? '').toLowerCase(), (C.s(b) ?? '').toLowerCase()); },
  CompareString(l, f, a, n, b, m) { let x = n < 0 ? C.s(a) : C.sn(a, n), y = m < 0 ? C.s(b) : C.sn(b, m); if (f & 1) { x = x.toLowerCase(); y = y.toLowerCase(); } return cmp(x, y) + 2; },
  GetLocaleInfo(l, t, p, n) { const num = t & 0x20000000; t &= 0xffff; const s = LOC[t]; if (s === undefined) return fail(87); if (num) { if (n) { w32(p, parseInt(s, [1, 9].includes(t) ? 16 : 10)); } return 4 / C.sz; } if (!n) return s.length + 1; if (n < s.length + 1) return fail(122); C.put(p, s); return s.length + 1; }, SetLocaleInfo(l, t, p) { return 1; }, GetCPInfoEx(cp, f, p) { u8.fill(0, p, p + 24); wn(p, 1, 0x3f); return 1; },
  GetDateFormat(l, fl, st, f, p, n) { const d = st ? null : new Date(), y = st ? r16(st) : d.getFullYear(), m = st ? r16(st + 2) : d.getMonth() + 1, dd = st ? r16(st + 6) : d.getDate(), wd = new Date(Date.UTC(y, m - 1, dd)).getUTCDay(); const s = fmtDate(f ? C.s(f) : LOC[fl & 2 ? 0x20 : 0x1f], y, m, wd, dd); return n ? n > s.length ? C.put(p, s) + 1 : fail(122) : s.length + 1; }, GetTimeFormat(l, fl, st, f, p, n) { const d = st ? null : new Date(); let g = f ? C.s(f) : LOC[0x1003]; if (fl & 2) g = g.replace(/.ss?/, ''); if (fl & 8) g = g.replace(/h/g, 'H').replace(/ ?tt?/, ''); const s = fmtTime(g, st ? r16(st + 8) : d.getHours(), st ? r16(st + 10) : d.getMinutes(), st ? r16(st + 12) : d.getSeconds()); return n ? n > s.length ? C.put(p, s) + 1 : fail(122) : s.length + 1; },
  GetNumberFormat(l, fl, v, f, p, n) { const x = C.s(v), [i, d = ''] = x.replace('-', '').split('.'); const s = (x[0] === '-' ? '-' : '') + i.replace(/\B(?=(\d{3})+$)/g, ',') + '.' + (d + '00').slice(0, 2); return n ? C.put(p, s) + 1 : s.length + 1; }, GetCurrencyFormat(l, fl, v, f, p, n) { const x = C.s(v), [i, d = ''] = x.replace('-', '').split('.'), t = '$' + i.replace(/\B(?=(\d{3})+$)/g, ',') + '.' + (d + '00').slice(0, 2), s = x[0] === '-' ? `(${t})` : t; return n ? C.put(p, s) + 1 : s.length + 1; },
  LCMapString(l, f, a, n, o, m) { const z = n < 0; let s = z ? C.s(a) + '\0' : C.sn(a, n); if (f & 0x400) { const k = s.replace(/\0$/, '').toLowerCase(); if (!m) return k.length * 2 + 3; for (let i = 0; i < k.length; i++) u8[o + i] = k.charCodeAt(i) & 255; u8[o + k.length] = 0; return k.length + 1; } if (f & 0x100) s = s.toLowerCase(); else if (f & 0x200) s = s.replace(/[^\u00df\u00b5\u00ff]/g, c => c.toUpperCase()); if (!m) return s.length; if (m < s.length) return fail(122); C.raw(o, s); return s.length; },
  GetConsoleTitle(p, n) { return C.cp(p, P.name, n); }, SetConsoleTitle(p) { con(1).c.title(C.s(p)); return 1; }, WriteConsole(h, p, n, out, r) { const c = H(h, 'Con'); if (!c) return fail(6); c.c.out(C.sn(p, n)); if (out) w32(out, n); return 1; }, *ReadConsole(h, p, n, out, r) { const c = H(h, 'Con'); if (!c) return fail(6); const k = yield* c.readText(p, n, C); w32(out, k); return 1; }, ScrollConsoleScreenBuffer(h, r, cl, d, f) { return 1; },
  FillConsoleOutputCharacter(h, ch, n, xy, p) { const c = H(h, 'Con')?.c; if (!c) return fail(6); c.fill(String.fromCharCode(ch & 0xffff), null, n, xy); if (p) w32(p, n); return 1; }, WriteConsoleOutputCharacter(h, s, n, xy, p) { const c = H(h, 'Con')?.c; if (!c) return fail(6); const t = C.sn(s, n); [...t].forEach((ch, i) => c.fill(ch, null, 1, xy + i)); if (p) w32(p, n); return 1; }, WriteConsoleOutput(h, b, sz, at, r) { const c = H(h, 'Con')?.c; if (!c) return fail(6); const bw = sz & 0xffff, x0 = r16(r), y0 = r16(r + 2), x1 = r16(r + 4), y1 = r16(r + 6); for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const q = b + ((y - y0 + (at >> 16)) * bw + x - x0 + (at & 0xffff)) * 4; c.fill(C.w ? String.fromCharCode(r16(q)) : oem(u8[q]), r16(q + 2), 1, x | y << 16); } return 1; },
  *ReadConsoleInput(h, p, n, out) { const c = H(h, 'Con')?.c; if (!c) return fail(6); if (!c.keys.length) yield { test: () => c.keys.length || undefined }; let i = 0; while (i < n && c.keys.length) c.rec(p + 20 * i++, c.keys.shift()); w32(out, i); return 1; }, PeekConsoleInput(h, p, n, out) { const c = H(h, 'Con')?.c; if (!c) return fail(6); let i = 0; for (; i < n && i < c.keys.length; i++) c.rec(p + 20 * i, c.keys[i]); w32(out, i); return 1; }, WriteConsoleInput(h, p, n, out) { return 1; },
  GlobalAddAtom(p) { return atom(p, C); }, AddAtom(p) { return p >>> 16 ? ladd(C.s(p)) : p & 0xffff; }, GlobalFindAtom(p) { return p >>> 16 ? ATOMS.get(C.s(p).toLowerCase()) ?? fail(2) : p; }, FindAtom(p) { return p >>> 16 ? P.atoms?.k.get(C.s(p).toLowerCase())?.a ?? fail(2) : p; }, GlobalGetAtomName(a, p, n) { const s = ANAMES.get(a & 0xffff); return s ? C.cp(p, s, n) : fail(6); }, GetAtomName(a, p, n) { const s = P.atoms?.a.get(a & 0xffff)?.s; return s ? C.cp(p, s, n) : fail(6); },
  BuildCommDCB(a, b) { return 0; }, CreateMailslot(n, a, b, c) { return fail(5, -1); }, GetStringTypeEx(l, t, p, n, o) { return ctype(t, n < 0 ? C.s(p) + '\0' : C.sn(p, n), o); }, FoldString(f, a, n, o, m) { const s = n < 0 ? C.s(a) + '\0' : C.sn(a, n); if (m) C.raw(o, s); return s.length; }, EnumCalendarInfo(a, b, c, d) { return 1; }, EnumDateFormats(a, b, c) { return 1; }, EnumTimeFormats(a, b, c) { return 1; }, GetBinaryType(n, p) { w32(p, 0); return 1; }, WinExec(c, s) { const r = spawn(null, C.s(c), { env: new Map(P.env), cwd: P.cwd, parent: P, show: s }); return typeof r === 'number' ? r : 33; }, CommConfigDialog(a, b, c) { return 0; }, GetCompressedFileSize(n, h) { if (h) w32(h, 0); const x = K.vfs.get(abs(C.s(n))); return x ? x.size : fail(2, -1); }, BeginUpdateResource(n, d) { return 0; }, UpdateResource(a, b, c, d, e, f) { return 0; }, EndUpdateResource(a, b) { return 0; },
}));
alias('kernel32', { WinExec: 'WinExecA', GetEnvironmentStrings: 'GetEnvironmentStringsA', lstrcpy: 'lstrcpyA', lstrcat: 'lstrcatA', lstrlen: 'lstrlenA', lstrcmp: 'lstrcmpA', lstrcmpi: 'lstrcmpiA', lstrcpyn: 'lstrcpynA', FindAtom: 'FindAtomA', RtlMoveMemory: 'ntdll.RtlMoveMemory' });
api('kernel32', {
  GetStringTypeA(l, t, p, n, o) { return ctype(t, n < 0 ? rs(p) + '\0' : rsn(p, n), o); }, GetStringTypeW(t, p, n, o) { return ctype(t, n < 0 ? rw(p) + '\0' : rwn(p, n), o); }, GlobalDeleteAtom(a) { return 0; }, DeleteAtom(a) { const e = P.atoms?.a.get(a & 0xffff); if (e && !--e.n) { P.atoms.a.delete(e.a); P.atoms.k.delete(e.s.toLowerCase()); } return 0; }, InitAtomTable(n) { return 1; },
  _lopen(n, m) { return openFile(rs(n), [0x80000000 | 0, 0x40000000, 0xc0000000 | 0][m & 3], 3, 3, 0); }, _lcreat(n, a) { return openFile(rs(n), 0xc0000000 | 0, 3, 2, a & 0x27); }, _lclose(h) { return closeHandle(h) ? 0 : -1; }, _lread(h, p, n) { const f = H(h, 'File'); return f ? f.read(p, n) : -1; }, _hread(h, p, n) { const f = H(h, 'File'); return f ? f.read(p, n) : -1; }, _lwrite(h, p, n) { const f = H(h, 'File'); return f ? f.write(p, n) : -1; }, _hwrite(h, p, n) { const f = H(h, 'File'); return f ? f.write(p, n) : -1; }, _llseek(h, o, m) { const f = H(h, 'File'); if (!f) return -1; f.pos = (m === 1 ? f.pos : m === 2 ? f.node.size : 0) + o; return f.pos; }, OpenFile(n, of, m) { const s = rs(n), p = abs(s); A.cp(of + 8, p, 128); if (m & 0x200) return K.vfs.remove(K.vfs.get(p) ?? {}) ? 1 : fail(2, -1); if (m & 0x4000 && K.vfs.get(p)) return 1; return openFile(s, m & 0x1000 ? 0xc0000000 | 0 : [0x80000000 | 0, 0x40000000, 0xc0000000 | 0][m & 3], 3, m & 0x1000 ? 2 : 3, 0); },
  LoadModule(n, p) { return fail(2); }, LZOpenFileA(n, of, m) { return openFile(rs(n), 0x80000000 | 0, 3, 3, 0); }, GetCommState(h, p) { return 0; }, SetCommState(h, p) { return 0; }, SetCommTimeouts(h, p) { return 0; }, GetCommTimeouts(h, p) { return 0; }, SetupComm(h, a, b) { return 0; }, PurgeComm(h, f) { return 0; }, EscapeCommFunction(h, f) { return 0; }, ClearCommError(h, a, b) { return 0; }, SetCommMask(h, m) { return 0; }, WaitCommEvent(h, a, b) { return 0; }, GetCommModemStatus(h, p) { return 0; },  ExitVDM(a, b) {},
});
const ATOMS = new Map(), ANAMES = new Map(); let anext = 0xc000;
export const atom = (p, C) => { if (!(p >>> 16)) return p & 0xffff; return atomOf(C.s(p)); };
export const atomOf = s => { if (s[0] === '#') return +s.slice(1); const k = s.toLowerCase(); let a = ATOMS.get(k); if (!a) { a = anext++; ATOMS.set(k, a); ANAMES.set(a, s); } return a; };
export const atomName = a => ANAMES.get(a & 0xffff) ?? P.atoms?.a.get(a & 0xffff)?.s;
/** AddAtom: these belong to one process (old GCC runtimes keep a pointer in the letters of such a name). */
const ladd = s => { if (s[0] === '#') return +s.slice(1); const t = P.atoms ??= { k: new Map(), a: new Map(), next: 0xe000 }, k = s.toLowerCase(); let e = t.k.get(k); if (!e) { e = { a: t.next++, s, n: 0 }; t.k.set(k, e); t.a.set(e.a, e); } e.n++; return e.a; };
export function charType(c) { const s = String.fromCharCode(c); let t = 0x200; if (c === 0) return 0x220; if (/\p{Lu}/u.test(s)) t |= 1; if (/\p{Ll}/u.test(s)) t |= 2; if (c >= 48 && c <= 57) t |= 0x84; if (/[A-Fa-f]/.test(s) && c < 128) t |= 0x80; if (c === 32 || c >= 9 && c <= 13 || c === 0xa0) t |= 8; if (c === 32 || c === 9 || c === 0xa0) t |= 0x40; if (c < 32 || c === 127) t |= 0x20; if (/[\p{P}\p{S}]/u.test(s)) t |= 0x10; if (/\p{L}/u.test(s)) t |= 0x100; return t; }
const ctype = (t, s, o) => { for (let i = 0; i < s.length; i++) w16(o + 2 * i, t === 1 ? charType(s.charCodeAt(i)) : 0); return 1; };
const coll = new Intl.Collator('en', { sensitivity: 'variant', caseFirst: 'lower' });
export const cmp = (a, b) => { if (a === b) return 0; if (/[-']/.test(a + b)) { const c = coll.compare(a.replace(/[-']/g, ''), b.replace(/[-']/g, '')); if (c) return c < 0 ? -1 : 1; const x = a.search(/[-']/), y = b.search(/[-']/); if (x < 0) return -1; if (y < 0) return 1; if (x !== y) return x < y ? 1 : -1; } const c = coll.compare(a, b); return c < 0 ? -1 : c > 0 ? 1 : a < b ? -1 : 1; };
function ffirst(s, p, C) { if (/[\\/]$/.test(s)) return fail(2, -1); const l = listDir(abs(s)); if (!l) return fail(3, -1); if (!l.length) return fail(2, -1); const o = new Obj('Find'); o.l = l; o.i = 0; const h = newHandle(o); fnext(h, p, C); return h; }
function mv(a, b, f) { const n = K.vfs.get(abs(a)); if (!n) return fail(2); const t = K.vfs.get(abs(b)); if (t && t !== n) { if (!(f & 1) || t.kids) return fail(183); K.vfs.remove(t); } return K.vfs.move(n, abs(b)) ? 1 : fail(3); }
export function cp(a, b, nox) { const n = K.vfs.get(abs(a)); if (!n?.data) return fail(2); const t = K.vfs.get(abs(b)); if (t && nox) return fail(80); if (t?.kids || t && t.attr & 1) return fail(5); if (!K.vfs.dirOf(abs(b))) return fail(3); if (!K.vfs.room(n.size)) return fail(112); const d = K.vfs.put(abs(b), n.data.src ? Object.assign(new Data(n.data.src, n.data.off, n.data.len), { dirty: true }) : Data.of(n.data.bytes().slice())); if (!d) return fail(5); d.attr = n.attr; d.mtime = n.mtime; return 1; }

// ---- ntdll -----------------------------------------------------------------------------------
const ustr = p => rwn(r32(p + 4), r16(p) >> 1), astr = p => rsn(r32(p + 4), r16(p));
const minit = C => (p, s) => { const n = s ? C.len(s) * C.sz : 0; w16(p, n); w16(p + 2, n + C.sz); w32(p + 4, s); };
api('ntdll', {
  *LdrLoadDll(path, fl, n, o) { const m = yield* pe.load(ustr(n)); if (!m) return 0xC0000135 | 0; w32(o, m.base); return 0; }, *LdrUnloadDll(h) { return (yield* DLLS.kernel32.fns.get('FreeLibrary').f(h)) ? 0 : 0xC0000135 | 0; }, LdrGetDllHandle(p, f, n, o) { const m = pe.findMod(ustr(n)); if (!m) return 0xC0000135 | 0; w32(o, m.base); return 0; }, LdrGetProcedureAddress(h, n, i, o) { const m = modOf(h), a = m && pe.sym(m, n ? astr(n) : i); w32(o, a || 0); return a ? 0 : 0xC0000139 | 0; },
  NtOpenProcessToken(h, a, p) { DLLS.advapi32.fns.get('OpenProcessToken').f(h, a, p); return 0; }, NtAdjustPrivilegesToken(h, d, n, l, o, r) { return 0; }, NtShutdownSystem(a) { return 0; },
  RtlMoveMemory(d, s, n) { u8.copyWithin(d, s, s + (n >>> 0)); }, RtlZeroMemory(d, n) { u8.fill(0, d, d + (n >>> 0)); }, RtlFillMemory(d, n, v) { u8.fill(v, d, d + (n >>> 0)); }, RtlCompareMemory(a, b, n) { let i = 0; while (i < n && u8[a + i] === u8[b + i]) i++; return i; },
  RtlGetVersion(p) { DLLS.kernel32.fns.get('GetVersionExW').f(p); return 0; }, RtlGetNtVersionNumbers(a, b, c) { w32(a, 5); w32(b, 1); w32(c, 0xf0000a28); }, RtlNtStatusToDosError(s) { return s === 0 ? 0 : 317; }, RtlInitUnicodeString(p, s) { minit(W)(p, s); }, RtlInitAnsiString(p, s) { minit(A)(p, s); }, RtlFreeUnicodeString(p) { mfree(r32(p + 4)); wn(p, 0, 0); }, RtlFreeAnsiString(p) { mfree(r32(p + 4)); wn(p, 0, 0); }, RtlUnicodeStringToAnsiString(d, s, al) { const t = ustr(s); if (al) w32(d + 4, malloc(t.length + 1)); w16(d, t.length); w16(d + 2, t.length + 1); A.put(r32(d + 4), t); return 0; }, RtlAnsiStringToUnicodeString(d, s, al) { const t = astr(s); if (al) w32(d + 4, malloc(t.length * 2 + 2)); w16(d, t.length * 2); w16(d + 2, t.length * 2 + 2); W.put(r32(d + 4), t); return 0; },
  NtQuerySystemInformation(c, p, n, r) { if (r) w32(r, 0); return 0xC0000003 | 0; }, NtQueryInformationProcess(h, c, p, n, r) { if (c === 0) { wn(p, 259, P.peb, 1, 8, P.id, 0); if (r) w32(r, 24); return 0; } if (c === 7) { w32(p, 0); return 0; } return 0xC0000003 | 0; }, NtSetInformationThread(h, c, p, n) { return 0; }, NtClose(h) { closeHandle(h); return 0; }, NtQueryPerformanceCounter(a, b) { w64(a, Math.round(now() * 3579.545)); if (b) w64(b, 3579545); return 0; }, *NtDelayExecution(al, p) { const d = r64(p); yield { until: now() + Number(-d) / 1e4 }; return 0; }, *NtYieldExecution() { yield { until: 0 }; return 0; }, DbgPrint(f) { return 0; }, RtlGetLastWin32Error() { return getErr(); }, RtlSetLastWin32Error(e) { setErr(e); }, NtQueryTimerResolution(a, b, c) { w32(a, 156250); w32(b, 10000); w32(c, 10000); return 0; }, NtSetTimerResolution(a, b, c) { w32(c, 10000); return 0; }, NtTerminateProcess(h, c) { throw new Exit(c); }, RtlInterlockedPushEntrySList(h, e) { const o = r32(h); w32(e, o); w32(h, e); return o; }, RtlInterlockedPopEntrySList(h) { const o = r32(h); if (o) w32(h, r32(o)); return o; }, NtAllocateVirtualMemory(h, pb, z, pn, t, prot) { const b = P.vm.alloc(r32(pb), r32(pn), prot & 0xff); if (!b) return 0xC0000017 | 0; w32(pb, b); w32(pn, r32(pn) + 4095 & ~4095); return 0; }, NtFreeVirtualMemory(h, pb, pn, t) { P.vm.free(r32(pb)); return 0; }, NtProtectVirtualMemory(h, pb, pn, prot, old) { w32(old, P.vm.protect(r32(pb), r32(pn), prot)); return 0; }, RtlComputeCrc32(c, p, n) { c = ~c; for (let i = 0; i < n; i++) { c ^= u8[p + i]; for (let k = 0; k < 8; k++) c = c >>> 1 ^ (c & 1 ? 0xedb88320 : 0); } return ~c; }, RtlRandom(p) { const v = Math.imul(r32(p), 0x7fffffed) + 0x7fffffc3 & 0x7fffffff; w32(p, v); return v; }, RtlImageNtHeader(b) { return b + r32(b + 0x3c); },
});
alias('ntdll', { ZwClose: 'NtClose', ZwQueryInformationProcess: 'NtQueryInformationProcess', ZwQuerySystemInformation: 'NtQuerySystemInformation', RtlAllocateHeap: 'kernel32.HeapAlloc', RtlFreeHeap: 'kernel32.HeapFree', RtlReAllocateHeap: 'kernel32.HeapReAlloc', RtlSizeHeap: 'kernel32.HeapSize', RtlEnterCriticalSection: 'kernel32.EnterCriticalSection', RtlLeaveCriticalSection: 'kernel32.LeaveCriticalSection', RtlInitializeCriticalSection: 'kernel32.InitializeCriticalSection', RtlDeleteCriticalSection: 'kernel32.DeleteCriticalSection', RtlTryEnterCriticalSection: 'kernel32.TryEnterCriticalSection', RtlUnwind: 'kernel32.RtlUnwind', RtlExitUserThread: 'kernel32.ExitThread' });
alias('kernel32', { RtlMoveMemory: 'ntdll.RtlMoveMemory', RtlZeroMemory: 'ntdll.RtlZeroMemory', RtlFillMemory: 'ntdll.RtlFillMemory' });

export const gptr = h => h & 2 ? s32[(h & ~3) >> 2] : h;

// ---- named pipes ------------------------------------------------------------------------------
const pipes = new Map(); // lower-case name -> Set of server ends
const pname = s => s.toLowerCase().replace(/^\\\\[^\\]*\\/, '');
function pipeOpen(name, access, flags) {
  const set = pipes.get(pname(name)); if (!set?.size) return fail(2, -1);
  const s = [...set].find(x => !x.on && !x.gone && (x.listen || !x.used)); if (!s) return fail(231, -1);
  s.on = s.used = true; const c = new PipeEnd(s.to, s.pipe); c.ovl = flags & 0x40000000; s.listen?.(); s.listen = null; wake(); return newHandle(c);
}
api2('kernel32', C => ({
  CreateNamedPipe(n, mode, type, max, o, i, t, sa) {
    const nm = C.s(n), k = pname(nm); if (!/^\\\\\.\\pipe\\./i.test(nm)) return fail(123, -1); let set = pipes.get(k); if (set?.size && (mode & 0x80000 || set.size >= set.max)) return fail(mode & 0x80000 ? 5 : 231, -1); if (!set?.size) { pipes.set(k, set = new Set()); set.max = (max & 255) === 255 ? Infinity : max; }
    const e = new PipeEnd(new Pipe(type & 4), new Pipe(type & 4)); e.srv = set; e.mread = type & 2; e.ovl = mode & 0x40000000; e.nowait = type & 1; set.add(e); return inherit(newHandle(e), inhsa(sa));
  },
  *WaitNamedPipe(n, t) { const k = pname(C.s(n)); if (!pipes.get(k)?.size) return fail(2); const free = () => [...pipes.get(k) ?? []].some(x => !x.on) || undefined; const r = yield { test: free, until: until(t || 50), to: 0 }; return r ? 1 : fail(121); },
  *CallNamedPipe(n, i, ni, o, no, rd, t) { const h = pipeOpen(C.s(n), 0xc0000000, 0); if (h === -1) return 0; const f = H(h); f.mread = true; f.write(i, ni); if (!f.avail()) yield { test: () => f.avail() || undefined, until: until(t || 50) }; const c = f.read(o, no); if (rd) w32(rd, c); closeHandle(h); return 1; },
  GetNamedPipeHandleState(h, st, inst, a, b, u, n) { const f = H(h); if (!f?.pipe && !f?.to) return fail(6); if (st) w32(st, f.mread ? 2 : 0); if (inst) w32(inst, f.srv?.size ?? 1); return 1; },
}));
api('kernel32', {
  *ConnectNamedPipe(h, ov) { const f = H(h); if (!f?.srv) return fail(6); if (f.on) return fail(535); if (ov && f.ovl) { const p = P; w32(ov, 0x103); f.listen = () => { if (!p.dead) within(p, () => complete(f, ov, 0)); }; return fail(997); } if (f.nowait) { f.listen = () => {}; return fail(536); } f.listen = () => {}; yield { test: () => f.on || undefined }; return 1; },
  DisconnectNamedPipe(h) { const f = H(h); if (!f?.srv) return fail(6); f.to.wclosed = f.pipe.rclosed = true; f.to.serve(); f.pipe = new Pipe(f.pipe.msg); f.to = new Pipe(f.to.msg); f.on = f.used = false; return 1; },
  SetNamedPipeHandleState(h, m, a, b) { const f = H(h); if (!f || f.ftype !== 3) return fail(6); if (m) { f.mread = r32(m) & 2; f.nowait = r32(m) & 1; } return 1; },
  *TransactNamedPipe(h, i, ni, o, no, rd, ov) { const f = H(h); if (!f?.pipe) return fail(6); f.write(i, ni); if (!f.avail()) yield { test: () => f.avail() || undefined }; const c = f.read(o, no); if (rd) w32(rd, c); if (ov) complete(f, ov, c); return f.more ? fail(234) : 1; },
  GetNamedPipeInfo(h, fl, o, i, mx) { const f = H(h); if (!f || f.ftype !== 3) return fail(6); if (fl) w32(fl, (f.srv ? 1 : 0) | (f.pipe?.msg ? 4 : 0)); if (o) w32(o, 4096); if (i) w32(i, 4096); if (mx) w32(mx, f.srv?.max === Infinity ? 255 : f.srv?.max ?? 1); return 1; },
  // completion ports
  CreateIoCompletionPort(h, port, key, n) { let o = port ? H(port, 'Port') : null; if (port && !o) return fail(6); if (!o) { o = new Obj('Port'); o.q = []; port = newHandle(o); } if (h !== -1) { const f = H(h); if (!f) return fail(6); f.port = o; f.pkey = key; } return port; },
  *GetQueuedCompletionStatus(port, pn, pk, pov, ms) { const o = H(port, 'Port'); if (!o) return fail(6); if (!o.q.length) { const r = yield { test: () => o.q.length || undefined, until: until(ms), to: 0 }; if (!r) { w32(pov, 0); return fail(258); } } const [n, k, ov, e] = o.q.shift(); w32(pn, n); w32(pk, k); w32(pov, ov); return e ? fail(e) : 1; },
  PostQueuedCompletionStatus(port, n, k, ov) { const o = H(port, 'Port'); if (!o) return fail(6); o.q.push([n, k, ov, 0]); wake(); return 1; },
  BindIoCompletionCallback(h, cb, fl) { const f = H(h); if (!f) return fail(6); const o = f.port = new Obj('Port'); o.q = []; createThread(P, function* () { for (;;) { if (!o.q.length) yield { test: () => o.q.length || undefined }; const [n, , ov, e] = o.q.shift(); yield [cb, e, n, ov]; } }); return 1; },
});
// Side-by-side redirection exists for the common controls and for every loaded Visual C++ runtime, which refuse to start without it.
const actx = (n, k, d) => { n = n.toLowerCase(); if (k !== 2 || !(n === 'comctl32.dll' || /^(msvc[rpm]|mfc|atl|vcomp)[m0-9]\w*\.dll$/.test(n) && P.mods.some(m => m.file === n))) return fail(14007); const c = r32(d), q = P.actx ??= (() => { const p = malloc(20); wn(p, 20, 2, 0, 0, 0); return p; })(); u8.fill(0, d + 4, d + c); wn(d + 4, 1, q, 20, 0, 0, q, 20); if (c >= 64) wn(d + 56, 0, 2); return 1; };
