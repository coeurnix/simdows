// Change sets: what differs between two states of drive C: and the registry, and applying it to another state.
// The trees use the layout of vfs.js `dump` and registry.js `dump`; a folder lists the names removed from it after
// its children, a key the removed values and subkeys.
import { Node, Data } from './vfs.js';
import { REG } from './registry.js';
const kids = n => [...n?.kids?.values() ?? []].filter(k => !k.data?.sys);
const sameData = (a, b) => { if (a.len !== b.len) return false; if (a.src && a.src === b.src && a.off === b.off) return true; const x = a.bytes(), y = b.bytes(); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false; return true; };
/** Nodes of `b` that are new or different from `a`, or null. `loose` ignores a file's date. */
export function diffTree(a, b, ext, loose) {
  if (a && !a.kids !== !b.kids) a = null; const same = a && a.name === b.name && a.attr === b.attr;
  if (!b.kids) return same && (loose || a.mtime === b.mtime) && sameData(a.data, b.data) ? null : [b.name, b.attr, b.mtime, b.ctime, ext(b.data), b.size];
  const l = kids(b).map(k => diffTree(a?.kids.get(k.name.toLowerCase()), k, ext, loose)).filter(Boolean), gone = kids(a).filter(k => !b.kids.has(k.name.toLowerCase())).map(k => k.name);
  return same && !l.length && !gone.length ? null : [b.name, b.attr, b.mtime, b.ctime, l, ...gone.length ? [gone] : []];
}
/** Bring folder `n` to the state a change set describes; `data(offset, size)` supplies contents. */
export function applyTree(n, t, data) {
  for (const g of t[5] ?? []) { const k = n.kids.get(g.toLowerCase()); if (k && !k.data?.sys) { n.kids.delete(g.toLowerCase()); k.gone = true; } }
  for (const x of t[4]) { const key = x[0].toLowerCase(), dir = Array.isArray(x[4]); let k = n.kids.get(key); if (!k || !dir || !k.kids) { k = n.add(new Node(x[0], dir)); if (!dir) k.data = data(x[4], x[5]); } k.name = x[0]; k.attr = x[1]; k.mtime = x[2]; k.ctime = x[3]; if (dir) applyTree(k, x, data); }
}
/** The same for two registry dumps. */
export function diffReg(a, b) {
  const A = i => new Map((a?.[i] ?? []).map(x => [x[0].toLowerCase(), x])), v = A(1), k = A(2), has = (l, n) => l.some(x => x[0].toLowerCase() === n), rest = (m, l) => [...m].filter(([n]) => !has(l, n)).map(([, x]) => x[0]);
  const vals = b[1].filter(x => { const o = v.get(x[0].toLowerCase()); return !o || o[1] !== x[1] || o[2] !== x[2]; }), keys = b[2].map(x => diffReg(k.get(x[0].toLowerCase()), x)).filter(Boolean), dv = rest(v, b[1]), dk = rest(k, b[2]);
  return a && !vals.length && !keys.length && !dv.length && !dk.length ? null : [b[0], vals, keys, ...dv.length || dk.length ? [dv, dk] : []];
}
export function applyReg(reg, d) { const rm = (k, d) => { if (!k) return; for (const n of d[3] ?? []) k.vals.delete(n.toLowerCase()); for (const n of d[4] ?? []) k.keys.delete(n.toLowerCase()); for (const c of d[2]) rm(k.keys.get(c[0].toLowerCase()), c); }; rm(reg.root, d); reg.load(d); REG.rev++; }
/** A frozen copy of a tree that shares file contents with the original until either side changes. */
export function freeze(n) {
  const c = new Node(n.name, !!n.kids); c.attr = n.attr; c.mtime = n.mtime; c.ctime = n.ctime; for (const k of kids(n)) c.add(freeze(k));
  if (n.data) { const d = n.data; if (!d.src) { const b = d.buf; d.src = { read: (x, o) => x.set(b.subarray(o, o + x.length)) }; d.off = 0; d.buf = null; } c.data = new Data(d.src, d.off, d.len); } return c;
}
