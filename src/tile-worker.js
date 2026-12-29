// Turns one map tile into render- and physics-ready geometry.
// All output positions are metres relative to the tile's north-west corner: +x east, +z south, +y up.
import { decodeTile, polygons, ringArea } from './mvt.js';
import { town } from './buildings.js';
import { paintGround, C } from './paint.js';
import { makeNet, buildRoadGraph } from './roadnet.js';
import { bridges, tallThings } from './bridge.js';
import { driveLeft } from './lanes.js';
import { mountains } from './mountain.js';
import { roadIndex, flank, headroom, tube, mouth, ROOF, RAIL_ROOF } from './tunnel.js';

const EXT = 4096, CLIP = 64;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const sstep = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };
const lerp = (a, b, t) => a + (b - a) * t;
const hash = n => { n = Math.sin(n * 127.1 + 311.7) * 43758.5453; return n - Math.floor(n); };

// ---------------------------------------------------------------- fetching
let vectorURL = '';
const cache = new Map();
function cached(key, make, max = 56) {
  let p = cache.get(key);
  if (p) { cache.delete(key); cache.set(key, p); return p; }
  p = make(); cache.set(key, p);
  p.catch(() => cache.delete(key));
  if (cache.size > max) cache.delete(cache.keys().next().value);
  return p;
}
async function get(url, tries = 3) {
  for (let i = 0; ; i++) {
    try {
      const c = new AbortController(), late = setTimeout(() => c.abort(), 20000); let r; try { r = await fetch(url, { signal: c.signal }); } finally { clearTimeout(late); } // a request that hangs is dropped and asked again
      if (r.ok) return r;
      if (r.status === 404 || r.status === 403 || r.status === 204) return null;
      throw new Error(r.status + ' ' + url);
    } catch (e) { if (i >= tries - 1) throw e; await new Promise(f => setTimeout(f, 500 * 2 ** i)); }
  }
}
const WANT = new Set(['transportation', 'transportation_name', 'building', 'water', 'waterway', 'landcover', 'landuse', 'park', 'aeroway', 'place', 'poi']);
const wrapX = (z, x) => { const n = 2 ** z; return ((x % n) + n) % n; };
const vtile = (z, x, y) => cached(`v${z}/${x}/${y}`, async () => {
  if (y < 0 || y >= 2 ** z) return {};
  const r = await get(vectorURL.replace('{z}', z).replace('{x}', wrapX(z, x)).replace('{y}', y));
  if (!r) return {};
  const b = new Uint8Array(await r.arrayBuffer());
  return b.length ? decodeTile(b, WANT) : {};
});
async function pixels(url) {
  const r = await get(url);
  if (!r) return null;
  const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  return g.getImageData(0, 0, c.width, c.height).data;
}
const demTile = (z, x, y) => cached(`d${z}/${x}/${y}`, async () => {
  const h = new Float32Array(65536);
  if (y < 0 || y >= 2 ** z) return h;
  const d = await pixels(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${wrapX(z, x)}/${y}.png`);
  if (d) for (let i = 0, j = 0; i < 65536; i++, j += 4) h[i] = d[j] * 256 + d[j + 1] + d[j + 2] / 256 - 32768;
  const px = 40075016 / 2 ** z / 256 * Math.cos(Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + .5) / 2 ** z)))), lim = Math.max(45, 3.1 * px), ring = []; for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) if (Math.max(Math.abs(a), Math.abs(b)) === 2) ring.push(a * 256 + b);
  if (d) for (let pass = 0; pass < 2; pass++) for (let j = 2; j < 254; j++) for (let i = 2; i < 254; i++) { const o = j * 256 + i, v = h[o]; if (v - (h[o - 2] + h[o + 2] + h[o - 512] + h[o + 512]) / 4 < lim * .7) continue; const m = ring.map(k => h[o + k]).sort((a, b) => a - b)[8]; if (v - m > lim) h[o] = m; }
  return h;
});
const biomeTile = (x, y) => cached(`n${x}/${y}`, () => pixels(`https://tiles.openfreemap.org/natural_earth/ne2sr/6/${wrapX(6, x)}/${clamp(y, 0, 63)}.png`));

// ---------------------------------------------------------------- elevation
// Blurred block of elevation pixels, identical whatever window it is asked for.
async function demPatch(z, x0, y0, w, h, sigma) {
  const R = 4, W = w + 2 * R, H = h + 2 * R, X0 = x0 - R, Y0 = y0 - R, raw = new Float32Array(W * H), jobs = [];
  for (let ty = Math.floor(Y0 / 256); ty <= Math.floor((Y0 + H - 1) / 256); ty++)
    for (let tx = Math.floor(X0 / 256); tx <= Math.floor((X0 + W - 1) / 256); tx++)
      jobs.push(demTile(z, tx, ty).then(d => {
        const ax = Math.max(X0, tx * 256), bx = Math.min(X0 + W, tx * 256 + 256), ay = Math.max(Y0, ty * 256), by = Math.min(Y0 + H, ty * 256 + 256);
        for (let y = ay; y < by; y++) for (let x = ax; x < bx; x++) raw[(y - Y0) * W + x - X0] = d[(y - ty * 256) * 256 + x - tx * 256];
      }));
  await Promise.all(jobs);
  const k = []; let ks = 0;
  for (let i = -R; i <= R; i++) { const v = Math.exp(-i * i / (2 * sigma * sigma)); k.push(v); ks += v; }
  const t = new Float32Array(W * H), out = new Float32Array(w * h);
  for (let y = 0; y < H; y++) for (let x = R; x < W - R; x++) { let s = 0; for (let i = -R; i <= R; i++) s += raw[y * W + x + i] * k[i + R]; t[y * W + x] = s / ks; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let i = -R; i <= R; i++) s += t[(y + R + i) * W + x + R] * k[i + R]; out[y * w + x] = s / ks; }
  return { d: out, x0, y0, w, h };
}
// Uniform cubic B-spline lookup, smooth in slope as well as height.
function bspline(p, gx, gy) {
  gx = clamp(gx - p.x0, 1, p.w - 2.001); gy = clamp(gy - p.y0, 1, p.h - 2.001);
  const ix = Math.floor(gx), iy = Math.floor(gy), u = gx - ix, v = gy - iy;
  const b = t => { const s = 1 - t; return [s * s * s / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (3 * s * s * s - 6 * s * s + 4) / 6, t * t * t / 6]; };
  const bx = b(u), by = b(v); let r = 0;
  for (let j = 0; j < 4; j++) { const o = (iy - 1 + j) * p.w + ix - 1, d = p.d; r += by[j] * (bx[0] * d[o] + bx[1] * d[o + 1] + bx[2] * d[o + 2] + bx[3] * d[o + 3]); }
  return r;
}

// ---------------------------------------------------------------- road nets
// Everything needed to sample one close-up tile, kept around because its neighbours need its roads too
let netM = 0; const nets = new Map();
async function nearTile(z, x, y, M) {
  const S = M / 2 ** z, dz = 13, px = M / (2 ** dz * 256), sigma = clamp(11 / px, .55, 1.6), w = 256 / 2 ** (z - dz), gx0 = x * w, gy0 = y * w, pad = Math.ceil(100 / px) + 4;
  const [vt, patch] = await Promise.all([vtile(z, x, y), demPatch(dz, gx0 - pad, gy0 - pad, w + 2 * pad, w + 2 * pad, sigma)]), hasOcean = (vt.water || []).some(f => f.props.class === 'ocean'), fix = h => hasOcean && h < .6 && h > -400 ? .6 : h;
  const T = { z, x, y, S, vt, hasOcean, lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + .5) / 2 ** z))) * 180 / Math.PI, lon: (x + .5) / 2 ** z * 360 - 180, demAt: (lx, lz) => fix(bspline(patch, gx0 + lx / px - .5, gy0 + lz / px - .5)) }; T.pyr = pyramidsNear(T);
  if (T.pyr.length) { // the elevation data has the pyramids in it as soft humps: level the ground they stand on
    const at = T.demAt, global = async (tx, ty) => { const gx = tx * w - .5, gy = ty * w - .5; return bspline(await demPatch(dz, Math.floor(gx) - 3, Math.floor(gy) - 3, 8, 8, sigma), gx, gy); };
    for (const p of T.pyr) { p.d = p.r * 1.3 + 30; p.g = await Promise.all([[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => global(x + (p.x + a * p.d) / S, y + (p.z + b * p.d) / S))); }
    T.demAt = (lx, lz) => { let h = at(lx, lz); for (const p of T.pyr) { const u = (lx - p.x) / p.d, v = (lz - p.z) / p.d, e = Math.max(Math.abs(u), Math.abs(v)); if (e >= 1) continue; const g = lerp(lerp(p.g[0], p.g[1], (u + 1) / 2), lerp(p.g[2], p.g[3], (u + 1) / 2), (v + 1) / 2); if (h > g) h = lerp(g, h, sstep(p.r + 14, p.d, e * p.d)); } return h; };
  }
  return T;
}
function netAt(z, x, y, M) {
  if (y < 0 || y >= 2 ** z) return null; if (netM !== M) { nets.clear(); netM = M; }
  const k = x + '/' + y; let p = nets.get(k); if (p) { nets.delete(k); nets.set(k, p); return p; }
  p = nearTile(z, x, y, M).then(T => { const n = makeNet(T, T.vt); n.T = T; n.tall = tallThings(T, polygons); return n; }); nets.set(k, p); p.catch(() => nets.delete(k)); if (nets.size > 50) nets.delete(nets.keys().next().value); return p;
}

// ---------------------------------------------------------------- mesh helpers
// Every 720 m or so the barrier between the two halves of a motorway has a paved gap, as real ones do for emergencies.
// Each half paves to the middle: p, q run along the middle of that strip, w is half its width, a0..b1 are its corners.
function medianGaps(G, T) {
  const { S } = T, { nx, nz, nh, ix } = G, out = [], WX = T.x * S, WZ = T.y * S; for (const l of G.near) if (l.rank > 6 && l.kind < 3 && l.ow && !l.br && !l.ramp && !l.tram) for (let i = 1; i < l.n.length; i++) {
    const a = l.n[i - 1], b = l.n[i], ex = nx[b] - nx[a], ez = nz[b] - nz[a], D = Math.hypot(ex, ez); if (D < .5) continue; const tx = ex / D, tz = ez / D, n = Math.max(1, Math.ceil(D / 3)), at = (t, s) => { const x = lerp(nx[a], nx[b], t), z = lerp(nz[a], nz[b], t), h = lerp(nh[a], nh[b], t), c = ix.beside(x, z, h, -tz * s, tx * s, 40, false); if (!c || !c.ow || c.rank < 7 || c.br === 1 || c.cov || (c.dx * tx + c.dz * tz) * c.ow * l.ow > 0) return null; const wide = c.v - l.hw - c.hw; if (wide < 0 || wide > 22 || Math.abs(c.h - h) > .3 + wide * .06) return null; let ok = true; ix.each(x - tz * s * c.v / 2, z + tx * s * c.v / 2, (r, y) => { if (r.br === 1 && y > h + 2.5) ok = false; }); return ok ? { x, z, h, y: (h + c.h) / 2, o: l.hw + wide / 2, wide } : null; };
    for (let k = 0; k < n; k++) { const mx = lerp(nx[a], nx[b], (k + .5) / n), mz = lerp(nz[a], nz[b], (k + .5) / n), m = Math.abs(tx) > Math.abs(tz) ? WX + mx : WZ + mz, u = ((m % 720) + 720) % 720; if (u > 170 || mx < -60 || mz < -60 || mx > S + 60 || mz > S + 60) continue; for (const s of [-1, 1]) { const p = at(k / n, s), q = p && at((k + 1) / n, s); if (!q || u > 72 + Math.max(p.wide, q.wide) * 4) continue; const v = (c, o, y) => [c.x - tz * s * o, y, c.z + tx * s * o], a0 = v(p, l.hw - .06, p.h), a1 = v(q, l.hw - .06, q.h), b0 = v(p, p.o + .02, p.y), b1 = v(q, q.o + .02, q.y), mid = (c, d) => c.map((e, j) => (e + d[j]) / 2); out.push({ p: mid(a0, b0), q: mid(a1, b1), w: (Math.max(p.o, q.o) - l.hw) / 2 + .7, a0, a1, b0, b1, x: mx, z: mz }); } }
  } return out;
}
// Growing typed arrays: a dense tile has a million corners, and plain arrays spend most of the time on housekeeping
class Buf {
  constructor(T) { this.T = T; this.a = new T(12288); this.n = 0; }
  room(k) { if (this.n + k > this.a.length) { const b = new this.T(this.a.length * 2); b.set(this.a); this.a = b; } }
  push(...v) { this.room(v.length); for (let i = 0; i < v.length; i++) this.a[this.n++] = v[i]; }
  tri(a, b, c) { this.room(3); const A = this.a, n = this.n; A[n] = a; A[n + 1] = b; A[n + 2] = c; this.n = n + 3; }
  done() { return this.a.slice(0, this.n); }
}
class Mesh {
  constructor(extra = {}) { this.p = new Buf(Float32Array); this.n = new Buf(Float32Array); this.i = new Buf(Uint32Array); this.keys = Object.keys(extra); this.x = {}; for (const k of this.keys) this.x[k] = new Buf(Float32Array); this.size = extra; this.count = 0; }
  v(x, y, z, a, b, c, ex) { this.p.tri(x, y, z); this.n.tri(a, b, c); if (ex) for (let k = 0; k < this.keys.length; k++) { const K = this.keys[k], s = ex[K], B = this.x[K], m = this.size[K]; B.room(m); for (let j = 0; j < m; j++) B.a[B.n + j] = s[j] || 0; B.n += m; } return this.count++; }
  quad(a, b, c, d, col) { // positions as [x,y,z]
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
    const o = this.count; for (const q of [a, b, c, d]) this.v(q[0], q[1], q[2], x, y, z, { color: col });
    this.i.tri(o, o + 1, o + 2); this.i.tri(o, o + 2, o + 3);
  }
  frustum(lo, up, col) { for (let k = 0; k < 4; k++) { const j = (k + 1) % 4; this.quad(lo[k], lo[j], up[j], up[k], col); } this.quad(...up, col); }
  rod(a, b, r, col, n = 6) { // round bar from a to b, with n sides that look smooth
    let x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2]; const l = Math.hypot(x, y, z); if (l < .01) return; x /= l; y /= l; z /= l; let ux = z, uz = -x; const m = Math.hypot(ux, uz); if (m < .02) { ux = 1; uz = 0; } else { ux /= m; uz /= m; } const vx = y * uz, vy = z * ux - x * uz, vz = -y * ux, o = this.count;
    for (let k = 0; k < n; k++) { const t = k / n * 6.28318531, c = Math.cos(t), s = Math.sin(t), X = ux * c + vx * s, Y = vy * s, Z = uz * c + vz * s; for (const p of [a, b]) this.v(p[0] + X * r, p[1] + Y * r, p[2] + Z * r, X, Y, Z, { color: col }); }
    for (let k = 0; k < n; k++) { const i = o + k * 2, j = o + (k + 1) % n * 2; this.i.tri(i, j, j + 1); this.i.tri(i, j + 1, i + 1); }
  }
  beam(a, b, r, col) { // square bar from a to b
    let x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2]; const l = Math.hypot(x, y, z); if (l < .01) return; x /= l; y /= l; z /= l; let ux = z, uz = -x; const m = Math.hypot(ux, uz); if (m < .02) { ux = 1; uz = 0; } else { ux /= m; uz /= m; } const vx = y * uz, vy = z * ux - x * uz, vz = -y * ux, c = (p, i, j) => [p[0] + (ux * i + vx * j) * r, p[1] + vy * j * r, p[2] + (uz * i + vz * j) * r], K = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let k = 0; k < 4; k++) { const p = K[k], q = K[(k + 1) % 4]; this.quad(c(a, ...p), c(a, ...q), c(b, ...q), c(b, ...p), col); }
  }
  done(xfer) {
    if (!this.count) return null;
    const o = { position: this.p.done(), normal: this.n.done(), index: this.i.done(), extra: {} };
    for (const k in this.x) { o.extra[k] = { a: this.x[k].done(), n: this.size[k] }; xfer.push(o.extra[k].a.buffer); }
    xfer.push(o.position.buffer, o.normal.buffer, o.index.buffer);
    return o;
  }
}

