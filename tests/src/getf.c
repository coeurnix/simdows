#include <stdio.h>
#include <string.h>
static unsigned char buf[4096]; static int pos;
__attribute__((noinline)) int gc(void *f) { int v = buf[pos]; pos = (pos + 1) & 4095; return v; }
float gf(void *f); void ga(void *f, float *a, int n);
__asm__(".globl _gf\n_gf: push %ebx\n sub $0x28,%esp\n mov 0x30(%esp),%ebx\n mov %ebx,(%esp)\n call _gc\n mov %ebx,(%esp)\n mov %al,0x1c(%esp)\n call _gc\n mov %ebx,(%esp)\n mov %al,0x1d(%esp)\n call _gc\n mov %ebx,(%esp)\n mov %al,0x1e(%esp)\n call _gc\n mov %al,0x1f(%esp)\n flds 0x1c(%esp)\n add $0x28,%esp\n pop %ebx\n ret\n"
 ".globl _ga\n_ga: push %ebp\n push %edi\n push %esi\n push %ebx\n xor %ebx,%ebx\n sub $0x1c,%esp\n mov 0x38(%esp),%esi\n mov 0x30(%esp),%ebp\n mov 0x34(%esp),%edi\n test %esi,%esi\n je 2f\n1: mov %ebp,(%esp)\n call _gf\n fstps (%edi,%ebx,4)\n add $1,%ebx\n cmp %esi,%ebx\n jne 1b\n2: add $0x1c,%esp\n pop %ebx\n pop %esi\n pop %edi\n pop %ebp\n ret\n");
int main() { float s[1024], d[1024]; int i, r, bad = 0; for (i = 0; i < 1024; i++) s[i] = i * .37f - 20; memcpy(buf, s, 4096); for (r = 0; r < 500; r++) { memset(d, 0, 4096); ga(buf, d, 1024); if (memcmp(s, d, 4096)) { if (!bad++) { for (i = 0; s[i] == d[i]; i++); printf("round %d index %d got %g want %g\n", r, i, d[i], s[i]); } } } printf("bad %d\n", bad); return 0; }
