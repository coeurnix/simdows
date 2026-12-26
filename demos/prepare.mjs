// Makes the two demo disks that need a person (or this script) to click through a program first: Dev-C++, installed with its own setup,
// and the Eclipse workspace with the project open. Both are saved as change sets in demos/files.
//   node demos/prepare.mjs eclipse|devcpp     needs a built demo site (node demos/build.mjs)
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { serve } from '../tools/serve.mjs'; import { launch } from '../tests/cdp.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), sleep = ms => new Promise(r => setTimeout(r, ms));
export async function session(config) {
  const srv = await serve(path.join(here, 'site'), 0, { '/files/': path.join(here, '.cache'), '/own/': path.join(here, 'files') }), b = await launch({ width: 1280, height: 800 }), p = await b.page(srv.url + 'app/?temporary&nosw');
  await p.S('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }); await p.until('window.simdows', 20000);
  const m = (type, x, y, n = 1) => p.S('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: n });
  const s = { p, sleep, async click(x, y, n = 1) { await m('mouseMoved', x, y); await sleep(80); for (let i = 1; i <= n; i++) { await m('mousePressed', x, y, i); await sleep(40); await m('mouseReleased', x, y, i); } }, async key(key, vk, text, modifiers = 0) { const k = { key, code: /^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : key, windowsVirtualKeyCode: vk, modifiers }; await p.S('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...k }); await sleep(40); await p.S('Input.dispatchKeyEvent', { type: 'keyUp', ...k }); }, enter: () => s.key('Enter', 13, '\r'), type: t => p.S('Input.insertText', { text: t }),
    wins: () => p.eval('JSON.stringify([...simdows.wins.values()].filter(w => w.vis).map(w => w.title ?? ""))').then(JSON.parse), async win(re, ms = 120000) { for (let t = 0; t < ms; t += 500) { if ((await s.wins()).some(w => re.test(w))) return; await sleep(500); } throw new Error(`no window ${re}: ${await s.wins()}`); }, async gone(re, ms = 120000) { for (let t = 0; t < ms; t += 500) { if (!(await s.wins()).some(w => re.test(w))) return; await sleep(500); } throw new Error(`window ${re} stays`); },
    shot: n => p.shot(path.join(here, '.cache', n + '.png')), async save(name) { const n = await p.eval(`(async () => { const b = await simdows.saveDisk({ changes: true }); const u = URL.createObjectURL(b); window.blob_ = new Uint8Array(await b.arrayBuffer()); return b.size; })()`); const o = []; for (let i = 0; i < n; i += 3 << 20) o.push(Buffer.from(await p.eval(`(() => { let s = ''; const a = blob_.subarray(${i}, ${i + (3 << 20)}); for (let j = 0; j < a.length; j += 32768) s += String.fromCharCode(...a.subarray(j, j + 32768)); return btoa(s); })()`), 'base64')); fs.writeFileSync(path.join(here, 'files', name), Buffer.concat(o)); console.log(name, n); }, async close() { await b.close(); srv.close?.(); } };
  await p.eval(`simdows.boot(${JSON.stringify(config)}).then(() => 1)`); return s;
}
const file = (p, url, unzip) => ({ path: p, url, unzip });
const recipes = {
  async devcpp() {
    const s = await session({ id: 'prep', persistence: 'temporary', files: [file('C:\\Setup\\devcpp.exe', '/files/devcpp-4.9.9.2_setup.exe')], start: ['C:\\Setup\\devcpp.exe'] });
    await s.win(/Dev-C/); for (let i = 0; i < 4; i++) { await s.enter(); await sleep(1500); } await s.enter(); // welcome, language, license, components, folder
    await sleep(25000); await s.enter(); await sleep(8000); await s.enter(); await sleep(9000); await s.enter(); await sleep(1000); // first run: look, code completion, its cache
    for (let i = 0; i < 80 && (await s.wins()).some(w => /first time/.test(w)); i++) { await s.click(708, 541); await sleep(2500); }
    await sleep(4000); await s.click(457, 551); await s.click(789, 526); await sleep(1000); await s.click(946, 75); await s.gone(/./); // no tips, then close
    await s.p.eval(`simdows.fs.remove('C:\\\\Setup')`); await s.save('devcpp.simdows'); return s;
  },
  async eclipse() {
    const c = JSON.parse(fs.readFileSync(path.join(here, 'configs/eclipse.json'), 'utf8')); delete c.disk; for (const f of c.files) if (fs.existsSync(path.join(here, 'files', path.basename(f.url)))) f.url = '/own/' + path.basename(f.url);
    const start = c.start[0]; delete c.start; const s = await session(c), put = (to, text) => s.p.eval(`simdows.fs.write(${JSON.stringify('C:\\workspace\\' + to)}, new TextEncoder().encode(${JSON.stringify(text)}))`), own = f => fs.readFileSync(path.join(here, 'files', f), 'utf8');
    // The workspace is part of the change set: Eclipse remembers the time of every file.
    await put('Fireworks\\src\\Fireworks.java', own('Fireworks.java')); await put('Fireworks\\.project', own('fireworks.project')); await put('Fireworks\\.classpath', own('fireworks.classpath')); await put('.metadata\\.plugins\\org.eclipse.core.runtime\\.settings\\org.eclipse.ui.prefs', 'eclipse.preferences.version=1\r\nshowIntro=false\r\n');
    await s.p.eval(`simdows.run(${JSON.stringify(start.command)}, ${JSON.stringify(start.args + ' -perspective org.eclipse.jdt.ui.JavaPerspective')}).then(() => 1)`); await s.win(/^Java - /); await sleep(9000);
    const down = async (...k) => { for (const c of k) { await s.key(c === '>' ? 'ArrowRight' : 'ArrowDown', c === '>' ? 39 : 40); await sleep(1200); } };
    await s.click(60, 40); await sleep(1200); await s.click(90, 405); await s.win(/^Import/); await sleep(1500); await s.type('existing'); await sleep(3500); await s.click(400, 228); await sleep(500); await s.click(556, 567); await sleep(2500); // File, Import, Existing projects
    await s.type('c:\\workspace\\Fireworks'); await s.enter(); await sleep(2500); await s.click(655, 597); await s.gone(/^Import/); await sleep(6000);
    await s.click(130, 151); await down('>', 'v', '>', 'v', '>', 'v'); await s.enter(); await s.win(/Fireworks\.java/); await sleep(5000); await s.click(237, 69); await s.win(/^Fireworks$/); await sleep(5000); await s.shot('e1'); // open the source, run it once
    await s.click(1109, 315); await s.gone(/^Fireworks$/); await s.click(1008, 15); await sleep(2500); await s.click(20, 40); await sleep(1200); await s.shot('e2'); await s.key('x', 88, 'x'); await s.gone(/./); await sleep(3000); // close it, maximize, File, Exit
    await s.save('eclipse-project.simdows'); return s;
  },
};
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) { const s = await recipes[process.argv[2]](); console.log(await s.wins()); await s.close(); process.exit(); }
