//! Dispatcher and x86 -> WebAssembly region compiler.
//!
//! A *region* is the intraprocedural control-flow graph reachable from a hot address. It becomes one
//! WASM function `(eip, depth) -> eip` with structured control flow recovered from the dominator
//! tree. Guest registers live in WASM locals and are spilled only at region exits, so the engine's
//! optimiser sees ordinary code. Guest calls are WASM calls: when the callee does not come back to
//! the expected address the frames simply unwind to the dispatcher, because all guest state is in
//! memory at every call boundary.
use crate::decode::*;
use crate::interp::*;
use crate::*;

const HN: usize = 1 << 17;
const MAXREG: usize = 1 << 15;
const PN: usize = 1 << 14;
const LIMIT: u32 = 480;
static mut HT: [[u32; 2]; HN] = [[0; 2]; HN];
static mut STATE: [u8; HN] = [0; HN]; // per slot: 0 cold, 1 compiled, 2 api thunk, 3 never
static mut FAILS: [u8; HN] = [0; HN];
static mut REGS: [[u32; 3]; MAXREG] = [[0; 3]; MAXREG]; // lo, hi, slot
static mut NREG: usize = 0;
static mut PROF: [[u32; 2]; PN] = [[0; 2]; PN]; // eip, count | top<<24
static mut NSLOT: u32 = 0;
static mut CAP: u32 = 0;
static mut FIRST: u32 = 0;
static mut USED: usize = 0;
static mut HOT: u32 = 40;
static mut TAIL: bool = true;
static mut FLUSH: bool = false;
static mut STATS: [u32; 4] = [0; 4]; // regions, bytes, insns, invalidations

#[inline(always)] fn hash(e: u32) -> usize { ((e ^ e >> 15) & (HN as u32 - 1)) as usize }

/// Table slot for a guest address (allocating a cold one when new).
#[no_mangle]
pub unsafe extern "C" fn lookup(eip: u32) -> u32 {
    let h = hash(eip);
    let mut k = h;
    while HT[k][1] != 0 {
        if HT[k][0] == eip {
            let s = HT[k][1];
            if k != h { let t = HT[h]; HT[h] = HT[k]; HT[k] = t }
            return s;
        }
        k = (k + 1) & (HN - 1);
    }
    if USED > HN * 3 / 4 { FLUSH = true; return enter as *const () as usize as u32 }
    if NSLOT >= CAP {
        let b = grow(2048);
        if CAP == 0 { NSLOT = b; FIRST = b }
        CAP = b + 2048;
    }
    let s = NSLOT;
    NSLOT += 1;
    USED += 1;
    HT[k] = [eip, s];
    STATE[s as usize] = if eip >= HLE_LO && eip < HLE_HI { 2 } else { 0 };
    s
}
#[no_mangle]
pub unsafe extern "C" fn jit_config(hot: u32, tail: u32) { HOT = hot; TAIL = tail != 0 }
#[no_mangle]
pub unsafe extern "C" fn jit_stats() -> *const u32 { &raw const STATS as *const u32 }

/// Drop translations overlapping [lo, hi).
#[no_mangle]
pub unsafe extern "C" fn invalidate(lo: u32, hi: u32) {
    let mut k = 0;
    while k < NREG {
        let r = REGS[k];
        if r[0] < hi && r[1] > lo { drop_slot(r[2]); NREG -= 1; REGS[k] = REGS[NREG]; STATS[3] += 1 } else { k += 1 }
    }
}
unsafe fn drop_slot(s: u32) { STATE[s as usize] = 0; uninstall(s) }
unsafe fn flush_all() {
    for k in 0..NREG { drop_slot(REGS[k][2]) }
    NREG = 0;
    // Table full: number the slots afresh. This runs at depth 0 only, where no translated frame is left that could
    // still hold an old number, and every slot is a dispatch stub again.
    if USED > HN * 3 / 4 {
        for e in HT.iter_mut() { *e = [0; 2] }
        for i in FIRST as usize..NSLOT as usize { STATE[i] = 0; FAILS[i] = 0 }
        USED = 0; NSLOT = FIRST;
    }
    FLUSH = false;
}

#[no_mangle]
pub unsafe extern "C" fn step(ip: u32) { C.eip = ip; let i = decode(ip); step1(&mut C, &i); }

#[inline(never)]
unsafe fn block(eip: u32) -> u32 {
    C.eip = eip;
    loop {
        let i = decode(C.eip);
        if step1(&mut C, &i) == CTL { return C.eip }
    }
}
unsafe fn prof(eip: u32) -> &'static mut [u32; 2] { &mut PROF[((eip ^ eip >> 14) & (PN as u32 - 1)) as usize] }

/// Universal entry: runs guest code at `eip` until it returns past the current frame, the time
/// budget ends (returns 0 with cpu.eip set) or the host requests a stop.
#[no_mangle]
pub unsafe extern "C" fn enter(eip: u32, depth: u32) -> u32 { go(eip, depth, false) }
/// Region guard failed (x87 stack depth differs from the compiled assumption).
#[no_mangle]
pub unsafe extern "C" fn cold(eip: u32, depth: u32) -> u32 {
    let s = lookup(eip) as usize;
    FAILS[s] = FAILS[s].saturating_add(1);
    if FAILS[s] & 63 == 63 && FAILS[s] < 250 { invalidate(eip, eip + 1); if STATE[s] == 1 { drop_slot(s as u32) } }
    go(eip, depth, true)
}
/// Self-modified code detected by a region's byte check.
#[no_mangle]
pub unsafe extern "C" fn stale(eip: u32, depth: u32) -> u32 {
    let s = lookup(eip);
    let mut k = 0;
    while k < NREG { if REGS[k][2] == s { NREG -= 1; REGS[k] = REGS[NREG] } else { k += 1 } }
    drop_slot(s);
    STATS[3] += 1;
    FAILS[s as usize] = FAILS[s as usize].saturating_add(16);
    if FAILS[s as usize] > 240 { STATE[s as usize] = 3 }
    go(eip, depth, true)
}
unsafe fn go(mut eip: u32, depth: u32, mut skip: bool) -> u32 {
    let sp0 = C.r[4];
    if depth > LIMIT { C.eip = eip; return 0 }
    loop {
        C.budget -= 1;
        if C.budget < 0 || C.stop != 0 { C.eip = eip; return 0 }
        if FLUSH && depth == 0 { flush_all() }
        let n = if eip >= HLE_LO && eip < HLE_HI { hle(eip) } else {
            let s = lookup(eip) as usize;
            if STATE[s] == 1 && !skip {
                let f: extern "C" fn(u32, u32) -> u32 = core::mem::transmute(s);
                f(eip, depth + 1)
            } else {
                skip = false;
                if STATE[s] == 0 {
                    let p = prof(eip);
                    if p[0] != eip { *p = [eip, 0] }
                    p[1] = (p[1] & 0xff_ffff) + 1 | C.top << 24;
                    if p[1] & 0xff_ffff >= HOT && !FLUSH {
                        p[1] = 0 | C.top << 24;
                        if !compile(eip, s as u32) { STATE[s] = 3 } else { continue }
                    }
                }
                block(eip)
            }
        };
        if n == 0 {
            if depth > 0 || C.budget < 0 || C.stop != 0 { return 0 }
            eip = C.eip;
            // Deep call chains unwind to here: a cheap place to notice an exhausted stack.
            let lim = core::ptr::read_unaligned((C.fs + 8) as *const u32);
            if C.r[4] < lim && C.r[4] >= lim.wrapping_sub(0x10000) { fault(0xC00000FD, C.r[4]) }
            continue;
        }
        if depth > 0 && C.r[4] > sp0 { return n }
        eip = n;
    }
}
/// Scheduler entry point.
#[no_mangle]
pub unsafe extern "C" fn run(budget: i32) { C.budget = budget; C.stop = 0; enter(C.eip, 0); }

// ---- analysis --------------------------------------------------------------------------------
const MAXI: usize = 1600;
const MAXB: usize = 320;
const NO: u16 = 0xffff;
const ALL: u16 = 0x8d5;
/// Virtual flag: an indirect call further on may want the result of a comparison (hand-written code only).
const ASK: u16 = 0x2000;
#[derive(Clone, Copy)]
struct Block {
    ip: u32, i0: u16, i1: u16,
    /// successor blocks; NO = exits to `out` address
    s: [u16; 2], out: [u32; 2], ns: u8,
    sw0: u16, swn: u16,
    rpo: u16, idom: u16, preds: u8, looph: bool, live: u16, top: i8,
}
const B0: Block = Block { ip: 0, i0: 0, i1: 0, s: [NO; 2], out: [0; 2], ns: 0, sw0: 0, swn: 0, rpo: NO, idom: NO, preds: 0, looph: false, live: 0, top: -1 };
const I0: Insn = Insn { ip: 0, next: 0, disp: 0, imm: 0, imm2: 0, op: 0, modrm: 0, reg: 0, rm: 0, isreg: false, base: 0, idx: 0, scale: 0, seg: 0, rep: 0, o16: false, a16: false, bad: false };
static mut INS: [Insn; MAXI + 8] = [I0; MAXI + 8];
static mut LIVE: [u16; MAXI + 8] = [0; MAXI + 8];
static mut BL: [Block; MAXB] = [B0; MAXB];
static mut ORD: [u16; MAXB] = [0; MAXB];
static mut SW: [u16; 2048] = [0; 2048];
static mut VIS: [[u32; 2]; 8192] = [[0; 2]; 8192]; // addr, gen<<12 | block+1
static mut GEN: u32 = 0;
const BUF: usize = 640 << 10;
static mut OUT: [u8; BUF] = [0; BUF];
const HDR: usize = 512;

