// Persistent environments: one append-friendly pack file of immutable extents plus a dual-slot index.
// Snapshots and clones share extents, so they cost only index space.
import { VFS, Data, dump, undump } from './vfs.js';
import { Registry, REG, seed } from './registry.js'; import { applyTree, applyReg } from './disk.js'; import { root, dirName } from '../host/envs.js';

const HDR = 32, MAGIC = 0x31445353;
const crc = b => { let c = 0x811c9dc5; for (let i = 0; i < b.length; i++) c = Math.imul(c ^ b[i], 0x01000193); return c >>> 0; };
export class Store {
  /** pack/idx: objects with the FileSystemSyncAccessHandle interface */
  constructor(pack, idxs, info = null) { this.info = info; this.p = pack; this.i = idxs; this.gen = 0; this.fresh = []; this.ix = { envs: {} }; this.src = { read: (b, off) => { this.p.read(b, { at: off }); } }; for (const [k, h] of idxs.entries()) { const d = new DataView(new ArrayBuffer(HDR)); if (h.getSize() < HDR) continue; h.read(d, { at: 0 }); const g = d.getUint32(4, true), n = d.getUint32(8, true); if (d.getUint32(0, true) !== MAGIC || g <= this.gen || n > h.getSize() - HDR) continue; const b = new Uint8Array(n); h.read(b, { at: HDR }); if (crc(b) !== d.getUint32(12, true)) continue; try { this.ix = JSON.parse(new TextDecoder().decode(b)); this.gen = g; this.slot = k; } catch {} } this.scan(); }
  scan() { // rebuild the free list from live extents
    const u = new Map(), walk = t => { if (Array.isArray(t[4])) t[4].forEach(walk); else if (t[5]) u.set(t[4], Math.max(u.get(t[4]) ?? 0, t[5])); }; for (const e of Object.values(this.ix.envs)) { walk(e.tree); for (const s of e.snaps) walk(s.tree); if (e.base) walk(e.base.tree); } for (const [o, n] of this.fresh) u.set(o, n); const l = [...u].sort((a, b) => a[0] - b[0]); this.free = []; let p = 0; for (const [o, n] of l) { if (o > p) this.free.push([p, o - p]); p = Math.max(p, o + Math.ceil(n / 512) * 512); } this.end = p; this.used = l.reduce((s, x) => s + x[1], 0);
  }
  alloc(n) { n = Math.ceil(n / 512) * 512; for (let i = 0; i < this.free.length; i++) { const f = this.free[i]; if (f[1] >= n) { const o = f[0]; f[0] += n; f[1] -= n; if (!f[1]) this.free.splice(i, 1); return o; } } const o = this.end; this.end += n; return o; }
  /** Write dirty file contents, returning the extent offset. */
  ext(d, id) { if (d.src === this.src) return d.off; const b = d.bytes(); if (!b.length) return 0; const o = this.alloc(b.length); /* Live data that no index mentions yet: keep it until a save records it. */ this.fresh.push([o, b.length, id]); if (this.p.write(b, { at: o }) !== b.length) throw new Error('The browser storage quota is exhausted.'); if (d.buf && !d.pin) { d.buf = null; d.src = this.src; d.off = o; d.dirty = false; } else { d.src = this.src; d.off = o; d.dirty = false; d.buf = null; } return o; }
  flush() { this.p.flush(); const b = new TextEncoder().encode(JSON.stringify(this.ix)), h = new DataView(new ArrayBuffer(HDR)), k = this.slot === 0 ? 1 : 0; h.setUint32(0, MAGIC, true); h.setUint32(4, ++this.gen, true); h.setUint32(8, b.length, true); h.setUint32(12, crc(b), true); const f = this.i[k]; f.truncate(0); f.write(h, { at: 0 }); f.write(b, { at: HDR }); f.flush(); this.slot = k; this.scan(); this.p.truncate(this.end); if (this.info) { const e = this.list()[0], b = new TextEncoder().encode(JSON.stringify({ ...e, used: this.used })); this.info.truncate(0); this.info.write(b, { at: 0 }); this.info.flush(); } }
  list() { return Object.values(this.ix.envs).map(e => ({ id: e.id, name: e.name, t: e.t, snaps: e.snaps.map(s => ({ id: s.id, name: s.name, t: s.t })) })); }
  mount(tree, reg) { const v = new VFS(), r = new Registry(); const root = undump(tree, (o, n) => n ? new Data(this.src, o, n) : new Data()); v.mount('C:', root, { label: 'Simdows' }); r.load(reg); return { vfs: v, reg: r }; }
  open(id, name = id) { const e = this.ix.envs[id]; if (e && !e.prep) return this.mount(e.tree, e.reg); const v = new VFS(), r = new Registry(); seed(v, r); return { vfs: v, reg: r, fresh: true }; }
  /** While `prep` names an environment, saves mark it as unfinished: opening it starts its preparation again. */
  save(id, vfs, reg, name = id) { const tree = dump(vfs.drives.get('C:'), d => this.ext(d, id)), e = this.ix.envs[id] ??= { id, name, snaps: [] }; e.tree = tree; e.reg = reg.dump(); e.t = Date.now(); if (this.prep === id) e.prep = 1; else delete e.prep; this.fresh = this.fresh.filter(x => x[2] !== id); this.flush(); }
  /** Remember the saved state as the one that change sets start from. */
  setBase(id, on) { const e = this.ix.envs[id]; e.base = { on, tree: e.tree, reg: e.reg }; this.flush(); }
  snapshot(id, name) { const e = this.ix.envs[id]; const s = { id: Date.now().toString(36), name, t: Date.now(), tree: e.tree, reg: e.reg }; e.snaps.push(s); this.flush(); return s.id; }
  restore(id, sid) { const e = this.ix.envs[id], s = e.snaps.find(x => x.id === sid); if (!s) throw new Error('snapshot not found'); e.tree = s.tree; e.reg = s.reg; this.flush(); return this.mount(e.tree, e.reg); }
  drop(id, sid) { const e = this.ix.envs[id]; if (sid) e.snaps = e.snaps.filter(s => s.id !== sid); else delete this.ix.envs[id]; this.flush(); }
  /** Copy the saved state into another store. */
  clone(id, to, nid, name) { const e = this.ix.envs[id], m = this.mount(e.tree, e.reg); to.save(nid, m.vfs, m.reg, name); }
  close() { for (const h of [this.p, ...this.i, this.info]) h?.close?.(); }
}
const NAMES = ['pack', 'index0', 'index1', 'info'];
async function open(d) { const a = []; try { for (const n of NAMES) a.push(await (await d.getFileHandle(n, { create: true })).createSyncAccessHandle()); } catch (e) { a.forEach(x => x.close()); throw e; } return new Store(a[0], [a[1], a[2]], a[3]); }
/** Open one environment's storage, waiting up to `ms` for a closing tab to let go of it. */
export async function opfs(id, ms = 0) { const r = await root(); await migrate(r); const d = await r.getDirectoryHandle(dirName(id), { create: true }); for (const end = Date.now() + ms; ;) try { return await open(d); } catch (e) { if (Date.now() > end) throw e; await new Promise(f => setTimeout(f, 60)); } }
/** A private copy of an environment that another tab is using. Read again if a save happened meanwhile. */
export async function copyOf(id) {
  const d = await (await root()).getDirectoryHandle(dirName(id)); for (let i = 0; i < 9; i++) { const rd = async n => { const h = new MemHandle(); h.b = new Uint8Array(await (await (await d.getFileHandle(n)).getFile()).arrayBuffer()); return h; }; try { const x = await rd('index0'), y = await rd('index1'), p = await rd('pack'), s = new Store(p, [x, y]), t = new Store(p, [await rd('index0'), await rd('index1')]); if (s.gen === t.gen) return s; } catch {} } throw new Error('The environment is busy in another tab.');
}
/** Earlier versions kept every environment in one set of files. */
async function migrate(r) {
  try { await r.getFileHandle('pack'); } catch { return; } const o = await open(r); for (const e of Object.values(o.ix.envs)) { if (!/^[\w.-]+$/.test(e.id)) continue; const s = await open(await r.getDirectoryHandle(dirName(e.id), { create: true })), put = x => { const m = o.mount(x.tree, x.reg); s.save(e.id, m.vfs, m.reg, e.name); }; for (const x of e.snaps) { put(x); s.snapshot(e.id, x.name); Object.assign(s.ix.envs[e.id].snaps.at(-1), { id: x.id, t: x.t }); } put(e); s.close(); } o.close(); for (const n of NAMES) await r.removeEntry(n).catch(() => {});
}
/** In-memory handle for tests and private browsing. */
export class MemHandle { constructor() { this.b = new Uint8Array(0); } getSize() { return this.b.length; } read(d, { at = 0 } = {}) { const o = d instanceof DataView ? new Uint8Array(d.buffer) : d, s = this.b.subarray(at, at + o.length); o.set(s); return s.length; } write(d, { at = 0 } = {}) { const s = d instanceof DataView ? new Uint8Array(d.buffer) : d; if (at + s.length > this.b.length) { const n = new Uint8Array(at + s.length); n.set(this.b); this.b = n; } this.b.set(s, at); return s.length; } truncate(n) { const b = new Uint8Array(n); b.set(this.b.subarray(0, n)); this.b = b; } flush() {} close() {} }
export const memStore = () => new Store(new MemHandle(), [new MemHandle(), new MemHandle()]);

