// Packs dist/ with the starters into release/simdows-<version>.zip, the download for people who only want to use Simdows.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), v = JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).version, top = `simdows-${v}/`;
if (!fs.existsSync(path.join(root, 'dist/core.wasm'))) { console.error('Run "npm run build" first.'); process.exit(1); }
const files = [...fs.readdirSync(path.join(root, 'tools/release')).map(f => [f, 'tools/release/' + f]), ['LICENSE.txt', 'LICENSE'], ...fs.readdirSync(path.join(root, 'dist'), { recursive: true }).map(f => f.replaceAll('\\', '/')).filter(f => fs.statSync(path.join(root, 'dist', f)).isFile()).map(f => ['app/' + f, 'dist/' + f])].sort((a, b) => a[0] < b[0] ? -1 : 1);
const now = new Date(), time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1, date = now.getFullYear() - 1980 << 9 | now.getMonth() + 1 << 5 | now.getDate(), out = [], dir = []; let at = 0;
const add = b => { out.push(b); at += b.length; };
for (const [name, src] of files) {
  const data = fs.readFileSync(path.join(root, src)), z = zlib.deflateRawSync(data, { level: 9 }), n = Buffer.from(top + name), h = Buffer.alloc(26), pos = at;
  h.writeUInt16LE(20, 0); h.writeUInt16LE(0x800, 2); h.writeUInt16LE(8, 4); h.writeUInt16LE(time, 6); h.writeUInt16LE(date, 8); h.writeUInt32LE(zlib.crc32(data), 10); h.writeUInt32LE(z.length, 14); h.writeUInt32LE(data.length, 18); h.writeUInt16LE(n.length, 22);
  add(Buffer.from('PK\x03\x04')); add(h); add(n); add(z);
  const c = Buffer.alloc(46); c.write('PK\x01\x02'); c.writeUInt16LE(3 << 8 | 20, 4); h.copy(c, 6, 0, 24); c.writeUInt32LE((/\.(sh|command)$/.test(name) ? 0o100755 : 0o100644) * 65536, 38); c.writeUInt32LE(pos, 42); dir.push(c, n);
}
const cd = Buffer.concat(dir), end = Buffer.alloc(22); end.write('PK\x05\x06'); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
fs.mkdirSync(path.join(root, 'release'), { recursive: true }); const f = path.join(root, `release/simdows-${v}.zip`); fs.writeFileSync(f, Buffer.concat([...out, cd, end])); console.log(f, fs.statSync(f).size);
