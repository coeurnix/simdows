// Registry: tree of keys with typed values. Strings are held as JS strings, everything else as bytes.
export const SZ = 1, EXPAND = 2, BIN = 3, DWORD = 4, MULTI = 7;
export class Key {
  constructor(name, parent = null) { this.name = name; this.parent = parent; this.keys = new Map(); this.vals = new Map(); this.t = Date.now(); }
  sub(path, create) { let k = this; for (const s of path.split('\\')) { if (!s) continue; let n = k.keys.get(s.toLowerCase()); if (!n) { if (!create) return null; n = new Key(s, k); k.keys.set(s.toLowerCase(), n); REG.rev++; } k = n; } return k; }
  get(n) { return this.vals.get(n.toLowerCase()); }
  set(n, t, d) { this.vals.set(n.toLowerCase(), { n, t, d }); REG.rev++; }
  get path() { return this.parent ? this.parent.path + '\\' + this.name : this.name; }
}
export const REG = { rev: 0 };
export class Registry {
  constructor() { this.root = new Key('ROOT'); this.HKLM = this.root.sub('HKEY_LOCAL_MACHINE', 1); this.HKU = this.root.sub('HKEY_USERS', 1); this.HKCU = this.HKU.sub('S-1-5-21-1004336348-1177238915-682003330-1003', 1); this.HKCR = this.HKLM.sub('Software\\Classes', 1); this.HKCC = this.HKLM.sub('System\\CurrentControlSet\\Hardware Profiles\\Current', 1); }
  /** "HKLM\\Software\\X" */
  at(path, create) { const [h, ...r] = path.split('\\'); const k = this[{ HKEY_LOCAL_MACHINE: 'HKLM', HKEY_CURRENT_USER: 'HKCU', HKEY_CLASSES_ROOT: 'HKCR', HKEY_USERS: 'HKU', HKEY_CURRENT_CONFIG: 'HKCC' }[h.toUpperCase()] ?? h.toUpperCase()]; return k ? k.sub(r.join('\\'), create) : null; }
  set(path, name, v) { const k = this.at(path, true); if (!k) return; if (typeof v === 'number') k.set(name, DWORD, new Uint8Array(new Uint32Array([v]).buffer)); else if (Array.isArray(v)) k.set(name, MULTI, v.join('\0') + '\0'); else if (v instanceof Uint8Array) k.set(name, BIN, v); else k.set(name, SZ, String(v)); }
  get(path, name) { const v = this.at(path)?.get(name); if (!v) return undefined; return v.t === DWORD ? new DataView(v.d.buffer, v.d.byteOffset).getUint32(0, true) : v.d; }
  dump(k = this.root) { return [k.name, [...k.vals.values()].map(v => [v.n, v.t, typeof v.d === 'string' ? v.d : [...v.d].map(b => b.toString(16).padStart(2, '0')).join('')]), [...k.keys.values()].map(c => this.dump(c))]; }
  load(a, k = this.root) { for (const [n, t, d] of a[1]) k.set(n, t, t === SZ || t === EXPAND || t === MULTI ? d : new Uint8Array((d.match(/../g) ?? []).map(x => parseInt(x, 16)))); for (const c of a[2]) this.load(c, k.sub(c[0], true)); }
  /** Import .reg text (REGEDIT4 / 5.00). */
  importText(s) {
    let k = null;
    for (const l of s.replace(/^\ufeff/, '').replace(/\\\r?\n\s*/g, '').split(/\r?\n/)) {
      let m;
      if (m = l.match(/^\[(-?)(.+)\]$/)) { if (m[1]) { const q = this.at(m[2]); if (q?.parent) q.parent.keys.delete(q.name.toLowerCase()); k = null; } else k = this.at(m[2], true); }
      else if (k && (m = l.match(/^(?:"((?:[^"\\]|\\.)*)"|@)=(.*)$/))) {
        const un = x => x.replace(/\\(.)/g, '$1'), n = un(m[1] ?? ''), v = m[2]; let q;
        if (v[0] === '"') k.set(n, SZ, un(v.slice(1, -1)));
        else if (q = v.match(/^dword:([0-9a-f]+)/i)) k.set(n, DWORD, new Uint8Array(new Uint32Array([parseInt(q[1], 16)]).buffer));
        else if (q = v.match(/^hex(?:\(([0-9a-f]+)\))?:(.*)/i)) { const b = new Uint8Array(q[2].split(',').filter(x => x.trim()).map(x => parseInt(x, 16))), t = parseInt(q[1] ?? '3', 16); k.set(n, t, t === 2 || t === 7 || t === 1 ? String.fromCharCode(...new Uint16Array(b.buffer.slice(0, b.length & ~1))).replace(/\0$/, '') : b); }
        else if (v === '-') k.vals.delete(n.toLowerCase());
      }
    }
  }
}
const UP = 'C:\\Documents and Settings\\User';
export const FOLDERS = { // CSIDL -> [registry name, path, common?]
  0: ['Desktop', UP + '\\Desktop'], 2: ['Programs', UP + '\\Start Menu\\Programs'], 5: ['Personal', UP + '\\My Documents'], 6: ['Favorites', UP + '\\Favorites'], 7: ['Startup', UP + '\\Start Menu\\Programs\\Startup'], 8: ['Recent', UP + '\\Recent'], 9: ['SendTo', UP + '\\SendTo'],
  0xb: ['Start Menu', UP + '\\Start Menu'], 0xd: ['My Music', UP + '\\My Documents\\My Music'], 0xe: ['My Video', UP + '\\My Documents\\My Videos'], 0x10: ['Desktop', UP + '\\Desktop'], 0x14: ['Fonts', 'C:\\WINDOWS\\Fonts'], 0x15: ['Templates', UP + '\\Templates'],
  0x16: ['Common Start Menu', 'C:\\Documents and Settings\\All Users\\Start Menu', 1], 0x17: ['Common Programs', 'C:\\Documents and Settings\\All Users\\Start Menu\\Programs', 1], 0x18: ['Common Startup', 'C:\\Documents and Settings\\All Users\\Start Menu\\Programs\\Startup', 1], 0x19: ['Common Desktop', 'C:\\Documents and Settings\\All Users\\Desktop', 1],
  0x1a: ['AppData', UP + '\\Application Data'], 0x1c: ['Local AppData', UP + '\\Local Settings\\Application Data'], 0x20: ['Cache', UP + '\\Local Settings\\Temporary Internet Files'], 0x21: ['Cookies', UP + '\\Cookies'], 0x22: ['History', UP + '\\Local Settings\\History'], 0x23: ['Common AppData', 'C:\\Documents and Settings\\All Users\\Application Data', 1],
  0x24: ['', 'C:\\WINDOWS'], 0x25: ['', 'C:\\WINDOWS\\system32'], 0x26: ['', 'C:\\Program Files'], 0x27: ['My Pictures', UP + '\\My Documents\\My Pictures'], 0x28: ['', UP], 0x2b: ['', 'C:\\Program Files\\Common Files'], 0x2e: ['Common Documents', 'C:\\Documents and Settings\\All Users\\Documents', 1], 0x2f: ['Common Administrative Tools', 'C:\\Documents and Settings\\All Users\\Start Menu\\Programs\\Administrative Tools', 1],
};
/** First-boot state. */
export function seed(vfs, reg) {
  for (const k in FOLDERS) vfs.mkdirs(FOLDERS[k][1]);
  for (const d of ['C:\\WINDOWS\\Temp', 'C:\\WINDOWS\\system32\\drivers', 'C:\\WINDOWS\\system', 'C:\\WINDOWS\\inf', UP + '\\Local Settings\\Temp', 'C:\\Program Files\\Common Files\\Microsoft Shared']) vfs.mkdirs(d);
  const txt = s => new TextEncoder().encode(s);
  vfs.put('C:\\WINDOWS\\win.ini', txt('; for 16-bit app support\r\n[fonts]\r\n[extensions]\r\n[mci extensions]\r\n[files]\r\n'));
  vfs.put('C:\\WINDOWS\\system.ini', txt('[drivers]\r\nwave=mmdrv.dll\r\n[boot]\r\nshell=explorer.exe\r\n'));
  const cv = 'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion', nt = 'HKLM\\Software\\Microsoft\\Windows NT\\CurrentVersion', ex = '\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer';
  const S = (k, o) => { for (const n in o) reg.set(k, n, o[n]); };
  S(cv, { ProgramFilesDir: 'C:\\Program Files', CommonFilesDir: 'C:\\Program Files\\Common Files', ProgramFilesPath: '%ProgramFiles%', DevicePath: 'C:\\WINDOWS\\inf' });
  S(nt, { ProductName: 'Microsoft Windows XP', CurrentVersion: '5.1', CurrentBuildNumber: '2600', CurrentBuild: '2600', CSDVersion: 'Service Pack 3', CurrentType: 'Uniprocessor Free', SystemRoot: 'C:\\WINDOWS', RegisteredOwner: 'User', RegisteredOrganization: '', ProductId: '00000-000-0000000-00000' });
  for (const k of ['Fonts', 'FontSubstitutes', 'Winlogon', 'Image File Execution Options']) reg.at(nt + '\\' + k, true);
  for (const k of ['Run', 'RunOnce', 'Uninstall', 'App Paths', 'SharedDLLs', 'Policies\\Explorer']) reg.at(cv + '\\' + k, true);
  for (const k in FOLDERS) { const [n, p, c] = FOLDERS[k]; if (n) for (const s of ['\\Shell Folders', '\\User Shell Folders']) reg.set((c ? 'HKLM' : 'HKCU') + ex + s, n, p); }
  S('HKLM\\Software\\Microsoft\\DirectX', { Version: '4.09.00.0904', InstalledVersion: new Uint8Array([0, 0, 0, 9, 0, 0, 0, 0]) });
  S('HKLM\\Software\\Microsoft\\Internet Explorer', { Version: '6.0.2900.5512', Build: '62900' });
  S('HKLM\\Software\\Microsoft\\Windows Script Host\\Settings', { Enabled: 1 });
  S('HKLM\\Hardware\\Description\\System\\CentralProcessor\\0', { ProcessorNameString: 'Simdows Virtual x86 Processor', '~MHz': 2400, VendorIdentifier: 'GenuineIntel', Identifier: 'x86 Family 6 Model 13 Stepping 8' });
  S('HKLM\\System\\CurrentControlSet\\Control\\Windows', { CSDVersion: 0x300 });
  for (const k of ['CLSID', 'Interface', 'TypeLib']) reg.at('HKCR\\' + k, true);
  S('HKLM\\System\\CurrentControlSet\\Control\\ProductOptions', { ProductType: 'WinNT' });
  S('HKLM\\System\\CurrentControlSet\\Control\\Session Manager\\Environment', { OS: 'Windows_NT', Path: 'C:\\WINDOWS\\system32;C:\\WINDOWS', PROCESSOR_ARCHITECTURE: 'x86', NUMBER_OF_PROCESSORS: '1', TEMP: 'C:\\WINDOWS\\Temp', windir: 'C:\\WINDOWS' });
  S('HKLM\\System\\CurrentControlSet\\Control\\Nls\\CodePage', { ACP: '1252', OEMCP: '437' });
  S('HKLM\\System\\CurrentControlSet\\Control\\ComputerName\\ComputerName', { ComputerName: 'SIMDOWS' });
  S('HKCU\\Control Panel\\Desktop', { Wallpaper: '', DragFullWindows: '1', FontSmoothing: '2', CursorBlinkRate: '530', MenuShowDelay: '200', LogPixels: 96 });
  S('HKCU\\Control Panel\\International', { Locale: '00000409', sLanguage: 'ENU', sCountry: 'United States', iCountry: '1', sDecimal: '.', sThousand: ',', sDate: '/', sTime: ':', sShortDate: 'M/d/yyyy', sLongDate: 'dddd, MMMM dd, yyyy', sTimeFormat: 'h:mm:ss tt' });
  S('HKCU\\Environment', { TEMP: UP + '\\Local Settings\\Temp', TMP: UP + '\\Local Settings\\Temp' });
  for (const [e, t] of [['.txt', 'txtfile'], ['.exe', 'exefile'], ['.lnk', 'lnkfile'], ['.htm', 'htmlfile'], ['.html', 'htmlfile'], ['.reg', 'regfile'], ['.msi', 'Msi.Package']]) reg.set('HKCR\\' + e, '', t);
  reg.set('HKCR\\exefile\\shell\\open\\command', '', '"%1" %*');
  reg.set('HKCR\\txtfile\\shell\\open\\command', '', 'notepad.exe %1');
}
// ---- time zone: the browser's, under the name Windows gives it ----
const ZONES = { 'Central European': 'W. Europe', 'Greenwich Mean Time': 'GMT', 'Coordinated Universal Time': 'Greenwich', 'Eastern European': 'FLE', Japan: 'Tokyo', Korean: 'Korea', 'Australian Eastern': 'AUS Eastern', Brasilia: 'E. South America', Moscow: 'Russian', 'Hawaii-Aleutian': 'Hawaiian', Alaska: 'Alaskan', Argentina: 'SA Eastern' };
// Windows' map positions, which programs of the time (old Java among them) use to identify a zone.
const MAPID = 'GMT0,1 W. Europe2,3 Russian6,7 Arabian8,9 Singapore16,17 Taipei16,17 Tokyo18,19 Korea18,19 AUS Eastern20,21 Hawaiian28,29 Alaskan30,31 Pacific32,33 Mountain34,35 Central36,37 Eastern38,39 Atlantic40,41 SA Eastern42,43 FLE-1,67 Israel-1,70 India-1,74 China-1,75 E. South America-1,80 Newfoundland-1,81 New Zealand78,79 South Africa4,69 Greenwich88,89';
/** {bias, dl, std, day, sd, dd}: minutes west, daylight bias, names, and changeover dates as SYSTEMTIME words. */
export function zone(y = new Date().getFullYear()) {
  const off = ms => new Date(ms).getTimezoneOffset(), D = 864e5, t0 = +new Date(y, 0, 1), bias = Math.max(off(t0), off(t0 + 182 * D)), z = { bias, dl: 0, sd: new Uint16Array(8), dd: new Uint16Array(8) };
  let at = t0; for (let d = 0; d < 365; d++) {
    let a = t0 + d * D, b = a + D; const o = off(a), n = off(b); if (o === n) continue;
    while (b - a > 6e4) { const m = Math.floor((a + b) / 12e4) * 6e4; if (off(m) === o) a = m; else b = m; }
    const w = new Date(b - o * 6e4), day = w.getUTCDate(), last = new Date(Date.UTC(y, w.getUTCMonth() + 1, 0)).getUTCDate();
    (n === bias ? z.sd : z.dd).set([0, w.getUTCMonth() + 1, w.getUTCDay(), day + 7 > last ? 5 : Math.ceil(day / 7), w.getUTCHours(), w.getUTCMinutes()]); if (n === bias) at = b; else z.dl = n - bias;
  }
  if (!z.sd[1] || !z.dd[1]) { z.dl = 0; z.sd.fill(0); z.dd.fill(0); }
  const n = new Intl.DateTimeFormat('en-US', { timeZoneName: 'long' }).formatToParts(at).find(p => p.type === 'timeZoneName').value.replace(/ Standard Time$/, '');
  z.std = (ZONES[n] ?? n) + ' Standard Time'; z.day = z.std.replace('Standard', 'Daylight'); return z;
}
export function setZone(reg) {
  const z = zone(), b = a => new Uint8Array(a.buffer), tzi = new Uint8Array(44), k = 'HKLM\\System\\CurrentControlSet\\Control\\TimeZoneInformation', n = 'HKLM\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Time Zones\\' + z.std;
  tzi.set(b(Int32Array.of(z.bias, 0, z.dl))); tzi.set(b(z.sd), 12); tzi.set(b(z.dd), 28);
  if (reg.get(k, 'StandardName') === z.std && reg.get(k, 'Bias') === z.bias >>> 0 && reg.get(n, 'MapID')) return;
  const o = { Bias: z.bias, StandardName: z.std, StandardBias: 0, StandardStart: b(z.sd), DaylightName: z.day, DaylightBias: z.dl, DaylightStart: b(z.dd), ActiveTimeBias: new Date().getTimezoneOffset() }, q = { Display: z.std, Std: z.std, Dlt: z.day, MapID: (' ' + MAPID).split(' ' + z.std.slice(0, -14)).map(t => /^-?\d+,\d+/.exec(t)?.[0]).find(t => t) ?? '-1,-1', TZI: tzi };
  for (const x in o) reg.set(k, x, o[x]); for (const x in q) reg.set(n, x, q[x]);
}
