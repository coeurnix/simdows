// Reads the joystick through WinMM and DirectInput and the keyboard until button 1 has been seen and released.
#define DIRECTINPUT_VERSION 0x0800
#define COBJMACROS
#include <windows.h>
#include <mmsystem.h>
#include <dinput.h>
#include <stdio.h>
static BOOL CALLBACK en(const DIDEVICEINSTANCEA *d, void *p) { *(GUID *)p = d->guidInstance; return DIENUM_STOP; }
int main(void) { IDirectInput8A *di; GUID g = {0}; IDirectInputDevice8A *d = 0; printf("ready\n"); fflush(stdout); DWORD end = GetTickCount() + 15000; JOYINFOEX j = {sizeof j, JOY_RETURNALL}; while (joyGetPosEx(0, &j) && GetTickCount() < end) Sleep(10); JOYCAPSA c; joyGetDevCapsA(0, &c, sizeof c); printf("caps %u axes %u buttons\n", c.wNumAxes, c.wNumButtons);
  DirectInput8Create(GetModuleHandleA(0), DIRECTINPUT_VERSION, &IID_IDirectInput8A, (void **)&di, 0); IDirectInput8_EnumDevices(di, DI8DEVCLASS_GAMECTRL, en, &g, DIEDFL_ATTACHEDONLY); IDirectInput8_CreateDevice(di, &g, &d, 0); IDirectInputDevice8_SetDataFormat(d, &c_dfDIJoystick2); IDirectInputDevice8_SetCooperativeLevel(d, GetConsoleWindow(), DISCL_BACKGROUND | DISCL_NONEXCLUSIVE); IDirectInputDevice8_Acquire(d);
  while (GetTickCount() < end) { joyGetPosEx(0, &j); if (j.dwButtons & 1) { DIJOYSTATE2 s; IDirectInputDevice8_Poll(d); IDirectInputDevice8_GetDeviceState(d, sizeof s, &s); printf("mm x%lu y%lu b%lx pov%lu di x%ld y%ld b%d\n", j.dwXpos >> 12, j.dwYpos >> 12, j.dwButtons, j.dwPOV, s.lX >> 12, s.lY >> 12, s.rgbButtons[0] >> 7); fflush(stdout); while (j.dwButtons & 1 && GetTickCount() < end) { Sleep(10); joyGetPosEx(0, &j); } printf("released\n"); return 0; } Sleep(10); } printf("timeout\n"); return 1; }