unsafe fn vis(a: u32) -> Option<u32> {
    let mut h = ((a ^ a >> 13) & 8191) as usize;
    while VIS[h][1] >> 12 == GEN { if VIS[h][0] == a { return Some(VIS[h][1] & 0xfff) } h = (h + 1) & 8191 }
    None
}
unsafe fn vset(a: u32, v: u32) {
    let mut h = ((a ^ a >> 13) & 8191) as usize;
    while VIS[h][1] >> 12 == GEN && VIS[h][0] != a { h = (h + 1) & 8191 }
    VIS[h] = [a, GEN << 12 | v];
}
/// A near jump to another page. In writable code this ends a region: an unpacker's last jump leads to
/// code that the region itself is still producing, so its bytes cannot be trusted before the jump runs.
fn away(i: &Insn) -> bool { i.op == 0xe9 && (i.imm ^ i.next) >> 12 != 0 }
unsafe fn codeok(a: u32) -> bool {
    a >= LOW && PAGES[(a >> 12) as usize] & 4 != 0 && PAGES[(a.wrapping_add(16) >> 12) as usize] & 4 != 0 && !(a >= HLE_LO && a < HLE_HI)
}
/// A store to a fixed address close by in writable code: most likely the program patching its next
/// instructions. The region ends there, so that what follows is checked against its bytes again.
fn patches(i: &Insn) -> bool {
    !i.isreg && i.base == NONE && i.idx == NONE && i.seg == 0 && i.disp.wrapping_sub(i.next).wrapping_add(0x2000) < 0x4000
        && matches!(i.op, 0x00 | 0x01 | 0x08 | 0x09 | 0x20 | 0x21 | 0x28..=0x29 | 0x30 | 0x31 | 0x80..=0x83 | 0x86..=0x89 | 0xa2 | 0xa3 | 0xc6 | 0xc7 | 0xfe | 0xff)
}
fn is_jcc(op: u16) -> bool { matches!(op, 0x70..=0x7f | 0x180..=0x18f | 0xe0..=0xe3) }
fn is_end(i: &Insn) -> bool {
    match i.op { 0xc2 | 0xc3 | 0xe9 | 0xeb | 0xcc | 0xcd | 0xf4 | 0x10b | 0xea | 0xca | 0xcb | 0xcf => true, 0xff => i.reg == 4 || i.reg == 5, _ => i.bad || is_jcc(i.op) }
}
/// CMP or TEST: no compiler leaves the result unused, so one followed by an indirect call passes flags to it.
fn compares(i: &Insn) -> bool { matches!(i.op, 0x38..=0x3d | 0x84 | 0x85 | 0xa8 | 0xa9) || matches!(i.op, 0x80..=0x83) && i.reg == 7 }
/// (used, fully defined) arithmetic flags
unsafe fn flags(i: &Insn) -> (u16, u16) {
    let cc = |o: u16| match o >> 1 & 7 { 0 => 0x800, 1 => 1, 2 => 0x40, 3 => 0x41, 4 => 0x80, 5 => 4, 6 => 0x880, _ => 0x8c0 };
    let al = |o: u16| if o == 2 || o == 3 { (1, ALL) } else { (0, ALL) };
    let op = i.op;
    match op {
        0..=0x3f if op & 7 < 6 => al(op >> 3),
        0x40..=0x4f => (0, ALL ^ 1),
        0x80..=0x83 => al(i.reg as u16),
        0x84 | 0x85 | 0xa8 | 0xa9 | 0x69 | 0x6b | 0x1af | 0x1b0 | 0x1b1 | 0x1c0 | 0x1c1 | 0x12e | 0x12f | 0x9d => (0, ALL),
        0xc0 | 0xc1 | 0xd0..=0xd3 => {
            let n = match op { 0xc0 | 0xc1 => i.imm & 31, 0xd0 | 0xd1 => 1, _ => 0 };
            let u = if i.reg == 2 || i.reg == 3 { 1 } else { 0 };
            (u, if n == 0 { 0 } else if i.reg < 4 { 0x801 } else { ALL })
        }
        0xf6 | 0xf7 => match i.reg { 0 | 1 | 3 | 4 | 5 => (0, ALL), _ => (0, 0) },
        0xfe | 0xff => match i.reg { 0 | 1 => (0, ALL ^ 1), 2 => (ASK, ALL), 4 => (ALL, 0), _ => (0, 0) },
        0x70..=0x7f | 0x180..=0x18f | 0x190..=0x19f | 0x140..=0x14f => (cc(op), 0),
        0xe0 | 0xe1 => (0x40, 0),
        0x9e => (0x800, ALL ^ 0x800),
        0xe8 => (if i.imm == i.next { 0 } else { flive(i.imm) }, ALL),
        0x9c | 0x9f | 0x27 | 0x2f | 0x37 | 0x3f | 0xd4 | 0xd5 | 0xd6 | 0xf5 | 0xf8 | 0xf9 | 0xce => (ALL, ALL),
        0x1a3 | 0x1ab | 0x1b3 | 0x1bb | 0x1ba => (0, 1),
        0x1bc | 0x1bd | 0x1c7 => (ALL, ALL),
        0x1a4 | 0x1ac => (0, if i.imm & 31 != 0 { ALL } else { 0 }),
        0xa6 | 0xa7 | 0xae | 0xaf => (0, if i.rep == 0 { ALL } else { 0 }),
        0xda if i.isreg && i.reg < 4 => (ALL, 0),
        0xdb if i.isreg && i.reg < 4 => (ALL, 0),
        0xdb | 0xdf if i.isreg && (i.reg == 5 || i.reg == 6) => (0, ALL),
        0xc2 | 0xc3 => (ALL, 0),
        _ => (0, 0),
    }
}
/// Flags possibly live at an address outside the region (bounded look-ahead).
unsafe fn flive(mut a: u32) -> u16 {
    let (mut need, mut live) = (ALL, 0);
    for _ in 0..8 {
        if !codeok(a) { return if a >= HLE_LO && a < HLE_HI { live } else { live | need } }
        let i = decode(a);
        if i.op == 0xe8 { return live | need }
        if i.op == 0xe9 || i.op == 0xeb { a = i.imm; continue }
        let (u, d) = if i.op == 0xe8 { (ALL, 0) } else { flags(&i) };
        live |= u & need & ALL;
        need &= !d;
        if need == 0 { return live }
        if is_end(&i) { break }
        a = i.next;
    }
    live | need
}

struct An { nb: usize, ni: usize, vol: bool, lo: u32, hi: u32 }

unsafe fn analyse(entry: u32) -> Option<An> {
    if !codeok(entry) { return None }
    GEN += 1;
    if GEN >= 1 << 20 { GEN = 1; for v in VIS.iter_mut() { *v = [0; 2] } }
    let vol = PAGES[(entry >> 12) as usize] & 1 != 0;
    let maxi = if vol { 220 } else { MAXI };
    // Phase A: discover instructions; leaders carry block+1 in the visited map.
    static mut WL: [u32; MAXB] = [0; MAXB];
    static mut BND: [[u32; 2]; 64] = [[0; 2]; 64];
    let mut nbnd = 0usize;
    let (mut nw, mut nb, mut ni, mut nsw) = (0usize, 0usize, 0usize, 0usize);
    macro_rules! leader { ($a:expr) => {{
        let a = $a;
        match vis(a) {
            Some(x) if x != 0 => true,
            seen => if nb < MAXB && codeok(a) && (PAGES[(a >> 12) as usize] & 1 != 0) == vol {
                BL[nb] = B0; BL[nb].ip = a; nb += 1; vset(a, nb as u32);
                if seen.is_none() { WL[nw] = a; nw += 1 }
                true
            } else { false }
        }
    }} }
    leader!(entry);
    let mut first = true;
    while nw > 0 {
        nw -= 1;
        let start = WL[nw];
        let mut a = start;
        let mut cmpi = u32::MAX;
        let mut bytes = 0u32; // two-level switch table
        loop {
            if !first {
                match vis(a) { Some(0) => { leader!(a); break } Some(_) if a != start => break, _ => {} }
            }
            if ni >= maxi || !codeok(a) { break }
            first = false;
            let i = decode(a);
            ni += 1;
            if a != start { vset(a, 0) }
            if matches!(i.op, 0x83 | 0x81 | 0x80 if i.reg == 7) || i.op == 0x3d || i.op == 0x3c { cmpi = i.imm }
            else if (i.op == 0x1b6 || i.op == 0x8a) && !i.isreg && i.disp >= LOW { bytes = i.disp }
            if is_jcc(i.op) {
                if (i.op == 0x77 || i.op == 0x187) && cmpi < 1024 && nbnd < 64 { BND[nbnd] = [i.next, cmpi + 1]; nbnd += 1 }
                leader!(i.imm); leader!(i.next);
                break;
            }
            if i.op == 0xe9 || i.op == 0xeb { if !(vol && away(&i)) { leader!(i.imm); } break }
            if i.op == 0xff && i.reg == 4 && !i.isreg && i.base == NONE && i.idx != NONE && i.scale == 2 && i.seg == 0
                && codeok(i.disp) && (PAGES[(i.disp >> 12) as usize] & 1 == 0) {
                for k in 0..nbnd { if BND[k][0] == start {
                    let mut n = BND[k][1];
                    if bytes != 0 { let mut m = 0; for q in 0..n { let v = r8(bytes + q); if v > m { m = v } } n = m + 1 }
                    if n <= 512 && nsw + n as usize <= SW.len() && codeok(i.disp + n * 4) {
                        for q in 0..n { leader!(r32(i.disp + q * 4)); }
                        nsw += n as usize;
                    }
                    break;
                } }
                break;
            }
            if is_end(&i) || vol && patches(&i) { break }
            a = i.next;
        }
    }
    // Phase B: materialise blocks.
    ni = 0; nsw = 0;
    let (mut lo, mut hi) = (u32::MAX, 0);
    for b in 0..nb {
        let mut a = BL[b].ip;
        lo = lo.min(a);
        BL[b].i0 = ni as u16;
        let blk = |t: u32| -> u16 { match vis(t) { Some(x) if x != 0 => x as u16 - 1, _ => NO } };
        loop {
            let known = vis(a).is_some();
            let lead = matches!(vis(a), Some(x) if x != 0);
            if (a != BL[b].ip && lead) || !known || ni >= MAXI || !codeok(a) {
                BL[b].ns = 1; BL[b].out[0] = a; BL[b].s[0] = if a != BL[b].ip { blk(a) } else { NO };
                break;
            }
            let i = decode(a);
            hi = hi.max(i.next);
            INS[ni] = i; ni += 1;
            if is_jcc(i.op) { BL[b].ns = 2; BL[b].out = [i.imm, i.next]; BL[b].s = [blk(i.imm), blk(i.next)]; break }
            if i.op == 0xe9 || i.op == 0xeb { BL[b].ns = 1; BL[b].out[0] = i.imm; BL[b].s[0] = if vol && away(&i) { NO } else { blk(i.imm) }; break }
            if i.op == 0xff && i.reg == 4 && !i.isreg && i.base == NONE && i.idx != NONE && i.scale == 2 && i.seg == 0
                && codeok(i.disp) && (PAGES[(i.disp >> 12) as usize] & 1 == 0) {
                // trust consecutive entries that already are blocks
                let s0 = nsw;
                while nsw < SW.len() && nsw - s0 < 512 && codeok(i.disp + 4 * (nsw - s0) as u32) {
                    let t = blk(r32(i.disp + 4 * (nsw - s0) as u32));
                    if t == NO { break }
                    SW[nsw] = t; nsw += 1;
                }
                BL[b].sw0 = s0 as u16; BL[b].swn = (nsw - s0) as u16;
            }
            if is_end(&i) { break }
            if vol && patches(&i) { BL[b].ns = 1; BL[b].out[0] = i.next; BL[b].s[0] = NO; break }
            a = i.next;
        }
        BL[b].i1 = ni as u16;
    }
    if ni == 0 { return None }
    // RPO via iterative DFS.
    static mut STK: [[u16; 2]; MAXB] = [[0; 2]; MAXB];
    static mut MARK: [bool; MAXB] = [false; MAXB];
    for m in MARK.iter_mut() { *m = false }
    let nsucc = |b: usize| if BL[b].swn > 0 { BL[b].swn as usize } else { BL[b].ns as usize };
    let succ = |b: usize, k: usize| if BL[b].swn > 0 { SW[BL[b].sw0 as usize + k] } else { BL[b].s[k] };
    let mut sp = 1; STK[0] = [0, 0]; MARK[0] = true;
    let mut cnt = nb;
    while sp > 0 {
        let [b, k] = STK[sp - 1];
        if (k as usize) < nsucc(b as usize) {
            STK[sp - 1][1] += 1;
            let t = succ(b as usize, k as usize);
            if t != NO && !MARK[t as usize] { MARK[t as usize] = true; STK[sp] = [t, 0]; sp += 1 }
        } else { cnt -= 1; ORD[cnt] = b; sp -= 1 }
    }
    let nr = nb - cnt;
    for k in 0..nr { ORD[k] = ORD[k + cnt]; BL[ORD[k] as usize].rpo = k as u16 }
    // Dominators (Cooper-Harvey-Kennedy) over RPO numbers.
    BL[0].idom = 0;
    let mut ch = true;
    while ch {
        ch = false;
        for k in 0..nr {
            let b = ORD[k] as usize;
            for q in 0..nsucc(b) {
                let t = succ(b, q);
                if t == NO || t == 0 { continue }
                let t = t as usize;
                let mut x = b as u16;
                let mut y = BL[t].idom;
                if y != NO {
                    while x != y {
                        while BL[x as usize].rpo > BL[y as usize].rpo { x = BL[x as usize].idom }
                        while BL[y as usize].rpo > BL[x as usize].rpo { y = BL[y as usize].idom }
                    }
                }
                if BL[t].idom != x { BL[t].idom = x; ch = true }
            }
        }
    }
    for k in 0..nr {
        let b = ORD[k] as usize;
        for q in 0..nsucc(b) {
            let t = succ(b, q);
            if t == NO { continue }
            if BL[t as usize].rpo <= BL[b].rpo { if dom(t, b as u16) { BL[t as usize].looph = true } }
            else { BL[t as usize].preds = BL[t as usize].preds.saturating_add(if BL[b].swn > 0 { 2 } else { 1 }) }
        }
    }
    // Flag liveness to a fixpoint.
    ch = true;
    while ch {
        ch = false;
        for k in (0..nr).rev() {
            let b = ORD[k] as usize;
            let mut l = 0;
            if BL[b].swn > 0 { l = ALL } else {
                for q in 0..BL[b].ns as usize { l |= if BL[b].s[q] == NO { let e = BL[b].i1 as usize; if vol && e > BL[b].i0 as usize && away(&INS[e - 1]) { ALL } else { flive(BL[b].out[q]) } } else { BL[BL[b].s[q] as usize].live } }
            }
            for n in (BL[b].i0 as usize..BL[b].i1 as usize).rev() {
                let (u, d) = flags(&INS[n]);
                if l & ASK != 0 && d != 0 { l = if compares(&INS[n]) { ALL } else { l & ALL } }
                LIVE[n] = l & ALL;
                l = l & !d | u;
            }
            l &= ALL;
            if l != BL[b].live { BL[b].live = l; ch = true }
        }
    }
    Some(An { nb: nr, ni, vol, lo, hi })
}
unsafe fn dom(a: u16, mut b: u16) -> bool {
    loop { if a == b { return true } if b == 0 { return false } b = BL[b as usize].idom }
}

