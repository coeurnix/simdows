/* Messages sent while windows and dialogs are created hidden. */
#include <windows.h>
#include <stdio.h>
static const char *tag; static void lg(UINT m, WPARAM w, LPARAM l) { if (m == 0x3d || m >= 0x31f || m == 0x7f || m == 0x90 || m == 0x93 || m == 0x94) return; printf("%s %04x", tag, m); if (m == WM_SIZE) printf(" %d", (int)w); if (m == WM_SHOWWINDOW) printf(" %d %d", (int)w, (int)l); puts(""); }
static LRESULT CALLBACK wp(HWND h, UINT m, WPARAM w, LPARAM l) { lg(m, w, l); return DefWindowProcA(h, m, w, l); }
static INT_PTR CALLBACK dp(HWND h, UINT m, WPARAM w, LPARAM l) { lg(m, w, l); return m == WM_INITDIALOG; }
static HWND mk(const char *t, DWORD ex, DWORD st, HWND p, int x, int w) { tag = t; return CreateWindowExA(ex, "ord", "t", st, x, 10, w, 100, p, 0, 0, 0); }
int main(void) {
    WNDCLASSA c = { 0 }; c.lpfnWndProc = wp; c.lpszClassName = "ord"; RegisterClassA(&c);
    HWND a = mk("over", 0, WS_OVERLAPPEDWINDOW, 0, 10, 200), b = mk("popup", 0, WS_POPUP, 0, 10, 200), k = mk("child", 0, WS_CHILD, a, 10, 50), v = mk("vchild", 0, WS_CHILD | WS_VISIBLE, a, 10, 50), z = mk("zero", 0, WS_CHILD, a, 0, 0), d = mk("dflt", 0, WS_OVERLAPPEDWINDOW, 0, CW_USEDEFAULT, CW_USEDEFAULT);
    struct { DLGTEMPLATE t; WORD m, c, s; WORD pt; WCHAR f[14]; WORD end[8]; } T = { { WS_POPUP | WS_CAPTION | WS_THICKFRAME | DS_SETFONT, 0, 0, 5, 5, 100, 50 }, 0, 0, 0, 8, L"MS Shell Dlg" };
    tag = "dlg"; HWND g = CreateDialogIndirectParamA(0, &T.t, 0, dp, 0);
    tag = "move"; SetWindowPos(a, 0, 20, 20, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE); SetWindowPos(a, 0, 0, 0, 220, 100, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE); tag = "dmove"; SetWindowPos(g, 0, 0, 0, 220, 100, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
    tag = "ddlg"; DestroyWindow(g); tag = "dover"; DestroyWindow(a);
    return 0;
}
