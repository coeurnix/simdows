// Differential test programs. Golden outputs were recorded on real Windows with `node tests/run.mjs --record`.
// node: true  -> also runs headless in Node (no graphics); gl: true -> needs WebGL, run by tests/browser.mjs.
// Only programs listed here with native !== false are ever started on the host.
export const PROGRAMS = [
  { exe: 'hello.exe', node: true }, { exe: 'getf.exe', node: true }, { exe: 'gui.exe', node: true }, { exe: 'sys.exe', node: true }, { exe: 'crt.exe', node: true }, { exe: 'sec.exe', node: true }, { exe: 'zorder.exe', node: true }, { exe: 'compat.exe', node: true }, { exe: 'stockfnt.exe', node: true }, { exe: 'manyfn.exe', node: true }, { exe: 'usp.exe', node: true }, { exe: 'dlgnest.exe', node: true }, { exe: 'batapp.exe', node: true }, { exe: 'tlb.exe', node: true }, { exe: 'tz.exe', node: true }, { exe: 'var.exe', node: true }, { exe: 'sock.exe', node: true }, { exe: 'shlw.exe', node: true }, { exe: 'ole2.exe', node: true }, { exe: 'emf.exe', node: true }, { exe: 'rest.exe', node: true }, { exe: 'str60.exe', node: true }, { exe: 'unpack.exe', node: true }, { exe: 'nullarg.exe', node: true }, { exe: 'inf.exe', node: true }, { exe: 'dlgst.exe', node: true },
  // native: false -> the golden file is a snapshot of Simdows itself: colours differ from GDI+ by up to one step in blended pixels.
  { exe: 'order.exe', node: true, native: false }, // one deviation: a hidden dialog without controls does not take the focus
  { exe: 'gdip.exe', node: true, native: false },
  { exe: 'patch.exe', node: true, native: false }, // antivirus software stops it on Windows; its expected output follows from the documentation
  { exe: 'd3d9.exe', gl: true }, { exe: 'opengl.exe', gl: true }, { exe: 'ddraw.exe', gl: true }, { exe: 'audio.exe', gl: true },
];
