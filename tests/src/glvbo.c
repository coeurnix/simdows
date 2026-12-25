// VBO + IBO geometry, SGIS mipmaps, texturing on a high unit, lighting: the pattern used by Neverball's renderer.
#include <windows.h>
#include <GL/gl.h>
#include <stdio.h>
#include <math.h>
typedef void(APIENTRY*G)(int, unsigned*); typedef void(APIENTRY*B)(unsigned, unsigned); typedef void(APIENTRY*D)(unsigned, int, const void*, unsigned); typedef void(APIENTRY*U)(unsigned);
static G gen; static B bnd; static D dat; static U act, cact; static HDC dc;
struct V { float p[3], n[3], t[2]; };
static void show(const char *n) { unsigned char p[4]; int i; printf("%-12s", n); static const int q[5][2] = {{100,100},{60,60},{140,60},{60,140},{140,140}}; for (i = 0; i < 5; i++) { glReadPixels(q[i][0], q[i][1], 1, 1, GL_RGBA, GL_UNSIGNED_BYTE, p); printf(" %02x%02x%02x", p[0], p[1], p[2]); } printf(" e%x\n", glGetError()); SwapBuffers(dc); glClearColor(.1f,.2f,.3f,0); glClear(0x4500); }
int main(void) {
  WNDCLASSA c = {0}; c.lpfnWndProc = DefWindowProcA; c.lpszClassName = "g"; RegisterClassA(&c); HWND w = CreateWindowA("g", "g", WS_POPUP | WS_VISIBLE, 40, 40, 200, 200, 0, 0, 0, 0); dc = GetDC(w);
  PIXELFORMATDESCRIPTOR pf = { sizeof pf, 1, PFD_DRAW_TO_WINDOW | PFD_SUPPORT_OPENGL | PFD_DOUBLEBUFFER, 0, 32 }; pf.cDepthBits = 24; pf.cStencilBits = 8; SetPixelFormat(dc, ChoosePixelFormat(dc, &pf), &pf); wglMakeCurrent(dc, wglCreateContext(dc));
  gen = (G)wglGetProcAddress("glGenBuffersARB"); bnd = (B)wglGetProcAddress("glBindBufferARB"); dat = (D)wglGetProcAddress("glBufferDataARB"); act = (U)wglGetProcAddress("glActiveTextureARB"); cact = (U)wglGetProcAddress("glClientActiveTextureARB");
  static unsigned char px[64*64*3]; int x, y, i; for (y = 0; y < 64; y++) for (x = 0; x < 64; x++) { px[3*(y*64+x)] = 200; px[3*(y*64+x)+1] = 100; px[3*(y*64+x)+2] = 40; } unsigned t, b[2];
  glGenTextures(1, &t); glBindTexture(GL_TEXTURE_2D, t); glTexParameteri(0xde1, 0x2801, 0x2601); glTexParameteri(0xde1, 0x8191, 1); glTexParameteri(0xde1, 0x8191, 1); glTexParameteri(0xde1, 0x2801, 0x2703); glTexImage2D(0xde1, 0, GL_RGB, 64, 64, 0, GL_RGB, GL_UNSIGNED_BYTE, px);
  struct V v[4] = {{{-1,-1,0},{0,0,1},{0,0}},{{1,-1,0},{0,0,1},{1,0}},{{1,1,0},{0,0,1},{1,1}},{{-1,1,0},{0,0,1},{0,1}}}; unsigned short ix[6] = {0,1,2,0,2,3}; gen(2, b); bnd(0x8892, b[0]); dat(0x8892, sizeof v, v, 0x88e4); bnd(0x8892, 0); bnd(0x8893, b[1]); dat(0x8893, sizeof ix, ix, 0x88e4); bnd(0x8893, 0);
  glViewport(0, 0, 200, 200); glClearColor(.1f,.2f,.3f,0); glClear(0x4500); glEnable(GL_NORMALIZE); glEnable(GL_CULL_FACE); glEnable(GL_DEPTH_TEST); glEnable(GL_BLEND); glBlendFunc(0x302, 0x303); glEnable(GL_LIGHTING);
  for (i = 0; i < 6; i++) { int u = i < 3 ? 0 : 2, lit = i % 3; act(0x84c0); glDisable(0xde1); act(0x84c0 + u); cact(0x84c0 + u); glEnable(0xde1); glTexEnvi(0x2300, 0x2200, 0x2100); glEnableClientState(0x8074); glEnableClientState(0x8075); glEnableClientState(0x8078); glBindTexture(0xde1, t);
    glMatrixMode(0x1701); glLoadIdentity(); { float n = .1f, f = 512, k = 1.5f, m[16] = {k,0,0,0, 0,k,0,0, 0,0,-1,-1, 0,0,-2*n,0}; glMultMatrixf(m); } glMatrixMode(0x1700); glLoadIdentity(); glTranslatef(0, 0, -2);
    { float d[4] = {.8f,.8f,.8f,1}, a[4] = {.2f,.2f,.2f,1}, s[4] = {0,0,0,1}, e[4] = {0,0,0,1}, lp[4] = {1,1,4,1}, ld[4] = {1,.9f,.8f,1}; glMaterialfv(0x408, 0x1201, d); glMaterialfv(0x408, 0x1200, a); glMaterialfv(0x408, 0x1202, s); glMaterialfv(0x408, 0x1600, e); glLightfv(0x4000, 0x1203, lp); glLightfv(0x4000, 0x1201, ld); glEnable(0x4000); }
    if (lit) glEnable(0xb50); else { glDisable(0xb50); glColor4f(1, 1, 1, 1); } bnd(0x8892, b[0]); bnd(0x8893, b[1]); glVertexPointer(3, 0x1406, 32, 0); glNormalPointer(0x1406, 32, (void*)12); glTexCoordPointer(2, 0x1406, 32, (void*)24); if (lit == 2) { glPushMatrix(); glScalef(1, -1, 1); glFrontFace(GL_CW); } glDrawElements(4, 6, 0x1403, 0); if (lit == 2) { glPopMatrix(); glFrontFace(GL_CCW); } bnd(0x8892, 0); bnd(0x8893, 0); glDisableClientState(0x8078); { char n[20]; sprintf(n, "unit%d lit%d", u, lit); show(n); } }
  return 0;
}
