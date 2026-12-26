/* Keys in a dialog inside a dialog, as installers build their pages, and the order in which overlapping controls paint. */
#include <windows.h>
#include <stdio.h>
#include <commctrl.h>
static HWND outer, inner; static int quiet = 1; static WNDPROC old;
static INT_PTR CALLBACK dp(HWND w, UINT m, WPARAM a, LPARAM b)
{
    if (!quiet && m == WM_COMMAND) printf("  %s command id %d code %d control %s\n", w == outer ? "outer" : "inner", LOWORD(a), HIWORD(a), !b ? "none" : GetParent((HWND)b) == outer ? "of outer" : "of inner");
    if (!quiet && m == DM_GETDEFID) printf("  %s asked for its default\n", w == outer ? "outer" : "inner");
    return m == WM_INITDIALOG ? 0 : 0;
}
static LRESULT CALLBACK sp(HWND w, UINT m, WPARAM a, LPARAM b) { if (m == WM_PAINT) printf(" %d", GetDlgCtrlID(w)); return CallWindowProc(old, w, m, a, b); }
static HWND make(HWND parent, DWORD style)
{
    static WORD t[64]; DLGTEMPLATE *d = (DLGTEMPLATE *)t; ZeroMemory(t, sizeof t); d->style = style; d->cx = 200; d->cy = 120;
    return CreateDialogIndirect(GetModuleHandle(0), d, parent, dp);
}
static HWND ctl(HWND p, char *c, char *t, DWORD s, int id, int x, int y, int cx) { HWND h = CreateWindow(c, t, WS_CHILD | WS_VISIBLE | s, x, y, cx, 22, p, (HMENU)(INT_PTR)id, 0, 0); if (id > 100) old = (WNDPROC)SetWindowLongPtr(h, GWLP_WNDPROC, (LONG_PTR)sp); return h; }
static LRESULT CALLBACK np(HWND w, UINT m, WPARAM a, LPARAM b) { if (m == WM_NOTIFY && !quiet) { NMTREEVIEW *n = (NMTREEVIEW *)b; if ((int)n->hdr.code == TVN_ITEMEXPANDING || (int)n->hdr.code == TVN_ITEMEXPANDED || (int)n->hdr.code == TVN_DELETEITEM) printf("  notify %d action %x\n", (int)n->hdr.code, (int)n->hdr.code == TVN_DELETEITEM ? 0 : n->action); } return DefWindowProc(w, m, a, b); }
/* Delphi empties a branch by collapsing it with TVE_COLLAPSERESET, open or not. */
static void tree(int open)
{
    WNDCLASS c = { 0 }; HWND p, t; HTREEITEM r; TVINSERTSTRUCT i; c.lpfnWndProc = np; c.lpszClassName = "tvp"; RegisterClass(&c); InitCommonControls();
    p = CreateWindow("tvp", 0, WS_POPUP | WS_VISIBLE, 0, 0, 200, 200, 0, 0, 0, 0); t = CreateWindow(WC_TREEVIEW, "", WS_CHILD | WS_VISIBLE | TVS_HASBUTTONS, 0, 0, 200, 200, p, (HMENU)5, 0, 0);
    ZeroMemory(&i, sizeof i); i.hInsertAfter = TVI_LAST; i.item.mask = TVIF_TEXT; i.item.pszText = "a"; r = TreeView_InsertItem(t, &i); i.hParent = r; TreeView_InsertItem(t, &i); TreeView_InsertItem(t, &i);
    if (open) TreeView_Expand(t, r, TVE_EXPAND); quiet = 0; printf("collapse and reset, open %d\n", open); { int x = TreeView_Expand(t, r, TVE_COLLAPSE | TVE_COLLAPSERESET); quiet = 1; printf("  returned %d, %d items, state %x\n", !!x, TreeView_GetCount(t), TreeView_GetItemState(t, r, 0xffff)); } DestroyWindow(p);
}
static void press(char *n, HWND dlg, HWND to, int key)
{
    MSG m; printf("%s\n", n); m.hwnd = to; m.message = WM_KEYDOWN; m.wParam = key; m.lParam = 1; m.time = 0; m.pt.x = m.pt.y = 0;
    quiet = 0; { int r = IsDialogMessage(dlg, &m); printf("  returned %d\n", !!r); } quiet = 1; { HWND f = GetFocus(); printf("  focus %d\n", f ? GetDlgCtrlID(f) : -1); }
}
int main(void)
{
    HWND ok, chk, edit; MSG m; setvbuf(stdout, 0, _IONBF, 0);
    outer = make(0, WS_POPUP | WS_CAPTION | WS_VISIBLE);
    ok = ctl(outer, "button", "Next", BS_DEFPUSHBUTTON | WS_TABSTOP, 1, 10, 150, 80); ctl(outer, "button", "Cancel", WS_TABSTOP, 2, 100, 150, 80);
    inner = make(outer, WS_CHILD | WS_VISIBLE | DS_CONTROL);
    chk = ctl(inner, "button", "Run", BS_AUTOCHECKBOX | WS_TABSTOP, 11, 10, 10, 80); edit = ctl(inner, "edit", "", WS_TABSTOP, 12, 10, 40, 80);
    SetForegroundWindow(outer); SetFocus(chk);
    press("enter, inner dialog, checkbox", inner, chk, VK_RETURN); press("enter, outer dialog, checkbox", outer, chk, VK_RETURN); press("escape, inner dialog", inner, chk, VK_ESCAPE);
    press("tab, inner dialog, checkbox", inner, chk, VK_TAB); press("enter, inner dialog, edit", inner, edit, VK_RETURN); press("tab, inner dialog, edit", inner, GetFocus(), VK_TAB); press("tab, inner dialog, button of the outer", inner, ok, VK_TAB); press("enter, inner dialog, button of the outer", inner, ok, VK_RETURN);
    DestroyWindow(inner);
    ctl(outer, "static", "text", SS_LEFT, 101, 10, 100, 100); ctl(outer, "static", "", SS_ETCHEDHORZ, 102, 10, 105, 200); ctl(outer, "static", "more", SS_LEFT, 103, 40, 100, 100);
    printf("paint order"); while (PeekMessage(&m, 0, 0, 0, PM_REMOVE)) DispatchMessage(&m); printf("\n");
    printf("after everything is invalid"); InvalidateRect(outer, 0, 1); RedrawWindow(outer, 0, 0, RDW_INVALIDATE | RDW_ALLCHILDREN | RDW_ERASE); while (PeekMessage(&m, 0, 0, 0, PM_REMOVE)) DispatchMessage(&m); printf("\n");
    printf("UpdateWindow"); RedrawWindow(outer, 0, 0, RDW_INVALIDATE | RDW_ALLCHILDREN | RDW_ERASE | RDW_UPDATENOW); printf("\n");
    tree(0); tree(1);
    return 0;
}
