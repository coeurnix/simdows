// Puts the demo site together in demos/site: Simdows itself, the pages, the configurations and the programs they load.
// Downloads are kept in demos/.cache and checked against demos/checksums.json.  --accept records checksums of new files.
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto'; import { fileURLToPath } from 'node:url';
import { SOURCES } from './sources.mjs'; import { DEMOS } from './demos.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), at = (...p) => path.join(here, ...p), site = at('site'), accept = process.argv.includes('--accept');
const PART = 20 << 20; // Cloudflare serves static files of up to 25 MiB; the Worker joins the parts again.
if (!fs.existsSync(at('../dist/worker.js'))) { console.error('Run "npm run build" first.'); process.exit(1); }
const sums = fs.existsSync(at('checksums.json')) ? JSON.parse(fs.readFileSync(at('checksums.json'))) : {};
for (const f of fs.existsSync(site) ? fs.readdirSync(site) : []) fs.rmSync(path.join(site, f), { recursive: true, force: true }); for (const d of ['files', 'parts']) fs.mkdirSync(path.join(site, d), { recursive: true }); fs.mkdirSync(at('.cache'), { recursive: true });
const parts = {}, sizes = {};
for (const s of Object.values(SOURCES)) {
  const f = at('.cache', s.file); if (!fs.existsSync(f)) { console.log('fetching', s.file); const r = await fetch(s.url, { headers: { 'user-agent': 'curl/8' } }); if (!r.ok) throw new Error(`${s.url}: ${r.status}`); fs.writeFileSync(f, Buffer.from(await r.arrayBuffer())); }
  const b = fs.readFileSync(f), h = createHash('sha256').update(b).digest('hex'); if (sums[s.file] !== h) { if (sums[s.file] || !accept) throw new Error(`${s.file}: checksum ${h}, expected ${sums[s.file] ?? 'none recorded'}`); sums[s.file] = h; }
  add(s.file, b);
}
function add(name, b) { sizes[name] = b.length; if (b.length <= PART) { fs.writeFileSync(path.join(site, 'files', name), b); return; } const n = Math.ceil(b.length / PART); parts[name] = [n, b.length]; for (let i = 0; i < n; i++) fs.writeFileSync(path.join(site, 'parts', `${name}.${i}`), b.subarray(i * PART, (i + 1) * PART)); }
for (const f of fs.readdirSync(at('files'))) add(f, fs.readFileSync(at('files', f)));
fs.cpSync(at('../dist'), path.join(site, 'app'), { recursive: true }); fs.cpSync(at('web'), site, { recursive: true });
fs.mkdirSync(path.join(site, 'demos')); for (const f of fs.readdirSync(at('configs'))) { const c = JSON.parse(fs.readFileSync(at('configs', f))); for (const x of [...c.files ?? [], ...c.mounts ?? [], ...(c.disk ?? []).map(d => typeof d === 'string' ? { url: d } : d)]) if (x.url && !(path.basename(x.url) in sizes)) console.warn(`${f} names ${x.url}, which is missing.${x.url.endsWith('.simdows') ? ' Make it with demos/prepare.mjs.' : ''}`); fs.copyFileSync(at('configs', f), path.join(site, 'demos', f)); }
// Pages: the gallery and one page for each demo.
const esc = t => t.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`), link = (u, t) => `<a href="${esc(u)}">${esc(t)}</a>`, page = fs.readFileSync(at('play.html'), 'utf8'); fs.mkdirSync(path.join(site, 'play'));
const cards = { play: '', work: '' };
for (const d of DEMOS) {
  const c = JSON.parse(fs.readFileSync(at('configs', d.id + '.json'))), mb = [...c.files ?? [], ...(c.disk ?? []).map(x => typeof x === 'string' ? { url: x } : x)].reduce((n, f) => n + (f.url ? sizes[path.basename(f.url)] ?? 0 : 0), 0) / 1048576, size = mb < 10 ? mb.toFixed(1) : mb.toFixed(0);
  if (!fs.existsSync(at('web/shots', d.id + '.jpg'))) console.warn('no picture for', d.id);
  const credits = d.use.map(k => { const s = SOURCES[k]; return `${link(s.home, s.name)}, ${esc(s.license)}${s.source ? `, ${link(s.source, 'source code')}` : ''}`; }).join('<br>');
  const v = { id: d.id, title: esc(d.title), text: esc(d.text), help: esc(d.help), point: esc(d.point), size, credits };
  fs.writeFileSync(path.join(site, 'play', d.id + '.html'), page.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m));
  cards[d.group] += `<a class="card" href="/play/${d.id}"><img src="/shots/${d.id}.jpg" width="1280" height="800" alt="" loading="lazy"><div><h3>${v.title}</h3><p>${v.text}</p><small>${size} MB</small></div></a>\n`;
}
const rows = Object.values(SOURCES).map(s => `<tr><td>${link(s.home, s.name)}</td><td>${esc(s.license)}</td><td>${s.source ? link(s.source, 'Source') : ''}</td></tr>`).join('\n');
fs.writeFileSync(path.join(site, 'index.html'), fs.readFileSync(at('web/index.html'), 'utf8').replace('<!--play-->', cards.play).replace('<!--work-->', cards.work).replace('<!--sources-->', rows));
fs.writeFileSync(at('checksums.json'), JSON.stringify(sums, null, 1) + '\n'); fs.writeFileSync(at('parts.json'), JSON.stringify(parts, null, 1) + '\n');
console.log(`${Object.keys(sizes).length} files, ${(Object.values(sizes).reduce((a, b) => a + b) / 1048576).toFixed(0)} MB, in demos/site`);
