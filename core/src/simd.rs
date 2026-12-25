//! MMX / SSE / SSE2 semantics on WASM SIMD.
use crate::decode::*;
use crate::interp::*;
use crate::*;
use core::arch::wasm32::*;

#[inline] pub fn dup(q: u64) -> v128 { u64x2(q, 0) }
#[inline] fn lo(v: v128) -> u64 { u64x2_extract_lane::<0>(v) }
#[inline] fn hi(v: v128) -> u64 { u64x2_extract_lane::<1>(v) }
unsafe fn ld(a: u32) -> v128 { (chk(a) as *const v128).read_unaligned() }
unsafe fn st(a: u32, v: v128) { (chk(a) as *mut v128).write_unaligned(v) }
#[inline] fn f0(v: v128) -> f32 { f32x4_extract_lane::<0>(v) }
#[inline] fn d0(v: v128) -> f64 { f64x2_extract_lane::<0>(v) }
#[inline] fn low32(a: v128, b: v128) -> v128 { i8x16_shuffle::<16, 17, 18, 19, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15>(a, b) }
#[inline] fn low64(a: v128, b: v128) -> v128 { i64x2_shuffle::<2, 1>(a, b) }
fn cvt(c: &Cpu, v: f64, trunc: bool) -> u32 {
    let r = round(if trunc { 0xc00 } else { c.mxcsr >> 3 & 0xc00 }, v);
    if r >= -2147483648.0 && r < 2147483648.0 { r as i32 as u32 } else { 0x8000_0000 }
}
fn cmp(p: u32, a: v128, b: v128, dbl: bool) -> v128 {
    macro_rules! f { ($e:ident,$l:ident,$le:ident,$n:ident) => { match p & 3 { 0 => $e(a, b), 1 => $l(a, b), 2 => $le(a, b), _ => v128_or($n(a, a), $n(b, b)) } } }
    let r = if dbl { f!(f64x2_eq, f64x2_lt, f64x2_le, f64x2_ne) } else { f!(f32x4_eq, f32x4_lt, f32x4_le, f32x4_ne) };
    if p & 4 != 0 { v128_not(r) } else { r }
}
/// Packed-integer operation shared by MMX (low lane, x=false) and SSE2.
fn pint(op: u32, a: v128, b: v128, x: bool) -> Option<v128> {
    let n = if lo(b) > 255 { 255 } else { lo(b) as u32 };
    // For MMX packs the halves come from the two 64-bit operands.
    let pk = |f: fn(v128, v128) -> v128| if x { f(a, b) } else { let r = i64x2_shuffle::<0, 2>(a, b); f(r, r) };
    Some(match op {
        0x60 => i8x16_shuffle::<0, 16, 1, 17, 2, 18, 3, 19, 4, 20, 5, 21, 6, 22, 7, 23>(a, b),
        0x61 => i16x8_shuffle::<0, 8, 1, 9, 2, 10, 3, 11>(a, b),
        0x62 => i32x4_shuffle::<0, 4, 1, 5>(a, b),
        0x6c => i64x2_shuffle::<0, 2>(a, b),
        0x6d => i64x2_shuffle::<1, 3>(a, b),
        0x68..=0x6a => {
            let r = if x { match op { 0x68 => i8x16_shuffle::<8, 24, 9, 25, 10, 26, 11, 27, 12, 28, 13, 29, 14, 30, 15, 31>(a, b),
                    0x69 => i16x8_shuffle::<4, 12, 5, 13, 6, 14, 7, 15>(a, b), _ => i32x4_shuffle::<2, 6, 3, 7>(a, b) } }
                else { let t = pint(op - 8, a, b, true)?; i64x2_shuffle::<1, 1>(t, t) };
            r
        }
        0x63 => pk(i8x16_narrow_i16x8), 0x67 => pk(u8x16_narrow_i16x8), 0x6b => pk(i16x8_narrow_i32x4),
        0x64 => i8x16_gt(a, b), 0x65 => i16x8_gt(a, b), 0x66 => i32x4_gt(a, b),
        0x74 => i8x16_eq(a, b), 0x75 => i16x8_eq(a, b), 0x76 => i32x4_eq(a, b),
        0xd1 => if n > 15 { u64x2(0, 0) } else { u16x8_shr(a, n) }, 0xd2 => if n > 31 { u64x2(0, 0) } else { u32x4_shr(a, n) },
        0xd3 => if n > 63 { u64x2(0, 0) } else { u64x2_shr(a, n) },
        0xe1 => i16x8_shr(a, n.min(15)), 0xe2 => i32x4_shr(a, n.min(31)),
        0xf1 => if n > 15 { u64x2(0, 0) } else { i16x8_shl(a, n) }, 0xf2 => if n > 31 { u64x2(0, 0) } else { i32x4_shl(a, n) },
        0xf3 => if n > 63 { u64x2(0, 0) } else { i64x2_shl(a, n) },
        0xd4 => i64x2_add(a, b), 0xd5 => i16x8_mul(a, b),
        0xd8 => u8x16_sub_sat(a, b), 0xd9 => u16x8_sub_sat(a, b), 0xda => u8x16_min(a, b), 0xdb => v128_and(a, b),
        0xdc => u8x16_add_sat(a, b), 0xdd => u16x8_add_sat(a, b), 0xde => u8x16_max(a, b), 0xdf => v128_andnot(b, a),
        0xe0 => u8x16_avgr(a, b), 0xe3 => u16x8_avgr(a, b),
        0xe4 | 0xe5 => { let (l, h) = if op == 0xe4 { (u32x4_extmul_low_u16x8(a, b), u32x4_extmul_high_u16x8(a, b)) } else { (i32x4_extmul_low_i16x8(a, b), i32x4_extmul_high_i16x8(a, b)) };
            i16x8_shuffle::<1, 3, 5, 7, 9, 11, 13, 15>(l, h) }
        0xe8 => i8x16_sub_sat(a, b), 0xe9 => i16x8_sub_sat(a, b), 0xea => i16x8_min(a, b), 0xeb => v128_or(a, b),
        0xec => i8x16_add_sat(a, b), 0xed => i16x8_add_sat(a, b), 0xee => i16x8_max(a, b), 0xef => v128_xor(a, b),
        0xf4 => u64x2(lo(a) as u32 as u64 * lo(b) as u32 as u64, hi(a) as u32 as u64 * hi(b) as u32 as u64),
        0xf5 => i32x4_dot_i16x8(a, b),
        0xf6 => { let d = v128_or(u8x16_sub_sat(a, b), u8x16_sub_sat(b, a)); let s = u32x4_extadd_pairwise_u16x8(u16x8_extadd_pairwise_u8x16(d));
            u64x2(u32x4_extract_lane::<0>(s) as u64 + u32x4_extract_lane::<1>(s) as u64, u32x4_extract_lane::<2>(s) as u64 + u32x4_extract_lane::<3>(s) as u64) }
        0xf8 => i8x16_sub(a, b), 0xf9 => i16x8_sub(a, b), 0xfa => i32x4_sub(a, b), 0xfb => i64x2_sub(a, b),
        0xfc => i8x16_add(a, b), 0xfd => i16x8_add(a, b), 0xfe => i32x4_add(a, b),
        _ => return None,
    })
}
fn arr4(v: v128) -> [u32; 4] { unsafe { core::mem::transmute(v) } }
fn arr8(v: v128) -> [u16; 8] { unsafe { core::mem::transmute(v) } }

