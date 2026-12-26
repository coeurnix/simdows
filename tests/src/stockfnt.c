// The fixed stock fonts form an exact grid, and the network folder exists without a path.
#include <windows.h>
#include <shlobj.h>
#include <stdio.h>
int main(void) {
  HDC d = CreateCompatibleDC(0); int id[] = { OEM_FIXED_FONT, ANSI_FIXED_FONT, SYSTEM_FIXED_FONT }, i; TEXTMETRICA t; SIZE s; LPITEMIDLIST p = 0; char b[MAX_PATH] = "x";
  for (i = 0; i < 3; i++) { SelectObject(d, GetStockObject(id[i])); GetTextMetricsA(d, &t); GetTextExtentPoint32A(d, "MMMMMMMMMMiiiiiiiiii", 20, &s); printf("%d: height %ld average %ld maximum %ld extent %ld\n", id[i], t.tmHeight, t.tmAveCharWidth, t.tmMaxCharWidth, s.cx); }
  SelectObject(d, CreateFontA(20, 11, 0, 0, 400, 0, 0, 0, 0, 0, 0, 0, FIXED_PITCH, "Courier New")); GetTextMetricsA(d, &t); GetTextExtentPoint32A(d, "MMMMMMMMMMiiiiiiiiii", 20, &s); printf("Courier New: average %ld extent %ld\n", t.tmAveCharWidth, s.cx);
  i = SHGetSpecialFolderLocation(0, CSIDL_NETWORK, &p); printf("network %d %d", i, p != 0); i = SHGetPathFromIDListA(p, b); printf(" path %d '%s'\n", i, b);
  i = SHGetSpecialFolderLocation(0, CSIDL_DRIVES, &p); printf("computer %d %d\n", i, p != 0); return 0;
}