// ---- emission --------------------------------------------------------------------------------
const L_R: u32 = 2;
const FA: u32 = 10; const FB: u32 = 11; const FR: u32 = 12; const FK: u32 = 13;
const T0: u32 = 14; const TA: u32 = 15; const TB: u32 = 16; const TC: u32 = 17;
const Q0: u32 = 18; const Q1: u32 = 19; // i64
const F: u32 = 20; const FT: u32 = 28; const FU: u32 = 29; // f64
const X: u32 = 30; const XT: u32 = 38; // v128
const O_R: u32 = 0; const O_EIP: u32 = 32; const O_FK: u32 = 36; const O_DF: u32 = 52; const O_FS: u32 = 56;
const O_BUD: u32 = 60; const O_TOP: u32 = 64; const O_FCW: u32 = 68; const O_FSW: u32 = 72; const O_ST: u32 = 96; const O_SH: u32 = 160;
const O_MM: u32 = 224; const O_X: u32 = 288;
// imports
const I_STEP: u32 = 0; const I_LOOK: u32 = 1; const I_HLE: u32 = 2; const I_COND: u32 = 3; const I_COLD: u32 = 4; const I_STALE: u32 = 5; const NIMP: u32 = 6;

struct J {
    n: usize,
    rt: u8, rw: u8, ft: u8, fw: u8, xt: u8, xw: u8,
    fk: i32, // statically known lazy-flag kind or -1
    cmp: bool, // the last flags come from a comparison in this block
    top: u32, fpu: bool,
    lab: [u16; 1024], nl: usize,
    entry: u32,
}
static mut JJ: J = J { n: 0, rt: 0, rw: 0, ft: 0, fw: 0, xt: 0, xw: 0, fk: -1, cmp: false, top: 0, fpu: false, lab: [0; 1024], nl: 0, entry: 0 };
const LOOPBIT: u16 = 0x8000;
const NOLAB: u16 = 0x7fff;

impl J {
    #[inline] unsafe fn b(&mut self, v: u8) { if self.n < BUF { OUT[self.n] = v } self.n += 1 }
    unsafe fn u(&mut self, mut v: u32) { loop { let x = (v & 0x7f) as u8; v >>= 7; if v == 0 { self.b(x); return } self.b(x | 0x80) } }
    unsafe fn sl(&mut self, mut v: i64) { loop { let x = (v & 0x7f) as u8; v >>= 7; if v == 0 && x & 0x40 == 0 || v == -1 && x & 0x40 != 0 { self.b(x); return } self.b(x | 0x80) } }
    unsafe fn k(&mut self, v: u32) { self.b(0x41); self.sl(v as i32 as i64) }
    unsafe fn k64(&mut self, v: u64) { self.b(0x42); self.sl(v as i64) }
    unsafe fn kf(&mut self, v: f64) { self.b(0x44); for x in v.to_le_bytes() { self.b(x) } }
    unsafe fn get(&mut self, l: u32) { self.b(0x20); self.u(l) }
    unsafe fn put(&mut self, l: u32) { self.b(0x21); self.u(l) }
    unsafe fn tee(&mut self, l: u32) { self.b(0x22); self.u(l) }
    unsafe fn s(&mut self, op: u32) { self.b(0xfd); self.u(op) }
    /// guest memory access; address on the stack is already biased by -LOW
    unsafe fn m(&mut self, op: u8) { self.b(op); self.b(0); self.u(LOW) }
    unsafe fn ms(&mut self, op: u32) { self.s(op); self.b(0); self.u(LOW) }
    /// cpu field load/store
    unsafe fn cl(&mut self, off: u32) { self.k(0); self.b(0x28); self.b(2); self.u(&raw const C as u32 + off) }
    /// store local to a cpu field
    unsafe fn cs(&mut self, off: u32, l: u32) { self.k(0); self.get(l); self.csv(off) }
    unsafe fn csv(&mut self, off: u32) { self.b(0x36); self.b(2); self.u(&raw const C as u32 + off) }
    unsafe fn csk(&mut self, off: u32, v: u32) { self.k(0); self.k(v); self.csv(off) }
    unsafe fn call(&mut self, f: u32) { self.b(0x10); self.u(f) }
    unsafe fn if_(&mut self) { self.b(0x04); self.b(0x40); self.lab[self.nl] = NOLAB; self.nl += 1 }
    unsafe fn end(&mut self) { self.b(0x0b); self.nl -= 1 }
    unsafe fn ret(&mut self) { self.b(0x0f) }

    unsafe fn r(&mut self, n: u8) { self.rt |= 1 << n; self.get(L_R + n as u32) }
    unsafe fn w(&mut self, n: u8) { self.rt |= 1 << n; self.rw |= 1 << n; self.put(L_R + n as u32) }
    /// push register value, zero extended
    unsafe fn rz(&mut self, n: u8, sz: u32) {
        match sz {
            1 => { self.r(n & 3); if n >= 4 { self.k(8); self.b(0x76) } self.k(0xff); self.b(0x71) }
            2 => { self.r(n); self.k(0xffff); self.b(0x71) }
            _ => self.r(n),
        }
    }
    /// pop value into (sub)register
    unsafe fn wz(&mut self, n: u8, sz: u32) {
        match sz {
            1 => {
                let r = n & 3;
                self.k(0xff); self.b(0x71);
                if n >= 4 { self.k(8); self.b(0x74) }
                self.r(r); self.k(if n >= 4 { !0xff00 } else { !0xff }); self.b(0x71); self.b(0x72); self.w(r)
            }
            2 => { self.k(0xffff); self.b(0x71); self.r(n); self.k(!0xffff); self.b(0x71); self.b(0x72); self.w(n) }
            _ => self.w(n),
        }
    }
    /// push effective address (biased when `bias`)
    unsafe fn ea(&mut self, i: &Insn, bias: bool) {
        let d = if bias { i.disp.wrapping_sub(LOW) } else { i.disp };
        let mut any = false;
        if i.base != NONE { self.r(i.base); any = true }
        if i.idx != NONE { self.r(i.idx); if i.scale > 0 { self.k(i.scale as u32); self.b(0x74) } if any { self.b(0x6a) } any = true }
        if i.seg == 1 && bias { self.cl(O_FS); if any { self.b(0x6a) } any = true }
        if !any { self.k(d) } else if d != 0 { self.k(d); self.b(0x6a) }
    }
    unsafe fn ld(&mut self, sz: u32) { self.m(match sz { 1 => 0x2d, 2 => 0x2f, _ => 0x28 }) }
    unsafe fn stm(&mut self, sz: u32) { self.m(match sz { 1 => 0x3a, 2 => 0x3b, _ => 0x36 }) }
    unsafe fn rmz(&mut self, i: &Insn, sz: u32) { if i.isreg { self.rz(i.rm, sz) } else { self.ea(i, true); self.ld(sz) } }
    unsafe fn push(&mut self, l: u32) {
        self.r(4); self.k(4); self.b(0x6b); self.w(4);
        self.r(4); self.k(LOW); self.b(0x6b); self.get(l); self.stm(4)
    }
    unsafe fn pop(&mut self, l: u32) {
        self.r(4); self.k(LOW); self.b(0x6b); self.ld(4); self.put(l);
        self.r(4); self.k(4); self.b(0x6a); self.w(4)
    }

    // -- state spills
    unsafe fn flush(&mut self) {
        for n in 0..8 { if self.rw >> n & 1 != 0 { self.cs(O_R + 4 * n, L_R + n) } }
        for n in 0..8 { if self.fw >> n & 1 != 0 { self.k(0); self.get(F + n); self.b(0x39); self.b(3); self.u(&raw const C as u32 + O_ST + 8 * n) } }
        for n in 0..8 { if self.xw >> n & 1 != 0 { self.k(0); self.get(X + n); self.s(11); self.b(4); self.u(&raw const C as u32 + O_X + 16 * n) } }
        if self.fpu { self.csk(O_TOP, self.top) }
    }
    unsafe fn reload(&mut self) {
        for n in 0..8 { if self.rt >> n & 1 != 0 { self.cl(O_R + 4 * n); self.put(L_R + n) } }
        for n in 0..8 { if self.ft >> n & 1 != 0 { self.k(0); self.b(0x2b); self.b(3); self.u(&raw const C as u32 + O_ST + 8 * n); self.put(F + n) } }
        for n in 0..8 { if self.xt >> n & 1 != 0 { self.k(0); self.s(0); self.b(4); self.u(&raw const C as u32 + O_X + 16 * n); self.put(X + n) } }
    }
    unsafe fn flflush(&mut self) {
        if self.fk >= 0 { self.csk(O_FK, self.fk as u32) } else { self.cs(O_FK, FK) }
        let k = if self.fk >= 0 { self.fk as u32 & 15 } else { 99 };
        if !matches!(k, LOG | BITS) { self.cs(O_FK + 4, FA) }
        if !matches!(k, RAW | LOG) { self.cs(O_FK + 8, FB) }
        if k != RAW { self.cs(O_FK + 12, FR) }
    }
    unsafe fn flload(&mut self) {
        for (o, l) in [(0, FK), (4, FA), (8, FB), (12, FR)] { self.cl(O_FK + o); self.put(l) }
        self.fk = -1
    }
    unsafe fn syncfk(&mut self) { if self.fk >= 0 { self.k(self.fk as u32); self.put(FK) } }
    unsafe fn setfk(&mut self, k: u32) { self.fk = k as i32 }

