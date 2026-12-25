// Page-side handle to one machine running in a dedicated worker.
const here = new URL(import.meta.url);
/** Start a module worker even when this library is served from another origin. */
export function startWorker(url) { if (new URL(url, location.href).origin === location.origin) return new Worker(url, { type: 'module', name: 'simdows' }); const u = URL.createObjectURL(new Blob([`import ${JSON.stringify(String(url))}`], { type: 'text/javascript' })); const w = new Worker(u, { type: 'module', name: 'simdows' }); setTimeout(() => URL.revokeObjectURL(u), 30000); return w; }
let core = null;
export const loadCore = (base = here) => core ??= (async () => { const r = await fetch(new URL('core.wasm', base)); if (!r.ok) throw new Error(`core.wasm could not be loaded (${r.status})`); try { return await WebAssembly.compileStreaming(r.clone()); } catch { return await WebAssembly.compile(await r.arrayBuffer()); } })().catch(e => { core = null; throw e; });
export class Machine extends EventTarget {
  #w; #id = 0; #wait = new Map(); dead = false;
  constructor(base = here) { super(); this.base = base; }
  async boot(config, screen, how = {}) {
    const m = loadCore(this.base); this.#w = startWorker(new URL('worker.js', this.base)); this.#w.onmessage = ({ data }) => { if (data.t === 'r') { const p = this.#wait.get(data.id); this.#wait.delete(data.id); data.e !== undefined ? p?.[1](new Error(data.e)) : p?.[0](data.r); } else this.dispatchEvent(new CustomEvent('m', { detail: data })); };
    this.#w.onerror = e => { e.preventDefault?.(); this.dispatchEvent(new CustomEvent('m', { detail: { t: 'fatal', message: e.message || 'The machine stopped unexpectedly.' } })); }; return this.call('init', { core: await m, config, screen, ...how });
  }
  call(op, a = {}, t = []) { if (this.dead || !this.#w) return Promise.reject(new Error('The machine is not running.')); return new Promise((r, j) => { const id = ++this.#id; this.#wait.set(id, [r, j]); this.#w.postMessage({ op, id, ...a }, t); }); }
  send(op, a = {}, t = []) { if (!this.dead) this.#w?.postMessage({ op, ...a }, t); }
  async close() { if (this.dead) return; try { await Promise.race([this.call('close'), new Promise(r => setTimeout(r, 4000))]); } catch {} this.kill(); }
  kill() { this.dead = true; this.#w?.terminate(); for (const [, j] of this.#wait.values()) j(new Error('The machine was shut down.')); this.#wait.clear(); }
}
/** Low-latency output: an AudioWorklet fed directly by the kernel worker over a private port. */
const WORKLET = `registerProcessor('simdows',class extends AudioWorkletProcessor{constructor(){super();this.q=[];this.o=0;this.n=0;this.want=1536;this.live=false;this.port.onmessage=e=>{if(e.data.port){this.p=e.data.port;this.p.onmessage=m=>{const a=m.data;if(typeof a==='number'){this.live=!!a;if(!a){this.q=[];this.n=this.o=0}return}this.q.push(a);this.n+=a.length>>1}}else if('v' in e.data)this.v=e.data.v};this.v=1;this.u=0}process(i,[c]){const L=c[0],R=c[1]||L,f=L.length;for(let k=0;k<f;){const a=this.q[0];if(!a){if(this.live&&k<f&&this.p){this.u++;if(this.u>3&&this.want<6144){this.want+=512;this.u=0}}break}const m=Math.min(f-k,(a.length>>1)-this.o);for(let j=0;j<m;j++){L[k+j]=a[2*(this.o+j)]*this.v;R[k+j]=a[2*(this.o+j)+1]*this.v}this.o+=m;k+=m;this.n-=m;if(this.o*2>=a.length){this.q.shift();this.o=0}}if(this.p&&this.live&&this.n<this.want)this.p.postMessage([this.want-this.n,this.n]);return true}})`;
export class Speaker {
  constructor(m, vol) { this.m = m; this.vol = vol; } async start() { if (this.ctx) { if (this.ctx.state !== 'running') await this.ctx.resume(); return; } this.ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 }); const u = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' })); try { await this.ctx.audioWorklet.addModule(u); } finally { URL.revokeObjectURL(u); } this.node = new AudioWorkletNode(this.ctx, 'simdows', { numberOfInputs: 0, outputChannelCount: [2] }); this.node.connect(this.ctx.destination); const c = new MessageChannel(); this.node.port.postMessage({ port: c.port1 }, [c.port1]); this.m.send('audioport', { port: c.port2, rate: this.ctx.sampleRate }, [c.port2]); this.volume(this.vol); await this.ctx.resume(); }
  sleep(on) { if (this.ctx) on ? this.ctx.suspend() : this.ctx.resume(); }
  volume(v) { this.vol = v; this.node?.port.postMessage({ v: v * v }); } beep(f = 660, d = 90, g = .06) { const c = this.ctx; if (!c || c.state !== 'running') return; const o = c.createOscillator(), a = c.createGain(), t = c.currentTime; o.frequency.value = f; o.type = 'triangle'; a.gain.setValueAtTime(g * this.vol, t); a.gain.exponentialRampToValueAtTime(.0005, t + d / 1000); o.connect(a).connect(c.destination); o.start(t); o.stop(t + d / 1000); }
  get latency() { return this.ctx ? this.ctx.baseLatency + (this.ctx.outputLatency || 0) : 0; } close() { this.ctx?.close(); this.ctx = null; }
}
/** Decode compressed audio with the browser's codecs into interleaved samples. */
export async function decodeAudio(buf) { const b = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(buf), ch = Math.min(2, b.numberOfChannels), data = new Float32Array(b.length * ch); for (let c = 0; c < ch; c++) { const s = b.getChannelData(c); for (let i = 0; i < b.length; i++) data[i * ch + c] = s[i]; } return { data, ch, rate: b.sampleRate }; }
