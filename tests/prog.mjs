// Runs one test program headless and compares it with the recorded Windows output.
import fs from 'node:fs'; import path from 'node:path'; import { boot, put, run, ROOT } from './harness.mjs'; import { compare } from './sim.mjs';
const e = process.argv[2], st = await boot(); for (const f of [e, 'test.tlb']) put('C:\\app\\' + f, path.join(ROOT, 'tests/bin', f)); const code = await run('C:\\app\\' + e, { cwd: 'C:\\app' }).catch(x => x.message);
const g = fs.readFileSync(path.join(ROOT, 'tests/golden', e.replace(/\.exe$/, '.txt')), 'utf8'), [, want] = /^exit (\S+)\n/.exec(g), out = st.out.replace(/\r/g, ''); const bad = compare(g.replace(/^exit \S+\n/, ''), out).filter(x => !x.ok);
for (const b of bad.slice(0, 8)) console.log('DIFF', b.name, b.text ? JSON.stringify(b.text) : `${b.bad}/${b.cells} worst ${b.worst}`); if (String(code) !== want) console.log('exit code', code, 'expected', want); process.exit(bad.length || String(code) !== want ? 1 : 0);
