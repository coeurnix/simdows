// Tiny assertion helpers; run.mjs collects the "ok"/"FAIL" lines.
let bad = 0; const say = (n, g, why) => { if (!g) bad++; console.log(`${g ? 'ok  ' : 'FAIL'} ${n}${g || !why ? '' : '  (' + why + ')'}`); };
export const ok = (n, g, why) => say(n, !!g, why), eq = (n, a, b) => { const x = JSON.stringify(a), y = JSON.stringify(b); say(n, x === y, `got ${x?.slice(0, 200)}, expected ${y?.slice(0, 200)}`); };
export const throws = (n, f, re = /./) => { const t = e => say(n, e && re.test(e.message ?? String(e)), e ? 'threw ' + e.message : 'did not throw'); try { const r = f(); if (r?.then) return r.then(() => t(null), t); t(null); } catch (e) { t(e); } };
export const done = () => process.exit(bad ? 1 : 0);
