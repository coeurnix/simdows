// Behaviour that real programs (Dev-C++, Code::Blocks, eMule, WinMerge, DirectX setup) turned out to depend on.
#define COBJMACROS
#include <windows.h>
#include <commctrl.h>
#include <prsht.h>
#include <wincrypt.h>
#include <io.h>
#include <errno.h>
#include <stdio.h>
#include <string.h>
static int msgs[0x500], depth, deepest; static WNDPROC old; static HWND bar;
static LRESULT CALLBACK sub(HWND h, UINT m, WPARAM w, LPARAM l) { // a toolbar that sizes itself again whenever it is sized
  LRESULT r; if (m < 0x500) msgs[m]++; r = CallWindowProcA(old, h, m, w, l);
  if (m == WM_SIZE && depth < 20) { if (++depth > deepest) deepest = depth; SendMessageA(h, TB_AUTOSIZE, 0, 0); depth--; } return r;
}
static INT_PTR CALLBACK dlg(HWND h, UINT m, WPARAM w, LPARAM l) { return m == WM_INITDIALOG; }
static UINT CALLBACK pcb(HWND h, UINT m, PROPSHEETPAGEA *p) { if (m != PSPCB_ADDREF) printf("page callback %u, value %ld\n", m, (long)p->lParam); return 1; }
static DWORD CALLBACK ender(void *h) { Sleep(100); EndDialog((HWND)h, 7); return 0; }
static INT_PTR CALLBACK threaded(HWND h, UINT m, WPARAM w, LPARAM l) { if (m == WM_INITDIALOG) CloseHandle(CreateThread(0, 0, ender, h, 0, 0)); return 0; }
static void lng(const char *s) { char b[300] = "?"; DWORD n = GetLongPathNameA(s, b, 300); printf("long [%s] = %lu [%s]\n", s, n, b); }
static HBITMAP dib(int w, int h, int bpp, void **bits) { BITMAPINFO i = {{sizeof(BITMAPINFOHEADER), w, -h, 1, (WORD)bpp}}; return CreateDIBSection(0, &i, 0, bits, 0, 0); }
int main(int argc, char **argv) {
  char dir[300], ini[330], b[600], *p; int i; DWORD n; if (argc > 1) return GetFileAttributesA("compat-cwd.txt") != ~0u ? 5 : 6;
  // file handles and empty names
  errno = 0; printf("tell %ld", _tell(-1)); printf(" errno %d; lseek %ld; length %ld; eof %d\n", errno, _lseek(-1, 0, 0), _filelength(-1), _eof(-1));
  errno = 0; i = _access("", 0); printf("access '' %d errno %d; attributes %lx error %lu\n", i, errno, GetFileAttributesA(""), GetLastError());
  // long names keep their form
  GetTempPathA(300, dir); GetLongPathNameA(dir, dir, 300); strcat(dir, "Simdows Compat"); CreateDirectoryA(dir, 0); SetCurrentDirectoryA(dir); CreateDirectoryA("Sub Folder", 0);
  lng("sub folder"); lng("SUB FOLDER\\"); lng(".\\sub folder"); lng("none");
  // a section may hold lines without '='
  strcpy(ini, dir); strcat(ini, "\\t.ini"); { FILE *f = fopen(ini, "w"); fputs("[A]\nfirst.cab, 2\n; note\nkey = value\nkey=again\n\n[B]\nx=1\n", f); fclose(f); }
  n = GetPrivateProfileSectionA("A", b, sizeof b, ini); printf("section %lu:", n); for (p = b; *p; p += strlen(p) + 1) printf(" [%s]", p); puts("");
  // atoms: names keep the letters of the first use and belong to one process
  { ATOM a = AddAtomA("SimdowsAtom-aAaA"), c = FindAtomA("SIMDOWSATOM-AAAA"); GetAtomNameA(c, b, 100); printf("atom same %d name %s global %d\n", a == c, b, GlobalFindAtomA("SimdowsAtom-aAaA")); AddAtomA("simdowsatom-aaaa"); DeleteAtom(a); printf("after one delete %d", FindAtomA("SimdowsAtom-aAaA") == a); DeleteAtom(a); printf(", after two %d\n", FindAtomA("SimdowsAtom-aAaA")); }
  // bits that cannot be read draw nothing
  { void *q, *no = VirtualAlloc(0, 65536, MEM_RESERVE, PAGE_NOACCESS); HDC d = CreateCompatibleDC(0); HBITMAP m = dib(4, 4, 32, &q); BITMAPINFO bi = {{sizeof(BITMAPINFOHEADER), 4, 4, 1, 24}}; SelectObject(d, m); printf("bad bits %d %d %d\n", StretchDIBits(d, 0, 0, 4, 4, 0, 0, 4, 4, no, &bi, 0, SRCCOPY), SetDIBitsToDevice(d, 0, 0, 4, 4, 0, 0, 0, 4, no, &bi, 0), SetDIBits(d, m, 0, 4, no, &bi, 0)); DeleteDC(d); DeleteObject(m); }
  // image lists in a stream
  { HIMAGELIST l = ImageList_Create(5, 3, ILC_COLOR24 | ILC_MASK, 0, 4), k = 0; void *q; HBITMAP m = dib(35, 3, 32, &q); IStream *s; LARGE_INTEGER z = {{0}}; IMAGEINFO ii; int cx, cy; DWORD head[7];
    for (i = 0; i < 105; i++) ((DWORD *)q)[i] = i % 5 ? (i % 35 / 5) * 0x202020 + 0x000010 : 0xff00ff; GdiFlush(); ImageList_AddMasked(l, m, 0xff00ff); ImageList_SetOverlayImage(l, 2, 1); DeleteObject(m);
    CreateStreamOnHGlobal(0, 1, &s); printf("write %d", ImageList_Write(l, s)); IStream_Seek(s, z, 0, 0); IStream_Read(s, head, 28, 0); printf(" head %lx count %lu", head[0], head[1] & 0xffff); IStream_Seek(s, z, 0, 0); k = ImageList_Read(s); ImageList_GetIconSize(k, &cx, &cy); printf(" read %d images %dx%d:", ImageList_GetImageCount(k), cx, cy);
    { HDC d = CreateCompatibleDC(0); HBITMAP o = dib(5, 3, 32, &q); SelectObject(d, o); for (i = 0; i < 7; i++) { RECT r = {0, 0, 5, 3}; FillRect(d, &r, GetStockObject(WHITE_BRUSH)); ImageList_Draw(k, i, d, 0, 0, ILD_TRANSPARENT); GdiFlush(); printf(" %06lx/%06lx", ((DWORD *)q)[0] & 0xffffff, ((DWORD *)q)[6] & 0xffffff); } puts(""); DeleteDC(d); } IStream_Release(s); }
  // window messages
  { WNDCLASSA c = {0}; HWND w; TBBUTTON t[2] = {{0, 100, 4, 0}, {1, 101, 4, 0}}; c.lpfnWndProc = DefWindowProcA; c.lpszClassName = "compat"; RegisterClassA(&c); InitCommonControls(); w = CreateWindowA("compat", "", WS_POPUP, -2000, 0, 300, 200, 0, 0, 0, 0); ShowWindow(w, SW_SHOWNOACTIVATE);
    bar = CreateWindowA("ToolbarWindow32", 0, WS_CHILD | WS_VISIBLE, 0, 0, 0, 0, w, 0, 0, 0); SendMessageA(bar, TB_BUTTONSTRUCTSIZE, sizeof(TBBUTTON), 0); SendMessageA(bar, TB_ADDBUTTONSA, 2, (LPARAM)t); old = (WNDPROC)SetWindowLongA(bar, GWL_WNDPROC, (LONG)sub);
    SendMessageA(bar, TB_AUTOSIZE, 0, 0); printf("toolbar nesting is limited: %d\n", deepest < 3); memset(msgs, 0, sizeof msgs); SetWindowPos(bar, 0, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE); printf("no change: changing %d changed %d size %d\n", msgs[WM_WINDOWPOSCHANGING], msgs[WM_WINDOWPOSCHANGED], msgs[WM_SIZE]);
    { void *q; HDC d = CreateCompatibleDC(0); HBITMAP m = dib(80, 30, 32, &q); HWND e = CreateWindowA("static", "XXXX", WS_CHILD | WS_VISIBLE, 0, 0, 80, 30, w, 0, 0, 0); int dark = 0; SelectObject(d, m); PatBlt(d, 0, 0, 80, 30, WHITENESS); SendMessageA(e, WM_PAINT, (WPARAM)d, 0); GdiFlush(); for (i = 0; i < 2400; i++) if ((((DWORD *)q)[i] & 0xff) < 100) dark++; printf("a control paints into the given context %d\n", dark > 10); DeleteDC(d); }
    DestroyWindow(w); }
  // comctl32's own property sheet templates, from which MFC takes a font
  for (i = 1006; i <= 1020; i += 14) { HMODULE h = GetModuleHandleA("comctl32.dll"); HRSRC r = FindResourceA(h, MAKEINTRESOURCEA(i), RT_DIALOG); printf("sheet template %d %d\n", i, r && LockResource(LoadResource(h, r)) != 0); }
  { static struct { DLGTEMPLATE t; WORD z[4]; } t = {{WS_CHILD | DS_CONTROL, 0, 0, 0, 0, 100, 50}}; PROPSHEETPAGEA g = {sizeof g}; PROPSHEETHEADERA h = {sizeof h}; HWND s, c; MSG m;
    g.dwFlags = PSP_DLGINDIRECT | PSP_USECALLBACK; g.pResource = &t.t; g.pfnDlgProc = dlg; g.lParam = 42; g.pfnCallback = pcb; h.dwFlags = PSH_PROPSHEETPAGE | PSH_MODELESS | PSH_WIZARD; h.nPages = 1; h.ppsp = &g; h.pszCaption = "t"; s = (HWND)PropertySheetA(&h);
    c = (HWND)SendMessageA(s, PSM_GETTABCONTROL, 0, 0); printf("wizard tabs %d\n", (int)SendMessageA(c, TCM_GETITEMCOUNT, 0, 0)); DestroyWindow(s); while (PeekMessageA(&m, 0, 0, 0, 1)) DispatchMessageA(&m); }
  // structures inside signatures, and Microsoft's public roots
  { static const BYTE tm[] = {0x17, 13, '1', '1', '0', '2', '2', '0', '0', '7', '0', '3', '4', '5', 'Z'}, bc[] = {0x30, 6, 1, 1, 0xff, 2, 1, 2}, os[] = {4, 3, 7, 8, 9}, in[] = {2, 2, 0xff, 0x7f}, op[] = {0x30, 18, 0xa0, 6, 0x80, 4, 0, 'H', 0, 'i', 0xa1, 8, 0x80, 6, 'h', ':', '/', '/', 'x', 'y'}, bad[] = {0x30, 9, 1};
    union { BYTE b[400]; DWORD d[100]; FILETIME t; CRYPT_DATA_BLOB o; int i; } u; SYSTEMTIME st; DWORD e = X509_ASN_ENCODING | PKCS_7_ASN_ENCODING; static BYTE h[2][20] = {{0xcd, 0xd4, 0xee, 0xae, 0x60, 0, 0xac, 0x7f, 0x40, 0xc3, 0x80, 0x2c, 0x17, 0x1e, 0x30, 0x14, 0x80, 0x30, 0xc0, 0x72}, {0x8f, 0x43, 0x28, 0x8a, 0xd2, 0x72, 0xf3, 0x10, 0x3b, 0x6f, 0xb1, 0x42, 0x84, 0x85, 0xea, 0x30, 0x14, 0xc0, 0xbc, 0xfe}};
    HCERTSTORE root = CertOpenSystemStoreA(0, "ROOT"); n = sizeof u; i = CryptDecodeObject(e, PKCS_UTC_TIME, tm, sizeof tm, 0, &u, &n); FileTimeToSystemTime(&u.t, &st); printf("decoded time %d %lu %d-%d-%d %d:%d:%d", i, n, st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond);
    n = 400; i = CryptDecodeObject(e, X509_BASIC_CONSTRAINTS2, bc, sizeof bc, 0, &u, &n); printf("; authority %d %lu %lu %lu", i, u.d[0], u.d[1], u.d[2]); n = 400; i = CryptDecodeObject(e, X509_OCTET_STRING, os, sizeof os, 0, &u, &n); printf("; bytes %d %lu %d", i, u.o.cbData, u.o.pbData[2]); n = 400; i = CryptDecodeObject(e, X509_INTEGER, in, sizeof in, 0, &u, &n); printf("; number %d %d\n", i, u.i);
    n = 400; i = CryptDecodeObject(e, "1.3.6.1.4.1.311.2.1.12", op, sizeof op, 0, &u, &n); printf("program %d [%ls] [%ls]", i, (WCHAR *)u.d[0], *(WCHAR **)(u.d[1] + 4)); n = 1; i = CryptDecodeObject(e, X509_OCTET_STRING, os, sizeof os, 0, &u, &n); printf("; short %d %lu", i, GetLastError()); n = 400; i = CryptDecodeObject(e, X509_OCTET_STRING, bad, sizeof bad, 0, &u, &n); printf("; damaged %d\n", i);
    for (i = 0; i < 2; i++) { CRYPT_HASH_BLOB hb = {20, h[i]}; PCCERT_CONTEXT c = CertFindCertificateInStore(root, e, 0, CERT_FIND_SHA1_HASH, &hb, 0); CERT_CHAIN_PARA cp = {sizeof cp}; PCCERT_CHAIN_CONTEXT cc = 0; FILETIME ft; SYSTEMTIME at = {2015, 6, 1, 1}; char nm[200] = ""; int f; if (!c) { puts("root missing"); continue; } SystemTimeToFileTime(&at, &ft); CertGetNameStringA(c, CERT_NAME_SIMPLE_DISPLAY_TYPE, 0, 0, nm, 200); CertGetCertificateChain(0, c, &ft, 0, &cp, 0, 0, &cc);
      printf("%s: error %lx length %lu policy", nm, cc->TrustStatus.dwErrorStatus, cc->rgpChain[0]->cElement); for (f = 0; f < 2; f++) { CERT_CHAIN_POLICY_PARA pp = {sizeof pp, f ? 0x20000 : 0}; CERT_CHAIN_POLICY_STATUS ps = {sizeof ps}; CertVerifyCertificateChainPolicy(CERT_CHAIN_POLICY_MICROSOFT_ROOT, cc, &pp, &ps); printf(" %lx", ps.dwError); } puts(""); CertFreeCertificateChain(cc); CertFreeCertificateContext(c); } CertCloseStore(root, 0); }
  // strict multiplication and division as Java does them: scaled by 2^-15360 and back in the 80-bit format
  { static const unsigned short b1[5] = {0, 0, 0, 0x8000, 0x03ff}, b2[5] = {0, 0, 0, 0x8000, 0x7bff}; volatile double x = 12, y = 1000, q, m; __asm__ volatile("fldl %2; fldt %4; fmulp; fdivl %3; fldt %5; fmulp; fstpl %0; fldl %2; fldt %4; fmulp; fmull %3; fldt %5; fmulp; fstpl %1" : "=m"(q), "=m"(m) : "m"(x), "m"(y), "m"(b1), "m"(b2) : "st", "st(1)"); printf("strict %g %g\n", q, m); }
  // a dialog ended from another thread
  { static struct { DLGTEMPLATE t; WORD z[4]; } t = {{WS_POPUP, 0, 0, 0, 0, 100, 50}}; printf("dialog ended by a thread %d\n", (int)DialogBoxIndirectParamA(0, &t.t, 0, threaded, 0)); }
  // a program is found through the PATH its parent has just set
  { STARTUPINFOA si = {sizeof si}; PROCESS_INFORMATION pi; char self[300]; GetModuleFileNameA(0, self, 300); CopyFileA(self, "Sub Folder\\compat-child.exe", 0); fclose(fopen("compat-cwd.txt", "w")); strcpy(b, dir); strcat(b, "\\Sub Folder"); SetEnvironmentVariableA("PATH", b); strcpy(b, "compat-child x");
    if (CreateProcessA(0, b, 0, 0, 0, 0, 0, 0, &si, &pi)) { WaitForSingleObject(pi.hProcess, 20000); GetExitCodeProcess(pi.hProcess, &n); printf("child %lu\n", n); } else printf("child not found %lu\n", GetLastError()); }
  Sleep(50); DeleteFileA("Sub Folder\\compat-child.exe"); DeleteFileA("compat-cwd.txt"); DeleteFileA("t.ini"); RemoveDirectoryA("Sub Folder"); SetCurrentDirectoryA(".."); printf("cleaned %d\n", RemoveDirectoryA(dir)); return 0;
}