    // -- flag primitives (push 0/1)
    unsafe fn bit(&mut self, l: u32, n: u32) { self.get(l); if n > 0 { self.k(n); self.b(0x76) } self.k(1); self.b(0x71) }
    unsafe fn cc(&mut self, n: u32) {
        if self.fk < 0 {
            self.k(n); for l in [FK, FA, FB, FR] { self.get(l) } self.call(I_COND); return;
        }
        let k = self.fk as u32 & 15;
        let c = n >> 1 & 7;
        if k == SUB && !matches!(c, 0 | 4 | 5) {
            // direct comparison
            let o = match n { 2 => 0x49, 3 => 0x4f, 4 => 0x46, 5 => 0x47, 6 => 0x4d, 7 => 0x4b, 12 => 0x48, 13 => 0x4e, 14 => 0x4c, _ => 0x4a };
            self.get(FA); self.get(FB); self.b(o); return;
        }
        if k == LOG {
            match n {
                0 | 2 => { self.k(0); return }
                1 | 3 => { self.k(1); return }
                4 | 6 => { self.get(FR); self.b(0x45); return }
                5 | 7 => { self.get(FR); self.k(0); self.b(0x47); return }
                8 | 12 => { self.get(FR); self.k(0); self.b(0x48); return }
                9 | 13 => { self.get(FR); self.k(0); self.b(0x4e); return }
                14 => { self.get(FR); self.k(0); self.b(0x4c); return }
                15 => { self.get(FR); self.k(0); self.b(0x4a); return }
                _ => {}
            }
        }
        match c {
            0 => self.of(), 1 => self.cf(), 2 => self.zf(),
            3 => { self.cf(); self.zf(); self.b(0x72) }
            4 => self.sf(), 5 => self.pf(),
            6 => { self.sf(); self.of(); self.b(0x73) }
            _ => { self.sf(); self.of(); self.b(0x73); self.zf(); self.b(0x72) }
        }
        if n & 1 != 0 { self.b(0x45) }
    }
    unsafe fn cf(&mut self) {
        if self.fk < 0 { return self.cc(2) }
        match self.fk as u32 & 15 {
            RAW => self.bit(FA, 0),
            ADD => { self.get(FR); self.get(FA); self.b(0x49) }
            SUB => { self.get(FA); self.get(FB); self.b(0x49) }
            LOG => self.k(0),
            ADC => { self.get(FA); self.get(FB); self.b(0x71); self.get(FA); self.get(FB); self.b(0x72); self.get(FR); self.k(!0); self.b(0x73); self.b(0x71); self.b(0x72); self.k(31); self.b(0x76) }
            SBB => { self.get(FA); self.k(!0); self.b(0x73); self.tee(TC); self.get(FB); self.b(0x71); self.get(TC); self.get(FB); self.b(0x72); self.get(FR); self.b(0x71); self.b(0x72); self.k(31); self.b(0x76) }
            _ => self.bit(FB, 0),
        }
    }
    unsafe fn of(&mut self) {
        match self.fk as u32 & 15 {
            RAW => self.bit(FA, 11),
            ADD | ADC => { self.get(FA); self.get(FR); self.b(0x73); self.get(FB); self.get(FR); self.b(0x73); self.b(0x71); self.k(31); self.b(0x76) }
            SUB | SBB => { self.get(FA); self.get(FB); self.b(0x73); self.get(FA); self.get(FR); self.b(0x73); self.b(0x71); self.k(31); self.b(0x76) }
            LOG => self.k(0),
            INC => { self.get(FR); self.k(0x8000_0000); self.b(0x46) }
            DEC => { self.get(FR); self.k(0x8000_0000u32.wrapping_sub(1 << (self.fk as u32 >> 4))); self.b(0x46) }
            _ => self.bit(FB, 11),
        }
    }
    unsafe fn zf(&mut self) { if self.fk as u32 & 15 == RAW { self.bit(FA, 6) } else { self.get(FR); self.b(0x45) } }
    unsafe fn sf(&mut self) { if self.fk as u32 & 15 == RAW { self.bit(FA, 7) } else { self.get(FR); self.k(31); self.b(0x76) } }
    unsafe fn pf(&mut self) {
        if self.fk as u32 & 15 == RAW { return self.bit(FA, 2) }
        self.get(FR); let s = self.fk as u32 >> 4; if s > 0 { self.k(s); self.b(0x76) }
        self.k(0xff); self.b(0x71); self.b(0x69); self.k(1); self.b(0x71); self.b(0x45)
    }

    /// stack: a b -> result (unless op==7). Updates lazy flags when live.
    unsafe fn alu(&mut self, op: u32, sz: u32, live: u16) {
        let sh = 32 - 8 * sz;
        let wop = [0x6a, 0x72, 0x6a, 0x6b, 0x71, 0x6b, 0x73, 0x6b][op as usize];
        if live == 0 && op != 2 && op != 3 {
            if op == 7 { self.b(0x1a); self.b(0x1a) } else { self.b(wop) }
            return;
        }
        if op == 2 || op == 3 { self.put(TB); self.put(TA); self.cf(); if sh > 0 { self.k(sh); self.b(0x74) } self.put(TC); self.get(TA); self.get(TB) }
        if sh > 0 { self.k(sh); self.b(0x74) }
        self.put(FB);
        if sh > 0 { self.k(sh); self.b(0x74) }
        self.tee(FA);
        self.get(FB);
        self.b(wop);
        if op == 2 || op == 3 { self.get(TC); self.b(wop) }
        self.put(FR);
        self.setfk(match op { 0 => ADD, 2 => ADC, 3 => SBB, 5 | 7 => SUB, _ => LOG } | sh << 4);
        if op != 7 { self.get(FR); if sh > 0 { self.k(sh); self.b(0x76) } }
    }
    unsafe fn incdec(&mut self, dec: bool, sz: u32, live: u16) {
        // stack: a -> r
        let sh = 32 - 8 * sz;
        let w = if dec { 0x6b } else { 0x6a };
        if live == 0 { self.k(1); self.b(w); return }
        self.put(TA);
        if live & 1 != 0 { self.cf(); self.put(FB) } else { self.k(0); self.put(FB) }
        self.get(TA); self.k(1); self.b(w); if sh > 0 { self.k(sh); self.b(0x74) }
        self.tee(FR); if sh > 0 { self.k(sh); self.b(0x76) }
        self.setfk(if dec { DEC } else { INC } | sh << 4);
    }

