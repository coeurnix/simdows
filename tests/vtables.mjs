// Checks every COM interface the kernel implements against the method order and argument counts in the
// (public domain) mingw-w64 headers bundled with zig. Usage: node tests/vtables.mjs
import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
globalThis.VT = []; const com = await import('../src/kernel/com.js'); const dir = execFileSync('python', ['-c', "import ziglang,os;print(os.path.dirname(ziglang.__file__)+'/lib/libc/include/any-windows-any')"]).toString().trim();
await import('../src/kernel/machine.js');
const norm = s => s.replace(/^get_/, 'Get').replace(/^put_?(?=[A-Z])/i, 'Set').replace(/_/g, '').toLowerCase(), wide = t => t.split(',').reduce((a, x) => a + (/\b(U?LARGE_INTEGER|CY|DATE|double|ULONGLONG|LONGLONG|REFERENCE_TIME|LONG64|REFTIME)\b(?!\s*\*)/.test(x) ? 2 : 1), 0);
const H = new Map(); for (const f of ['d3d9.h', 'd3d8.h', 'ddraw.h', 'd3d.h', 'dsound.h', 'dinput.h', 'unknwn.h', 'objidl.h', 'shobjidl.h', 'shlobj.h', 'oaidl.h', 'dmusici.h', 'dmusicc.h', 'strmif.h', 'control.h', 'dplay.h', 'dplay8.h', 'propidl.h', 'ocidl.h', 'olectl.h', 'oleidl.h', 'exdisp.h', 'servprov.h', 'urlmon.h', 'xaudio2.h']) {
  let s; try { s = fs.readFileSync(dir + '/' + f, 'latin1'); } catch { continue; }
  for (const m of s.matchAll(/DECLARE_INTERFACE_(?:IID_)?\((\w+)\s*,\s*(\w+)[^)]*\)\s*\{([\s\S]*?)\n\s*\}/g)) { const l = []; for (const q of m[3].matchAll(/STDMETHOD(?:_\s*\([^,]+,\s*(\w+)\s*\)|\s*\(\s*(\w+)\s*\))\s*\(\s*THIS_?\s*([\s\S]*?)\)\s*PURE/g)) l.push([q[1] ?? q[2], q[3].trim() ? wide(q[3]) : 0]); if (l.length) H.set(m[1], l); }
  for (const m of s.matchAll(/typedef struct (\w+)Vtbl\s*\{([\s\S]*?)END_INTERFACE\s*\}/g)) { const l = []; for (const q of m[2].matchAll(/STDMETHODCALLTYPE \*(\w+)\)\s*\(([\s\S]*?)\);/g)) l.push([q[1], wide(q[2]) - 1]); if (l.length && !H.has(m[1])) H.set(m[1], l); }
}
let bad = 0, n = 0, none = []; 
for (const I of com.ALL ?? []) { const h = H.get(I.name); if (!h) { none.push(I.name); continue; } n++; const p = [], c = h.length === I.m.length ? 0 : 1; if (c) p.push(`length ${I.m.length} vs ${h.length}`); for (let i = 0; i < Math.min(h.length, I.m.length); i++) { if (norm(h[i][0]) !== norm(I.m[i].key)) { p.push(`#${i} ${I.m[i].key} vs ${h[i][0]}`); break; } if (h[i][1] + 1 !== I.m[i].n) p.push(`${h[i][0]} args ${I.m[i].n - 1} vs ${h[i][1]}`); } if (p.length) { bad++; console.log(I.name + ': ' + p.slice(0, 4).join('; ')); } }
console.log(`${n} interfaces checked, ${bad} differ; not in headers: ${none.join(' ')}`); process.exit(bad ? 1 : 0);
