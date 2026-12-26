// Pack file, dual-slot index, snapshots, clones, crash recovery, quota failure and portable packages.
import { ok, eq, throws, done } from '../check.mjs';
import { Store, MemHandle, pack, unpack } from '../../src/kernel/store.js';
import { diffTree, diffReg, freeze } from '../../src/kernel/disk.js'; import { dump } from '../../src/kernel/vfs.js';
const full = async (v, r, config, gz) => new Uint8Array(await (await pack({ config, tree: a => dump(v.drives.get('C:'), a), reg: r.dump() }, gz)).arrayBuffer());
const enc = s => new TextEncoder().encode(s), dec = b => new TextDecoder().decode(b), txt = (v, p) => { const n = v.get(p); return n ? dec(n.data.bytes()) : null; };
const H = () => [new MemHandle(), new MemHandle(), new MemHandle()], at = h => new Store(h[0], [h[1], h[2]]);
const copy = h => h.map(x => { const n = new MemHandle(); n.b = x.b.slice(); return n; });
{
  const h = H(); let s = at(h), e = s.open('a', 'A'); ok('a new environment is fresh', e.fresh);
  e.vfs.put('C:\\x\\one.txt', enc('one')); e.vfs.put('C:\\x\\big.bin', new Uint8Array(100000).fill(7)); e.reg.set('HKCU\\Software\\T', 'v', 42); e.reg.set('HKCU\\Software\\T', 'm', ['a', 'b']); s.save('a', e.vfs, e.reg, 'A');
  s = at(h); e = s.open('a'); eq('files survive a restart', txt(e.vfs, 'C:\\X\\ONE.TXT'), 'one'); eq('registry survives a restart', [e.reg.get('HKCU\\Software\\T', 'v'), e.reg.get('HKCU\\Software\\T', 'm')], [42, 'a\0b\0']); ok('large file intact', e.vfs.get('C:\\x\\big.bin').data.bytes().every(b => b === 7));
  const size = s.used, snap = s.snapshot('a', 'before'); ok('a snapshot adds no file data', s.used === size); const h2 = H(), s2 = at(h2); s.clone('a', s2, 'b', 'B');
  e.vfs.put('C:\\x\\one.txt', enc('two')); e.vfs.remove(e.vfs.get('C:\\x\\big.bin')); s.save('a', e.vfs, e.reg, 'A'); for (let i = 0; i < 20; i++) { e.vfs.put('C:\\x\\n' + i, new Uint8Array(6000).fill(i)); s.save('a', e.vfs, e.reg, 'A'); }
  const b = at(h2).open('b'); eq('a clone does not see later changes', [txt(b.vfs, 'C:\\x\\one.txt'), b.vfs.get('C:\\x\\big.bin').data.bytes().every(x => x === 7)], ['one', true]);
  const r = s.restore('a', snap); eq('restoring brings the old state back', [txt(r.vfs, 'C:\\x\\one.txt'), r.vfs.get('C:\\x\\big.bin').data.bytes().every(x => x === 7), r.vfs.get('C:\\x\\n3')], ['one', true, null]);
  s.drop('a', snap); s.drop('a'); eq('deleting everything releases the pack file', [s.used, h[0].getSize()], [0, 0]);
}
{ // a crash at any write leaves the previous or the new state, never a mixture
  const h = H(); let s = at(h), e = s.open('a'); e.vfs.put('C:\\f', enc('v0'.repeat(400))); s.save('a', e.vfs, e.reg); let bad = 0, seen = new Set();
  for (let step = 0; step < 14; step++) {
    const c = copy(h); let n = 0; for (const x of c) for (const k of ['write', 'truncate']) { const f = x[k].bind(x); x[k] = (...a) => { if (n++ >= step) { if (k === 'write' && n === step + 1) { const d = a[0] instanceof DataView ? new Uint8Array(a[0].buffer) : a[0]; f(d.subarray(0, d.length >> 1), a[1]); } throw new Error('power loss'); } return f(...a); }; }
    try { const q = at(c), z = q.open('a'); z.vfs.put('C:\\f', enc('v1'.repeat(400))); q.save('a', z.vfs, z.reg); } catch (x) { if (x.message !== 'power loss') throw x; }
    const d = copy(c), t = txt(at(d).open('a').vfs, 'C:\\f'); seen.add(t?.slice(0, 2)); if (t !== 'v0'.repeat(400) && t !== 'v1'.repeat(400)) bad++;
  }
  ok('power loss at each of 14 points leaves a consistent state', !bad && seen.has('v0') && seen.has('v1'), [...seen].join());
}
{ // a failed save must not expose data that is only referenced from memory
  const h = H(), s = at(h), e = s.open('a'); e.vfs.put('C:\\keep', enc('keep')); s.save('a', e.vfs, e.reg); const w = h[0].write.bind(h[0]); let room = 1; h[0].write = (b, o) => room-- > 0 ? w(b, o) : 0; e.vfs.put('C:\\p', new Uint8Array(3000).fill(1)); e.vfs.put('C:\\q', new Uint8Array(3000).fill(2));
  throws('a full browser quota is reported', () => s.save('a', e.vfs, e.reg), /quota/); h[0].write = w; s.snapshot('a', 'mid'); s.open('z'); const z = s.open('z'); z.vfs.put('C:\\other', new Uint8Array(9000).fill(9)); s.save('z', z.vfs, z.reg);
  s.save('a', e.vfs, e.reg); const f = at(h).open('a').vfs; ok('files written before the failure stay intact', f.get('C:\\p').data.bytes().every(x => x === 1) && f.get('C:\\q').data.bytes().every(x => x === 2));
}
{
  const s = at(H()), e = s.open('a'); e.vfs.put('C:\\app\\run.exe', enc('MZ..')); e.reg.set('HKLM\\Software\\Q', 'n', 'v'); const p = await full(e.vfs, e.reg, { name: 'Pkg', start: 'C:\\app\\run.exe' }), u = await unpack(p);
  eq('a package round-trips', [u.config.name, txt(u.vfs, 'C:\\app\\run.exe'), u.reg.get('HKLM\\Software\\Q', 'n')], ['Pkg', 'MZ..', 'v']); await throws('an expanding package is stopped at the limit', () => unpack(p, 100), /beyond/); await throws('garbage is refused', () => unpack(new Uint8Array(64)), /not a Simdows/);
  const raw = await full(e.vfs, e.reg, {}, false); await throws('a truncated package is refused', () => unpack(raw.subarray(0, 200)), /truncated/); const mk = tree => { const j = enc(JSON.stringify({ v: 1, config: {}, tree })), b = new Uint8Array(12 + j.length); b.set(enc('SIMDOWS1')); new DataView(b.buffer).setUint32(8, j.length, true); b.set(j, 12); return b; };
  await throws('path separators in names are refused', () => unpack(mk(['C:', 16, 0, 0, [['..\\x', 32, 0, 0, 0, 0]]])), /invalid file name/); await throws('".." is refused', () => unpack(mk(['C:', 16, 0, 0, [['..', 16, 0, 0, []]]])), /invalid file name/); await throws('extents outside the package are refused', () => unpack(mk(['C:', 16, 0, 0, [['x', 32, 0, 0, 0, 99999]]])), /damaged/);
}
{ // change sets: every kind of difference, applied to a second copy of the starting state
  const s = at(H()), e = s.open('a'), v = e.vfs, r = e.reg, R = 'HKCU\\Software\\T', C = v => v.drives.get('C:'); for (const [p, t] of [['same', 's'], ['edit', 'old'], ['gone', 'g'], ['Case', 'c'], ['d\\deep\\x', 'x'], ['del\\y', 'y'], ['swap', 'file'], ['swap2\\z', 'z']]) v.put('C:\\t\\' + p, enc(t)); r.set(R, 'keep', 1); r.set(R, 'num', 1); r.set(R, 'drop', 'x'); r.set(R + '\\Sub\\K', 'a', 'b'); r.set(R + '\\Old', 'a', 'b');
  const start = await full(v, r, {}), root = freeze(C(v)), reg = r.dump(), used = v.usage(); eq('nothing changed gives an empty change set', [diffTree(root, C(v), () => 0), diffReg(reg, r.dump())], [null, null]);
  v.get('C:\\t\\edit').data.write(enc('NEW!'), 1); v.remove(v.get('C:\\t\\gone')); v.move(v.get('C:\\t\\Case'), 'C:\\t\\CASE'); v.put('C:\\t\\d\\deep\\n', enc('n')); v.remove(v.get('C:\\t\\del')); v.remove(v.get('C:\\t\\swap')); v.put('C:\\t\\swap\\in', enc('in')); v.remove(v.get('C:\\t\\swap2')); v.put('C:\\t\\swap2', enc('now a file')); v.mkdirs('C:\\t\\empty'); v.get('C:\\t\\d').attr = 0x12;
  r.set(R, 'num', 2); r.at(R).vals.delete('drop'); r.set(R + '\\Sub\\K', 'c', ['1', '2']); r.at(R).keys.delete('old'); r.set(R + '\\New', '', 'dflt');
  eq('the starting state is not affected by later writes', dec(root.kids.get('t').kids.get('edit').data.bytes()), 'old');
  const names = []; diffTree(root, C(v), d => (names.push(dec(d.bytes())), 0)); eq('unchanged files are left out', names.sort(), ['c', 'in', 'n', 'now a file', 'oNEW!']);
  const set = new Uint8Array(await (await pack({ config: { name: 'D' }, on: 'x', tree: a => diffTree(root, C(v), a), reg: diffReg(reg, r.dump()) })).arrayBuffer()), t = await unpack(start), u = await unpack(set); t.vfs.quota = 1e6; u.apply(t.vfs, t.reg);
  const list = n => n.kids ? [n.name, n.attr, [...n.kids.values()].map(list).sort((a, b) => a[0] < b[0] ? -1 : 1)] : [n.name, n.attr, n.mtime, dec(n.data.bytes())], keys = d => [d[0], [...d[1]].sort(), d[2].map(keys).sort((a, b) => a[0] < b[0] ? -1 : 1)]; eq('a change set recreates files and folders', list(C(t.vfs)), list(C(v))); eq('a change set recreates the registry', keys(t.reg.dump()), keys(r.dump())); eq('change sets are marked', [u.on, u.vfs], ['x', undefined]);
  const small = await unpack(start); small.vfs.quota = used + 2; throws('a change set cannot exceed the storage limit', () => u.apply(small.vfs, small.reg), /storage limit/);
  s.save('a', v, r); s.setBase('a', 'y'); v.put('C:\\t\\edit', enc('third')); s.save('a', v, r); const q = at([s.p, ...s.i]), b = q.ix.envs.a.base; eq('the store keeps the starting state', [b.on, txt(q.mount(b.tree, b.reg).vfs, 'C:\\t\\edit'), txt(q.open('a').vfs, 'C:\\t\\edit')], ['y', 'oNEW!', 'third']);
  s.prep = 'a'; s.save('a', v, r); const f = at([s.p, ...s.i]).open('a'); eq('an environment whose preparation was interrupted starts again', [f.fresh, f.vfs.get('C:\\t')], [true, null]);
}
done();
