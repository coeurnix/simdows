// A plasma in plain Win32 and C++. Press F9 in Dev-C++ to compile and run it.
#include <windows.h>
#include <cmath>
#include <vector>

const int W = 320, H = 240;
std::vector<DWORD> pixels(W * H);
BITMAPINFO info;
double t = 0;

DWORD color(double v)
{
    int r = int(128 + 127 * sin(v * 3.14159));
    int g = int(128 + 127 * sin(v * 3.14159 + 2.1));
    int b = int(128 + 127 * sin(v * 3.14159 + 4.2));
    return r << 16 | g << 8 | b;
}

void draw()
{
    static double sx[W], sy[H];
    for (int x = 0; x < W; x++) sx[x] = sin(x / 28.0 + t);
    for (int y = 0; y < H; y++) sy[y] = sin(y / 19.0 - t * 1.3);
    for (int y = 0; y < H; y++)
        for (int x = 0; x < W; x++) {
            double dx = x - W / 2 - 60 * cos(t / 2), dy = y - H / 2 - 40 * sin(t / 3);
            pixels[y * W + x] = color((sx[x] + sy[y] + sin(sqrt(dx * dx + dy * dy) / 16)) / 2);
        }
}

LRESULT CALLBACK proc(HWND w, UINT m, WPARAM a, LPARAM b)
{
    switch (m) {
    case WM_TIMER:
        t += 0.05;
        draw();
        InvalidateRect(w, 0, FALSE);
        return 0;
    case WM_PAINT: {
        PAINTSTRUCT ps;
        RECT r;
        HDC dc = BeginPaint(w, &ps);
        GetClientRect(w, &r);
        StretchDIBits(dc, 0, 0, r.right, r.bottom, 0, 0, W, H, &pixels[0], &info, DIB_RGB_COLORS, SRCCOPY);
        EndPaint(w, &ps);
        return 0;
    }
    case WM_DESTROY:
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProc(w, m, a, b);
}

int WINAPI WinMain(HINSTANCE inst, HINSTANCE, LPSTR, int show)
{
    WNDCLASS c = {0};
    c.lpfnWndProc = proc;
    c.hInstance = inst;
    c.hCursor = LoadCursor(0, IDC_ARROW);
    c.lpszClassName = "plasma";
    RegisterClass(&c);
    info.bmiHeader.biSize = sizeof info.bmiHeader;
    info.bmiHeader.biWidth = W;
    info.bmiHeader.biHeight = -H;
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    draw();
    HWND w = CreateWindow("plasma", "Plasma", WS_OVERLAPPEDWINDOW, 420, 140, 660, 520, 0, 0, inst, 0);
    ShowWindow(w, show);
    SetTimer(w, 1, 20, 0);
    MSG m;
    while (GetMessage(&m, 0, 0, 0)) {
        TranslateMessage(&m);
        DispatchMessage(&m);
    }
    return 0;
}
