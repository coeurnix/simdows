/* Uniscribe: runs, visual order, clusters, caret positions, breaks. Only values that do not depend on fonts are printed. */
#include <windows.h>
#include <usp10.h>
#include <stdio.h>
static void items(const char *name, const WCHAR *s) {
  SCRIPT_ITEM it[32]; int n = 0, len = lstrlenW(s); SCRIPT_CONTROL c = {0}; SCRIPT_STATE st = {0}; HRESULT h = ScriptItemize(s, len, 31, &c, &st, it, &n);
  printf("%s: %08lx %d:", name, h, n); for (int i = 0; i <= n; i++) printf(" %d", it[i].iCharPos); printf(" /"); for (int i = 0; i < n; i++) printf(" %d%d", it[i].a.fRTL, it[i].a.s.uBidiLevel); printf("\n");
}
int main(void) {
  HDC dc = CreateCompatibleDC(0); SelectObject(dc, GetStockObject(DEFAULT_GUI_FONT));
  items("latin", L"Hello world"); items("word", L"Fireworks"); items("tab", L"a\tb"); items("hebrew", L"abc \x5d0\x5d1\x5d2 def"); items("rtl", L"\x5d0\x5d1\x5d2");
  SCRIPT_ITEM it[4]; int n; printf("small %d %d\n", ScriptItemize(L"a\tb", 3, 2, 0, 0, it, &n) == E_OUTOFMEMORY, ScriptItemize(L"", 0, 4, 0, 0, it, &n) == E_INVALIDARG);
  { const WCHAR *t[2] = {L"Hello", L"\x5d0\x5d1\x5d2"}; for (int k = 0; k < 2; k++) { int len = lstrlenW(t[k]), ng = 0, x, cp, tr; SCRIPT_CONTROL c = {0}; SCRIPT_STATE st = {0}; SCRIPT_CACHE sc = 0; WORD g[32], cl[16]; SCRIPT_VISATTR va[32]; ScriptItemize(t[k], len, 3, &c, &st, it, &n);
      printf("pending %d\n", ScriptShape(0, &sc, t[k], len, 32, &it[0].a, g, cl, va, &ng) == E_PENDING); HRESULT h = ScriptShape(dc, &sc, t[k], len, 32, &it[0].a, g, cl, va, &ng); printf("shape %08lx %d cache %d clusters", h, ng, sc != 0); for (int i = 0; i < len; i++) printf(" %d", cl[i]);
      int adv[32], sum = 0; GOFFSET off[32]; ABC abc; h = ScriptPlace(dc, &sc, g, ng, va, &it[0].a, adv, off, &abc); for (int i = 0; i < ng; i++) sum += adv[i]; printf(" place %08lx %d\n", h, sum == (int)(abc.abcA + abc.abcB + abc.abcC));
      for (int i = 0; i < ng; i++) adv[i] = 10 + i; for (int i = 0; i < len; i++) { ScriptCPtoX(i, 0, len, ng, cl, va, adv, &it[0].a, &x); printf(" %d", x); } for (int q = -5; q < 70; q += 12) { ScriptXtoCP(q, len, ng, cl, va, adv, &it[0].a, &cp, &tr); printf(" [%d]%d.%d", q, cp, tr); } printf("\n"); ScriptFreeCache(&sc); printf("freed %d\n", sc == 0); } }
  { BYTE lv[8] = {0, 1, 1, 2, 2, 1, 0, 0}; int a[8], b[8]; ScriptLayout(8, lv, a, b); for (int i = 0; i < 8; i++) printf("%d,%d ", a[i], b[i]); printf("\n"); }
  { const WCHAR *t = L"one two  three"; int len = lstrlenW(t); SCRIPT_CONTROL c = {0}; SCRIPT_STATE st = {0}; SCRIPT_LOGATTR la[32]; ScriptItemize(t, len, 3, &c, &st, it, &n); ScriptBreak(t, len, &it[0].a, la); for (int i = 0; i < len; i++) printf("%d%d%d ", la[i].fSoftBreak, la[i].fWhiteSpace, la[i].fCharStop); printf("\n"); }
  { const WCHAR *t = L"Simple text"; int len = lstrlenW(t), x0, x1, cp, tr; SCRIPT_STRING_ANALYSIS a = 0; HRESULT h = ScriptStringAnalyse(dc, t, len, len * 3 / 2 + 16, -1, SSA_GLYPHS | SSA_FALLBACK, 0, 0, 0, 0, 0, 0, &a); SIZE z; GetTextExtentPoint32W(dc, t, len, &z); const SIZE *q = ScriptString_pSize(a); printf("string %08lx %d %d %d", h, q->cx == z.cx, q->cy == z.cy, *ScriptString_pcOutChars(a)); ScriptStringCPtoX(a, 3, 0, &x0); GetTextExtentPoint32W(dc, t, 3, &z); ScriptStringCPtoX(a, len - 1, 1, &x1); printf(" %d %d", x0 == z.cx, x1 == q->cx); ScriptStringXtoCP(a, x0 + 1, &cp, &tr); printf(" %d.%d", cp, tr); ScriptStringXtoCP(a, 5000, &cp, &tr); printf(" %d.%d", cp, tr); ScriptStringXtoCP(a, -5, &cp, &tr); printf(" %d.%d", cp, tr); printf(" free %08lx %d\n", ScriptStringFree(&a), a == 0); }
  printf("complex %ld %ld %ld\n", ScriptIsComplex(L"abc", 3, SIC_COMPLEX), ScriptIsComplex(L"a1c", 3, SIC_ASCIIDIGIT), ScriptIsComplex(L"\x5d0\x5d1", 2, SIC_COMPLEX));
  return 0;
}