// Surfaces: 0 dark asphalt, 1 old grey asphalt with sealed cracks, 2 concrete slabs, 3 setts, 4 brick
function surface(T, l) {
  const { lat, lon } = T, r = k => hash(Math.floor(T.x / 24) * 3.7 + Math.floor(T.y / 24) * 9.1 + k * 17.3), us = lat > 24 && lat < 60 && lon > -170 && lon < -52, eu = lat > 36 && lat < 61 && lon > -11 && lon < 31;
  if (l.rank > 6) return r(1) > (us ? .5 : eu ? .78 : .84) && !l.ramp ? 2 : r(2) > .62 ? 1 : 0; if (l.rank < 4 && l.rank > 1 && eu) { if (lat > 50.7 && lat < 53.6 && lon > 3.2 && lon < 7.3) return 4; if (l.tight && r(3) > .25) return 3; } return r(10 + l.rank) > .55 ? 1 : 0;
}
function roadGeometry(T, G, terr, clsAt, xfer) {
  const { S } = T, { nx, nz, nh, adj, covered } = G;
  const road = new Mesh({ aR: 4, aJ: 4 }), misc = new Mesh({ color: 4 }); // the fourth number of a colour says what it is made of: 0 concrete, 1 painted steel, 2 masonry, 3 bare metal, 4 cast iron, 5 enamel
  const segs = [], pathPts = [], paths = [], walls = [], sides = [], lamps = [], pathTop = [], ix = G.ix, mouths = [], tubes = [], outside = new Set(); for (const l of G.near) if (l.br !== 2 && !l.tram) for (const id of [l.n[0], l.n[l.n.length - 1]]) outside.add(id);
  // the top of a tunnel just below this spot, and how much room there is under whatever passes above it
  const tubeTop = (x, z, h) => { let t = -1e9; ix.each(x, z, (s, y, d) => { if (s.cov && d < s.hw + 2 && y + 4 < h) t = Math.max(t, y + (s.rail ? RAIL_ROOF : ROOF) + .25); }); return t; }, room = (x, z, h) => { let g = 99; ix.each(x, z, (s, y, d) => { if (!s.rail && !s.cov && d < s.hw + 1.2 && y > h + 3) g = Math.min(g, y - h); }); return g; };
  const CON = [.62, .61, .58], DARK = [.3, .3, .31], LAMP = [3.2, 2.7, 1.7], RAIL = [.52, .54, .55, 3];
  // is there a road or track lower than h under this spot, or anything between two heights beside it?
  const blocked = (x, z, h, r) => { let hit = false; ix.each(x, z, (s, y, d) => { if (y < h && d < s.hw + r) hit = true; }); return hit; }, clearSpot = (x, z, h, tall, r) => { let ok = true; ix.each(x, z, (s, y, d) => { if (!s.cov && y > h - 2.6 && y < h + tall && d < s.hw + r) ok = false; }); return ok; };
  const big = bridges({ blocked, S, x: T.x, y: T.y, lat: T.lat, lon: T.lon, terr, quads: misc }, G, (a, b, r, c) => misc.beam(a, b, r, c), (a, b, r, c, n) => misc.rod(a, b, r, c, n));
  const grid = new Map(), K0 = 20; for (const l of G.near) if (l.rank > 1 && l.kind < 4) for (let i = 1; i < l.n.length; i++) { const a = l.n[i - 1], b = l.n[i], m = l.hw; for (let u = Math.floor((Math.min(nx[a], nx[b]) - m) / K0); u <= Math.floor((Math.max(nx[a], nx[b]) + m) / K0); u++) for (let v = Math.floor((Math.min(nz[a], nz[b]) - m) / K0); v <= Math.floor((Math.max(nz[a], nz[b]) + m) / K0); v++) { const k = u * 9973 + v; (grid.get(k) || grid.set(k, []).get(k)).push([a, b, l]); } }
  const over = (x, z, h, me, spare = -.1) => { for (const [a, b, l] of grid.get(Math.floor(x / K0) * 9973 + Math.floor(z / K0)) || []) { if (l === me) continue; const ex = nx[b] - nx[a], ez = nz[b] - nz[a], t = clamp(((x - nx[a]) * ex + (z - nz[a]) * ez) / (ex * ex + ez * ez || 1), 0, 1); if (Math.hypot(nx[a] + ex * t - x, nz[a] + ez * t - z) < l.hw + spare && Math.abs(lerp(nh[a], nh[b], t) - h) < 1.4) return true; } return false; };
  // 1 where another road at this level lies over the edge of road me on side s: a slip road joining or leaving. The same road carrying on does not count
  const opens = (q, s, me) => { const x = q.x + q.sx * s * (me.hw - .15), z = q.z + q.sz * s * (me.hw - .15); for (const [a, b, l] of grid.get(Math.floor(x / K0) * 9973 + Math.floor(z / K0)) || []) { if (l === me || l.kind === 3) continue; const ex = nx[b] - nx[a], ez = nz[b] - nz[a], L2 = ex * ex + ez * ez || 1, d = (X, Z) => { const t = clamp(((X - nx[a]) * ex + (Z - nz[a]) * ez) / L2, 0, 1); return [Math.hypot(nx[a] + ex * t - X, nz[a] + ez * t - Z), t]; }, [e, t] = d(x, z); if (e < l.hw - .1 && Math.abs(lerp(nh[a], nh[b], t) - q.h) < 1.4 && d(q.x, q.z)[0] > 1.5) return 1; } return 0; };
  // junctions of main streets in towns get traffic lights; those close together share one phase
  const pathJ = [], pathSig = [], parked = [], parkedAt = [], sig = new Map(), left = driveLeft(T.lat, T.lon), seenN = new Set(), lit = [];
  for (const l of G.near) if (l.rank > 3 && l.kind < 3) for (const id of l.n) { if (seenN.has(id)) continue; seenN.add(id); const a = adj[id]; if (a.length < 6 || covered[id]) continue; let big = 0, best = null; for (let j = 0; j < a.length; j += 2) if (a[j + 1] >= 4) { big++; const x = nx[a[j]] - nx[id], z = nz[a[j]] - nz[id], L = Math.hypot(x, z) || 1, w = a[j + 1] + Math.abs(x / L) * .1; if (!best || w > best.w) best = { w, ux: x / L, uz: z / L, top: a[j + 1] }; } if (big < 3 || best.top < 5 || best.top > 7 || !clsAt(clamp(nx[id], 0, S), clamp(nz[id], 0, S))) continue; lit.push({ id, x: nx[id], z: nz[id], ...best }); }
  for (const p of lit) { let r = p; for (const q of lit) if (Math.hypot(q.x - p.x, q.z - p.z) < 42 && q.x * 7 + q.z < r.x * 7 + r.z) r = q; p.ph = Math.floor(hash(Math.round((T.x * S + r.x) / 9) * .37 + Math.round((T.y * S + r.z) / 9) * .71) * 26); p.ux = r.ux; p.uz = r.uz; sig.set(p.id, p); }
  const masts = [], electric = hash(Math.floor(T.x / 16) * 3.1 + Math.floor(T.y / 16) * 7.7) > .25;
  for (const l of G.lines) {
    const n = l.n.length; if (n < 2) continue;
    // distance to nearest real junction, used to break lane markings
    const jd = new Float32Array(n).fill(999), P = l.n;
    for (let i = 0; i < n; i++) { const a = adj[P[i]]; let big = 0; for (let j = 1; j < a.length; j += 2) if (a[j] >= 3) big++; if (big > 2) jd[i] = 0; }
    const jf = new Float32Array(n).fill(999); for (let i = 0; i < n; i++) if (adj[P[i]].length > 4) jf[i] = 0; // any junction at all, driveways included
    const dl = i => Math.hypot(nx[P[i]] - nx[P[i - 1]], nz[P[i]] - nz[P[i - 1]]);
    for (let i = 1; i < n; i++) jd[i] = Math.min(jd[i], jd[i - 1] + dl(i));
    for (let i = n - 1; i > 0; i--) jd[i - 1] = Math.min(jd[i - 1], jd[i] + dl(i));
    for (let i = 1; i < n; i++) jf[i] = Math.min(jf[i], jf[i - 1] + dl(i)); for (let i = n - 1; i > 0; i--) jf[i - 1] = Math.min(jf[i - 1], jf[i] + dl(i));
    const run = []; let along = 0; for (let i = 0; i < n; i++) { if (i) along += dl(i); run.push({ x: nx[P[i]], z: nz[P[i]], h: nh[P[i]], j: jd[i], f: jf[i], s: along, c: l.br === 2 ? covered[P[i]] : 0, edge: G.rim[P[i]] }); }
    const runs = [run];
    for (const r of runs) {
      if (r.length < 2) continue;
      const hw = l.hw, bridge = l.br === 1, tram = !!l.tram, yo = .02 + (l.rank - (l.ramp ? .5 : 0)) * .011 + (l.li & 3) * .0012, m = r.length;
      const mid = r[m >> 1], town = l.br === 2 || (l.kind < 3 && clsAt(mid.x, mid.z)), urban = !town ? bridge ? .55 : 0 : l.br === 2 || l.rank > 6 || l.ramp ? .75 : 1; // 1 also gets zebra crossings
      const wide = urban === 1 && l.rank > 2 && !l.tight, sw = bridge ? .45 : l.kind === 4 ? 1.2 : wide ? 2.8 : 1.6, kerb = urban > .7 && !bridge && l.br !== 2 && l.kind < 3;
      // where the road runs on into the next tile, the next point over there, so that both tiles cut its end at the same angle
      const over1 = (id, x) => { const a = adj[id], ux = nx[id] - nx[x], uz = nz[id] - nz[x], L = Math.hypot(ux, uz) || 1; let b = null, bs = .8; for (let k = 0; k < a.length; k += 2) { const o = a[k]; if (o === x) continue; const vx = nx[o] - nx[id], vz = nz[o] - nz[id], s = (ux * vx + uz * vz) / L / (Math.hypot(vx, vz) || 1); if (s > bs) { bs = s; b = { x: nx[o], z: nz[o], h: nh[o] }; } } return b; }, before = r[0].edge && over1(P[0], P[1]), after = r[m - 1].edge && over1(P[m - 1], P[m - 2]);
      // mitred side vectors
      for (let i = 0; i < m; i++) {
        const a = i ? r[i - 1] : before || r[0], b = i < m - 1 ? r[i + 1] : after || r[m - 1], q = r[i];
        let d1x = q.x - a.x, d1z = q.z - a.z, d2x = b.x - q.x, d2z = b.z - q.z; const l1 = Math.hypot(d1x, d1z), l2 = Math.hypot(d2x, d2z);
        if (l1) { d1x /= l1; d1z /= l1; } if (l2) { d2x /= l2; d2z /= l2; }
        if (!l1) { d1x = d2x; d1z = d2z; } if (!l2) { d2x = d1x; d2z = d1z; }
        let tx = d1x + d2x, tz = d1z + d2z; const tl = Math.hypot(tx, tz); if (tl < .2) { tx = d1x; tz = d1z; } else { tx /= tl; tz /= tl; }
        const k = Math.min(1.6, 1 / Math.max(.3, tx * d1x + tz * d1z));
        q.tx = tx; q.tz = tz; q.sx = -tz * k; q.sz = tx * k; q.g = (b.h - a.h) / (l1 + l2 || 1);
      }
      if (l.br === 2 && r.some(q => q.c)) for (const q of r) { q.w = flank(ix, q, hw, sw, l.kind === 4, l.ow); q.H = headroom(ix, q, q.w, l.kind === 4); }
      const code = tram ? 6 : l.kind > 2 ? l.kind : l.kind + 10 * surface(T, l), over2 = l.br === 0 && !tram && r.some(q => tubeTop(q.x, q.z, q.h) > -1e8);
      const SK = Math.max(4, ...r.map(q => q.h - terr(q.x, q.z) + 3)), off = tram ? [-.95, .95] : kerb ? [-hw - sw, -hw - sw, -hw - .03, -hw, hw, hw + .03, hw + sw, hw + sw] : bridge ? [-hw - sw, -hw, hw, hw + sw] : [-hw - sw, -hw - sw, -hw, hw, hw + sw, hw + sw];
      const dy = tram ? [.1, .1] : kerb ? [-SK, .12, .12, 0, 0, .12, .12, -SK] : bridge ? [0, 0, 0, 0] : [-SK, -.35, 0, 0, -.35, -SK], K = off.length;
      let base = road.count; const fine = []; // drawn with extra points near junctions, where pavements have to stop and start
      for (let i = 0; i < m; i++) { const dense = i && l.kind < 3 && Math.min(r[i].f, r[i - 1].f) < 16, tt = over2 && i && [0, .5, 1].some(t => tubeTop(lerp(r[i - 1].x, r[i].x, t), lerp(r[i - 1].z, r[i].z, t), r[i].h) > -1e8); if (dense || tt) { const a = r[i - 1], b = r[i], k = Math.ceil((b.s - a.s) / (tt ? 1 : 1.6)); for (let t = 1; t < k; t++) { const o = {}; for (const e of ['x', 'z', 'h', 'j', 's', 'sx', 'sz', 'tx', 'tz', 'g']) o[e] = lerp(a[e], b[e], t / k); o.c = a.c && b.c; if (a.w) o.w = [0, 1].map(e => ({ o: lerp(a.w[e].o, b.w[e].o, t / k) })); fine.push(o); } } const q = r[i], e = q.edge && (i === 0 ? -.2 : i === m - 1 ? .2 : 0); fine.push(e ? { ...q, x: q.x + q.tx * e, z: q.z + q.tz * e } : q); } // a sliver of overlap where tiles meet
      for (let i = 0; i < fine.length; i++) {
        const q = fine[i], nl = Math.hypot(1, q.g), tun = q.c, under = [-1, 1].map(s => l.kind < 3 && over(q.x + q.sx * s * (hw + sw * .7), q.z + q.sz * s * (hw + sw * .7), q.h, l) ? .5 : 0); // no pavement across another road
        const low = over2 ? [-1, 1].map(s => { const t = tubeTop(q.x + q.sx * s * (hw + sw), q.z + q.sz * s * (hw + sw), q.h); return t > -1e8 ? t - q.h : -1e9; }) : null;
        const oL = l.kind < 3 && l.kind ? opens(q, -1, l) : 0, oR = l.kind < 3 && l.kind ? opens(q, 1, l) : 0; for (let k = 0; k < K; k++) { const o0 = off[k], ow = tun && q.w ? clamp(o0, -q.w[0].o - .12, q.w[1].o + .12) : o0, dk = low && dy[k] < -1 ? Math.min(-.4, Math.max(dy[k], low[o0 < 0 ? 0 : 1])) : dy[k]; road.v(q.x + q.sx * ow, q.h + yo + (tun ? 0 : dk) - (Math.abs(off[k]) > hw ? under[off[k] < 0 ? 0 : 1] : 0), q.z + q.sz * ow, -q.g * q.tx / nl, 1 / nl, -q.g * q.tz / nl, { aR: [ow + (dy[k] < -1 && !tun ? Math.sign(off[k]) * 3.65 : 0), q.s, hw, code], aJ: [q.j, urban, oL, oR] }); }
        if (i) for (let k = 0; k < K - 1; k++) { const a = base + (i - 1) * K + k, b = a + 1, c = a + K, d = c + 1; road.i.push(a, b, d, a, d, c); }
      }
      if (l.kind !== 4) for (const e of [0, m - 1]) { // rounded ends fill junction corners
        const q = r[e]; if (q.edge) continue; const id = P[e], back = P[e ? m - 2 : 1], ux = nx[id] - nx[back], uz = nz[id] - nz[back], ul = Math.hypot(ux, uz) || 1; let on = false; for (let k = 0; k < adj[id].length; k += 2) { const o = adj[id][k]; if (o === back) continue; const vx = nx[o] - nx[id], vz = nz[o] - nz[id], vl = Math.hypot(vx, vz) || 1; if ((ux * vx + uz * vz) / ul / vl > .93) on = true; } if (on) continue; // the road simply carries on
        const s = e ? 1 : -1, c = road.v(q.x, q.h + yo, q.z, 0, 1, 0, { aR: [0, q.s, hw, l.kind === 5 ? 0 : code], aJ: [0, urban] }); let last = -1;
        for (let k = 0; k <= 8; k++) {
          const a = -Math.PI / 2 + Math.PI * k / 8, ca = Math.cos(a) * hw * s, sa = Math.sin(a) * hw;
          const v = road.v(q.x + q.tx * ca - q.tz * sa, q.h + yo, q.z + q.tz * ca + q.tx * sa, 0, 1, 0, { aR: [sa, q.s, hw, l.kind === 5 ? 0 : code], aJ: [0, urban] });
          if (last >= 0) s > 0 ? road.i.push(c, v, last) : road.i.push(c, last, v); last = v;
        }
      }
      const o = pathPts.length / 3;
      for (let i = 0; i < m; i++) { const q = r[i], g = sig.get(P[i]); pathPts.push(q.x, q.z, q.h); pathJ.push(q.j); { let v = 0; const a = adj[P[i]]; for (let k = 1; k < a.length; k += 2) v = Math.max(v, a[k]); pathTop.push(v); } pathSig.push(g ? 1 + (Math.abs(q.tx * g.ux + q.tz * g.uz) > .7 ? 0 : 1) + 2 * g.ph : 0); }
      paths.push({ o, n: m, hw, kind: l.kind, rank: l.rank, ow: l.ow, br: l.br, sub: l.sub, sv: l.sv, tight: l.tight, ramp: l.ramp, town, sw, s: segs.length / 10, e0: r[0].edge ? 1 : 0, e1: r[m - 1].edge ? 1 : 0 });
      const mix2 = (p, q) => ({ x: (p.x + q.x) / 2, z: (p.z + q.z) / 2, h: (p.h + q.h) / 2, sx: (p.sx + q.sx) / 2, sz: (p.sz + q.sz) / 2, w: p.w }); let cut = null, cutAt = -9; const via = []; let due = false; // a pier is wanted at the next free spot
      for (let i = 1; i < m; i++) {
        const a = r[i - 1], b = r[i], cov = a.c && b.c; if (tram) continue; // tram tracks are only drawn: cars drive on the street itself
        segs.push(a.x, a.z, a.h, b.x, b.z, b.h, hw + (bridge ? sw : 0), l.kind + (kerb ? wide ? .5 : .25 : 0), cov ? 2 : bridge ? 1 : 0, l.rank);
        const at = (q, o, y) => [q.x + q.sx * o, q.h + y, q.z + q.sz * o];
        if (bridge) {
          const w = hw + sw, w2 = w + .3;
          for (const s of [-1, 1]) { misc.quad(at(a, s * w2, -1.3), at(b, s * w2, -1.3), at(b, s * w2, .02), at(a, s * w2, .02), CON); misc.quad(at(a, s * w2, .02), at(b, s * w2, .02), at(b, s * w, .02), at(a, s * w, .02), CON); if (!G.slung[P[i]]) sides.push([a, b, s * w, 1, l.rank]); }
          misc.quad(at(a, -w2, -1.3), at(a, w2, -1.3), at(b, w2, -1.3), at(b, -w2, -1.3), DARK);
          const tall = b.h - terr(b.x, b.z), gap = tall > 26 ? 72 : 38; if (Math.floor(a.s / gap) !== Math.floor(b.s / gap)) due = true; if (due && !big.free[P[i]] && tall > 4.5 && !(hw > 4 && tall < 26 ? [-hw * .5, hw * .5] : [0]).some(c => { let hit = false; ix.each(b.x + b.sx * c, b.z + b.sz * c, (s, y, d) => { if (y < b.h - 3 && d < s.hw + 1.3) hit = true; }); return hit; })) { due = false;
            const g = terr(b.x, b.z), foot = (c, u, v, y) => [[-u, -v], [u, -v], [u, v], [-u, v]].map(([e, f]) => [b.x + b.sx * (c + e) + b.tx * f, y, b.z + b.sz * (c + e) + b.tz * f]);
            misc.frustum(foot(0, hw * .45, .8, b.h - 2.9), foot(0, hw + .1, .95, b.h - 1.3), CON); // crosshead
            for (const c of hw > 4 && tall < 26 ? [-hw * .5, hw * .5] : [0]) { const rl = l.kind === 4, u = rl ? 1.15 : tall < 26 ? .75 : hw * .42; if (rl) misc.frustum(foot(c, 2, 1.9, g - 3), foot(c, 1.9, 1.8, g + .7), CON); misc.frustum(foot(c, u * 1.15, .9, g - 3), foot(c, u, .7, b.h - (tall < 26 && hw > 4 ? 1.9 : 2.7)), CON); }
          }
        } else if (cov) {
          const rail = l.kind === 4, nn = Math.max(1, Math.ceil((b.s - a.s) / 4.6)), mid = t => { const q = {}; for (const e of ['x', 'z', 'h', 's', 'sx', 'sz', 'tx', 'tz']) q[e] = lerp(a[e], b[e], t); q.w = t === 0 ? a.w : t === 1 ? b.w : flank(ix, q, hw, sw, rail, l.ow); q.H = t === 0 ? a.H : t === 1 ? b.H : headroom(ix, q, q.w, rail); return q; }; let p = a, lowest = 1e9;
          for (let k = 1; k <= nn; k++) { const q = k === nn ? b : mid(k / nn); tube(misc, p, q, rail, p.s, walls, ix); for (const g of k === nn ? [p, mix2(p, q), q] : [p, mix2(p, q)]) for (const o of [-1, -.66, -.33, 0, .33, .66, 1]) { const W = g.w[o < 0 ? 0 : 1].o, y = terr(clamp(g.x + g.sx * o * W, 0, S), clamp(g.z + g.sz * o * W, 0, S)) - g.h; if (y > -.3) lowest = Math.min(lowest, y); } p = q; }
          const H = rail ? RAIL_ROOF : ROOF; if (lowest < H + .2) { // where the ground dips into the tube it has to be cut away; straight stretches count as one
            const w = Math.max(a.w[0].o, a.w[1].o, b.w[0].o, b.w[1].o) + .1; let ok = cutAt === i - 1 && cut; if (ok) { const [x0, h0, z0] = cut, ex = b.x - x0, ez = b.z - z0, L2 = ex * ex + ez * ez; for (const p of via) { const u = ((p.x - x0) * ex + (p.z - z0) * ez) / L2; if (Math.abs((p.x - x0) * ez - (p.z - z0) * ex) / Math.sqrt(L2) > .3 || Math.abs(lerp(h0, b.h, u) - p.h) > .2) ok = false; } if (Math.abs(cut[3] - w) > .5) ok = false; }
            if (ok) { cut[4] = b.x; cut[5] = b.h; cut[6] = b.z; cut[3] = Math.max(cut[3], w); } else { cut = [a.x, a.h, a.z, w, b.x, b.h, b.z, H + .15]; tubes.push(cut); via.length = 0; } via.push(b); cutAt = i; }
        }
        else if (l.kind < 4 && l.rank > 1) { for (const s of [-1, 1]) sides.push([a, b, s * (hw + (wide ? 2.6 : 1.05)), 0, l.rank]); } // open road: barrier only above a drop
        if ((urban > .7 || (bridge && l.rank > 6)) && l.br !== 2 && l.rank > 2) { const k = Math.floor((b.s - 17) / 34); if (k !== Math.floor((a.s - 17) / 34)) { const t = clamp((k * 34 + 17 - a.s) / (b.s - a.s || 1), 0, 1), s = l.ow ? 1 : k & 1 ? 1 : -1, o = s * (hw + (bridge ? .5 : wide ? 2.05 : 1.25)); lamps.push([lerp(a.x + a.sx * o, b.x + b.sx * o, t), lerp(a.h, b.h, t), lerp(a.z + a.sz * o, b.z + b.sz * o, t), -s * a.sx, -s * a.sz]); } }
        if (wide && l.rank < 5 && !cov) for (let k = Math.ceil(a.s / 6.4); k * 6.4 < b.s; k++) for (const s of [-1, 1]) { // cars parked along quieter streets
          const t = (k * 6.4 - a.s) / (b.s - a.s), h1 = hash(k * 1.37 + a.x * .013 + s * 5.1), full = .25 + .6 * hash(l.li * 3.7 + s + T.x); if (h1 > full || lerp(a.j, b.j, t) < 16 || lerp(a.f, b.f, t) < 7) continue;
          const o = s * (hw + 1.0), x = lerp(a.x + a.sx * o, b.x + b.sx * o, t), z = lerp(a.z + a.sz * o, b.z + b.sz * o, t), y = lerp(a.h, b.h, t); if (x < 1 || z < 1 || x > S - 1 || z > S - 1 || over(x, z, y, l, 1.7)) continue; parked.push(x, y, z, Math.atan2(b.x - a.x, b.z - a.z) + ((s > 0) === left ? Math.PI : 0), hash(h1 * 91)); parkedAt.push([x, z, (b.x - a.x) / (b.s - a.s), (b.z - a.z) / (b.s - a.s), y]);
        }
        if (l.kind === 4 && !l.sv && electric) { // overhead line: a mast every 50 m or so, and the wires, which dip under bridges and through tunnels
          const wire = q => { if (q.y1 === undefined) { let g = q.c ? RAIL_ROOF + 1 : 99; for (const t of [-5, 0, 5]) g = Math.min(g, room(q.x + q.tx * t, q.z + q.tz * t, q.h)); q.y1 = Math.min(5.5, g - 1.75); q.y2 = Math.min(6.5, g - 1.6); q.free = g; } return q; }, A = wire(a), B = wire(b);
          if (Math.floor(a.s / 50) !== Math.floor(b.s / 50) && !G.slung[P[i]] && B.free > 9) masts.push([b, l]);
          misc.beam(at(a, 0, A.y1), at(b, 0, B.y1), .016, [.10, .10, .10]); if (Math.min(A.free, B.free) > 7.9) misc.beam(at(a, 0, A.y2), at(b, 0, B.y2), .016, [.10, .10, .10]);
        }
        if (l.br === 2 && !!a.c !== !!b.c) { const q = a.c ? a : b, o = a.c ? b : a, L = Math.hypot(o.x - q.x, o.z - q.z) || 1; mouths.push([q, (o.x - q.x) / L, (o.z - q.z) / L, (o.h - q.h) / L, l.kind === 4]); } // the road goes under cover here
      }
      if (l.br === 2) for (const [e, o] of [[0, 1], [m - 1, m - 2]]) if (r[e].c && !r[e].edge && outside.has(P[e])) { const q = r[e], p = r[o], L = Math.hypot(q.x - p.x, q.z - p.z) || 1; mouths.push([q, (q.x - p.x) / L, (q.z - p.z) / L, 0, l.kind === 4]); }
    }
  }
  for (const [q, dx, dz, g, rail] of mouths) { mouth(misc, ix, terr, S, q, dx, dz, rail); const H = (rail ? RAIL_ROOF : ROOF) + .15; const far = [2, 5, 8, 10].some(e => [-1, 0, 1].some(o => { const x = q.x + dx * e + q.sx * o * q.w[o < 0 ? 0 : 1].o, z = q.z + dz * e + q.sz * o * q.w[o < 0 ? 0 : 1].o; return terr(clamp(x, 0, S), clamp(z, 0, S)) > q.h + g * e - .3; })); if (far) tubes.push([q.x - dx * 1, q.h, q.z - dz * 1, Math.max(q.w[0].o, q.w[1].o) + .1, q.x + dx * 11, q.h + g * 11, q.z + dz * 11, H]); }
  // Parapets and roadside walls in short pieces, left open wherever another road joins
  for (const g of G.gaps) { const { p, q, a0, a1, b0, b1 } = g, up = c => [c[0], c[1] + .07, c[2]]; if (g.x >= 0 && g.z >= 0 && g.x < S && g.z < S) misc.quad(up(a0), up(a1), up(b1), up(b0), [.17, .17, .175]); segs.push(p[0], p[2], p[1], q[0], q[2], q[1], g.w, 0, 0, 0); } // paved gaps in the median
  const own = segs.length; for (const l of G.near) if (!l.own && !l.tram) for (let i = 1; i < l.n.length; i++) { const a = l.n[i - 1], b = l.n[i]; segs.push(nx[a], nz[a], nh[a], nx[b], nz[b], nh[b], l.hw + (l.br === 1 ? .45 : 0), l.kind, covered[a] && covered[b] ? 2 : l.br === 1 ? 1 : 0, l.rank); } // roads just over the tile edge matter for walls
  const idx = new Map(), Q = 24; for (let i = 0; i < segs.length; i += 10) { const m = segs[i + 6] + 1; for (let u = Math.floor((Math.min(segs[i], segs[i + 3]) - m) / Q); u <= Math.floor((Math.max(segs[i], segs[i + 3]) + m) / Q); u++) for (let v = Math.floor((Math.min(segs[i + 1], segs[i + 4]) - m) / Q); v <= Math.floor((Math.max(segs[i + 1], segs[i + 4]) + m) / Q); v++) { const k = u * 9973 + v; (idx.get(k) || idx.set(k, []).get(k)).push(i); } }
  const onRoad = (x, z, h, tol) => { for (const i of idx.get(Math.floor(x / Q) * 9973 + Math.floor(z / Q)) || []) { const ex = segs[i + 3] - segs[i], ez = segs[i + 4] - segs[i + 1], L2 = ex * ex + ez * ez || 1, t = clamp(((x - segs[i]) * ex + (z - segs[i + 1]) * ez) / L2, 0, 1); if (Math.hypot(segs[i] + ex * t - x, segs[i + 1] + ez * t - z) < segs[i + 6] + tol && Math.abs(lerp(segs[i + 2], segs[i + 5], t) - h) < 2.6) return true; } return false; };
  const STONE = [.40, .375, .33];
  const pieces = new Map(), runs = [], noses = [];
  for (const [a, b, o, type, rank] of sides) {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 3)), P = t => { const x = lerp(a.x + a.sx * o, b.x + b.sx * o, t), z = lerp(a.z + a.sz * o, b.z + b.sz * o, t); return { x, z, h: lerp(a.h, b.h, t), sx: lerp(a.sx, b.sx, t) * Math.sign(o), sz: lerp(a.sz, b.sz, t) * Math.sign(o) }; };
    let p = P(0); const key = (o < 0 ? 'l' : 'r') + type + ':'; let run = pieces.get(key); const last = run?.[run.length - 1]; if (!last || Math.hypot(last.q.x - p.x, last.q.z - p.z) > .6) { run = []; pieces.set(key, run); runs.push(run); }
    for (let i = 1; i <= n; i++) {
      const q = P(i / n), m = P((i - .5) / n), tol = type ? -.15 : .4, no = onRoad(m.x, m.z, m.h, tol) || onRoad(p.x, p.z, p.h, tol) || onRoad(q.x, q.z, q.h, tol) || (!type && lerp(a.j, b.j, (i - .5) / n) < 13); let want = !no; // keep corners open
      if (want && !type && rank !== 8) { want = false; for (const [r, drop] of [[3.2, 1.7], [8, 3.4], [13, 5.5]]) { const x = m.x + m.sx * r, z = m.z + m.sz * r; if (onRoad(x, z, m.h, 1)) break; if (m.h - terr(clamp(x, 0, S), clamp(z, 0, S)) > drop) { want = true; break; } } }
      run.push({ p, q, m, no, want, type, rank }); p = q;
    }
  }
  for (const run of runs) {
    if (!run[0].type && run[0].rank !== 8) for (const [v, L] of [[false, 6], [true, 3]]) { let from = -1; for (let i = 0; i <= run.length; i++) { const e = run[i]; if (e && e.want === v && (v || !e.no)) { if (from < 0) from = i; continue; } if (from >= 0 && i - from < L && (v || (from > 0 && e?.want && run[from - 1].want))) for (let k = from; k < i; k++) run[k].want = !v; from = -1; } }
    { let s = 1e3; for (let i = 0; i < run.length; i++) { const e = run[i]; if (e.no) s = 0; e.t0 = s; if (e.want) s += Math.hypot(e.q.x - e.p.x, e.q.z - e.p.z); else if (!e.no) s = 1e3; } s = 1e3; for (let i = run.length - 1; i >= 0; i--) { const e = run[i]; if (e.no) s = 0; e.t1 = s; if (e.want) s += Math.hypot(e.q.x - e.p.x, e.q.z - e.p.z); else if (!e.no) s = 1e3; } }
    for (const { p, q, m, want, type, rank, t0, t1 } of run) { if (!want) continue; const D = Math.hypot(q.x - p.x, q.z - p.z), up = d => type ? lerp(.16, 1, sstep(0, 11, d)) : lerp(.05, 1, sstep(0, 7, d)), kp = Math.min(up(t0), up(t1 + D)), kq = Math.min(up(t0 + D), up(t1)); if (type && rank > 4 && (t0 < .1 || t1 < .1)) { const e = t0 < .1 ? p : q, g = t0 < .1 ? q : p; noses.push([e.x, e.h, e.z, (e.x - g.x) / (D || 1), (e.z - g.z) / (D || 1), e.sx, e.sz]); }
      if (kp + kq > .7) walls.push([p.x, p.z, q.x, q.z, m.h - 1, m.h + 1.2 * Math.min(1, kp + kq)]);
      const V = (e, u, y) => [e.x + e.sx * u, e.h + (y > .05 ? y * (e === p ? kp : kq) : y), e.z + e.sz * u], block = (H, w, lo, c) => { misc.quad(V(p, 0, lo), V(q, 0, lo), V(q, 0, H), V(p, 0, H), c); misc.quad(V(p, 0, H), V(q, 0, H), V(q, w, H), V(p, w, H), c); misc.quad(V(p, w, lo), V(q, w, lo), V(q, w, H), V(p, w, H), c); misc.quad(V(p, 0, lo), V(p, w, lo), V(p, w, H), V(p, 0, H), c); misc.quad(V(q, 0, lo), V(q, w, lo), V(q, w, H), V(q, 0, H), c); };
      if (type === 1 && rank > 3) { block(.42, .3, 0, CON); misc.beam(V(p, .15, .98), V(q, .15, .98), .05, RAIL); misc.beam(V(p, .15, .7), V(q, .15, .7), .03, RAIL); misc.beam(V(p, .15, .42), V(p, .15, .98), .04, RAIL); }
      else if (type === 1) block(.87, .3, 0, CON); else { for (const [y0, y1] of [[.46, .62], [.62, .78]]) misc.quad(V(p, .02, y0), V(q, .02, y0), V(q, y0 < .5 ? .08 : .02, y1), V(p, y0 < .5 ? .08 : .02, y1), RAIL); misc.beam(V(p, .16, -.6), V(p, .16, .72), .06, RAIL); }
    }
  }
  for (let i = 0; i < noses.length; i++) for (let j = i + 1; j < noses.length; j++) { const a = noses[i], b = noses[j], d = Math.hypot(a[0] - b[0], a[2] - b[2]); if (d > 3.2 || Math.abs(a[1] - b[1]) > .8 || a[3] * b[3] + a[4] * b[4] < .9 || a[5] * b[5] + a[6] * b[6] > 0) continue;
    const x = (a[0] + b[0]) / 2, z = (a[2] + b[2]) / 2, y = Math.max(a[1], b[1]), w = clamp(d / 2 + .12, .32, .7), P = (u, v, h) => [x + a[3] * u - a[4] * v, y + h, z + a[4] * u + a[3] * v]; if (x < 0 || z < 0 || x >= S || z >= S) continue;
    for (let k = 0; k < 4; k++) { const u0 = -.6 + k * .62, c = k & 1 ? [.035, .035, .035, 5] : [.82, .56, .02, 5], q = (u, v, h) => P(u, v, h); misc.frustum([q(u0, -w, 0), q(u0 + .6, -w, 0), q(u0 + .6, w, 0), q(u0, w, 0)], [q(u0, -w * .96, .92), q(u0 + .6, -w * .96, .92), q(u0 + .6, w * .96, .92), q(u0, w * .96, .92)], c); } break; }
  for (const [x, h, z, ux, uz] of lamps) { // street lamps, except where they would stand in another road
    if (!clearSpot(x, z, h, 8.6, .3)) continue; const IRON = [.13, .14, .15, 4], vx = -uz, vz = ux, B = (r0, r1, w, y0, y1, c) => { const P = (r, s, y) => [x + ux * r + vx * s, h + y, z + uz * r + vz * s]; misc.quad(P(r0, -w, y0), P(r1, -w, y0), P(r1, -w, y1), P(r0, -w, y1), c); misc.quad(P(r1, w, y0), P(r0, w, y0), P(r0, w, y1), P(r1, w, y1), c); misc.quad(P(r0, w, y0), P(r0, -w, y0), P(r0, -w, y1), P(r0, w, y1), c); misc.quad(P(r1, -w, y0), P(r1, w, y0), P(r1, w, y1), P(r1, -w, y1), c); misc.quad(P(r0, -w, y0), P(r1, -w, y0), P(r1, w, y0), P(r0, w, y0), c); };
    B(-.07, .07, .07, -.5, 7.2, IRON); B(.07, 1.7, .04, 7.1, 7.2, IRON); B(1.1, 1.8, .13, 7.0, 7.1, [1.5, 1.2, .8]);
  }
  // Signals: a mast by the stop line, one head over the lane and one on the post, facing the drivers who must obey them
  if (sig.size) for (const l of G.lines) if (l.kind < 3 && l.rank > 2) for (let i = 0; i < l.n.length; i++) { const g = sig.get(l.n[i]); if (!g || g.x < 0 || g.z < 0 || g.x >= S || g.z >= S) continue; for (const d of [-1, 1]) { const o = l.n[i + d]; if (o === undefined || (l.ow && l.ow === d)) continue; const hx = nx[l.n[i]] - nx[o], hz = nz[l.n[i]] - nz[o], hl = Math.hypot(hx, hz) || 1, fx = hx / hl, fz = hz / hl, sd = left ? -1 : 1, rx = -fz * sd, rz = fx * sd; let k = i, run = 0; while (l.n[k + d] !== undefined && run < 10.6) { run += Math.hypot(nx[l.n[k + d]] - nx[l.n[k]], nz[l.n[k + d]] - nz[l.n[k]]); k += d; } if (run < 8) continue;
      const bx = g.x - fx * 10.4, bz = g.z - fz * 10.4, y = nh[l.n[i]] + (nh[l.n[k]] - nh[l.n[i]]) * Math.min(1, 10.4 / run), e = l.hw + .55, at = (r, u, f = 0) => [bx + rx * r + fx * f, y + u, bz + rz * r + fz * f]; { const p = at(e, 0); if (!clearSpot(p[0], p[2], y, 6.4, .3)) continue; } const IRON = [.16, .17, .18, 4], ax = Math.abs(fx * g.ux + fz * g.uz) > .7 ? 0 : 1;
      misc.beam(at(e, -.4), at(e, 5.6), .08, IRON); misc.beam(at(e, 5.5), at(l.ow ? l.hw * .3 : l.hw * .45, 5.5), .055, IRON);
      for (const [r, u] of [[l.ow ? l.hw * .3 : l.hw * .45, 5.1], [e, 3]]) { const q = (a, b, f) => at(r + a, u + b, f), box = (x, h, f0, f1) => { for (const s of [-1, 1]) misc.quad(q(s * x, -h, f0), q(s * x, -h, f1), q(s * x, h, f1), q(s * x, h, f0), IRON); misc.quad(q(-x, -h, f0), q(x, -h, f0), q(x, h, f0), q(-x, h, f0), IRON); misc.quad(q(-x, -h, f1), q(x, -h, f1), q(x, h, f1), q(-x, h, f1), IRON); misc.quad(q(-x, h, f0), q(x, h, f0), q(x, h, f1), q(-x, h, f1), IRON); }; box(.19, .52, -.12, .12); for (let n = 0; n < 3; n++) { const c = .33 - n * .33, R = .125, C = [20 + n, g.ph / 100, ax]; misc.quad(q(-R, c - R, -.135), q(R, c - R, -.135), q(R, c + R, -.135), q(-R, c + R, -.135), C); } }
    } }
  for (const [x, z, ux, uz, y] of parkedAt) for (const s of [-.85, .85]) walls.push([x - ux * 1.9 - uz * s, z - uz * 1.9 + ux * s, x + ux * 1.9 - uz * s, z + uz * 1.9 + ux * s, y - .4, y + 1.3]);
  for (const [b, l] of masts) for (const s of [1, -1]) { const x = b.x + b.sx * 2.75 * s, z = b.z + b.sz * 2.75 * s; if (!clearSpot(x, z, b.h, 8, .5)) continue; const p = (u, y) => [b.x + b.sx * u * s, b.h + y, b.z + b.sz * u * s], C = [.30, .33, .33, 3]; misc.beam(p(2.75, -1.2), p(2.75, 7.1), .11, C); misc.beam(p(2.75, 6.6), p(-.3, 6.55), .05, C); misc.beam(p(2.75, 5.3), p(.2, 6.5), .035, C); misc.beam(p(-.25, 6.55), p(-.25, 5.5), .025, C); break; }
  // Which roads does a building edge cross? Returns [position along edge, half opening, road height]
  const crossings = (ax, az, bx, bz) => {
    const out = [], dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz), seen = new Set();
    for (let u = Math.floor(Math.min(ax, bx) / Q); u <= Math.floor(Math.max(ax, bx) / Q); u++) for (let v = Math.floor(Math.min(az, bz) / Q); v <= Math.floor(Math.max(az, bz) / Q); v++) for (const i of idx.get(u * 9973 + v) || []) {
      if (seen.has(i)) continue; seen.add(i); if (segs[i + 9] < 1) continue; const ex = segs[i + 3] - segs[i], ez = segs[i + 4] - segs[i + 1], D = dx * ez - dz * ex; if (Math.abs(D) < 1e-6) continue;
      const t = ((segs[i] - ax) * ez - (segs[i + 1] - az) * ex) / D, w = ((segs[i] - ax) * dz - (segs[i + 1] - az) * dx) / D; if (t < 0 || t > 1 || w < 0 || w > 1) continue;
      out.push([t * L, (segs[i + 6] + .5) / Math.max(.35, Math.abs(D) / (L * Math.hypot(ex, ez))), lerp(segs[i + 2], segs[i + 5], w)]);
    } return out;
  };
  // Solid building edge, minus any stretch that is mapped on top of a carriageway
  const solid = (ax, az, bx, bz, y0, y1) => {
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 2.5)); let from = -1;
    const clear = t => { const x = lerp(ax, bx, t), z = lerp(az, bz, t); for (const i of idx.get(Math.floor(x / Q) * 9973 + Math.floor(z / Q)) || []) { if (segs[i + 9] < 2) continue; const ex = segs[i + 3] - segs[i], ez = segs[i + 4] - segs[i + 1], L2 = ex * ex + ez * ez || 1, u = clamp(((x - segs[i]) * ex + (z - segs[i + 1]) * ez) / L2, 0, 1), h = lerp(segs[i + 2], segs[i + 5], u); if (h > y0 - 2 && h < y1 && Math.hypot(segs[i] + ex * u - x, segs[i + 1] + ez * u - z) < segs[i + 6] - .3) return false; } return true; };
    for (let i = 0; i <= n; i++) { const ok = i < n && clear((i + .5) / n); if (ok && from < 0) from = i; if (!ok && from >= 0) { walls.push([lerp(ax, bx, from / n), lerp(az, bz, from / n), lerp(ax, bx, i / n), lerp(az, bz, i / n), y0, y1]); from = -1; } }
  };
  return { road: road.done(xfer), misc, segs, own, paths, pathPts, walls, tubes, crossings, solid, claims: big.claims, feet: big.feet, pathJ, pathSig, pathTop, parked, ix };
}