pub unsafe fn exec(c: &mut Cpu, i: &Insn) -> bool {
    let op = i.op as u32 & 0xff;
    let (r, m) = (i.reg as usize, i.rm as usize);
    // prefix class: 0 none (ps), 1 = 66 (pd), 2 = F3 (ss), 3 = F2 (sd)
    let p = if i.rep == 0xf3 { 2 } else if i.rep == 0xf2 { 3 } else if i.o16 { 1 } else { 0 };
    macro_rules! src { ($n:expr) => { if i.isreg { c.xmm[m] } else { let a = ea(c, i); match $n { 4 => u32x4(r32(a), 0, 0, 0), 8 => dup(r64(a)), _ => ld(a) } } } }
    macro_rules! mmsrc { () => { if i.isreg { c.mm[m] } else { r64(ea(c, i)) } } }
    let fsz = [16, 16, 4, 8][p];
    let d = c.xmm[r];
    macro_rules! fop { ($s:ident,$d:ident) => {{ let b = src!(fsz); c.xmm[r] = match p { 0 => $s(d, b), 1 => $d(d, b), 2 => low32(d, $s(d, b)), _ => low64(d, $d(d, b)) } }} }
    // x86 min/max return the second operand on NaN/equal: pmin(b,a)
    match op {
        0x10 | 0x28 | 0x6f if !(op == 0x6f && p == 0) => { let b = src!(if op == 0x10 { fsz } else { 16 });
            c.xmm[r] = if op == 0x10 && i.isreg { match p { 2 => low32(d, b), 3 => low64(d, b), _ => b } } else { b } }
        0x11 | 0x29 | 0x2b | 0xe7 | 0x7f if !((op == 0x7f || op == 0xe7) && p == 0) => {
            let n = if op == 0x11 { fsz } else { 16 };
            if i.isreg { let e = c.xmm[m]; c.xmm[m] = match n { 4 => low32(e, d), 8 => low64(e, d), _ => d } }
            else { let a = ea(c, i); match n { 4 => w32(a, arr4(d)[0]), 8 => w64(a, lo(d)), _ => st(a, d) } } }
        0x6f => c.mm[r] = mmsrc!(),
        0x7f | 0xe7 => { let v = c.mm[r]; if i.isreg { c.mm[m] = v } else { w64(ea(c, i), v) } }
        0x12 => c.xmm[r] = if i.isreg { i64x2_shuffle::<3, 1>(d, c.xmm[m]) } else { low64(d, dup(r64(ea(c, i)))) },
        0x16 => c.xmm[r] = if i.isreg { i64x2_shuffle::<0, 2>(d, c.xmm[m]) } else { i64x2_shuffle::<0, 2>(d, dup(r64(ea(c, i)))) },
        0x13 => w64(ea(c, i), lo(d)),
        0x17 => w64(ea(c, i), hi(d)),
        0x14 => { let b = src!(16); c.xmm[r] = if p == 1 { i64x2_shuffle::<0, 2>(d, b) } else { i32x4_shuffle::<0, 4, 1, 5>(d, b) } }
        0x15 => { let b = src!(16); c.xmm[r] = if p == 1 { i64x2_shuffle::<1, 3>(d, b) } else { i32x4_shuffle::<2, 6, 3, 7>(d, b) } }
        0x2a => match p {
            2 | 3 => { let v = (if i.isreg { c.r[m] } else { r32(ea(c, i)) }) as i32; c.xmm[r] = if p == 2 { f32x4_replace_lane::<0>(d, v as f32) } else { f64x2_replace_lane::<0>(d, v as f64) } }
            _ => { let q = mmsrc!(); let (a, b) = (q as u32 as i32, (q >> 32) as u32 as i32); c.xmm[r] = if p == 0 { f32x4_replace_lane::<1>(f32x4_replace_lane::<0>(d, a as f32), b as f32) } else { f64x2(a as f64, b as f64) } }
        },
        0x2c | 0x2d => { let t = op == 0x2c; match p {
            2 => { let b = src!(4); c.r[r] = cvt(c, f0(b) as f64, t) }
            3 => { let b = src!(8); c.r[r] = cvt(c, d0(b), t) }
            0 => { let b = src!(8); c.mm[r] = cvt(c, f0(b) as f64, t) as u64 | (cvt(c, f32x4_extract_lane::<1>(b) as f64, t) as u64) << 32 }
            _ => { let b = src!(16); c.mm[r] = cvt(c, d0(b), t) as u64 | (cvt(c, f64x2_extract_lane::<1>(b), t) as u64) << 32 }
        } }
        0x2e | 0x2f => { let (x, y) = if p == 1 { (d0(d), d0(src!(8))) } else { (f0(d) as f64, f0(src!(4)) as f64) };
            c.set(RAW, if x < y { 1 } else if x == y { 0x40 } else if x > y { 0 } else { 0x45 }, 0, 0) }
        0x50 => c.r[r] = if p == 1 { i64x2_bitmask(c.xmm[m]) as u32 } else { i32x4_bitmask(c.xmm[m]) as u32 },
        0x51 => { let b = src!(fsz); c.xmm[r] = match p { 0 => f32x4_sqrt(b), 1 => f64x2_sqrt(b), 2 => low32(d, f32x4_sqrt(b)), _ => low64(d, f64x2_sqrt(b)) } }
        0x52 | 0x53 => { let b = src!(fsz); let one = f32x4_splat(1.0); let v = f32x4_div(one, if op == 0x52 { f32x4_sqrt(b) } else { b }); c.xmm[r] = if p == 2 { low32(d, v) } else { v } }
        0x54 => { let b = src!(16); c.xmm[r] = v128_and(d, b) }
        0x55 => { let b = src!(16); c.xmm[r] = v128_andnot(b, d) }
        0x56 => { let b = src!(16); c.xmm[r] = v128_or(d, b) }
        0x57 => { let b = src!(16); c.xmm[r] = v128_xor(d, b) }
        0x58 => fop!(f32x4_add, f64x2_add), 0x59 => fop!(f32x4_mul, f64x2_mul), 0x5c => fop!(f32x4_sub, f64x2_sub), 0x5e => fop!(f32x4_div, f64x2_div),
        0x5d => { let b = src!(fsz); c.xmm[r] = match p { 0 => f32x4_pmin(b, d), 1 => f64x2_pmin(b, d), 2 => low32(d, f32x4_pmin(b, d)), _ => low64(d, f64x2_pmin(b, d)) } }
        0x5f => { let b = src!(fsz); c.xmm[r] = match p { 0 => f32x4_pmax(b, d), 1 => f64x2_pmax(b, d), 2 => low32(d, f32x4_pmax(b, d)), _ => low64(d, f64x2_pmax(b, d)) } }
        0x5a => c.xmm[r] = match p { 0 => f64x2_promote_low_f32x4(src!(8)), 1 => f32x4_demote_f64x2_zero(src!(16)),
            2 => { let b = src!(4); f64x2_replace_lane::<0>(d, f0(b) as f64) } _ => { let b = src!(8); f32x4_replace_lane::<0>(d, d0(b) as f32) } },
        0x5b => { let b = src!(16); c.xmm[r] = if p == 0 { f32x4_convert_i32x4(b) } else { let mut o = [0u32; 4]; let q: [f32; 4] = core::mem::transmute(b); for k in 0..4 { o[k] = cvt(c, q[k] as f64, p == 2) } core::mem::transmute(o) } }
        0xe6 => { let b = src!(if p == 2 { 8 } else { 16 }); c.xmm[r] = if p == 2 { f64x2_convert_low_i32x4(b) } else { u32x4(cvt(c, d0(b), p == 1), cvt(c, f64x2_extract_lane::<1>(b), p == 1), 0, 0) } }
        0x6e => { let v = if i.isreg { c.r[m] } else { r32(ea(c, i)) }; if p == 1 { c.xmm[r] = u32x4(v, 0, 0, 0) } else { c.mm[r] = v as u64 } }
        0x7e if p == 2 => { let v = src!(8); c.xmm[r] = dup(lo(v)) }
        0x7e => { let v = if p == 1 { arr4(d)[0] } else { c.mm[r] as u32 }; if i.isreg { c.r[m] = v } else { w32(ea(c, i), v) } }
        0xd6 => match p { 1 => if i.isreg { c.xmm[m] = dup(lo(d)) } else { w64(ea(c, i), lo(d)) }, 2 => c.xmm[r] = dup(c.mm[m]), _ => c.mm[r] = lo(c.xmm[m]) },
        0x70 => { let k = i.imm; let s = |n: u32| (k >> (2 * n) & 3) as usize; if p == 0 { let q = arr8(dup(mmsrc!())); c.mm[r] = lo(core::mem::transmute([q[s(0)], q[s(1)], q[s(2)], q[s(3)], 0, 0, 0, 0])) } else {
            let b = src!(16); c.xmm[r] = match p { 1 => { let q = arr4(b); u32x4(q[s(0)], q[s(1)], q[s(2)], q[s(3)]) }
                3 => { let q = arr8(b); core::mem::transmute([q[s(0)], q[s(1)], q[s(2)], q[s(3)], q[4], q[5], q[6], q[7]]) }
                _ => { let q = arr8(b); core::mem::transmute([q[0], q[1], q[2], q[3], q[4 + s(0)], q[4 + s(1)], q[4 + s(2)], q[4 + s(3)]]) } } } }
        0x71..=0x73 => { // shift by immediate, operand in rm
            let n = i.imm;
            if op == 0x73 && (i.reg == 3 || i.reg == 7) { let q = u128::from_le_bytes(core::mem::transmute(c.xmm[m])); let q = if n > 15 { 0 } else if i.reg == 3 { q >> (8 * n) } else { q << (8 * n) }; c.xmm[m] = core::mem::transmute(q.to_le_bytes()); return true }
            let o = (match i.reg { 2 => 0xd0, 4 => 0xe0, _ => 0xf0 }) + (op - 0x70);
            if p == 1 { match pint(o, c.xmm[m], dup(n as u64), true) { Some(v) => c.xmm[m] = v, None => return false } }
            else { match pint(o, dup(c.mm[m]), dup(n as u64), false) { Some(v) => c.mm[m] = lo(v), None => return false } } }
        0x77 => {}
        0xc2 => { let b = src!(fsz); let v = cmp(i.imm, d, b, p & 1 == 1); c.xmm[r] = match p { 2 => low32(d, v), 3 => low64(d, v), _ => v } }
        0xc3 => w32(ea(c, i), c.r[r]),
        0xc4 => { let v = (if i.isreg { c.r[m] } else { r16(ea(c, i)) }) as u16; if p == 1 { let mut q = arr8(d); q[i.imm as usize & 7] = v; c.xmm[r] = core::mem::transmute(q) } else { let s = (i.imm & 3) * 16; c.mm[r] = c.mm[r] & !(0xffff << s) | (v as u64) << s } }
        0xc5 => c.r[r] = if p == 1 { arr8(c.xmm[m])[i.imm as usize & 7] as u32 } else { (c.mm[m] >> ((i.imm & 3) * 16)) as u32 & 0xffff },
        0xc6 => { let b = src!(16); let k = i.imm; c.xmm[r] = if p == 1 { u64x2(if k & 1 == 0 { lo(d) } else { hi(d) }, if k & 2 == 0 { lo(b) } else { hi(b) }) } else { let (x, y) = (arr4(d), arr4(b)); u32x4(x[k as usize & 3], x[k as usize >> 2 & 3], y[k as usize >> 4 & 3], y[k as usize >> 6 & 3]) } }
        0xd7 => c.r[r] = if p == 1 { i8x16_bitmask(c.xmm[m]) as u32 } else { i8x16_bitmask(dup(c.mm[m])) as u32 & 0xff },
        0xf7 => { let a = c.r[7]; let (s, k, n): ([u8; 16], [u8; 16], u32) = if p == 1 { (core::mem::transmute(d), core::mem::transmute(c.xmm[m]), 16) } else { (core::mem::transmute(dup(c.mm[r])), core::mem::transmute(dup(c.mm[m])), 8) };
            for j in 0..n { if k[j as usize] & 0x80 != 0 { w8(a + j, s[j as usize] as u32) } } }
        _ => if p == 1 { let b = src!(16); match pint(op, d, b, true) { Some(v) => c.xmm[r] = v, None => return false } }
            else { let b = dup(if i.isreg { c.mm[m] } else if (0x60..=0x62).contains(&op) { r32(ea(c, i)) as u64 } else { r64(ea(c, i)) });
                match pint(op, dup(c.mm[r]), b, false) { Some(v) => c.mm[r] = lo(v), None => return false } },
    }
    true
}
