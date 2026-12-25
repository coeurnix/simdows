// Headless tests: CPU, Win32 behaviour against recorded Windows output, storage, archives, isolation.
import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { PROGRAMS } from './programs.mjs'; import { native, compare } from './sim.mjs';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))), T = (...a) => path.join(root, 'tests', ...a), gold = e => T('golden', e.replace(/\.exe$/, '.txt'));
if (process.argv.includes('--record')) { for (const p of PROGRAMS) if (p.native !== false && (!process.argv[3] || process.argv.slice(3).includes(p.exe))) { const r = native(p.exe); fs.writeFileSync(gold(p.exe), `exit ${r.code}\n${r.out}`); console.log('recorded', p.exe, r.out.split('\n').length, 'lines, exit', r.code); } process.exit(); }
let pass = 0, fail = 0; const only = process.argv[2];
const ok = (name, good, why = '') => { good ? pass++ : fail++; console.log(`${good ? 'ok  ' : 'FAIL'} ${name}${good ? '' : '  ' + why}`); };
const node = (name, f, args = [], test = r => r.status === 0) => { if (only && !name.includes(only)) return; const r = spawnSync(process.execPath, [T(f), ...args], { encoding: 'utf8', timeout: 240000, maxBuffer: 1 << 26 }); ok(name, test(r), (r.stdout + r.stderr).trim().split('\n').slice(-6).join('\n       ')); return r; };
node('cpu: interpreter and JIT agree with the reference CPU', 'cpudiff.mjs', [], r => /interp: (\d+)\/\1 match/.test(r.stdout) && /jit: (\d+)\/\1 match/.test(r.stdout));
node('cmd: batch files behave as under the real cmd.exe', 'batch.mjs');
node('com: interface layouts match the published headers', 'vtables.mjs', [], r => r.status === 0 && !/[1-9]\d* differ/.test(r.stdout));
for (const p of PROGRAMS) if (p.node) node('program: ' + p.exe, 'prog.mjs', [p.exe]);
for (const f of fs.readdirSync(T('unit')).filter(f => f.endsWith('.mjs')).sort()) { if (only && !f.includes(only)) continue; const r = spawnSync(process.execPath, [T('unit', f)], { encoding: 'utf8', timeout: 240000, maxBuffer: 1 << 26 }); const l = r.stdout.split('\n').filter(x => /^(ok|FAIL) /.test(x)); for (const x of l) ok(f.replace('.mjs', ': ') + x.replace(/^(ok|FAIL)\s+/, ''), x.startsWith('ok')); if (r.status !== 0 && !l.some(x => x.startsWith('FAIL')) || !l.length) ok(f, false, (r.stdout + r.stderr).trim().slice(-900)); }
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