// The map stores pyramids as plain blocks with a height, often cut in two by a tile edge, so the
// Egyptian ones are placed from here: [lat, lon, base, height, (bend height, width at the bend)]
const PYRAMIDS = [[29.97917, 31.13421, 230, 139], [29.97599, 31.13073, 214, 136], [29.97251, 31.12826, 103, 62], [29.97788, 31.13621, 46, 29], [29.97834, 31.13621, 46, 29], [29.97887, 31.13621, 45, 29], [29.97163, 31.12781, 31, 22], [29.97162, 31.12734, 30, 22], [29.97162, 31.12830, 36, 24], [29.80855, 31.20624, 217, 104], [29.79024, 31.20947, 188, 104, 47, 122]];
const inPoly = (r, x, y) => { let on = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) on = !on; return on; };
const TOMBS = [29.9700, 31.1250, 29.9816, 31.1384]; // Giza plateau: its "buildings" are flat stone tombs
const local = (T, lat, lon) => { const N = 2 ** T.z, k = Math.sin(lat * Math.PI / 180); return [((lon + 180) / 360 * N - T.x) * T.S, ((.5 - Math.log((1 + k) / (1 - k)) / (4 * Math.PI)) * N - T.y) * T.S]; };
const pyramidsNear = T => PYRAMIDS.map(([la, lo, w, h, bh, bw]) => { const [x, z] = local(T, la, lo); return { x, z, r: w / 2, h, bh, br: bw / 2 }; }).filter(p => p.x > -400 && p.z > -400 && p.x < T.S + 400 && p.z < T.S + 400);

