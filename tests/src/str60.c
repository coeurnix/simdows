// Strings of the Visual C++ 6 library, called through their exported names.
#include <windows.h>
#include <stdio.h>
#define B "$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@"
#define Y "?" B "std@@"
#define T __thiscall
typedef struct { int al; char *p; unsigned n, cap; } S; static HMODULE m; static void *f(const char *n) { void *p = GetProcAddress(m, n); if (!p) printf("missing %s\n", n); return p; }
static void show(const char *n, S *s) { printf("%s [%s] %u\n", n, s->p ? s->p : "", s->n); }
int main(void) { m = LoadLibraryA("msvcp60.dll"); if (!m) return 1; S a, b, c; int al = 0;
  ((void *(T *)(S *, const char *, void *))f("??0" Y "QAE@PBDABV?$allocator@D@1@@Z"))(&a, "hello world", &al); show("ctor", &a); ((void *(T *)(S *, S *))f("??0" Y "QAE@ABV01@@Z"))(&b, &a); ((void *(T *)(S *, void *))f("??0" Y "QAE@ABV?$allocator@D@1@@Z"))(&c, &al); show("copy", &b); show("empty", &c);
  ((void *(T *)(S *, const char *))f("??Y" Y "QAEAAV01@PBD@Z"))(&b, ", and more of it than fits"); show("+=", &b); ((void *(T *)(S *, unsigned, const char *, unsigned))f("?insert@" Y "QAEAAV12@IPBDI@Z"))(&a, 5, "XYZ", 2); show("insert", &a); ((void *(T *)(S *, unsigned, unsigned))f("?erase@" Y "QAEAAV12@II@Z"))(&a, 0, 3); show("erase", &a); ((void *(T *)(S *, unsigned, unsigned, const char *))f("?replace@" Y "QAEAAV12@IIPBD@Z"))(&a, 1, 3, "[repl]"); show("replace", &a);
  int (T *find)(S *, const char *, unsigned, unsigned) = f("?find@" Y "QBEIPBDII@Z"), (T *rf)(S *, const char *, unsigned, unsigned) = f("?rfind@" Y "QBEIPBDII@Z"); printf("find %d %d %d %d rfind %d %d\n", find(&b, "o", 0, 1), find(&b, "o", 5, 1), find(&b, "zz", 0, 2), find(&b, "", 3, 0), rf(&b, "o", -1, 1), rf(&b, "h", 3, 1)); int (T *ff)(S *, char, unsigned) = f("?find_last_not_of@" Y "QBEIDI@Z"); printf("not %d\n", ff(&b, 's', -1));
  ((void *(T *)(S *, S *, unsigned, unsigned))f("?substr@" Y "QBE?AV12@II@Z"))(&b, &c, 6, 5); show("substr", &c); printf("cmp %d %d\n", ((int (T *)(S *, const char *))f("?compare@" Y "QBEHPBD@Z"))(&c, "world"), ((int (T *)(S *, const char *))f("?compare@" Y "QBEHPBD@Z"))(&c, "zebra")); ((void *(T *)(S *, unsigned, char))f("?resize@" Y "QAEXID@Z"))(&c, 8, '!'); show("resize", &c);
  BYTE (__cdecl *eq)(S *, S *) = f("??8std@@YA_NABV?" B "0@0@Z"), (__cdecl *lt)(S *, S *) = f("??Mstd@@YA_NABV?" B "0@0@Z"); printf("eq %d lt %d %d\n", eq(&a, &a), lt(&a, &b), lt(&b, &a)); S d; ((S *(__cdecl *)(S *, S *, const char *))f("??Hstd@@YA?AV?" B "0@ABV10@PBD@Z"))(&d, &c, "+tail"); show("plus", &d); void (T *dt)(S *) = f("??1" Y "QAE@XZ"); dt(&a); dt(&b); dt(&c); dt(&d); printf("npos %d\n", *(int *)f("?npos@" Y "2IB")); return 0; }
