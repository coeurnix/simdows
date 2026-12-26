// Stand-alone page: boots the last used environment, or a configuration named in the address.
import './element.js'; import { envs } from './envs.js';
const os = document.querySelector('simdows-os'), q = new URLSearchParams(location.hash.slice(1) || location.search), src = q.get('config') ?? q.get('app'); const framed = window.parent !== window; const KEY = 'simdows.env', get = s => { try { return s.getItem(KEY); } catch { return null; } };
// Each tab remembers its own environment; a new tab starts with the one used last.
os.onenv = (id, temp) => { try { if (temp) return sessionStorage.removeItem(KEY); sessionStorage.setItem(KEY, id); localStorage.setItem(KEY, id); } catch {} }; os.debug = q.has('debug');
const ask = async o => (await import('./launch.js')).launcher(os, { last: get(sessionStorage) ?? get(localStorage), ...o }).catch(() => {}); os.launcher = ask;
if (src) { os.setAttribute('untrusted', ''); os.setAttribute('src', src); if (q.get('mode')) os.setAttribute('mode', q.get('mode')); os.boot().catch(() => {}); }
else if (framed) {
  // A page that frames this one never reaches the visitor's own environments: each embedding origin gets a separate one.
  const by = q.get('parent') ?? location.ancestorOrigins?.[0] ?? document.referrer; const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(by)));
  os.boot({ name: 'Simdows', id: 'embed-' + [...d.slice(0, 8)].map(x => x.toString(16).padStart(2, '0')).join(''), persistence: q.has('temporary') ? 'temporary' : 'persistent' }).catch(() => {});
} else {
  os.onbusy = c => ask({ busy: c.id, notice: `${c.name} is open in another tab` }); const id = get(sessionStorage) ?? get(localStorage), l = await envs(), e = l.find(e => e.id === (id ?? 'default')); let always = false; try { always = !!localStorage.getItem('simdows.launcher'); } catch {}
  if (q.has('launcher') || !q.has('debug') && !q.has('temporary') && (always || !e)) ask(); else os.boot({ name: e?.name ?? 'Simdows', id: id ?? 'default', debug: os.debug, persistence: q.has('temporary') ? 'temporary' : 'persistent' }).catch(() => {});
}
addEventListener('pagehide', () => { if (os.state === 'running' && !os.debug) os.keepSession(false); });
addEventListener('beforeunload', e => { if (!os.debug && os.state === 'running' && os.unsaved()) e.preventDefault(); });
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:' && !q.has('nosw')) navigator.serviceWorker.register('sw.js').catch(() => {});
// Embedding through an iframe: the parent names its origin in the address (parent=https://…) and may then drive
// the environment that belongs to that origin. Messages from any other origin or window are ignored.
const parent_ = q.get('parent'); if (parent_ && framed) { const API = { run: (c, a, o) => os.run(c, a, o).then(r => r.pid), processes: () => os.processes(), write: (p, d) => os.fs.write(p, d), read: p => os.fs.read(p), list: p => os.fs.list(p), pause: on => os.pause(on), snapshot: n => os.snapshot(n), saveDisk: o => os.saveDisk(o), applyDisk: d => os.applyDisk(d), shutdown: () => os.shutdown() }; addEventListener('message', async e => { if (e.origin !== parent_ || e.source !== window.parent || e.data?.simdows !== 1) return; const { id, op, args = [] } = e.data; try { if (!Object.hasOwn(API, op)) throw new Error('Unknown operation'); e.source.postMessage({ simdows: 1, id, result: await API[op](...args) }, parent_); } catch (x) { e.source.postMessage({ simdows: 1, id, error: x.message }, parent_); } }); for (const t of ['ready', 'start', 'exit', 'finished', 'error', 'crash', 'shutdown']) os.addEventListener(t, e => window.parent.postMessage({ simdows: 1, event: t, detail: JSON.parse(JSON.stringify(e.detail ?? null)) }, parent_)); }
window.simdows = os;
