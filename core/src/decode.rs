//! Table-light IA-32 decoder shared by the interpreter and the compiler.
#[derive(Clone, Copy)]
pub struct Insn {
    pub ip: u32, pub next: u32,
    pub disp: u32, pub imm: u32, pub imm2: u32,
    /// 0x00..0xff one-byte map, 0x100.. for 0F xx
    pub op: u16,
    pub modrm: u8, pub reg: u8, pub rm: u8, pub isreg: bool,
    pub base: u8, pub idx: u8, pub scale: u8,
    pub seg: u8, pub rep: u8, pub o16: bool, pub a16: bool, pub bad: bool,
}
pub const NONE: u8 = 8;

const fn m1(op: u32) -> bool {
    match op {
        0..=0x3f => op & 7 < 4,
        0x62 | 0x63 | 0x69 | 0x6b | 0x80..=0x8f | 0xc0 | 0xc1 | 0xc4..=0xc7 | 0xd0..=0xd3 | 0xd8..=0xdf | 0xf6 | 0xf7 | 0xfe | 0xff => true,
        _ => false,
    }
}
const fn m2(op: u32) -> bool {
    !matches!(op, 0x04..=0x0c | 0x0e | 0x30..=0x3f | 0x77 | 0x80..=0x8f | 0xa0..=0xa2 | 0xa8..=0xaa | 0xc8..=0xcf | 0xff)
}
#[inline(always)] unsafe fn b(p: &mut u32) -> u32 { let v = *(*p as *const u8) as u32; *p += 1; v }
#[inline(always)] unsafe fn w(p: &mut u32) -> u32 { let v = (*p as *const u16).read_unaligned() as u32; *p += 2; v }
#[inline(always)] unsafe fn d(p: &mut u32) -> u32 { let v = (*p as *const u32).read_unaligned(); *p += 4; v }
#[inline(always)] unsafe fn sb(p: &mut u32) -> u32 { b(p) as i8 as i32 as u32 }

pub unsafe fn decode(ip: u32) -> Insn {
    let mut i = Insn { ip, next: ip, disp: 0, imm: 0, imm2: 0, op: 0, modrm: 0, reg: 0, rm: 0, isreg: true,
        base: NONE, idx: NONE, scale: 0, seg: 0, rep: 0, o16: false, a16: false, bad: false };
    if ip < crate::LOW { crate::fault(0xC000_0005, ip) }
    let p = &mut i.next;
    let mut op;
    loop {
        op = b(p);
        match op {
            0x66 => i.o16 = true,
            0x67 => i.a16 = true,
            0xf2 | 0xf3 => i.rep = op as u8,
            0x64 => i.seg = 1,
            0x65 => i.seg = 2,
            0x26 | 0x2e | 0x36 | 0x3e => i.seg = 0,
            0xf0 => {}
            _ => break,
        }
        if *p - ip > 14 { i.bad = true; return i }
    }
    let has;
    if op == 0x0f { op = b(p); has = m2(op); op |= 0x100 } else { has = m1(op) }
    i.op = op as u16;
    if has {
        let m = b(p);
        i.modrm = m as u8;
        i.reg = (m >> 3 & 7) as u8;
        let (md, rm) = (m >> 6, m & 7);
        i.rm = rm as u8;
        if md != 3 {
            i.isreg = false;
            if i.a16 {
                const T: [(u8, u8); 8] = [(3, 6), (3, 7), (5, 6), (5, 7), (6, 8), (7, 8), (5, 8), (3, 8)];
                let (x, y) = T[rm as usize];
                i.base = x; i.idx = y;
                if md == 0 && rm == 6 { i.base = NONE; i.disp = w(p) }
                else if md == 1 { i.disp = sb(p) } else if md == 2 { i.disp = w(p) }
            } else {
                let mut bs = rm;
                if rm == 4 {
                    let s = b(p);
                    bs = s & 7;
                    if s >> 3 & 7 != 4 { i.idx = (s >> 3 & 7) as u8; i.scale = (s >> 6) as u8 }
                }
                if md == 0 && bs == 5 { i.disp = d(p) } else {
                    i.base = bs as u8;
                    if md == 1 { i.disp = sb(p) } else if md == 2 { i.disp = d(p) }
                }
            }
        }
    }
    let z = i.o16;
    macro_rules! immz { () => { if z { w(p) } else { d(p) } } }
    match op {
        0..=0x3f if op & 7 == 4 => i.imm = b(p),
        0..=0x3f if op & 7 == 5 => i.imm = immz!(),
        0x68 | 0x69 | 0x81 | 0xa9 | 0xc7 | 0xb8..=0xbf => i.imm = immz!(),
        0x6a | 0x6b | 0x83 => i.imm = sb(p),
        0x80 | 0x82 | 0xa8 | 0xb0..=0xb7 | 0xc0 | 0xc1 | 0xc6 | 0xcd | 0xd4 | 0xd5 | 0xe4..=0xe7
        | 0x170..=0x173 | 0x1a4 | 0x1ac | 0x1ba | 0x1c2 | 0x1c4..=0x1c6 => i.imm = b(p),
        0x70..=0x7f | 0xeb | 0xe0..=0xe3 => { let r = sb(p); i.imm = p.wrapping_add(r) }
        0xe8 | 0xe9 | 0x180..=0x18f => {
            if z { let r = w(p) as i16 as i32 as u32; i.imm = p.wrapping_add(r) & 0xffff }
            else { let r = d(p); i.imm = p.wrapping_add(r) }
        }
        0xa0..=0xa3 => i.disp = if i.a16 { w(p) } else { d(p) },
        0xc2 | 0xca => i.imm = w(p),
        0xc8 => { i.imm = w(p); i.imm2 = b(p) }
        0x9a | 0xea => { i.imm = immz!(); i.imm2 = w(p) }
        0xf6 if i.reg < 2 => i.imm = b(p),
        0xf7 if i.reg < 2 => i.imm = immz!(),
        _ => {}
    }
    i
}