    // -- control transfer
    unsafe fn exit_to(&mut self, t: u32) {
        self.flush();
        if flive(t) != 0 { self.flflush() }
        // budget check keeps region-to-region loops preemptible
        self.budget(t);
        self.k(t); self.get(1);
        if !TAIL { self.k(1); self.b(0x6a) }
        self.k(lookup(t));
        if TAIL { self.b(0x13) } else { self.b(0x11) }
        self.u(0); self.b(0);
        if !TAIL { self.ret() }
    }
    /// all state already flushed: leave when the slice is over
    unsafe fn budget(&mut self, t: u32) {
        self.k(0); self.cl(O_BUD); self.k(1); self.b(0x6b); self.tee(TC); self.csv(O_BUD);
        self.get(TC); self.k(0); self.b(0x48); self.if_(); self.csk(O_EIP, t); self.k(0); self.ret(); self.end()
    }
    unsafe fn branch(&mut self, s: usize, t: u16, out: u32) {
        if t == NO { return self.exit_to(out) }
        let b = &BL[t as usize];
        let back = b.rpo <= BL[s].rpo;
        if back && !dom(t, s as u16) { return self.exit_to(b.ip) }
        if b.top >= 0 && b.top as u32 != self.top && self.fpu { return self.exit_to(b.ip) }
        BL[t as usize].top = self.top as i8;
        if back || b.preds > 1 {
            if b.live != 0 { self.syncfk() }
            if back {
                self.k(0); self.cl(O_BUD); self.k(1); self.b(0x6b); self.tee(TC); self.csv(O_BUD);
                self.get(TC); self.k(0); self.b(0x48); self.if_();
                self.flush(); if b.live != 0 { self.flflush() }
                self.csk(O_EIP, b.ip); self.k(0); self.ret(); self.end();
            }
            let want = if back { t | LOOPBIT } else { t };
            let mut d = 0;
            while self.lab[self.nl - 1 - d] != want { d += 1 }
            self.b(0x0c); self.u(d as u32);
        } else { if b.looph && b.live != 0 { self.syncfk() } self.tree(t as usize) }
    }
    unsafe fn tree(&mut self, x: usize) {
        if BL[x].looph { self.b(0x03); self.b(0x40); self.lab[self.nl] = x as u16 | LOOPBIT; self.nl += 1; self.fk = -1 }
        // merge children, highest RPO outermost
        let nr = ORDN;
        let lo = BL[x].rpo as usize + 1;
        let kid = |k: usize| { let y = ORD[k] as usize; y != x && BL[y].idom == x as u16 && BL[y].preds > 1 };
        for k in (lo..nr).rev() { if kid(k) { self.b(0x02); self.b(0x40); self.lab[self.nl] = ORD[k]; self.nl += 1 } }
        self.body(x);
        for k in lo..nr {
            if kid(k) {
                self.end();
                let y = ORD[k] as usize;
                self.fk = -1;
                self.top = if BL[y].top >= 0 { BL[y].top as u32 } else { self.top };
                self.tree(y)
            }
        }
        if BL[x].looph { self.end(); self.b(0x00) }
    }
    unsafe fn body(&mut self, x: usize) {
        let b = BL[x];
        self.cmp = false;
        for n in b.i0 as usize..b.i1 as usize {
            let i = INS[n];
            let live = LIVE[n];
            if is_end(&i) { return self.term(x, &i, live) }
            if !self.insn(&i, live) { self.fallback(&i, live) }
            if compares(&i) { self.cmp = true } else if self.cmp && flags(&i).1 != 0 { self.cmp = false }
        }
        self.branch(x, b.s[0], b.out[0])
    }
    unsafe fn fallback(&mut self, i: &Insn, live: u16) {
        let (u, d) = flags(i);
        let fl = u | d != 0 || (matches!(i.op, 0xa6 | 0xa7 | 0xae | 0xaf | 0xc0 | 0xc1 | 0xd0..=0xd3 | 0x1a4 | 0x1a5 | 0x1ac | 0x1ad));
        self.flush();
        if fl && (u != 0 || d != ALL && live != 0) { self.flflush() }
        self.k(i.ip); self.call(I_STEP);
        if (0xd8..=0xdf).contains(&i.op) { self.top = (self.top as i32 + fdelta(i) & 7) as u32 }
        self.reload();
        if fl && live != 0 { self.flload() }
    }
    /// after a guest/API call returned; value on stack
    unsafe fn after(&mut self, next: u32, live: u16) {
        self.tee(TC); self.k(next); self.b(0x47); self.if_(); self.get(TC); self.ret(); self.end();
        if self.fpu {
            let p = prof(next);
            self.top = if p[0] == next { p[1] >> 24 & 7 } else { self.top };
            self.cl(O_TOP); self.k(self.top); self.b(0x47); self.if_(); self.k(next); self.ret(); self.end();
        }
        self.reload();
        if live != 0 { self.flload() }
    }
    unsafe fn pushk(&mut self, v: u32) {
        self.r(4); self.k(4); self.b(0x6b); self.w(4);
        self.r(4); self.k(LOW); self.b(0x6b); self.k(v); self.stm(4)
    }
    /// target eip in TB, everything flushed: dispatch through the hash table
    unsafe fn dispatch(&mut self, tail: bool) {
        self.get(TB); self.get(1); if !tail { self.k(1); self.b(0x6a) }
        // slot = HT[hash].tag == TB ? HT[hash].slot : lookup(TB)
        self.get(TB); self.get(TB); self.k(15); self.b(0x76); self.b(0x73); self.k(HN as u32 - 1); self.b(0x71); self.k(3); self.b(0x74); self.tee(TC);
        self.b(0x28); self.b(2); self.u(&raw const HT as u32);
        self.get(TB); self.b(0x46);
        self.b(0x04); self.b(0x7f);
        self.get(TC); self.b(0x28); self.b(2); self.u(&raw const HT as u32 + 4);
        self.b(0x05); self.get(TB); self.call(I_LOOK); self.b(0x0b);
        if tail && TAIL { self.b(0x13) } else { self.b(0x11) }
        self.u(0); self.b(0);
        if tail && !TAIL { self.ret() }
    }
    /// API thunk currently referenced by an absolute-memory call/jump, or 0
    unsafe fn api(&self, i: &Insn) -> u32 {
        if i.isreg || i.base != NONE || i.idx != NONE || i.seg != 0 || !codeok(i.disp) { return 0 }
        let a = r32(i.disp);
        if a >= HLE_LO && a < HLE_HI { a } else { 0 }
    }
    unsafe fn depthchk(&mut self) {
        self.get(1); self.k(LIMIT); self.b(0x4b); self.if_();
        self.cs(O_EIP, TB); self.k(0); self.ret(); self.end()
    }
    unsafe fn term(&mut self, x: usize, i: &Insn, _live: u16) {
        let b = BL[x];
        match i.op {
            0xe0..=0xe3 => {
                if i.op != 0xe3 { self.r(1); self.k(1); self.b(0x6b); self.w(1) }
                self.r(1);
                if i.op == 0xe3 { self.b(0x45) } else { self.k(0); self.b(0x47); if i.op < 0xe2 { self.cc(if i.op == 0xe1 { 4 } else { 5 }); self.b(0x71) } }
                self.jcc(x, &b)
            }
            0x70..=0x7f | 0x180..=0x18f => { self.cc(i.op as u32 & 15); self.jcc(x, &b) }
            0xe9 | 0xeb => self.branch(x, b.s[0], b.out[0]),
            0xc2 | 0xc3 => {
                self.pop(TB);
                if i.op == 0xc2 && i.imm != 0 { self.r(4); self.k(i.imm); self.b(0x6a); self.w(4) }
                self.flush(); self.flflush();
                self.get(TB); self.ret()
            }
            0xff if i.reg == 4 => {
                if b.swn > 0 {
                    // default: generic dispatch
                    self.b(0x02); self.b(0x40); self.lab[self.nl] = NOLAB; self.nl += 1;
                    let mut lv = 0;
                    for q in 0..b.swn as usize { let t = SW[b.sw0 as usize + q] as usize; lv |= BL[t].live;
                        if BL[t].top < 0 { BL[t].top = self.top as i8 } }
                    if lv != 0 { self.syncfk() }
                    let mut ok = true;
                    for q in 0..b.swn as usize { let t = SW[b.sw0 as usize + q] as usize; if BL[t].top as u32 != self.top || BL[t].rpo <= BL[x].rpo { ok = false } }
                    if ok {
                        self.r(i.idx);
                        self.b(0x0e); self.u(b.swn as u32);
                        for q in 0..b.swn as usize { let t = SW[b.sw0 as usize + q]; let mut d = 0; while self.lab[self.nl - 1 - d] != t { d += 1 } self.u(d as u32) }
                        self.u(0);
                    }
                    self.end();
                }
                self.rmz(i, 4); self.put(TB);
                self.flush();
                let api = self.api(i);
                if api != 0 { self.get(TB); self.k(api); self.b(0x46); self.if_(); self.k(api); self.call(I_HLE); self.ret(); self.end() }
                self.flflush();
                self.k(0); self.cl(O_BUD); self.k(1); self.b(0x6b); self.tee(TC); self.csv(O_BUD);
                self.get(TC); self.k(0); self.b(0x48); self.if_(); self.cs(O_EIP, TB); self.k(0); self.ret(); self.end();
                self.dispatch(true)
            }
            _ => { self.flush(); self.flflush(); self.csk(O_EIP, i.ip); self.k(i.ip); self.call(I_STEP); self.cl(O_EIP); self.ret() }
        }
    }
    unsafe fn jcc(&mut self, x: usize, b: &Block) {
        let (fk, top) = (self.fk, self.top);
        self.if_(); self.branch(x, b.s[0], b.out[0]); self.end();
        self.fk = fk; self.top = top;
        self.branch(x, b.s[1], b.out[1])
    }

    // -- x87 helpers
    unsafe fn fr(&mut self, n: u32) { let p = (self.top + n) & 7; self.ft |= 1 << p; self.fpu = true; self.get(F + p) }
    unsafe fn fw_(&mut self, n: u32) { let p = (self.top + n) & 7; self.ft |= 1 << p; self.fw |= 1 << p; self.fpu = true; self.put(F + p) }
    unsafe fn fpush(&mut self) { self.top = (self.top + 7) & 7; self.fw_(0) }
    unsafe fn fpop(&mut self) { self.fpu = true; self.top = (self.top + 1) & 7 }
    /// stack: a b -> compare; to fsw (or eflags)
    unsafe fn fcmp(&mut self, ef: bool) {
        self.put(FU); self.put(FT);
        let (lt, eq, un) = if ef { (1, 0x40, 0x45) } else { (0x100, 0x4000, 0x4500) };
        if !ef { self.k(0) }
        self.k(lt); self.k(eq);
        self.k(0); self.k(un);
        self.get(FT); self.get(FU); self.b(0x64); self.b(0x1b);
        self.get(FT); self.get(FU); self.b(0x61); self.b(0x1b);
        self.get(FT); self.get(FU); self.b(0x63); self.b(0x1b);
        if ef { self.put(FA); self.setfk(RAW) } else { self.csv(O_FSW) }
    }
    unsafe fn farith(&mut self, op: u8) {
        // stack: a b
        match op { 0 => self.b(0xa0), 1 => self.b(0xa2), 4 => self.b(0xa1), 6 => self.b(0xa3),
            _ => { self.put(FT); self.put(FU); self.get(FT); self.get(FU); self.b(if op == 5 { 0xa1 } else { 0xa3 }) } }
    }
    unsafe fn fround(&mut self) {
        self.put(FT);
        self.get(FT); self.b(0x9e); self.get(FT); self.b(0x9d);
        self.get(FT); self.b(0x9b); self.get(FT); self.b(0x9c);
        self.cl(O_FCW); self.k(0x800); self.b(0x71); self.b(0x1b); // (ceil, floor) by bit11 -> note order below
        self.put(FU);
        // stack: nearest trunc ; FU = bit11 ? ceil : floor
        self.put(FT); // trunc
        self.get(FU); // stack: nearest, updown
        self.cl(O_FCW); self.k(0xc00); self.b(0x71); self.b(0x45); self.b(0x1b);
        self.put(FU);
        self.get(FT); self.get(FU); self.cl(O_FCW); self.k(0xc00); self.b(0x71); self.k(0xc00); self.b(0x46); self.b(0x1b);
    }
    unsafe fn fpu(&mut self, i: &Insn) -> bool {
        let op = i.op as u32 & 7;
        let r = i.reg;
        if !i.isreg {
            match (op, r) {
                (0 | 2 | 4 | 6, _) => {
                    self.fr(0);
                    self.ea(i, true);
                    match op { 0 => { self.m(0x2a); self.b(0xbb) } 2 => { self.m(0x28); self.b(0xb7) } 4 => self.m(0x2b), _ => { self.m(0x2e); self.b(0xb7) } }
                    if r == 2 || r == 3 { self.fcmp(false); if r == 3 { self.fpop() } } else { self.farith(r); self.fw_(0) }
                }
                (1, 0) => { self.ea(i, true); self.m(0x2a); self.b(0xbb); self.fpush() }
                (5, 0) => { self.ea(i, true); self.m(0x2b); self.fpush() }
                (3, 0) => { self.ea(i, true); self.m(0x28); self.b(0xb7); self.fpush() }
                (7, 0) => { self.ea(i, true); self.m(0x2e); self.b(0xb7); self.fpush() }
                (7, 5) => { self.ea(i, true); self.m(0x29); self.tee(Q0); self.b(0xb9); self.fpush();
                    self.k(0); self.get(Q0); self.b(0x37); self.b(3); self.u(&raw const C as u32 + O_SH + 8 * self.top) }
                (1, 2 | 3) => { self.ea(i, true); self.fr(0); self.b(0xb6); self.m(0x38); if r == 3 { self.fpop() } }
                (5, 2 | 3) => { self.ea(i, true); self.fr(0); self.m(0x39); if r == 3 { self.fpop() } }
                (3, 2 | 3) => {
                    self.ea(i, true); self.put(T0); self.fr(0); self.fround(); self.tee(FT);
                    self.b(0xfc); self.u(2); self.k(0x8000_0000);
                    self.get(FT); self.b(0x99); self.kf(2147483648.0); self.b(0x63); self.b(0x1b); self.put(TA);
                    self.get(T0); self.get(TA); self.stm(4); if r == 3 { self.fpop() }
                }
                (7, 7) => {
                    self.ea(i, true); self.put(T0); self.fr(0); self.fround(); self.tee(FT);
                    self.b(0xfc); self.u(6); self.k64(1 << 63);
                    self.get(FT); self.b(0x99); self.kf(9223372036854775808.0); self.b(0x63); self.b(0x1b); self.put(Q0);
                    self.k(0); self.b(0x29); self.b(3); self.u(&raw const C as u32 + O_SH + 8 * self.top); self.put(Q1);
                    self.get(T0);
                    self.get(Q1); self.get(Q0); self.get(Q1); self.b(0xb9); self.fr(0); self.b(0x61); self.b(0x1b);
                    self.m(0x37); self.fpop()
                }
                (1, 5) => { self.k(0); self.ea(i, true); self.ld(2); self.csv(O_FCW) }
                (1, 7) => { self.ea(i, true); self.cl(O_FCW); self.stm(2) }
                (5, 7) => { self.fpu = true; self.ea(i, true); self.cl(O_FSW); self.k(self.top << 11); self.b(0x72); self.stm(2) }
                _ => return false,
            }
            return true;
        }
        let n = i.rm as u32;
        match (op, r) {
            (0, 2 | 3) => { self.fr(0); self.fr(n); self.fcmp(false); if r == 3 { self.fpop() } }
            (0, _) => { self.fr(0); self.fr(n); self.farith(r); self.fw_(0) }
            (4 | 6, 0 | 1 | 4..=7) => { self.fr(n); self.fr(0); self.farith(if r >= 4 { r ^ 1 } else { r }); self.fw_(n); if op == 6 { self.fpop() } }
            (6, 3) => { self.fr(0); self.fr(1); self.fcmp(false); self.fpop(); self.fpop() }
            (1, 0) => { self.fr(n); self.fpush() }
            (1, 1) => { self.fr(n); self.fr(0); self.fw_(n); self.fw_(0) }
            (1, 2) => {}
            (1, 4) if n == 0 => { self.fr(0); self.b(0x9a); self.fw_(0) }
            (1, 4) if n == 1 => { self.fr(0); self.b(0x99); self.fw_(0) }
            (1, 4) if n == 4 => { self.fr(0); self.kf(0.0); self.fcmp(false) }
            (1, 5) if n == 0 => { self.kf(1.0); self.fpush() }
            (1, 5) if n == 6 => { self.kf(0.0); self.fpush() }
            (1, 7) if n == 2 => { self.fr(0); self.b(0x9f); self.fw_(0) }
            (1, 7) if n == 4 => { self.fr(0); self.fround(); self.fw_(0) }
            (5, 0) => {}
            (5, 2 | 3) => { self.fr(0); self.fw_(n); if r == 3 { self.fpop() } }
            (5, 4 | 5) => { self.fr(0); self.fr(n); self.fcmp(false); if r == 5 { self.fpop() } }
            (2, 5) if n == 1 => { self.fr(0); self.fr(1); self.fcmp(false); self.fpop(); self.fpop() }
            (3 | 7, 5 | 6) => { self.fr(0); self.fr(n); self.fcmp(true); if op == 7 { self.fpop() } }
            (7, 4) if n == 0 => { self.fpu = true; self.cl(O_FSW); self.k(self.top << 11); self.b(0x72); self.wz(0, 2) }
            _ => return false,
        }
        true
    }

