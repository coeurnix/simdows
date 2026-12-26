// Structured exception handling: guest-visible dispatch and unwinding.
import { H, fail, place, K, P, T, R, SP, Fault, Fatal, Exit, REDIRECT, r32, w32, wn, u8, s32, teb, inject, api, arg, crash } from './rt.js';

const REGS = { 0x9c: 7, 0xa0: 6, 0xa4: 3, 0xa8: 2, 0xac: 1, 0xb0: 0, 0xb4: 5, 0xb8: 8, 0xc4: 4 };
export function saveCtx(c, eip = R[8], esp = R[4]) {
  u8.fill(0, c, c + 0x2cc); w32(c, 0x1003f);
  for (const o in REGS) w32(c + +o, R[REGS[o]]);
  w32(c + 0xb8, eip); w32(c + 0xc4, esp); w32(c + 0xc0, P.x.get_eflags());
  wn(c + 0x8c, 0, 0x3b, 0x23, 0x23); w32(c + 0xbc, 0x1b); w32(c + 0xc8, 0x23);
  wn(c + 0x1c, R[17] | 0xffff0000, R[18] | R[16] << 11 | 0xffff0000, -1);
}
export function loadCtx(c) {
  for (const o in REGS) R[REGS[o]] = r32(c + +o);
  P.x.set_eflags(r32(c + 0xc0)); 
}
/** Run f with another thread's registers in the CPU; a debugger, or a virtual machine stopping its threads, moves them this way. */
function regs(t, f) {
  if (t === T) return f(); const c = P.cpu, n = t.ctx.length, own = u8.slice(c, c + n), img = t.redir ?? t.ctx; u8.set(img, c);
  try { return f(); } finally { img.set(u8.subarray(c, c + n)); u8.set(own, c); }
}
const ctl = o => o === 0xb4 || o === 0xb8 || o === 0xc4; // the registers CONTEXT_CONTROL covers
api('kernel32', {
  GetThreadContext(h, c) { const t = H(h, 'Thread'); if (!t) return fail(6); const k = r32(c); regs(t, () => saveCtx(c)); w32(c, k); return 1; },
  SetThreadContext(h, c) {
    const t = H(h, 'Thread'); if (!t) return fail(6); const k = r32(c); if (t === T) return 1;
    if (t.wait) { if (!(k & 1) || r32(c + 0xb8) === new Int32Array(t.ctx.buffer)[8]) return 1; t.redir ??= t.ctx.slice(); } // takes effect when the call it is in returns
    regs(t, () => { for (const o in REGS) if (k & (ctl(+o) ? 1 : 2)) R[REGS[o]] = r32(c + +o); if (k & 1) P.x.set_eflags(r32(c + 0xc0)); }); return 1;
  },
});
/** Walk the FS:[0] chain. Yields guest handler calls; resolves by redirecting or terminating. */
function* dispatch(rec, ctx) {
  const low = rec - 64;
  const call = (h, ...a) => { const y = [h, ...a]; y.sp = low; return y; };
  let fr = r32(teb()), guard = 0;
  for (const h of P.veh ?? []) { w32(low, rec); w32(low + 4, ctx); if ((yield call(h, low)) === -1) { loadCtx(ctx); return REDIRECT; } }
  while (fr !== -1 && fr && P.vm.ok(fr, 8) && guard++ < 5000) {
    const r = yield call(r32(fr + 4), rec, fr, ctx, low);
    if (r === 0) { loadCtx(ctx); return REDIRECT; }
    fr = r32(fr);
  }
  const code = r32(rec);
  if (P.uef) { w32(low, rec); w32(low + 4, ctx); const r = yield call(P.uef, low); if (r === -1) { loadCtx(ctx); return REDIRECT; } if (r === 1) throw new Exit(code); }
  const e = new Fatal(`${NAMES[code] ?? 'Unhandled exception 0x' + (code >>> 0).toString(16)} in ${place(r32(ctx + 0xb8))}`);
  if (K.cfg.debug) { const sp = r32(ctx + 0xc4), c = []; for (let i = 0; i < 160 && c.length < 24 && P.vm.ok(sp + 4 * i, 4); i++) { const w = place(r32(sp + 4 * i)); if (w[0] !== '0' || !i) c.push(`${(4 * i).toString(16)}:${w}`); } K.host.log(`stack at ${(sp >>> 0).toString(16)}: ${c.join(' ')}`); }
  e.code = code; throw e;
}
const NAMES = { [0xC0000005 | 0]: 'Access violation', [0xC0000094 | 0]: 'Integer division by zero', [0xC000001D | 0]: 'Illegal instruction', [0xC00000FD | 0]: 'Stack overflow', [0x80000003 | 0]: 'Breakpoint', [0xE06D7363 | 0]: 'Unhandled C++ exception', 0x0EEDFADE: 'Unhandled Delphi exception' };
function record(base, code, flags, addr, params) {
  const ctx = base - 0x2d0 & ~15, rec = ctx - 0x60;
  wn(rec, code, flags, 0, addr, params.length, ...params.slice(0, 15));
  return [rec, ctx];
}
K.onfault = (t, e) => {
  if (R[4] >= t.stackBase && R[4] < t.stackBase + 0x11000 && (e.code === (0xC00000FD | 0) && !e.jit || e.code === (0xC0000005 | 0) && !P.vm.ok(R[4] - 4 & ~4095))) { P.vm.protect(t.stackBase, 0x10000, 4); if (R[4] < t.stackBase + 0x2000) R[4] = t.stackBase + 0x2000; e = new Fault(0xC00000FD | 0, 0, false); }
  if (t.faults && t.lastf === R[8]) { if (++t.faults > 50) throw new Fatal('recursive exception at 0x' + (R[8] >>> 0).toString(16)); } else { t.faults = 1; t.lastf = R[8]; }
  if (e.code === (0xC00000FD | 0) && e.jit) { crash(P, t, new Fatal('Stack overflow')); return; }
  // Registers of a compiled region are not recoverable after a hardware trap: keep clear of live frames.
  const base = R[4] - (e.jit ? 0x2000 : 0);
  const [rec, ctx] = record(base, e.code, 0, R[8], e.code === (0xC0000005 | 0) ? [0, e.info | 0] : []);
  saveCtx(ctx);
  inject(dispatch(rec, ctx), rec - 64, R[8], 'exception');
};
export function* raise(code, flags, params) {
  const sp = SP, ret = r32(sp);
  const [rec, ctx] = record(sp - 16, code, flags & 1, ret, params);
  saveCtx(ctx, ret, sp + 4 + 16);
  return yield* dispatch(rec, ctx);
}
api('kernel32', {
  *RaiseException(code, flags, n, args) { const a = []; for (let i = 0; i < Math.min(n >>> 0, 15) && args; i++) a.push(r32(args + 4 * i)); return yield* raise(code, flags, a); },
  *RtlUnwind(target, ip, rec, val) {
    const sp = SP;
    const [r2, ctx] = record(sp - 16, 0xC0000027 | 0, 2, r32(sp), []);
    if (!rec) rec = r2; else w32(rec + 4, r32(rec + 4) | 2);
    if (!target) w32(rec + 4, r32(rec + 4) | 4);
    saveCtx(ctx, r32(sp), sp + 20);
    let fr = r32(teb()), low = r2 - 64;
    while (fr !== -1 && fr !== target && P.vm.ok(fr, 8)) {
      const next = r32(fr), y = [r32(fr + 4), rec, fr, ctx, low]; y.sp = low;
      yield y;
      w32(teb(), next); fr = next;
    }
    return val;
  },
  SetUnhandledExceptionFilter(f) { const o = P.uef | 0; P.uef = f; return o; },
  /** Delphi passes a stack frame in place of the context and takes 0 for "continue"; with 1 it shows its own message. */
  *UnhandledExceptionFilter(p) { const own = r32(r32(p + 4)) >>> 16 !== 1; if (P.uef) { const r = yield [P.uef, p]; if (r) return r; } return own ? 1 : 0; },
  AddVectoredExceptionHandler(first, h) { (P.veh ??= [])[first ? 'unshift' : 'push'](h); return h; },
  RemoveVectoredExceptionHandler(h) { P.veh = (P.veh ?? []).filter(x => x !== h); return 1; },
  RtlCaptureContext(c) { saveCtx(c, r32(SP), SP + 4); },
});
api('ntdll', {
  NtContinue(ctx, alert) { loadCtx(ctx); return REDIRECT; },
});
/** Jump the CPU elsewhere from inside an API. */
export function jump(eip, regs) { for (const k in regs) R[k] = regs[k]; R[8] = eip; return REDIRECT; }