// ---- portable packages: "SIMDOWS1" u32 header length, JSON header, file contents; optionally gzipped -----
// `tree(add)` and `reg` describe the contents: everything, or with `on` in the header a change set (disk.js).
export async function pack({ tree, reg, ...head_ }, gz = true) {
  const parts = []; let p = 0, q = [], n = 0; const cut = () => { if (n) parts.push(new Blob(q)); q = []; n = 0; }; const t = tree?.(d => { const b = d.bytes(), o = p; q.push(b.slice()); p += b.length; if ((n += b.length) > 4 << 20) cut(); return o; }) ?? null; cut(); const head = new TextEncoder().encode(JSON.stringify({ v: 1, id: crypto.randomUUID(), ...head_, tree: t, reg })); const h = new Uint8Array(12); h.set(new TextEncoder().encode('SIMDOWS1')); new DataView(h.buffer).setUint32(8, head.length, true); const blob = new Blob([h, head, ...parts]); return gz ? new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob() : blob;
}
export async function unpack(b, limit = 2 ** 32) {
  if (b[0] === 0x1f && b[1] === 0x8b) { const rd = new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip')).getReader(), l = []; let n = 0; for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > limit) throw new Error('The package expands beyond the allowed storage size.'); l.push(value); } b = new Uint8Array(n); let o = 0; for (const x of l) { b.set(x, o); o += x.length; } }
  if (new TextDecoder().decode(b.subarray(0, 8)) !== 'SIMDOWS1') throw new Error('This is not a Simdows package.'); const n = new DataView(b.buffer, b.byteOffset).getUint32(8, true); if (12 + n > b.length) throw new Error('The package is truncated.'); const h = JSON.parse(new TextDecoder().decode(b.subarray(12, 12 + n))), base = 12 + n; if (h.v !== 1) throw new Error('This package needs a newer version of Simdows.');
  const out = { config: h.config ?? {}, on: h.on }; if (h.tree) { const bad = s => typeof s !== 'string' || /[\\/:*?"<>|\0]/.test(s) || s === '..' || s === '.', chk = t => { if (!Array.isArray(t) || t !== h.tree && bad(t[0]) || Array.isArray(t[4]) && t[5]?.some(bad)) throw new Error('The package contains an invalid file name.'); if (Array.isArray(t[4])) t[4].forEach(chk); else if (!(t[4] >= 0 && t[5] >= 0 && base + t[4] + t[5] <= b.length)) throw new Error('The package is damaged.'); }; chk(h.tree); if (!Array.isArray(h.tree[4])) throw new Error('The package is damaged.'); const src = { read: (d, o) => d.set(b.subarray(o, o + d.length)) }, data = (o, n) => n ? new Data(src, base + o, n) : new Data();
    if (h.on !== undefined) out.apply = (vfs, reg) => { if (!vfs.room(b.length - base)) throw new Error('The storage limit of this environment has been reached.'); applyTree(vfs.drives.get('C:'), h.tree, data); vfs.rev++; if (h.reg) applyReg(reg, h.reg); };
    else { const v = new VFS(), r = new Registry(); v.mount('C:', undump(h.tree, data), { label: 'Simdows' }); if (h.reg) r.load(h.reg); out.vfs = v; out.reg = r; } } return out;
}
