const $ = id => document.getElementById(id), os = $('screen'), out = $('out'), code = $('code');
const CONSOLE = `#include <stdio.h>
#include <windows.h>

int main(void)
{
    OSVERSIONINFO v = { sizeof v };
    GetVersionEx(&v);
    printf("Hello from Windows %d.%d, build %d\\n",
        v.dwMajorVersion, v.dwMinorVersion, v.dwBuildNumber);

    for (int n = 2, found = 0; found < 20; n++) {
        int prime = 1;
        for (int d = 2; d * d <= n; d++)
            if (n % d == 0) prime = 0;
        if (prime) { printf("%d ", n); found++; }
    }
    printf("\\n");
    return 0;
}
`, WINDOW = `#include <windows.h>
#include <math.h>

LRESULT CALLBACK proc(HWND w, UINT m, WPARAM a, LPARAM b)
{
    if (m == WM_PAINT) {
        PAINTSTRUCT ps; HDC dc = BeginPaint(w, &ps);
        RECT r; GetClientRect(w, &r);
        for (int i = 0; i < 90; i++) {
            double t = i * 3.14159 / 45;
            HPEN p = CreatePen(PS_SOLID, 1, RGB(120 + 100 * cos(t), 80, 200));
            HGDIOBJ old = SelectObject(dc, p);
            MoveToEx(dc, r.right / 2 + r.right / 2.3 * cos(t), r.bottom / 2 + r.bottom / 2.3 * sin(t), 0);
            LineTo(dc, r.right / 2 + r.right / 2.3 * cos(3 * t), r.bottom / 2 + r.bottom / 2.3 * sin(3 * t));
            SelectObject(dc, old); DeleteObject(p);
        }
        EndPaint(w, &ps);
        return 0;
    }
    if (m == WM_DESTROY) PostQuitMessage(0);
    return DefWindowProc(w, m, a, b);
}

int main(void)
{
    WNDCLASS c = { CS_HREDRAW | CS_VREDRAW, proc };
    c.hbrBackground = (HBRUSH)(COLOR_WINDOW + 1);
    c.lpszClassName = "lines";
    RegisterClass(&c);
    CreateWindow("lines", "Lines", WS_OVERLAPPEDWINDOW | WS_VISIBLE, 40, 20, 460, 400, 0, 0, 0, 0);
    MSG m;
    while (GetMessage(&m, 0, 0, 0)) DispatchMessage(&m);
    return 0;
}
`;
code.value = CONSOLE; code.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('run').click(); });
let ready = null, program = null;
const start = async () => { await customElements.whenDefined('simdows-os'); await os.boot(); os.addEventListener('output', e => { out.textContent += e.detail.text; }); };
$('run').onclick = async () => {
  $('run').disabled = true; os.classList.toggle('off', !/CreateWindow|MessageBox|DialogBox/.test(code.value)); $('note').textContent = ready ? '' : 'Starting…';
  try {
    await (ready ??= start()); if (program) { await program.kill?.(); program = null; }
    $('note').textContent = 'Compiling…'; out.textContent = '';
    await os.fs.write('C:\\work\\main.c', new TextEncoder().encode(code.value));
    const tcc = await os.run('C:\\tcc\\tcc.exe', 'main.c -o main.exe -luser32 -lgdi32', { cwd: 'C:\\work' });
    if (await tcc.exited !== 0) { $('note').textContent = 'The compiler found a mistake.'; return; }
    const p = program = await os.run('C:\\work\\main.exe', '', { cwd: 'C:\\work' }); $('note').textContent = 'Running'; $('run').disabled = false;
    const c = await p.exited; if (program === p) { program = null; $('note').textContent = `The program ended with code ${c}.`; }
  } catch (e) { ready = null; $('note').textContent = e.message; } finally { $('run').disabled = false; }
};
$('ex').onclick = () => { const w = code.value !== WINDOW; code.value = w ? WINDOW : CONSOLE; $('ex').textContent = w ? 'Example with text' : 'Example with a window'; };
