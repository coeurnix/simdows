// Process creation and command-line handling.
import { K, P, T, R, Process, Obj, createThread, within, wake, newHandle, malloc, wn, w32, w16, W, u8, Fatal, Exit, endProcess, now, NEWER, newer } from './rt.js';
import * as pe from './pe.js';
import { console_, con } from './console.js';
import { shutdown } from './dll/kernel32.js';
import { setup16 } from './setup16.js';

export function splitCmd(s) { const o = []; let cur = '', q = false, any = false; for (let i = 0; i < s.length; i++) { const c = s[i]; if (c === '\\') { let n = 0; while (s[i] === '\\') { n++; i++; } if (s[i] === '"') { cur += '\\'.repeat(n >> 1); if (n & 1) cur += '"'; else i--; } else { cur += '\\'.repeat(n); i--; } any = true; } else if (c === '"') { q = !q; any = true; } else if ((c === ' ' || c === '\t') && !q) { if (any) o.push(cur); cur = ''; any = false; } else { cur += c; any = true; } } if (any) o.push(cur); return o; }
/** Resolve the executable named by a command line; handles unquoted paths containing spaces. */
function resolve(app, cmd, cwd, home, env) {
  const v = K.vfs, path = (env.get('PATH')?.[1] ?? '').split(';');
  const find = (n, search) => { for (const e of /\.\w{1,4}$/.test(n) ? ['', '.exe'] : ['.exe', '']) { const f = n + e; if (/[\\/:]/.test(f)) { const p = v.abs(f, cwd); if (v.get(p)?.data) return p; } else for (const d of search ? [...home ? [home] : [], cwd, 'C:\\WINDOWS\\system32', 'C:\\WINDOWS', ...path] : [cwd]) { const p = v.abs(d + '\\' + f); if (v.get(p)?.data) return p; } } return null; };
  if (app) return find(app, false);
  cmd = cmd.trimStart();
  if (cmd[0] === '"') return find(cmd.slice(1).split('"')[0], true);
  const w = cmd.split(' '); for (let i = 1; i <= w.length; i++) { const p = find(w.slice(0, i).join(' '), true); if (p) return p; }
  return null;
}
export const defaultEnv = () => new Map(Object.entries({ SIMDOWS: '1', ALLUSERSPROFILE: 'C:\\Documents and Settings\\All Users', APPDATA: 'C:\\Documents and Settings\\User\\Application Data', CommonProgramFiles: 'C:\\Program Files\\Common Files', COMPUTERNAME: 'SIMDOWS', ComSpec: 'C:\\WINDOWS\\system32\\cmd.exe', HOMEDRIVE: 'C:', HOMEPATH: '\\Documents and Settings\\User', NUMBER_OF_PROCESSORS: '1', OS: 'Windows_NT', Path: 'C:\\WINDOWS\\system32;C:\\WINDOWS', PATHEXT: '.COM;.EXE;.BAT;.CMD', PROCESSOR_ARCHITECTURE: 'x86', PROCESSOR_IDENTIFIER: 'x86 Family 6 Model 13 Stepping 8, GenuineIntel', PROCESSOR_LEVEL: '6', PROCESSOR_REVISION: '0d08', ProgramFiles: 'C:\\Program Files', SystemDrive: 'C:', SystemRoot: 'C:\\WINDOWS', TEMP: 'C:\\Documents and Settings\\User\\Local Settings\\Temp', TMP: 'C:\\Documents and Settings\\User\\Local Settings\\Temp', USERNAME: 'User', USERPROFILE: 'C:\\Documents and Settings\\User', windir: 'C:\\WINDOWS' }).map(([k, v]) => [k.toUpperCase(), [k, v]]));
K.env = defaultEnv();

