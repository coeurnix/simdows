// Assembles the machine: API modules, filesystem, registry and process launch.
export * as rt from './rt.js';
import { K, setCore, wake, endProcess, pump } from './rt.js';
import { VFS } from './vfs.js';
import { Registry, seed, setZone } from './registry.js';
import './seh.js'; import './pe.js'; import './dll/kernel32.js'; import './dll/msvcrt.js'; import './dll/crt2.js'; import './dll/gdi32.js'; import './dll/user32.js'; import './dll/advapi32.js'; import './dll/shell32.js'; import './dll/ole32.js'; import './dll/oleaut.js'; import './dll/typelib.js';  import './dll/rpc.js'; import './dll/ws2.js'; import './dll/shlwapi2.js'; import './dll/clip.js'; import './dll/meta.js'; import './dll/rest.js'; import './dll/misc.js'; import './dll/more.js'; import './dll/crypt32.js'; import './dll/usp10.js'; import './dll/comctl32.js'; import './dll/richedit.js'; import './dll/comdlg32.js'; import './dll/winmm.js'; import './dll/dsound.js'; import './dll/dinput.js'; import './dll/gdiplus.js'; import './dll/msvcp60.js'; import './dll/crt3.js'; import './dll/inf.js'; import './gl/d3d.js'; import './gl/ddraw.js'; import './gl/d3d7.js'; import './gl/opengl.js'; import './cmd.js'; import './tools.js'; import './msi.js'; import { install } from './programs.js'; import { classes } from './dll/msxml.js';
export { input, setScreen, wins, desk, flush, post } from './win.js';
export { K, wake, endProcess, pump };
export { spawn, defaultEnv } from './boot.js';
export { VFS, Registry, seed };
/** Apply moves and deletions a program scheduled for the next restart. */
function pending() {
  const k = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager', n = 'PendingFileRenameOperations', v = K.reg.get(k, n); if (typeof v !== 'string') return; const l = v.replace(/\0+$/, '').split('\0');
  for (let i = 0; i + 1 < l.length; i += 2) { const a = K.vfs.get(l[i].replace(/^\\\?\?\\/, '')), b = l[i + 1].replace(/^!?\\\?\?\\/, ''); if (!a) continue; if (b === '-') { if (!a.kids?.size) K.vfs.remove(a); } else { const t = K.vfs.get(b); if (t && t !== a) K.vfs.remove(t); K.vfs.move(a, b); } }
  K.reg.at(k).vals.delete(n.toLowerCase());
}
/** Finish mounting a file system: system programs, then work a program left for the next restart. */
export const mounted = () => { setZone(K.reg); classes(K.reg); install(K.vfs); pending(); };
export async function init({ core, vfs, reg, cfg, host }) {
  setCore(core instanceof WebAssembly.Module ? core : await WebAssembly.compile(core));
  K.cfg = cfg ?? {}; K.host = { ...K.host, ...host };
  K.vfs = vfs ?? new VFS(); K.reg = reg ?? new Registry();
  if (!vfs) seed(K.vfs, K.reg);
  mounted();
  if (K.cfg.storage) K.vfs.quota = K.cfg.storage * 1048576;
  return K;
}
