// Code that rewrites itself, threads moved by SetThreadContext, handles without files, time zone rules.
#include <windows.h>
#include <stdio.h>
#include <io.h>
#include <sys/stat.h>
static unsigned char buf[70000];
/** fill(ecx = target, edx = count) stores the count into its own loop limit, at `at` bytes from its start, before looping. */
static int smc(int gap) {
  unsigned char *c = VirtualAlloc(0, 8192, MEM_COMMIT, PAGE_EXECUTE_READWRITE), *p = c; unsigned *imm; int bad = 0;
  *p++ = 0x89; *p++ = 0x15; unsigned **fix = (unsigned **)p; p += 4;           // mov [imm], edx
  for (int i = 0; i < gap; i++) *p++ = 0x90;
  *p++ = 0x31; *p++ = 0xc0; unsigned char *l = p;                              // xor eax, eax
  *p++ = 0xc6; *p++ = 0x04; *p++ = 0x01; *p++ = 1; *p++ = 0x40;                // l: mov byte [ecx+eax], 1; inc eax
  *p++ = 0x3d; imm = (unsigned *)p; p += 4; *imm = 60000;                      // cmp eax, imm
  *p++ = 0x72; *p = (unsigned char)(l - p - 1); p++; *p++ = 0xc3; *fix = imm;  // jb l; ret
  for (int k = 0; k < 4000; k++) {
    int n = k * 7919 % 997 + 1, m = 0; memset(buf, 0, 1100);
    int a, b; __asm__ volatile("call *%%esi" : "=a"(a), "=c"(b) : "S"(c), "c"(buf), "d"(n) : "memory", "cc");
    while (buf[m]) m++; if (m != n) bad++;
  }
  VirtualFree(c, 0, MEM_RELEASE); return bad;
}
static volatile LONG spins, moved; static volatile int seen;
static void __stdcall landed(void) { moved++; ExitThread(77); }
static DWORD WINAPI spin(void *x) { __asm__ volatile("movl $0x1234567, %%esi\n1: incl %0\njmp 1b" : "+m"(spins) :: "esi"); return 0; }
static DWORD WINAPI waiter(void *x) { WaitForSingleObject(x, 5000); seen++; return 5; }
int main(void) {
  printf("patched %d %d\n", smc(0), smc(40));
  for (int i = 0; i < 3; i++) {
    DWORD id, code; spins = 0; HANDLE t = CreateThread(0, 0, spin, 0, 0, &id); while (spins < 1000) Sleep(1);
    SuspendThread(t); LONG s = spins; Sleep(20); CONTEXT c = {0}; c.ContextFlags = CONTEXT_FULL; BOOL g = GetThreadContext(t, &c);
    BOOL in = c.Eip >= (DWORD)spin && c.Eip < (DWORD)spin + 64; c.Eip = (DWORD)landed; BOOL r = SetThreadContext(t, &c);
    printf("still %d get %d inside %d esi %lx set %d", s == spins, g, in, c.Esi, r); ResumeThread(t); WaitForSingleObject(t, 5000); GetExitCodeThread(t, &code); printf(" code %lu moved %ld\n", code, moved); CloseHandle(t);
  }
  { DWORD id, code; HANDLE e = CreateEventA(0, 0, 0, 0), t = CreateThread(0, 0, waiter, e, 0, &id); Sleep(50); SuspendThread(t); CONTEXT c = {0}; c.ContextFlags = CONTEXT_CONTROL; GetThreadContext(t, &c); SetThreadContext(t, &c); ResumeThread(t); SetEvent(e); WaitForSingleObject(t, 5000); GetExitCodeThread(t, &code); printf("waiter %d %lu\n", seen, code); }
  struct _stati64 st; printf("fstat %d", _fstati64(55, &st)); FILE *f = fopen("patch.tmp", "wb"); fwrite("12345", 1, 5, f); fflush(f); printf(" %d", _fstati64(fileno(f), &st)); printf(" %d %d\n", (int)st.st_size, (st.st_mode & S_IFMT) == S_IFREG); fclose(f); remove("patch.tmp");
  TIME_ZONE_INFORMATION z; memset(&z, 0xee, sizeof z); DWORD k = GetTimeZoneInformation(&z); SYSTEMTIME u = {2004, 1, 0, 15, 12}, l; FILETIME a, b; SystemTimeToFileTime(&u, &a); SystemTimeToTzSpecificLocalTime(&z, &u, &l); SystemTimeToFileTime(&l, &b);
  LONGLONG d = (*(LONGLONG *)&a - *(LONGLONG *)&b) / 600000000; printf("zone %d %d %d %d\n", k <= 2, z.StandardName[0] != 0, z.StandardBias, (z.StandardDate.wMonth != 0) == (z.DaylightDate.wMonth != 0)); (void)d; // names and rules depend on the machine
  VirtualAlloc(0, 1, MEM_COMMIT, PAGE_READWRITE); char *v = VirtualAlloc(0, 0x3000, MEM_COMMIT, PAGE_READWRITE); printf("free inside %d", VirtualFree(v + 0x1000, 0, MEM_RELEASE)); printf(" err %lu", GetLastError()); printf(" size %d", VirtualFree(v, 0x1000, MEM_RELEASE)); printf(" err %lu", GetLastError()); printf(" base %d\n", VirtualFree(v, 0, MEM_RELEASE));
  return 0;
}
