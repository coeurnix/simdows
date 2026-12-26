//! Interpreter: complete reference semantics; also the fallback for anything the compiler skips.
use crate::decode::*;
use crate::*;

pub const SEQ: u32 = 0; // fell through
pub const CTL: u32 = 1; // control transfer

#[inline(always)] pub fn chk(a: u32) -> u32 { if a < LOW { unsafe { fault(0xC000_0005, a) } } a }
#[inline(always)] pub unsafe fn r8(a: u32) -> u32 { *(chk(a) as *const u8) as u32 }
#[inline(always)] pub unsafe fn r16(a: u32) -> u32 { (chk(a) as *const u16).read_unaligned() as u32 }
#[inline(always)] pub unsafe fn r32(a: u32) -> u32 { (chk(a) as *const u32).read_unaligned() }
#[inline(always)] pub unsafe fn r64(a: u32) -> u64 { (chk(a) as *const u64).read_unaligned() }
#[inline(always)] pub unsafe fn w8(a: u32, v: u32) { *(chk(a) as *mut u8) = v as u8 }
#[inline(always)] pub unsafe fn w16(a: u32, v: u32) { (chk(a) as *mut u16).write_unaligned(v as u16) }
#[inline(always)] pub unsafe fn w32(a: u32, v: u32) { (chk(a) as *mut u32).write_unaligned(v) }
#[inline(always)] pub unsafe fn w64(a: u32, v: u64) { (chk(a) as *mut u64).write_unaligned(v) }
unsafe fn rdz(a: u32, sz: u32) -> u32 { match sz { 1 => r8(a), 2 => r16(a), _ => r32(a) } }
unsafe fn wrz(a: u32, sz: u32, v: u32) { match sz { 1 => w8(a, v), 2 => w16(a, v), _ => w32(a, v) } }

#[inline] pub fn getr(c: &Cpu, n: u8, sz: u32) -> u32 {
    let n = n as usize;
    match sz { 1 => if n < 4 { c.r[n] & 0xff } else { c.r[n - 4] >> 8 & 0xff }, 2 => c.r[n] & 0xffff, _ => c.r[n] }
}
#[inline] pub fn setr(c: &mut Cpu, n: u8, sz: u32, v: u32) {
    let n = n as usize;
    match sz {
        1 => if n < 4 { c.r[n] = c.r[n] & !0xff | v & 0xff } else { c.r[n - 4] = c.r[n - 4] & !0xff00 | (v & 0xff) << 8 },
        2 => c.r[n] = c.r[n] & !0xffff | v & 0xffff,
        _ => c.r[n] = v,
    }
}
pub fn ea(c: &Cpu, i: &Insn) -> u32 {
    let mut a = i.disp;
    if i.base != NONE { a = a.wrapping_add(c.r[i.base as usize]) }
    if i.idx != NONE { a = a.wrapping_add(c.r[i.idx as usize] << i.scale) }
    if i.a16 { a &= 0xffff }
    if i.seg == 1 { a = a.wrapping_add(c.fs) }
    a
}
#[inline] pub fn alu(c: &mut Cpu, op: u32, a: u32, b: u32, sz: u32) -> u32 {
    let sh = 32 - 8 * sz;
    let (a, b, s4) = (a << sh, b << sh, sh << 4);
    let r;
    match op {
        0 => { r = a.wrapping_add(b); c.set(ADD | s4, a, b, r) }
        2 => { let cf = c.fl().cf() << sh; r = a.wrapping_add(b).wrapping_add(cf); c.set(ADC | s4, a, b, r) }
        3 => { let cf = c.fl().cf() << sh; r = a.wrapping_sub(b).wrapping_sub(cf); c.set(SBB | s4, a, b, r) }
        5 | 7 => { r = a.wrapping_sub(b); c.set(SUB | s4, a, b, r) }
        _ => { r = match op { 1 => a | b, 4 => a & b, _ => a ^ b }; c.set(LOG | s4, 0, 0, r) }
    }
    r >> sh
}
fn incdec(c: &mut Cpu, dec: bool, a: u32, sz: u32) -> u32 {
    let sh = 32 - 8 * sz;
    let cf = c.fl().cf();
    let r = (if dec { a.wrapping_sub(1) } else { a.wrapping_add(1) }) << sh;
    c.set((if dec { DEC } else { INC }) | sh << 4, 0, cf, r);
    r >> sh
}
fn shift(c: &mut Cpu, op: u8, a: u32, n: u32, sz: u32) -> u32 {
    let bits = 8 * sz;
    let sh = 32 - bits;
    let n = n & 31;
    if n == 0 { return a }
    let msb = |v: u32| v >> (bits - 1) & 1;
    let mask = !0u32 >> sh;
    match op {
        0 | 1 => {
            let k = n % bits;
            let r = if k == 0 { a } else if op == 0 { (a << k | a >> (bits - k)) & mask } else { (a >> k | a << (bits - k)) & mask };
            let (cf, of) = if op == 0 { (r & 1, r & 1 ^ msb(r)) } else { (msb(r), msb(r) ^ (r >> (bits - 2) & 1)) };
            let f = c.fl().arith() & !0x801 | cf | of << 11;
            c.set(RAW, f, 0, 0);
            r
        }
        2 | 3 => {
            let old = c.fl().arith();
            let mut cf = old & 1;
            let mut v = a;
            let k = n % (bits + 1);
            for _ in 0..k {
                if op == 2 { let t = msb(v); v = (v << 1 | cf) & mask; cf = t }
                else { let t = v & 1; v = v >> 1 | cf << (bits - 1); cf = t }
            }
            let of = if op == 2 { msb(v) ^ cf } else { msb(v) ^ (v >> (bits - 2) & 1) };
            c.set(RAW, old & !0x801 | cf | of << 11, 0, 0);
            v
        }
        _ => {
            let (r, cf, of);
            match op {
                5 => { r = a >> n; cf = a >> (n - 1) & 1; of = msb(a) }
                7 => { let s = ((a << sh) as i32) >> sh; r = (s >> n) as u32 & mask; cf = (s >> (n - 1)) as u32 & 1; of = 0 }
                _ => { let t = (a as u64) << n; r = t as u32 & mask; cf = (t >> bits) as u32 & 1; of = msb(r) ^ cf }
            }
            c.set(BITS | sh << 4, 0, cf | of << 11, r << sh);
            r
        }
    }
}
#[inline] unsafe fn push(c: &mut Cpu, v: u32) { let sp = c.r[4].wrapping_sub(4); w32(sp, v); c.r[4] = sp }
#[inline] unsafe fn pop(c: &mut Cpu) -> u32 { let v = r32(c.r[4]); c.r[4] = c.r[4].wrapping_add(4); v }

