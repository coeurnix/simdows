// Declarative container configuration: defaults, validation and permission summary.
export const DEFAULTS = {
  name: 'Simdows', id: 'default', memory: 512, cpu: 1, storage: 4096, maxProcesses: 32,
  display: { width: 0, height: 0, scale: 'fit', smooth: true }, audio: { enabled: true, volume: 1 }, input: { gamepad: true, map: null, pointerLock: true },
  mode: 'desktop', persistence: 'persistent', disk: [], files: [], directories: [], mounts: [], registry: {}, install: [], start: [], exit: 'none',
  permissions: { network: [], clipboard: true, upload: true, download: true, saveDisk: true }, wallpaper: 'horizon', console: true, debug: false,
};
const num = (v, lo, hi, k) => { if (typeof v !== 'number' || !(v >= lo && v <= hi)) throw new TypeError(`config.${k} must be a number between ${lo} and ${hi}`); return v; };
const one = (v, l, k) => { if (!l.includes(v)) throw new TypeError(`config.${k} must be one of: ${l.join(', ')}`); return v; };
export function normalize(c = {}) {
  if (typeof c !== 'object' || c === null || Array.isArray(c)) throw new TypeError('config must be an object'); for (const k in c) if (!(k in DEFAULTS)) throw new TypeError(`unknown configuration key "${k}"`);
  const o = { ...DEFAULTS, ...c }; for (const k of ['display', 'audio', 'input', 'permissions']) { for (const q in c[k] ?? {}) if (!(q in DEFAULTS[k])) throw new TypeError(`unknown configuration key "${k}.${q}"`); o[k] = { ...DEFAULTS[k], ...c[k] }; }
  num(o.memory, 32, 2047, 'memory'); num(o.cpu, .05, 1, 'cpu'); num(o.storage, 1, 65536, 'storage'); num(o.maxProcesses, 1, 256, 'maxProcesses'); num(o.display.width, 0, 7680, 'display.width'); num(o.display.height, 0, 4320, 'display.height'); num(o.audio.volume, 0, 1, 'audio.volume');
  one(o.mode, ['desktop', 'app', 'fullscreen'], 'mode'); one(o.persistence, ['persistent', 'temporary', 'readonly', 'disposable'], 'persistence'); one(o.exit, ['none', 'close', 'reset'], 'exit'); one(o.display.scale, ['fit', 'integer', 'stretch', 'none'], 'display.scale');
  o.disk = (Array.isArray(o.disk) ? o.disk : [o.disk]).map((x, i) => { if (typeof x === 'string') x = { url: x }; if (!x || !['url', 'data', 'base64'].some(k => x[k])) throw new TypeError(`config.disk[${i}] must be an address or {url | data | base64}`); return x; });
  const cmd = (l, k) => (Array.isArray(l) ? l : [l]).map((x, i) => { if (typeof x === 'string') x = { command: x }; if (typeof x?.command !== 'string') throw new TypeError(`config.${k}[${i}].command must be a string`); return { args: '', cwd: null, env: null, ...x }; }); o.install = cmd(o.install, 'install'); o.start = cmd(o.start, 'start');
  for (const [i, f] of o.files.entries()) if (typeof f?.path !== 'string' || !/^[a-z]:[\\/]/i.test(f.path)) throw new TypeError(`config.files[${i}].path must be an absolute path such as C:\\App\\app.exe`); const n = o.permissions.network; if (!Array.isArray(n) || n.some(h => typeof h !== 'string')) throw new TypeError('config.permissions.network must be a list of host names'); if (!/^[\w.-]{1,64}$/.test(o.id)) throw new TypeError('config.id may contain only letters, digits, dot, dash and underscore'); return o;
}
/** Human-readable list of what an imported configuration would do. */
export function consent(c) {
  const l = []; for (const x of c.install) l.push(['run', `Install by running ${x.command} ${x.args}`.trim()]); for (const x of c.start) l.push(['run', `Start ${x.command} ${x.args}`.trim()]); if (c.permissions.network.length) l.push(['net', `Contact these servers: ${c.permissions.network.join(', ')}`]); for (const f of [...c.disk, ...c.files]) if (f.url) l.push(['net', `Download ${f.url}`]); if (c.permissions.clipboard) l.push(['clip', 'Exchange text with your clipboard when you copy or paste']); if (c.permissions.download) l.push(['file', 'Offer files for you to save']); l.push(['cpu', `Use up to ${c.memory} MB of memory per program and ${c.storage} MB of storage`]); return l;
}