/** Start a program. Returns Process or a Win32 error number. */
export function spawn(app, cmd, o = {}) {
  const cwd = o.cwd ? K.vfs.abs(o.cwd) : 'C:';
  const path = resolve(app, cmd ?? app, cwd, o.parent?.dir, o.parent?.env ?? o.env ?? K.env);
  if (!path) return 2;
  if (/\.(bat|cmd)$/i.test(path)) return spawn('C:\\WINDOWS\\system32\\cmd.exe', `cmd /c "${cmd ?? app}"`, o);
  if (K.procs.size >= (K.cfg.maxProcesses ?? 32)) return 1455;
  const img = new pe.PE(K.vfs.get(path).data.bytes());
  if (!img.ok) { const q = setup16(path, cmd); if (q) return spawn(q[0], q[1], { ...o, cwd: q[2] }); K.lastWhy = img.why; return 193; }
  if (img.chars & 0x2000) return 193;
  if (img.dotnet) { K.lastWhy = 'This is a .NET program. The .NET runtime is not part of Simdows.'; return 193; }
  const p = new Process();
  p.refs++; p.path = path; p.name = K.vfs.split(path)[1]; p.dir = K.vfs.split(path)[0]; p.cwd = cwd; p.env = o.env ?? new Map(K.env); p.ppid = o.parent?.id; p.show = o.show; p.appId = o.appId ?? o.parent?.appId ?? p.id;
  p.cmdline = cmd ?? `"${path}"`; p.vfsabs = n => K.vfs.abs(n, p.cwd); p.console = img.sub === 3; p.stackSize = Math.max(0x40000, Math.min(img.stack, 0x1000000)) + 0xffff & ~0xffff;
  let t;
  try {
    within(p, () => {
      p.base = img.base >= 0x400000 ? 0x400000 : 0x400000;
      const lo = Math.max(img.base, 0x400000), hi = lo + img.size;
      const own = p.vm.alloc(img.base, img.size, 4, 'image'); // reserve the preferred range before kernel areas
      p.init(img.base < 0x2000000 && own ? hi + 0xffff & ~0xffff : 0x400000);
      if (own) p.vm.free(own);
      p.heap.h = malloc(64); p.heaps.set(p.heap.h, p.heap);
      peb(p, img);
      if (o.inherit && o.parent?.hinh) for (const i of [...o.parent.hinh].sort((a, b) => a - b)) { const h = o.parent.handles[i]; if (h) { while (p.handles.length < i) p.hfree.unshift(p.handles.push(undefined) - 1); h.refs++; p.handles[i] = h; (p.hinh ??= new Set()).add(i); } }
      p.con = !o.newcon && o.parent?.con || undefined;
      const std = o.std ?? (o.parent?.std && p.console && o.parent.console && !o.newcon ? o.parent.std.map(h => o.parent.handles[h >> 2]) : null); p.stdset = !!o.std;
      p.stdo = [0, 1, 2].map(i => std?.[i] ?? (p.console ? con(i > 0) : null));
      p.std = p.stdo.map(h => { if (!h) return 0; const i = p.handles.indexOf(h); return i > 0 ? i * 4 : newHandle(h, p); });
      p.fdi = o.fds?.map((x, i) => x && { ...x, h: i < 3 && p.std[i] ? p.std[i] : newHandle(x.o, p) });
      p.own = p.console && !!o.parent && (!o.parent.console || o.parent.own); p.nocon = o.nocon || o.parent?.console && o.parent.nocon; if (p.console && !o.std && !p.nocon) console_(p).attach(p);
      t = createThread(p, () => main(p, img, path));
      if (o.suspended) t.susp = 1;
    });
  } catch (e) { K.procs.delete(p.id); K.lastWhy = e.message; if (K.cfg.debug) K.host.log('spawn: ' + e.stack); return 8; }
  K.host.post({ t: 'procstart', pid: p.id, name: p.name, path, console: p.console && !p.nocon, own: p.own, con: p.con?.id, app: p.appId, cmd: p.cmdline, cwd: p.cwd, by: p.parent?.id });
  return p;
}
function peb(p, img) {
  const b = p.peb, pp = b + 0x1000; const us = (a, s) => { const q = malloc(s.length * 2 + 2); W.put(q, s); w16(a, s.length * 2); w16(a + 2, s.length * 2 + 2); w32(a + 4, q); };
  wn(b, 0, -1, img.base, b + 0x800, pp, 0, p.heap.h); w32(b + 0x64, 1); wn(b + 0xa4, 5, 1, 0x300 << 16 | 2600, 2); w32(b + 0xb4, img.sub);
  wn(pp, 0x1000, 0x1000, 1); us(pp + 0x24, p.cwd + '\\'); us(pp + 0x30, p.env.get('PATH')?.[1] ?? ''); us(pp + 0x38, p.path); us(pp + 0x40, p.cmdline);
  const l = b + 0x800; wn(l, 0x28, 1, 0); for (const o of [0xc, 0x14, 0x1c]) wn(l + o, l + o, l + o);
}
/** Publish the loader list (used by position-independent code and some protectors). */
function ldr(p) {
  const l = p.peb + 0x800, ents = p.mods.map(m => { const e = malloc(0x60); wn(e + 0x18, m.base, m.entry ?? 0, m.size); for (const [o, s] of [[0x24, m.path], [0x2c, m.file]]) { const q = malloc(s.length * 2 + 2); W.put(q, s); w16(e + o, s.length * 2); w16(e + o + 2, s.length * 2 + 2); w32(e + o + 4, q); } return e; });
  for (const [o, k] of [[0xc, 0], [0x14, 8], [0x1c, 16]]) { const ring = [l + o, ...ents.map(e => e + k)]; ring.forEach((a, i) => wn(a, ring[(i + 1) % ring.length], ring[(i + ring.length - 1) % ring.length])); }
}
const VCY = { 70: '2002', 71: '2003', 80: '2005', 90: '2008', 100: '2010', 110: '2012', 120: '2013', 140: '2015' };
const hint = l => { for (const n of l) { const m = /^(?:msvc[pr]|mfc)(\d+)/i.exec(n), y = m && VCY[m[1]]; if (y) return `It belongs to the Visual C++ ${y} runtime (x86): install that package here, or copy the DLL next to the program.`; if (/^(d3dx|xinput|xaudio|x3daudio)/i.test(n)) return 'It belongs to the DirectX End-User Runtime: install that package here, or copy the DLL next to the program.'; } return 'Copy the missing DLL next to the program.'; };
function* main(p, img, path) {
  const inits = [];
  for (const d of ['ntdll', 'kernel32']) yield* pe.load(d);
  const m = yield* pe.image(img, path, true, inits);
  p.mods = [m, ...p.mods.filter(x => x !== m)];
  if (p.lost?.length) { const l = [...new Set(p.lost)]; throw new Fatal(l.some(newer) ? NEWER : `This program needs ${l.join(', ')}, which was not found. ${hint(l)}`); };
  ldr(p);
  for (const d of inits) if (!(yield* pe.init(d, 1, 1))) throw new Fatal(`${d.file} failed to initialise.`);
  yield* pe.init(m, 1, 1);
  const r = yield [m.entry, p.peb];
  yield* shutdown();
  throw new Exit(r);
}
