// Z-order of owned windows, and small pieces found while running large applications: image lists, list view sizes, messages, pixel formats.
#include <windows.h>
#include <commctrl.h>
#include <stdio.h>
static HWND w[5]; static char id(HWND h) { for (int i = 0; i < 5; i++) if (w[i] == h) return 'a' + i; return 0; }
static void show(const char *n) { printf("%-9s ", n); for (HWND h = GetTopWindow(0); h; h = GetWindow(h, GW_HWNDNEXT)) if (id(h)) putchar(id(h)); putchar('\n'); }
static HWND mk(HWND o, DWORD ex) { return CreateWindowExA(ex, "zz", "", WS_POPUP | WS_VISIBLE, 5, 5, 60, 40, o, 0, 0, 0); }
static void msg(DWORD e) { char b[200] = ""; DWORD n = FormatMessageA(FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS, 0, e, 0x409, b, 200, 0); while (n && b[n - 1] < 32) b[--n] = 0; printf("%08lx %s\n", e, b); }
int main(void) {
  WNDCLASSA c = {0}; c.lpfnWndProc = DefWindowProcA; c.lpszClassName = "zz"; RegisterClassA(&c); InitCommonControls();
  w[0] = mk(0, 0); w[1] = mk(w[0], 0); w[2] = mk(w[1], 0); w[3] = mk(0, 0); show("created");
  SetWindowPos(w[0], HWND_TOP, 0, 0, 0, 0, 3 | SWP_NOACTIVATE); show("owner up");
  SetWindowPos(w[3], HWND_TOP, 0, 0, 0, 0, 3 | SWP_NOACTIVATE); show("other up");
  w[4] = mk(0, WS_EX_TOPMOST); SetWindowPos(w[0], HWND_TOP, 0, 0, 0, 0, 3 | SWP_NOACTIVATE); show("topmost");
  HIMAGELIST l = ImageList_Create(0, 0, ILC_COLOR, 1, 1); printf("zero list %d\n", l != 0); l = ImageList_Create(16, 16, ILC_COLOR24, 1, 1); printf("list %d size0 %d\n", l != 0, ImageList_SetIconSize(l, 0, 0)); ImageList_Destroy(l);
  msg(2); msg(0x80070005); msg(0x80020005); msg(0x80004002); msg(0x80040154);
  return 0;
}
