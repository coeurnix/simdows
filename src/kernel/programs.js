// Programs that ship with the environment. Each one is a genuine, tiny PE file in System32 whose entry point jumps to
// an import from "simdows.dll"; the import is a JS generator. Files are synthesised on demand and never persisted.
import { K, P, DLLS, api, wake } from './rt.js';
import { Data, Node } from './vfs.js'; import { oem } from './dll/kernel32.js'; import { splitCmd } from './boot.js'; import { FONTS, FLEN, ttf, loadFont } from './ttf.js';

const LEN = 0x800, ENC = new Map(); for (let i = 0; i < 256; i++) ENC.set(oem(i), i);
export const enc = s => { const o = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) o[i] = ENC.get(s[i]) ?? (s.charCodeAt(i) < 256 ? s.charCodeAt(i) : 63); return o; };
export const dec = b => { let s = ''; for (let i = 0; i < b.length; i++) s += oem(b[i]); return s; };
/** Build a PE32 file: a program importing simdows.dll!name, or an empty DLL with version information. */
function stub(file, name, sub, ver, desc) {
  const b = new Uint8Array(LEN), d = new DataView(b.buffer), w = (o, ...v) => v.forEach((x, i) => d.setUint32(o + 4 * i, x, true)), h = (o, ...v) => v.forEach((x, i) => d.setUint16(o + 2 * i, x, true)), str = (o, s) => { for (let i = 0; i < s.length; i++) b[o + i] = s.charCodeAt(i); return o + s.length + 1; };
  const base = 0x1000000, RV = 0x1000 - 0x200; h(0, 0x5a4d); w(60, 0x40); w(0x40, 0x4550); h(0x44, 0x14c, 1); w(0x48, 0x48025287, 0, 0); h(0x54, 224, name ? 0x10f : 0x210e);
  h(0x58, 0x10b); w(0x5c, LEN - 0x200, 0, 0, name ? 0x1000 : 0, 0x1000, 0x1000, base, 0x1000, 0x200); h(0x80, 5, 1, 5, 1, 4, 0); w(0x90, 0x2000, 0x200, 0); h(0x9c, sub, 0); w(0xa0, 0x40000, 0x1000, 0x100000, 0x1000, 0, 16);
  str(0x138, '.text'); w(0x140, LEN - 0x200, 0x1000, LEN - 0x200, 0x200); w(0x15c, 0xe0000060); let p = 0x200;
  if (name) { h(p, 0x25ff); w(p + 2, base + 0x1040); w(0xc0, 0x1010, 40); w(0x210, 0x1038, 0, 0, 0x1060, 0x1040); w(0x238, 0x1050, 0); w(0x240, 0x1050, 0); str(0x252, name); str(0x260, 'simdows.dll'); }
  p = 0x280; w(0xc8, p + RV, 0x500); const dir = (o, id, t) => { h(o + 14, 1); w(o + 16, id, t); }; dir(p, 16, 0x80000018); dir(p + 24, 1, 0x80000030); dir(p + 48, 0x409, 72); const v = p + 96; w(p + 72, v + RV, 0, 0);
  const wstr = (o, s) => { for (let i = 0; i < s.length; i++) h(o + 2 * i, s.charCodeAt(i)); return o + 2 * s.length + 2; }, al = o => o + 3 & ~3, node = (o, key, type, val, kids) => { let q = al(wstr(o + 6, key)); let n = 0; if (typeof val === 'string') { q = wstr(q, val); n = val.length + 1; } else if (val) { val(q); n = 52; q += 52; } for (const k of kids ?? []) { q = al(q); q = k(q); } h(o, q - o, n, type); return q; };
  const V = ver.split('.').map(Number), S = { CompanyName: 'Simdows', FileDescription: desc, FileVersion: ver, InternalName: file, OriginalFilename: file, ProductName: 'Simdows', ProductVersion: ver };
  const e = node(v, 'VS_VERSION_INFO', 0, q => w(q, 0xfeef04bd, 0x10000, V[0] << 16 | V[1], V[2] << 16 | V[3], V[0] << 16 | V[1], V[2] << 16 | V[3], 0x3f, 0, 0x40004, name ? 1 : 2), [q => node(q, 'StringFileInfo', 1, null, [q => node(q, '040904B0', 1, null, Object.entries(S).map(([k, x]) => q => node(q, k, 1, x)))]), q => node(q, 'VarFileInfo', 1, null, [q => { const r = al(wstr(q + 6, 'Translation')); w(r, 0x04b00409); h(q, r + 4 - q, 4, 0); return r + 4; }])]);
  w(p + 76, e - v); return b;
}
const SYSV = { comctl32: '5.82.2900.5512', shell32: '6.0.2900.5512', shlwapi: '6.0.2900.5512', msvcrt: '7.0.2600.5512', oleaut32: '5.1.2600.5512', riched20: '5.30.23.1230', wininet: '6.0.2900.5512', urlmon: '6.0.2900.5512', msi: '3.1.4001.5512', msxml3: '8.100.1048.0', msxml6: '6.20.1099.0', msvcp60: '6.0.8168.0', d3d9: '5.3.2600.5512', d3d8: '5.3.2600.5512', ddraw: '5.3.2600.5512', dsound: '5.3.2600.5512', dinput8: '5.3.2600.5512', dinput: '5.3.2600.5512' };
class Sys extends Data { constructor(mk, len = LEN) { super({ read: (d, o) => { d.set((this.b ??= mk()).subarray(o, o + d.length)); } }, 0, len); this.sys = true; this.dirty = false; } own(cap) { this.sys = false; super.own(cap); } }
const PROGS = new Map();
/** Register a program: prog('ping.exe', 3, function* (args, tail) { ... return exitCode; }) */
export function prog(file, sub, f, desc = file) { const name = file.replace(/\W/g, '_'); PROGS.set(file, [name, sub, desc]); api('simdows', { *[name]() { const t = P.cmdline.trimStart(), tail = t[0] === '"' ? t.slice(t.indexOf('"', 1) + 1 || t.length) : t.replace(/^\S+/, ''); const r = yield* f(splitCmd(P.cmdline).slice(1), tail.trimStart()); return r | 0; } }); }
const EXTRA = { 'winspool.drv': 0, 'comdlg32.dll': 0 }, NOFILE = /^(simdows|ntoskrnl)$/;
/** Make sure every system file exists; existing (replaced) files are left alone. */
export function install(vfs) {
  const S = 'C:\\WINDOWS\\system32', T0 = Date.UTC(2008, 3, 14, 12), dir = vfs.mkdirs(S); if (!dir) return; const add = (d, file, mk, len) => { if (d.kids.has(file)) return; const n = d.add(new Node(file, false)); n.data = new Sys(mk, len); n.mtime = n.ctime = T0; };
  for (const [f, [n, sub, desc]] of PROGS) { const mk = () => stub(f, n, sub, '5.1.2600.5512', desc); add(dir, f, mk); if (/^(notepad|explorer|regedit)\.exe$/.test(f)) add(vfs.get('C:\\WINDOWS'), f, mk); }
  for (const L of Object.keys(DLLS)) if (!NOFILE.test(L)) { const f = L === 'winspool' ? 'winspool.drv' : L === 'hhctrl' ? 'hhctrl.ocx' : L + '.dll'; add(dir, f, () => stub(f, null, 2, SYSV[L] ?? '5.1.2600.5512', 'Simdows system library')); }
  const F = vfs.mkdirs('C:\\WINDOWS\\Fonts'); if (!F) return; for (const n of F.kids.values()) if (n.data && !n.data.sys) loadFont(n.data.bytes());
  for (const [f, face, st] of FONTS) { add(F, f, () => ttf(face, st).file, FLEN); for (const v of ['Windows NT', 'Windows']) K.reg.set(`HKLM\\Software\\Microsoft\\${v}\\CurrentVersion\\Fonts`, `${face}${['', ' Bold', ' Italic', ' Bold Italic'][st]} (TrueType)`, f); }
}
K.addfont = x => { const n = typeof x === 'string' ? K.vfs.get(x) : x, b = n?.data ? n.data.bytes() : n; if (b?.length && !n.data?.sys) loadFont(b); return 1; };
// ---- stream helpers working on kernel objects (console, file, pipe) --------------------------------------------
export function* put(o, b) {
  if (!o) return false; if (typeof b === 'string') b = enc(b); if (o.type === 'Con') { o.c.out(dec(b)); return true; }
  if (o.put) { if (o.put(b) < 0) return false; if (o.full()) yield { test: () => !o.full() || undefined }; return true; }
  if (o.node) { if (o.append) o.pos = o.node.size; const grew = Math.max(0, o.pos + b.length - o.node.size); if (!K.vfs.room(grew)) return false; o.node.data.write(b, o.pos); o.pos += b.length; o.node.mtime = Date.now(); if (o.node.parent) K.vfs.touch(o.node, grew); } return true;
}
/** Next chunk of input, or null at the end. */
export function* get(o) {
  if (!o) return null; if (o.type === 'Con') { const c = o.c; c.raw = false; c.pi = true; c.cwd = P.cwd; c.waiting = !c.lines.length; if (!c.lines.length && !c.eof) yield { test: () => c.lines.length || c.eof || undefined }; c.waiting = false; if (!c.lines.length) return null; c.keys = []; return enc(c.lines.shift()); }
  if (o.pipe) { const q = o.pipe; if (!o.avail()) yield { test: () => o.avail() || undefined }; if (!q.q.length) return null; const b = q.q.shift(); q.n -= b.length; wake(); return b; }
  if (o.node?.data) { const b = new Uint8Array(Math.min(65536, Math.max(0, (o.node.size ?? 0) - o.pos))); const n = o.node.data.read(b, o.pos); o.pos += n; return n ? b.subarray(0, n) : null; } return null;
}
const unget = (o, b) => { if (!b.length) return; if (o.type === 'Con') o.c.lines.unshift(dec(b)); else if (o.pipe) { o.pipe.q.unshift(b); o.pipe.n += b.length; } else o.pos -= b.length; };
/** One line without its terminator, or null at the end; unread bytes stay in the stream for other readers. */
export function* line(o) { const l = []; for (;;) { const b = yield* get(o); if (!b) return l.length ? dec(cat(l)).replace(/\r$/, '') : null; const i = b.indexOf(10); if (i >= 0) { l.push(b.subarray(0, i)); unget(o, b.slice(i + 1)); return dec(cat(l)).replace(/\r$/, ''); } l.push(b); } }
export const cat = l => { if (l.length === 1) return l[0]; const o = new Uint8Array(l.reduce((a, b) => a + b.length, 0)); let p = 0; for (const b of l) { o.set(b, p); p += b.length; } return o; };
export function* all(o) { const l = []; for (;;) { const b = yield* get(o); if (!b) return cat(l); l.push(b); } }
export const std = i => P.handles[P.std[i] >> 2];
