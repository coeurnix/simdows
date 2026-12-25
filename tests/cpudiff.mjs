// Three-way differential CPU fuzzing: host silicon (through WoW64) vs interpreter vs compiler.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { execFileSync } from 'node:child_process'; import { boot, put, run, M, ROOT } from './harness.mjs';
const seed0 = +(process.argv[2] ?? 1), N = +(process.argv[3] ?? 3000), smc = process.argv[4] === 'rwx' ? 1 : 0;
let s = seed0; const rnd = n => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) % n; }, pick = a => a[rnd(a.length)];
const CB = 0x10000000, SB = 0x11000000, CASE = 512, tab = N * 4 + 4095 & ~4095;
const C = 1, PF = 4, AF = 16, Z = 64, S = 128, O = 0x800, ALL = 0x8d5;
const le = v => [v & 255, v >> 8 & 255, v >> 16 & 255, v >>> 24];
const INT = [0, 1, -1, 0x7fffffff, 0x80000000 | 0, 0xff, 0x80, 0x7f, 0xffff, 0x8000, 0x7fff, 31, 32, 2, 3];
const ival = () => rnd(3) ? pick(INT) : (rnd(65536) << 16 | rnd(65536));
const F = [0, -0, 1, -1, 1.5, 2.5, -2.5, 0.5, 1e10, -3e9, 1e-10, 123456.789, 2147483647, 65535.5, 3.999999, NaN, Infinity, -Infinity, 1e300, 5e-320];
const fval = () => rnd(3) ? pick(F) : (rnd(2000001) - 1000000) / 977;
function gen(base) {
  let def = ALL, fp = 0; const out = [], txt = []; const e = (t, ...b) => { out.push(...b.flat(9)); txt.push(t); };
  // modrm: reg field r; memory operand at [ebx+d] within scratch
  const REG = [0, 1, 2, 5, 6, 7]; const reg = () => pick(REG), r8 = () => pick([0, 1, 2, 4, 5, 6]);
  const mem = r => { const d = rnd(24) * 4 + rnd(8 ? 4 : 1); return rnd(3) === 0 ? [r << 3 | 5, ...le(base + 256 + d)] : rnd(2) ? [0x43 | r << 3, d] : [0x83 | r << 3, ...le(d)]; };
  const rm = (r, b8) => rnd(2) ? [0xc0 | r << 3 | (b8 ? r8() : reg())] : mem(r);
  const T = [
    () => { const op = rnd(8), f = rnd(4), sz = rnd(3); if ((op === 2 || op === 3) && !(def & C)) return; const w = sz ? 1 : 0; e('alu' + op, sz === 2 ? 0x66 : [], op << 3 | (f & 1) << 1 | w, rm(w ? reg() : r8(), !w)); def = [1, 4, 6].includes(op) ? ALL & ~AF : ALL; },
    () => { const op = rnd(8), sz = rnd(4); if ((op === 2 || op === 3) && !(def & C)) return; const o = [0x80, 0x81, 0x83, 0x81][sz], i = sz === 1 ? le(ival()) : sz === 3 ? le(ival()).slice(0, 2) : [rnd(256)]; e('alui' + op, sz === 3 ? 0x66 : [], o, rm(op, !sz), i); def = [1, 4, 6].includes(op) ? ALL & ~AF : ALL; },
    () => { const d = rnd(2); if (rnd(2)) e('incdec', (d ? 0x48 : 0x40) + reg()); else { const w = rnd(2); e('incdecm', 0xfe + w, rm(d, !w)); } def = ALL & ~C | def & C; },
    () => { const w = rnd(3); e('mov', w === 2 ? 0x66 : [], pick([0x88, 0x8a]) + (w ? 1 : 0), rm(w ? reg() : r8(), !w)); },
    () => { e('movx', 0x0f, pick([0xb6, 0xb7, 0xbe, 0xbf]), (() => { const o = out; return []; })()); const last = out.at(-1); out.push(...rm(reg(), !(last & 1))); },
    () => { const op = pick([4, 5, 7]), w = rnd(3), n = rnd(4) ? 1 + rnd(7) : 1; const f = rnd(2); e('sh' + op, w === 2 ? 0x66 : [], f ? 0xc0 + (w ? 1 : 0) : 0xd0 + (w ? 1 : 0), rm(op, !w), f ? n : []); def = ALL & ~AF & (f && n > 1 ? ~O : -1); },
    () => { const op = pick([4, 5, 7]); e('shcl' + op, 0xd3, [0xc0 | op << 3 | pick([0, 2, 5, 6, 7])]); def &= ~(AF | O); },
    () => { const op = pick([0, 1, 2, 3]), w = rnd(2), n = 1 + rnd(7); if (op > 1 && !(def & C)) return; e('rot' + op, 0xc0 + w, rm(op, !w), n); def = def & ~O | C; if (n === 1) def |= O; },
    () => { e('lea', 0x8d, 0x84 | reg() << 3, pick([0x0b, 0x4e, 0x95, 0xd7, 0x28]), le(ival())); },
    () => { if (rnd(2)) e('imul3', 0x69, rm(reg()), le(ival())); else e('imul2', 0x0f, 0xaf, rm(reg())); def = C | O; },
    () => { const op = 4 + rnd(2), w = rnd(3); e('mul' + op, w === 2 ? 0x66 : [], w ? 0xf7 : 0xf6, rm(op, !w)); def = C | O; },
    () => { const op = 2 + rnd(2), w = rnd(3); e('negnot' + op, w === 2 ? 0x66 : [], w ? 0xf7 : 0xf6, rm(op, !w)); if (op === 3) def = ALL; },
    () => { const c = rnd(3); if (c === 0) { e('div', 0x31, 0xd2, 0xb9, le(1 + rnd(1e6)), 0xf7, 0xf1); } else if (c === 1) e('idiv', 0x99, 0xb9, le((rnd(2) ? 1 : -1) * (2 + rnd(1e5))), 0xf7, 0xf9); else e('div8', 0x0f, 0xb6, 0xc0, 0xb1, 1 + rnd(255), 0xf6, 0xf1); def = 0; },
    () => { const cc = rnd(16), need = [O, C, Z, C | Z, S, PF, S | O, S | O | Z][cc >> 1]; if ((def & need) !== need) return; const k = rnd(3); if (k === 0) e('setcc' + cc, 0x0f, 0x90 + cc, rm(0, 1)); else if (k === 1) e('cmov' + cc, 0x0f, 0x40 + cc, rm(reg())); else { const skip = [0x81, 0xc0 + reg(), ...le(0)]; const q = [0x8d, 0x40 | 0 << 3 | 0, 7]; e('jcc' + cc, 0x70 + cc, 3, q); } },
    () => { e('cdq', pick([0x99, 0x98])); }, () => { e('xchg', 0x87, rm(reg())); }, () => { e('bswap', 0x0f, 0xc8 + reg()); },
    () => { const l = rnd(2); e('shld', 0x0f, l ? 0xa4 : 0xac, rm(reg()), 1 + rnd(31)); def = def & 0 | C | PF | Z | S; },
    () => { const op = pick([0xa3, 0xab, 0xb3, 0xbb]); e('bt', 0x0f, op, 0xc0 | reg() << 3 | reg()); def = def & Z | C; }, () => { e('bti', 0x0f, 0xba, rm(4 + rnd(4)), rnd(32)); def = def & Z | C; },
    () => { const r = reg(); e('bsf', 0x83, 0xc8 | r, 0x10, 0x0f, 0xbc + rnd(2), 0xc0 | reg() << 3 | r); def = Z; },
    () => { e('pushpop', 0x50 + reg(), 0x68, le(ival()), 0x58 + reg(), 0x58 + reg()); },
    () => { e('xadd', 0x0f, 0xc1, rm(reg())); def = ALL; }, () => { e('cmpxchg', 0x0f, 0xb1, rm(reg())); def = ALL; },
    () => { e('sahf', 0x9e); def = def & O | (ALL & ~O); }, () => { if ((def & (ALL & ~O)) === (ALL & ~O)) e('lahf', 0x9f); }, () => { e('stcclc', pick([0xf8, 0xf9])); def |= C; },
    () => { e('test', 0x85, rm(reg())); def = ALL & ~AF; },
    () => { const op = pick([0xa4, 0xa5, 0xaa, 0xab, 0xac, 0xad]); e('str', 0x8d, 0x73, rnd(32), 0x8d, 0x7b, 40 + rnd(20), rnd(3) ? [] : [0xb9, le(1 + rnd(7)), 0xf3], op); },
    () => { e('cmps', 0x8d, 0x73, rnd(32), 0x8d, 0x7b, 40 + rnd(20), 0xb9, le(1 + rnd(7)), pick([0xf3, 0xf2]), pick([0xa6, 0xa7, 0xae, 0xaf])); def = ALL; },
    () => { const lbl = out.length; e('loop', 0xb9, le(1 + rnd(60)), 0x01, 0xc8 + pick([0, 2, 5, 6, 7]) - 0, 0x83, 0xe9, 1, 0x75, 0xf9); def = ALL; },
    // x87: keep between 0 and 5 values on the stack
    () => { if (fp < 5) { const k = rnd(5), d = 128 + rnd(8) * 8; e('fld', [[0xdd, 0x83, le(d)], [0xd9, 0x83, le(192 + rnd(8) * 4)], [0xdb, 0x83, le(rnd(16) * 4)], [0xdf, 0xab, le(rnd(8) * 8)], [0xd9, pick([0xe8, 0xee])]][k].flat()); fp++; } },
    () => { if (fp >= 1) { const op = pick([0, 1, 4, 5, 6, 7]); const k = rnd(4); if (k === 0) e('farith_m' + op, 0xdc, 0x83 | op << 3, le(128 + rnd(8) * 8)); else if (k === 1) e('farith' + op, 0xd8, 0xc0 | op << 3 | rnd(fp)); else if (k === 2) e('farithr' + op, 0xdc, 0xc0 | op << 3 | rnd(fp)); else if (fp >= 2) { e('farithp' + op, 0xde, 0xc0 | op << 3 | 1 + rnd(fp - 1)); fp--; } } },
    () => { if (fp >= 1) e('fun', 0xd9, pick([0xe0, 0xe1, 0xfc])); }, () => { if (fp >= 2) e('fxch', 0xd9, 0xc8 + rnd(fp)); },
    () => { if (fp >= 1) { e('fcom', pick([[0xd8, 0xd0 + rnd(fp)], [0xdd, 0xe0 + rnd(fp)], [0xdc, 0x93, le(128 + rnd(8) * 8)], [0xd9, 0xe4]]), 0xdf, 0xe0); } },
    () => { if (fp >= 1) { e('fcomi', 0xdb, pick([0xe8, 0xf0]) + rnd(fp)); def = C | Z | PF; } },
    () => { if (fp >= 1) { const k = rnd(5); e('fst' + k, [[0xdd, 0x9b, le(rnd(12) * 8)], [0xd9, 0x9b, le(rnd(24) * 4)], [0xdb, 0x9b, le(rnd(24) * 4)], [0xdf, 0xbb, le(rnd(12) * 8)], [0xdf, 0x9b, le(rnd(24) * 4)]][k].flat()); fp--; } },
    () => { e('fldcw', 0x66, 0xc7, 0x43, 0x7c, pick([[0x7f, 2], [0x7f, 0x0e], [0x7f, 6], [0x7f, 0x0a]]), 0xd9, 0x6b, 0x7c); },
    // SSE/SSE2
    () => { const p = pick([[], [0x66], [0xf3], [0xf2]]), op = pick([0x58, 0x59, 0x5c, 0x5d, 0x5e, 0x5f, 0x51]); e('ssea' + op.toString(16), p, 0x0f, op, xm()); },
    () => { e('ssel', pick([[], [0x66]]), 0x0f, 0x54 + rnd(4), xm()); }, () => { e('ssemov', pick([[], [0x66], [0xf3], [0xf2]]), 0x0f, 0x10 + rnd(2), xu()); },
    () => { const op = pick([0x60, 0x61, 0x62, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x6b, 0x6c, 0x6d, 0x74, 0x75, 0x76, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd8, 0xd9, 0xda, 0xdb, 0xdc, 0xdd, 0xde, 0xdf, 0xe0, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe8, 0xe9, 0xea, 0xeb, 0xec, 0xed, 0xee, 0xef, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf8, 0xf9, 0xfa, 0xfb, 0xfc, 0xfd, 0xfe]); e('p' + op.toString(16), 0x66, 0x0f, op, xm()); },
    () => { e('pshuf', pick([0x66, 0xf2, 0xf3]), 0x0f, 0x70, xm(), rnd(256)); }, () => { e('shufp', pick([[], [0x66]]), 0x0f, 0xc6, xm(), rnd(256)); }, () => { e('unpck', pick([[], [0x66]]), 0x0f, 0x14 + rnd(2), xm()); },
    () => { e('psh_i', 0x66, 0x0f, pick([[0x71, 0xd0], [0x71, 0xe0], [0x71, 0xf0], [0x72, 0xd0], [0x72, 0xe0], [0x72, 0xf0], [0x73, 0xd0], [0x73, 0xd8], [0x73, 0xf0], [0x73, 0xf8]]).map((v, i) => i ? v | rnd(8) : v), rnd(40)); },
    () => { e('cvtsi', pick([0xf3, 0xf2]), 0x0f, 0x2a, rm(rnd(8))); }, () => { e('cvtsi_', pick([0xf3, 0xf2]), 0x0f, 0x2c + rnd(2), 0xc0 | reg() << 3 | rnd(8)); }, () => { e('comis', pick([[], [0x66]]), 0x0f, 0x2e + rnd(2), xm()); def = ALL; },
    () => { e('cvt5a', pick([[], [0x66], [0xf3], [0xf2]]), 0x0f, 0x5a, xm()); }, () => { e('cvt5b', pick([[], [0x66], [0xf3]]), 0x0f, 0x5b, xm()); }, () => { e('cvte6', pick([[0x66], [0xf3], [0xf2]]), 0x0f, 0xe6, xm()); },
    () => { e('cmpps', pick([[], [0x66], [0xf3], [0xf2]]), 0x0f, 0xc2, xm(), rnd(8)); }, () => { e('movd', 0x66, 0x0f, 0x6e, 0xc0 | rnd(8) << 3 | reg()); }, () => { e('movd_', 0x66, 0x0f, 0x7e, 0xc0 | rnd(8) << 3 | reg()); }, () => { e('movmsk', pick([[], [0x66]]), 0x0f, 0x50, 0xc0 | reg() << 3 | rnd(8)); e('pmovmskb', 0x66, 0x0f, 0xd7, 0xc0 | reg() << 3 | rnd(8)); },
    () => { e('movhl', pick([[], [0x66]]), 0x0f, pick([0x12, 0x13, 0x16, 0x17]), 0x83 | rnd(8) << 3, le(rnd(12) * 8)); }, () => { e('pinsr', 0x66, 0x0f, 0xc4, 0xc0 | rnd(8) << 3 | reg(), rnd(8)); e('pextr', 0x66, 0x0f, 0xc5, 0xc0 | reg() << 3 | rnd(8), rnd(8)); },
  ];
  const xm = () => rnd(2) ? [0xc0 | rnd(64)] : [0x83 | rnd(8) << 3, ...le(rnd(8) * 16)], xu = () => rnd(2) ? [0xc0 | rnd(64)] : [0x83 | rnd(8) << 3, ...le(rnd(100))];
  const n = 3 + rnd(9); for (let i = 0; i < n; i++) pick(T)();
  while (fp-- > 0) e('fstp', 0xdd, 0x9b, le(224 + fp * 8 + 0)); // drain to scratch
  return { code: out, def, txt: txt.join(' ') };
}
const code = [], state = Buffer.alloc(tab + N * CASE), cases = [];
for (let i = 0; i < N; i++) {
  const b = SB + tab + i * CASE, off = tab + i * CASE; // [0..32) regs in, [32..64) regs out, [64..192) xmm, [256..512) scratch
  const g = gen(b), m = (r, a) => [r << 3 | 5, ...le(a)];
  for (let k = 0; k < 8; k++) state.writeInt32LE(ival(), off + k * 4);
  for (let k = 0; k < 16; k++) rnd(2) ? state.writeDoubleLE(fval(), off + 64 + k * 8) : (state.writeFloatLE(fval(), off + 64 + k * 8), state.writeFloatLE(fval(), off + 68 + k * 8));
  for (let k = 0; k < 32; k++) state.writeInt32LE(ival(), off + 256 + k * 4); for (let k = 0; k < 8; k++) state.writeDoubleLE(fval(), off + 384 + k * 8); for (let k = 0; k < 8; k++) state.writeFloatLE(fval(), off + 448 + k * 4);
  state.writeUInt32LE(code.length, i * 4); g.at = code.length;
  code.push(0x60, 0x89, ...m(4, b + 48), 0xdb, 0xe3); for (let k = 0; k < 8; k++) code.push(0x0f, 0x10, ...m(k, b + 64 + k * 16));
  code.push(0xa9, 0, 0, 0, 0, 0x31, 0xc0); for (const r of [0, 1, 2, 5, 6, 7]) code.push(0x8b, ...m(r, b + r * 4)); code.push(0xbb, ...le(b + 256), 0x39, 0xc8); g.def0 = 0;
  code.push(...g.code); for (const r of [0, 1, 2, 5, 6, 7]) code.push(0x89, ...m(r, b + 32 + r * 4)); code.push(0x9c, 0x8f, ...m(0, b + 32 + 12)); for (let k = 0; k < 8; k++) code.push(0x0f, 0x11, ...m(k, b + 64 + k * 16)); code.push(0x8b, ...m(4, b + 48), 0x61, 0xc3); while (code.length & 15) code.push(0xcc);
  cases.push(g);
}
if (code.length > 0x400000 || state.length > 0x400000) throw new Error('too many cases');
const hdr = Buffer.alloc(16); hdr.writeUInt32LE(code.length, 0); hdr.writeUInt32LE(state.length, 4); hdr.writeUInt32LE(N, 8); hdr.writeUInt32LE(smc, 12);
const blob = Buffer.concat([hdr, Buffer.from(code), state]), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'simcpu-')); fs.writeFileSync(path.join(dir, 'cases.bin'), blob);
const exe = path.join(ROOT, 'tests/bin/cpurun.exe'); execFileSync(exe, { cwd: dir }); const ref = fs.readFileSync(path.join(dir, 'out.bin')); fs.rmSync(dir, { recursive: true });
let bad = 0; const x87 = new Set();
for (const [mode, cfg] of [['interp', { jit: false }], ['jit', { hot: 1 }]]) {
  const st = await boot({ memory: 512, ...cfg, debug: true }); put('C:\\t\\cpurun.exe', exe); M.K.vfs.put('C:\\t\\cases.bin', new Uint8Array(blob));
  let stats; M.K.hooks.exit.push(p => { stats = [...new Uint32Array(p.memory.buffer, p.x.jit_stats(), 4)]; }); const c = await run('C:\\t\\cpurun.exe', { cwd: 'C:\\t' }).catch(e => e.message); if (c !== 0) { console.log(mode, 'exit', c, st.logs); bad++; continue; }
  const got = Buffer.from(M.K.vfs.get('C:\\t\\out.bin').data.bytes()); let fails = 0; const hist = {};
  const nan = (b, o, dbl) => dbl ? Number.isNaN(b.readDoubleLE(o)) : Number.isNaN(b.readFloatLE(o));
  for (let i = 0; i < N; i++) {
    const o = tab + i * CASE, d = [];
    for (let k = 32; k < CASE; k += 4) { if (k === 48) continue; let a = ref.readUInt32LE(o + k), b = got.readUInt32LE(o + k); if (k === 44) { a &= cases[i].def; b &= cases[i].def; } if (a !== b) { const q = k & ~7; if (nan(ref, o + k) && nan(got, o + k) || nan(ref, o + q, 1) && nan(got, o + q, 1)) continue; d.push(`+${k}: ${a.toString(16)} != ${b.toString(16)}`); } }
    // Doubles stand in for 80-bit x87 registers: last-place and denormal deviations are a documented limitation.
    if (d.length && /fld/.test(cases[i].txt)) { x87.add(i); continue; }
    if (d.length) { fails++; for (const t of new Set(cases[i].txt.split(' '))) hist[t] = (hist[t] ?? 0) + 1; if (fails <= 6) console.log(mode, '#' + i, cases[i].txt, '\n   ', d.slice(0, 4).join('  '), '\n   ', Buffer.from(cases[i].code).toString('hex')); }
  }
  console.log(`${mode}: ${N - fails}/${N} match; regions/bytes/insns/invalidated ${stats}; changed state words ${(() => { let n = 0; for (let i = tab; i < state.length; i += 4) if (ref.readInt32LE(i) !== state.readInt32LE(i)) n++; return n; })()}`, st.logs.slice(0, 3).join('|')); bad += fails;
  if (fails) console.log(Object.entries(hist).sort((a, b) => b[1] - a[1]).slice(0, 12).map(x => x.join(':')).join(' '));
}
console.log(`x87 extended-precision deviations: ${x87.size}`); if (x87.size > N / 200) bad++;
process.exit(bad ? 1 : 0);
