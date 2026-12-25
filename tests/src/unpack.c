/* A stub in writable memory writes code to another page and jumps to it, as executable packers do. */
#include <windows.h>
#include <stdio.h>
int main(void) {
    int bad = 0;
    for (int run = 0; run < 3; run++) {
        unsigned char *m = VirtualAlloc(0, 0x3000, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE), *p = m + 0x2000, *t = m + 16;
        memset(t, 0x90, 256); t[256] = 0xb8; *(int *)(t + 257) = 1; t[261] = 0xc3;           /* placeholder: mov eax,1; ret */
        /* mov ecx,300; L: dec ecx; jnz L; mov dword [t+257],value; jmp t */
        unsigned char s[] = { 0xb9, 0x2c, 1, 0, 0, 0x49, 0x75, 0xfd, 0xc7, 0x05, 0, 0, 0, 0, 0, 0, 0, 0, 0xe9, 0, 0, 0, 0 };
        *(void **)(s + 10) = t + 257; *(int *)(s + 19) = t - (p + 23); memcpy(p, s, sizeof s);
        for (int i = 0; i < 500; i++) { *(int *)(p + 14) = 1000 + i / 100; if (((int (*)(void))p)() != 1000 + i / 100) bad++; }
        VirtualFree(m, 0, MEM_RELEASE);
    }
    printf("stale results: %d\n", bad);
    return 0;
}
