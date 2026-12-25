// Text console: a character-cell screen shared by console-subsystem programs.
import { K, P, T, Obj, u8, r32, w16, w32, wn, wake, A, endProcess, createThread, within } from './rt.js';
import { oem } from './dll/kernel32.js';

let serial = 0;
class Console {
  constructor() { this.w = 80; this.vh = 25; this.h = 25; this.clear(); this.attr = 7; this.keys = []; this.line = ''; this.lines = []; this.eof = false; this.cur = true; this.id = ++serial; this.pos = 0; this.hist = []; this.hi = 0; this.gone = []; this.pi = true; }
  clear() { this.cells = new Uint16Array(this.w * this.h).fill(32); this.attrs = new Uint8Array(this.w * this.h).fill(7); this.x = this.y = this.top = 0; this.dirty = true; }
  goto(x, y) { this.x = Math.max(0, Math.min(this.w - 1, x)); this.y = Math.max(0, Math.min(this.h - 1, y)); this.dirty = true; }
  showcur(v) { this.cur = !!v; this.dirty = true; }
  nl() { this.x = 0; if (++this.y >= this.h) { this.y--; if (this.gone.length < 3000) this.gone.push(String.fromCharCode(...this.cells.subarray(0, this.w)).trimEnd()); this.cells.copyWithin(0, this.w); this.attrs.copyWithin(0, this.w); this.cells.fill(32, -this.w); this.attrs.fill(this.attr, -this.w); } }
  out(s) {
    if (K.host.stdout) K.host.stdout(s);
    for (const ch of s) {
      const c = ch.charCodeAt(0);
      if (c === 10) this.nl(); else if (c === 13) this.x = 0; else if (c === 8) this.x = Math.max(0, this.x - 1); else if (c === 9) { const n = 8 - this.x % 8; for (let i = 0; i < n; i++) this.put(32); } else if (c === 7) K.host.post({ t: 'beep', f: 800, d: 120 }); else this.put(c);
    }
    this.dirty = true;
  }
  put(c) { const i = this.y * this.w + this.x; this.cells[i] = c; this.attrs[i] = this.attr; if (++this.x >= this.w) this.nl(); }
  fill(ch, attr, n, xy) { let i = (xy >> 16) * this.w + (xy & 0xffff); for (; n-- > 0 && i < this.cells.length; i++) { if (ch !== null) this.cells[i] = ch.charCodeAt(0); if (attr !== null) this.attrs[i] = attr; } this.dirty = true; }
  title(s) { this.post({ title: s }); }
  post(m) { K.host.post({ t: 'con', c: this.id, ...m }); }
  attach(p) { if (!this.shown) { this.shown = true; this.post({ open: true, title: p.name }); } this.dirty = true; }
  /** Replace the line being typed and put the caret at `pos`. */
  edit(s, pos) {
    const mv = n => { const i = Math.max(0, this.y * this.w + this.x + n); this.y = i / this.w | 0; this.x = i % this.w; }, pad = Math.max(0, this.line.length - s.length); mv(-this.pos); for (const c of s + ' '.repeat(pad)) this.put(c.charCodeAt(0)); mv(pos - s.length - pad); this.line = s; this.pos = pos; this.dirty = true;
  }
  /** Host keyboard event. */
  key(e) {
    if (e.down && e.ch === '\x03' && this.pi) return this.brk();
    if (e.down && !this.raw) { // cooked line editing
      const l = this.line, p = this.pos, H = this.hist; if (e.vk !== 9) this.tab = null;
      if (e.vk === 13) { this.edit(l, l.length); K.host.stdout?.(l); if (l.trim() && H.at(-1) !== l) H.push(l); this.hi = H.length; this.lines.push(l + '\r\n'); this.line = ''; this.pos = 0; this.out('\r\n'); }
      else if (e.vk === 8) { if (p) this.edit(l.slice(0, p - 1) + l.slice(p), p - 1); } else if (e.vk === 46) this.edit(l.slice(0, p) + l.slice(p + 1), p); else if (e.vk === 27) this.edit('', 0);
      else if (e.vk === 37) this.edit(l, Math.max(0, p - 1)); else if (e.vk === 39) this.edit(l, Math.min(l.length, p + 1)); else if (e.vk === 36) this.edit(l, 0); else if (e.vk === 35) this.edit(l, l.length);
      else if (e.vk === 38 || e.vk === 40) { this.hi = Math.max(0, Math.min(H.length, this.hi + (e.vk === 38 ? -1 : 1))); const n = H[this.hi] ?? ''; this.edit(n, n.length); }
      else if (e.vk === 9) this.complete(e.shift); else if (e.ch === '\x1a') this.eof = true; else if (e.ch && e.ch >= ' ') this.edit(l.slice(0, p) + e.ch + l.slice(p), p + 1);
    }
    this.keys.push(e); if (this.keys.length > 256) this.keys.shift(); wake();
  }
  /** Tab: step through file names that continue the last word. */
  complete(back) {
    if (!this.tab) { const m = /("[^"]*|[^\s"&|<>=]*)$/.exec(this.line.slice(0, this.pos)), w = m[0].replace('"', ''), k = w.search(/[^\\/:]*$/), dir = K.vfs.get(K.vfs.abs(w.slice(0, k) || '.', this.cwd ?? 'C:\\')); const l = dir?.kids ? [...dir.kids.values()].filter(n => n.name.toLowerCase().startsWith(w.slice(k).toLowerCase())).map(n => w.slice(0, k) + n.name).sort() : []; if (!l.length) return; this.tab = { l, i: back ? 0 : -1, a: this.line.slice(0, m.index), b: this.line.slice(this.pos) }; }
    const t = this.tab, n = t.l.length; t.i = (t.i + (back ? n - 1 : 1)) % n; const x = t.l[t.i], q = t.a + (/[ &()^,;]/.test(x) ? `"${x}"` : x); this.edit(q + t.b, q.length);
  }
  /** Ctrl+C: programs with a handler decide, others end; the command interpreter abandons its line or batch. */
  brk() {
    this.out('^C\r\n'); this.line = ''; this.pos = 0; this.lines = []; const l = [...K.procs.values()].filter(p => p.con === this); this.stop = l.length > 1 || !this.raw && !this.waiting; if (this.waiting) this.lines.push('\r\n');
    for (const p of l) if (p.name.toLowerCase() !== 'cmd.exe') { const h = (p.ctrl ?? []).slice(); if (h.includes(0)) continue; within(p, () => createThread(p, () => (function* () { while (h.length) if (yield [h.pop(), 0]) return; endProcess(p, 0xc000013a | 0); })())); } wake();
  }
  rec(p, e) { w32(p, 1); wn(p + 4, e.down ? 1 : 0); w16(p + 8, 1); w16(p + 10, e.vk); w16(p + 12, e.scan ?? 0); w16(p + 14, e.ch ? e.ch.charCodeAt(0) : 0); w32(p + 16, 0); }
}
let C = null;
class Handle extends Obj {
  constructor(c, out) { super('Con'); this.c = c; this.ftype = 2; this.o = out; this.mode = out ? 3 : 7; }
  signaled() { return !!this.c.keys.length; }
  write(p, n) { let s = ''; for (let i = 0; i < n; i++) s += oem(u8[p + i]); this.c.out(s); return n; }
  *readText(p, n, X) {
    const c = this.c; c.raw = !(this.mode & 2); c.pi = !!(this.mode & 1); c.cwd = P.cwd;
    if (c.raw) { while (true) { const k = c.keys.find(k => k.down && k.ch); if (k) { c.keys.splice(0, c.keys.indexOf(k) + 1); X.raw(p, k.ch); return 1; } c.keys = []; yield { test: () => c.keys.some(k => k.down && k.ch) || undefined }; } }
    if (!c.lines.length && !c.eof) yield { test: () => c.lines.length || c.eof || undefined };
    if (!c.lines.length) return 0;
    const l = c.lines[0], s = l.slice(0, n); if (s.length < l.length) c.lines[0] = l.slice(n); else c.lines.shift();
    c.keys = []; X.raw(p, s); return s.length;
  }
}
/** The console of a process: its parent's, or a new one. */
export const console_ = (p = P) => C = p.con ??= new Console();
const each = f => { for (const c of new Set([...K.procs.values()].map(p => p.con))) if (c) f(c); }, pick = id => { let r = null; each(c => { if (c.id === id) r = c; }); return r ?? (id ? null : C); };
K.conkey = (e, id) => pick(id)?.key(e); K.conclose = id => { const c = pick(id); if (!c) return; c.shown = false; c.clear(); c.attr = 7; c.lines = []; c.keys = []; c.line = ''; c.pos = 0; c.eof = false; for (const p of [...K.procs.values()]) if (p.con === c && p.console && !p.stdset) endProcess(p, 0xc000013a | 0); };
export const con = out => new Handle(console_(), out);
const show = c => { if (c.dirty && c.shown) { c.dirty = false; c.post({ w: c.w, h: c.h, cells: c.cells.slice(), attrs: c.attrs.slice(), x: c.x, y: c.y, cur: c.cur, gone: c.gone }); c.gone = []; } };
K.hooks.tick.push(() => each(show)); K.hooks.exit.push(p => { if (p.con) show(p.con); });
