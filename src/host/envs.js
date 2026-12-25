// Saved environments. Each has its own folder of the origin's private file system, so tabs can run different ones
// side by side; `info` repeats the name and dates so that a list needs no machine and no lock.
export const root = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('simdows', { create: true });
export const dirName = id => 'e-' + id;
export async function envs() {
  const out = []; let d; try { d = await root(); } catch { return out; }
  for await (const [n, x] of d.entries()) if (x.kind === 'directory' && n.startsWith('e-')) { const id = n.slice(2); let i = null; try { i = JSON.parse(await (await (await x.getFileHandle('info')).getFile()).text()); } catch {} if (i || await held(id)) out.push({ snaps: [], name: id, ...i, id }); }
  return out.sort((a, b) => (b.t ?? 0) - (a.t ?? 0));
}
export async function removeEnv(id) { try { await (await root()).removeEntry(dirName(id), { recursive: true }); } catch (e) { if (e.name !== 'NotFoundError') throw new Error('This environment is open in another tab.'); } try { localStorage.removeItem('simdows.prefs.' + id); } catch {} }
const L = () => globalThis.navigator?.locks, key = id => 'simdows:' + id;
export const held = async id => !!(await L()?.query())?.held.some(l => l.name === key(id));
/** Claim an environment for this page. Resolves to a release function, or null while another tab has it. */
export const hold = (id, steal, lost) => !L() ? Promise.resolve(() => {}) : new Promise(ok => { L().request(key(id), steal ? { steal: true } : { ifAvailable: true }, l => { if (!l) return ok(null); return new Promise(r => ok(r)); }).catch(() => lost()); });
export const newId = n => (n.toLowerCase().replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'env') + '-' + Math.random().toString(36).slice(2, 6);