unsafe fn string(c: &mut Cpu, i: &Insn, op: u32) {
    let sz = if op & 1 == 0 { 1 } else if i.o16 { 2 } else { 4 };
    let st = (sz as i32 * c.df as i32) as u32;
    let so = if i.seg == 1 { c.fs } else { 0 };
    let mut n = if i.rep != 0 { c.r[1] } else { 1 };
    if n == 0 { return }
    match op & 0xfe {
        0xa4 => {
            let (s, d, len) = (c.r[6].wrapping_add(so), c.r[7], n.wrapping_mul(sz));
            if c.df == 1 && (d <= s || d >= s.wrapping_add(len)) {
                core::ptr::copy(chk(s) as *const u8, chk(d) as *mut u8, len as usize);
                c.r[6] = c.r[6].wrapping_add(len); c.r[7] = d.wrapping_add(len);
            } else {
                while n > 0 { wrz(c.r[7], sz, rdz(c.r[6].wrapping_add(so), sz)); c.r[6] = c.r[6].wrapping_add(st); c.r[7] = c.r[7].wrapping_add(st); n -= 1 }
            }
            if i.rep != 0 { c.r[1] = 0 }
        }
        0xaa => {
            let v = getr(c, 0, sz);
            if c.df == 1 && (sz == 1 || v & 0xff == v >> 8 & 0xff && (sz == 2 || v >> 16 == v & 0xffff)) {
                core::ptr::write_bytes(chk(c.r[7]) as *mut u8, v as u8, (n * sz) as usize);
                c.r[7] = c.r[7].wrapping_add(n * sz);
            } else { while n > 0 { wrz(c.r[7], sz, v); c.r[7] = c.r[7].wrapping_add(st); n -= 1 } }
            if i.rep != 0 { c.r[1] = 0 }
        }
        0xac => {
            while n > 0 { let v = rdz(c.r[6].wrapping_add(so), sz); setr(c, 0, sz, v); c.r[6] = c.r[6].wrapping_add(st); n -= 1 }
            if i.rep != 0 { c.r[1] = 0 }
        }
        _ => {
            // cmps / scas
            let scas = op & 0xfe == 0xae;
            let (mut a, mut b);
            loop {
                a = if scas { getr(c, 0, sz) } else { let v = rdz(c.r[6].wrapping_add(so), sz); c.r[6] = c.r[6].wrapping_add(st); v };
                b = rdz(c.r[7], sz);
                c.r[7] = c.r[7].wrapping_add(st);
                n -= 1;
                if i.rep == 0 || n == 0 || (a == b) != (i.rep == 0xf3) { break }
            }
            if i.rep != 0 { c.r[1] = n }
            alu(c, 7, a, b, sz);
        }
    }
}

