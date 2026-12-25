// Compatibility tracing (debug environments only): records the API calls a program makes.
import { ALL } from './com.js';
import { desk } from './win.js';
import { K, now, DLLS, P, T, SP, r32, rf32, u8 } from './rt.js';
const log = []; let live = null;
const show = (x, str) => { if (typeof x === 'bigint') return x.toString(16) + 'n'; if (typeof x !== 'number') return typeof x; const h = (x >>> 0).toString(16); if (!str || x >>> 0 < 0x10000 || x >>> 0 >= u8.length) return h; let s = '', i = x; for (; i < x + 160 && u8[i] >= 32 && u8[i] < 127; i++) s += String.fromCharCode(u8[i]); if (s.length === 1 && !u8[i]) { s = ''; for (i = x; i < x + 320 && u8[i] >= 32 && u8[i] < 127 && !u8[i + 1]; i += 2) s += String.fromCharCode(u8[i]); } return s.length > 2 ? `${h}"${s}"` : h; };
/** pattern: "dll!function" regular expression; '' stops recording. */
export function trace(pattern, { max = 4000, strings = true, stack = 0, floats = 0 } = {}) {
  log.length = 0; if (!pattern) { live = null; return; } live = new RegExp(pattern, 'i');
  for (const [n, k, d] of [...Object.keys(DLLS).flatMap(n => [...DLLS[n].fns].map(([k, d]) => [n, k, d])), ...ALL.flatMap(I => I.m.map(d => [I.name, d.key, d]))]) {
    if (d.traced || !d.f || !live.test(n + '!' + k)) continue; d.traced = true; const f = d.f, id = n + '!' + k;
    d.f = function (...a) { if (!live?.test(id)) return f.apply(this, a); if (log.length > max) log.splice(0, max >> 1); const at = (r32(SP) >>> 0).toString(16), v = a.length ? a : Array.from({ length: stack }, (_, i) => r32(SP + 4 + 4 * i)); const fl = floats ? ' ' + v.filter(x => typeof x === 'number' && x >>> 0 > 0x10000 && (x & 3) === 0 && x >>> 0 < u8.length - 4 * floats).map(x => '{' + Array.from({ length: floats }, (_, i) => +rf32(x + 4 * i).toPrecision(4)).join(' ') + '}').join(' ') : ''; const i = log.push(`${P.id}:${T?.id} ${at} ${n}!${k}(${v.map(x => show(x, strings)).join(', ')})${fl}`) - 1, e = log[i]; const r = f.apply(this, a); if (typeof r === 'number' && log[i] === e) log[i] += ' = ' + show(r, strings); return r; };
  }
}
export const tail = n => log.slice(-n);
/** Every thread: process, eip, CPU time, suspension, and the API calls it is inside. */
export const threads = () => [...K.threads].map(t => { const d = new DataView(t.ctx.buffer); return `${t.p.name} ${t.p.id}:${t.id} eip=${d.getUint32(32, true).toString(16)} esp=${d.getUint32(16, true).toString(16)} cpu=${t.cpu | 0}${t.susp ? ' susp=' + t.susp : ''}${t.wait ? ` wait ${t.wait.until === Infinity ? 'forever' : (t.wait.until - now() | 0) + 'ms'}${t.wait.what ? ' ' + t.wait.what : ''}` : ' ready'} ${t.frames.map(f => f.d?.name).join('>')}`; });
/** The window tree: handle, class, id, style, position and text. */
export const windows = () => { const o = [], rec = (w, d) => { for (const k of w.kids) { o.push(`${' '.repeat(d)}${k.h.toString(16)} ${k.cls?.name} #${k.id} ${(k.style >>> 0).toString(16)}/${(k.ex >>> 0).toString(16)} ${k.r} ${JSON.stringify(k.text ?? '').slice(0, 80)}`); rec(k, d + 1); } }; rec(desk, 0); return o; };
