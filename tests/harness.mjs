// Headless runner: boots the kernel in Node and executes one program.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import * as M from '../src/kernel/machine.js';
export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CORE = path.join(ROOT, 'core/target/wasm32-unknown-unknown/release/simdows_core.wasm');
export async function boot(cfg = {}, host = {}) {
  const st = { out: '', logs: [], posts: [] };
  await M.init({ core: fs.readFileSync(CORE), cfg, host: { stdout: s => { st.out += s; if (cfg.echo) process.stdout.write(s); }, log: s => { st.logs.push(s); if (cfg.echo) console.error(s); }, post: m => { st.posts.push(m); host.onpost?.(m); } } });
  return st;
}
export function put(guest, file) { M.K.vfs.put(guest, new Uint8Array(fs.readFileSync(file))); }
export function run(cmd, o = {}, timeout = 60000) {
  return new Promise((res, rej) => {
    const p = M.spawn(null, cmd, { cwd: 'C:\\', ...o });
    if (typeof p === 'number') return rej(new Error(`spawn failed: ${p} ${M.K.lastWhy ?? ''}`));
    const t = setTimeout(() => { if (!p.dead) { M.endProcess(p, -1); rej(new Error('timeout')); } }, timeout);
    p.onexit = c => { clearTimeout(t); res(c); }; M.wake();
  });
}
export { M };
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [f, ...a] = process.argv.slice(2); const cfg = JSON.parse(process.env.CFG ?? '{}');
  const st = await boot({ echo: true, debug: true, ...cfg }); const n = path.basename(f); put('C:\\app\\' + n, f);
  const t = performance.now(); const c = await run(`C:\\app\\${n} ${a.join(' ')}`, { cwd: 'C:\\app' }).catch(e => { console.error(e); return -1; });
  console.error(`\n[exit ${c}] ${(performance.now() - t).toFixed(0)} ms`); process.exit(0);
}
