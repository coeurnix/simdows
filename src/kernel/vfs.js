// Case-insensitive virtual filesystem. File contents are either a live growable buffer or an
// immutable extent supplied by a lazy source (disk store, ISO image, archive member).

let CLOCK = () => Date.now();
export class Data {
  constructor(src = null, off = 0, len = 0) { this.src = src; this.off = off; this.len = len; this.buf = src ? null : new Uint8Array(0); this.dirty = !src; }
  static of(bytes) { const d = new Data(); d.buf = bytes; d.len = bytes.length; return d; }
  own(cap = this.len) {
    if (this.buf && this.buf.length >= cap && !this.src) { this.dirty = true; return; }
    const n = new Uint8Array(Math.max(cap, cap > this.len ? Math.min(cap * 1.5, cap + (8 << 20)) : cap));
    this.read(n.subarray(0, this.len), 0);
    this.buf = n; this.src = null; this.dirty = true;
  }
  /** Copy into dst; returns bytes read. */
  read(dst, pos) {
    const n = Math.max(0, Math.min(dst.length, this.len - pos));
    if (!n) return 0;
    if (this.src) this.src.read(dst.subarray(0, n), this.off + pos); else dst.set(this.buf.subarray(pos, pos + n));
    return n;
  }
  write(srcBytes, pos) { const end = pos + srcBytes.length; this.own(Math.max(end, this.len)); if (pos > this.len) this.buf.fill(0, this.len, pos); this.buf.set(srcBytes, pos); if (end > this.len) this.len = end; }
  resize(n) { this.own(Math.max(n, this.len)); if (n > this.len) this.buf.fill(0, this.len, n); this.len = n; }
  bytes() { if (!this.src) return this.buf.subarray(0, this.len); const b = new Uint8Array(this.len); this.read(b, 0); return b; }
}
export class Node {
  constructor(name, dir) { this.name = name; this.kids = dir ? new Map() : null; this.data = dir ? null : new Data(); this.attr = dir ? 0x10 : 0x20; this.mtime = this.ctime = CLOCK(); this.parent = null; }
  get size() { return this.data ? this.data.len : 0; }
  add(n) { this.kids.set(n.name.toLowerCase(), n); n.parent = this; return n; }
  get path() { return this.parent ? (this.parent.path + '\\' + this.name) : this.name; }
}
export class VFS {
  constructor() { this.drives = new Map(); this.rev = 0; this.used = 0; this.quota = Infinity; this.watch = new Set(); this.mount('C:', new Node('C:', true), { label: 'Simdows', fs: 'NTFS', type: 3 }); }
  mount(d, root, info) { root.name = d; root.info = { label: '', fs: 'NTFS', type: 3, serial: 0x51D05, ...info }; root.parent = null; this.drives.set(d.toUpperCase(), root); this.rev++; }
  /** grew: size change already known, so the usage total need not be recounted. */
  touch(node, grew) { const known = grew !== undefined && this.urev === this.rev; this.rev++; if (known) { this.urev = this.rev; this.used += grew; } if (this.watch.size) for (const f of this.watch) f(node); }
  /** Normalise to an absolute path without trailing slash (except drive roots, "C:"). */
  abs(p, cwd = 'C:') {
    p = p.replace(/\//g, '\\').replace(/^\\\\[?.]\\/, '');
    if (!/^[a-z]:/i.test(p)) p = p[0] === '\\' && p[1] !== '\\' ? cwd.slice(0, 2) + p : p[0] === '\\' ? p : cwd + '\\' + p;
    else if (p[2] && p[2] !== '\\') p = (p[0].toUpperCase() === cwd[0].toUpperCase() ? cwd : p.slice(0, 2)) + '\\' + p.slice(2);
    const out = [];
    for (let s of p.split('\\')) { if (s === '..') { if (out.length > 1) out.pop(); } else if (s && s !== '.') out.push(out.length ? s.replace(/[. ]+$/, '') || s : s.toUpperCase()); }
    return out.join('\\');
  }
  child(n, s) {
    const k = s.toLowerCase(); let c = n.kids.get(k);
    if (!c && k.includes('~')) for (const x of n.kids.values()) if (short(x).toLowerCase() === k) { c = x; break; }
    return c;
  }
  get(path) {
    const s = path.split('\\'); let n = this.drives.get(s[0].toUpperCase());
    for (let i = 1; n && i < s.length; i++) n = n.kids ? this.child(n, s[i]) : null;
    return n ?? null;
  }
  split(path) { const i = path.lastIndexOf('\\'); return i < 0 ? [null, path] : [path.slice(0, i), path.slice(i + 1)]; }
  dirOf(path) { const [d] = this.split(path); const n = d ? this.get(d) : null; return n?.kids ? n : null; }
  readonly(n) { let t = false; while (n.parent) { if (/^temp$/i.test(n.name)) t = true; n = n.parent; } return !!n.info.ro || !!this.ro && !t; }
  /** Create file or directory node; parent must exist. */
  create(path, dir) {
    const p = this.dirOf(path); if (!p || this.readonly(p)) return null;
    const n = p.add(new Node(this.split(path)[1], dir)); p.mtime = CLOCK(); this.touch(n); return n;
  }
  mkdirs(path) { let cur = ''; for (const s of path.split('\\')) { cur = cur ? cur + '\\' + s : s; if (!this.get(cur)) if (!this.create(cur, true)) return null; } return this.get(cur); }
  put(path, bytes) { this.mkdirs(this.split(path)[0]); let n = this.get(path); const grew = bytes.length ?? bytes.len; if (!this.room(grew - (n?.size ?? 0))) return null; if (!n) n = this.create(path, false); if (!n || n.kids) return null; n.data = bytes instanceof Data ? bytes : Data.of(bytes); n.mtime = CLOCK(); this.touch(n); return n; }
  remove(n) { if (!n.parent || this.readonly(n)) return false; n.parent.kids.delete(n.name.toLowerCase()); n.parent.mtime = CLOCK(); n.gone = true; this.touch(n); return true; }
  move(n, path) { const p = this.dirOf(path); if (!p || this.readonly(p) || this.readonly(n)) return false; for (let q = p; q; q = q.parent) if (q === n) return false; n.parent.kids.delete(n.name.toLowerCase()); n.name = this.split(path)[1]; p.add(n); this.touch(n); return true; }
  usage(n = this.drives.get('C:')) { if (!n.kids) return n.size + 256; let s = 256; for (const k of n.kids.values()) s += this.usage(k); return s; }
  room(extra) { if (this.quota === Infinity) return true; if (this.urev !== this.rev) { this.used = this.usage(); this.urev = this.rev; } return extra <= 0 || this.used + extra <= this.quota; }
}
/** Deterministic 8.3 alias. */
export function short(n) {
  if (!n.parent) return n.name;
  const m = n.name, d = m.lastIndexOf('.');
  const b = d > 0 ? m.slice(0, d) : m, e = d > 0 ? m.slice(d + 1) : '';
  const cl = s => s.replace(/[ .]/g, '').replace(/[+,;=\[\]]/g, '_').toUpperCase();
  if (b.length <= 8 && e.length <= 3 && cl(b) === b.toUpperCase() && cl(e) === e.toUpperCase()) return m.toUpperCase();
  const stem = cl(b).slice(0, 6), ext = cl(e).slice(0, 3);
  let i = 1;
  for (const x of n.parent.kids.values()) { if (x === n) break; const xd = x.name.lastIndexOf('.'); if (cl(xd > 0 ? x.name.slice(0, xd) : x.name).slice(0, 6) === stem && cl(xd > 0 ? x.name.slice(xd + 1) : '').slice(0, 3) === ext && short1(x)) i++; }
  return stem + '~' + i + (ext ? '.' + ext : '');
}
const short1 = x => { const d = x.name.lastIndexOf('.'); return (d > 0 ? d : x.name.length) > 8 || /[ +,;=\[\]]/.test(x.name) || d > 0 && x.name.length - d - 1 > 3; };
export function wildcard(pat) {
  if (pat === '*.*' || pat === '*') return () => true;
  const re = new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\\\.\*$/, '(\\..*)?').replace(/\*/g, '.*').replace(/\?/g, '.?') + '$', 'i');
  return s => re.test(s);
}
/** Compact serialisation of a tree; ext(data) returns the persisted extent id for file contents. */
export function dump(n, ext) { return n.kids ? [n.name, n.attr, n.mtime, n.ctime, [...n.kids.values()].filter(k => !k.data?.sys).map(k => dump(k, ext))] : [n.name, n.attr, n.mtime, n.ctime, ext(n.data), n.size]; }
export function undump(a, src) {
  const dir = Array.isArray(a[4]); const n = new Node(a[0], dir); n.attr = a[1]; n.mtime = a[2]; n.ctime = a[3];
  if (dir) for (const k of a[4]) n.add(undump(k, src)); else n.data = src(a[4], a[5]);
  return n;
}
