// Hot C-runtime and kernel functions as guest code, so that the JIT compiles them together with their
// callers instead of crossing into JavaScript. Position independent, no data, no relocations.
// tools/guest.py compiles this file into src/kernel/fast.js.
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned u32;
#define X __attribute__((dllexport))
#define S __attribute__((dllexport)) __stdcall
#define NAKED __attribute__((dllexport, naked))
#define FS(o) (*(volatile u32 __seg_fs *)(o))
static inline void movs(void *d, const void *s, u32 n) { __asm__ volatile("rep movsb" : "+D"(d), "+S"(s), "+c"(n)::"memory"); }
X void *memcpy(u8 *d, const u8 *s, u32 n) { void *r = d; if (n < 64) { for (; n >= 4; n -= 4, d += 4, s += 4) *(u32 *)d = *(u32 *)s; while (n--) *d++ = *s++; } else movs(d, s, n); return r; }
X void *memmove(u8 *d, const u8 *s, u32 n) { if (d <= s || d >= s + n) return memcpy(d, s, n); void *r = d; for (d += n, s += n; n >= 4; n -= 4) { d -= 4; s -= 4; *(u32 *)d = *(u32 *)s; } while (n--) *--d = *--s; return r; }
X void *memset(u8 *d, int c, u32 n) { void *r = d; if (n < 48) { u32 v = (c & 255) * 0x01010101u; for (; n >= 4; n -= 4, d += 4) *(u32 *)d = v; while (n--) *d++ = c; } else __asm__ volatile("rep stosb" : "+D"(d), "+c"(n) : "a"(c) : "memory"); return r; }
X int memcmp(const u8 *a, const u8 *b, u32 n) { for (; n >= 4 && *(u32 *)a == *(u32 *)b; n -= 4) a += 4, b += 4; for (; n--; a++, b++) if (*a != *b) return *a < *b ? -1 : 1; return 0; }
X void *memchr(const u8 *a, int c, u32 n) { for (; n--; a++) if (*a == (u8)c) return (void *)a; return 0; }
X u32 strlen(const char *s) { const char *p = s; while (*p) p++; return p - s; }
X int strcmp(const u8 *a, const u8 *b) { for (;; a++, b++) { if (*a != *b) return *a < *b ? -1 : 1; if (!*a) return 0; } }
X int strncmp(const u8 *a, const u8 *b, u32 n) { for (; n--; a++, b++) { if (*a != *b) return *a < *b ? -1 : 1; if (!*a) return 0; } return 0; }
X char *strcpy(char *d, const char *s) { char *r = d; while ((*d++ = *s++)); return r; }
X char *strcat(char *d, const char *s) { char *r = d; while (*d) d++; while ((*d++ = *s++)); return r; }
X char *strncpy(char *d, const char *s, u32 n) { char *r = d; for (; n && *s; n--) *d++ = *s++; while (n--) *d++ = 0; return r; }
X char *strchr(const char *s, int c) { for (;; s++) { if (*s == (char)c) return (char *)s; if (!*s) return 0; } }
X char *strrchr(const char *s, int c) { const char *r = 0; for (;; s++) { if (*s == (char)c) r = s; if (!*s) return (char *)r; } }
X char *strstr(const char *s, const char *t) { if (!*t) return (char *)s; for (; *s; s++) if (*s == *t) { u32 i = 1; while (t[i] && s[i] == t[i]) i++; if (!t[i]) return (char *)s; } return 0; }
#define LO(c) ((u32)((c) - 'A') < 26 ? (c) + 32 : (c))
X int _stricmp(const u8 *a, const u8 *b) { for (;; a++, b++) { int x = LO(*a), y = LO(*b); if (x != y) return x < y ? -1 : 1; if (!x) return 0; } }
X int _strnicmp(const u8 *a, const u8 *b, u32 n) { for (; n--; a++, b++) { int x = LO(*a), y = LO(*b); if (x != y) return x < y ? -1 : 1; if (!x) return 0; } return 0; }
X u32 wcslen(const u16 *s) { const u16 *p = s; while (*p) p++; return p - s; }
X int wcscmp(const u16 *a, const u16 *b) { for (;; a++, b++) { if (*a != *b) return *a < *b ? -1 : 1; if (!*a) return 0; } }
X u16 *wcscpy(u16 *d, const u16 *s) { u16 *r = d; while ((*d++ = *s++)); return r; }
X u16 *wcscat(u16 *d, const u16 *s) { u16 *r = d; while (*d) d++; while ((*d++ = *s++)); return r; }
X u16 *wcschr(const u16 *s, int c) { for (;; s++) { if (*s == (u16)c) return (u16 *)s; if (!*s) return 0; } }
X int abs(int v) { return v < 0 ? -v : v; }
X int rand(void) { u32 h = FS(0x1f00) * 214013u + 2531011u; FS(0x1f00) = h; return h >> 16 & 0x7fff; }
X void srand(u32 s) { FS(0x1f00) = s; }
typedef int (__cdecl *cmpf)(const void *, const void *);
static inline void swp(u8 *a, u8 *b, u32 w) { if (a == b) return; for (; w >= 4; w -= 4, a += 4, b += 4) { u32 t = *(u32 *)a; *(u32 *)a = *(u32 *)b; *(u32 *)b = t; } while (w--) { u8 t = *a; *a++ = *b; *b++ = t; } }
X void qsort(u8 *base, u32 n, u32 w, cmpf f) {
  u8 *lo = base, *hi = base + (n - 1) * w, *ls[30], *hs[30]; int sp = 0; if (n < 2 || !w) return;
  for (;;) { u32 k = (u32)(hi - lo) / w + 1;
    if (k <= 8) { for (; hi > lo; hi -= w) { u8 *m = lo; for (u8 *p = lo + w; p <= hi; p += w) if (f(p, m) > 0) m = p; swp(m, hi, w); } }
    else { u8 *mid = lo + (k / 2) * w, *l = lo, *h = hi; if (f(lo, mid) > 0) swp(lo, mid, w); if (f(lo, hi) > 0) swp(lo, hi, w); if (f(mid, hi) > 0) swp(mid, hi, w);
      for (;;) { if (mid > l) do l += w; while (l < mid && f(l, mid) <= 0); if (mid <= l) do l += w; while (l <= hi && f(l, mid) <= 0); do h -= w; while (h > mid && f(h, mid) > 0); if (h < l) break; swp(l, h, w); if (mid == h) mid = l; }
      h += w; if (mid < h) do h -= w; while (h > mid && f(h, mid) == 0); if (mid >= h) do h -= w; while (h > lo && f(h, mid) == 0);
      if (h - lo >= hi - l) { if (lo < h) { ls[sp] = lo; hs[sp++] = h; } if (l < hi) { lo = l; continue; } } else { if (l < hi) { ls[sp] = l; hs[sp++] = hi; } if (lo < h) { hi = h; continue; } } }
    if (--sp < 0) return; lo = ls[sp]; hi = hs[sp]; } }
