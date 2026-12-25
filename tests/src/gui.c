#include <windows.h>
#include <stdio.h>
static int paints; static char log_[4096];
LRESULT CALLBACK wp(HWND h,UINT m,WPARAM w,LPARAM l){PAINTSTRUCT ps;RECT r;switch(m){
case WM_CREATE:CreateWindowA("BUTTON","&Push",WS_CHILD|WS_VISIBLE,10,40,80,24,h,(HMENU)5,0,0);CreateWindowA("EDIT","hello",WS_CHILD|WS_VISIBLE|WS_BORDER,100,40,120,20,h,(HMENU)6,0,0);
 {HWND c=CreateWindowA("COMBOBOX","",WS_CHILD|WS_VISIBLE|CBS_DROPDOWNLIST,10,80,150,120,h,(HMENU)7,0,0);SendMessageA(c,CB_ADDSTRING,0,(LPARAM)"One");SendMessageA(c,CB_ADDSTRING,0,(LPARAM)"Two");SendMessageA(c,CB_SETCURSEL,1,0);}
 {HWND c=CreateWindowA("LISTBOX","",WS_CHILD|WS_VISIBLE|WS_BORDER|WS_VSCROLL|LBS_NOTIFY,240,40,120,100,h,(HMENU)8,0,0);char b[20];int i;for(i=0;i<20;i++){sprintf(b,"item %d",i);SendMessageA(c,LB_ADDSTRING,0,(LPARAM)b);}}
 return 0;
case WM_PAINT:{HDC d=BeginPaint(h,&ps);HPEN p=CreatePen(0,1,RGB(200,0,0));GetClientRect(h,&r);TextOutA(d,10,10,"Simdows GDI",11);SelectObject(d,p);MoveToEx(d,10,120,0);LineTo(d,200,180);Ellipse(d,20,130,100,190);EndPaint(h,&ps);DeleteObject(p);paints++;return 0;}
case WM_COMMAND:if(LOWORD(w)==5){char t[64];GetDlgItemTextA(h,6,t,64);printf("pushed '%s' paints=%d\n",t,paints);DestroyWindow(h);}return 0;
case WM_TIMER:KillTimer(h,1);SendMessageA(GetDlgItem(h,5),BM_CLICK,0,0);return 0;
case WM_DESTROY:PostQuitMessage(3);return 0;}return DefWindowProcA(h,m,w,l);}
int main(void){WNDCLASSA c={0};MSG m;HWND h;HMENU mb=CreateMenu(),f=CreatePopupMenu();AppendMenuA(f,0,100,"&Open\tCtrl+O");AppendMenuA(f,MF_SEPARATOR,0,0);AppendMenuA(f,0,101,"E&xit");AppendMenuA(mb,MF_POPUP,(UINT_PTR)f,"&File");
c.lpfnWndProc=wp;c.lpszClassName="T";c.hbrBackground=(HBRUSH)(COLOR_BTNFACE+1);c.hCursor=LoadCursor(0,IDC_ARROW);c.style=CS_HREDRAW|CS_VREDRAW;RegisterClassA(&c);
h=CreateWindowExA(0,"T","Test window",WS_OVERLAPPEDWINDOW|WS_VISIBLE,50,50,400,300,0,mb,0,0);printf("hwnd %d\n",h!=0);SetTimer(h,1,200,0);while(GetMessageA(&m,0,0,0)>0){TranslateMessage(&m);DispatchMessageA(&m);}printf("quit %d\n",(int)m.wParam);return m.wParam;}