function buildings(T, vt, terr, solid, xfer, crossings, claims, segs) {
  const { S } = T, U = S / EXT, m = new Mesh({ color: 3, aB: 4 });
  const pyr = T.pyr.filter(p => p.x > -p.r && p.z > -p.r && p.x < S + p.r && p.z < S + p.r);
  const tb = [...local(T, TOMBS[2], TOMBS[1]), ...local(T, TOMBS[0], TOMBS[3])], SAND = [.55, .42, .25];
  for (const p of pyr) {
    let y0 = 1e9; for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) y0 = Math.min(y0, terr(clamp(p.x + a * p.r, 0, S), clamp(p.z + b * p.r, 0, S)));
    const X = v => clamp(v, 0, S), sides = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    for (const [a, b] of sides) { // each tile keeps the part of the base that lies inside it
      const ax = p.x + a * p.r + b * p.r, az = p.z + b * p.r - a * p.r, bx = p.x + a * p.r - b * p.r, bz = p.z + b * p.r + a * p.r;
      if (a ? ax >= 0 && ax < S && X(az) !== X(bz) : az >= 0 && az < S && X(ax) !== X(bx)) solid(X(ax), X(az), X(bx), X(bz), y0 - 20, y0 + 60);
    }
    if (p.x < 0 || p.z < 0 || p.x >= S || p.z >= S) continue;
    const n = Math.round(p.h / 2.2), at = y => p.bh ? y < p.bh ? lerp(p.r, p.br, y / p.bh) : p.br * (1 - (y - p.bh) / (p.h - p.bh)) : p.r * (1 - y / p.h);
    for (let k = 0; k < n; k++) { // courses of stone, shaded with the slope of the whole face
      const h0 = k / n * p.h, h1 = (k + 1) / n * p.h, w0 = at(h0), w1 = k === n - 1 ? 0 : at(h1), l = Math.hypot(w0 - w1, h1 - h0), up = (w0 - w1) / l, out = (h1 - h0) / l;
      for (const [a, b] of sides) {
        const g = .93 + .14 * hash(k * 7.3 + a * 3 + b * 11 + p.r), V = (r, s, y, c) => m.v(p.x + a * r - b * s, y0 + y, p.z + b * r + a * s, a * out, up, b * out, { color: SAND.map(v => v * g * c), aB: [0, 9, .5, 0] });
        const q = m.count, lo = k ? h0 : -4; V(w0, -w0, lo, .86); V(w0, w0, lo, .86); V(w0, w0, h1, .94); V(w0, -w0, h1, .94); V(w0, -w0, h1, 1.04); V(w0, w0, h1, 1.04); V(w1, w1, h1, .98); V(w1, -w1, h1, .98);
        for (const o of [q, q + 4]) m.i.push(o, o + 2, o + 1, o, o + 3, o + 2);
      }
    }
  }
  town({ T, vt, terr, solid, crossings, claims, segs, m, tb, SAND, pyr });
  return m.done(xfer);
}

