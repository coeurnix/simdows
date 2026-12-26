#include <windows.h>
#include <stdio.h>
static void go(char *app, char *cmd) { STARTUPINFO s = { sizeof s }; PROCESS_INFORMATION p; char c[300]; DWORD x = -1; int r; strcpy(c, cmd ? cmd : ""); SetLastError(0); r = CreateProcess(app, cmd ? c : 0, 0, 0, 0, 0, 0, 0, &s, &p); if (!r) { printf("%s | %s: failed %ld\n", app ? app : "none", cmd ? cmd : "none", GetLastError()); return; } WaitForSingleObject(p.hProcess, 20000); GetExitCodeProcess(p.hProcess, &x); printf("%s | %s: exit %ld\n", app ? app : "none", cmd ? cmd : "none", x); }
int main(void)
{
    FILE *f; setvbuf(stdout, 0, _IONBF, 0); f = fopen("t1.bat", "w"); fprintf(f, "@echo off\necho args [%%1] [%%2]\nexit 7\n"); fclose(f); f = fopen("t2.txt", "w"); fprintf(f, "hello"); fclose(f); f = fopen("t3.cmd", "w"); fprintf(f, "@exit 3\n"); fclose(f);
    go("t1.bat", 0); go("t1.bat", "t1.bat one two"); go("t1.bat", "\"t1.bat\" one"); go(0, "t1.bat one"); go(0, "t1 one"); go(".\\t3.cmd", "nosuch 2>nul"); f = fopen("t3.cmd", "w"); fprintf(f, "@nosuch 2>nul\n"); fclose(f); go("t3.cmd", 0); go("t2.txt", 0); go(0, "t2.txt");
    remove("t1.bat"); remove("t2.txt"); remove("t3.cmd"); return 0;
}