// ---- x87 -------------------------------------------------------------------------------------
pub fn round(fcw: u32, v: f64) -> f64 {
    use core::arch::wasm32::*;
    let x = f64x2_splat(v);
    f64x2_extract_lane::<0>(match fcw >> 10 & 3 { 0 => f64x2_nearest(x), 1 => f64x2_floor(x), 2 => f64x2_ceil(x), _ => f64x2_trunc(x) })
}
fn fabs(v: f64) -> f64 { f64::from_bits(v.to_bits() & !(1 << 63)) }
pub fn fsqrt(v: f64) -> f64 { use core::arch::wasm32::*; f64x2_extract_lane::<0>(f64x2_sqrt(f64x2_splat(v))) }
fn toi(fcw: u32, v: f64, lim: f64, ind: i64) -> i64 {
    let r = round(fcw, v);
    if r >= -lim && r < lim { r as i64 } else { ind }
}
unsafe fn ld80(a: u32) -> f64 {
    let m = r64(a);
    let se = r16(a + 8);
    let s = ((se as u64) >> 15) << 63;
    let e = (se & 0x7fff) as i32;
    if e == 0 && m == 0 || m == 0 { return f64::from_bits(s) }
    if e == 0x7fff { return f64::from_bits(s | 0x7ff << 52 | (m << 1 >> 12) | (((m << 1) != 0) as u64) << 51) }
    // Java scales by 2^-15360 before and by 2^15360 after a strict multiplication or division, so that results get the
    // exponent range of a 64-bit number. Arithmetic here has that range already; the pair would only give 0 * infinity.
    if m == 1 << 63 && (e == 0x03ff || e == 0x7bff) { return f64::from_bits(s | 1023 << 52) }
    let v = m as f64; // correctly rounded
    let mut x = e - 16383 - 63;
    let mut r = v;
    while x > 1000 { r *= f64::from_bits(2023 << 52); x -= 1000 }
    while x < -1000 { r *= f64::from_bits(23 << 52); x += 1000 }
    r *= f64::from_bits(((x + 1023) as u64) << 52);
    f64::from_bits(r.to_bits() | s)
}
unsafe fn st80(a: u32, v: f64) {
    let b = v.to_bits();
    let s = (b >> 63) as u32;
    let e = (b >> 52 & 0x7ff) as i32;
    let f = b & ((1 << 52) - 1);
    let (m, ex) = if e == 0x7ff { (1 << 63 | f << 11, 0x7fff) }
        else if e == 0 { if f == 0 { (0, 0) } else { let z = f.leading_zeros(); (f << z, (16383 - 1022 - 52 + 63 - z as i32) as u32) } }
        else { (1 << 63 | f << 11, (e - 1023 + 16383) as u32) };
    w64(a, m);
    w16(a + 8, ex | s << 15);
}
impl Cpu {
    #[inline(always)] pub fn sti(&mut self, n: u32) -> &mut f64 { unsafe { self.st.get_unchecked_mut(((self.top + n) & 7) as usize) } }
    fn fpush(&mut self, v: f64) { self.top = (self.top + 7) & 7; *self.sti(0) = v }
    fn fpop(&mut self) { self.top = (self.top + 1) & 7 }
    fn fcmp(&mut self, a: f64, b: f64) {
        self.fsw = self.fsw & !0x4700 | if a < b { 0x100 } else if a == b { 0x4000 } else if a > b { 0 } else { 0x4500 };
    }
    fn fcmpi(&mut self, a: f64, b: f64) {
        self.set(RAW, if a < b { 1 } else if a == b { 0x40 } else if a > b { 0 } else { 0x45 }, 0, 0)
    }
}
fn farith(op: u8, a: f64, b: f64) -> f64 {
    match op { 0 => a + b, 1 => a * b, 4 => a - b, 5 => b - a, 6 => a / b, _ => b / a }
}
unsafe fn fpu(c: &mut Cpu, i: &Insn) {
    let op = i.op & 7;
    let r = i.reg;
    if !i.isreg {
        let a = ea(c, i);
        if op & 1 == 0 && op != 7 {
            let b = match op { 0 => f32::from_bits(r32(a)) as f64, 2 => r32(a) as i32 as f64, 4 => f64::from_bits(r64(a)), _ => r16(a) as i16 as f64 };
            let s = *c.sti(0);
            if r == 2 || r == 3 { c.fcmp(s, b); if r == 3 { c.fpop() } } else { *c.sti(0) = farith(r, s, b) }
            return;
        }
        let v = *c.sti(0);
        let cw = c.fcw;
        match (op, r) {
            (1, 0) => c.fpush(f32::from_bits(r32(a)) as f64),
            (1, 2) => w32(a, (v as f32).to_bits()),
            (1, 3) => { w32(a, (v as f32).to_bits()); c.fpop() }
            (1, 4) => { c.fcw = r16(a); set_fsw(c, r16(a + 4)) }
            (1, 5) => c.fcw = r16(a),
            (1, 6) => fstenv(c, a),
            (1, 7) => w16(a, cw),
            (3, 0) => c.fpush(r32(a) as i32 as f64),
            (3, 1) => { w32(a, toi(0xc00, v, 2147483648.0, 1 << 31) as u32); c.fpop() }
            (3, 2) => w32(a, toi(cw, v, 2147483648.0, 1 << 31) as u32),
            (3, 3) => { w32(a, toi(cw, v, 2147483648.0, 1 << 31) as u32); c.fpop() }
            (3, 5) => { let x = ld80(a); c.fpush(x) }
            (3, 7) => { st80(a, v); c.fpop() }
            (5, 0) => c.fpush(f64::from_bits(r64(a))),
            (5, 1) => { w64(a, toi(0xc00, v, 9223372036854775808.0, i64::MIN) as u64); c.fpop() }
            (5, 2) => w64(a, v.to_bits()),
            (5, 3) => { w64(a, v.to_bits()); c.fpop() }
            (5, 4) => { c.fcw = r16(a); set_fsw(c, r16(a + 4)); for k in 0..8 { *c.sti(k) = ld80(a + 28 + k * 10) } }
            (5, 6) => { fstenv(c, a); for k in 0..8 { st80(a + 28 + k * 10, *c.sti(k)) } finit(c) }
            (5, 7) => w16(a, c.fsw & 0x4700 | c.top << 11),
            (7, 0) => c.fpush(r16(a) as i16 as f64),
            (7, 1) => { w16(a, toi(0xc00, v, 32768.0, 0x8000) as u32); c.fpop() }
            (7, 2) => w16(a, toi(cw, v, 32768.0, 0x8000) as u32),
            (7, 3) => { w16(a, toi(cw, v, 32768.0, 0x8000) as u32); c.fpop() }
            (7, 4) => { // fbld
                let mut x = 0f64;
                let mut k = 9; while k > 0 { k -= 1; let b = r8(a + k); x = x * 100.0 + ((b >> 4) * 10 + (b & 15)) as f64 }
                c.fpush(if r8(a + 9) & 0x80 != 0 { -x } else { x })
            }
            (7, 5) => { let x = r64(a) as i64; c.fpush(x as f64); let t = c.top as usize; c.sh[t] = x }
            (7, 6) => { let x = round(cw, v); let mut n = fabs(x) as u64;
                for k in 0..9 { w8(a + k, ((n / 10 % 10) << 4 | n % 10) as u32); n /= 100 }
                w8(a + 9, if x < 0.0 { 0x80 } else { 0 }); c.fpop() }
            (7, _) => { let s = c.sh[c.top as usize];
                w64(a, if s as f64 == v { s } else { toi(cw, v, 9223372036854775808.0, i64::MIN) } as u64); c.fpop() }
            _ => fault(0xC000_001D, 0),
        }
        return;
    }
    let n = i.rm as u32;
    let s0 = *c.sti(0);
    let sn = *c.sti(n);
    match op {
        0 => match r { 2 => c.fcmp(s0, sn), 3 => { c.fcmp(s0, sn); c.fpop() } _ => *c.sti(0) = farith(r, s0, sn) },
        1 => match i.modrm {
            0xc0..=0xc7 => c.fpush(sn),
            0xc8..=0xcf => { *c.sti(0) = sn; *c.sti(n) = s0 }
            0xd0 => {}
            0xd8..=0xdf => { *c.sti(n) = s0; c.fpop() }
            0xe0 => *c.sti(0) = -s0,
            0xe1 => *c.sti(0) = fabs(s0),
            0xe4 => c.fcmp(s0, 0.0),
            0xe5 => { let b = s0.to_bits(); let e = b >> 52 & 0x7ff; let z = b << 12 == 0;
                c.fsw = c.fsw & !0x4700 | (if b >> 63 != 0 { 0x200 } else { 0 }) |
                    if e == 0x7ff { if z { 0x500 } else { 0x100 } } else if e == 0 { if z { 0x4000 } else { 0x4400 } } else { 0x400 } }
            0xe8 => c.fpush(1.0),
            0xe9 => c.fpush(3.321928094887362),
            0xea => c.fpush(core::f64::consts::LOG2_E),
            0xeb => c.fpush(core::f64::consts::PI),
            0xec => c.fpush(core::f64::consts::LOG10_2),
            0xed => c.fpush(core::f64::consts::LN_2),
            0xee => c.fpush(0.0),
            0xf0 => *c.sti(0) = math(0, s0, 0.0),
            0xf1 => { let y = *c.sti(1); c.fpop(); *c.sti(0) = math(1, s0, y) }
            0xf2 => { *c.sti(0) = math(2, s0, 0.0); c.fpush(1.0); c.fsw &= !0x400 }
            0xf3 => { let y = *c.sti(1); c.fpop(); *c.sti(0) = math(3, y, s0) }
            0xf4 => { // fxtract
                let b = s0.to_bits(); let e = (b >> 52 & 0x7ff) as i32;
                if s0 == 0.0 { *c.sti(0) = f64::NEG_INFINITY; c.fpush(s0) } else {
                    *c.sti(0) = (e - 1023) as f64; c.fpush(f64::from_bits(b & !(0x7ff << 52) | 1023 << 52)) } }
            0xf5 | 0xf8 => { let y = *c.sti(1);
                let q = s0 / y; let q = if i.modrm == 0xf8 { round(0xc00, q) } else { round(0, q) };
                *c.sti(0) = math(if i.modrm == 0xf8 { 4 } else { 5 }, s0, y);
                let k = fabs(q) as u64; c.fsw = c.fsw & !0x4700 | ((k & 1) << 9 | (k >> 1 & 1) << 14 | (k >> 2 & 1) << 8) as u32 }
            0xf6 => c.top = (c.top + 7) & 7,
            0xf7 => c.fpop(),
            0xf9 => { let y = *c.sti(1); c.fpop(); *c.sti(0) = math(6, s0, y) }
            0xfa => *c.sti(0) = fsqrt(s0),
            0xfb => { *c.sti(0) = math(7, s0, 0.0); c.fpush(math(8, s0, 0.0)); c.fsw &= !0x400 }
            0xfc => *c.sti(0) = round(c.fcw, s0),
            0xfd => { let y = *c.sti(1); *c.sti(0) = math(9, s0, y) }
            0xfe => { *c.sti(0) = math(7, s0, 0.0); c.fsw &= !0x400 }
            0xff => { *c.sti(0) = math(8, s0, 0.0); c.fsw &= !0x400 }
            _ => fault(0xC000_001D, 0),
        },
        2 => match r {
            0..=3 => { let f = c.fl(); if [f.cf(), f.zf(), f.cf() | f.zf(), f.pf()][r as usize] != 0 { *c.sti(0) = sn } }
            _ => { let y = *c.sti(1); c.fcmp(s0, y); c.fpop(); c.fpop() }
        },
        3 => match r {
            0..=3 => { let f = c.fl(); if [f.cf(), f.zf(), f.cf() | f.zf(), f.pf()][r as usize] == 0 { *c.sti(0) = sn } }
            4 => match n { 2 => c.fsw = 0, 3 => finit(c), _ => {} },
            _ => c.fcmpi(s0, sn),
        },
        4 => match r { 2 => c.fcmp(s0, sn), 3 => { c.fcmp(s0, sn); c.fpop() }
            _ => *c.sti(n) = farith(if r >= 4 { r ^ 1 } else { r }, sn, s0) },
        5 => match r { 0 => {} 2 => *c.sti(n) = s0, 3 => { *c.sti(n) = s0; c.fpop() } 4 => c.fcmp(s0, sn), _ => { c.fcmp(s0, sn); c.fpop() } },
        6 => { match r { 2 => c.fcmp(s0, sn), 3 => { c.fcmp(s0, sn); c.fpop() }
            _ => *c.sti(n) = farith(if r >= 4 { r ^ 1 } else { r }, sn, s0) } c.fpop() }
        _ => match r {
            4 => { let v = c.fsw & 0x4700 | c.top << 11; setr(c, 0, 2, v) }
            5 | 6 => { c.fcmpi(s0, sn); c.fpop() }
            _ => { *c.sti(n) = s0; c.fpop() }
        },
    }
}
fn finit(c: &mut Cpu) { c.fcw = 0x37f; c.fsw = 0; c.top = 0 }
fn set_fsw(c: &mut Cpu, v: u32) { c.fsw = v & 0x4700; c.top = v >> 11 & 7 }
unsafe fn fstenv(c: &mut Cpu, a: u32) {
    w32(a, c.fcw | 0xffff_0000); w32(a + 4, c.fsw & 0x4700 | c.top << 11 | 0xffff_0000); w32(a + 8, 0xffff_ffff);
    w32(a + 12, c.eip); w32(a + 16, 0); w32(a + 20, 0); w32(a + 24, 0xffff_0000);
}