// Uniform grid index (compressed rows) over boxes, for fast lookups on the main thread
const CELL = 24;
function gridIndex(S, count, box, xfer) {
  const N = Math.ceil(S / CELL), start = new Uint32Array(N * N + 1), B = new Int32Array(count * 4), q = v => clamp(Math.floor(v / CELL), 0, N - 1);
  for (let i = 0; i < count; i++) { const b = box(i); B[i * 4] = q(b[0]); B[i * 4 + 1] = q(b[1]); B[i * 4 + 2] = q(b[2]); B[i * 4 + 3] = q(b[3]); for (let z = B[i * 4 + 1]; z <= B[i * 4 + 3]; z++) for (let x = B[i * 4]; x <= B[i * 4 + 2]; x++) start[z * N + x + 1]++; }
  for (let i = 0; i < N * N; i++) start[i + 1] += start[i];
  const at = start.slice(), list = new Uint32Array(start[N * N]);
  for (let i = 0; i < count; i++) for (let z = B[i * 4 + 1]; z <= B[i * 4 + 3]; z++) for (let x = B[i * 4]; x <= B[i * 4 + 2]; x++) list[at[z * N + x]++] = i;
  xfer.push(start.buffer, list.buffer);
  return { N, start, list };
}

const hmid = H => H[H.length >> 1];
// Where in a tile there is water: the middles of the squares of a 32 by 32 grid that are wet
const wetSpots = (w, n, S) => { const c = n / 32, o = []; for (let j = 0; j < 32; j++) for (let i = 0; i < 32; i++) if (w[(j * c + c / 2 | 0) * n + (i * c + c / 2 | 0)] > 200) o.push((i + .5) / 32 * S, (j + .5) / 32 * S); return o; };

