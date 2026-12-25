/* Careless arguments must fail the call, not the program. */
#include <windows.h>
#include <stdio.h>
#include <shlwapi.h>
int main(void) {
    HMODULE s = LoadLibraryA("shlwapi.dll"); int (WINAPI *cn)(LPCWSTR, LPCWSTR, int) = (void *)GetProcAddress(s, "StrCmpNIW");
    printf("%d %d %d\n", cn(0, L"abc", 2) < 0, cn(L"abc", 0, 2) > 0, cn(0, 0, 2));
    SetLastError(0); printf("create %d\n", CreateFileA(0, GENERIC_READ, 0, 0, OPEN_EXISTING, 0, 0) == INVALID_HANDLE_VALUE);
    printf("lib %d\n", LoadLibraryA(0) == 0); printf("attr %d\n", GetFileAttributesA(0) == 0xffffffff); printf("cls %d\n", FindWindowA("no such class", 0) == 0);
    HKEY k; printf("reg %d\n", RegOpenKeyExA(HKEY_CURRENT_USER, "No\\Such", 0, KEY_READ, &k) != 0); printf("text %d\n", TextOutA(0, 0, 0, "x", 1)); printf("len %d\n", lstrlenA(0));
    return 0;
}
