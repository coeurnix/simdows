//! Software rasteriser: every GDI/DirectDraw pixel path is one generic row pipeline
//! (fetch -> key/alpha/rop -> store) with fast paths for plain copies and fills.
use core::arch::wasm32::*;
/// Surface: ptr, stride, format (1,4,8,15,16,24,32), palette ptr (256 x 0RGB)
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Surf { p: u32, stride: i32, fmt: u32, pal: u32 }
#[repr(C)]
pub struct Args {
    dst: Surf, src: Surf,
    pat: [u32; 64], porg: [i32; 2], // 8x8 pattern in 0RGB
    clip: [i32; 4],                 // l t r b
    key: u32, key2: u32, alpha: u32, mono: u32,
}
pub static mut A: Args = unsafe { core::mem::zeroed() };
const W: usize = 8192;
static mut S: [u32; W] = [0; W];
static mut D: [u32; W] = [0; W];
#[no_mangle] pub unsafe extern "C" fn args_ptr() -> *const Args { &raw const A }

#[inline] fn e5(v: u32) -> u32 { v << 3 | v >> 2 }
#[inline] fn e6(v: u32) -> u32 { v << 2 | v >> 4 }
#[inline(always)]
unsafe fn get(row: u32, f: u32, pal: u32, x: i32) -> u32 {
    let x = x as u32;
    match f {
        32 => *((row + x * 4) as *const u32),
        24 => { let p = row + x * 3; *(p as *const u8) as u32 | (*((p + 1) as *const u8) as u32) << 8 | (*((p + 2) as *const u8) as u32) << 16 }
        16 => { let v = *((row + x * 2) as *const u16) as u32; e5(v & 31) | e6(v >> 5 & 63) << 8 | e5(v >> 11) << 16 }
        15 => { let v = *((row + x * 2) as *const u16) as u32; e5(v & 31) | e5(v >> 5 & 31) << 8 | e5(v >> 10 & 31) << 16 }
        8 => *(pal as *const u32).add(*((row + x) as *const u8) as usize),
        155 => { let v = *((row + x * 2) as *const u16) as u32; e5(v & 31) | e5(v >> 5 & 31) << 8 | e5(v >> 10 & 31) << 16 | if v & 0x8000 != 0 { 0xff00_0000 } else { 0 } }
        44 => { let v = *((row + x * 2) as *const u16) as u32; (v & 15 | (v >> 4 & 15) << 8 | (v >> 8 & 15) << 16 | (v >> 12) << 24) * 17 }
        132 => { let v = *((row + x * 4) as *const u32); v & 0xff00ff00 | v >> 16 & 255 | (v & 255) << 16 }
        108 => *((row + x) as *const u8) as u32 * 0x10101 | 0xff00_0000,
        160 => (*((row + x) as *const u8) as u32) << 24,
        188 => { let v = *((row + x * 2) as *const u16) as u32; (v & 255) * 0x10101 | v >> 8 << 24 }
        4 => { let b = *((row + x / 2) as *const u8); *(pal as *const u32).add((if x & 1 == 0 { b >> 4 } else { b & 15 }) as usize) }
        _ => { let b = *((row + x / 8) as *const u8); *(pal as *const u32).add((b >> (7 - (x & 7)) & 1) as usize) }
    }
}
static mut NC: [u32; 2] = [!0, 0];
unsafe fn nearest(pal: u32, n: usize, c: u32) -> u32 {
    let c = c & 0xffffff;
    if NC[0] == c && NC[1] >> 8 == pal { return NC[1] & 0xff }
    let (mut best, mut bd) = (0, u32::MAX);
    for k in 0..n {
        let q = *(pal as *const u32).add(k);
        let f = |s: u32| { let d = (q >> s & 255) as i32 - (c >> s & 255) as i32; (d * d) as u32 };
        let d = f(0) + f(8) + f(16);
        if d < bd { bd = d; best = k as u32; if d == 0 { break } }
    }
    NC = [c, pal << 8 | best];
    best
}
#[inline(always)]
unsafe fn put(row: u32, f: u32, pal: u32, x: i32, c: u32) {
    let x = x as u32;
    match f {
        32 => *((row + x * 4) as *mut u32) = c,
        24 => { let p = row + x * 3; *(p as *mut u8) = c as u8; *((p + 1) as *mut u8) = (c >> 8) as u8; *((p + 2) as *mut u8) = (c >> 16) as u8 }
        16 => *((row + x * 2) as *mut u16) = ((c >> 3 & 31) | (c >> 10 & 63) << 5 | (c >> 19 & 31) << 11) as u16,
        15 => *((row + x * 2) as *mut u16) = ((c >> 3 & 31) | (c >> 11 & 31) << 5 | (c >> 19 & 31) << 10) as u16,
        155 => *((row + x * 2) as *mut u16) = ((c >> 3 & 31) | (c >> 11 & 31) << 5 | (c >> 19 & 31) << 10 | c >> 31 << 15) as u16,
        44 => *((row + x * 2) as *mut u16) = ((c >> 4 & 15) | (c >> 12 & 15) << 4 | (c >> 20 & 15) << 8 | c >> 28 << 12) as u16,
        132 => *((row + x * 4) as *mut u32) = c & 0xff00ff00 | c >> 16 & 255 | (c & 255) << 16,
        108 => *((row + x) as *mut u8) = ((c & 255) + (c >> 8 & 255) * 2 + (c >> 16 & 255) >> 2) as u8,
        160 => *((row + x) as *mut u8) = (c >> 24) as u8,
        188 => *((row + x * 2) as *mut u16) = ((c & 255) | c >> 24 << 8) as u16,
        8 => *((row + x) as *mut u8) = nearest(pal, 256, c) as u8,
        4 => { let p = (row + x / 2) as *mut u8; let v = nearest(pal, 16, c) as u8; *p = if x & 1 == 0 { *p & 15 | v << 4 } else { *p & 0xf0 | v } }
        _ => { let p = (row + x / 8) as *mut u8; let m = 0x80 >> (x & 7); if (if A.mono != 0 { c & 0xffffff == A.mono & 0xffffff } else { nearest(pal, 2, c) == 1 }) { *p |= m } else { *p &= !m } }
    }
}
fn rop3(r: u32, p: u32, s: u32, d: u32) -> u32 {
    match r {
        0xcc => s, 0xf0 => p, 0x88 => s & d, 0xee => s | d, 0x66 => s ^ d, 0x55 => !d, 0x5a => p ^ d, 0x33 => !s, 0 => 0, 0xff => !0,
        _ => {
            let mut o = 0;
            for k in 0..8 { if r >> k & 1 != 0 { o |= (if k & 4 != 0 { p } else { !p }) & (if k & 2 != 0 { s } else { !s }) & (if k & 1 != 0 { d } else { !d }) } }
            o
        }
    }
}
/// mode: 1 source colour key, 2 constant alpha, 4 per-pixel premultiplied alpha, 8 destination key,
/// 16 raw index copy (same palette), 32 bilinear
#[no_mangle]
pub unsafe extern "C" fn blt(dx: i32, dy: i32, dw: i32, dh: i32, sx: i32, sy: i32, sw: i32, sh: i32, rop: u32, mode: u32) {
    let (d, mut s) = (A.dst, A.src);
    let mut df = d.fmt;
    if mode & 16 != 0 && s.fmt == 8 { s.fmt = 8; }
    let (x0, x1) = (dx.min(dx + dw).max(A.clip[0]), dx.max(dx + dw).min(A.clip[2]).min(A.clip[0].max(0) + W as i32));
    let (y0, y1) = (dy.min(dy + dh).max(A.clip[1]), dy.max(dy + dh).min(A.clip[3]));
    if x0 >= x1 || y0 >= y1 { return }
    let n = (x1 - x0) as usize;
    let needs = (rop >> 2 ^ rop) & 0x33 != 0;
    let needd = (rop >> 1 ^ rop) & 0x55 != 0 || mode & 14 != 0;
    let needp = (rop >> 4 ^ rop) & 0x0f != 0;
    let unit = sw == dw && sh == dh;
    if unit && rop == 0xcc && s.fmt == d.fmt && mode & 15 == 0 && matches!(d.fmt, 15 | 16 | 24 | 32) || unit && rop == 0xcc && mode & 16 != 0 && mode & 15 == 0 && d.fmt == 8 && s.fmt == 8 {
        let b = if d.fmt == 15 { 2 } else { d.fmt as i32 / 8 };
        let up = d.p == s.p && sy < dy;
        for k in 0..(y1 - y0) {
            let y = if up { y1 - 1 - k } else { y0 + k };
            let a = (d.p as i32).wrapping_add(y.wrapping_mul(d.stride)) + x0 * b;
            let c = (s.p as i32).wrapping_add((y - dy + sy).wrapping_mul(s.stride)) + (x0 - dx + sx) * b;
            core::ptr::copy(c as *const u8, a as *mut u8, n * b as usize);
        }
        return;
    }
    let raw = mode & 16 != 0 && d.fmt == 8 && s.fmt == 8;
    let stepx = if dw == 0 { 0 } else { ((sw as i64) << 16) / dw as i64 };
    let stepy = if dh == 0 { 0 } else { ((sh as i64) << 16) / dh as i64 };
    let up = d.p == s.p && sy < dy && unit;
    if raw { df = 80 }
    let (k0, k1) = (A.key & 0xffffff, A.key2 & 0xffffff);
    for k in 0..(y1 - y0) {
        let y = if up { y1 - 1 - k } else { y0 + k };
        let drow = (d.p as i32).wrapping_add(y.wrapping_mul(d.stride)) as u32;
        if needs {
            let fy = if unit { sy + y - dy } else { let mut q = ((y - dy) as i64 * stepy + (stepy >> 1)) >> 16; if sh < 0 && dh > 0 { q -= 1; } sy + q as i32 };
            let srow = (s.p as i32).wrapping_add(fy.wrapping_mul(s.stride)) as u32;
            if raw { for q in 0..n { let sxx = if unit { sx + x0 - dx + q as i32 } else { sx + (((x0 - dx) as i64 + q as i64) * stepx + (stepx >> 1) >> 16) as i32 }; S[q] = *((srow as i32 + sxx) as *const u8) as u32 } }
            else if unit { let o = sx + x0 - dx;
                if s.fmt == 32 { core::ptr::copy((srow as i32 + o * 4) as *const u32, S.as_mut_ptr(), n) }
                else { macro_rules! l { ($f:expr) => { for q in 0..n { S[q] = get(srow, $f, s.pal, o + q as i32) } } }
                    match s.fmt { 8 => l!(8), 16 => l!(16), 15 => l!(15), 24 => l!(24), f => l!(f) } } }
            else if mode & 32 != 0 && sw > 0 && sh > 0 {
                let v = ((y - dy) as i64 * stepy + (stepy >> 1) - 32768).max(0);
                let (ya, fyv) = ((v >> 16) as i32, (v >> 8 & 255) as u32);
                let r0 = (s.p as i32).wrapping_add((sy + ya.min(sh - 1)).wrapping_mul(s.stride)) as u32;
                let r1 = (s.p as i32).wrapping_add((sy + (ya + 1).min(sh - 1)).wrapping_mul(s.stride)) as u32;
                for q in 0..n {
                    let u = (((x0 - dx) as i64 + q as i64) * stepx + (stepx >> 1) - 32768).max(0);
                    let (xa, fx) = ((u >> 16) as i32, (u >> 8 & 255) as u32);
                    let (xa, xb) = (sx + xa.min(sw - 1), sx + (xa + 1).min(sw - 1));
                    let m = |a: u32, b: u32, f: u32| lerp(a, b, f);
                    S[q] = m(m(get(r0, s.fmt, s.pal, xa), get(r0, s.fmt, s.pal, xb), fx), m(get(r1, s.fmt, s.pal, xa), get(r1, s.fmt, s.pal, xb), fx), fyv);
                }
            }
            else { for q in 0..n { let mut z = (((x0 - dx) as i64 + q as i64) * stepx + (stepx >> 1)) >> 16; if sw < 0 && dw > 0 { z -= 1 } S[q] = get(srow, s.fmt, s.pal, sx + z as i32) } }
        }
        if needd && !raw { for q in 0..n { D[q] = get(drow, d.fmt, d.pal, x0 + q as i32) } }
        if rop != 0xcc || needp {
            let py = ((y - A.porg[1]) & 7) as usize * 8;
            for q in 0..n { let p = A.pat[py + ((x0 + q as i32 - A.porg[0]) & 7) as usize]; S[q] = rop3(rop, p, S[q], D[q]) }
        }
        if mode & 4 != 0 {
            let ca = A.alpha;
            for q in 0..n { let v = S[q]; let a = (v >> 24) * ca / 255; let sv = lerp(0, v, ca + (ca >> 7)); S[q] = add4(sv, lerp(0, D[q], 256 - a - (a >> 7))) }
        } else if mode & 2 != 0 { let ca = A.alpha + (A.alpha >> 7); for q in 0..n { S[q] = lerp(D[q], S[q], ca) } }
        if mode & 9 == 0 {
            if df == 32 { core::ptr::copy(S.as_ptr(), (drow as i32 + x0 * 4) as *mut u32, n) }
            else if raw { for q in 0..n { *((drow as i32 + x0 + q as i32) as *mut u8) = S[q] as u8 } }
            else { macro_rules! l { ($f:expr) => { for q in 0..n { put(drow, $f, d.pal, x0 + q as i32, S[q]) } } }
                match df { 16 => l!(16), 24 => l!(24), 8 => l!(8), f => l!(f) } }
        } else if mode & 1 != 0 {
            for q in 0..n { let v = S[q] & 0xffffff; if v < k0 || v > k1 { if raw { *((drow as i32 + x0 + q as i32) as *mut u8) = v as u8 } else { put(drow, d.fmt, d.pal, x0 + q as i32, S[q]) } } }
        } else {
            for q in 0..n { let v = if raw { *((drow as i32 + x0 + q as i32) as *const u8) as u32 } else { D[q] & 0xffffff }; if v >= k0 && v <= k1 { if raw { *((drow as i32 + x0 + q as i32) as *mut u8) = S[q] as u8 } else { put(drow, d.fmt, d.pal, x0 + q as i32, S[q]) } } }
        }
    }
}
#[inline(always)] fn lerp(a: u32, b: u32, f: u32) -> u32 {
    let g = 256 - f;
    let rb = ((a & 0xff00ff) * g + (b & 0xff00ff) * f) >> 8 & 0xff00ff;
    let ag = ((a >> 8 & 0xff00ff) * g + (b >> 8 & 0xff00ff) * f) & 0xff00ff00;
    rb | ag
}
#[inline(always)] fn add4(a: u32, b: u32) -> u32 { u32x4_extract_lane::<0>(u8x16_add_sat(u32x4_splat(a), u32x4_splat(b))) }

