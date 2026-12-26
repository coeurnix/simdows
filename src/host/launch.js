// The start page: choose where to run, what to run and with which settings, before a machine exists.
import { h, svg, size, base, pick, dropped } from './ui.js'; import { G, logo } from './art.js'; import { envs, held, newId } from './envs.js';
const RUN = /\.(exe|msi|bat|cmd|com)$/i, SCREENS = [[640, 480], [800, 600], [1024, 768], [1152, 864], [1280, 720], [1280, 1024], [1600, 900], [1920, 1080]], MEM = [128, 256, 512, 1024, 2047];
/** File names in a ZIP, from its central directory. */
async function zipNames(f) {
  const b = new Uint8Array(await f.slice(Math.max(0, f.size - 66000)).arrayBuffer()), at = f.size - b.length, d = new DataView(b.buffer); let e = b.length - 22; while (e >= 0 && d.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) return [];
  const n = d.getUint16(e + 10, true), len = d.getUint32(e + 12, true), o = d.getUint32(e + 16, true), c = o >= at ? b.subarray(o - at, o - at + len) : new Uint8Array(await f.slice(o, o + len).arrayBuffer()), v = new DataView(c.buffer, c.byteOffset, c.length), out = []; let p = 0;
  for (let i = 0; i < n && p + 46 <= c.length; i++) { const l = v.getUint16(p + 28, true); out.push(new TextDecoder().decode(c.subarray(p + 46, p + 46 + l)).replace(/\//g, '\\')); p += 46 + l + v.getUint16(p + 30, true) + v.getUint16(p + 32, true); } return out;
}
/** Programs that a set of dropped files offers, most likely first. */
async function runnable(l) {
  const out = []; for (const f of l) if (RUN.test(f.path)) out.push(f.path); else if (/\.zip$/i.test(f.path) && l.length === 1) out.push(...(await zipNames(f.file).catch(() => [])).filter(n => RUN.test(n)).map(n => f.path + '\\' + n));
  const rank = n => (/^(setup|install)/i.test(base(n)) ? 0 : /\.msi$/i.test(n) ? 1 : /unins|redist|directx|dxsetup|crash|config|readme/i.test(n) ? 4 : /\.exe$/i.test(n) ? 2 : 3) + n.split('\\').length / 10; return out.sort((a, b) => rank(a) - rank(b));
}
const option = (v, t, sel) => h('option', { value: String(v), selected: sel }, t);
/** Show the start page inside an element. `busy` names an environment that another tab is using. */
export async function launcher(os, { last = null, busy = null, notice = null } = {}) {
  await os.shutdown(true); os.render(); os.$('root').className = 'launching'; const list = await envs(), open = new Set(); for (const e of list) if (await held(e.id)) open.add(e.id);
  let files = [], where = busy ?? (list.some(e => e.id === last) ? last : list[0]?.id ?? 'new'); const P = id => { try { return JSON.parse(localStorage.getItem('simdows.prefs.' + id)) ?? {}; } catch { return {}; } };
  const name = h('input', { type: 'text', value: list.length ? 'Simdows ' + (list.length + 1) : 'Simdows', 'aria-label': 'Name' }), drop = h('button', { class: 'dz', onclick: () => add(pick({ multiple: true }).then(l => l.map(f => ({ path: f.name, file: f })))) }), prog = h('select', { 'aria-label': 'Program to run' }), args = h('input', { type: 'text', placeholder: 'Command-line options (optional)', 'aria-label': 'Command-line options' }), what = h('div', { class: 'row' }, prog, args);
  const mem = h('select'), scr = h('select'), view = h('select', {}, option('desktop', 'Desktop'), option('app', 'Only the program')), net = h('input', { type: 'text', placeholder: 'Off. To allow: example.org, *.example.net' }), always = h('input', { type: 'checkbox', checked: !!localStorage.getItem('simdows.launcher') }), keep = h('input', { type: 'checkbox' }), go = h('button', { class: 'b p big' }), envl = h('div', { class: 'el', role: 'radiogroup', 'aria-label': 'Where to run' });
  const settings = () => { const p = P(where), s = p.screen?.join('×'); mem.replaceChildren(...MEM.map(m => option(m, m + ' MB', (p.memory ?? 512) === m))); scr.replaceChildren(option('', 'Fit the window', !s), ...SCREENS.map(x => option(x.join('×'), x.join(' × '), s === x.join('×')))); net.value = (p.network ?? []).join(', '); keep.checked = p.saveDisk !== false; };
  const row = (id, t, s, extra) => h('label', { class: where === id ? 'on' : '' }, h('input', { type: 'radio', name: 'w', checked: where === id, onchange: () => { where = id; draw(); settings(); } }), h('span', {}, t, h('small', {}, s)), extra);
  const draw = () => {
    envl.replaceChildren(...list.map(e => row(e.id, e.name, open.has(e.id) ? 'Open in another tab' : [e.t ? new Date(e.t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '', e.used ? size(e.used) : ''].filter(Boolean).join(' · '))), row('new', 'New machine', 'Starts empty and is kept', where === 'new' ? name : null), row('temp', 'Temporary machine', 'Starts empty; nothing is kept'));
    const r = prog.value && files.length ? 'Run ' + base(prog.value) : 'Start'; go.textContent = open.has(where) ? 'Move it to this tab' : r; copy.hidden = !open.has(where); what.hidden = !files.length; view.disabled = !prog.value;
    drop.replaceChildren(svg(G.down), h('span', {}, h('b', {}, files.length ? files.length === 1 ? files[0].path : `${files.length} files` : 'Drop a program here to run it'), h('small', {}, files.length ? size(files.reduce((s, f) => s + f.file.size, 0)) + '. Click to choose something else.' : 'An installer, program, folder, ZIP, disc image or .simdows package. Or click to choose.')));
  };
  const add = async p => { const l = await p; if (!l.length) return; if (l.length === 1 && /\.simdows$/i.test(l[0].path)) return done({ pkg: l[0] }); files = l; const r = await runnable(l); prog.replaceChildren(...r.map((x, i) => option(x, x, !i)), option('', r.length ? 'Just add the files' : 'Add the files', !r.length)); draw(); go.focus(); };
  const copy = h('button', { class: 'b big', onclick: () => done({ copy: true }) }, 'Open a temporary copy'); prog.addEventListener('change', draw); let done;
  const card = h('div', { class: 'card launch', role: 'dialog', 'aria-label': 'Start Simdows' }, h('div', { class: 'lh' }, h('span', { html: logo(40, '#1d1b33', '#5b5bd6') }), h('div', {}, h('h2', {}, 'Simdows'), h('small', {}, notice ?? 'Windows programs in your browser'))), drop, what, h('h4', {}, 'Where to run it'), envl,
    h('details', {}, h('summary', {}, 'Settings'), h('div', { class: 'grid' }, h('label', {}, 'Memory per program', mem), h('label', {}, 'Screen size', scr), h('label', {}, 'Show', view), h('label', {}, 'Network access', net), h('label', { class: 'ck' }, keep, ' Allow saving its disk to a file'))),
    h('div', { class: 'lf' }, h('label', {}, always, ' Show this page every time'), copy, go));
  always.addEventListener('change', () => { try { always.checked ? localStorage.setItem('simdows.launcher', '1') : localStorage.removeItem('simdows.launcher'); } catch {} });
  const b = os.$('boot'); b.className = 'stop lp'; b.replaceChildren(card); settings(); draw(); go.focus();
  const R = await new Promise(r => { done = x => r(x ?? {}); go.addEventListener('click', () => done()); card.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') done(); }); b.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('on'); }); b.addEventListener('dragleave', () => drop.classList.remove('on')); b.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('on'); add(dropped(e.dataTransfer)); }); });
  if (R.pkg) { const f = R.pkg; os.package(f.file).catch(e => { if (os.state === 'off') launcher(os, { last, notice: e.message }); }); return; }
  const temp = where === 'temp', id = where === 'new' ? newId(name.value || 'Simdows') : temp ? 'temp' : where, cur = list.find(e => e.id === where), p = temp ? {} : P(id);
  p.memory = +mem.value; p.network = net.value.split(/[\s,;]+/).filter(Boolean); if (keep.checked) delete p.saveDisk; else p.saveDisk = false; if (scr.value) p.screen = scr.value.split('×').map(Number); else delete p.screen; if (!temp) try { localStorage.setItem('simdows.prefs.' + id, JSON.stringify(p)); } catch {}
  const run = files.length ? prog.value : '', app = run && view.value === 'app';
  const cfg = { name: cur?.name ?? (temp ? 'Temporary' : name.value || 'Simdows'), id, memory: p.memory, persistence: temp ? 'temporary' : 'persistent', mode: app ? 'app' : 'desktop', debug: os.debug ?? false, exit: app ? 'close' : 'none', permissions: { network: p.network, saveDisk: keep.checked }, display: p.screen ? { width: p.screen[0], height: p.screen[1] } : {} };
  os.onenv?.(id, temp); await os.boot(cfg, { take: open.has(where) && !R.copy, copy: !!R.copy }); if (files.length) await os.importFiles(files, null, null, null, { run, args: args.value });
}