X void *bsearch(const void *k, const u8 *b, u32 n, u32 w, cmpf f) { while (n) { u32 m = n >> 1; const u8 *p = b + m * w; int r = f(k, p); if (!r) return (void *)p; if (r > 0) { b = p + w; n -= m + 1; } else n = m; } return 0; }
NAKED void sqrt(void) { __asm__("fldl 4(%esp); fsqrt; ret"); }
NAKED void fabs(void) { __asm__("fldl 4(%esp); fabs; ret"); }
NAKED void sin(void) { __asm__("fldl 4(%esp); fsin; ret"); }
NAKED void cos(void) { __asm__("fldl 4(%esp); fcos; ret"); }
NAKED void floor(void) { __asm__("fldl 4(%esp); subl $8,%esp; fnstcw (%esp); movzwl (%esp),%eax; andb $0xf3,%ah; orb $4,%ah; movw %ax,4(%esp); fldcw 4(%esp); frndint; fldcw (%esp); addl $8,%esp; ret"); }
NAKED void ceil(void) { __asm__("fldl 4(%esp); subl $8,%esp; fnstcw (%esp); movzwl (%esp),%eax; andb $0xf3,%ah; orb $8,%ah; movw %ax,4(%esp); fldcw 4(%esp); frndint; fldcw (%esp); addl $8,%esp; ret"); }
NAKED void _ftol(void) { __asm__("subl $12,%esp; fnstcw (%esp); movzwl (%esp),%eax; orb $0xc,%ah; movw %ax,2(%esp); fldcw 2(%esp); fistpll 4(%esp); fldcw (%esp); movl 4(%esp),%eax; movl 8(%esp),%edx; addl $12,%esp; ret"); }
typedef struct { u32 dbg; int lock, rec; u32 owner, waiters, spin; } CS;
// Contended cases continue in the kernel through pointers kept in the thread block.
S void EnterCriticalSection(CS *c) { u32 t = FS(0x24); if (!c->owner || c->owner == t) { c->owner = t; c->lock++; c->rec++; } else ((void (__stdcall *)(CS *))FS(0x1f04))(c); }
S void LeaveCriticalSection(CS *c) { if (c->waiters && c->rec <= 1) { ((void (__stdcall *)(CS *))FS(0x1f08))(c); return; } c->lock--; if (--c->rec <= 0) { c->rec = 0; c->owner = 0; } }
S int TryEnterCriticalSection(CS *c) { u32 t = FS(0x24); if (c->owner && c->owner != t) return 0; c->owner = t; c->lock++; c->rec++; return 1; }
S u32 TlsGetValue(u32 i) { if (i >= 64) return ((u32 (__stdcall *)(u32))FS(0x1f0c))(i); FS(0x34) = 0; return *(volatile u32 __seg_fs *)(0xe10 + i * 4); }
S u32 GetLastError(void) { return FS(0x34); }
S void SetLastError(u32 e) { FS(0x34) = e; }
S u32 GetCurrentThreadId(void) { return FS(0x24); }
S int InterlockedIncrement(int *p) { return ++*p; }
S int InterlockedDecrement(int *p) { return --*p; }
S int InterlockedExchange(int *p, int v) { int o = *p; *p = v; return o; }
S int InterlockedExchangeAdd(int *p, int v) { int o = *p; *p = o + v; return o; }
S int InterlockedCompareExchange(int *p, int v, int c) { int o = *p; if (o == c) *p = v; return o; }
S int lstrlenA(const char *s) { return s ? strlen(s) : 0; }
S int lstrlenW(const u16 *s) { return s ? wcslen(s) : 0; }