// ---------------------------------------------------------------- mountain detail
// What the elevation data leaves out, on a grid of n cells. It fades away near roads and houses, whichever tile they
// belong to, and is gentle on fields and in towns.
const SOFT = { [C.ICE]: .4, [C.SAND]: .25, [C.URBAN]: .2, [C.BUILT]: .2, [C.HOUSE]: .2, [C.FARM]: .4, [C.PARK]: .4, [C.WET]: .2, [C.WOOD]: .85, [C.GRASS]: .9, [C.LAKE]: 0, [C.OCEAN]: 0 };
function detail(T, S, n, clsOf, nets, z, x, y) {
  const c = S / n, V = n + 1, far = !nets, P = far ? 3 : Math.max(12, Math.round(38 / c) + 3),  W = V + 2 * P, B = new Float32Array(W * W), E = 40075016.686 / 2 ** z, k = S / E;
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) B[j * W + i] = T.demAt((i - P) * c, (j - P) * c);
  const R = mountains((i, j) => B[(j + P) * W + i + P], n, c, x * E, y * E, k), { add, rib } = R, H = far ? new Float32Array(V * V) : null;
  if (R.any) {
    let F = new Float32Array(V * V); for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) F[j * V + i] = SOFT[clsOf(i * c, j * c)] ?? 1; { const G = F.slice(), r = 2, q = (i, j) => G[j * V + i]; for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) { const ex = Math.min(r, i, n - i), ey = Math.min(r, j, n - j); let s = 0, w = 0; for (let b = -ey; b <= ey; b++) for (let a = -ex; a <= ex; a++) { s += q(i + a, j + b); w++; } F[j * V + i] = s / w; } } // on the rim only along the rim, so that both tiles find the same
    let near = null; if (!far) { // how far to the nearest road, railway or house
      const q = 20, m = 170, N = Math.ceil((S + 2 * m) / q) + 1, A = new Float32Array(N * N).fill(1e3), put = (X, Z, v) => { const i = Math.round((X + m) / q), j = Math.round((Z + m) / q); if (i >= 0 && j >= 0 && i < N && j < N && A[j * N + i] > v) A[j * N + i] = v; };
      nets.forEach((t, at) => { if (!t) return; const ox = ((at / 3 | 0) - 1) * S, oz = (at % 3 - 1) * S; for (const l of t.lines) if (l.br !== 2) for (let i = 1; i < l.n.length; i++) { const a = l.n[i - 1], b = l.n[i], ex = t.nx[b] - t.nx[a], ez = t.nz[b] - t.nz[a], e = Math.max(1, Math.ceil(Math.hypot(ex, ez) / 14)); for (let j = 0; j <= e; j++) put(t.nx[a] + ox + ex * j / e, t.nz[a] + oz + ez * j / e, 0); } for (const f of t.T.vt.building || []) if (f.type === 3) for (const g of f.geom) put(g[0] / EXT * S + ox, g[1] / EXT * S + oz, 30); });
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const o = j * N + i; A[o] = Math.min(A[o], i ? A[o - 1] + q : 1e3, j ? A[o - N] + q : 1e3, i && j ? A[o - N - 1] + q * 1.41 : 1e3, j && i < N - 1 ? A[o - N + 1] + q * 1.41 : 1e3); } for (let j = N - 1; j >= 0; j--) for (let i = N - 1; i >= 0; i--) { const o = j * N + i; A[o] = Math.min(A[o], i < N - 1 ? A[o + 1] + q : 1e3, j < N - 1 ? A[o + N] + q : 1e3, i < N - 1 && j < N - 1 ? A[o + N + 1] + q * 1.41 : 1e3, i && j < N - 1 ? A[o + N - 1] + q * 1.41 : 1e3); }
      near = (X, Z) => { const u = (X + m) / q, v = (Z + m) / q, i = u | 0, j = v | 0, a = u - i, b = v - j, o = j * N + i; return sstep(14, 130, lerp(lerp(A[o], A[o + 1], a), lerp(A[o + N], A[o + N + 1], a), b)); };
    }
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) { const o = j * V + i; if (!add[o]) continue; const f = F[o] * (near ? near(i * c, j * c) : 1); add[o] *= f; rib[o] *= f; }
  }
  if (far) for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) H[j * V + i] = B[(j + P) * W + i + P] + add[j * V + i]; return { add, rib, H };
}
// The slope of far country as a picture, finer than its mesh: x and z of the normal, and grooves (dark) or ribs (light)
function normals(H, n, c, rib) {
  const V = n + 1, d = new Uint8Array(n * n * 4); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const o = j * V + i, a = (H[o] - H[o + 1] + H[o + V] - H[o + V + 1]) / (2 * c), b = (H[o] - H[o + V] + H[o + 1] - H[o + V + 1]) / (2 * c), l = Math.hypot(a, 1, b), q = (j * n + i) * 4; d[q] = a / l * 127 + 128; d[q + 1] = b / l * 127 + 128; d[q + 2] = rib[o] * 127 + 128; d[q + 3] = 255; } return d;
}

