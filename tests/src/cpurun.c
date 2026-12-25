#include <windows.h>
/* Loads a pre-linked blob at a fixed address, calls each case, dumps the state area. */
int main(void){DWORD n;HANDLE f=CreateFileA("cases.bin",GENERIC_READ,1,0,3,0,0);
 BYTE*code=VirtualAlloc((void*)0x10000000,0x400000,MEM_COMMIT|MEM_RESERVE,PAGE_READWRITE);
 BYTE*st=VirtualAlloc((void*)0x11000000,0x400000,MEM_COMMIT|MEM_RESERVE,PAGE_READWRITE);DWORD hdr[4],old,i;
 if(!code||!st||f==INVALID_HANDLE_VALUE)return 2;
 ReadFile(f,hdr,16,&n,0);ReadFile(f,code,hdr[0],&n,0);ReadFile(f,st,hdr[1],&n,0);
 VirtualProtect(code,0x400000,hdr[3]?PAGE_EXECUTE_READWRITE:PAGE_EXECUTE_READ,&old);
 for(i=0;i<hdr[2];i++)((void(*)(void))(code+((DWORD*)st)[i]))();
 f=CreateFileA("out.bin",GENERIC_WRITE,0,0,2,0,0);WriteFile(f,st,hdr[1],&n,0);CloseHandle(f);return 0;}