    // -- SSE / MMX
    unsafe fn xr(&mut self, n: u8) { self.xt |= 1 << n; self.get(X + n as u32) }
    unsafe fn xw_(&mut self, n: u8) { self.xt |= 1 << n; self.xw |= 1 << n; self.put(X + n as u32) }
    unsafe fn mmr(&mut self, n: u8) { self.k(0); self.s(0x5d); self.b(3); self.u(&raw const C as u32 + O_MM + 8 * n as u32) }
    unsafe fn mmw(&mut self, n: u8) { self.put(XT); self.k(0); self.get(XT); self.s(0x5b); self.b(3); self.u(&raw const C as u32 + O_MM + 8 * n as u32); self.b(0) }
    unsafe fn xsrc(&mut self, i: &Insn, n: u32) {
        if i.isreg { self.xr(i.rm) } else { self.ea(i, true); self.ms(match n { 4 => 0x5c, 8 => 0x5d, _ => 0 }) }
    }
    unsafe fn fsrc(&mut self, i: &Insn, dbl: bool) {
        if i.isreg { self.xr(i.rm); self.s(if dbl { 33 } else { 31 }); self.b(0) } else { self.ea(i, true); self.m(if dbl { 0x2b } else { 0x2a }) }
    }
    unsafe fn sse(&mut self, i: &Insn) -> bool {
        let op = i.op as u32 & 0xff;
        let p = if i.rep == 0xf3 { 2 } else if i.rep == 0xf2 { 3 } else if i.o16 { 1 } else { 0 };
        let (d, m) = (i.reg, i.rm);
        let dbl = p & 1 == 1;
        match op {
            0x10 | 0x28 | 0x6f if !(op == 0x6f && p == 0) => {
                if op == 0x10 && p >= 2 {
                    if i.isreg { self.xr(d); self.fsrc(i, dbl); self.s(if dbl { 34 } else { 32 }); self.b(0) } else { self.xsrc(i, if dbl { 8 } else { 4 }) }
                } else { self.xsrc(i, 16) }
                self.xw_(d)
            }
            0x11 | 0x29 | 0x7f | 0xe7 | 0x2b if !((op == 0x7f || op == 0xe7) && p == 0) && !(op == 0x7f && p == 3) => {
                let sc = op == 0x11 && p >= 2;
                if i.isreg {
                    if sc { self.xr(m); self.xr(d); self.s(if dbl { 33 } else { 31 }); self.b(0); self.s(if dbl { 34 } else { 32 }); self.b(0) } else { self.xr(d) }
                    self.xw_(m)
                } else { self.ea(i, true); self.xr(d);
                    if sc { self.s(if dbl { 33 } else { 31 }); self.b(0); self.m(if dbl { 0x39 } else { 0x38 }) } else { self.ms(11) } }
            }
            0x58 | 0x59 | 0x5c | 0x5e | 0x51 if p >= 2 => {
                self.xr(d);
                if op != 0x51 { self.xr(d); self.s(if dbl { 33 } else { 31 }); self.b(0) }
                self.fsrc(i, dbl);
                let o = match op { 0x58 => 0x92, 0x5c => 0x93, 0x59 => 0x94, 0x5e => 0x95, _ => 0x91 };
                self.b(if dbl { o + 14 } else { o });
                self.s(if dbl { 34 } else { 32 }); self.b(0); self.xw_(d)
            }
            0x58 | 0x59 | 0x5c | 0x5e | 0x51 | 0x5d | 0x5f => {
                let o = match op { 0x58 => 228, 0x5c => 229, 0x59 => 230, 0x5e => 231, 0x51 => 227, 0x5d => 234, _ => 235 } + if dbl { 12 } else { 0 };
                let sc = p >= 2;
                if sc { self.xr(d) }
                self.xsrc(i, match p { 2 => 4, 3 => 8, _ => 16 });
                if op == 0x5d || op == 0x5f { self.xr(d) }
                else if op != 0x51 { self.put(XT); self.xr(d); self.get(XT) }
                self.s(o);
                if sc { self.s(if dbl { 33 } else { 31 }); self.b(0); self.s(if dbl { 34 } else { 32 }); self.b(0) }
                self.xw_(d)
            }
            0x54..=0x57 => {
                if op == 0x55 { self.xsrc(i, 16); self.xr(d) } else { self.xr(d); self.xsrc(i, 16) }
                self.s(match op { 0x54 => 78, 0x55 => 79, 0x56 => 80, _ => 81 }); self.xw_(d)
            }
            0x2a if p >= 2 => { self.xr(d); self.rmz(i, 4); self.b(if dbl { 0xb7 } else { 0xb2 }); self.s(if dbl { 34 } else { 32 }); self.b(0); self.xw_(d) }
            0x2c if p >= 2 => {
                self.fsrc(i, dbl); if !dbl { self.b(0xbb) } self.b(0x9d); self.tee(FT); self.b(0xfc); self.u(2); self.k(0x8000_0000);
                self.get(FT); self.b(0x99); self.kf(2147483648.0); self.b(0x63); self.b(0x1b); self.w(d)
            }
            0x2e | 0x2f => { self.xr(d); self.s(if dbl { 33 } else { 31 }); self.b(0); if !dbl { self.b(0xbb) } self.fsrc(i, dbl); if !dbl { self.b(0xbb) } self.fcmp(true) }
            0x5a if p >= 2 => { self.xr(d); if dbl { self.fsrc(i, true); self.b(0xb6); self.s(32) } else { self.fsrc(i, false); self.b(0xbb); self.s(34) } self.b(0); self.xw_(d) }
            0x6e if p == 1 => { self.rmz(i, 4); self.b(0xad); self.s(18); self.k64(0); self.s(0x1e); self.b(1); self.xw_(d) }
            0x7e if p == 1 => { if i.isreg { self.xr(d); self.s(27); self.b(0); self.w(m) } else { self.ea(i, true); self.xr(d); self.s(27); self.b(0); self.stm(4) } }
            0x7e if p == 2 && !i.isreg => { self.xsrc(i, 8); self.xw_(d) }
            0xd6 if p == 1 && !i.isreg => { self.ea(i, true); self.xr(d); self.ms(0x5b); self.b(0) }
            0x6f => { if i.isreg { self.mmr(m) } else { self.ea(i, true); self.ms(0x5d) } self.mmw(d) }
            0x7f | 0xe7 => { if i.isreg { self.mmr(d); self.mmw(m) } else { self.ea(i, true); self.mmr(d); self.ms(0x5b); self.b(0) } }
            0x6e => { self.k(0); self.rmz(i, 4); self.b(0xad); self.b(0x37); self.b(3); self.u(&raw const C as u32 + O_MM + 8 * d as u32) }
            0x7e if p == 0 => { if !i.isreg { self.ea(i, true) } self.cl(O_MM + 8 * d as u32); if i.isreg { self.w(m) } else { self.stm(4) } }
            0x77 => {}
            _ => {
                if p >= 2 { return false }
                let x = p == 1;
                let o = match op {
                    0x64 => 39, 0x65 => 49, 0x66 => 59, 0x74 => 35, 0x75 => 45, 0x76 => 55,
                    0xd4 => 206, 0xd5 => 149, 0xd8 => 115, 0xd9 => 147, 0xda => 119, 0xdb => 78, 0xdc => 112, 0xdd => 144, 0xde => 121, 0xdf => 79,
                    0xe0 => 123, 0xe3 => 155, 0xe8 => 114, 0xe9 => 146, 0xea => 150, 0xeb => 80, 0xec => 111, 0xed => 143, 0xee => 152, 0xef => 81,
                    0xf5 => 186, 0xf8 => 113, 0xf9 => 145, 0xfa => 177, 0xfb => 209, 0xfc => 110, 0xfd => 142, 0xfe => 174,
                    0x60 | 0x61 | 0x62 | 0x6c | 0x6d => 13, 0x14 if true => 13,
                    0x63 if x => 101, 0x67 if x => 102, 0x6b if x => 133,
                    _ => return false,
                };
                let ps = op == 0x14; // unpcklps/pd always xmm
                let xm = x || ps;
                let src = |j: &mut J| if xm { j.xsrc(i, 16) } else if i.isreg { j.mmr(m) } else if o == 13 { j.ea(i, true); j.ms(0x5c) } else { j.ea(i, true); j.ms(0x5d) };
                if op == 0xdf { src(self); if xm { self.xr(d) } else { self.mmr(d) } }
                else { if xm { self.xr(d) } else { self.mmr(d) } src(self) }
                self.s(o);
                if o == 13 {
                    let w = match op { 0x60 => 1, 0x61 => 2, 0x62 => 4, 0x14 if !x => 4, _ => 8 };
                    let hi = if op == 0x6d { 8 } else { 0 };
                    for k in 0..16u8 { let e = k / w; self.b(hi + (e / 2) * w + k % w + if e & 1 == 1 { 16 } else { 0 }) }
                }
                if xm { self.xw_(d) } else { self.mmw(d) }
            }
        }
        true
    }