// ---------------------------------------------------------------- one tile
async function buildTile(job) {
  const { z, x, y, M, far, tex, sat, grid } = job, S = M / 2 ** z, xfer = [];
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + .5) / 2 ** z))) * 180 / Math.PI, bio = biomeAt(z, x, y); let T, vt;
  if (far) {
    const dz = z, px = M / (2 ** dz * 256), w = 256, gx0 = x * w, gy0 = y * w, pad = 7; let patch; [vt, patch] = await Promise.all([vtile(z, x, y), demPatch(dz, gx0 - pad, gy0 - pad, w + 2 * pad, w + 2 * pad, .6)]);
    const ocean = (vt.water || []).some(f => f.props.class === 'ocean'); T = { z, x, y, S, pyr: [], demAt: (lx, lz) => { const h = bspline(patch, gx0 + lx / px - .5, gy0 + lz / px - .5); return ocean && h < .6 && h > -400 ? .6 : h; } };
  } else { T = (await netAt(z, x, y, M)).T; vt = T.vt; }
  const biome = await bio;
  if (!far) await Promise.all([-1, 0, 1].flatMap(i => [-1, 0, 1].map(j => netAt(z, x + i, y + j, M)))); const t0 = performance.now();
  const G = far ? null : await buildRoadGraph({ ...T, pins: job.pins }, (i, j) => netAt(z, i, j, M)), t1 = performance.now();
  const holes = []; if (0) for (const l of G.near) if (l.br === 2) for (let i = 1; i < l.n.length; i++) { const a = l.n[i - 1], b = l.n[i]; if (!G.covered[a] === !G.covered[b]) continue; const o = G.covered[a] ? b : a, q = G.covered[a] ? a : b; holes.push([G.nx[o], G.nz[o], G.nx[q], G.nz[q], l.hw + 1.6]); }
  const art = await paintGround({ holes, vt, S, far, biome, G, tex, lat, tile: { z, x, y }, sat, get });
  const clsN = art.clsN, cls = art.cls, clsOf = (lx, lz) => cls[clamp(Math.floor(lz / S * clsN), 0, clsN - 1) * clsN + clamp(Math.floor(lx / S * clsN), 0, clsN - 1)];

  // terrain grid
  const n = far ? 256 : grid, c = S / n, H = new Float32Array((n + 1) * (n + 1)), fine = far ? 2 : 1, D = detail(T, S, n * fine, clsOf, far ? null : await Promise.all([-1, 0, 1].flatMap(i => [-1, 0, 1].map(j => netAt(z, x + i, y + j, M)))), z, x, y), rib = new Int8Array(H.length);
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const k = clsOf(i * c, j * c), o = j * (n + 1) + i, q = j * fine * (n * fine + 1) + i * fine; H[o] = k === C.OCEAN ? 0 : far ? D.H[q] : T.demAt(i * c, j * c) + D.add[q]; rib[o] = D.rib[q] * 127; }
  { // the shore slopes up out of the sea; the height data is too coarse to know where the water ends
    const V = n + 1, D = new Float32Array(H.length).fill(1e3); let any = false; for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) if (clsOf(i * c, j * c) === C.OCEAN) { D[j * V + i] = 0; any = true; }
    if (any) { for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const o = j * V + i; if (i) D[o] = Math.min(D[o], D[o - 1] + 1); if (j) D[o] = Math.min(D[o], D[o - V] + 1, i ? D[o - V - 1] + 1.41 : 1e3, i < n ? D[o - V + 1] + 1.41 : 1e3); } for (let j = n; j >= 0; j--) for (let i = n; i >= 0; i--) { const o = j * V + i; if (i < n) D[o] = Math.min(D[o], D[o + 1] + 1); if (j < n) D[o] = Math.min(D[o], D[o + V] + 1, i < n ? D[o + V + 1] + 1.41 : 1e3, i ? D[o + V - 1] + 1.41 : 1e3); }
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const o = j * V + i, m = D[o] * c * 1.15 + .5, k = D[o] && D[o] < 12 ? clsOf(i * c, j * c) : 0, low = D[o] && D[o] < 12 && k !== C.WET ? Math.min(k === C.SAND ? 1.1 : 2.3, .5 + D[o] * c * (k === C.SAND ? .06 : .17)) : -1e9, want = clamp(H[o], low, Math.max(low, m)); if (D[o] && want !== H[o]) H[o] = lerp(H[o], want, sstep(0, 4, Math.min(i, j, n - i, n - j))); }
      for (let it = 0; it < 4; it++) { const B = H.slice(); for (let j = 2; j < n - 1; j++) for (let i = 2; i < n - 1; i++) { const o = j * V + i, d = D[o]; if (d < 1.2 || d > 16) continue; H[o] = lerp(B[o], (B[o - 1] + B[o + 1] + B[o - V] + B[o + V] + (B[o - V - 1] + B[o - V + 1] + B[o + V - 1] + B[o + V + 1]) * .7) / 6.8, .75 * sstep(16, 9, d) * sstep(1, 5, Math.min(i, j, n - i, n - j))); } } /* a cliff is one face, not a row of pillars */ } // and stands a little clear of it, down to the smallest island
  }
  { // rivers and lakes lie flat: drop them to their lowest nearby bank, then smooth along the water
    const W = new Uint8Array(H.length); let any = 0; for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) if (clsOf(i * c, j * c) === C.LAKE) { W[j * (n + 1) + i] = 1; any++; }
    if (any) { const R = Math.max(2, Math.round((far ? 260 : 46) / c)), V = n + 1; let A = Float32Array.from(H), B = A.slice(); for (const [dx, dy] of [[1, 0], [0, 1]]) { for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const o = j * V + i; if (!W[o]) continue; let m = A[o]; for (let k = -R; k <= R; k++) { const x = i + k * dx, y = j + k * dy; if (x < 0 || y < 0 || x > n || y > n) continue; const q = y * V + x; if (W[q] && A[q] < m) m = A[q]; } B[o] = m; } [A, B] = [B, A]; B.set(A); }
      for (let it = 0; it < 14; it++) { for (let j = 1; j < n; j++) for (let i = 1; i < n; i++) { const o = j * V + i; if (!W[o]) continue; let s = A[o] * 2, w = 2; for (const q of [o - 1, o + 1, o - V, o + V]) if (W[q]) { s += A[q]; w++; } B[o] = s / w; } [A, B] = [B, A]; }
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const o = j * V + i; if (W[o]) H[o] = lerp(H[o], A[o], far ? 1 : sstep(0, 5, Math.min(i, j, n - i, n - j))); } }
  }
  if (!far) { // no pits beside a lake: the bank stays above the water
    const V = n + 1; for (let j = 1; j < n; j++) for (let i = 1; i < n; i++) { const o = j * V + i; if (D.add[o] < 0 && clsOf(i * c, j * c) !== C.LAKE) for (const q of [o - 1, o + 1, o - V, o + V]) if (clsOf((q % V) * c, (q / V | 0) * c) === C.LAKE && H[o] < H[q]) H[o] = H[q] + .2; }
  }
  if (G) {
    const steepAt = new Map(), rough = i => { let v = steepAt.get(i); if (v === undefined) { const x = G.nx[i], z = G.nz[i], h = T.demAt(x, z); v = 0; for (const [a, b] of [[30, 0], [-30, 0], [0, 30], [0, -30]]) v = Math.max(v, Math.abs(T.demAt(x + a, z + b) - h) / 30); steepAt.set(i, v = clamp((v - .08) * 4, 0, 1)); } return v; }; // from the lie of the land right here, so neighbouring tiles agree
    // The ground meets each road at its nearest point and banks up or down from there: gently at first, steeper further
    // out. Where two roads at different levels stand too close for that, the lower one wins and the upper gets a wall.
    const lo = new Float32Array(H.length).fill(1e9), ub = new Float32Array(H.length).fill(1e9), lb = new Float32Array(H.length).fill(-1e9), bank = e => e * .55 + e * e * .022;
    const cd = new Float32Array(H.length), ch = new Float32Array(H.length), cs = new Float32Array(H.length), stamp = new Int32Array(H.length).fill(-1);
    G.near.forEach((l, li) => {
      if (l.br === 1) return; const flat = l.hw + 1.7 + c * 1.45, touched = [];
      const each = f => { for (let i = 1; i < l.n.length; i++) {
        const a = l.n[i - 1], b = l.n[i]; if (l.br === 2 && G.covered[a] && G.covered[b]) continue; const cA = l.br === 2 && G.covered[a] ? .12 : 0, cB = l.br === 2 && G.covered[b] ? .12 : 0; // nothing dug on the covered side of a mouth
        const ax = G.nx[a], az = G.nz[a], ex = G.nx[b] - ax, ez = G.nz[b] - az, L2 = ex * ex + ez * ez; if (!L2) continue; const R = flat + clamp(6 + 1.5 * Math.max(Math.abs(G.nh[a] - G.n0[a]), Math.abs(G.nh[b] - G.n0[b])) + Math.max(rough(a), rough(b)) * 14, 8, 34);
        const i0 = Math.max(0, Math.ceil((Math.min(ax, ax + ex) - R) / c)), i1 = Math.min(n, Math.floor((Math.max(ax, ax + ex) + R) / c)), j0 = Math.max(0, Math.ceil((Math.min(az, az + ez) - R) / c)), j1 = Math.min(n, Math.floor((Math.max(az, az + ez) + R) / c));
        for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) { const qx = k * c - ax, qz = j * c - az, t = clamp((qx * ex + qz * ez) / L2, 0, 1), d = Math.hypot(qx - ex * t, qz - ez * t); if ((cA && t < cA) || (cB && 1 - t < cB)) continue; if (d <= R) f(j * (n + 1) + k, d, lerp(G.nh[a], G.nh[b], t) - .42, l.s[i - 1] + Math.sqrt(L2) * t); }
      } };
      each((o, d, h, s) => { if (stamp[o] !== li) { stamp[o] = li; cd[o] = 1e9; touched.push(o); } if (d < cd[o]) { cd[o] = d; ch[o] = h; cs[o] = s; } });
      each((o, d, h, s) => { if (Math.abs(s - cs[o]) > 2.4 * flat) { if (d < flat) lo[o] = Math.min(lo[o], h); else ub[o] = Math.min(ub[o], h + bank(d - flat)); } }); // a hairpin counts once per pass
      for (const o of touched) if (cd[o] < flat) lo[o] = Math.min(lo[o], ch[o]); else { const e = bank(cd[o] - flat); ub[o] = Math.min(ub[o], ch[o] + e); lb[o] = Math.max(lb[o], ch[o] - e); }
    });
    const cap = new Float32Array(H.length).fill(1e9);
    for (const l of G.near) if (l.br === 1) for (let i = 1; i < l.n.length; i++) {
      const a = l.n[i - 1], b = l.n[i], ax = G.nx[a], az = G.nz[a], ex = G.nx[b] - ax, ez = G.nz[b] - az, L2 = ex * ex + ez * ez, R0 = l.hw + 1 + c * 1.42, R = R0 + 34; if (!L2) continue;
      for (let j = Math.max(0, Math.ceil((Math.min(az, az + ez) - R) / c)); j <= Math.min(n, Math.floor((Math.max(az, az + ez) + R) / c)); j++) for (let k = Math.max(0, Math.ceil((Math.min(ax, ax + ex) - R) / c)); k <= Math.min(n, Math.floor((Math.max(ax, ax + ex) + R) / c)); k++) { const qx = k * c - ax, qz = j * c - az, t = clamp((qx * ex + qz * ez) / L2, 0, 1); const d = Math.hypot(qx - ex * t, qz - ez * t); if (d < R) { const o = j * (n + 1) + k; cap[o] = Math.min(cap[o], lerp(G.nh[a], G.nh[b], t) - .45 + Math.max(0, d - R0) * .95); } }
    }
    for (const l of G.near) if (l.br === 2) for (let i = 1; i < l.n.length; i++) { // earth over the top of a tunnel
      const a = l.n[i - 1], b = l.n[i]; if (!G.covered[a] || !G.covered[b]) continue; const ax = G.nx[a], az = G.nz[a], ex = G.nx[b] - ax, ez = G.nz[b] - az, L2 = ex * ex + ez * ez; if (!L2) continue; const top = (l.kind === 4 ? 6 : 4.8) + 1.3, w = l.hw + 2.8, R = w + 14;
      for (let j = Math.max(0, Math.ceil((Math.min(az, az + ez) - R) / c)); j <= Math.min(n, Math.floor((Math.max(az, az + ez) + R) / c)); j++) for (let k = Math.max(0, Math.ceil((Math.min(ax, ax + ex) - R) / c)); k <= Math.min(n, Math.floor((Math.max(ax, ax + ex) + R) / c)); k++) { const qx = k * c - ax, qz = j * c - az, u = (qx * ex + qz * ez) / L2; if (u < -.05 || u > 1.05) continue; const t = clamp(u, 0, 1), d = Math.hypot(qx - ex * t, qz - ez * t); if (d > R) continue; const o = j * (n + 1) + k, h = lerp(G.nh[a], G.nh[b], t) + top - Math.max(0, d - w) * .62; if (h > H[o]) H[o] = h; }
    }
    for (let i = 0; i < H.length; i++) H[i] = Math.min(lo[i] < 1e8 ? lo[i] : Math.max(H[i], lb[i]), ub[i]);
    for (let i = 0; i < H.length; i++) if (cap[i] < H[i]) H[i] = cap[i];
    G.ix = roadIndex(G); G.gaps = medianGaps(G, T); for (const { p, q, w } of G.gaps) { const ex = q[0] - p[0], ez = q[2] - p[2], L2 = ex * ex + ez * ez || 1, r = w + c * 1.42, R = r + 9; for (let j = Math.max(0, Math.ceil((Math.min(p[2], q[2]) - R) / c)); j <= Math.min(n, Math.floor((Math.max(p[2], q[2]) + R) / c)); j++) for (let k = Math.max(0, Math.ceil((Math.min(p[0], q[0]) - R) / c)); k <= Math.min(n, Math.floor((Math.max(p[0], q[0]) + R) / c)); k++) { const qx = k * c - p[0], qz = j * c - p[2], t = clamp((qx * ex + qz * ez) / L2, 0, 1), d = Math.hypot(qx - ex * t, qz - ez * t); if (d > R) continue; const o = j * (n + 1) + k, h = lerp(p[1], q[1], t) - .42, e = Math.max(0, d - r) * .5; if (lo[o] < 1e8) continue; H[o] = clamp(H[o], h - e, h + e); } } // level ground under the paved gaps
  }
  const terr = (lx, lz) => { const u = clamp(lx / c, 0, n - 1e-4), v = clamp(lz / c, 0, n - 1e-4), i = u | 0, j = v | 0, fu = u - i, fv = v - j, o = j * (n + 1) + i, a = H[o], b = H[o + 1], d = H[o + n + 1], e = H[o + n + 2]; return fu + fv < 1 ? a + (b - a) * fu + (d - a) * fv : e + (d - e) * (1 - fu) + (b - e) * (1 - fv); };

  // terrain mesh with a skirt to hide seams
  let wet = null; { let s = 0, k = 0; for (let i = 0; i < art.water.length; i += 97) if (art.water[i] > 200) { const lx = (i % art.waterN + .5) / art.waterN * S, lz = ((i / art.waterN | 0) + .5) / art.waterN * S; s += H[Math.round(lz / c) * (n + 1) + Math.round(lx / c)]; k++; } if (k) wet = s / k; else if (art.water.some(v => v > 200)) wet = hmid(H); if (wet !== null && Math.abs(wet) < .8) wet = 0; }
  const out0 = {}, V = (n + 1) * (n + 1), sk = 4 * n, pos = new Float32Array((V + sk) * 3), nor = new Float32Array((V + sk) * 3);
  let hmin = 1e9, hmax = -1e9;
  for (let j = 0, o = 0; j <= n; j++) for (let i = 0; i <= n; i++, o++) {
    const h = H[o]; hmin = Math.min(hmin, h); hmax = Math.max(hmax, h);
    pos[o * 3] = i * c; pos[o * 3 + 1] = h; pos[o * 3 + 2] = j * c;
    const hl = i ? H[o - 1] : 2 * h - H[o + 1], hr = i < n ? H[o + 1] : 2 * h - H[o - 1], hu = j ? H[o - n - 1] : 2 * h - H[o + n + 1], hd = j < n ? H[o + n + 1] : 2 * h - H[o - n - 1];
    const a = (hl - hr) / (2 * c), b = (hu - hd) / (2 * c), l = Math.hypot(a, 1, b); nor[o * 3] = a / l; nor[o * 3 + 1] = 1 / l; nor[o * 3 + 2] = b / l;
  }
  const rim = []; for (let i = 0; i < n; i++) rim.push(n - i); for (let j = 0; j < n; j++) rim.push(j * (n + 1)); for (let i = 0; i < n; i++) rim.push(n * (n + 1) + i); for (let j = 0; j < n; j++) rim.push((n - j) * (n + 1) + n);
  const drop = far ? S * .012 : 14;
  for (let i = 0; i < sk; i++) {
    const a = rim[i], s = V + i;
    for (let k = 0; k < 3; k++) { pos[s * 3 + k] = pos[a * 3 + k] - (k === 1 ? drop : 0); nor[s * 3 + k] = nor[a * 3 + k]; }
  }
  const relief = far ? normals(D.H, n * fine, c / fine, D.rib) : null; if (relief) xfer.push(relief.buffer); { const a = new Int8Array((V + sk) * 4); for (let i = 0; i < V; i++) a[i * 4] = rib[i]; for (let i = 0; i < sk; i++) a[(V + i) * 4] = rib[rim[i]]; out0.rib = a; xfer.push(a.buffer); }
  const nor16 = new Int16Array((V + sk) * 4), uv16 = new Uint16Array((V + sk) * 2); for (let i = 0; i < V + sk; i++) { for (let k = 0; k < 3; k++) nor16[i * 4 + k] = nor[i * 3 + k] * 32767; uv16[i * 2] = Math.round(pos[i * 3] / S * 65535); uv16[i * 2 + 1] = Math.round(pos[i * 3 + 2] / S * 65535); } // sixteen bits are plenty for these
  xfer.push(pos.buffer, nor16.buffer, uv16.buffer, H.buffer, art.bitmap, art.water.buffer);
  const out = { wet, spots: wetSpots(art.water, art.waterN, S), z, x, y, S, far, n, H, hmin, hmax, lat, relief, reliefN: n * fine, rib: out0.rib, terrain: { position: pos, normal: nor16, uv: uv16 }, bitmap: art.bitmap, water: art.water, waterN: art.waterN };
  out.ms = [t1 - t0, ...(G?.time || [])];
  out.places = (vt.place || []).filter(f => /^(city|town|village|suburb|hamlet|island)$/.test(f.props.class)).map(f => ({ n: f.props['name:en'] || f.props['name:latin'] || f.props.name, c: f.props.class, x: f.geom[0][0] / EXT * S, z: f.geom[0][1] / EXT * S }));
  out.runways = (vt.aeroway || []).filter(f => f.type === 2 && f.props.class === 'runway').flatMap(f => f.geom).map(g => { const n = g.length; return [g[0], g[1], g[n - 2], g[n - 1]].map(v => v / EXT * S); }).filter(r => Math.hypot(r[2] - r[0], r[3] - r[1]) > 40);
  if (!far) out.stations = (vt.poi || []).filter(f => f.type === 1 && f.props.class === 'railway' && f.props.subclass !== 'subway_entrance').map(f => [f.geom[0][0] / EXT * S, f.geom[0][1] / EXT * S, f.props['name:en'] || f.props['name:latin'] || f.props.name || '', f.props.subclass]);
  if (far) return [out, xfer]; const t2 = performance.now(); out.ms.push(Math.round(t2 - t1));

  // roads, bridges, tunnels
  const R = roadGeometry(T, G, terr, (lx, lz) => { let u = 0; for (const [a, b] of [[20, 0], [-20, 0], [0, 20], [0, -20], [14, 14], [-14, 14], [14, -14], [-14, -14]]) { const k = clsOf(lx + a, lz + b); if (k === C.URBAN || k === C.HOUSE) u++; } return u > 2; }, xfer);
  out.feet = new Float32Array(R.feet.flat()); out.road = R.road; out.paths = R.paths; out.pathPts = new Float32Array(R.pathPts); out.pathJ = new Float32Array(R.pathJ); out.pathSig = new Uint8Array(R.pathSig); out.pathTop = new Uint8Array(R.pathTop); out.parked = new Float32Array(R.parked);
  { // Where people walk. A path that runs along a road moves to its kerb, one that crosses a small street is marked as a
    // crossing, and one that would lead over a big road is cut there.
    const pts = [], ix = [], xs = [], road = (x, z, m = .35) => { let b = null; const h = terr(clamp(x, 0, S), clamp(z, 0, S)); R.ix.each(x, z, (s, y, d) => { if (s.rail && d < 2.2 && Math.abs(y - h) < 2) b ||= { s, d, rail: 1, e: 2.2 }; if (s.rail || s.cov || s.rank < 2 || Math.abs(y - h) > 2.2 || d > s.hw + m) return; if (!b || s.rank > b.s.rank) b = { s, d, e: s.hw }; }); return b; };
    for (const { g, w } of G.paint) { let run = []; const flush = () => { while (run.length && run[run.length - 1][2] === 1) run.pop(); while (run.length && run[0][2] === 1) run.shift(); let L = 0; for (let i = 1; i < run.length; i++) L += Math.hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]); if (L > 24) { ix.push(pts.length / 2, run.length, w); for (const p of run) { pts.push(p[0], p[1]); xs.push(p[2]); } } run = []; };
      for (let i = 2; i < g.length; i += 2) { const ax = g[i - 2] * G.U, az = g[i - 1] * G.U, bx = g[i] * G.U, bz = g[i + 1] * G.U, L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / 2.5)); for (let j = i === 2 ? 0 : 1; j <= n; j++) { let x = lerp(ax, bx, j / n), z = lerp(az, bz, j / n); if (x < 0 || z < 0 || x > S || z > S) { flush(); continue; } let r = road(x, z), cross = 0;
        if (r) { const s = r.s, ex = s.bx - s.ax, ez = s.bz - s.az, E = Math.hypot(ex, ez) || 1, along = Math.abs((bx - ax) * ex + (bz - az) * ez) / (L || 1) / E; if (along > .75) { const u = clamp(((x - s.ax) * ex + (z - s.az) * ez) / E / E, 0, 1), cx = s.ax + ex * u, cz = s.az + ez * u, sd = (x - cx) * -ez + (z - cz) * ex < 0 ? -1 : 1, o = s.hw + 1; x = cx - ez / E * sd * o; z = cz + ex / E * sd * o; if (road(x, z)) { flush(); continue; } } else if (s.rank > 4 || r.rail) { flush(); continue; } else cross = 1; }
        run.push([x, z, cross || (road(x, z, 2.2) ? 2 : 0)]); // 2: right beside the kerb, single file
        } }
      flush(); }
    out.walkPts = new Float32Array(pts); out.walkIx = ix; out.walkX = Uint8Array.from(xs);
    // and for every point of every street, whether there is room for a pavement on its left (1) and right (2)
    const P = out.pathPts, side = new Uint8Array(P.length / 3); for (const p of out.paths) { if (!p.town || p.kind > 2 || p.rank < 2 || p.br) continue; const e = p.tight ? p.hw - .3 : p.hw + (p.sw > 2 ? 2.35 : 1); for (let i = 0; i < p.n; i++) { const k = p.o + i, a = (p.o + Math.max(0, i - 1)) * 3, b = (p.o + Math.min(p.n - 1, i + 1)) * 3, dx = P[b] - P[a], dz = P[b + 1] - P[a + 1], l = Math.hypot(dx, dz) || 1; for (const s of [-1, 1]) { const x = P[k * 3] - dz / l * s * e, z = P[k * 3 + 1] + dx / l * s * e; let ok = 1; R.ix.each(x, z, (q, y, d) => { if (Math.abs(y - P[k * 3 + 2]) > 2.2 || q.cov) return; if (q.rail ? d < 2.2 : q.rank > 1 && d < q.hw - (p.tight ? .6 : 0) && Math.hypot(q.ax - P[k * 3], q.az - P[k * 3 + 1]) + Math.hypot(q.bx - P[k * 3], q.bz - P[k * 3 + 1]) > Math.hypot(q.bx - q.ax, q.bz - q.az) + .4) ok = 0; }); if (ok) side[k] |= s < 0 ? 1 : 2; } } } out.pathSide = side; }
  // places for airliners to park: spread over the aprons, clear of their edges
  { const st = []; for (const f of vt.aeroway || []) if (f.type === 3 && f.props.class === 'apron') for (const p of polygons(f.geom)) { const o = p[0], k = 58 / G.U; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (let i = 0; i < o.length; i += 2) { x0 = Math.min(x0, o[i]); x1 = Math.max(x1, o[i]); y0 = Math.min(y0, o[i + 1]); y1 = Math.max(y1, o[i + 1]); } const rot = Math.atan2(o[2] - o[0], o[3] - o[1]) + Math.PI / 2; for (let y = y0 + k / 2; y < y1; y += k) for (let x = x0 + k / 2; x < x1; x += k) { if (x < 0 || y < 0 || x >= EXT || y >= EXT || st.length > 200 || hash(x * .31 + y * .17) > .55) continue; if ([0, 1, 2, 3, 4, 5].every(a => inPoly(o, x + Math.cos(a * 1.047) * 24 / G.U, y + Math.sin(a * 1.047) * 24 / G.U))) st.push(x * G.U, terr(x * G.U, y * G.U), y * G.U, rot); } } out.stands = st; } out.segs = new Float32Array(R.segs.slice(0, R.own)); out.tubes = new Float32Array(R.tubes.flat());
  const W = R.walls;
  out.misc = R.misc.done(xfer);
  out.ms.push(Math.round(performance.now() - t2)); out.building = buildings(T, vt, terr, R.solid, xfer, R.crossings, R.claims, R.segs);
  out.walls = new Float32Array(W.flat());

  out.ms.push(Math.round(performance.now() - t2));
  // names
  const names = [], np = [];
  for (const f of vt.transportation_name || []) {
    const nm = f.props['name:en'] || f.props['name:latin'] || f.props.name || '', ref = f.props.ref || ''; if (!nm && !ref) continue;
    if (f.type !== 2 || f.props.class === 'path') continue;
    const id = names.push([nm, ref]) - 1;
    for (const g of f.geom) for (let i = 0; i + 3 < g.length; i += 2) np.push(g[i] * G.U, g[i + 1] * G.U, g[i + 2] * G.U, g[i + 3] * G.U, id);
  }
  out.names = names; out.nameSegs = new Float32Array(np);
  { // which name belongs to each stretch of road: that of the nearest named line running the same way
    const P = out.pathPts, nm = out.pathNm = new Int16Array(P.length / 3).fill(-1), Q = 32, g = new Map(); for (let k = 0; k < np.length; k += 5) for (let u = Math.floor((Math.min(np[k], np[k + 2]) - 8) / Q); u <= Math.floor((Math.max(np[k], np[k + 2]) + 8) / Q); u++) for (let v = Math.floor((Math.min(np[k + 1], np[k + 3]) - 8) / Q); v <= Math.floor((Math.max(np[k + 1], np[k + 3]) + 8) / Q); v++) { const c = u * 9973 + v; (g.get(c) || g.set(c, []).get(c)).push(k); }
    for (const p of out.paths) if (p.rank > 1 && p.kind < 4) for (let i = 0; i < p.n - 1; i++) { const a = (p.o + i) * 3, dx = P[a + 3] - P[a], dz = P[a + 4] - P[a + 1], l = Math.hypot(dx, dz) || 1, x = P[a] + dx / 2, z = P[a + 1] + dz / 2; let b = -1, bd = 7.5; for (const k of g.get(Math.floor(x / Q) * 9973 + Math.floor(z / Q)) || []) { const ex = np[k + 2] - np[k], ez = np[k + 3] - np[k + 1], L2 = ex * ex + ez * ez || 1, al = Math.abs(dx * ex + dz * ez) / l / Math.sqrt(L2); if (al < .8) continue; const u = clamp(((x - np[k]) * ex + (z - np[k + 1]) * ez) / L2, 0, 1), d = Math.hypot(np[k] + ex * u - x, np[k + 1] + ez * u - z) + (1 - al) * 12; if (d < bd) { bd = d; b = np[k + 4]; } } nm[p.o + i] = b; if (i === p.n - 2) nm[p.o + i + 1] = b; }
    xfer.push(nm.buffer); }

  // trees, grouped in 4x4 chunks
  const mouths = []; for (const l of G.near) if (l.br === 2) for (let i = 1; i < l.n.length; i++) { const a = l.n[i - 1], b = l.n[i], x = (G.nx[a] + G.nx[b]) / 2, z = (G.nz[a] + G.nz[b]) / 2; if (terr(clamp(x, 0, S), clamp(z, 0, S)) - (G.nh[a] + G.nh[b]) / 2 < 9) mouths.push([x, z, l.hw + 9]); }
  const under = new Map(); for (const l of G.near) if (l.br === 1) for (let i = 1; i < l.n.length; i++) { const a = l.n[i - 1], b = l.n[i], x = (G.nx[a] + G.nx[b]) / 2, z = (G.nz[a] + G.nz[b]) / 2, k = Math.floor(x / 20) * 9973 + Math.floor(z / 20); (under.get(k) || under.set(k, []).get(k)).push([x, z, l.hw + 6.5, (G.nh[a] + G.nh[b]) / 2]); }
  const roofed = (x, z, y) => { const u = Math.floor(x / 20), v = Math.floor(z / 20); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const d of under.get((u + a) * 9973 + v + b) || []) if (d[3] - y < 15 && Math.hypot(x - d[0], z - d[1]) < d[2]) return true; return false; }; // no trees up through a low bridge
  const CH = 4, bins = Array.from({ length: CH * CH }, () => []), gap = 8.5, gn = Math.floor(S / gap), g2 = S / gn;
  const lush = clamp((biome.mean[1] - Math.max(biome.mean[0], biome.mean[2] * .9)) / 14 + .35, 0, 1);
  const P = []; P[C.WOOD] = .62; P[C.GRASS] = .035 * lush + .004; P[C.PARK] = .11; P[C.URBAN] = .045 * (.3 + lush); P[C.FARM] = .003; P[C.SCRUB] = .07; P[C.BARE] = .02 * lush; P[C.WET] = .05;
  const tl = 3900 - Math.abs(lat) * 38 - Math.max(0, Math.abs(lat) - 40) * 26; // rough tree line
  for (let j = 0; j < gn; j++) for (let i = 0; i < gn; i++) {
    const h1 = hash(i * 1.31 + j * 57.7 + x * 3.1 + y * 7.7), h2 = hash(h1 * 913 + 3), h3 = hash(h2 * 713 + 5), h4 = hash(h3 * 517 + 9), tx = (i + h1) * g2, tz = (j + h2) * g2, k = clsOf(tx, tz);
    let p = P[k]; if (!p || h3 > p) continue;
    const u = tx / c | 0, v = tz / c | 0, o = v * (n + 1) + u; if (nor[o * 3 + 1] < .72) continue;
    if (mouths.some(m => Math.hypot(tx - m[0], tz - m[1]) < m[2])) continue; const ty = terr(tx, tz); if (roofed(tx, tz, ty) || R.feet.some(f => Math.hypot(tx - f[0], tz - f[1]) < f[2])) continue; { const q = art.waterN, w = (a, b) => art.water[clamp((tz + b) / S * q | 0, 0, q - 1) * q + clamp((tx + a) / S * q | 0, 0, q - 1)] > 170; if (w(0, 0) || w(2.5, 0) || w(-2.5, 0) || w(0, 2.5) || w(0, -2.5)) continue; } /* nor in the water */ { let bad = false; R.ix.each(tx, tz, (s, y, d) => { if (!s.cov && s.rank && d < s.hw + (s.rank > 5 ? 2.2 : 1.2) && ty < y + 2.5 && ty + 9 > y) bad = true; }); if (bad) continue; } // the painted map is coarse: no trunk in or against a carriageway
    if (ty > tl + h4 * 200 && k !== C.WOOD) continue;
    const con = Math.abs(lat) > 57 ? .85 : clamp((ty - (1500 - Math.abs(lat) * 18)) / 500, .12, .95);
    const type = Math.abs(lat) < 27 && k !== C.WOOD ? (h4 < .6 ? 2 : 0) : Math.abs(lat) < 23 ? 0 : h4 < con ? 1 : 0;
    bins[Math.min(CH - 1, tz / S * CH | 0) * CH + Math.min(CH - 1, tx / S * CH | 0)].push(tx, ty - .15, tz, (k === C.SCRUB ? .3 : .7) + h4 * .6, type, h1);
  }
  out.trees = bins.map(b => { const f = new Float32Array(b); xfer.push(f.buffer); return f; });
  const tc = []; for (const b of bins) for (let i = 0; i < b.length; i += 6) if (b[i + 3] > .6) tc.push(b[i], b[i + 2], b[i + 1], .22 + b[i + 3] * .18);
  out.treeCol = new Float32Array(tc); xfer.push(out.treeCol.buffer);
  const lb = (a, n, ix, m) => i => { const o = i * n, x0 = a[o], z0 = a[o + 1], x1 = a[o + ix], z1 = a[o + ix + 1], e = m(o); return [Math.min(x0, x1) - e, Math.min(z0, z1) - e, Math.max(x0, x1) + e, Math.max(z0, z1) + e]; };
  out.cell = CELL;
  out.segGrid = gridIndex(S, out.segs.length / 10, lb(out.segs, 10, 3, o => out.segs[o + 6] + (out.segs[o + 7] % 1 === .5 ? 2.9 : 1.7)), xfer);
  out.wallGrid = gridIndex(S, out.walls.length / 6, lb(out.walls, 6, 2, () => 3), xfer);
  out.nameGrid = gridIndex(S, out.nameSegs.length / 5, lb(out.nameSegs, 5, 2, () => 14), xfer);
  out.treeGrid = gridIndex(S, tc.length / 4, i => [tc[i * 4] - 3, tc[i * 4 + 1] - 3, tc[i * 4] + 3, tc[i * 4 + 1] + 3], xfer);
  out.cls = cls; out.clsN = clsN;
  xfer.push(out.pathJ.buffer, out.pathSig.buffer, out.pathTop.buffer, out.parked.buffer, out.walkPts.buffer, out.walkX.buffer, out.pathSide.buffer, out.pathPts.buffer, out.segs.buffer, out.tubes.buffer, out.walls.buffer, out.nameSegs.buffer, cls.buffer);
  return [out, xfer];
}

