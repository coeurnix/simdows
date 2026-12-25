// Compares the argument count of every stdcall export with the MinGW import definitions that ship with ziglang.
import '../src/kernel/machine.js'; import { DLLS } from '../src/kernel/rt.js'; import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const Z = path.join(execFileSync('python', ['-c', 'import ziglang,os;print(os.path.dirname(ziglang.__file__))'], { encoding: 'utf8' }).trim(), 'lib/libc/mingw/lib32'); let n = 0, bad = 0;
for (const d in DLLS) { const f = path.join(Z, d + '.def'); if (!fs.existsSync(f)) continue; for (const m of fs.readFileSync(f, 'utf8').matchAll(/^(\w+)@(\d+)/gm)) { const x = DLLS[d].fns.get(m[1]); if (!x) continue; n++; if (x.clean !== +m[2]) { bad++; console.log(`${d}.${m[1]}: takes ${m[2] / 4} arguments, not ${x.clean / 4}`); } } }
console.log(`${n} exports checked, ${bad} wrong`); process.exit(bad ? 1 : 0);