    /// Emit one non-terminator. Returns false (emitting nothing) when unsupported.
    unsafe fn insn(&mut self, i: &Insn, live: u16) -> bool {
        if i.a16 || i.seg == 2 { return false }
        let op = i.op as u32;
        let zs = if i.o16 { 2 } else { 4 };
        let sz = if op & 1 == 0 { 1 } else { zs };
        // read-modify-write scaffold
        macro_rules! rmw { ($s:expr, $body:block) => {{
            if i.isreg { self.rz(i.rm, $s); $body self.wz(i.rm, $s) }
            else { self.ea(i, true); self.tee(T0); self.get(T0); self.ld($s); $body self.stm($s) }
        }} }
        match op {
            0..=0x3f if op & 7 < 6 => {
                let o = op >> 3;
                // xor/sub r,r idiom
                match op & 7 {
                    0 | 1 => if o == 7 { self.rmz(i, sz); self.rz(i.reg, sz); self.alu(7, sz, live) } else { rmw!(sz, { self.rz(i.reg, sz); self.alu(o, sz, live) }) },
                    2 | 3 => { self.rz(i.reg, sz); self.rmz(i, sz); self.alu(o, sz, live); if o != 7 { self.wz(i.reg, sz) } }
                    _ => { self.rz(0, sz); self.k(i.imm); self.alu(o, sz, live); if o != 7 { self.wz(0, sz) } }
                }
            }
            0x40..=0x4f => { let n = (op & 7) as u8; self.rz(n, zs); self.incdec(op & 8 != 0, zs, live); self.wz(n, zs) }
            0x50..=0x57 if !i.o16 => { self.r((op & 7) as u8); self.put(TA); self.push(TA) }
            0x58..=0x5f if !i.o16 => { self.pop(TA); self.get(TA); self.w((op & 7) as u8) }
            0x68 | 0x6a if !i.o16 => self.pushk(i.imm),
            0x69 | 0x6b | 0x1af => {
                let k = 32 - 8 * zs;
                macro_rules! ab { () => { self.rmz(i, zs); if k > 0 { self.b(0xc1) } if op == 0x1af { self.rz(i.reg, zs); if k > 0 { self.b(0xc1) } } else { self.k(((i.imm << k) as i32 >> k) as u32) } } }
                if live == 0 { ab!(); self.b(0x6c); self.wz(i.reg, zs) } else {
                    ab!(); self.put(TB); self.b(0xac); self.get(TB); self.b(0xac); self.b(0x7e); self.put(Q0);
                    self.get(Q0); self.b(0xa7); if k > 0 { self.k(k); self.b(0x74) } self.put(FR);
                    self.get(Q0); if k > 0 { self.b(0xc3) } else { self.b(0xc4) } self.get(Q0); self.b(0x52); self.k(0x801); self.b(0x6c); self.put(FB);
                    self.setfk(BITS | k << 4); self.get(FR); if k > 0 { self.k(k); self.b(0x76) } self.wz(i.reg, zs)
                }
            }
            0x80..=0x83 => { let o = i.reg as u32; let im = if sz == 1 { i.imm & 0xff } else if sz == 2 { i.imm & 0xffff } else { i.imm };
                if o == 7 { self.rmz(i, sz); self.k(im); self.alu(7, sz, live) } else { rmw!(sz, { self.k(im); self.alu(o, sz, live) }) } }
            0x84 | 0x85 | 0xa8 | 0xa9 => {
                if op < 0xa0 { self.rmz(i, sz); self.rz(i.reg, sz) } else { self.rz(0, sz); self.k(i.imm) }
                self.b(0x71); if live == 0 { self.b(0x1a) } else { let sh = 32 - 8 * sz; if sh > 0 { self.k(sh); self.b(0x74) } self.put(FR); self.setfk(LOG | sh << 4) }
            }
            0x86 | 0x87 => {
                self.rz(i.reg, sz); self.put(TA);
                if i.isreg { self.rz(i.rm, sz); self.put(TB); self.get(TA); self.wz(i.rm, sz) }
                else { self.ea(i, true); self.tee(T0); self.ld(sz); self.put(TB); self.get(T0); self.get(TA); self.stm(sz) }
                self.get(TB); self.wz(i.reg, sz)
            }
            0x88 | 0x89 => if i.isreg { self.rz(i.reg, sz); self.wz(i.rm, sz) } else { self.ea(i, true); if sz == 1 && i.reg >= 4 { self.rz(i.reg, 1) } else { self.r(if sz == 1 { i.reg & 3 } else { i.reg }) } self.stm(sz) },
            0x8a | 0x8b => { self.rmz(i, sz); self.wz(i.reg, sz) }
            0x8d => { self.ea(i, false); self.wz(i.reg, zs) }
            0x90 => {}
            0x91..=0x97 if !i.o16 => { let n = (op & 7) as u8; self.r(0); self.r(n); self.w(0); self.w(n) }
            0x98 => { self.r(0); self.b(if i.o16 { 0xc0 } else { 0xc1 }); self.wz(0, zs) }
            0x99 if !i.o16 => { self.r(0); self.k(31); self.b(0x75); self.w(2) }
            0x9b | 0xdbe2 => {}
            0x9e => { self.rz(4, 1); self.k(0xd5); self.b(0x71); if live & 0x800 != 0 { self.cc(0); self.k(11); self.b(0x74); self.b(0x72) } self.put(FA); self.setfk(RAW) }
            0xa0 | 0xa1 => { self.ea(i, true); self.ld(sz); self.wz(0, sz) }
            0xa2 | 0xa3 => { self.ea(i, true); self.r(0); self.stm(sz) }
            0xa4 | 0xa5 | 0xaa..=0xad if i.rep == 0 && i.seg == 0 => {
                let (s, d) = (op & 0xfe != 0xaa, op & 0xfe != 0xac);
                if d { self.r(7); self.k(LOW); self.b(0x6b) }
                if s { self.r(6); self.k(LOW); self.b(0x6b); self.ld(sz) } else { self.rz(0, sz) }
                if d { self.stm(sz) } else { self.wz(0, sz) }
                self.cl(O_DF); if sz > 1 { self.k(sz / 2); self.b(0x74) } self.put(TC);
                if d { self.r(7); self.get(TC); self.b(0x6a); self.w(7) }
                if s { self.r(6); self.get(TC); self.b(0x6a); self.w(6) }
            }
            0xb0..=0xb7 => { self.k(i.imm); self.wz((op & 7) as u8, 1) }
            0xb8..=0xbf => { self.k(i.imm); self.wz((op & 7) as u8, zs) }
            0xc6 | 0xc7 => if i.isreg { self.k(i.imm); self.wz(i.rm, sz) } else { self.ea(i, true); self.k(i.imm); self.stm(sz) },
            0xc0 | 0xc1 | 0xd0..=0xd3 => return self.shift(i, sz, live),
            0xc9 => { self.r(5); self.w(4); self.pop(TA); self.get(TA); self.w(5) }
            0xe8 if i.imm == i.next => self.pushk(i.next),
            0xe8 => {
                self.pushk(i.next); self.flush();
                if flive(i.imm) != 0 { self.flflush() }
                self.k(i.imm); self.put(TB); self.depthchk();
                self.k(i.imm); self.get(1); self.k(1); self.b(0x6a); self.k(lookup(i.imm)); self.b(0x11); self.u(0); self.b(0);
                self.after(i.next, live)
            }
            0xff if i.reg == 2 => {
                self.rmz(i, 4); self.put(TB);
                self.pushk(i.next); self.flush();
                if self.cmp { self.flflush() }
                // import thunks are resolved at compile time and guarded
                let api = self.api(i);
                if api != 0 {
                    self.get(TB); self.k(api); self.b(0x46); self.b(0x04); self.b(0x7f);
                    self.lab[self.nl] = NOLAB; self.nl += 1;
                    self.k(api); self.call(I_HLE);
                    self.b(0x05);
                    self.depthchk(); self.dispatch(false);
                    self.end();
                } else { self.depthchk(); self.dispatch(false) }
                self.after(i.next, live)
            }
            0xff if i.reg == 6 && !i.o16 => { self.rmz(i, 4); self.put(TA); self.push(TA) }
            0xfe | 0xff if i.reg < 2 => rmw!(sz, { self.incdec(i.reg == 1, sz, live) }),
            0xf6 | 0xf7 => match i.reg {
                0 | 1 => { self.rmz(i, sz); self.k(i.imm); self.b(0x71); if live == 0 { self.b(0x1a) } else { let sh = 32 - 8 * sz; if sh > 0 { self.k(sh); self.b(0x74) } self.put(FR); self.setfk(LOG | sh << 4) } }
                2 => rmw!(sz, { self.k(!0); self.b(0x73) }),
                3 => rmw!(sz, { self.put(TA); self.k(0); self.get(TA); self.alu(5, sz, live) }),
                4 | 5 if sz == 4 => {
                    let e = if i.reg == 4 { 0xad } else { 0xac };
                    self.r(0); self.b(e); self.rmz(i, 4); self.b(e); self.b(0x7e); self.put(Q0);
                    self.get(Q0); self.b(0xa7); self.w(0); self.get(Q0); self.k64(32); self.b(0x88); self.b(0xa7); self.w(2);
                    if live != 0 { self.r(0); self.put(FR);
                        if i.reg == 4 { self.r(2); self.k(0); self.b(0x47) } else { self.r(2); self.r(0); self.k(31); self.b(0x75); self.b(0x47) }
                        self.k(0x801); self.b(0x6c); self.put(FB); self.setfk(BITS) }
                }
                6 | 7 if sz == 4 => {
                    self.rmz(i, 4); self.put(TB);
                    if i.reg == 6 { self.get(TB); self.r(2); self.b(0x4b); } // divisor > edx
                    else { self.r(2); self.r(0); self.k(31); self.b(0x75); self.b(0x46); self.get(TB); self.k(1); self.b(0x6a); self.k(1); self.b(0x4b); self.b(0x71) }
                    // conservatively mark both registers before branching
                    self.rt |= 5; self.rw |= 5;
                    self.if_();
                    if i.reg == 6 {
                        self.r(0); self.b(0xad); self.r(2); self.b(0xad); self.k64(32); self.b(0x86); self.b(0x84); self.tee(Q0);
                        self.get(TB); self.b(0xad); self.b(0x80); self.put(Q1);
                        self.get(Q0); self.get(Q1); self.get(TB); self.b(0xad); self.b(0x7e); self.b(0x7d); self.b(0xa7); self.w(2);
                        self.get(Q1); self.b(0xa7); self.w(0)
                    } else { self.r(0); self.get(TB); self.b(0x6f); self.w(2); self.r(0); self.get(TB); self.b(0x6d); self.w(0) }
                    self.b(0x05);
                    self.flush(); self.k(i.ip); self.call(I_STEP); self.reload();
                    self.end()
                }
                _ => return false,
            },
            0x140..=0x14f => { self.rmz(i, zs); self.rz(i.reg, zs); self.cc(op & 15); self.b(0x1b); self.wz(i.reg, zs) }
            0x190..=0x19f => if i.isreg { self.cc(op & 15); self.wz(i.rm, 1) } else { self.ea(i, true); self.cc(op & 15); self.stm(1) },
            0x1b6 | 0x1b7 => { self.rmz(i, sz.min(2)); self.wz(i.reg, zs) }
            0x1be | 0x1bf => { self.rmz(i, 1 + (op & 1)); self.b(0xc0 + (op & 1) as u8); self.wz(i.reg, zs) }
            0x1a4 | 0x1ac if live == 0 && zs == 4 && i.imm & 31 != 0 => { let n = i.imm & 31; let l = op == 0x1a4;
                rmw!(4, { self.k(n); self.b(if l { 0x74 } else { 0x76 }); self.r(i.reg); self.k(32 - n); self.b(if l { 0x76 } else { 0x74 }); self.b(0x72) }) }
            0x1a3 | 0x1ba if live & !1 == 0 && zs == 4 && (op == 0x1ba && i.reg == 4 || op == 0x1a3 && i.isreg) => {
                self.rmz(i, 4); if op == 0x1ba { self.k(i.imm & 31) } else { self.r(i.reg) } self.b(0x76); self.k(1); self.b(0x71); self.put(FA); self.setfk(RAW) }
            0x1c8..=0x1cf => { let n = (op & 7) as u8; self.r(n); self.k(0xff00ff); self.b(0x71); self.k(8); self.b(0x78); self.r(n); self.k(0xff00ff00); self.b(0x71); self.k(8); self.b(0x77); self.b(0x72); self.w(n) }
            0xd8..=0xdf => return self.fpu(i),
            0x110..=0x117 | 0x128..=0x12f | 0x151 | 0x154..=0x15f | 0x160..=0x16f | 0x174..=0x177 | 0x17e | 0x17f | 0x1d0..=0x1fe => return self.sse(i),
            0x10d | 0x118..=0x11f => {}
            0xfc | 0xfd => self.csk(O_DF, if op == 0xfc { 1 } else { !0 }),
            _ => return false,
        }
        true
    }
    unsafe fn shift(&mut self, i: &Insn, sz: u32, live: u16) -> bool {
        let o = i.reg;
        let sh = 32 - 8 * sz;
        let op = i.op;
        let var = op >= 0xd2;
        let n = if var { 0 } else if op >= 0xd0 { 1 } else { i.imm & 31 };
        if !var && n == 0 { return true }
        if o < 4 && (live & 0x801 != 0 || live != 0 && var || o >= 2 || sz != 4) { return false }
        if var && sz != 4 && live != 0 { return false }
        macro_rules! cnt { () => { if var { self.r(1); if sz != 4 { self.k(31); self.b(0x71) } } else { self.k(n) } } }
        let isreg = i.isreg;
        if isreg { self.rz(i.rm, sz) } else { self.ea(i, true); self.tee(T0); self.get(T0); self.ld(sz) }
        if o < 4 { cnt!(); self.b(if o == 0 { 0x77 } else { 0x78 }) } else {
            if o == 7 && sz < 4 { self.b(if sz == 1 { 0xc0 } else { 0xc1 }) }
            if live == 0 { cnt!(); self.b(match o { 5 => 0x76, 7 => 0x75, _ => 0x74 }); }
            else if !var {
                self.tee(TA); self.k(n); self.b(match o { 5 => 0x76, 7 => 0x75, _ => 0x74 });
                if sh > 0 { self.k(sh); self.b(0x74) } self.put(FR);
                // CF
                self.get(TA);
                let c = if o == 5 || o == 7 { n - 1 } else if n > 8 * sz { 31 } else { 8 * sz - n };
                if c > 0 { self.k(c); self.b(if o == 7 { 0x75 } else { 0x76 }) }
                self.k(1); self.b(0x71);
                if live & 0x800 != 0 {
                    self.put(TC);
                    match o { 5 => { self.get(TA); self.k(8 * sz - 1); self.b(0x76); self.k(1); self.b(0x71) } 7 => self.k(0), _ => { self.get(FR); self.k(31); self.b(0x76); self.get(TC); self.b(0x73) } }
                    self.k(11); self.b(0x74); self.get(TC); self.b(0x72)
                }
                self.put(FB); self.setfk(BITS | sh << 4);
                self.get(FR); if sh > 0 { self.k(sh); self.b(0x76) }
            } else {
                // 32-bit variable count with live flags: merge with previous state when count == 0
                self.syncfk();
                self.put(TA); self.r(1); self.k(31); self.b(0x71); self.put(TB);
                self.get(TA); self.get(TB); self.b(match o { 5 => 0x76, 7 => 0x75, _ => 0x74 }); self.tee(TC);
                self.get(FR); self.get(TB); self.b(0x1b); self.put(FR);
                self.get(TA); if o == 5 || o == 7 { self.get(TB); self.k(1) } else { self.k(32); self.get(TB) } self.b(0x6b); self.b(if o == 7 { 0x75 } else { 0x76 }); self.k(1); self.b(0x71);
                self.tee(TA); // cf; OF is architecturally undefined for counts > 1, approximate msb^cf for shl
                if o < 7 && o != 5 { self.get(TC); self.k(31); self.b(0x76); self.get(TA); self.b(0x73); self.k(11); self.b(0x74); self.b(0x72) }
                self.get(FB); self.get(TB); self.b(0x1b); self.put(FB);
                self.k(BITS); self.get(FK); self.get(TB); self.b(0x1b); self.put(FK);
                self.fk = -1;
                self.get(TC)
            }
        }
        if isreg { self.wz(i.rm, sz) } else { self.stm(sz) }
        true
    }
}
fn fdelta(i: &Insn) -> i32 {
    let (op, r, n) = (i.op & 7, i.reg, i.rm);
    if !i.isreg {
        return match (op, r) { (0 | 2 | 4 | 6, 3) => 1, (1, 0) | (3, 0) | (3, 5) | (5, 0) | (7, 0) | (7, 4) | (7, 5) => -1,
            (1, 3) | (3, 1) | (3, 3) | (3, 7) | (5, 1) | (5, 3) | (7, 1) | (7, 3) | (7, 6) | (7, 7) => 1, _ => 0 }
    }
    match (op, r) {
        (0, 3) | (4, 3) | (5, 3) | (5, 5) | (7, 5) | (7, 6) | (1, 3) | (6, 0 | 1 | 2 | 4..=7) => 1,
        (6, 3) | (2, 5) => 2,
        (1, 0) | (1, 5) => -1,
        (1, 6) => match n { 1 | 3 => 1, 2 | 4 => -1, 6 => -1, 7 => 1, _ => 0 },
        (1, 7) => match n { 1 => 1, 3 => -1, _ => 0 },
        _ => 0,
    }
}
/// x87 environment loads make the stack top unpredictable: end regions there.
fn fpu_wild(i: &Insn) -> bool {
    !i.isreg && matches!((i.op, i.reg), (0xd9, 4) | (0xdd, 4) | (0xdd, 6)) || i.isreg && i.op == 0xdb && i.modrm == 0xe3 || i.op == 0x1ae && !i.isreg && i.reg == 1
}
static mut ORDN: usize = 0;