fn cpuid(c: &mut Cpu) {
    c.r = match c.r[0] {
        0 => [2, 0x6c65746e, 0x49656e69, 0x756e6547, 0, 0, 0, 0],
        1 => [0x6d8, 0, 0x0780_8111, 0x0001_0800, 0, 0, 0, 0],
        0x8000_0000 => [0x8000_0004, 0, 0, 0, 0, 0, 0, 0],
        n @ 0x8000_0002..=0x8000_0004 => {
            let s = b"Simdows Virtual x86 Processor\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0";
            let o = (n - 0x8000_0002) as usize * 16;
            let g = |k: usize| u32::from_le_bytes([s[o + k], s[o + k + 1], s[o + k + 2], s[o + k + 3]]);
            [g(0), g(8), g(12), g(4), 0, 0, 0, 0]
        }
        _ => [0; 8],
    }.iter().zip(c.r.iter()).enumerate().fold([0; 8], |mut o, (k, (n, old))| { o[k] = if k < 4 { *n } else { *old }; o });
}

/// Execute exactly one instruction at c.eip.
pub unsafe fn step1(c: &mut Cpu, i: &Insn) -> u32 {
    if i.bad { fault(0xC000_001D, 0) }
    let op = i.op as u32;
    let zs = if i.o16 { 2 } else { 4 };
    let sz = if op & 1 == 0 { 1 } else { zs };
    macro_rules! rm { ($s:expr) => { if i.isreg { getr(c, i.rm, $s) } else { rdz(ea(c, i), $s) } } }
    macro_rules! wrm { ($s:expr, $v:expr) => {{ let v = $v; if i.isreg { setr(c, i.rm, $s, v) } else { wrz(ea(c, i), $s, v) } }} }
    /// read-modify-write with a single address computation
    macro_rules! rmw { ($s:expr, |$a:ident| $e:expr) => {{
        if i.isreg { let $a = getr(c, i.rm, $s); let v = $e; setr(c, i.rm, $s, v) }
        else { let ad = ea(c, i); let $a = rdz(ad, $s); let v = $e; wrz(ad, $s, v) }
    }} }
    macro_rules! go { ($t:expr) => {{ c.eip = $t; return CTL }} }
    let sx = |v: u32, s: u32| -> i32 { let k = 32 - 8 * s; ((v << k) as i32) >> k };
    match op {
        0..=0x3f if op & 7 < 6 => {
            let o = op >> 3;
            match op & 7 {
                0 | 1 => { let b = getr(c, i.reg, sz); if o == 7 { let a = rm!(sz); alu(c, 7, a, b, sz); } else { rmw!(sz, |a| alu(c, o, a, b, sz)) } }
                2 | 3 => { let b = rm!(sz); let a = getr(c, i.reg, sz); let r = alu(c, o, a, b, sz); if o != 7 { setr(c, i.reg, sz, r) } }
                _ => { let a = getr(c, 0, sz); let r = alu(c, o, a, i.imm, sz); if o != 7 { setr(c, 0, sz, r) } }
            }
        }
        0x06 | 0x0e | 0x16 | 0x1e => push(c, if op == 0x0e { 0x1b } else { 0x23 }),
        0x07 | 0x17 | 0x1f => { pop(c); }
        0x27 | 0x2f => { // daa / das
            let al = c.r[0] & 0xff; let f = c.fl(); let (cf, af) = (f.cf(), f.af());
            let mut r = al; let mut nc = 0; let mut na = 0;
            let adj = |v: u32, k: u32| if op == 0x27 { v.wrapping_add(k) } else { v.wrapping_sub(k) };
            if al & 15 > 9 || af != 0 { r = adj(r, 6); na = 16; nc = cf }
            if al > 0x99 || cf != 0 { r = adj(r, 0x60); nc = 1 }
            r &= 0xff; setr(c, 0, 1, r);
            let p = !r.count_ones() & 1;
            c.set(RAW, nc | na | p << 2 | ((r == 0) as u32) << 6 | r & 0x80, 0, 0);
        }
        0x37 | 0x3f => { // aaa / aas
            let ax = c.r[0] & 0xffff; let f = c.fl();
            if ax & 15 > 9 || f.af() != 0 {
                let r = if op == 0x37 { ax.wrapping_add(0x106) } else { ax.wrapping_sub(6).wrapping_sub(0x100) };
                setr(c, 0, 2, r & 0xff0f); c.set(RAW, 0x11, 0, 0)
            } else { setr(c, 0, 2, ax & 0xff0f); c.set(RAW, 0, 0, 0) }
        }
        0x40..=0x4f => { let n = (op & 7) as u8; let a = getr(c, n, zs); let r = incdec(c, op & 8 != 0, a, zs); setr(c, n, zs, r) }
        0x50..=0x57 => { let v = c.r[(op & 7) as usize]; if i.o16 { let sp = c.r[4].wrapping_sub(2); w16(sp, v); c.r[4] = sp } else { push(c, v) } }
        0x58..=0x5f => if i.o16 { let v = r16(c.r[4]); c.r[4] = c.r[4].wrapping_add(2); setr(c, (op & 7) as u8, 2, v) } else { let v = pop(c); c.r[(op & 7) as usize] = v },
        0x60 => { let r = c.r; for k in 0..8 { push(c, r[k]) } }
        0x61 => for k in (0..8).rev() { let v = pop(c); if k != 4 { c.r[k] = v } },
        0x68 | 0x6a => if i.o16 { let sp = c.r[4].wrapping_sub(2); w16(sp, i.imm); c.r[4] = sp } else { push(c, i.imm) },
        0x69 | 0x6b => { let a = rm!(zs); imul(c, i.reg, sx(a, zs), sx(i.imm, zs), zs) }
        0x70..=0x7f => go!(if c.fl().cc(op & 15) != 0 { i.imm } else { i.next }),
        0x80..=0x83 => { let o = i.reg as u32; let b = i.imm; if o == 7 { let a = rm!(sz); alu(c, 7, a, b, sz); } else { rmw!(sz, |a| alu(c, o, a, b, sz)) } }
        0x84 | 0x85 => { let a = rm!(sz) & getr(c, i.reg, sz); alu(c, 1, a, 0, sz); }
        0x86 | 0x87 => { let b = getr(c, i.reg, sz); let mut o = 0; rmw!(sz, |a| { o = a; b }); setr(c, i.reg, sz, o) }
        0x88 | 0x89 => wrm!(sz, getr(c, i.reg, sz)),
        0x8a | 0x8b => { let v = rm!(sz); setr(c, i.reg, sz, v) }
        0x8c => wrm!(if i.isreg { zs } else { 2 }, [0x23, 0x1b, 0x23, 0x23, 0x3b, 0, 0, 0][i.reg as usize]),
        0x8d => { let mut j = *i; j.seg = 0; let v = ea(c, &j); setr(c, i.reg, zs, v) }
        0x8e => {}
        0x8f => { let v = if i.o16 { let v = r16(c.r[4]); c.r[4] = c.r[4].wrapping_add(2); v } else { pop(c) }; wrm!(zs, v) }
        0x90..=0x97 => { let n = (op & 7) as u8; let (a, b) = (getr(c, 0, zs), getr(c, n, zs)); setr(c, 0, zs, b); setr(c, n, zs, a) }
        0x98 => if i.o16 { let v = c.r[0] as i8 as u32; setr(c, 0, 2, v) } else { c.r[0] = c.r[0] as i16 as i32 as u32 },
        0x99 => if i.o16 { let v = if c.r[0] & 0x8000 != 0 { 0xffff } else { 0 }; setr(c, 2, 2, v) } else { c.r[2] = ((c.r[0] as i32) >> 31) as u32 },
        0x9b => {}
        0x9c => { let f = c.eflags(); push(c, f) }
        0x9d => { let v = pop(c); c.set_eflags(v) }
        0x9e => { let f = c.fl().of() << 11 | c.r[0] >> 8 & 0xd5; c.set(RAW, f, 0, 0) }
        0x9f => { let f = c.fl().arith() & 0xff | 2; setr(c, 4, 1, f) }
        0xa0 | 0xa1 => { let v = rdz(ea(c, i), sz); setr(c, 0, sz, v) }
        0xa2 | 0xa3 => wrz(ea(c, i), sz, getr(c, 0, sz)),
        0xa8 | 0xa9 => { let a = getr(c, 0, sz) & i.imm; alu(c, 1, a, 0, sz); }
        0xa4..=0xa7 | 0xaa..=0xaf => string(c, i, op),
        0xb0..=0xb7 => setr(c, (op & 7) as u8, 1, i.imm),
        0xb8..=0xbf => setr(c, (op & 7) as u8, zs, i.imm),
        0xc0 | 0xc1 => rmw!(sz, |a| shift(c, i.reg, a, i.imm, sz)),
        0xd0 | 0xd1 => rmw!(sz, |a| shift(c, i.reg, a, 1, sz)),
        0xd2 | 0xd3 => { let n = c.r[1] & 0xff; rmw!(sz, |a| shift(c, i.reg, a, n, sz)) }
        0xc2 | 0xc3 => { let t = pop(c); if op == 0xc2 { c.r[4] = c.r[4].wrapping_add(i.imm) } go!(t) }
        0xc6 | 0xc7 => wrm!(sz, i.imm),
        0xc8 => { let bp = c.r[5]; push(c, bp); let f = c.r[4]; let l = i.imm2 & 31;
            if l > 0 { for _ in 1..l { c.r[5] = c.r[5].wrapping_sub(4); let v = r32(c.r[5]); push(c, v) } push(c, f) }
            c.r[5] = f; c.r[4] = c.r[4].wrapping_sub(i.imm) }
        0xc9 => { c.r[4] = c.r[5]; c.r[5] = pop(c) }
        0xcc => fault(0x8000_0003, 0),
        0xcd => fault(if i.imm == 3 { 0x8000_0003 } else { 0xC000_0005 }, 0xffff_ffff),
        0xce => if c.fl().of() != 0 { fault(0xC000_0095, 0) },
        0xd4 => { if i.imm == 0 { fault(0xC000_0094, 0) } let al = c.r[0] & 0xff; setr(c, 0, 2, (al / i.imm) << 8 | al % i.imm); alu(c, 1, al % i.imm, 0, 1); }
        0xd5 => { let al = (c.r[0] & 0xff) + (c.r[0] >> 8 & 0xff) * i.imm; setr(c, 0, 2, al & 0xff); alu(c, 1, al & 0xff, 0, 1); }
        0xd6 => { let v = if c.fl().cf() != 0 { 0xff } else { 0 }; setr(c, 0, 1, v) }
        0xd7 => { let a = c.r[3].wrapping_add(c.r[0] & 0xff).wrapping_add(if i.seg == 1 { c.fs } else { 0 }); let v = r8(a); setr(c, 0, 1, v) }
        0xd8..=0xdf => fpu(c, i),
        0xe0..=0xe2 => { c.r[1] = c.r[1].wrapping_sub(1); let z = c.fl().zf();
            go!(if c.r[1] != 0 && (op == 0xe2 || z == op & 1) { i.imm } else { i.next }) }
        0xe3 => go!(if c.r[1] == 0 { i.imm } else { i.next }),
        0xe8 => { push(c, i.next); go!(i.imm) }
        0xe9 | 0xeb => go!(i.imm),
        0xf5 => { let f = c.fl().arith() ^ 1; c.set(RAW, f, 0, 0) }
        0xf8 => { let f = c.fl().arith() & !1; c.set(RAW, f, 0, 0) }
        0xf9 => { let f = c.fl().arith() | 1; c.set(RAW, f, 0, 0) }
        0xfa | 0xfb | 0xf4 | 0x6c..=0x6f | 0xe4..=0xe7 | 0xec..=0xef => fault(0xC000_0096, 0),
        0xfc => c.df = 1,
        0xfd => c.df = !0,
        0xf6 | 0xf7 => match i.reg {
            0 | 1 => { let a = rm!(sz) & i.imm; alu(c, 1, a, 0, sz); }
            2 => rmw!(sz, |a| !a),
            3 => rmw!(sz, |a| alu(c, 5, 0, a, sz)),
            4 | 5 => {
                let b = rm!(sz); let a = getr(c, 0, sz);
                let (p, o) = if i.reg == 4 { let p = a as u64 * b as u64; (p, p >> (8 * sz) != 0) }
                    else { let p = sx(a, sz) as i64 * sx(b, sz) as i64; let k = 64 - 8 * sz; (p as u64, (p << k) >> k != p) };
                match sz { 1 => setr(c, 0, 2, p as u32), 2 => { setr(c, 0, 2, p as u32); setr(c, 2, 2, (p >> 16) as u32) } _ => { c.r[0] = p as u32; c.r[2] = (p >> 32) as u32 } }
                let k = 32 - 8 * sz;
                c.set(BITS | k << 4, 0, if o { 0x801 } else { 0 }, (p as u32) << k)
            }
            _ => {
                let b = rm!(sz);
                if b == 0 { fault(0xC000_0094, 0) }
                if i.reg == 6 {
                    let n = match sz { 1 => (c.r[0] & 0xffff) as u64, 2 => (c.r[0] & 0xffff | c.r[2] << 16) as u64, _ => c.r[0] as u64 | (c.r[2] as u64) << 32 };
                    let (q, r) = (n / b as u64, n % b as u64);
                    if q >> (8 * sz) != 0 { fault(0xC000_0095, 0) }
                    divres(c, sz, q as u32, r as u32)
                } else {
                    let n = match sz { 1 => c.r[0] as i16 as i64, 2 => (c.r[0] & 0xffff | c.r[2] << 16) as i32 as i64, _ => (c.r[0] as u64 | (c.r[2] as u64) << 32) as i64 };
                    let b = sx(b, sz) as i64;
                    let q = n.wrapping_div(b); let r = n.wrapping_rem(b);
                    let k = 64 - 8 * sz;
                    if (q << k) >> k != q || n == i64::MIN && b == -1 { fault(0xC000_0095, 0) }
                    divres(c, sz, q as u32, r as u32)
                }
            }
        },
        0xfe | 0xff => match i.reg {
            0 | 1 => rmw!(sz, |a| incdec(c, i.reg == 1, a, sz)),
            2 => { let t = rm!(4); push(c, i.next); go!(t) }
            4 => { let t = rm!(4); go!(t) }
            6 => { let v = rm!(zs); if i.o16 { let sp = c.r[4].wrapping_sub(2); w16(sp, v); c.r[4] = sp } else { push(c, v) } }
            _ => fault(0xC000_001D, 0),
        },
        // ---- 0F ----
        0x10b => fault(0xC000_001D, 0),
        0x10d | 0x118..=0x11f => {}
        0x131 => { let t = tsc() as u64; c.r[0] = t as u32; c.r[2] = (t >> 32) as u32 }
        0x140..=0x14f => { let v = rm!(zs); if c.fl().cc(op & 15) != 0 { setr(c, i.reg, zs, v) } }
        0x180..=0x18f => go!(if c.fl().cc(op & 15) != 0 { i.imm } else { i.next }),
        0x190..=0x19f => wrm!(1, c.fl().cc(op & 15)),
        0x1a0 | 0x1a8 => push(c, if op == 0x1a0 { 0x3b } else { 0 }),
        0x1a1 | 0x1a9 => { pop(c); }
        0x1a2 => cpuid(c),
        0x1a3 | 0x1ab | 0x1b3 | 0x1bb | 0x1ba => {
            let bits = 8 * zs;
            let (o, n) = if op == 0x1ba { (i.reg as u32 & 3, i.imm) } else { (op >> 3 & 3, getr(c, i.reg, zs)) };
            let k = n & (bits - 1);
            let f = |a: u32| match o { 1 => a | 1 << k, 2 => a & !(1 << k), 3 => a ^ 1 << k, _ => a };
            let a;
            if i.isreg { a = getr(c, i.rm, zs); setr(c, i.rm, zs, f(a)) } else {
                let mut ad = ea(c, i);
                if op != 0x1ba { ad = ad.wrapping_add(((sx(n, zs) >> if zs == 4 { 5 } else { 4 }) as u32).wrapping_mul(zs)) }
                a = rdz(ad, zs); if o != 0 { wrz(ad, zs, f(a)) }
            }
            let fl = c.fl().arith() & !1 | a >> k & 1;
            c.set(RAW, fl, 0, 0)
        }
        0x1a4 | 0x1a5 | 0x1ac | 0x1ad => {
            let n = (if op & 1 == 0 { i.imm } else { c.r[1] }) & 31;
            if n != 0 {
                let b = getr(c, i.reg, zs); let bits = 8 * zs;
                rmw!(zs, |a| {
                    let (r, cf);
                    if op < 0x1a8 { let v = (a as u64) << bits | b as u64; let t = v << n; r = (t >> bits) as u32; cf = (v >> (2 * bits - n)) as u32 & 1 }
                    else { let v = (b as u64) << bits | a as u64; r = (v >> n) as u32; cf = (v >> (n - 1)) as u32 & 1 }
                    let k = 32 - bits; let r = r << k;
                    c.set(BITS | k << 4, 0, cf | ((r ^ a << k) >> 31) << 11, r);
                    r >> k
                })
            }
        }
        0x1ae => match i.reg {
            0 if !i.isreg => { let a = ea(c, i); w32(a, c.fcw | (c.fsw & 0x4700 | c.top << 11) << 16); w32(a + 4, 0xff); w64(a + 8, 0); w64(a + 16, 0); w32(a + 24, c.mxcsr); w32(a + 28, 0xffff);
                for k in 0..8 { st80(a + 32 + k * 16, *c.sti(k)); (chk(a + 160 + k * 16) as *mut core::arch::wasm32::v128).write_unaligned(c.xmm[k as usize]) } }
            1 if !i.isreg => { let a = ea(c, i); c.fcw = r16(a); let s = r16(a + 2); set_fsw(c, s); c.mxcsr = r32(a + 24);
                for k in 0..8 { *c.sti(k) = ld80(a + 32 + k * 16); c.xmm[k as usize] = (chk(a + 160 + k * 16) as *const core::arch::wasm32::v128).read_unaligned() } }
            2 if !i.isreg => c.mxcsr = r32(ea(c, i)),
            3 if !i.isreg => w32(ea(c, i), c.mxcsr),
            _ => {}
        },
        0x1af => { let a = rm!(zs); let b = getr(c, i.reg, zs); imul(c, i.reg, sx(a, zs), sx(b, zs), zs) }
        0x1b0 | 0x1b1 => { let old = getr(c, 0, sz); let n = getr(c, i.reg, sz); let mut o = 0;
            rmw!(sz, |a| { o = a; if a == old { n } else { a } }); alu(c, 7, old, o, sz); if o != old { setr(c, 0, sz, o) } }
        0x1b6 | 0x1b7 => { let v = rm!(sz.min(2)); setr(c, i.reg, zs, v) }
        0x1be | 0x1bf => { let s = 1 + (op & 1); let v = rm!(s); setr(c, i.reg, zs, sx(v, s) as u32) }
        0x1bc | 0x1bd => { let v = rm!(zs); let f = c.fl().arith() & !0x40;
            if v == 0 { c.set(RAW, f | 0x40, 0, 0) } else { c.set(RAW, f, 0, 0); setr(c, i.reg, zs, if op == 0x1bc { v.trailing_zeros() } else { 31 - v.leading_zeros() }) } }
        0x1c0 | 0x1c1 => { let b = getr(c, i.reg, sz); let mut o = 0; rmw!(sz, |a| { o = a; alu(c, 0, a, b, sz) });
            if i.isreg && i.reg == i.rm { } else { setr(c, i.reg, sz, o) } }
        0x1c7 if i.reg == 1 && !i.isreg => { let a = ea(c, i); let v = r64(a); let e = c.r[0] as u64 | (c.r[2] as u64) << 32;
            let mut f = c.fl().arith() & !0x40;
            if v == e { w64(a, c.r[3] as u64 | (c.r[1] as u64) << 32); f |= 0x40 } else { c.r[0] = v as u32; c.r[2] = (v >> 32) as u32 }
            c.set(RAW, f, 0, 0) }
        0x1c8..=0x1cf => { let n = (op & 7) as usize; c.r[n] = c.r[n].swap_bytes() }
        0x110..=0x117 | 0x128..=0x12f | 0x150..=0x17f | 0x1c2..=0x1c6 | 0x1d0..=0x1fe => if !crate::simd::exec(c, i) { fault(0xC000_001D, 0) },
        _ => fault(0xC000_001D, 0),
    }
    c.eip = i.next;
    SEQ
}
fn divres(c: &mut Cpu, sz: u32, q: u32, r: u32) {
    match sz { 1 => setr(c, 0, 2, q & 0xff | (r & 0xff) << 8), 2 => { setr(c, 0, 2, q); setr(c, 2, 2, r) } _ => { c.r[0] = q; c.r[2] = r } }
}
fn imul(c: &mut Cpu, d: u8, a: i32, b: i32, sz: u32) {
    let p = a as i64 * b as i64;
    let k = 64 - 8 * sz;
    let s = 32 - 8 * sz;
    c.set(BITS | s << 4, 0, if (p << k) >> k != p { 0x801 } else { 0 }, (p as u32) << s);
    setr(c, d, sz, p as u32)
}