/// Raw-value fill (value already in surface format) for 8/16/32 bpp; others take the 0RGB path.
#[no_mangle]
pub unsafe extern "C" fn fill(x: i32, y: i32, w: i32, h: i32, c: u32, raw: u32) {
    let d = A.dst;
    let (x0, x1, y0, y1) = (x.max(A.clip[0]), (x + w).min(A.clip[2]), y.max(A.clip[1]), (y + h).min(A.clip[3]));
    if x0 >= x1 { return }
    for yy in y0..y1 {
        let row = (d.p as i32).wrapping_add(yy.wrapping_mul(d.stride)) as u32;
        match d.fmt {
            32 => core::slice::from_raw_parts_mut((row as i32 + x0 * 4) as *mut u32, (x1 - x0) as usize).fill(c),
            15 | 16 if raw != 0 => core::slice::from_raw_parts_mut((row as i32 + x0 * 2) as *mut u16, (x1 - x0) as usize).fill(c as u16),
            8 => { let v = if raw != 0 { c } else { nearest(d.pal, 256, c) }; core::ptr::write_bytes((row as i32 + x0) as *mut u8, v as u8, (x1 - x0) as usize) }
            f => for q in x0..x1 { put(row, f, d.pal, q, c) },
        }
    }
}
/// Blend an 8-bit coverage mask.
#[no_mangle]
pub unsafe extern "C" fn glyph(x: i32, y: i32, w: i32, h: i32, mask: u32, stride: i32, c: u32) {
    let d = A.dst;
    for yy in y.max(A.clip[1])..(y + h).min(A.clip[3]) {
        let row = (d.p as i32).wrapping_add(yy.wrapping_mul(d.stride)) as u32;
        let m = mask as i32 + (yy - y) * stride - x;
        for xx in x.max(A.clip[0])..(x + w).min(A.clip[2]) {
            let a = *((m + xx) as *const u8) as u32;
            if a == 0 { continue }
            if a > 250 || d.fmt <= 8 { if a > 127 { put(row, d.fmt, d.pal, xx, c) } continue }
            let o = get(row, d.fmt, d.pal, xx);
            put(row, d.fmt, d.pal, xx, lerp(o, c, a + (a >> 7)));
        }
    }
}
/// rop2: 1..16 as in GDI (R2_*), 13 = copy
#[no_mangle]
pub unsafe extern "C" fn pixel(x: i32, y: i32, c: u32, rop2: u32) {
    if x < A.clip[0] || y < A.clip[1] || x >= A.clip[2] || y >= A.clip[3] { return }
    let d = A.dst;
    let row = (d.p as i32).wrapping_add(y.wrapping_mul(d.stride)) as u32;
    if rop2 == 13 { return put(row, d.fmt, d.pal, x, c) }
    let o = get(row, d.fmt, d.pal, x);
    let t = rop2 - 1;
    let mut v = 0;
    for k in 0..4 { if t >> k & 1 != 0 { v |= (if k & 2 != 0 { c } else { !c }) & (if k & 1 != 0 { o } else { !o }) } }
    put(row, d.fmt, d.pal, x, v & 0xffffff)
}
#[no_mangle]
pub unsafe extern "C" fn getpixel(x: i32, y: i32) -> u32 {
    let d = A.dst;
    get((d.p as i32).wrapping_add(y.wrapping_mul(d.stride)) as u32, d.fmt, d.pal, x) & 0xffffff
}
/// Bresenham segment, last point excluded. style: 32-bit dash pattern (all ones = solid)
#[no_mangle]
pub unsafe extern "C" fn line(mut x: i32, mut y: i32, x1: i32, y1: i32, c: u32, rop2: u32, style: u32) {
    let (dx, dy) = ((x1 - x).abs(), -(y1 - y).abs());
    let (sx, sy) = (if x < x1 { 1 } else { -1 }, if y < y1 { 1 } else { -1 });
    let mut e = dx + dy;
    let mut k = 0;
    if dx - dy > 100_000 { return }
    while x != x1 || y != y1 {
        if style >> (k & 31) & 1 != 0 { pixel(x, y, c, rop2) }
        k += 1;
        let t = 2 * e;
        if t >= dy { e += dy; x += sx }
        if t <= dx { e += dx; y += sy }
    }
}
/// Convert a rectangle of the source surface to RGBA8 for upload; alpha 255 unless keep.
#[no_mangle]
pub unsafe extern "C" fn to_rgba(x: i32, y: i32, w: i32, h: i32, out: u32, keep: u32) {
    let s = A.src;
    let am = if keep != 0 { 0 } else { 0xff00_0000 };
    let mut o = out;
    for yy in y..y + h {
        let row = (s.p as i32).wrapping_add(yy.wrapping_mul(s.stride)) as u32;
        let mut q = 0;
        if s.fmt == 32 && keep < 2 {
            while q + 4 <= w {
                let v = *((row as i32 + (x + q) * 4) as *const v128);
                let v = i8x16_shuffle::<2, 1, 0, 3, 6, 5, 4, 7, 10, 9, 8, 11, 14, 13, 12, 15>(v, v);
                *(o as *mut v128) = v128_or(v, u32x4_splat(am));
                q += 4; o += 16;
            }
        }
        while q < w {
            let mut v = get(row, s.fmt, s.pal, x + q);
            if keep == 2 { let k = v & 0xffffff; v = if k >= A.key & 0xffffff && k <= A.key2 & 0xffffff { 0 } else { v | 0xff00_0000 } }
            *(o as *mut u32) = (v & 0xff00ff00) | (v >> 16 & 255) | (v & 255) << 16 | am;
            q += 1; o += 4;
        }
    }
}