/// Never inlined: its buffers must not become part of the recursive `go` frame.
#[inline(never)]
unsafe fn compile(eip: u32, slot: u32) -> bool {
    let an = match analyse(eip) { Some(a) => a, None => return false };
    if NREG >= MAXREG { FLUSH = true; return false }
    ORDN = an.nb;
    for n in 0..an.ni { if fpu_wild(&INS[n]) { return false } }
    let j = &mut JJ;
    j.rt = 0; j.rw = 0; j.ft = 0; j.fw = 0; j.xt = 0; j.xw = 0; j.fpu = false; j.entry = eip;
    // The register sets collected by one pass drive the spills of the next. Learning the x87 stack
    // top after a call can enlarge them once more, so repeat until they are stable.
    let mut stable = false;
    for pass in 0..6 {
        let was = (j.rt, j.rw, j.ft, j.fw, j.xt, j.xw, j.fpu);
        for b in 0..MAXB { BL[b].top = -1 }
        j.n = HDR; j.nl = 0; j.fk = -1; j.top = C.top;
        BL[0].top = j.top as i8;
        if an.vol {
            // verify code bytes: writable pages may be patched
            for b in ORD[..an.nb].iter() {
                let b = &BL[*b as usize];
                if b.i0 == b.i1 { continue }
                let (mut a, e) = (b.ip, INS[b.i1 as usize - 1].next);
                while a < e {
                    j.k(a - LOW); j.m(0x29); j.k64((a as *const u64).read_unaligned() & if e - a >= 8 { !0 } else { (1u64 << (8 * (e - a))) - 1 });
                    if e - a < 8 { j.b(0x85); j.k64((1u64 << (8 * (e - a))) - 1); j.b(0x83); j.b(0x50); j.b(0x45) } else { j.b(0x52) }
                    j.if_(); j.k(eip); j.get(1); j.call(I_STALE); j.ret(); j.end();
                    a = a.wrapping_add(8);
                }
            }
        }
        if j.fpu { j.cl(O_TOP); j.k(j.top); j.b(0x47); j.if_(); j.k(eip); j.get(1); j.call(I_COLD); j.ret(); j.end() }
        j.csk(O_EIP, eip);
        j.reload();
        if BL[0].live != 0 { j.flload() }
        j.tree(0);
        j.b(0x00); j.b(0x0b);
        if j.n >= BUF - 64 { return false }
        if pass > 0 && was == (j.rt, j.rw, j.ft, j.fw, j.xt, j.xw, j.fpu) { stable = true; break }
    }
    if !stable { return false }
    // Module header is written backwards into the reserved space.
    let code = j.n - HDR;
    let mut h = [0u8; HDR];
    let mut n = 0;
    macro_rules! p { ($($x:expr),*) => {{ $(h[n] = $x; n += 1;)* }} }
    fn leb(h: &mut [u8], n: &mut usize, mut v: usize) { loop { let x = (v & 0x7f) as u8; v >>= 7; h[*n] = if v == 0 { x } else { x | 0x80 }; *n += 1; if v == 0 { return } } }
    fn lebn(mut v: usize) -> usize { let mut c = 1; while v > 127 { v >>= 7; c += 1 } c }
    p!(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0);
    // types: 0 (ii)->i, 1 (i)->i, 2 (iiiii)->i, 3 (i)->()
    p!(1, 0x19, 4, 0x60, 2, 0x7f, 0x7f, 1, 0x7f, 0x60, 1, 0x7f, 1, 0x7f, 0x60, 5, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 1, 0x7f, 0x60, 1, 0x7f, 0);
    // imports: s l h c o v (functions), m memory, t table
    p!(2, 0, 8);
    let imp = n - 2;
    for (nm, t) in [(b's', 3u8), (b'l', 1), (b'h', 1), (b'c', 2), (b'o', 0), (b'v', 0)] { p!(1, b'e', 1, nm, 0, t) }
    p!(1, b'e', 1, b'm', 2, 0, 1, 1, b'e', 1, b't', 1, 0x70, 0, 0);
    h[imp] = (n - imp - 1) as u8;
    p!(3, 2, 1, 0);
    p!(7, 5, 1, 1, b'f', 0, NIMP as u8);
    // locals: 16 i32 (8 regs, 4 flags, 4 temps), 2 i64, 10 f64, 9 v128
    let locals: [u8; 9] = [4, 16, 0x7f, 2, 0x7e, 10, 0x7c, 9, 0x7b];
    let body = code + locals.len();
    p!(10);
    leb(&mut h, &mut n, 1 + lebn(body) + body);
    p!(1);
    leb(&mut h, &mut n, body);
    for x in locals { p!(x) }
    OUT[HDR - n..HDR].copy_from_slice(&h[..n]);
    if install((&raw const OUT as *const u8).add(HDR - n), (code + n) as u32, slot) == 0 { return false }
    STATE[slot as usize] = 1;
    REGS[NREG] = [an.lo, an.hi, slot];
    NREG += 1;
    STATS[0] += 1; STATS[1] += (code + n) as u32; STATS[2] += an.ni as u32;
    true
}
