/* More distinct code addresses than the translator has table entries for (what large JIT-compiled programs do). */
#include <windows.h>
#include <stdio.h>
#define N 300000
typedef int (*F)(void);
int main(void) {
  unsigned char *m = VirtualAlloc(0, N * 16, MEM_COMMIT, PAGE_EXECUTE_READWRITE);
  for (int i = 0; i < N; i++) { unsigned char *p = m + i * 16; p[0] = 0xb8; *(int *)(p + 1) = i; p[5] = 0xc3; }
  for (int r = 0; r < 3; r++) { unsigned s = 0; for (int i = 0; i < N; i++) s = s * 31 + ((F)(m + i * 16))(); printf("round %d: %08x\n", r, s); }
  unsigned h = 0; for (int r = 0; r < 200; r++) for (int i = 0; i < 1000; i++) h += ((F)(m + i * 16 * 7))(); printf("hot: %08x\n", h);
  return 0;
}
