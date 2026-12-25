/* setupapi: reading and installing an INF file */
#include <windows.h>
#include <setupapi.h>
#include <stdio.h>
int main(void) {
    static const char t[] = "; comment\r\n[Version]\r\nSignature=\"$CHICAGO$\"\r\n[DefaultInstall]\r\nAddReg=Reg1\r\n[Reg1]\r\nHKCU,Software\\InfTest,Name,,\"%Who% \"\"q\"\"\"\r\nHKCU,Software\\InfTest,Num,0x10001,42\r\nHKCU,Software\\InfTest,Bin,1,0a,0b,ff\r\n[Lines]\r\nfirst = one, \"two, three\" , 0x10 ; tail\r\nplain,2,3\r\nfirst = again\r\nlong = a, \\\r\n  b\r\n[Strings]\r\nWho = \"World\"\r\n";
    char p[MAX_PATH], b[200]; GetTempPathA(sizeof p, p); strcat(p, "sd_t.inf"); FILE *f = fopen(p, "wb"); fwrite(t, 1, sizeof t - 1, f); fclose(f);
    UINT e; HINF h = SetupOpenInfFileA(p, 0, INF_STYLE_WIN4 | INF_STYLE_OLDNT, &e); printf("open %d\n", h != INVALID_HANDLE_VALUE); INFCONTEXT c, d; DWORD n; INT v;
    printf("count %ld %ld\n", SetupGetLineCountA(h, "Lines"), SetupGetLineCountA(h, "nope"));
    printf("find %d fields %lu\n", SetupFindFirstLineA(h, "lines", "FIRST", &c), SetupGetFieldCount(&c));
    for (int i = 0; i < 4; i++) { b[0] = 0; int r = SetupGetStringFieldA(&c, i, b, sizeof b, &n); printf("%d %d [%s] %lu\n", i, r, b, n); }
    printf("int %d %d\n", SetupGetIntField(&c, 3, &v), v); printf("match %d", SetupFindNextMatchLineA(&c, "first", &d)); SetupGetStringFieldA(&d, 1, b, sizeof b, 0); printf(" %s\n", b);
    printf("next %d", SetupFindNextLine(&c, &d)); SetupGetStringFieldA(&d, 0, b, sizeof b, 0); printf(" %s %lu\n", b, SetupGetFieldCount(&d));
    SetupGetLineTextA(0, h, "Lines", "long", b, sizeof b, &n); printf("long %s\n", b);
    printf("inst %d\n", SetupInstallFromInfSectionA(0, h, "DefaultInstall", SPINST_REGISTRY, HKEY_CURRENT_USER, 0, 0, 0, 0, 0, 0)); HKEY k; RegOpenKeyExA(HKEY_CURRENT_USER, "Software\\InfTest", 0, KEY_ALL_ACCESS, &k);
    DWORD z = sizeof b, ty = 0; memset(b, 0, sizeof b); RegQueryValueExA(k, "Name", 0, &ty, (BYTE *)b, &z); printf("%lu %s\n", ty, b); z = 4; RegQueryValueExA(k, "Num", 0, &ty, (BYTE *)&v, &z); printf("%lu %d\n", ty, v); z = sizeof b; RegQueryValueExA(k, "Bin", 0, &ty, (BYTE *)b, &z); printf("%lu %lu %02x\n", ty, z, (BYTE)b[2]);
    RegCloseKey(k); RegDeleteKeyA(HKEY_CURRENT_USER, "Software\\InfTest"); SetupCloseInfFile(h); DeleteFileA(p); return 0;
}
