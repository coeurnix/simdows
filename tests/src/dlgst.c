/* Styles that dialog templates end up with (never shown). */
#include <windows.h>
#include <stdio.h>
static INT_PTR CALLBACK dp(HWND h, UINT m, WPARAM w, LPARAM l) { return 0; }
int main(void) {
    static const DWORD st[] = { WS_POPUP | WS_CAPTION | WS_SYSMENU, WS_CHILD | WS_CAPTION, WS_CHILD | WS_CAPTION | DS_CONTROL, WS_CHILD | WS_CAPTION | WS_SYSMENU | DS_CONTROL | DS_3DLOOK, WS_POPUP | WS_CAPTION | DS_CONTROL, WS_POPUP | DS_MODALFRAME | WS_CAPTION, WS_CHILD | WS_BORDER | DS_CONTROL, WS_POPUP | WS_CAPTION | DS_CONTEXTHELP | WS_SYSMENU };
    struct { DLGTEMPLATE t; WORD m, c, s; WORD end[8]; } T = { { WS_POPUP | WS_CAPTION, 0, 0, 5, 5, 100, 50 } }; HWND o = CreateDialogIndirectParamA(0, &T.t, 0, dp, 0);
    for (int i = 0; i < 8; i++) { T.t.style = st[i]; HWND h = CreateDialogIndirectParamA(0, &T.t, o, dp, 0); RECT r, c; GetWindowRect(h, &r); GetClientRect(h, &c); printf("%d style %08lx ex %08lx id %d frame %d %d\n", i, GetWindowLongA(h, GWL_STYLE), GetWindowLongA(h, GWL_EXSTYLE), (st[i] & WS_CHILD) ? GetDlgCtrlID(h) : 0, r.right - r.left > c.right, r.bottom - r.top - c.bottom > 12); DestroyWindow(h); }
    return 0;
}
