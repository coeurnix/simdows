// Authenticode: DER reader, certificates, embedded signatures of programs, cabinets and packages, and their validation.
import { cfb } from './msidb.js'; import { md5, sha1, sha256 } from './dll/advapi32.js'; import { ROOTS64 } from './roots.js';

/** DER element at p: {t: tag, a: content start, e: end, s: element start, k: children} */
export function der(b, p = 0, lim = b.length, depth = 0) { const s = p, t = b[p++]; let n = b[p++]; if (n & 128) { let c = n & 127; n = 0; if (c > 4) throw new Error('bad DER'); while (c--) n = n * 256 + b[p++]; } const e = p + n; if (!(e <= lim) || depth > 24) throw new Error('bad DER'); return { b, t, s, a: p, e, get k() { if (this._k) return this._k; const l = []; for (let q = p; q < e;) { const c = der(b, q, e, depth + 1); l.push(c); q = c.e; } return this._k = l; }, get v() { return b.subarray(p, e); }, get raw() { return b.subarray(s, e); } }; }
export const oid = v => { const o = [Math.min(2, Math.floor(v[0] / 40))]; o.push(v[0] - 40 * o[0]); let n = 0; for (let i = 1; i < v.length; i++) { n = n * 128 + (v[i] & 127); if (!(v[i] & 128)) { o.push(n); n = 0; } } return o.join('.'); };
export const text = n => n.t === 0x1e ? new TextDecoder('utf-16be').decode(n.v) : n.t === 0xc ? new TextDecoder().decode(n.v) : String.fromCharCode(...n.v);
export const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
export const time = n => { const s = String.fromCharCode(...n.v), y = n.t === 0x17 ? (+s.slice(0, 2) < 50 ? 2000 : 1900) + +s.slice(0, 2) : +s.slice(0, 4), r = s.slice(n.t === 0x17 ? 2 : 4); return Date.UTC(y, +r.slice(0, 2) - 1, +r.slice(2, 4), +r.slice(4, 6), +r.slice(6, 8), +r.slice(8, 10) || 0); };
const NAMES = { '2.5.4.3': 'CN', '2.5.4.5': 'SERIALNUMBER', '2.5.4.6': 'C', '2.5.4.7': 'L', '2.5.4.8': 'S', '2.5.4.9': 'STREET', '2.5.4.10': 'O', '2.5.4.11': 'OU', '1.2.840.113549.1.9.1': 'E', '0.9.2342.19200300.100.1.25': 'DC' };
export const rdns = n => n.k.flatMap(s => s.k.map(a => [oid(a.k[0].v), text(a.k[1])]));
export function nameStr(n, type) { const q = v => /[,+="\n<>#;]|^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v, sep = type & 0x40000000 ? '; ' : type & 0x8000000 ? '\r\n' : ', '; return rdns(n).map(([o, v]) => (type & 0xff) === 1 ? q(v) : ((type & 0xff) === 3 && NAMES[o] || (type & 0xff) === 3 && 'OID.' + o || o) + '=' + q(v)).join(sep); }
export function certOf(raw) { const c = der(raw), t = c.k[0].k, v = t[0].t === 0xa0 ? 1 : 0; return { raw: raw.slice(), c, ver: v ? t[0].k[0].v[0] : 0, serial: t[v].v, alg: t[v + 1], issuer: t[v + 2], valid: t[v + 3], subject: t[v + 4], spki: t[v + 5], ext: t.find(x => x.t === 0xa3)?.k[0].k ?? [] }; }
/** Embedded signature of a PE file: {msg, certs, signer, digest, alg} */
function embedded(b) { const d = new DataView(b.buffer, b.byteOffset, b.byteLength); if (b.length < 0x100 || d.getUint16(0, true) !== 0x5a4d) return null; const o = d.getUint32(0x3c, true) + 24; if (o + 136 > b.length) return null; const dir = d.getUint16(o, true) === 0x20b ? 144 : 128; if (o + dir + 8 > b.length) return null; const off = d.getUint32(o + dir, true), n = d.getUint32(o + dir + 4, true); if (!off || n < 8 || off + n > b.length) return null; const m = msgOf(b.slice(off + 8, off + Math.min(n, d.getUint32(off, true)))); return m && { ...m, off, opt: o, dir: o + dir }; }
export function msgOf(b) { try { const sd = der(b).k[1].k[0].k, certs = sd.find(x => x.t === 0xa0)?.k.filter(x => x.t === 0x30).map(x => certOf(x.raw)) ?? [], si = sd.at(-1).k[0].k, ci = sd[2].k[1]?.k[0]; let dg = null; try { dg = { alg: oid(ci.k[1].k[0].k[0].v), v: ci.k[1].k[1].v }; } catch {} for (const c of certs) c.all = certs; return { certs, si, dg, content: ci }; } catch { return null; } }

/** Signature of a cabinet: its header names the place; everything is signed but the reserved words and the cabinet index. */
function cabSig(b) { const d = new DataView(b.buffer, b.byteOffset, b.byteLength); if (b.length < 60 || d.getUint32(0, true) !== 0x4643534d || !(d.getUint16(30, true) & 4) || d.getUint16(36, true) !== 20) return null; const o = d.getUint32(44, true), n = d.getUint32(48, true); if (!o || o < 60 || o + n > b.length) return null; const m = msgOf(b.slice(o, o + n)); return m && { ...m, parts: () => [b.subarray(0, 4), b.subarray(8, 34), b.subarray(56, o)] }; }
/** Signature of an installer package: streams in the order of their names, then the class of each storage. */
function msiSig(b) { let t; try { t = cfb(b, true); } catch { } if (!t?.kids) return null; const S = t.kids.find(k => k.name === '\x05DigitalSignature'), X = t.kids.find(k => k.name === '\x05MsiDigitalSignatureEx'), m = S && msgOf(S.bytes()); if (!m) return null; const le = s => Array.from(s, c => String.fromCharCode(c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8)).join('');
  return { ...m, parts() { const l = X ? [X.bytes()] : [], go = n => { for (const [, k] of n.kids.map(k => [le(k.name), k]).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)) if (k !== S && k !== X) k.kids ? go(k) : l.push(k.bytes()); l.push(n.cls); }; go(t); return l; } }; }
export const signed = b => { const s = embedded(b); return s ? { ...s, parts: () => [b.subarray(0, s.opt + 64), b.subarray(s.opt + 68, s.dir), b.subarray(s.dir + 8, s.off)] } : cabSig(b) ?? msiSig(b); };
// ---- validation -------------------------------------------------------------------------------------------
/** SHA-384 and SHA-512; the constants are the first 64 bits of the fractions of roots of primes. */
function sha2(b, bits) {
  const M = (1n << 64n) - 1n, root = (n, k) => { let lo = 0n, hi = 1n << 70n; while (hi - lo > 1n) { const m = lo + hi >> 1n; if (m ** BigInt(k) > n << BigInt(64 * k)) hi = m; else lo = m; } return lo & M; };
  const C = sha2.c ??= (() => { const p = []; for (let n = 2; p.length < 80; n++) if (p.every(q => n % q)) p.push(n); return { k: p.map(n => root(BigInt(n), 3)), 512: p.slice(0, 8).map(n => root(BigInt(n), 2)), 384: p.slice(8, 16).map(n => root(BigInt(n), 2)) }; })();
  const m = new Uint8Array(((b.length + 16 >> 7) + 1) * 128), d = new DataView(m.buffer), rr = (x, n) => (x >> n | x << 64n - n) & M; m.set(b); m[b.length] = 0x80; d.setBigUint64(m.length - 8, BigInt(b.length) * 8n); let h = C[bits];
  for (let o = 0; o < m.length; o += 128) { const w = []; let [A, B, c, D, E, F, G, H] = h; for (let i = 0; i < 80; i++) { if (i < 16) w[i] = d.getBigUint64(o + 8 * i); else { const x = w[i - 15], y = w[i - 2]; w[i] = w[i - 16] + w[i - 7] + (rr(x, 1n) ^ rr(x, 8n) ^ x >> 7n) + (rr(y, 19n) ^ rr(y, 61n) ^ y >> 6n) & M; } const t = H + (rr(E, 14n) ^ rr(E, 18n) ^ rr(E, 41n)) + (E & F ^ ~E & G) + C.k[i] + w[i] & M, u = (rr(A, 28n) ^ rr(A, 34n) ^ rr(A, 39n)) + (A & B ^ A & c ^ B & c); H = G; G = F; F = E; E = D + t & M; D = c; c = B; B = A; A = t + u & M; } h = [A, B, c, D, E, F, G, H].map((x, i) => x + h[i] & M); }
  const r = new Uint8Array(64), v = new DataView(r.buffer); h.forEach((x, i) => v.setBigUint64(8 * i, x)); return r.slice(0, bits / 8);
}
export const HASH = { '1.2.840.113549.2.5': md5, '1.3.14.3.2.26': sha1, '2.16.840.1.101.3.4.2.1': sha256, '2.16.840.1.101.3.4.2.2': b => sha2(b, 384), '2.16.840.1.101.3.4.2.3': b => sha2(b, 512) };
const SIG = { '1.2.840.113549.1.1.4': '1.2.840.113549.2.5', '1.2.840.113549.1.1.5': '1.3.14.3.2.26', '1.3.14.3.2.29': '1.3.14.3.2.26', '1.2.840.113549.1.1.11': '2.16.840.1.101.3.4.2.1', '1.2.840.113549.1.1.12': '2.16.840.1.101.3.4.2.2', '1.2.840.113549.1.1.13': '2.16.840.1.101.3.4.2.3' };
const hex = v => Array.from(v, x => x.toString(16).padStart(2, '0')).join(''), big = v => BigInt('0x0' + hex(v)), powm = (b, e, m) => { let r = 1n; for (b %= m; e; e >>= 1n, b = b * b % m) if (e & 1n) r = r * b % m; return r; };
/** PKCS #1 signature `sig` over a digest: true, false, or null for a kind of key that is not supported. Old timestamp servers signed the `bare` digest. */
function rsa(cert, hash, digest, sig, bare) {
  const k = cert.spki.k; if (oid(k[0].k[0].v) !== '1.2.840.113549.1.1.1') return null; const [n, e] = der(k[1].v.slice(1)).k.map(x => big(x.v)); if (n < 1n << 500n || e > 1n << 40n) return false;
  const size = 2 * (n.toString(2).length + 7 >> 3), got = powm(big(sig), e, n).toString(16).padStart(size, '0'), id = hash.split('.').map(Number), b = [40 * id[0] + id[1]]; for (const x of id.slice(2)) { const l = [x & 127]; for (let y = Math.floor(x / 128); y; y = Math.floor(y / 128)) l.unshift(y & 127 | 128); b.push(...l); }
  return [[5, 0], [], ...bare ? [null] : []].some(p => { const a = [6, b.length, ...b, ...p ?? []], s = '00' + hex(p ? [0x30, a.length + 4 + digest.length, 0x30, a.length, ...a, 4, digest.length, ...digest] : digest); return got === '0001' + 'f'.repeat(Math.max(16, size - 4 - s.length)) + s; });
}
/** The certificate of a signer, if the signature over its attributes, and their digest of the content, hold. */
function signedBy(si, certs, content, bare) {
  const id = oid(si[2].k[0].v), h = HASH[id], c = certs.find(c => same(c.serial, si[1].k[1].v) && same(c.issuer.raw, si[1].k[0].raw)), at = si.find(x => x.t === 0xa0); if (!h || !c || !content) return null; let d = h(content);
  if (at) { if (!same(attr(at, '1.2.840.113549.1.9.4')?.v ?? [], d)) return null; const set = at.raw.slice(); set[0] = 0x31; d = h(set); } return rsa(c, id, d, si.find(x => x.t === 4).v, bare) ? c : null;
}
const attr = (a, id) => a?.k.find(x => oid(x.k[0].v) === id)?.k[1].k[0], ext = (c, id) => { const x = c.ext.find(x => oid(x.k[0].v) === id); return x && der(x.k.at(-1).v); };
export const signerOf = m => { try { return signedBy(m.si, m.certs, m.content?.v); } catch { return null; } };
let roots; export const ROOTS = () => roots ??= ROOTS64.map(x => certOf(Uint8Array.from(atob(x), c => c.charCodeAt(0)))); export const isRoot = c => ROOTS().some(r => same(r.raw, c.raw)), self = c => same(c.subject.raw, c.issuer.raw);
const signedCert = (c, by) => { const h = SIG[oid(c.alg.k[0].v)]; return h ? rsa(by, h, HASH[h](c.c.k[0].raw), c.c.k[2].v.subarray(1)) : null; };
/** Trust errors, as in CERT_TRUST_STATUS. */
export const TRUST = { TIME: 1, SIGNATURE: 8, USAGE: 0x10, ROOT: 0x20, BASIC: 0x400, PARTIAL: 0x10000 };
/** Chain from a certificate upwards: {l: [{c, err}], err}. `pool`: certificates that may be issuers. */
export function chain(c, pool = [], { when = Date.now(), usage = [] } = {}) {
  const l = []; for (let below = 0; ; below++) {
    let err = 0; const [a, z] = c.valid.k.map(time); if (when < a || when > z) err |= TRUST.TIME; const eku = ext(c, '2.5.29.37')?.k.map(x => oid(x.v)); if (eku && !eku.includes('2.5.29.37.0') && usage.some(u => !eku.includes(u))) err |= TRUST.USAGE;
    if (below && !isRoot(c)) { const b = ext(c, '2.5.29.19')?.k; if (b ? !b[0]?.v[0] || b[1] && b[1].v[0] < below - 1 : !self(c)) err |= TRUST.BASIC; } const e = { c, err }; l.push(e);
    if (isRoot(c)) break; if (self(c)) { if (signedCert(c, c) === false) e.err |= TRUST.SIGNATURE; e.err |= TRUST.ROOT; break; }
    const up = [...ROOTS(), ...pool].filter(x => same(x.subject.raw, c.issuer.raw) && !l.some(y => same(y.c.raw, x.raw))), by = up.find(x => signedCert(c, x)) ?? up.find(x => signedCert(c, x) === null); if (!by && up.length) e.err |= TRUST.SIGNATURE; if (!by || l.length > 9) { l.partial = true; break; } c = by;
  } return { l, err: l.reduce((a, e) => a | e.err, l.partial ? TRUST.PARTIAL : 0) };
}
/** Time at which a signature was countersigned, or null; NaN if the countersignature is wrong. */
function stamped(m) {
  const un = m.si.find(x => x.t === 0xa1), sig = m.si.find(x => x.t === 4).v; try {
    const a = attr(un, '1.2.840.113549.1.9.6'); if (a) { const si = a.k, t = attr(si.find(x => x.t === 0xa0), '1.2.840.113549.1.9.5'), c = signedBy(si, m.certs, sig, true); return c && t && !(chain(c, m.certs, { when: time(t) }).err & (TRUST.SIGNATURE | TRUST.TIME)) ? time(t) : NaN; }
    const b = attr(un, '1.3.6.1.4.1.311.3.3.1'); if (b) { const q = msgOf(b.raw), i = der(q.content.v).k, t = time(i[4]), h = HASH[oid(i[2].k[0].k[0].v)], c = signerOf(q); return c && h && same(h(sig), i[2].k[1].v) && !(chain(c, q.certs, { when: t }).err & (TRUST.SIGNATURE | TRUST.TIME)) ? t : NaN; }
  } catch { return NaN; } return null;
}
const forged = l => { const c = l.at(-1).c; return self(c) && ROOTS().some(r => same(r.subject.raw, c.subject.raw)); };
/** What WinVerifyTrust answers for a file: {code, m, c, when}, with the signature, the signer's certificate and the time it is judged at. A chain that ends at a root Simdows does not know is accepted if every signature in it holds. */
export function trust(b) {
  const s = signed(b), no = code => ({ code, m: s }); if (!s) return no(0x800b0100); const h = HASH[s.dg?.alg]; if (!h) return no(0x800b0004); const l = s.parts(), m = new Uint8Array(l.reduce((a, x) => a + x.length, 0)); let p = 0; for (const x of l) { m.set(x, p); p += x.length; }
  const c = same(h(m), s.dg.v) && signerOf(s); if (!c) return no(0x80096010); const t = stamped(s); if (Number.isNaN(t)) return no(0x80096005); const when = t ?? Date.now(), r = chain(c, s.certs, { when, usage: ['1.3.6.1.5.5.7.3.3'] });
  return { m: s, c, when, code: r.err & TRUST.SIGNATURE ? 0x80096004 : r.err & TRUST.BASIC ? 0x80096019 : r.err & TRUST.USAGE ? 0x800b0110 : r.err & TRUST.TIME ? 0x800b0101 : r.err & TRUST.ROOT && forged(r.l) ? 0x800b0109 : 0 };
}
export const verify = b => trust(b).code;