// Average natural land colour around a place, ignoring sea pixels
async function biomeAt(z, x, y) {
  const s = 2 ** (z - 6) , N = 6, col = [], mean = [0, 0, 0];
  const at = async (gx, gy) => {
    let r = [0, 0, 0], w = 0;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const X = Math.floor(gx) + i, Y = Math.floor(gy) + j, tx = Math.floor(X / 256), ty = Math.floor(Y / 256), d = await biomeTile(tx, ty).catch(() => null); if (!d) continue;
      const o = ((Y - ty * 256) * 256 + X - tx * 256) * 4, R = d[o], G = d[o + 1], B = d[o + 2]; if (B > R + 4 && B > G - 2) continue;
      const k = Math.exp(-((X + .5 - gx) ** 2 + (Y + .5 - gy) ** 2) / 2.5); r[0] += R * k; r[1] += G * k; r[2] += B * k; w += k;
    }
    return w > .01 ? r.map(v => v / w) : [176, 186, 150];
  };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const c = await at((x + (i - .5) / (N - 2)) / s * 256, (y + (j - .5) / (N - 2)) / s * 256); col.push(c); for (let k = 0; k < 3; k++) mean[k] += c[k] / N / N; }
  return { N, col, mean };
}

onmessage = async e => {
  const m = e.data;
  if (m.init) { vectorURL = m.init; return; } if (m.forget) { cache.clear(); nets.clear(); return; }
  try { const [out, xfer] = await buildTile(m); postMessage({ id: m.id, ok: 1, tile: out }, [...new Set(xfer)]); }
  catch (err) { postMessage({ id: m.id, ok: 0, error: String(err && err.stack || err) }); }
};
