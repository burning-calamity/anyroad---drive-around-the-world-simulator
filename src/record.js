// Recording. While it runs the game is no longer tied to the clock: every frame of the film is worked out from several
// moments a fraction of a second apart, drawn one after the other and added up, as light adds up on film while the shutter
// is open. Frames go straight into a video encoder and from there into a WebM file, so the film always runs smoothly,
// however long each frame took to draw.
export const FPS = 60, SHOTS = 8, SHUTTER = .5; // frames a second, moments in a frame, share of the time the shutter is open

// A WebM file is a tree of numbered boxes, each with its length in front
const num = (v, n) => { const a = new Uint8Array(n); for (let i = n - 1; i >= 0; i--) { a[i] = v % 256; v = Math.floor(v / 256); } return a; }, size = v => { let n = 1; while (v >= 2 ** (7 * n) - 1) n++; const a = num(v, n); a[0] |= 1 << 8 - n; return a; }, id = v => num(v, v > 0xffffff ? 4 : v > 0xffff ? 3 : v > 0xff ? 2 : 1), uint = v => num(v, v > 0xffffffff ? 8 : v > 0xffff ? 4 : v > 0xff ? 2 : 1), text = s => new TextEncoder().encode(s), f64 = v => { const a = new Uint8Array(8); new DataView(a.buffer).setFloat64(0, v); return a; };
const join = l => { const o = new Uint8Array(l.reduce((s, a) => s + a.length, 0)); let p = 0; for (const a of l) { o.set(a, p); p += a.length; } return o; }, box = (k, ...c) => { const b = join(c); return join([id(k), size(b.length), b]); };
export function webm(chunks, w, h, codec) { // chunks: { data, t (ms), key }
  const head = box(0x1A45DFA3, box(0x4286, uint(1)), box(0x42F7, uint(1)), box(0x42F2, uint(4)), box(0x42F3, uint(8)), box(0x4282, text('webm')), box(0x4287, uint(4)), box(0x4285, uint(2)));
  const last = chunks[chunks.length - 1].t + 1000 / FPS, info = box(0x1549A966, box(0x2AD7B1, uint(1e6)), box(0x4489, f64(last)), box(0x4D80, text('Anyroad')), box(0x5741, text('Anyroad'))), track = box(0x1654AE6B, box(0xAE, box(0xD7, uint(1)), box(0x73C5, uint(1)), box(0x9C, uint(0)), box(0x86, text(codec)), box(0x83, uint(1)), box(0x23E383, uint(Math.round(1e9 / FPS))), box(0xE0, box(0xB0, uint(w)), box(0xBA, uint(h)))));
  const parts = [], cues = []; let at = info.length + track.length, i = 0; while (i < chunks.length) { const t0 = Math.round(chunks[i].t), blocks = []; let j = i; do { const c = chunks[j], dt = Math.round(c.t) - t0; blocks.push(box(0xA3, size(1), num(dt, 2), new Uint8Array([c.key ? 0x80 : 0]), c.data)); j++; } while (j < chunks.length && !chunks[j].key && chunks[j].t - t0 < 30000); const cl = box(0x1F43B675, box(0xE7, uint(t0)), ...blocks); cues.push(box(0xBB, box(0xB3, uint(t0)), box(0xB7, box(0xF7, uint(1)), box(0xF1, uint(at))))); at += cl.length; parts.push(cl); i = j; }
  const cue = box(0x1C53BB6B, ...cues), len = at + cue.length; return new Blob([head, id(0x18538067), size(len), info, track, ...parts, cue], { type: 'video/webm' });
}

export class Recorder {
  constructor(canvas) { this.c = canvas; this.on = false; this.n = 0; this.max = 60 * FPS; }
  static get able() { return typeof VideoEncoder === 'function' && typeof VideoFrame === 'function'; }
  async start() {
    const w = this.c.width & ~1, h = this.c.height & ~1, rate = Math.min(6e7, w * h * FPS * .22); this.w = w; this.h = h; let pick = null;
    for (const [codec, name] of [['vp09.00.51.08', 'V_VP9'], ['vp09.00.41.08', 'V_VP9'], ['vp8', 'V_VP8']]) { const c = { codec, width: w, height: h, bitrate: rate, framerate: FPS, latencyMode: 'quality' }; try { if ((await VideoEncoder.isConfigSupported(c)).supported) { pick = [c, name]; break; } } catch { /* try the next one */ } } if (!pick) return false;
    this.out = []; this.err = null; this.n = 0; this.name = pick[1]; this.enc = new VideoEncoder({ output: k => { const d = new Uint8Array(k.byteLength); k.copyTo(d); this.out.push({ data: d, t: k.timestamp / 1000, key: k.type === 'key' }); }, error: e => { this.err = e; } }); this.enc.configure(pick[0]); this.on = true; return true;
  }
  get busy() { return this.enc?.encodeQueueSize > 6; } // let the encoder catch up before drawing more
  frame() { const f = new VideoFrame(this.c, { timestamp: Math.round(this.n * 1e6 / FPS), duration: Math.round(1e6 / FPS), visibleRect: { x: 0, y: 0, width: this.w, height: this.h } }); this.enc.encode(f, { keyFrame: this.n % (FPS * 2) === 0 }); f.close(); this.n++; }
  async stop() { this.on = false; await this.enc.flush(); this.enc.close(); this.enc = null; return this.err || !this.out.length ? null : webm(this.out, this.w, this.h, this.name); }
}
