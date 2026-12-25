#![allow(unused_assignments, unused_parens)]
//! Simdows core: x86 decoder, interpreter, x86->WASM region compiler and software rasteriser.
//!
//! Memory model: a guest linear address *is* a WASM linear-memory address. Everything the core
//! owns lives below 4 MiB (`LOW`); guest images, heaps and stacks live above it. Every guest access
//! is biased by `LOW` so that null/low pointers wrap to >4 GiB and trap in hardware.
#![no_std]
#![allow(static_mut_refs, clippy::missing_safety_doc)]
mod decode;
mod interp;
mod jit;
mod raster;
mod simd;

pub const LOW: u32 = 0x40_0000;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! { core::arch::wasm32::unreachable() }

#[link(wasm_import_module = "e")]
extern "C" {
    /// Raise a guest exception. The host throws, unwinding all WASM frames.
    pub fn fault(code: u32, info: u32) -> !;
    /// Run a high-level API thunk; returns next eip or 0 to unwind to the scheduler.
    pub fn hle(eip: u32) -> u32;
    pub fn math(op: u32, a: f64, b: f64) -> f64;
    /// Install a freshly generated module in a table slot. Returns 0 on failure.
    pub fn install(ptr: *const u8, len: u32, slot: u32) -> u32;
    /// Reset a slot to the generic dispatcher.
    pub fn uninstall(slot: u32);
    /// Grow the table by n slots pre-filled with `enter`; returns first index.
    pub fn grow(n: u32) -> u32;
    pub fn tsc() -> f64;
}

#[repr(C, align(16))]
pub struct Cpu {
    pub r: [u32; 8],  // 0
    pub eip: u32,     // 32
    pub fk: u32,      // 36 lazy flag kind | shift<<4
    pub fa: u32,      // 40
    pub fb: u32,      // 44
    pub fr: u32,      // 48
    pub df: u32,      // 52 (+1 / -1)
    pub fs: u32,      // 56 TEB base
    pub budget: i32,  // 60
    pub top: u32,     // 64
    pub fcw: u32,     // 68
    pub fsw: u32,     // 72 condition codes only
    pub mxcsr: u32,   // 76
    pub stop: u32,    // 80
    pub misc: u32,    // 84 other EFLAGS bits
    pub pad: [u32; 2],
    pub st: [f64; 8], // 96
    pub sh: [i64; 8], // 160 exact integer shadow of FILD m64
    pub mm: [u64; 8], // 224
    pub xmm: [core::arch::wasm32::v128; 8], // 288
} // 416 bytes

pub static mut C: Cpu = unsafe { core::mem::zeroed() };
/// Page attributes: bit0 writable, bit1 executable, bit2 committed.
pub static mut PAGES: [u8; 1 << 20] = [0; 1 << 20];
pub static mut HLE_LO: u32 = 0;
pub static mut HLE_HI: u32 = 0;

#[no_mangle]
pub unsafe extern "C" fn cpu_ptr() -> *const Cpu { &raw const C }
#[no_mangle]
pub unsafe extern "C" fn pages_ptr() -> *const u8 { &raw const PAGES as *const u8 }
#[no_mangle]
pub unsafe extern "C" fn set_hle(lo: u32, hi: u32) { HLE_LO = lo; HLE_HI = hi }

// ---- lazy flags ------------------------------------------------------------------------------
pub const RAW: u32 = 0;
pub const ADD: u32 = 1;
pub const SUB: u32 = 2;
pub const LOG: u32 = 3;
pub const INC: u32 = 4;
pub const DEC: u32 = 5;
pub const ADC: u32 = 6;
pub const SBB: u32 = 7;
pub const BITS: u32 = 8;

#[derive(Clone, Copy)]
pub struct Fl { pub k: u32, pub a: u32, pub b: u32, pub r: u32 }
impl Fl {
    #[inline] pub fn cf(self) -> u32 {
        let Fl { k, a, b, r } = self;
        match k & 15 {
            RAW => a & 1,
            ADD => (r < a) as u32,
            SUB => (a < b) as u32,
            LOG => 0,
            ADC => ((a & b) | ((a | b) & !r)) >> 31,
            SBB => ((!a & b) | ((!a | b) & r)) >> 31,
            _ => b & 1,
        }
    }
    #[inline] pub fn of(self) -> u32 {
        let Fl { k, a, b, r } = self;
        match k & 15 {
            RAW => a >> 11 & 1,
            ADD | ADC => ((a ^ r) & (b ^ r)) >> 31,
            SUB | SBB => ((a ^ b) & (a ^ r)) >> 31,
            LOG => 0,
            INC => (r == 0x8000_0000) as u32,
            DEC => (r == 0x8000_0000u32.wrapping_sub(1 << (k >> 4))) as u32,
            _ => b >> 11 & 1,
        }
    }
    #[inline] pub fn zf(self) -> u32 { if self.k & 15 == RAW { self.a >> 6 & 1 } else { (self.r == 0) as u32 } }
    #[inline] pub fn sf(self) -> u32 { if self.k & 15 == RAW { self.a >> 7 & 1 } else { self.r >> 31 } }
    #[inline] pub fn pf(self) -> u32 {
        if self.k & 15 == RAW { self.a >> 2 & 1 } else { !((self.r >> (self.k >> 4)) & 0xff).count_ones() & 1 }
    }
    #[inline] pub fn af(self) -> u32 {
        let Fl { k, a, b, r } = self;
        let s = k >> 4;
        match k & 15 {
            RAW => a >> 4 & 1,
            ADD | SUB | ADC | SBB => (a ^ b ^ r) >> (s + 4) & 1,
            INC => ((r >> s) & 15 == 0) as u32,
            DEC => ((r >> s) & 15 == 15) as u32,
            _ => 0,
        }
    }
    #[inline] pub fn cc(self, n: u32) -> u32 {
        (match n >> 1 & 7 {
            0 => self.of(),
            1 => self.cf(),
            2 => self.zf(),
            3 => self.cf() | self.zf(),
            4 => self.sf(),
            5 => self.pf(),
            6 => self.sf() ^ self.of(),
            _ => (self.sf() ^ self.of()) | self.zf(),
        }) ^ (n & 1)
    }
    pub fn arith(self) -> u32 {
        self.cf() | self.pf() << 2 | self.af() << 4 | self.zf() << 6 | self.sf() << 7 | self.of() << 11
    }
}
impl Cpu {
    #[inline(always)] pub fn fl(&self) -> Fl { Fl { k: self.fk, a: self.fa, b: self.fb, r: self.fr } }
    #[inline(always)] pub fn set(&mut self, k: u32, a: u32, b: u32, r: u32) { self.fk = k; self.fa = a; self.fb = b; self.fr = r }
    pub fn eflags(&self) -> u32 { self.fl().arith() | 0x202 | self.misc | (self.df >> 31) << 10 }
    pub fn set_eflags(&mut self, v: u32) {
        self.fk = RAW; self.fa = v & 0x8d5;
        self.df = if v & 0x400 != 0 { !0 } else { 1 };
        self.misc = v & 0x24_0000;
    }
}
#[no_mangle]
pub extern "C" fn cond(cc: u32, k: u32, a: u32, b: u32, r: u32) -> u32 { Fl { k, a, b, r }.cc(cc) }
#[no_mangle]
pub unsafe extern "C" fn get_eflags() -> u32 { C.eflags() }
#[no_mangle]
pub unsafe extern "C" fn set_eflags(v: u32) { C.set_eflags(v) }
