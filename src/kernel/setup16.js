// InstallShield 3 and 5 packages start with a 16-bit launcher whose only job is to unpack a 32-bit engine and run
// it. The launcher cannot run here (nor on 64-bit Windows), so its job is done directly.
import { K } from './rt.js';

// ---- PKWARE Data Compression Library, "implode" format ------------------------------------------------------------
// Code lengths are packed as runs: low nibble is the length, high nibble the number of further repeats.
const tab = s => { const L = []; for (const b of s) for (let i = 0; i <= b >> 4; i++) L.push(b & 15); const c = new Array(16).fill(0), o = [0], y = []; L.forEach(l => c[l]++); for (let i = 1; i < 16; i++) o[i] = o[i - 1] + c[i - 1]; L.forEach((l, i) => { y[o[l]++] = i; }); return [c, y]; };
const LT = tab([2, 35, 36, 53, 38, 23]), DT = tab([2, 20, 53, 230, 247, 151, 248]), LB = [3, 2, 4, 5, 6, 7, 8, 9, 10, 12, 16, 24, 40, 72, 136, 264], LX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8];
/** Expand n bytes at b[i]; null when the data is damaged or uses coded literals. */
export function explode(b, i, n) {
  const o = new Uint8Array(n), coded = b[i++], dict = b[i++]; let k = 0, bb = 0, bc = 0; if (coded || dict < 4 || dict > 6) return null;
  const bits = c => { while (bc < c) { bb |= b[i++] << bc; bc += 8; } const v = bb & (1 << c) - 1; bb >>>= c; bc -= c; return v; };
  const sym = ([c, y]) => { let code = 0, f = 0, x = 0; for (let l = 1; l < 16; l++) { code |= bits(1) ^ 1; const m = c[l]; if (code < f + m) return y[x + code - f]; x += m; f = f + m << 1; code <<= 1; } return 0; };
  while (k < n) {
    if (i > b.length + 4) return null; if (!bits(1)) { o[k++] = bits(8); continue; }
    const s = sym(LT), len = LB[s] + bits(LX[s]); if (len === 519) break; const q = len === 2 ? 2 : dict, d = (sym(DT) << q) + bits(q) + 1; if (d > k) return null;
    for (let j = 0; j < len && k < n; j++, k++) o[k] = o[k - d];
  }
  return o;
}
/** [program, command line, folder] that does the work of the 16-bit launcher at path, or null. */
export function setup16(path, cmd) {
  const v = K.vfs, dir = v.split(path)[0], pk = v.get(dir + '\\_inst32i.ex_')?.data?.bytes(); if (!pk || !v.get(dir + '\\setup.ins') || pk.length < 100) return null;
  const d = new DataView(pk.buffer, pk.byteOffset, pk.length); if (d.getUint32(0) !== 0x2aab79d8) return null;
  const tmp = K.env.get('TEMP')?.[1] ?? 'C:\\WINDOWS\\Temp'; let k = 1; while (v.get(`${tmp}\\_ISTMP${k}.DIR`)) k++; const to = `${tmp}\\_ISTMP${k}.DIR`; let p = 0x52, exe;
  for (let n = Math.min(d.getUint32(0x4e, true), 32); n--;) { const at = d.getUint32(p, true), len = d.getUint32(p + 8, true); p += 20; const s = () => { const l = d.getUint16(p, true); p += 2 + l; return String.fromCharCode(...pk.subarray(p - l, p)); }, from = s(), name = s(), b = len < 1 << 24 && explode(pk, at, len); if (!b || /[\\/:]/.test(name)) return null; v.put(`${to}\\${name}`, b); if (/^install\.exe$/i.test(from)) exe = `${to}\\${name}`; }
  if (!exe) return null;
  let v3 = !v.get(dir + '\\layout.bin'); for (const n of ['_setup.lib', '_setup32.lib', '_setup3i.lib']) { const l = v.get(`${dir}\\${n}`)?.data; if (l) { v.put(`${to}\\${n}`, l.bytes().slice()); v3 = true; } }
  const lid = v.get(dir + '\\setup.lid')?.data?.bytes(), lang = /default\s*=\s*([0-9a-f]+)/i.exec(lid ? String.fromCharCode(...lid) : '')?.[1] ?? '9', args = (cmd ?? '').replace(/^\s*("[^"]*"|\S+)\s*/, '').replace(/\/SMS\b/i, '').trim();
  return [exe, `${exe} ${args ? args + ' ' : ''}-f"${dir}\\setup.ins" ${v3 ? `-x"${dir}"` : `-x1"${dir}" -q1${lang.padStart(4, '0')}`}`, dir];
}
