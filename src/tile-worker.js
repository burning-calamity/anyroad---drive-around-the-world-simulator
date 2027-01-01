// Turns one map tile into render- and physics-ready geometry.
// All output positions are metres relative to the tile's north-west corner: +x east, +z south, +y up.
import { decodeTile, polygons, ringArea } from './mvt.js';
import { town, styleOf } from './buildings.js';
import { paintGround, C } from './paint.js';
import { lotsOf, lots } from './lots.js';
import { walks } from './walks.js';
import { fences } from './fences.js';
import { flora } from './flora.js';
import { roofReader, spotLots, baysIn } from './aerial.js';
import { works, hueMap } from './works.js';
import { brooks } from './brooks.js';
import { makeNet, buildRoadGraph, metroEnds } from './roadnet.js';
import { underground, dig } from './metro.js';
import { bridges, tallThings } from './bridge.js';
import { driveLeft } from './lanes.js';
import { mountains } from './mountain.js';
import { groundOf, housesOf, inJapan } from './japan.js';
import { addHomes } from './homes.js';
import { dirs, half4, squares } from './pack.js';
import { carParks, platforms, airfield } from './yards.js';
import { roadIndex, flank, headroom, tube, mouth, ROOF, RAIL_ROOF } from './tunnel.js';

const EXT = 4096, CLIP = 64;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const sstep = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };
const lerp = (a, b, t) => a + (b - a) * t;
const hash = n => { n = Math.sin(n * 127.1 + 311.7) * 43758.5453; return n - Math.floor(n); };

// ---------------------------------------------------------------- fetching
let vectorURL = '';
const cache = new Map();
function cached(key, make, max = 40) {
  let p = cache.get(key);
  if (p) { cache.delete(key); cache.set(key, p); return p; }
  p = make(); cache.set(key, p);
  p.catch(() => cache.delete(key));
  if (cache.size > max) cache.delete(cache.keys().next().value);
  return p;
}
// What is read is kept for the tiles next door, but not for ever: all builders of a page share four gigabytes. When a builder has nothing
// to do it lets go of the oldest, by weight. A bridge or tunnel leads from one tile into the next and is known to both, so whatever
// leads into a tile that goes has to go as well: otherwise no tile would ever leave the memory
let busy = 0; function tidy() {
  const thin = (map, least, most, ok, drop) => { let n = 0, big = 0; for (const [k, p] of map) if (ok(k)) { n++; big += p.big || 0; } for (const [k, p] of [...map]) { if (n <= least || big < most) break; if (!ok(k)) continue; drop(k, p); n--; big -= p.big || 0; } };
  thin(nets, 16, 24, () => true, (k, p) => { nets.delete(k); if (p.net) for (const q of nets.values()) if (q.net) for (const [c, ch] of q.net.chains) if (ch.nets.has(p.net)) q.net.chains.delete(c); });
  thin(cache, 16, 16, k => k[0] === 'v', k => cache.delete(k));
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
const vtile = (z, x, y) => { const p = cached(`v${z}/${x}/${y}`, () => readTile(z, x, y)); if (p.big === undefined) { p.big = 0; p.then(t => { p.big = ((t.building?.length || 0) * 2 + (t.transportation?.length || 0) * 3) / 1e4; }, () => {}); } return p; };
const readTile = async (z, x, y) => {
  if (y < 0 || y >= 2 ** z) return {};
  const r = await get(vectorURL.replace('{z}', z).replace('{x}', wrapX(z, x)).replace('{y}', y));
  if (!r) return {};
  const b = new Uint8Array(await r.arrayBuffer());
  return b.length ? decodeTile(b, WANT) : {};
};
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
  if (y < 0 || y >= 2 ** z) return h; const own = await groundOf(z, wrapX(z, x), y, pixels); if (own) return own;
  const d = await pixels(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${wrapX(z, x)}/${y}.png`);
  if (d) for (let i = 0, j = 0; i < 65536; i++, j += 4) h[i] = d[j] * 256 + d[j + 1] + d[j + 2] / 256 - 32768;
  const px = 40075016 / 2 ** z / 256 * Math.cos(Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + .5) / 2 ** z)))), lim = Math.max(45, 3.1 * px), ring = []; for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) if (Math.max(Math.abs(a), Math.abs(b)) === 2) ring.push(a * 256 + b);
  if (d) for (let pass = 0; pass < 2; pass++) for (let j = 2; j < 254; j++) for (let i = 2; i < 254; i++) { const o = j * 256 + i, v = h[o]; if (v - (h[o - 2] + h[o + 2] + h[o - 512] + h[o + 512]) / 4 < lim * .7) continue; const m = ring.map(k => h[o + k]).sort((a, b) => a - b)[8]; if (v - m > lim) h[o] = m; }
  return h;
});
// The same heights as radar saw them, with the tops of viaducts and roofs still in: where these stand above the ground is how high a bridge really is
const radarTile = (z, x, y) => cached(`r${z}/${x}/${y}`, async () => { const h = new Float32Array(65536); if (y < 0 || y >= 2 ** z) return h; const d = await pixels(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${wrapX(z, x)}/${y}.png`); if (d) for (let i = 0, j = 0; i < 65536; i++, j += 4) h[i] = d[j] * 256 + d[j + 1] + d[j + 2] / 256 - 32768; return h; });
const biomeTile = (x, y) => cached(`n${x}/${y}`, () => pixels(`https://tiles.openfreemap.org/natural_earth/ne2sr/6/${wrapX(6, x)}/${clamp(y, 0, 63)}.png`));

// ---------------------------------------------------------------- elevation
// Blurred block of elevation pixels, identical whatever window it is asked for.
async function demPatch(z, x0, y0, w, h, sigma, from = demTile) {
  const R = 4, W = w + 2 * R, H = h + 2 * R, X0 = x0 - R, Y0 = y0 - R, raw = new Float32Array(W * H), jobs = [];
  for (let ty = Math.floor(Y0 / 256); ty <= Math.floor((Y0 + H - 1) / 256); ty++)
    for (let tx = Math.floor(X0 / 256); tx <= Math.floor((X0 + W - 1) / 256); tx++)
      jobs.push(from(z, tx, ty).then(d => {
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

// An airfield is graded: within its fence only the long swells of the land remain
function level(p, vt, S, gx0, gy0, px) {
  const k = S / EXT / px, areas = [], ways = []; for (const f of vt.aeroway || []) { if (f.type === 3 && /aerodrome|apron|runway|taxiway/.test(f.props.class)) for (const q of polygons(f.geom)) areas.push(q[0]); if (f.type === 2 && /runway|taxiway/.test(f.props.class)) for (const g of f.geom) ways.push(g); } if (!ways.length) return; const { w, h, d } = p, M = new Float32Array(w * h); let any = false;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const u = clamp((x + p.x0 + .5 - gx0) / k, -60, EXT + 60), v = clamp((y + p.y0 + .5 - gy0) / k, -60, EXT + 60); let m = areas.some(r => inPoly(r, u, v)); if (!m) for (const g of ways) { for (let i = 2; i < g.length && !m; i += 2) { const ex = g[i] - g[i - 2], ey = g[i + 1] - g[i - 1], t = clamp(((u - g[i - 2]) * ex + (v - g[i - 1]) * ey) / (ex * ex + ey * ey || 1), 0, 1); if (Math.hypot(g[i - 2] + ex * t - u, g[i - 1] + ey * t - v) * k < 45 / px) m = true; } if (m) break; } if (m) { M[y * w + x] = 1; any = true; } } if (!any) return;
  let A = d.slice(), B = new Float32Array(w * h); const R = Math.max(2, Math.round(42 / px)); for (let it = 0; it < 3; it++) { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let i = Math.max(0, x - R); i <= Math.min(w - 1, x + R); i++) { s += A[y * w + i]; n++; } B[y * w + x] = s / n; } for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let j = Math.max(0, y - R); j <= Math.min(h - 1, y + R); j++) { s += B[j * w + x]; n++; } A[y * w + x] = s / n; } }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const u = x + i, v = y + j; if (u < 0 || v < 0 || u >= w || v >= h) continue; s += M[v * w + u]; n++; } const o = y * w + x; if (s) d[o] = lerp(d[o], A[o], s / n); }
}
// Radar sees the top of a viaduct, not the ground under it. Along every long bridge the ground is drawn straight from one
// side to the other, unless it already lies lower.
function unbridge(p, vt, S, gx0, gy0, px) {
  const D = p.d, src = D.slice(), at = (x, y) => { x = clamp(x, 0, p.w - 1.001); y = clamp(y, 0, p.h - 1.001); const i = x | 0, j = y | 0, a = x - i, b = y - j, o = j * p.w + i; return lerp(lerp(src[o], src[o + 1], a), lerp(src[o + p.w], src[o + p.w + 1], a), b); }, k = S / EXT / px, R = 62 / px, W = 30 / px;
  for (const f of vt.transportation || []) if (f.type === 2 && f.props.brunnel === 'bridge' && /^(motorway|trunk|primary|secondary|tertiary|rail)/.test(f.props.class)) for (const g of f.geom) { let L = 0; for (let i = 2; i < g.length; i += 2) L += Math.hypot(g[i] - g[i - 2], g[i + 1] - g[i - 1]); if (L * S / EXT < 60) continue;
    for (let i = 2; i < g.length; i += 2) { const ax = g[i - 2] * k + gx0 - .5 - p.x0, ay = g[i - 1] * k + gy0 - .5 - p.y0, ex = (g[i] - g[i - 2]) * k, ey = (g[i + 1] - g[i - 1]) * k, l = Math.hypot(ex, ey); if (l < .01) continue; const nx = -ey / l, ny = ex / l; for (let y = Math.max(0, Math.floor(Math.min(ay, ay + ey) - W)); y <= Math.min(p.h - 1, Math.ceil(Math.max(ay, ay + ey) + W)); y++) for (let x = Math.max(0, Math.floor(Math.min(ax, ax + ex) - W)); x <= Math.min(p.w - 1, Math.ceil(Math.max(ax, ax + ex) + W)); x++) { const t = clamp(((x - ax) * ex + (y - ay) * ey) / (l * l), 0, 1), qx = ax + ex * t, qy = ay + ey * t, d = Math.hypot(x - qx, y - qy); if (d > W) continue; const s = (x - qx) * nx + (y - qy) * ny, want = lerp(at(qx - nx * R, qy - ny * R), at(qx + nx * R, qy + ny * R), (s + R) / (2 * R)) + 1.2, o = y * p.w + x; if (src[o] > want + 1.5) D[o] = Math.min(D[o], lerp(want, src[o], sstep(W * .7, W, d))); } } }
}

// ---------------------------------------------------------------- road nets
// Everything needed to sample one close-up tile, kept around because its neighbours need its roads too
let netM = 0; const nets = new Map();
async function nearTile(z, x, y, M) {
  const S = M / 2 ** z, dz = 13, px = M / (2 ** dz * 256), sigma = clamp(11 / px, .55, 1.6), w = 256 / 2 ** (z - dz), gx0 = x * w, gy0 = y * w, pad = Math.ceil(100 / px) + 4;
  const [vt, patch] = await Promise.all([(async () => { const la = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + .5) / 2 ** z))) * 180 / Math.PI, lo = (wrapX(z, x) + .5) / 2 ** z * 360 - 180, map = vtile(z, x, y), more = inJapan(la, lo) ? housesOf(wrapX(z, x), y, S, map.then(v => v.building || []), get) : null, v = await map, building = more ? await more : addHomes(v, S, la, lo, x, y); return building === v.building ? v : { ...v, building }; })(), demPatch(dz, gx0 - pad, gy0 - pad, w + 2 * pad, w + 2 * pad, sigma)]), spans = (vt.transportation || []).some(f => f.type === 2 && f.props.brunnel === 'bridge' && /^(motorway|trunk|primary|rail)$/.test(f.props.class)), jp = inJapan(Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + .5) / 2 ** z))) * 180 / Math.PI, (wrapX(z, x) + .5) / 2 ** z * 360 - 180), radar = !spans ? null : jp ? await demPatch(dz, gx0 - pad, gy0 - pad, w + 2 * pad, w + 2 * pad, .8, radarTile).catch(() => null) : { ...patch, d: patch.d.slice() }, hasOcean = (vt.water || []).some(f => f.props.class === 'ocean'), fix = h => hasOcean && h < .6 && h > -400 ? .6 : h; unbridge(patch, vt, S, gx0, gy0, px); level(patch, vt, S, gx0, gy0, px);
  const T = { z, x, y, S, vt, hasOcean, lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + .5) / 2 ** z))) * 180 / Math.PI, lon: (x + .5) / 2 ** z * 360 - 180, demAt: (lx, lz) => fix(bspline(patch, gx0 + lx / px - .5, gy0 + lz / px - .5)) }; T.radar = radar ? (lx, lz) => bspline(radar, gx0 + lx / px - .5, gy0 + lz / px - .5) : null; T.pyr = pyramidsNear(T);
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
  p = nearTile(z, x, y, M).then(T => { const n = makeNet(T, T.vt); n.T = T; n.tall = tallThings(T, polygons); p.big = n.nx.length / 1e4; p.net = n; return n; }); nets.set(k, p); p.catch(() => nets.delete(k)); if (nets.size > 50) nets.delete(nets.keys().next().value); return p;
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
  constructor(T, size = 12288) { this.T = T; this.a = new T(size); this.n = 0; }
  grow(k) { let l = this.a.length * 2; while (l < this.n + k) l *= 2; const b = new this.T(l); b.set(this.a); this.a = b; }
  push(...v) { if (this.n + v.length > this.a.length) this.grow(v.length); for (let i = 0; i < v.length; i++) this.a[this.n++] = v[i]; }
  tri(a, b, c) { const n = this.n; if (n + 3 > this.a.length) this.grow(3); const A = this.a; A[n] = a; A[n + 1] = b; A[n + 2] = c; this.n = n + 3; }
  set4(a, b, c, d) { const n = this.n; if (n + 4 > this.a.length) this.grow(4); const A = this.a; A[n] = a || 0; A[n + 1] = b || 0; A[n + 2] = c || 0; A[n + 3] = d || 0; this.n = n + 4; }
  four(s) { const n = this.n; if (n + 4 > this.a.length) this.grow(4); const A = this.a; A[n] = s[0] || 0; A[n + 1] = s[1] || 0; A[n + 2] = s[2] || 0; A[n + 3] = s[3] || 0; this.n = n + 4; }
  view() { return this.a.subarray(0, this.n); }
  done() { const r = this.n > this.a.length * .7 ? this.view() : this.a.slice(0, this.n); this.a = null; return r; }
}
const last = {}; // how many corners and triangles the last tile had: the next one begins with about as much room, and seldom has to grow
class Mesh {
  constructor(extra = {}) { this.keys = Object.keys(extra); this.kind = this.keys.join() + extra.color; const [v, t] = last[this.kind] || [4096, 4096]; this.p = new Buf(Float32Array, v * 3); this.n = new Buf(Float32Array, v * 3); this.i = new Buf(Uint32Array, t); this.x = {}; for (const k of this.keys) this.x[k] = new Buf(Float32Array, v * extra[k]); this.size = extra; this.count = 0; this.c = this.x.color || null; this.c3 = extra.color === 3; this.r = this.x.aR || null; this.j = this.x.aJ || null; this.b = this.x.aB || null; }
  v(x, y, z, a, b, c, ex) { this.p.tri(x, y, z); this.n.tri(a, b, c); if (ex) { if (this.c) this.c3 ? this.c.tri(ex.color[0], ex.color[1], ex.color[2]) : this.c.four(ex.color); if (this.r) { this.r.four(ex.aR); this.j.four(ex.aJ); } if (this.b) this.b.four(ex.aB); } return this.count++; }
  vc(q, a, b, c, col) { this.p.tri(q[0], q[1], q[2]); this.n.tri(a, b, c); if (this.c3) this.c.tri(col[0], col[1], col[2]); else this.c.four(col); this.count++; }
  quad(a, b, c, d, col) { // positions as [x,y,z]
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; const l = Math.hypot(x, y, z); if (l > 1e-9) { x /= l; y /= l; z /= l; } else { x = z = 0; y = 1; } // never a normal of no length: it would leave a black hole in reflections
    const o = this.count; this.vc(a, x, y, z, col); this.vc(b, x, y, z, col); this.vc(c, x, y, z, col); this.vc(d, x, y, z, col);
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
  done(xfer, S, homes) { // S: width of the tile, when it is to be divided into squares
    if (!this.count) return null; if (S) last[this.kind] = [Math.ceil(this.count * 1.15), Math.ceil(this.i.n * 1.15)];
    const o = { position: this.p.done(), normal: dirs(this.n.view(), this.size.aR ? Int16Array : Int8Array), index: this.i.done(), extra: {} }; this.n = null; // a wet road mirrors the sky: its slope needs the finer steps
    for (const k in this.x) { const B = this.x[k], n = this.size[k], half = k === 'color' || k === 'aJ'; o.extra[k] = { a: half ? half4(B.view(), n) : B.done(), n: half ? 4 : n, half }; xfer.push(o.extra[k].a.buffer); }
    if (S) o.sq = squares(o.position, o.index, S, homes); xfer.push(o.position.buffer, o.normal.buffer, o.index.buffer);
    return o;
  }
}

// Surfaces: 0 dark asphalt, 1 old grey asphalt with sealed cracks, 2 concrete slabs, 3 setts, 4 brick
function surface(T, l) {
  const { lat, lon } = T, r = k => hash(Math.floor(T.x / 24) * 3.7 + Math.floor(T.y / 24) * 9.1 + k * 17.3), us = lat > 24 && lat < 60 && lon > -170 && lon < -52, eu = lat > 36 && lat < 61 && lon > -11 && lon < 31;
  if (l.rank > 6) return r(1) > (us ? .5 : eu ? .78 : .84) && !l.ramp ? 2 : r(2) > .62 ? 1 : 0; if (l.rank < 4 && l.rank > 1 && eu) { if (lat > 50.7 && lat < 53.6 && lon > 3.2 && lon < 7.3) return 4; if (l.tight && r(3) > .25) return 3; } return r(10 + l.rank) > .55 ? 1 : 0;
}
// What holds the ground beside a raised or sunken road: 0 squared stone, 1 stones set on their corners, 2 concrete cast in forms, 3 stone baskets, 4 brick
const FACE = { jp: [.2, .40, .36, .04, 0], cn: [.3, .2, .45, .05, 0], us: [.12, 0, .62, .16, .10], uk: [.36, 0, .22, .08, .34], fr: [.5, 0, .32, .12, .06], med: [.52, 0, .28, .20, 0], nord: [.40, 0, .36, .24, 0], eu: [.42, 0, .32, .16, .10], au: [.2, 0, .5, .2, .1] };
function facing(T, l) { let q = hash(T.x * 3.3 + T.y * 7.9 + l.li * 1.7 + l.rank * 5.1); const w = FACE[T.region0] || [.4, 0, .45, .1, .05]; for (let i = 0; i < 5; i++) if ((q -= w[i]) < 0) return .04 + i * .1; return .04; }
function roadGeometry(T, G, terr, clsAt, xfer) {
  const { S } = T, { nx, nz, nh, adj, covered } = G;
  const road = new Mesh({ aR: 4, aJ: 4 }), misc = new Mesh({ color: 4 }); // the fourth number of a colour says what it is made of: 0 concrete, 1 painted steel, 2 masonry, 3 bare metal, 4 cast iron, 5 enamel
  const segs = [], pathPts = [], paths = [], walls = [], sides = [], lamps = [], poles = [], wires = [], pathTop = [], ix = G.ix, mouths = [], tubes = [], gates = [], outside = new Set(); for (const l of G.near) if (l.br !== 2 && !l.tram) for (const id of [l.n[0], l.n[l.n.length - 1]]) outside.add(id);
  // the top of a tunnel just below this spot, and how much room there is under whatever passes above it
  const tubeTop = (x, z, h, tx = 0, tz = 0) => { let t = -1e9; ix.each(x, z, (s, y, d) => { if (y + 4 > h || d > s.hw + 2 || s.rank === 1) return; if (s.cov) t = Math.max(t, Math.min(h - .6, y + (s.rail ? RAIL_ROOF : ROOF) + .25)); else if (d < s.hw + 1.4 && Math.abs(s.ex * tz - s.ez * tx) > .34 * Math.sqrt(s.L2)) t = Math.max(t, Math.min(h - .5, y + (s.rail ? 5.3 : 4.6))); /* open track or road that crosses below: the wall of the street above may not come down across it */ }); return t; }, room = (x, z, h) => { let g = 99; ix.each(x, z, (s, y, d) => { if (!s.rail && !s.cov && d < s.hw + 1.2 && y > h + 3) g = Math.min(g, y - h); }); return g; };
  const CON = [.62, .61, .58], DARK = [.3, .3, .31], LAMP = [3.2, 2.7, 1.7], RAIL = [.52, .54, .55, 3];
  // is there a road or track lower than h under this spot, or anything between two heights beside it?
  const blocked = (x, z, h, r) => { let hit = false; ix.each(x, z, (s, y, d) => { if (y < h && d < s.hw + r && !(s.cov && y < terr(clamp(x, 0, S), clamp(z, 0, S)) - 9)) hit = true; }); return hit; }, clearSpot = (x, z, h, tall, r) => { let ok = true; ix.each(x, z, (s, y, d) => { if (!s.cov && y > h - 2.6 && y < h + tall && d < s.hw + r) ok = false; }); return ok; };
  const big = bridges({ blocked, S, x: T.x, y: T.y, lat: T.lat, lon: T.lon, terr, quads: misc }, G, (a, b, r, c) => misc.beam(a, b, r, c), (a, b, r, c, n) => misc.rod(a, b, r, c, n)); walls.push(...big.solids);
  const grid = new Map(), K0 = 20; for (const l of G.near) if (l.rank > 1 && l.kind < 4) for (let i = 1; i < l.n.length; i++) { const a = l.n[i - 1], b = l.n[i], m = l.hw; for (let u = Math.floor((Math.min(nx[a], nx[b]) - m) / K0); u <= Math.floor((Math.max(nx[a], nx[b]) + m) / K0); u++) for (let v = Math.floor((Math.min(nz[a], nz[b]) - m) / K0); v <= Math.floor((Math.max(nz[a], nz[b]) + m) / K0); v++) { const k = u * 9973 + v; (grid.get(k) || grid.set(k, []).get(k)).push([a, b, l]); } }
  const over = (x, z, h, me, spare = -.1) => { for (const [a, b, l] of grid.get(Math.floor(x / K0) * 9973 + Math.floor(z / K0)) || []) { if (l === me) continue; const ex = nx[b] - nx[a], ez = nz[b] - nz[a], t = clamp(((x - nx[a]) * ex + (z - nz[a]) * ez) / (ex * ex + ez * ez || 1), 0, 1); if (Math.hypot(nx[a] + ex * t - x, nz[a] + ez * t - z) < l.hw + spare && Math.abs(lerp(nh[a], nh[b], t) - h) < 1.4) return true; } return false; };
  // 1 where another road at this level lies over the edge of road me on side s: a slip road joining or leaving. The same road carrying on does not count
  const opens = (q, s, me) => { const x = q.x + q.sx * s * (me.hw - .15), z = q.z + q.sz * s * (me.hw - .15); for (const [a, b, l] of grid.get(Math.floor(x / K0) * 9973 + Math.floor(z / K0)) || []) { if (l === me || l.kind === 3) continue; const ex = nx[b] - nx[a], ez = nz[b] - nz[a], L2 = ex * ex + ez * ez || 1, d = (X, Z) => { const t = clamp(((X - nx[a]) * ex + (Z - nz[a]) * ez) / L2, 0, 1); return [Math.hypot(nx[a] + ex * t - X, nz[a] + ez * t - Z), t]; }, [e, t] = d(x, z); if (e < l.hw - .1 && Math.abs(lerp(nh[a], nh[b], t) - q.h) < 1.4 && d(q.x, q.z)[0] > 1.5) return 1; } return 0; };
  // junctions of main streets in towns get traffic lights; those close together share one phase
  const pathJ = [], pathSig = [], parked = [], parkedAt = [], sig = new Map(), left = driveLeft(T.lat, T.lon), seenN = new Set(), lit = [];
  for (const l of G.near) if (l.rank > 3 && l.kind < 3) for (const id of l.n) { if (seenN.has(id)) continue; seenN.add(id); const a = adj[id]; if (a.length < 6 || covered[id]) continue; let big = 0, best = null; for (let j = 0; j < a.length; j += 2) if (a[j + 1] >= 4) { big++; const x = nx[a[j]] - nx[id], z = nz[a[j]] - nz[id], L = Math.hypot(x, z) || 1, w = a[j + 1] + Math.abs(x / L) * .1; if (!best || w > best.w) best = { w, ux: x / L, uz: z / L, top: a[j + 1] }; } if (big < 3 || best.top < 5 || best.top > 7 || !clsAt(clamp(nx[id], 0, S), clamp(nz[id], 0, S))) continue; lit.push({ id, x: nx[id], z: nz[id], ...best }); }
  for (const p of lit) { let r = p; for (const q of lit) if (Math.hypot(q.x - p.x, q.z - p.z) < 42 && q.x * 7 + q.z < r.x * 7 + r.z) r = q; p.ph = Math.floor(hash(Math.round((T.x * S + r.x) / 9) * .37 + Math.round((T.y * S + r.z) / 9) * .71) * 26); p.ux = r.ux; p.uz = r.uz; sig.set(p.id, p); }
  // What holds a deck up at point b. Straight down where there is room; else one column out of the way of whatever runs below, with a
  // head across the full width; else a frame whose legs stand on either side of it, which may carry the deck next door as well
  // How far such a frame may reach out: a beam sticking out far beyond the deck looks as if it belonged to something else. reach is null
  // while there may still be a better place for a pier a little further on; test: only say how far it would have to reach here
  const frames = [], WX = T.x * S, WZ = T.y * S, hold = (b, hw, rl, reach = null, test = false) => {
    const g = terr(b.x, b.z), tall = b.h - g, L = Math.hypot(b.sx, b.sz) || 1, sx = b.sx / L, sz = b.sz / L, at = c => [b.x + sx * c, b.z + sz * c], clear = (c, r) => { const [x, z] = at(c); let ok = true; ix.each(x, z, (s, y, d) => { if (y < b.h - 1.6 && d < s.hw + r && !(s.cov && y < g - 8)) ok = false; }); return ok; };
    const foot = (c, u, v, y) => [[-u, -v], [u, -v], [u, v], [-u, v]].map(([e, f]) => { const [x, z] = at(c + e); return [x + b.tx * f, y, z + b.tz * f]; }), gr = c => { const [x, z] = at(c); return terr(clamp(x, 0, S), clamp(z, 0, S)); }, head = (c0, c1) => misc.frustum(foot((c0 + c1) / 2, (c1 - c0) / 2 * .62, .85, b.h - 3), foot((c0 + c1) / 2, (c1 - c0) / 2, 1, b.h - 1.3), CON);
    for (const f of frames) if (Math.abs(f.h - b.h) < 1.3) { const ex = f.x1 - f.x0, ez = f.z1 - f.z0, q = clamp(((b.x - f.x0) * ex + (b.z - f.z0) * ez) / (ex * ex + ez * ez || 1), 0, 1); if (Math.hypot(f.x0 + ex * q - b.x, f.z0 + ez * q - b.z) < 11) return test ? 0 : true; } // the frame of the deck alongside reaches under this one
    if (!test && hold.big && tall > 8.5 && hw > 4 && clear(0, hw * .48 + .5)) { // a broad pier of two walls that opens out under the girders, darker at the foot
      const w = hw * .47, y1 = b.h - 5.6, mid = g + tall * .36, D = [.50, .485, .44]; for (const s of [-1, 1]) { const c = s * w * .53, h = w * .46; misc.frustum(foot(c, h * 1.05, 1.55, g - 3), foot(c, h * 1.02, 1.48, mid), D); misc.frustum(foot(c, h, 1.45, mid), foot(c, h * .97, 1.35, y1), CON); } misc.frustum(foot(0, w * .3, 1.15, g - 3), foot(0, w * .3, 1.1, y1), D); misc.frustum(foot(0, w, 1.38, y1), foot(0, hw * .92, 1.45, b.h - 3.95), CON); misc.frustum(foot(0, hw * .94, 1.5, b.h - 3.95), foot(0, hw * .94, 1.5, b.h - 3.55), CON); for (const c of [-hw * .52, hw * .52]) misc.frustum(foot(c, .55, .7, b.h - 3.56), foot(c, .55, .7, b.h - 3.3), DARK); const p = at(-w), q = at(w); walls.push([p[0], p[1], q[0], q[1], g - 1, g + 6]); return true; }
    const two = hw > 4 && tall < 26, base = two ? [-hw * .5, hw * .5] : [0];
    if (!test && base.every(c => clear(c, 1.3))) { head(-hw - .1, hw + .1); for (const c of base) { big.posts.push(at(c)); const u = rl ? 1.15 : tall < 26 ? .75 : hw * .42; if (rl) misc.frustum(foot(c, 2, 1.9, g - 3), foot(c, 1.9, 1.8, g + .7), CON); misc.frustum(foot(c, u * 1.15, .9, g - 3), foot(c, u, .7, b.h - (two ? 1.9 : 2.7)), CON); } return true; }
    if (!test) for (let k = 0; k <= hw - .8; k += .6) for (const c of k ? [-k, k] : [0]) if (clear(c, 1.35)) { const y = gr(c); big.posts.push(at(c)); head(-hw - .1, hw + .1); misc.frustum(foot(c, 1.25, 1.2, y - 3), foot(c, 1, 1, b.h - 2.6), CON); return true; }
    if (reach === null && !test) return false; const side = s => { for (let o = hw + 1.2; o < hw + 14; o += .8) if (clear(s * o, 1.35)) return s * o; return null; }, l = side(-1), q = side(1), far = l === null && q === null ? 99 : l === null || q === null ? Math.abs(l ?? q) - hw + 4 : Math.max(-l, q) - hw; if (test) return far; if (far > reach) return false;
    const c0 = l === null ? -hw - .2 : l - .9, c1 = q === null ? hw + .2 : q + .9; misc.frustum(foot((c0 + c1) / 2, (c1 - c0) / 2, .95, b.h - 3.3), foot((c0 + c1) / 2, (c1 - c0) / 2, .95, b.h - 1.34), CON); for (const c of [l, q]) if (c !== null) { const y = gr(c); big.posts.push(at(c)); misc.frustum(foot(c, 1.7, 1.6, y - 3), foot(c, 1.6, 1.5, y + .35), CON); misc.frustum(foot(c, 1, 1.1, y - 2), foot(c, .9, .95, b.h - 3.2), CON); const [x, z] = at(c); walls.push([x - sx, z - sz, x + sx, z + sz, y - 1, y + 5]); }
    const [x0, z0] = at(c0), [x1, z1] = at(c1); frames.push({ x0, z0, x1, z1, h: b.h }); return true;
  };
  const endsAt = new Map(); for (const l of G.near) for (const id of [l.n[0], l.n[l.n.length - 1]]) (endsAt.get(id) || endsAt.set(id, []).get(id)).push(l);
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
      const mid = r[m >> 1], town = l.br === 2 || (l.kind < 3 && clsAt(mid.x, mid.z)), urban = l.pk === 2 ? .65 : !town ? bridge ? .55 : 0 : l.br === 2 || l.rank > 6 || l.ramp ? .75 : 1; // 1 also gets zebra crossings
      const wide = urban === 1 && l.rank > 2 && !l.tight, sw = bridge ? .45 : l.kind === 4 ? 1.2 : wide ? 2.8 : l.rank < 3 && l.kind < 3 ? .5 : 1.6, kerb = urban > .7 && !bridge && l.br !== 2 && l.kind < 3 && l.rank > 2; l.edge = [sw, kerb];
      const slim = [0, m - 1].map(e => { const q = r[e], id = P[e]; if (q.edge || l.br || l.kind > 2 || l.aero || l.pk) return 0; const bk = P[e ? m - 2 : 1], ux = nx[id] - nx[bk], uz = nz[id] - nz[bk], ul = Math.hypot(ux, uz) || 1; let w = 0; for (const o of endsAt.get(id) || []) { if (o === l || o.br || o.kind > 3 || o.aero) continue; const f = o.n[0] === id, a = o.n[f ? 1 : o.n.length - 2], vx = nx[a] - nx[id], vz = nz[a] - nz[id], cs = (ux * vx + uz * vz) / ul / (Math.hypot(vx, vz) || 1); if (cs < .8) { if (o.hw > l.hw - .3) return 0; continue; } if (o.hw >= l.hw - .3) return 0; w = Math.max(w, o.hw); } return w; }), LT = r[m - 1].s - r[0].s, Dt = Math.min(24, LT * .6), wideAt = q => { let w = hw; if (slim[0]) w = Math.min(w, lerp(slim[0], hw, sstep(0, Dt, q.s - r[0].s))); if (slim[1]) w = Math.min(w, lerp(slim[1], hw, sstep(0, Dt, r[m - 1].s - q.s))); return w; }; // where a wide road goes on as a narrow one it closes in over its last metres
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
      // Where the ground on top is too thin, or has been dug away for the tracks next to it, the tube is a gallery with a roof of its own.
      // All those side by side decide alike
      const shell = q => { q.w = flank(ix, q, hw, sw, l.kind === 4, l.ow); q.H = headroom(ix, q, q.w, l.kind === 4); let g = 1e9; for (const o of [-10, -5, 0, 5, 10]) for (const a of [-8, 0, 8]) g = Math.min(g, terr(clamp(q.x + q.sx * o + q.tx * a, 0, S), clamp(q.z + q.sz * o + q.tz * a, 0, S))); q.bare = g < q.h + (l.kind === 4 ? RAIL_ROOF : ROOF) + .45; if (q.bare) q.H = Math.min(q.H, l.kind === 4 ? 5.2 : 4.4); return q; };
      if (l.br === 2 && r.some(q => q.c)) for (const q of r) { if (q.c) shell(q); else { q.w = flank(ix, q, hw, sw, l.kind === 4, l.ow); q.H = headroom(ix, q, q.w, l.kind === 4); } }
      const code = tram ? 6 : (l.kind > 2 ? l.kind : l.kind + 10 * surface(T, l)) + facing(T, l), over2 = l.br === 0 && !tram && r.some((q, i) => tubeTop(q.x, q.z, q.h, q.tx, q.tz) > -1e8 || i && [.25, .5, .75].some(t => tubeTop(lerp(r[i - 1].x, q.x, t), lerp(r[i - 1].z, q.z, t), q.h, q.tx, q.tz) > -1e8));
      const SK = Math.max(4, ...r.map(q => q.h - Math.min(terr(q.x, q.z), terr(q.x + q.sx * (hw + sw + .5), q.z + q.sz * (hw + sw + .5)), terr(q.x - q.sx * (hw + sw + .5), q.z - q.sz * (hw + sw + .5))) + 3)), off = tram ? [-.95, .95] : kerb ? [-hw - sw, -hw - sw, -hw - .03, -hw, hw, hw + .03, hw + sw, hw + sw] : bridge ? [-hw - sw, -hw, hw, hw + sw] : [-hw - sw, -hw - sw, -hw, hw, hw + sw, hw + sw];
      const dy = tram ? [.1, .1] : kerb ? [-SK, .12, .12, 0, 0, .12, .12, -SK] : bridge ? [0, 0, 0, 0] : [-SK, -.45, 0, 0, -.45, -SK], K = off.length;
      let base = road.count; const fine = []; // drawn with extra points near junctions, where pavements have to stop and start
      for (let i = 0; i < m; i++) { const dense = i && l.kind < 3 && (Math.min(r[i].f, r[i - 1].f) < 16 || slim[0] && r[i - 1].s - r[0].s < Dt || slim[1] && r[m - 1].s - r[i].s < Dt), tt = over2 && i && [0, .5, 1].some(t => tubeTop(lerp(r[i - 1].x, r[i].x, t), lerp(r[i - 1].z, r[i].z, t), r[i].h, r[i].tx, r[i].tz) > -1e8); if (dense || tt) { const a = r[i - 1], b = r[i], k = Math.ceil((b.s - a.s) / (tt ? 1 : 1.6)); for (let t = 1; t < k; t++) { const o = {}; for (const e of ['x', 'z', 'h', 'j', 's', 'sx', 'sz', 'tx', 'tz', 'g']) o[e] = lerp(a[e], b[e], t / k); o.c = a.c && b.c; if (a.w) o.w = [0, 1].map(e => ({ o: lerp(a.w[e].o, b.w[e].o, t / k) })); fine.push(o); } } const q = r[i], e = q.edge && (i === 0 ? -.2 : i === m - 1 ? .2 : 0); fine.push(e ? { ...q, x: q.x + q.tx * e, z: q.z + q.tz * e } : q); } // a sliver of overlap where tiles meet
      for (let i = 0; i < fine.length; i++) {
        const q = fine[i], nl = Math.hypot(1, q.g), tun = q.c, under = [-1, 1].map(s => l.kind < 3 && over(q.x + q.sx * s * (hw + sw * .7), q.z + q.sz * s * (hw + sw * .7), q.h, l) ? .5 : 0); // no pavement across another road
        const low = over2 ? [-1, 1].map(s => { const t = tubeTop(q.x + q.sx * s * (hw + sw), q.z + q.sz * s * (hw + sw), q.h, q.tx, q.tz); return t > -1e8 ? t - q.h : -1e9; }) : null;
        const oL = l.kind < 3 && l.kind ? opens(q, -1, l) : 0, oR = l.kind < 3 && l.kind ? opens(q, 1, l) : 0; const hq = slim[0] || slim[1] ? wideAt(q) : hw; for (let k = 0; k < K; k++) { const o0 = hq === hw ? off[k] : off[k] + Math.sign(off[k]) * (hq - hw), ow = tun && q.w ? clamp(o0, -q.w[0].o - .12, q.w[1].o + .12) : o0, dk = low && dy[k] < -1 ? Math.min(-.4, Math.max(dy[k], low[o0 < 0 ? 0 : 1])) : dy[k]; road.v(q.x + q.sx * ow, q.h + yo + (tun ? 0 : dk) - (Math.abs(off[k]) > hw ? under[off[k] < 0 ? 0 : 1] : 0), q.z + q.sz * ow, -q.g * q.tx / nl, 1 / nl, -q.g * q.tz / nl, { aR: [ow + (dy[k] < -1 && !tun ? Math.sign(off[k]) * 3.65 : 0), q.s, hq, code], aJ: [q.j, urban, oL, oR] }); }
        if (i) for (let k = 0; k < K - 1; k++) { const a = base + (i - 1) * K + k, b = a + 1, c = a + K, d = c + 1; road.i.push(a, b, d, a, d, c); }
      }
      if (l.kind === 4 && !tram && !l.br) for (const e of [0, m - 1]) if (adj[P[e]].length < 3 && !r[e].edge && !r[e].c) { // the end of a track: a buffer stop
        const q = r[e], o = r[e ? m - 2 : 1], L = Math.hypot(q.x - o.x, q.z - o.z) || 1, fx = (q.x - o.x) / L, fz = (q.z - o.z) / L, V = (u, v, y) => [q.x + fx * (v - .6) - fz * u, q.h + y, q.z + fz * (v - .6) + fx * u], IR = [.16, .17, .18, 1]; if (q.x < 2 || q.z < 2 || q.x > S - 2 || q.z > S - 2) continue; for (const s of [-.75, .75]) { misc.beam(V(s, 0, -.2), V(s, 0, 1.25), .09, IR); misc.beam(V(s, 1.5, .05), V(s, 0, 1.05), .07, IR); } for (let k = 0; k < 6; k++) misc.beam(V(-1.32 + k * .44, -.12, 1.12), V(-1.32 + (k + 1) * .44, -.12, 1.12), .16, k & 1 ? [.80, .80, .77, 1] : [.62, .06, .04, 1]); misc.beam(V(0, -.05, 1.25), V(0, -.05, 1.6), .05, IR); misc.beam(V(-.12, -.05, 1.66), V(.12, -.05, 1.66), .1, [2.4, .12, .08]); walls.push([...V(-1.3, 0, 0).filter((_, i) => i !== 1), ...V(1.3, 0, 0).filter((_, i) => i !== 1), q.h - .5, q.h + 1.3]); }
      // a slip road of a toll motorway passes a gate before it meets the ordinary streets
      if (l.ramp && l.toll && l.rank > 7 && !l.br && l.len > 60) for (const e of [0, m - 1]) { if (r[e].edge) continue; let plain = false; for (const o of G.near) if (o !== l && !o.toll && o.kind < 4 && o.rank < 8 && (o.n.includes(P[e]))) plain = true; if (!plain) continue; const want = Math.min(l.len * .5, 74), spots = []; let i = e, run = 0, last = -99; while (i > 0 && i < m - 1 || i === e) { const k = e ? i - 1 : i + 1; if (k < 0 || k > m - 1) break; run += Math.hypot(r[k].x - r[i].x, r[k].z - r[i].z); i = k; if (run > l.len * .85) break; if (run >= want && run - last > 8) { spots.push(r[i]); last = run; } } gates.push([spots, l]); }
      if (l.kind !== 4) for (const e of [0, m - 1]) { // rounded ends fill junction corners
        const q = r[e]; if (q.edge || l.pk && adj[P[e]].length === 2) continue; const id = P[e], back = P[e ? m - 2 : 1], ux = nx[id] - nx[back], uz = nz[id] - nz[back], ul = Math.hypot(ux, uz) || 1; let on = false; for (let k = 0; k < adj[id].length; k += 2) { const o = adj[id][k]; if (o === back) continue; const vx = nx[o] - nx[id], vz = nz[o] - nz[id], vl = Math.hypot(vx, vz) || 1; if ((ux * vx + uz * vz) / ul / vl > .93) on = true; } if (on) continue; // the road simply carries on
        if (adj[id].length === 2 && l.br === 0 && l.kind < 3 && !l.pk && !l.aero && !blocked(q.x + q.tx * (e ? 1 : -1) * (hw + 1), q.z + q.tz * (e ? 1 : -1) * (hw + 1), q.h + 2, .5, l)) {
          if (l.rank > 2) { // a turning circle with a kerb, where there is room for one
            const f = e ? 1 : -1, Rb = 6.9, sink = Math.sqrt(Math.max(0, Rb * Rb - hw * hw)), X = q.x + q.tx * f * sink, Z = q.z + q.tz * f * sink; let room = X > Rb + 3 && Z > Rb + 3 && X < S - Rb - 3 && Z < S - Rb - 3 && hw < 5.2; for (let k = 0; k < 12 && room; k++) { const a = k * .5236, x = X + Math.cos(a) * (Rb + 1.4), z = Z + Math.sin(a) * (Rb + 1.4), ahead = ((x - q.x) * q.tx + (z - q.z) * q.tz) * f > 1; if (!ahead) continue; if (T.solidAt(x, z) || T.inside?.(x, z) || Math.abs(terr(x, z) - q.h) > 1.6) room = false; ix.each(x, z, (s, y, d) => { if (d < s.hw + .6 && Math.abs(y - q.h) < 6) room = false; }); }
            if (room) { const a0 = Math.asin(clamp(hw / Rb, 0, 1)), N = 30, wk = kerb ? 1.6 : .7, P = (o, a, y) => { const c = Math.cos(a) * o, s = Math.sin(a) * o; return [X + q.tx * f * c - q.tz * s, q.h + yo + y, Z + q.tz * f * c + q.tx * s]; }, A0 = Math.PI - a0, c0 = road.v(X, q.h + yo, Z, 0, 1, 0, { aR: [0, q.s, 700, code - code % 10], aJ: [99, urban] }); let last = -1; for (let i = 0; i <= N; i++) { const a = lerp(-A0, A0, i / N), v = road.v(...P(Rb, a, 0), 0, 1, 0, { aR: [Math.sin(a) * Rb, q.s + Math.cos(a) * Rb, 700, code - code % 10], aJ: [99, urban] }); if (last >= 0) f > 0 ? road.i.push(c0, v, last) : road.i.push(c0, last, v); last = v; } { const v0 = road.v(...P(Rb, -A0, 0), 0, 1, 0, { aR: [0, q.s, 700, code - code % 10], aJ: [99, urban] }), v1 = road.v(...P(Rb, A0, 0), 0, 1, 0, { aR: [0, q.s, 700, code - code % 10], aJ: [99, urban] }); f > 0 ? road.i.push(c0, v0, v1) : road.i.push(c0, v1, v0); }
              const col = [.52, .51, .48], up = kerb ? .13 : .06; for (let i = 0; i < N; i++) { const a = lerp(-A0, A0, i / N), b = lerp(-A0, A0, (i + 1) / N), Q = (...g) => misc.quad(...(f > 0 ? g : g.reverse()), col); Q(P(Rb, a, up), P(Rb, b, up), P(Rb, b, -.05), P(Rb, a, -.05)); Q(P(Rb + wk, a, up), P(Rb + wk, b, up), P(Rb, b, up), P(Rb, a, up)); Q(P(Rb + wk, a, -1.6), P(Rb + wk, b, -1.6), P(Rb + wk, b, up), P(Rb + wk, a, up)); }
              { const g = P(Rb + wk * .5, .9, up), Y = g[1], blue = [.03, .16, .52, 5], w = [.86, .87, .88, 5]; misc.rod([g[0], Y - .3, g[2]], [g[0], Y + 2.2, g[2]], .035, [.5, .52, .54, 3], 6); for (const s of [1, -1]) { const V = (u, v, e) => [g[0] - q.tz * u * s + q.tx * e * s, Y + 2.1 + v, g[2] + q.tx * u * s + q.tz * e * s], sq = (a, b, c, d, k, e) => { const m = [V(a, c, e), V(b, c, e), V(b, d, e), V(a, d, e)]; misc.quad(...m, k); }; sq(-.32, .32, 0, .64, blue, .03); sq(-.06, .06, .06, .44, w, .036); sq(-.2, .2, .44, .56, [.62, .05, .04, 5], .036); } } continue; } }
          const f = e ? 1 : -1, N = 14, R = [0, ...off.slice(K / 2)], Y = [0, ...dy.slice(K / 2)], at = (o, a, y) => { const ca = Math.cos(a) * o * f, sa = Math.sin(a) * o; return [q.x + q.tx * ca - q.tz * sa, q.h + yo + y, q.z + q.tz * ca + q.tx * sa]; }, b0 = road.count; for (let i = 0; i <= N; i++) { const a = -Math.PI / 2 + Math.PI * i / N; for (let k = 0; k < R.length; k++) { const p = at(R[k], a, Y[k]); road.v(...p, 0, 1, 0, { aR: [R[k] + (Y[k] < -1 ? 3.65 : 0), q.s + a * hw, hw, code], aJ: [0, urban] }); } if (i) for (let k = 0; k < R.length - 1; k++) { const u = b0 + (i - 1) * R.length + k, v = u + 1, w = u + R.length, z = w + 1; f > 0 ? road.i.push(u, w, v, v, w, z) : road.i.push(u, v, w, v, z, w); } }
          if (l.rank > 2 && q.x > 3 && q.z > 3 && q.x < S - 3 && q.z < S - 3) { const n = 5, w = hw * .82, o = hw + (kerb ? .45 : .2), p = (u, y) => [q.x + q.tx * f * o - q.tz * u, q.h + y, q.z + q.tz * f * o + q.tx * u]; const ax = q.x + q.tx * f * (o + 3.5), az = q.z + q.tz * f * (o + 3.5), drop = q.h - terr(clamp(ax, 0, S), clamp(az, 0, S)) > 1.1; /* a guard rail above a drop, otherwise bollards that let people through */ if (drop) { for (const u of [-w, 0, w]) misc.beam(p(u, -.6), p(u, .74), .055, [.62, .63, .63, 3]); for (let i = 0; i < n; i++) for (const y of [.5, .66]) misc.beam(p(lerp(-w, w, i / n), y), p(lerp(-w, w, (i + 1) / n), y), .07, [.74, .75, .74, 5]); } else for (let i = 0, m = Math.max(2, Math.round(w / 1.05)); i <= m; i++) { const u = lerp(-w, w, i / m); misc.beam(p(u, -.4), p(u, .78), .06, [.46, .47, .48, 3]); misc.beam(p(u, .6), p(u, .68), .068, [.84, .84, .80, 5]); } walls.push([...p(-w, 0).filter((_, i) => i !== 1), ...p(w, 0).filter((_, i) => i !== 1), q.h - .5, q.h + 1]); } continue;
        }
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
      if (bridge && !tram) { // piers at even distances, counted along the map so that decks side by side get theirs side by side; where something is in the way, a little earlier or later
        hold.big = l.rank > 6 && !l.ramp; const C = [], beside = (list, b, R) => list.some(([x, z]) => Math.abs(x - b.x) < R && Math.abs(z - b.z) < R); let last = r[0].s - 25;
        for (let i = 1; i < m; i++) { const a = r[i - 1], b = r[i], L = b.s - a.s, k = Math.max(1, Math.ceil(L / 3)), ax = Math.abs(r[m - 1].x - r[0].x) > Math.abs(r[m - 1].z - r[0].z); for (let t = 1; t <= k; t++) { const c = {}; for (const e of ['x', 'z', 'h', 's', 'sx', 'sz', 'tx', 'tz']) c[e] = lerp(a[e], b[e], t / k); const y = terr(c.x, c.z), f = big.free[P[t / k < .5 ? i - 1 : i]]; c.tall = c.h - y; c.m = ax ? WX + c.x : WZ + c.z; c.no = c.tall < 2.7 || f && (f !== 3 || (G.slung[P[i]] < 0 ? beside(big.truss, c, 32) : beside(big.legs, c, l.ramp ? 15 : 44))); C.push(c); } }
        if (C.length) { const high = C.reduce((v, c) => Math.max(v, c.tall), 0) > 26, gap = high ? 64 : 34, m0 = Math.min(C[0].m, C[C.length - 1].m), m1 = Math.max(C[0].m, C[C.length - 1].m), ks = []; for (let k = Math.ceil(m0 / gap); k * gap <= m1; k++) ks.push(k); if (C[0].m > C[C.length - 1].m) ks.reverse();
          for (const k of ks) { const near = C.filter(c => !c.no && Math.abs(c.m - k * gap) < gap * .42).sort((p, q) => Math.abs(p.m - k * gap) - Math.abs(q.m - k * gap)); if (!near.length) continue; let at = near.find(c => hold(c, hw, l.kind === 4)); if (!at) { let best = null, bf = 99; for (const c of near) { const f = hold(c, hw, l.kind === 4, null, true) + Math.abs(c.m - k * gap) * .06; if (f < bf) { bf = f; best = c; } } if (best && hold(best, hw, l.kind === 4, best.s - last > gap * 2.4 ? 14 : best.s - last > gap * 1.6 ? 9 : 5)) at = best; } if (at) last = at.s; } } }
      const mix2 = (p, q) => ({ x: (p.x + q.x) / 2, z: (p.z + q.z) / 2, h: (p.h + q.h) / 2, sx: (p.sx + q.sx) / 2, sz: (p.sz + q.sz) / 2, w: p.w }); let cut = null, cutAt = -9; const via = [];
      for (let i = 1; i < m; i++) {
        const a = r[i - 1], b = r[i], cov = a.c && b.c; if (tram) continue; // tram tracks are only drawn: cars drive on the street itself
        segs.push(a.x, a.z, a.h, b.x, b.z, b.h, (slim[0] || slim[1] ? (wideAt(a) + wideAt(b)) / 2 : hw) + (bridge ? sw : 0), l.kind + (kerb ? wide ? .5 : .25 : 0), cov ? 2 : bridge ? 1 : 0, l.rank);
        const at = (q, o, y) => [q.x + q.sx * o, q.h + y, q.z + q.sz * o];
        if (bridge) {
          const w = hw + sw, w2 = w + .3;
          for (const s of [-1, 1]) { misc.quad(at(a, s * w2, -1.3), at(b, s * w2, -1.3), at(b, s * w2, .02), at(a, s * w2, .02), CON); misc.quad(at(a, s * w2, .02), at(b, s * w2, .02), at(b, s * w, .02), at(a, s * w, .02), CON); if (!G.slung[P[i]]) sides.push([a, b, s * w, 1, l.rank]); }
          misc.quad(at(a, -w2, -1.3), at(a, w2, -1.3), at(b, w2, -1.3), at(b, -w2, -1.3), DARK);
          { const tall = b.h - terr(b.x, b.z), f = big.free[P[i]];
            if (!f && tall > 6 && (l.rank > 6 && !l.ramp || l.kind === 4)) { const rl = l.kind === 4, c = rl ? [.55, .54, .50] : T.region0 === 'jp' ? [.60, .64, .67, 1] : [.60, .59, .56], y0 = -1.28, y1 = rl ? -3 : -3.35; for (const o of rl ? [0] : [-hw * .52, hw * .52]) { const w0 = rl ? 1.55 : 1.45, w1 = rl ? 1.05 : 1.15; misc.quad(at(a, o - w1, y1), at(a, o + w1, y1), at(b, o + w1, y1), at(b, o - w1, y1), c); for (const s of [-1, 1]) { const e = [at(a, o + s * w0, y0), at(b, o + s * w0, y0), at(b, o + s * w1, y1), at(a, o + s * w1, y1)]; misc.quad(...e, c); misc.quad(...e.reverse(), c); } } } } // box girders under the slab
        } else if (cov) {
          const rail = l.kind === 4, nn = Math.max(1, Math.ceil((b.s - a.s) / 4.6)), mid = t => { const q = {}; for (const e of ['x', 'z', 'h', 's', 'sx', 'sz', 'tx', 'tz']) q[e] = lerp(a[e], b[e], t); return shell(q); }; let p = a, lowest = 1e9, rise = false, dip = false; /* a steep face can pass between two of these points: lower than the road at one, over the roof at the next */
          for (let k = 1; k <= nn; k++) { const q = k === nn ? b : mid(k / nn); tube(misc, p, q, rail, p.s, walls, ix); for (const g of k === nn ? [p, mix2(p, q), q] : [p, mix2(p, q)]) for (const o of [-1, -.66, -.33, 0, .33, .66, 1]) { const W = g.w[o < 0 ? 0 : 1].o, y = terr(clamp(g.x + g.sx * o * W, 0, S), clamp(g.z + g.sz * o * W, 0, S)) - g.h; if (y > -.3) { lowest = Math.min(lowest, y); rise = true; } else dip = true; } p = q; }
          const H = rail ? RAIL_ROOF : ROOF; if (lowest < H + .2 || rise && dip) { // where the ground dips into the tube it has to be cut away; straight stretches count as one
            const w = Math.max(a.w[0].o, a.w[1].o, b.w[0].o, b.w[1].o) + .1; let ok = cutAt === i - 1 && cut; if (ok) { const [x0, h0, z0] = cut, ex = b.x - x0, ez = b.z - z0, L2 = ex * ex + ez * ez; for (const p of via) { const u = ((p.x - x0) * ex + (p.z - z0) * ez) / L2; if (Math.abs((p.x - x0) * ez - (p.z - z0) * ex) / Math.sqrt(L2) > .3 || Math.abs(lerp(h0, b.h, u) - p.h) > .2) ok = false; } if (Math.abs(cut[3] - w) > .5) ok = false; }
            if (ok) { cut[4] = b.x; cut[5] = b.h; cut[6] = b.z; cut[3] = Math.max(cut[3], w); } else { cut = [a.x, a.h, a.z, w, b.x, b.h, b.z, H + .15]; tubes.push(cut); via.length = 0; } via.push(b); cutAt = i; }
        }
        else if (l.kind < 4 && l.rank > 1) { for (const s of [-1, 1]) sides.push([a, b, s * (hw + (wide ? 2.6 : 1.05)), 0, l.rank]); } // open road: barrier only above a drop
        if ((urban > .7 || (bridge && l.rank > 6)) && l.br !== 2 && l.rank > 2) { const k = Math.floor((b.s - 17) / 34); if (k !== Math.floor((a.s - 17) / 34)) { const t = clamp((k * 34 + 17 - a.s) / (b.s - a.s || 1), 0, 1), s = l.ow ? 1 : k & 1 ? 1 : -1, o = s * (hw + (bridge ? .5 : wide ? 2.05 : 1.25)); lamps.push([lerp(a.x + a.sx * o, b.x + b.sx * o, t), lerp(a.h, b.h, t), lerp(a.z + a.sz * o, b.z + b.sz * o, t), -s * a.sx, -s * a.sz, l.rank > 6 ? 11 : l.rank > 4 ? 8.6 : 7.2]); } }
        // poles with wires along the small streets, where the wires are not buried
        if (T.wired && l.br === 0 && l.rank > 2 && l.rank < 5 && l.kind < 3 && urban > .3 && !l.sub && !l.aero) { const k = Math.floor((b.s - 6) / 31); if (k !== Math.floor((a.s - 6) / 31)) { const t = clamp((k * 31 + 6 - a.s) / (b.s - a.s || 1), 0, 1), s = left ? 1 : -1, o = s * (hw + (wide ? 2.45 : kerb ? 1.42 : .9)); poles.push([lerp(a.x + a.sx * o, b.x + b.sx * o, t), lerp(a.h, b.h, t), lerp(a.z + a.sz * o, b.z + b.sz * o, t), a.sx, a.sz, l]); } }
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
      if (l.br === 2) for (const [e, o] of [[0, 1], [m - 1, m - 2]]) if (r[e].c && !r[e].edge && adj[P[e]].length < 3 && r[e].w) { const q = r[e], w0 = -q.w[0].o - .3, w1 = q.w[1].o + .3, L = Math.hypot(q.sx, q.sz) || 1, P2 = (u, y) => [q.x + q.sx / L * u, q.h + y, q.z + q.sz / L * u], y1 = (q.H || 6) + .3; misc.quad(P2(w0, -.6), P2(w1, -.6), P2(w1, y1), P2(w0, y1), CON); } // the wall at the end of an underground line
      if (l.br === 2) for (const [e, o] of [[0, 1], [m - 1, m - 2]]) if (r[e].c && !r[e].edge && outside.has(P[e])) { const q = r[e], p = r[o], L = Math.hypot(q.x - p.x, q.z - p.z) || 1; mouths.push([q, (q.x - p.x) / L, (q.z - p.z) / L, 0, l.kind === 4]); }
    }
  }
  for (const [spots, l] of gates) for (const q of spots) { // toll gates: a roof across the lane, a booth beside it, the bar standing open
    if (q.x < 12 || q.z < 12 || q.x > S - 12 || q.z > S - 12) continue; const hw = l.hw, L = Math.hypot(q.sx, q.sz) || 1, ux = q.sx / L, uz = q.sz / L, V = (u, v, y) => [q.x + ux * u + q.tx * v, q.h + y, q.z + uz * u + q.tz * v], blk = (u0, u1, v0, v1, y0, y1, c) => misc.frustum([V(u0, v0, y0), V(u0, v1, y0), V(u1, v1, y0), V(u1, v0, y0)], [V(u0, v0, y1), V(u0, v1, y1), V(u1, v1, y1), V(u1, v0, y1)], c), W = hw + 2.9; let ok = true; for (const u of [-W, W]) for (const v of [-3, 0, 3]) { const p = V(u, v, 0); if (blocked(p[0], p[2], q.h + 7, .3) && (() => { let o = false; ix.each(p[0], p[2], (s, y, d) => { if (d < s.hw + .3 && Math.abs(y - q.h) < 7 && s.li !== G.near.indexOf(l)) o = true; }); return o; })()) ok = false; } if (!ok) continue; const WH = [.80, .81, .80, 1], GR = [.05, .32, .22, 5], PU = [.30, .10, .42, 5], IR = [.44, .46, .47, 1];
    blk(-W, W, -3.6, 3.6, 5.5, 6.25, WH); blk(-W - .05, W + .05, -3.66, -3.6, 5.45, 6.4, GR); blk(-W - .05, W + .05, 3.6, 3.66, 5.45, 6.4, GR); for (const s of [-1, 1]) for (const v of [-2.7, 2.7]) blk(s * (W - .5) - .2, s * (W - .5) + .2, v - .2, v + .2, -4, 5.5, IR); for (const v of [-3.75, 3.75]) { blk(-1.5, 1.5, v - .05, v + .05, 6.5, 7.7, PU); for (const [a, b, c, d] of [[-1.05, -.35, 7.35, 7.48], [-1.05, -.92, 6.72, 7.48], [-1.05, -.35, 7.04, 7.16], [-1.05, -.35, 6.72, 6.85], [-.22, .3, 7.35, 7.48], [-.03, .11, 6.72, 7.48], [.45, 1.05, 7.35, 7.48], [.45, .58, 6.72, 7.48], [.45, 1.05, 6.72, 6.85]]) for (const e of [-1, 1]) misc.quad(...(e < 0 ? [V(a, v - .06, c), V(b, v - .06, c), V(b, v - .06, d), V(a, v - .06, d)] : [V(-a, v + .06, c), V(-b, v + .06, c), V(-b, v + .06, d), V(-a, v + .06, d)]), [.86, .86, .84, 5]); } /* E T C */
    const s = -1, u0 = s * (hw + 1.75); blk(u0 - .75, u0 + .75, -2.2, 2.2, -4, .16, CON); blk(u0 - .6, u0 + .6, -1.3, 1.3, .1, 1.05, WH); blk(u0 - .58, u0 + .58, -1.28, 1.28, 1.05, 2.15, [.06, .08, .09, 5]); blk(u0 - .7, u0 + .7, -1.45, 1.45, 2.15, 2.4, WH); blk(u0 + s * -.68, u0 + s * -.5, 1.9, 2.1, .1, 1.2, IR); for (let k = 0; k < 5; k++) misc.beam(V(u0 + .6, 2 + k * .02, 1.1 + k * .55), V(u0 + .6, 2 + k * .02, 1.1 + (k + 1) * .55), .05, k & 1 ? WH : [.62, .06, .04, 1]); for (const u of [-hw * .5, hw * .5]) blk(u - .5, u + .5, -.25, .25, 5.42, 5.5, [2.6, 2.4, 2]); for (const w of [-1, 1]) for (const v of [-2.7, 2.7]) { const p = V(w * (W - .5) - .2, v, 0), k = V(w * (W - .5) + .2, v, 0); walls.push([p[0], p[2], k[0], k[2], q.h - 1, q.h + 5]); } { const a = V(u0, -2.2, 0), b = V(u0, 2.2, 0); walls.push([a[0], a[2], b[0], b[2], q.h - 1, q.h + 2.4]); } break; }
  for (let i = 0; i < mouths.length; i++) for (let j = 0; j < mouths.length; j++) { // two bores side by side share one face: close the slit between them
    const [p, dx, dz, , r1] = mouths[i], [q, ex, ez, , r2] = mouths[j]; if (i === j || r1 !== r2 || Math.abs(dx * ex + dz * ez) < .96 || !p.w || !q.w || Math.abs(p.h - q.h) > 1.6) continue; const nx = -dz, nz = dx, far = (q.x - p.x) * nx + (q.z - p.z) * nz, along = (q.x - p.x) * dx + (q.z - p.z) * dz; if (far < 3 || far > 24 || Math.abs(along) > 14) continue; const sp = p.sx * nx + p.sz * nz > 0 ? 1 : 0, sq = q.sx * nx + q.sz * nz > 0 ? 0 : 1, a = p.w[sp].o, b = far - q.w[sq].o; if (p.w[sp].open || q.w[sq].open || b - a < .04 || b - a > 3.4) continue; const y0 = Math.min(p.h, q.h) - 1, y1 = Math.max(p.h, q.h) + Math.max(p.H || 5, q.H || 5) + 1.45, P = (u, v, y) => [p.x + nx * u + dx * v, y, p.z + nz * u + dz * v], v1 = along; const F = [P(a - .3, .03, y0), P(b + .3, v1 + .03, y0), P(b + .3, v1 + .03, y1), P(a - .3, .03, y1)]; misc.quad(...F, CON); misc.quad(...F.reverse(), CON); const top = [P(a - .3, .03, y1), P(b + .3, v1 + .03, y1), P(b + .3, v1 - .7, y1), P(a - .3, -.7, y1)]; misc.quad(...top, CON); misc.quad(...top.reverse(), CON); }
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
      let join = null; if (want && type === 1 && rank === 0) for (const r of [.9, 1.9, 2.9]) { ix.each(m.x + m.sx * r, m.z + m.sz * r, (s, y, d) => { if (s.rail && !s.cov && Math.abs(y - m.h) < .6 && d < s.hw + .5) join = join === null ? r + .3 : Math.min(join, r + .3); }); if (join !== null) break; } // two tracks side by side share one bridge: no wall between them
      run.push({ p, q, m, no, want, type, rank, join }); p = q;
    }
  }
  for (const run of runs) {
    if (!run[0].type && run[0].rank !== 8) for (const [v, L] of [[false, 6], [true, 3]]) { let from = -1; for (let i = 0; i <= run.length; i++) { const e = run[i]; if (e && e.want === v && (v || !e.no)) { if (from < 0) from = i; continue; } if (from >= 0 && i - from < L && (v || (from > 0 && e?.want && run[from - 1].want))) for (let k = from; k < i; k++) run[k].want = !v; from = -1; } }
    { let s = 1e3; for (let i = 0; i < run.length; i++) { const e = run[i]; if (e.no) s = 0; e.t0 = s; if (e.want) s += Math.hypot(e.q.x - e.p.x, e.q.z - e.p.z); else if (!e.no) s = 1e3; } s = 1e3; for (let i = run.length - 1; i >= 0; i--) { const e = run[i]; if (e.no) s = 0; e.t1 = s; if (e.want) s += Math.hypot(e.q.x - e.p.x, e.q.z - e.p.z); else if (!e.no) s = 1e3; } }
    for (const { p, q, m, want, type, rank, t0, t1, join } of run) { if (!want) continue; if (join !== null) { const V = (e, u, y) => [e.x + e.sx * u, e.h + y, e.z + e.sz * u], f = [V(p, -.12, .01), V(q, -.12, .01), V(q, join, .01), V(p, join, .01)], up = (f[1][2] - f[0][2]) * (f[2][0] - f[0][0]) - (f[1][0] - f[0][0]) * (f[2][2] - f[0][2]); misc.quad(...(up > 0 ? f : f.reverse()), CON); continue; } const D = Math.hypot(q.x - p.x, q.z - p.z), up = d => type ? lerp(.16, 1, sstep(0, 11, d)) : lerp(.05, 1, sstep(0, 7, d)), kp = Math.min(up(t0), up(t1 + D)), kq = Math.min(up(t0 + D), up(t1)); if (type && rank > 4 && (t0 < .1 || t1 < .1)) { const e = t0 < .1 ? p : q, g = t0 < .1 ? q : p; noses.push([e.x, e.h, e.z, (e.x - g.x) / (D || 1), (e.z - g.z) / (D || 1), e.sx, e.sz]); }
      if (kp + kq > .7) walls.push([p.x, p.z, q.x, q.z, m.h - 1, m.h + 1.2 * Math.min(1, kp + kq)]);
      const V = (e, u, y) => [e.x + e.sx * u, e.h + (y > .05 ? y * (e === p ? kp : kq) : y), e.z + e.sz * u], block = (H, w, lo, c) => { misc.quad(V(p, 0, lo), V(q, 0, lo), V(q, 0, H), V(p, 0, H), c); misc.quad(V(p, 0, H), V(q, 0, H), V(q, w, H), V(p, w, H), c); misc.quad(V(p, w, lo), V(q, w, lo), V(q, w, H), V(p, w, H), c); misc.quad(V(p, 0, lo), V(p, w, lo), V(p, w, H), V(p, 0, H), c); misc.quad(V(q, 0, lo), V(q, w, lo), V(q, w, H), V(q, 0, H), c); };
      if (type === 1 && rank > 3) { block(.42, .3, 0, CON); misc.beam(V(p, .15, .98), V(q, .15, .98), .05, RAIL); misc.beam(V(p, .15, .7), V(q, .15, .7), .03, RAIL); misc.beam(V(p, .15, .42), V(p, .15, .98), .04, RAIL); }
      else if (type === 1) block(.87, .3, 0, CON); else { for (const [y0, y1] of [[.46, .62], [.62, .78]]) misc.quad(V(p, .02, y0), V(q, .02, y0), V(q, y0 < .5 ? .08 : .02, y1), V(p, y0 < .5 ? .08 : .02, y1), RAIL); misc.beam(V(p, .16, -.6), V(p, .16, .72), .06, RAIL); }
    }
  }
  for (let i = 0; i < noses.length; i++) for (let j = i + 1; j < noses.length; j++) { const a = noses[i], b = noses[j], d = Math.hypot(a[0] - b[0], a[2] - b[2]); if (d > 3.2 || Math.abs(a[1] - b[1]) > .8 || a[3] * b[3] + a[4] * b[4] < .9 || a[5] * b[5] + a[6] * b[6] > 0) continue;
    const x = (a[0] + b[0]) / 2, z = (a[2] + b[2]) / 2, y = Math.max(a[1], b[1]), w = clamp(d / 2 + .12, .32, .7), P = (u, v, h) => [x + a[3] * u - a[4] * v, y + h, z + a[4] * u + a[3] * v]; if (x < 0 || z < 0 || x >= S || z >= S) continue;
    for (let k = 0; k < 4; k++) { const u0 = -.6 + k * .62, c = k & 1 ? [.035, .035, .035, 5] : [.82, .56, .02, 5], q = (u, v, h) => P(u, v, h); misc.frustum([q(u0, -w, 0), q(u0 + .6, -w, 0), q(u0 + .6, w, 0), q(u0, w, 0)], [q(u0, -w * .96, .92), q(u0 + .6, -w * .96, .92), q(u0 + .6, w * .96, .92), q(u0, w * .96, .92)], c); } break; }
  { const jp = T.wired === 2, C = jp ? [.46, .45, .42, 0] : [.17, .11, .07, 4], K = [.02, .02, .022, 4]; let was = null; for (const p of poles) { const [x, h, z, sx, sz, l] = p, ok = x > 0 && z > 0 && x < S && z < S && clearSpot(x, z, h, 11, .22) && Math.abs(terr(x, z) - h) < 1.6 && !lamps.some(q => Math.abs(q[0] - x) < 1.6 && Math.abs(q[2] - z) < 1.6); if (!ok) { was = null; continue; } const r = hash(x * .37 + z * .91);
      misc.rod([x, h - .8, z], [x, h + 9.9, z], .13, C, 5); const arm = (y, w) => misc.beam([x - sx * w, h + y, z - sz * w], [x + sx * w, h + y, z + sz * w], .05, jp ? [.30, .31, .32, 1] : C); arm(9.3, 1); if (jp) arm(8.3, .75); if (r > .62) { misc.rod([x + sx * .42, h + 6.9, z + sz * .42], [x + sx * .42, h + 7.9, z + sz * .42], .27, [.42, .44, .45, 1], 6); misc.beam([x, h + 7.6, z], [x + sx * .42, h + 7.6, z + sz * .42], .04, K); }
      if (was && was[5] === l) { const d = Math.hypot(x - was[0], z - was[2]); /* a line does not go through a road on a bank or a bridge in between */ let bar = false; for (let i = 1; i < 12 && !bar; i++) { const t = i / 12, g = lerp(was[1], h, t); ix.each(lerp(was[0], x, t), lerp(was[2], z, t), (s, y, e) => { if (!s.cov && e < s.hw + 2 && y > g + 1.4 && y < g + 14) bar = true; }); } if (d < 46 && !bar) { const line = (o, y, sag) => { let q = null; for (let i = 0; i <= 4; i++) { const t = i / 4, e = [lerp(was[0] + was[3] * o, x + sx * o, t), lerp(was[1], h, t) + y - sag * 4 * t * (1 - t), lerp(was[2] + was[4] * o, z + sz * o, t)]; if (q) wires.push(...q, ...e); q = e; } }; for (const o of [-.9, -.35, .35, .9]) line(o, 9.36, d * d * .00045); line(.12, 6.6, d * d * .00065); line(.12, 6.56, d * d * .00065); if (jp) { line(-.1, 7.2, d * d * .0006); line(.7, 8.36, d * d * .0005); line(-.7, 8.36, d * d * .0005); } } } was = p; } }
  for (const [x, h, z, ux, uz, up] of lamps) { // street lamps, except where they would stand in another road
    if (!clearSpot(x, z, h, up + 1.4, .3)) continue; const out = up > 9 ? 2.6 : 1.7, IRON = [.13, .14, .15, 4], vx = -uz, vz = ux, B = (r0, r1, w, y0, y1, c) => { const P = (r, s, y) => [x + ux * r + vx * s, h + y, z + uz * r + vz * s]; misc.quad(P(r0, -w, y0), P(r1, -w, y0), P(r1, -w, y1), P(r0, -w, y1), c); misc.quad(P(r1, w, y0), P(r0, w, y0), P(r0, w, y1), P(r1, w, y1), c); misc.quad(P(r0, w, y0), P(r0, -w, y0), P(r0, -w, y1), P(r0, w, y1), c); misc.quad(P(r1, -w, y0), P(r1, w, y0), P(r1, w, y1), P(r1, -w, y1), c); misc.quad(P(r0, -w, y0), P(r1, -w, y0), P(r1, w, y0), P(r0, w, y0), c); };
    B(-.07, .07, .07, -.5, up, IRON); B(.07, out, .04, up - .1, up, IRON); B(out - .6, out + .1, .13, up - .2, up - .1, [1.5, 1.2, .8]);
  }
  // Signals: a mast by the stop line, one head over the lane and one on the post, facing the drivers who must obey them
  if (sig.size) for (const l of G.lines) if (l.kind < 3 && l.rank > 2) for (let i = 0; i < l.n.length; i++) { const g = sig.get(l.n[i]); if (!g || g.x < 0 || g.z < 0 || g.x >= S || g.z >= S) continue; for (const d of [-1, 1]) { const o = l.n[i + d]; if (o === undefined || (l.ow && l.ow === d)) continue; const hx = nx[l.n[i]] - nx[o], hz = nz[l.n[i]] - nz[o], hl = Math.hypot(hx, hz) || 1, fx = hx / hl, fz = hz / hl, sd = left ? -1 : 1, rx = -fz * sd, rz = fx * sd; let k = i, run = 0; while (l.n[k + d] !== undefined && run < 10.6) { run += Math.hypot(nx[l.n[k + d]] - nx[l.n[k]], nz[l.n[k + d]] - nz[l.n[k]]); k += d; } if (run < 8) continue;
      const bx = g.x - fx * 10.4, bz = g.z - fz * 10.4, y = nh[l.n[i]] + (nh[l.n[k]] - nh[l.n[i]]) * Math.min(1, 10.4 / run), e = l.hw + .55, at = (r, u, f = 0) => [bx + rx * r + fx * f, y + u, bz + rz * r + fz * f]; { const p = at(e, 0); if (!clearSpot(p[0], p[2], y, 6.4, .3)) continue; } const IRON = [.16, .17, .18, 4], ax = Math.abs(fx * g.ux + fz * g.uz) > .7 ? 0 : 1;
      misc.beam(at(e, -.4), at(e, 5.6), .08, IRON); misc.beam(at(e, 5.5), at(l.ow ? l.hw * .3 : l.hw * .45, 5.5), .055, IRON);
      for (const [r, u] of [[l.ow ? l.hw * .3 : l.hw * .45, 5.1], [e, 3]]) { const q = (a, b, f) => at(r + a, u + b, f), box = (x, h, f0, f1) => { for (const s of [-1, 1]) misc.quad(q(s * x, -h, f0), q(s * x, -h, f1), q(s * x, h, f1), q(s * x, h, f0), IRON); misc.quad(q(-x, -h, f0), q(x, -h, f0), q(x, h, f0), q(-x, h, f0), IRON); misc.quad(q(-x, -h, f1), q(x, -h, f1), q(x, h, f1), q(-x, h, f1), IRON); misc.quad(q(-x, h, f0), q(x, h, f0), q(x, h, f1), q(-x, h, f1), IRON); }; box(.19, .52, -.12, .12); for (let n = 0; n < 3; n++) { const c = .33 - n * .33, R = .125, C = [20 + n, g.ph / 100, ax]; misc.quad(q(-R, c - R, -.135), q(R, c - R, -.135), q(R, c + R, -.135), q(-R, c + R, -.135), C); } }
    } }
  T.solidAt ||= () => false; const vt = T.vt, waiting = []; carParks({ S, G, T, ix, road, misc, parked, parkedAt }); if (T.lay) T.lay({ ix, road, misc, parked, parkedAt, walls, tubes }); platforms({ S, G, T, ix, terr, misc, walls, vt, jp: T.region0 === 'jp', U: S / EXT, waiting }); if (T.fence) T.fence({ ix, misc, walls, parked, parkedAt }); const stands = airfield({ S, G, T, ix, terr, road, misc, walls, vt, U: S / EXT });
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
  return { wires, stands, waiting, road: road.done(xfer, S), misc, segs, own, paths, pathPts, walls, tubes, crossings, solid, claims: big.claims, posts: big.posts, feet: big.feet, pathJ, pathSig, pathTop, parked, ix };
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
  T.count = {}; town({ T, vt, terr, solid, crossings, claims, segs, m, tb, SAND, pyr });
  T.homes = new Float32Array(T.homes); return m.done(xfer, S, T.homes);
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
const SHORE = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]]; // the six neighbours a corner of the ground shares triangles with
// Where in a tile there is water: the middles of the squares of a 32 by 32 grid that are wet
const wetSpots = (w, n, S) => { const c = n / 32, o = []; for (let j = 0; j < 32; j++) for (let i = 0; i < 32; i++) if (w[(j * c + c / 2 | 0) * n + (i * c + c / 2 | 0)] > 200) o.push((i + .5) / 32 * S, (j + .5) / 32 * S); return o; };

// ---------------------------------------------------------------- mountain detail
// What the elevation data leaves out, on a grid of n cells. It fades away near roads and houses, whichever tile they
// belong to, and is gentle on fields and in towns.
const SOFT = { [C.ICE]: .4, [C.SAND]: .25, [C.URBAN]: .2, [C.BUILT]: .2, [C.HOUSE]: .2, [C.FARM]: .4, [C.PARK]: .4, [C.WET]: .2, [C.WOOD]: .85, [C.GRASS]: .9, [C.LAKE]: 0, [C.OCEAN]: 0 };
function detail(T, S, n, clsOf, nets, z, x, y) {
  const c = S / n, V = n + 1, far = !nets, P = far ? Math.max(5, Math.round(38 / c) + 3) : Math.max(12, Math.round(38 / c) + 3), /* as many points outside the grid as mountains() asks for, at any latitude */  W = V + 2 * P, B = new Float32Array(W * W), E = 40075016.686 / 2 ** z, k = S / E;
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

// Which close-up tiles inside a far one hold a stretch of some big bridge: [column, row] of an 8 by 8 grid
function bigBridges(vt, S) {
  const len = new Float32Array(64), u = S / EXT; for (const f of vt.transportation || []) if (f.type === 2 && f.props.brunnel === 'bridge' && /^(motorway|trunk|primary|secondary|rail)$/.test(f.props.class)) for (const g of f.geom) for (let i = 2; i < g.length; i += 2) { const L = Math.hypot(g[i] - g[i - 2], g[i + 1] - g[i - 1]) * u, n = Math.max(1, Math.ceil(L / 60)); for (let k = 0; k < n; k++) { const x = lerp(g[i - 2], g[i], (k + .5) / n) / 512 | 0, y = lerp(g[i - 1], g[i + 1], (k + .5) / n) / 512 | 0; if (x >= 0 && y >= 0 && x < 8 && y < 8) len[y * 8 + x] += L / n; } }
  const o = []; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const v = len[y * 8 + x]; let near = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (x + a >= 0 && x + a < 8 && y + b >= 0 && y + b < 8) near = Math.max(near, len[(y + b) * 8 + x + a]); if (v > 450 || (v > 60 && near > 700)) o.push(x, y); } return o;
}
// Only the big bridges of a tile, to be seen from far away: decks, towers, cables and piers, without ground or houses
async function buildSpan(job) {
  const { z, x, y, M } = job, xfer = [], T = { ...(await netAt(z, x, y, M)).T }, { S } = T; await Promise.all([-1, 0, 1].flatMap(i => [-1, 0, 1].map(j => netAt(z, x + i, y + j, M))));
  const G = await buildRoadGraph({ ...T }, (i, j) => netAt(z, i, j, M)); G.ix = roadIndex(G); G.gaps = []; const keep = new Set(); for (const ch of G.chains) if (ch.type === 1 && ch.L > 240 && (ch.rank > 4 || ch.rank === 0)) for (const p of ch.pts) { const k = G.maps.get(p.net.key)?.[p.id] ?? -1; if (k >= 0) keep.add(k); }
  G.lines = G.lines.filter(l => l.br === 1 && !l.tram && l.n.some(i => keep.has(i))); const terr = (a, b) => T.demAt(clamp(a, 0, S), clamp(b, 0, S)), R = roadGeometry(T, G, terr, () => false, xfer); return [{ z, x, y, S, lite: true, road: R.road, misc: R.misc.done(xfer) }, xfer];
}

// ---------------------------------------------------------------- one tile
const ROUND = [20, 0, -20, 0, 0, 20, 0, -20, 14, 14, -14, 14, 14, -14, -14, -14];
// Between its longer steps a build looks up whether anybody still wants the tile: whoever has gone elsewhere need not wait for the last place
let GEN = 0, PICK = 0; const pause = [], bell = new MessageChannel(); bell.port1.onmessage = () => pause.shift()?.();
async function wanted(job) { await new Promise(f => { pause.push(f); bell.port2.postMessage(0); }); if (job.gen !== undefined ? job.gen !== GEN : job.pick !== undefined && job.pick !== PICK && !job.taken) throw new Error('no longer wanted'); }
async function buildTile(job) {
  if (job.lite) return buildSpan(job);
  const { z, x, y, M, far, tex, sat, grid } = job, S = M / 2 ** z, xfer = [];
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + .5) / 2 ** z))) * 180 / Math.PI, bio = biomeAt(z, x, y), asked = far ? null : lotsOf(z, wrapX(z, x), y, S); let T, vt;
  if (far) {
    const dz = z, px = M / (2 ** dz * 256), w = 256, gx0 = x * w, gy0 = y * w, pad = 7; let patch; [vt, patch] = await Promise.all([vtile(z, x, y), demPatch(dz, gx0 - pad, gy0 - pad, w + 2 * pad, w + 2 * pad, .6)]);
    const ocean = (vt.water || []).some(f => f.props.class === 'ocean'); T = { z, x, y, S, pyr: [], demAt: (lx, lz) => { const h = bspline(patch, gx0 + lx / px - .5, gy0 + lz / px - .5); return ocean && h < .6 && h > -400 ? .6 : h; } };
  } else { T = { ...(await netAt(z, x, y, M)).T }; vt = T.vt; } // a copy: what this build hangs on it must not reach the next one
  const biome = await bio, parks = far ? [] : await asked; await wanted(job);
  if (!far) await Promise.all([-1, 0, 1].flatMap(i => [-1, 0, 1].map(j => netAt(z, x + i, y + j, M)))); const t0 = performance.now();
  if (!far) { // a long tunnel is followed tile by tile, each waiting for the last: ask for those further out now, all at once
    const more = new Set(); for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const q = await netAt(z, x + i, y + j, M); for (const f of q?.T.vt.transportation || []) if (f.type === 2 && f.props.brunnel === 'tunnel' && !/path|track|service/.test(f.props.class) && f.props.subclass !== 'subway') for (const g of f.geom) for (const e of [0, g.length - 2]) { const a = i + (g[e] <= 0 ? -1 : g[e] >= EXT ? 1 : 0), b = j + (g[e + 1] <= 0 ? -1 : g[e + 1] >= EXT ? 1 : 0); if (Math.max(Math.abs(a), Math.abs(b)) === 2) more.add(a + ',' + b); } }
    for (const k of [...more].slice(0, 8)) { const [a, b] = k.split(',').map(Number); if (y + b >= 0 && y + b < 2 ** z && !nets.has((x + a) + '/' + (y + b))) nearTile(z, x + a, y + b, M).catch(() => {}); } }
  await wanted(job); const G = far ? null : await buildRoadGraph({ ...T, pins: job.pins, lots: parks }, (i, j) => netAt(z, i, j, M)), t1 = performance.now();
  const holes = []; if (0) for (const l of G.near) if (l.br === 2) for (let i = 1; i < l.n.length; i++) { const a = l.n[i - 1], b = l.n[i]; if (!G.covered[a] === !G.covered[b]) continue; const o = G.covered[a] ? b : a, q = G.covered[a] ? a : b; holes.push([G.nx[o], G.nz[o], G.nx[q], G.nz[q], l.hw + 1.6]); }
  if (G) G.region = styleOf(T.lat, T.lon); const art = await paintGround({ parks, holes, vt, S, far, biome, G, tex, lat, tile: { z, x, y }, sat, get });
  T.crop = art.crop; const clsN = art.clsN, cls = art.cls, clsOf = (lx, lz) => cls[clamp(Math.floor(lz / S * clsN), 0, clsN - 1) * clsN + clamp(Math.floor(lx / S * clsN), 0, clsN - 1)];

  // terrain grid
  const n = far ? 256 : grid, c = S / n, H = new Float32Array((n + 1) * (n + 1)), fine = far ? 2 : 1, D = detail(T, S, n * fine, clsOf, far ? null : await Promise.all([-1, 0, 1].flatMap(i => [-1, 0, 1].map(j => netAt(z, x + i, y + j, M)))), z, x, y), rib = new Int8Array(H.length);
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const k = clsOf(i * c, j * c), o = j * (n + 1) + i, q = j * fine * (n * fine + 1) + i * fine; H[o] = k === C.OCEAN ? 0 : far ? D.H[q] : T.demAt(i * c, j * c) + D.add[q]; rib[o] = D.rib[q] * 127; }
  { // the shore slopes up out of the sea; the height data is too coarse to know where the water ends
    const V = n + 1, D = new Float32Array(H.length).fill(1e3); let any = false; for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) if (clsOf(i * c, j * c) === C.OCEAN) { D[j * V + i] = 0; any = true; }
    if (any) { for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const o = j * V + i; if (i) D[o] = Math.min(D[o], D[o - 1] + 1); if (j) D[o] = Math.min(D[o], D[o - V] + 1, i ? D[o - V - 1] + 1.41 : 1e3, i < n ? D[o - V + 1] + 1.41 : 1e3); } for (let j = n; j >= 0; j--) for (let i = n; i >= 0; i--) { const o = j * V + i; if (i < n) D[o] = Math.min(D[o], D[o + 1] + 1); if (j < n) D[o] = Math.min(D[o], D[o + V] + 1, i < n ? D[o + V + 1] + 1.41 : 1e3, i ? D[o + V - 1] + 1.41 : 1e3); }
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const o = j * V + i, m = D[o] * c * 1.15 + .5, k = D[o] && D[o] < 12 ? clsOf(i * c, j * c) : 0, low = D[o] && D[o] < 12 && k !== C.WET ? Math.min(k === C.SAND ? 1.1 : 2.3, .5 + D[o] * c * (k === C.SAND ? .06 : .17)) : -1e9, want = clamp(H[o], low, Math.max(low, m)); if (D[o] && want !== H[o]) H[o] = lerp(H[o], want, sstep(0, 4, Math.min(i, j, n - i, n - j))); }
      for (let it = 0; it < 4; it++) { const B = H.slice(); for (let j = 2; j < n - 1; j++) for (let i = 2; i < n - 1; i++) { const o = j * V + i, d = D[o]; if (d < 1.2 || d > 16) continue; H[o] = lerp(B[o], (B[o - 1] + B[o + 1] + B[o - V] + B[o + V] + (B[o - V - 1] + B[o - V + 1] + B[o + V - 1] + B[o + V + 1]) * .7) / 6.8, .75 * sstep(16, 9, d) * sstep(1, 5, Math.min(i, j, n - i, n - j))); } } /* a cliff is one face, not a row of pillars */ } // and stands a little clear of it, down to the smallest island
  }
  const low = !far && T.lat > 51.3 && T.lat < 53.55 && T.lon > 3.4 && T.lon < 7.15 ? 2.1 : 0; // Dutch canals: the height data has them level with the quays, but a boat fits under the bridges there
  // the picture of what kind of ground lies where has every street a little too wide, which hides narrow canals: the map of the water knows better
  const inland = !far && art.water && !(vt.water || []).some(f => f.props.class === 'ocean'), wetAt = (x, z) => { const q = art.waterN; return art.water[clamp(z / S * q | 0, 0, q - 1) * q + clamp(x / S * q | 0, 0, q - 1)] > 200; };
  // is this corner of the ground under water? A canal can be narrower than the grid: right at its edge counts as in it where water lies round about
  const damp = (i, j) => { const k = clsOf(i * c, j * c); if (k === C.LAKE || k === C.OCEAN) return true; if (!inland) return false; if (wetAt(i * c, j * c)) return true; const q = art.waterN, x = clamp(i * c / S * q | 0, 2, q - 3), z = clamp(j * c / S * q | 0, 2, q - 3), w = art.water; if (w[z * q + x] < 136 && !(w[z * q + x - 1] > 200 && w[z * q + x + 1] > 200) && !(w[z * q - q + x] > 200 && w[z * q + q + x] > 200)) return false; let m = 0; for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) if (w[(z + a) * q + x + b] > 200) m++; return m > 9; };
  if (!far) { T.wetAt = wetAt; T.inland = inland; } let lake = null; { // rivers and lakes lie flat: drop them to their lowest nearby bank, then smooth along the water
    const W = new Uint8Array(H.length); let any = 0; for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) if (clsOf(i * c, j * c) === C.LAKE || inland && damp(i, j)) { W[j * (n + 1) + i] = 1; any++; }
    if (any) { const R = Math.max(2, Math.round((far ? 260 : 46) / c)), V = n + 1; let A = Float32Array.from(H), B = A.slice(); for (const [dx, dy] of [[1, 0], [0, 1]]) { for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const o = j * V + i; if (!W[o]) continue; let m = A[o]; for (let k = -R; k <= R; k++) { const x = i + k * dx, y = j + k * dy; if (x < 0 || y < 0 || x > n || y > n) continue; const q = y * V + x; if (W[q] && A[q] < m) m = A[q]; } B[o] = m; } [A, B] = [B, A]; B.set(A); }
      for (let it = 0; it < 14; it++) { for (let j = 1; j < n; j++) for (let i = 1; i < n; i++) { const o = j * V + i; if (!W[o]) continue; let s = A[o] * 2, w = 2; for (const q of [o - 1, o + 1, o - V, o + V]) if (W[q]) { s += A[q]; w++; } B[o] = s / w; } [A, B] = [B, A]; }
      // and no steeper than a rapid
      if (!far) { const k = .02 * c; for (let it = 0; it < 4; it++) { for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const o = j * V + i; if (!W[o]) continue; if (i && W[o - 1]) A[o] = Math.min(A[o], A[o - 1] + k); if (j && W[o - V]) A[o] = Math.min(A[o], A[o - V] + k); if (i && j && W[o - V - 1]) A[o] = Math.min(A[o], A[o - V - 1] + k * 1.4); if (i < n && j && W[o - V + 1]) A[o] = Math.min(A[o], A[o - V + 1] + k * 1.4); } for (let j = n; j >= 0; j--) for (let i = n; i >= 0; i--) { const o = j * V + i; if (!W[o]) continue; if (i < n && W[o + 1]) A[o] = Math.min(A[o], A[o + 1] + k); if (j < n && W[o + V]) A[o] = Math.min(A[o], A[o + V] + k); if (i < n && j < n && W[o + V + 1]) A[o] = Math.min(A[o], A[o + V + 1] + k * 1.4); if (i && j < n && W[o + V - 1]) A[o] = Math.min(A[o], A[o + V - 1] + k * 1.4); } } }
      // On the edge of the tile the level comes from the heights along that edge alone, which the tile next door sees as well
      const E = far ? null : new Float32Array(H.length).fill(1e9); if (E) for (const [s, d] of [[0, 1], [n * V, 1], [0, V], [n, V]]) for (let i = 0; i <= n;) { if (!W[s + i * d]) { i++; continue; } let e = i; while (e < n && W[s + (e + 1) * d]) e++; const m = e - i + 1; let a = new Float32Array(m), b = a; for (let k = 0; k < m; k++) { let v = 1e9; for (let q = Math.max(0, k - R * 2); q <= Math.min(m - 1, k + R * 2); q++) v = Math.min(v, H[s + (i + q) * d]); a[k] = v; } for (let it = 0; it < 14; it++) { b = a.slice(); for (let k = 0; k < m; k++) b[k] = (a[Math.max(0, k - 1)] + 2 * a[k] + a[Math.min(m - 1, k + 1)]) / 4; a = b; } for (let k = 0; k < m; k++) { const o = s + (i + k) * d; if ((i + k) % n) E[o] = a[k]; } i = e + 1; }
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const o = j * V + i; if (!W[o]) continue; if (far) { H[o] = A[o] - low; continue; } const m = Math.min(i, j, n - i, n - j); if (m > 14) { H[o] = A[o] - low; continue; } let e = E[m === i ? j * V : m === n - i ? j * V + n : m === j ? i : n * V + i]; if (e > 1e8) e = m ? A[o] : H[o]; H[o] = lerp(e, A[o], sstep(0, 14, m)) - low; } lake = [W, H.slice()]; }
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
      if (l.br === 1) return; const flat = l.hw + 1.7 + c * 1.45 + (l.pk === 1 ? 4.6 : 0), touched = [];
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
    for (let i = 0; i < H.length; i++) H[i] = lo[i] < 1e8 ? lo[i] > ub[i] + .4 ? ub[i] + .4 : lo[i] : Math.min(Math.max(H[i], lb[i]), ub[i]); // a road's own strip keeps its height, except close above a lower one: there its wall comes down to the ground, and no ground may stick out through the wall
    for (let i = 0; i < H.length; i++) if (cap[i] < H[i]) H[i] = cap[i];
    G.ix = roadIndex(G); if (lake) for (let i = 0; i < H.length; i++) if (lake[0][i] && H[i] > lake[1][i]) { let on = false; if (lo[i] < 1e8) G.ix.each(i % (n + 1) * c, (i / (n + 1) | 0) * c, (s, y, d) => { if (!s.br && d < s.hw + 1.2) on = true; }); if (!on) H[i] = lake[1][i]; } // the bank beside a road is not heaped up into the water, only a causeway stands in it
    G.gaps = medianGaps(G, T); for (const { p, q, w } of G.gaps) { const ex = q[0] - p[0], ez = q[2] - p[2], L2 = ex * ex + ez * ez || 1, r = w + c * 1.42, R = r + 9; for (let j = Math.max(0, Math.ceil((Math.min(p[2], q[2]) - R) / c)); j <= Math.min(n, Math.floor((Math.max(p[2], q[2]) + R) / c)); j++) for (let k = Math.max(0, Math.ceil((Math.min(p[0], q[0]) - R) / c)); k <= Math.min(n, Math.floor((Math.max(p[0], q[0]) + R) / c)); k++) { const qx = k * c - p[0], qz = j * c - p[2], t = clamp((qx * ex + qz * ez) / L2, 0, 1), d = Math.hypot(qx - ex * t, qz - ez * t); if (d > R) continue; const o = j * (n + 1) + k, h = lerp(p[1], q[1], t) - .42, e = Math.max(0, d - r) * .5; if (lo[o] < 1e8) continue; H[o] = clamp(H[o], h - e, h + e); } } // level ground under the paved gaps
  }
  const terr = (lx, lz) => { const u = clamp(lx / c, 0, n - 1e-4), v = clamp(lz / c, 0, n - 1e-4), i = u | 0, j = v | 0, fu = u - i, fv = v - j, o = j * (n + 1) + i, a = H[o], b = H[o + 1], d = H[o + n + 1], e = H[o + n + 2]; return fu + fv < 1 ? a + (b - a) * fu + (d - a) * fv : e + (d - e) * (1 - fu) + (b - e) * (1 - fv); };

  // terrain mesh with a skirt to hide seams
  let wet = null; { const L = []; for ( // the level most of the water lies at: a reservoir up on a hill does not lift the harbour below it
      let i = 0; i < art.water.length; i += 97) if (art.water[i] > 200) { const lx = (i % art.waterN + .5) / art.waterN * S, lz = ((i / art.waterN | 0) + .5) / art.waterN * S; L.push(H[Math.round(lz / c) * (n + 1) + Math.round(lx / c)]); } if (L.length) { L.sort((a, b) => a - b); wet = L.filter(v => Math.abs(v) < .3).length > L.length * .22 ? 0 : L[L.length >> 1]; } else if (art.water.some(v => v > 200)) wet = hmid(H); if (wet !== null && Math.abs(wet) < .8) wet = 0; }
  // the level of the water at and just beyond its edge: it must not climb the bank with the ground
  let wy = null; if (!far && wet !== null) { const W = n + 1, on = new Uint8Array(W * W); wy = H.slice(); for (let j = 0, o = 0; j <= n; j++) for (let i = 0; i <= n; i++, o++) if (damp(i, j)) on[o] = 1; for (let r = 1; r < 4; r++) for (let j = 0, o = 0; j <= n; j++) for (let i = 0; i <= n; i++, o++) { if (on[o]) continue; let m = 1e9; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = i + a, y = j + b, q = o + b * W + a; if (x >= 0 && y >= 0 && x <= n && y <= n && on[q] && on[q] <= r && wy[q] < m) m = wy[q]; } if (m < 1e8) { on[o] = r + 1; wy[o] = Math.min(m, H[o]); } } }
  const out0 = {}, V = (n + 1) * (n + 1), sk = 4 * n, pos = new Float32Array((V + sk) * 3), nor = new Float32Array((V + sk) * 3);
  let hmin = 1e9, hmax = -1e9;
  // The grid is too coarse to follow a quay. The ground under the water next to it goes down just so far that it comes up through the
  // surface where the map has the shore; only the picture knows of this, everything that floats keeps to H
  let bed = null; if (wy && wet !== null) { bed = H.slice(); const V = n + 1, q = art.waterN, M = (x, z) => { const u = clamp(x / S * q - .5, 0, q - 1.001), v = clamp(z / S * q - .5, 0, q - 1.001), i = u | 0, j = v | 0, a = u - i, b = v - j, o = j * q + i, w = art.water; return (w[o] * (1 - a) + w[o + 1] * a) * (1 - b) + (w[o + q] * (1 - a) + w[o + q + 1] * a) * b; }, W = new Uint8Array(V * V); for (let j = 0, o = 0; j <= n; j++) for (let i = 0; i <= n; i++, o++) W[o] = damp(i, j) ? 1 : 0;
    for (let j = 1; j < n; j++) for (let i = 1; i < n; i++) { const o = j * V + i; if (!W[o]) continue; let d = 0; for (const [a, b] of SHORE) { const k = o + b * V + a; if (W[k] || H[k] - wy[o] < .1) continue; let t = 1, was = M(i * c, j * c); for (let s = 1; s <= 6; s++) { const v = M((i + a * s / 6) * c, (j + b * s / 6) * c); if (v < 191.5) { t = (s - 1 + clamp((was - 191.5) / (was - v || 1), 0, 1)) / 6; break; } was = v; } t = Math.min(t, .93); d = Math.max(d, Math.min(7, (H[k] - wy[o]) * t / (1 - t))); } if (d > bed[o] - H[o]) bed[o] = Math.min(H[o], wy[o] - d); } }
  for (let j = 0, o = 0; j <= n; j++) for (let i = 0; i <= n; i++, o++) {
    const h = H[o]; hmin = Math.min(hmin, h); hmax = Math.max(hmax, h);
    pos[o * 3] = i * c; pos[o * 3 + 1] = bed ? bed[o] : h; pos[o * 3 + 2] = j * c;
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
  const out = { wet, spots: wetSpots(art.water, art.waterN, S), z, x, y, S, far, n, H, hmin, hmax, lat, lon: T.lon, relief, reliefN: n * fine, rib: out0.rib, wy: wy && Float32Array.from({ length: V + sk }, (_, i) => wy[i < V ? i : rim[i - V]]), terrain: { position: pos, normal: nor16, uv: uv16 }, bitmap: art.bitmap, shift: art.shift, wb: art.wb, water: art.water, waterN: art.waterN };
  if (art.crop) { for (let i = 0; i < art.crop.length; i++) if (art.cls[i] !== C.FARM) art.crop[i] = 0; out.crop = art.crop; out.cropN = clsN; xfer.push(art.crop.buffer); } /* not on the roads, the yards and the houses in a field */
  out.ms = [t1 - t0, ...(G?.time || [])];
  out.places = (vt.place || []).filter(f => /^(city|town|village|suburb|hamlet|island)$/.test(f.props.class)).map(f => ({ n: f.props['name:en'] || f.props['name:latin'] || f.props.name, c: f.props.class, x: f.geom[0][0] / EXT * S, z: f.geom[0][1] / EXT * S }));
  out.runways = (vt.aeroway || []).filter(f => f.type === 2 && f.props.class === 'runway').flatMap(f => f.geom).map(g => { const n = g.length; return [g[0], g[1], g[n - 2], g[n - 1]].map(v => v / EXT * S); }).filter(r => Math.hypot(r[2] - r[0], r[3] - r[1]) > 40);
  if (out.wy) xfer.push(out.wy.buffer);
  if (!far) out.stations = (vt.poi || []).filter(f => f.type === 1 && f.props.class === 'railway' && f.props.subclass !== 'subway_entrance').map(f => [f.geom[0][0] / EXT * S, f.geom[0][1] / EXT * S, f.props['name:en'] || f.props['name:latin'] || f.props.name || '', f.props.subclass]);
  if (!far) out.bells = (vt.poi || []).filter(f => f.type === 1 && f.props.class === 'place_of_worship' && /christian|buddhist/.test(f.props.subclass || '')).map(f => [f.geom[0][0] / EXT * S, f.geom[0][1] / EXT * S, f.props.subclass === 'buddhist' ? 'jp' : '', (f.props.rank || 99) < 8]);
  if (far) { out.big = bigBridges(vt, S); return [out, xfer]; } const t2 = performance.now(); out.ms.push(Math.round(t2 - t1));

  await wanted(job);
  // roads, bridges, tunnels
  if (art.photo) { const off = (vt.landuse || []).filter(f => f.type === 3 && /school|college|university|cemetery|stadium|pitch|playground|track|zoo|quarry|theme_park/.test(f.props.class)).flatMap(f => polygons(f.geom).map(p => p[0].map(v => v / EXT * S))); for (const f of vt.transportation || []) if (f.type === 3) for (const p of polygons(f.geom)) off.push(p[0].map(v => v / EXT * S)); /* squares and other places for people on foot */ let built = 0; for (const f of vt.building || []) if (f.type === 3) for (const r of f.geom) built += Math.abs(ringArea(r)); const old = /uk|fr|eu|med|nord|me/.test(styleOf(T.lat, T.lon)) && built / EXT / EXT > .16; T.roof = roofReader(art.photo, S); if ((vt.landuse || []).some(f => f.props.class === 'industrial')) T.hue = hueMap(art.photo, S); const rest = [], not = (x, z) => off.some(r => inPoly(r, x, z)); if (!old) parks.push(...spotLots({ rest, not, roofs: (vt.building || []).filter(f => f.type === 3 && !f.props.hide_3d).flatMap(f => f.geom.filter(r => ringArea(r) > 0 || f.geom.length === 1)).map(r => Array.from(r, v => v / EXT * S)), photo: art.photo, S, G, clsAt: clsOf, urban: k => k === C.URBAN || k === C.BARE, known: parks })); if (rest.length) { const ms = [], more = await baysIn({ ms, get, tile: { x, y }, S, shift: art.shift || [0, 0], rest, not, known: parks }); out.bays = [...ms, rest.length, ...more.map(q => [(q.p[0][0] + q.p[0][4]) / 2 | 0, (q.p[0][1] + q.p[0][5]) / 2 | 0, Math.round(q.A)])]; parks.push(...more); } art.photo = null; const q = clsN / S; for (const { p: [r], seen } of parks) if (seen) { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); } for (let b = Math.max(0, z0 * q | 0); b <= Math.min(clsN - 1, z1 * q); b++) for (let a = Math.max(0, x0 * q | 0); a <= Math.min(clsN - 1, x1 * q); a++) if (cls[b * clsN + a] !== C.HOUSE && inPoly(r, (a + .5) / q, (b + .5) / q)) cls[b * clsN + a] = C.BUILT; } } // no trees on them
  T.inLot = (x, z) => parks.some(({ p, bb }) => x > bb[0] && z > bb[1] && x < bb[2] && z < bb[3] && inPoly(p[0], x, z)); for (const q of parks) { const r = q.p[0]; let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (let i = 0; i < r.length; i += 2) { a = Math.min(a, r[i]); b = Math.min(b, r[i + 1]); c = Math.max(c, r[i]); d = Math.max(d, r[i + 1]); } q.bb = [a, b, c, d]; }
  { const m = new Map(); if (!far && G.paint.some(p => p.br)) for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) if (i || j) m.set(i + ',' + j, (await netAt(z, x + i, y + j, M))?.paint); T.nextPaint = (i, j) => m.get(i + ',' + j); }
  T.lay = o => { const { near, ...count } = brooks({ S, G, vt, terr, ...o }); T.brook = near; out.brooks = count; { const cuts = o.tubes.map(c => { const ex = c[4] - c[0], ez = c[6] - c[2], L2 = ex * ex + ez * ez || 1; return { c, ex, ez, L2, w: c[3] * Math.sqrt(L2) }; }); T.hollow = cuts.length ? (x, y, z) => { for (let i = 0; i < cuts.length; i++) { const { c, ex, ez, L2, w } = cuts[i], px = x - c[0], pz = z - c[2]; if (!(Math.abs(px * ez - pz * ex) < w)) continue; const u = (px * ex + pz * ez) / L2; if (u < -.03 || u > 1.03) continue; const h = c[1] + (c[5] - c[1]) * clamp(u, 0, 1); if (y > h - .3 && y < h + c[7]) return true; } return false; } : null; } out.lots = lots({ S, G, T, n, terr, list: parks, green: (a, b) => { const k = clsOf(a, b); return k === C.PARK || k === C.WOOD || k === C.LAKE || k === C.OCEAN; }, ...o }); out.walks = walks({ S, G, T, n, vt, terr, ...o }); T.decks = out.walks.decks; delete out.walks.decks; }; T.fence = o => { out.fences = fences({ S, G, T, vt, terr, dry: (a, b) => { const k = clsOf(a, b); return k === C.LAKE || k === C.OCEAN; }, field: (a, b) => { const k = clsOf(a, b); return k === C.FARM || k === C.GRASS || k === C.BARE; }, ...o }); out.drives = G.into.ways; out.works = works({ S, G, T, vt, terr, misc: o.misc, walls: o.walls, hue: T.hue, lots: parks }); T.hue = null; };
  { const reg = styleOf(T.lat, T.lon); let small = 0, n = 0; for (const f of vt.building || []) if (f.type === 3) { n += f.geom.length; if ((f.props.render_height || 5) < 11) small += f.geom.length; } T.region0 = reg; T.solidAt = (a, b) => { const k = clsOf(a, b); return k === C.HOUSE || k === C.LAKE || k === C.OCEAN; }; T.wired = reg === 'jp' ? 2 : /us|la|sea|in|au/.test(reg) && n > 20 && small / n > (reg === 'us' || reg === 'au' ? .72 : .4) ? 1 : 0; }
  const R = roadGeometry(T, G, terr, (lx, lz) => { let u = 0; for (let i = 0; i < 16; i += 2) { const k = clsOf(lx + ROUND[i], lz + ROUND[i + 1]); if ((k === C.URBAN || k === C.HOUSE) && ++u > 2) return true; } return false; }, xfer);
  out.feet = new Float32Array(R.feet.flat()); out.road = R.road; out.paths = R.paths; out.pathPts = new Float32Array(R.pathPts); out.pathJ = new Float32Array(R.pathJ); out.pathSig = new Uint8Array(R.pathSig); out.pathTop = new Uint8Array(R.pathTop); out.parked = new Float32Array(R.parked);
  { // Where people walk. A path that runs along a road moves to its kerb, one that crosses a small street is marked as a
    // crossing, and one that would lead over a big road is cut there.
    // Over water it is cut as well; on the deck of a bridge or a jetty people walk at its height
    const pts = [], ix = [], xs = [], ys = [], sunk = (x, z) => { const k = clsOf(x, z); return k === C.LAKE || k === C.OCEAN || inland && wetAt(x, z); }, road = (x, z, m = .35) => { let b = null; const h = terr(clamp(x, 0, S), clamp(z, 0, S)); R.ix.each(x, z, (s, y, d) => { if (s.rail && d < 2.2 && Math.abs(y - h) < 2) b ||= { s, d, rail: 1, e: 2.2 }; if (s.rail || s.cov || s.rank < 2 || Math.abs(y - h) > 2.2 || d > s.hw + m) return; if (!b || s.rank > b.s.rank) b = { s, d, e: s.hw }; }); return b; };
    for (const { p, w } of T.decks || []) { let L = 0; const at = pts.length / 2; p.forEach(([x, y, z], i) => { const a = p[i - 1]; const k = a ? Math.max(1, Math.round(Math.hypot(x - a[0], z - a[2]) / 2.5)) : 1; for (let j = 1; j <= k; j++) { const t = j / k; pts.push(a ? lerp(a[0], x, t) : x, a ? lerp(a[2], z, t) : z); ys.push(a ? lerp(a[1], y, t) : y); xs.push(0); } if (a) L += Math.hypot(x - a[0], z - a[2]); }); if (L > 12) ix.push(at, pts.length / 2 - at, Math.max(1, w * 2)); else { pts.length = at * 2; ys.length = xs.length = at; } }
    for (const { g, w, br } of G.paint) { if (br) continue; let run = []; const flush = () => { while (run.length && run[run.length - 1][2] === 1) run.pop(); while (run.length && run[0][2] === 1) run.shift(); let L = 0; for (let i = 1; i < run.length; i++) L += Math.hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]); if (L > 24) { ix.push(pts.length / 2, run.length, w); for (const p of run) { pts.push(p[0], p[1]); xs.push(p[2]); ys.push(-1e4); } } run = []; };
      for (let i = 2; i < g.length; i += 2) { const ax = g[i - 2] * G.U, az = g[i - 1] * G.U, bx = g[i] * G.U, bz = g[i + 1] * G.U, L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / 2.5)); for (let j = i === 2 ? 0 : 1; j <= n; j++) { let x = lerp(ax, bx, j / n), z = lerp(az, bz, j / n); if (x < 0 || z < 0 || x > S || z > S || sunk(x, z) || T.hollow?.(x, terr(x, z), z) && !T.brook?.(x, z)) { flush(); continue; } let r = road(x, z), cross = 0;
        if (r) { const s = r.s, ex = s.bx - s.ax, ez = s.bz - s.az, E = Math.hypot(ex, ez) || 1, along = Math.abs((bx - ax) * ex + (bz - az) * ez) / (L || 1) / E; if (along > .75) { const u = clamp(((x - s.ax) * ex + (z - s.az) * ez) / E / E, 0, 1), cx = s.ax + ex * u, cz = s.az + ez * u, sd = (x - cx) * -ez + (z - cz) * ex < 0 ? -1 : 1, o = s.hw + 1; x = cx - ez / E * sd * o; z = cz + ex / E * sd * o; if (road(x, z)) { flush(); continue; } } else if (s.rank > 4 || r.rail) { flush(); continue; } else cross = 1; }
        run.push([x, z, cross || (road(x, z, 2.2) ? 2 : 0)]); // 2: right beside the kerb, single file
        } }
      flush(); }
    out.walkPts = new Float32Array(pts); out.walkIx = ix; out.walkX = Uint8Array.from(xs); out.walkY = Float32Array.from(ys);
    // and for every point of every street, whether there is room for a pavement on its left (1) and right (2)
    const P = out.pathPts, side = new Uint8Array(P.length / 3); for (const p of out.paths) { if (!p.town || p.kind > 2 || p.rank < 2 || p.br) continue; const e = p.tight ? p.hw - .3 : p.hw + (p.sw > 2 ? 2.35 : 1); for (let i = 0; i < p.n; i++) { const k = p.o + i, a = (p.o + Math.max(0, i - 1)) * 3, b = (p.o + Math.min(p.n - 1, i + 1)) * 3, dx = P[b] - P[a], dz = P[b + 1] - P[a + 1], l = Math.hypot(dx, dz) || 1; for (const s of [-1, 1]) { const x = P[k * 3] - dz / l * s * e, z = P[k * 3 + 1] + dx / l * s * e; let ok = 1; R.ix.each(x, z, (q, y, d) => { if (Math.abs(y - P[k * 3 + 2]) > 2.2 || q.cov) return; if (q.rail ? d < 2.2 : q.rank > 1 && d < q.hw - (p.tight ? .6 : 0) && Math.hypot(q.ax - P[k * 3], q.az - P[k * 3 + 1]) + Math.hypot(q.bx - P[k * 3], q.bz - P[k * 3 + 1]) > Math.hypot(q.bx - q.ax, q.bz - q.az) + .4) ok = 0; }); if (ok) side[k] |= s < 0 ? 1 : 2; } } } out.pathSide = side; }
  // places for airliners to park: spread over the aprons, clear of their edges
  out.stands = R.stands; out.waiting = R.waiting; out.plats = new Float32Array((T.plats || []).flatMap(p => p.q.slice(1).flatMap((b, i) => [...p.q[i], ...b, p.w]))); xfer.push(out.plats.buffer); /* middle lines of the platforms: x, z, height at both ends, half width */  out.segs = new Float32Array(R.segs.slice(0, R.own)); out.tubes = new Float32Array(R.tubes.flat());
  const W = R.walls;
  out.misc = R.misc.done(xfer, S); out.wires = R.wires.length ? new Float32Array(R.wires) : null; if (out.wires) xfer.push(out.wires.buffer);
  out.ms.push(Math.round(performance.now() - t2)); out.building = buildings(T, vt, terr, R.solid, xfer, R.crossings, Object.assign(R.claims, { posts: [...(R.posts || []), ...(R.feet || [])] }), R.segs); out.homes = T.homes; T.homes = T.dens = null; xfer.push(out.homes.buffer);
  out.walls = new Float32Array(W.flat()); out.fronts = T.fronts(); out.region = T.region; xfer.push(out.fronts.buffer);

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
  const P = []; P[C.WOOD] = .62; P[C.GRASS] = .035 * lush + .004; P[C.PARK] = .11; P[C.URBAN] = .045 * (.3 + lush); P[C.FARM] = .003; P[C.SCRUB] = .07; P[C.BARE] = T.lon < -102 && T.lon > -118.5 && lat > 24 && lat < 35.5 ? .012 : .02 * lush; P[C.WET] = .05;
  const grows = flora({ lat, lon: T.lon, reg: T.region0, tx: x, ty: y, S });
  const tl = 3900 - Math.abs(lat) * 38 - Math.max(0, Math.abs(lat) - 40) * 26; // rough tree line
  for (let j = 0; j < gn; j++) for (let i = 0; i < gn; i++) {
    const h1 = hash(i * 1.31 + j * 57.7 + x * 3.1 + y * 7.7), h2 = hash(h1 * 913 + 3), h3 = hash(h2 * 713 + 5), h4 = hash(h3 * 517 + 9), tx = (i + h1) * g2, tz = (j + h2) * g2, k = clsOf(tx, tz);
    let p = P[k]; if (!p || h3 > p) continue;
    const u = tx / c | 0, v = tz / c | 0, o = v * (n + 1) + u; if (nor[o * 3 + 1] < .72) continue;
    if (T.yardAt?.(tx, tz) || T.brook?.(tx, tz, 1.6) || mouths.some(m => Math.hypot(tx - m[0], tz - m[1]) < m[2])) continue; const ty = terr(tx, tz); if (roofed(tx, tz, ty) || R.feet.some(f => Math.hypot(tx - f[0], tz - f[1]) < f[2])) continue; { const q = art.waterN, w = (a, b) => art.water[clamp((tz + b) / S * q | 0, 0, q - 1) * q + clamp((tx + a) / S * q | 0, 0, q - 1)] > 170; if (w(0, 0) || w(2.5, 0) || w(-2.5, 0) || w(0, 2.5) || w(0, -2.5)) continue; } /* nor in the water */ { let bad = false; R.ix.each(tx, tz, (s, y, d) => { if (!s.cov && s.rank && d < s.hw + (s.rank > 5 ? 2.2 : 1.2) + (k === C.WOOD ? .8 : 0) && ty < y + 2.5 && ty + 9 > y) bad = true; }); if (bad) continue; } // the painted map is coarse: no trunk in or against a carriageway
    if (ty > tl + h4 * 200 && k !== C.WOOD) continue;
    const wet = !!art.water && [[9, 0], [-9, 0], [0, 9], [0, -9]].some(([a, b]) => art.water[clamp((tz + b) / S * art.waterN | 0, 0, art.waterN - 1) * art.waterN + clamp((tx + a) / S * art.waterN | 0, 0, art.waterN - 1)] > 170), [type, tone] = grows(tx, tz, ty, k, wet, h1, h4);
    bins[Math.min(CH - 1, tz / S * CH | 0) * CH + Math.min(CH - 1, tx / S * CH | 0)].push(tx, ty - .15, tz, (k === C.SCRUB ? .3 : k === C.WOOD ? .92 : .7) + h4 * (k === C.WOOD ? .75 : .6), type, tone);
  }
  T.yardAt = T.brook = T.hollow = null; out.local = T.count; for (const b of bins) { const n = new Map(); for (let i = 4; i < b.length; i += 6) n.set(b[i], (n.get(b[i]) || 0) + 1); for (let i = 4; i < b.length; i += 6) if (n.get(b[i]) < 3 && b[i] && b[i] !== 13 && b[i] !== 22 && b[i] !== 43 && b[i] !== 46 && b[i] !== 47) b[i] = 0; } /* every kind in a square is drawn by itself: not worth it for one or two trees */ out.trees = bins.map(b => { const f = new Float32Array(b); xfer.push(f.buffer); return f; });
  const tc = []; for (const b of bins) for (let i = 0; i < b.length; i += 6) if (b[i + 3] > .6 && b[i + 4] !== 12 && b[i + 4] !== 35 && b[i + 4] !== 46) tc.push(b[i], b[i + 2], b[i + 1], .22 + b[i + 3] * (b[i + 4] === 22 || b[i + 4] === 20 || b[i + 4] === 43 ? 1.1 : .18));
  out.treeCol = new Float32Array(tc); xfer.push(out.treeCol.buffer);
  const lb = (a, n, ix, m) => i => { const o = i * n, x0 = a[o], z0 = a[o + 1], x1 = a[o + ix], z1 = a[o + ix + 1], e = m(o); return [Math.min(x0, x1) - e, Math.min(z0, z1) - e, Math.max(x0, x1) + e, Math.max(z0, z1) + e]; };
  out.cell = CELL;
  out.segGrid = gridIndex(S, out.segs.length / 10, lb(out.segs, 10, 3, o => out.segs[o + 6] + (out.segs[o + 8] === 2 ? 3.5 : out.segs[o + 7] % 1 === .5 ? 2.9 : 1.7)), xfer);
  out.wallGrid = gridIndex(S, out.walls.length / 6, lb(out.walls, 6, 2, () => 3), xfer);
  out.nameGrid = gridIndex(S, out.nameSegs.length / 5, lb(out.nameSegs, 5, 2, () => 14), xfer);
  out.treeGrid = gridIndex(S, tc.length / 4, i => [tc[i * 4] - 3, tc[i * 4 + 1] - 3, tc[i * 4] + 3, tc[i * 4 + 1] + 3], xfer);
  out.cls = cls; out.clsN = clsN;
  xfer.push(out.pathJ.buffer, out.pathSig.buffer, out.pathTop.buffer, out.parked.buffer, out.walkPts.buffer, out.walkX.buffer, out.walkY.buffer, out.pathSide.buffer, out.pathPts.buffer, out.segs.buffer, out.tubes.buffer, out.walls.buffer, out.nameSegs.buffer, cls.buffer);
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

// Tiles built before anybody asked for them, round a place just picked on the map
const early = new Map(), nameOf = m => [m.z, m.x, m.y, m.M, m.tex, m.grid, m.sat].join();
// The metro below a tile that is already there: its tracks go on behind those of the city above, numbered on
async function buildCave(job) {
  const { z, x, y, M } = job, S = M / 2 ** z, xfer = [], nine = await Promise.all([-1, 0, 1].flatMap(i => [-1, 0, 1].map(async j => [i, j, await netAt(z, x + i, y + j, M)]))), nets = nine.filter(n => n[2]), pins = []; await wanted(job); const t0 = performance.now(), T = nets.find(n => !n[0] && !n[1])[2].T;
  const netOf = (i, j) => netAt(z, i, j, M); for (const [i, j, n] of nets) if (n.lines.some(l => l.sub === 2 && l.br === 2)) for (const [a, b, h] of await metroEnds(netOf, n)) { const x = a + i * S, z = b + j * S; if (!job.pins?.some(p => Math.hypot(p[0] - x, p[1] - z) < 4)) pins.push([x, z, h]); } pins.push(...(job.pins || []));
  const D = underground({ S, T, nets, main: job.main, pins }); if (!D) return [null, xfer]; const t1 = performance.now(), C = dig({ S, T, D, Mesh, region: styleOf(T.lat, T.lon) }), n = C.pathPts.length / 3, f = (A, v, k = 1) => new A(n * k).fill(v), s0 = job.segs.length / 10, segs = new Float32Array(job.segs.length + C.segs.length); segs.set(job.segs); segs.set(C.segs, job.segs.length); for (const p of C.paths) p.s += s0;
  const out = { rails: C.rails.done(xfer, S), misc: C.m.done(xfer, S), paths: C.paths, pathPts: new Float32Array(C.pathPts), pathJ: f(Float32Array, 999), pathSig: f(Uint8Array, 0), pathTop: f(Uint8Array, 0), pathSide: f(Uint8Array, 0), pathNm: f(Int16Array, -1), segs, waiting: new Float32Array(C.waiting), signs: new Float32Array(C.signs), stops: C.stops, names: C.names, cols: C.cols };
  out.segGrid = gridIndex(S, segs.length / 10, i => { const o = i * 10, e = segs[o + 6] + (segs[o + 8] === 2 ? 3.5 : segs[o + 7] % 1 === .5 ? 2.9 : 1.7); return [Math.min(segs[o], segs[o + 3]) - e, Math.min(segs[o + 1], segs[o + 4]) - e, Math.max(segs[o], segs[o + 3]) + e, Math.max(segs[o + 1], segs[o + 4]) + e]; }, xfer); for (const k of ['pathPts', 'segs', 'waiting', 'signs']) xfer.push(out[k].buffer); out.ms = [Math.round(t1 - t0), Math.round(performance.now() - t1)]; return [out, xfer];
}
onmessage = async e => {
  const m = e.data;
  if (m.init) { vectorURL = m.init; return; } if (m.forget) { cache.clear(); nets.clear(); return; }
  if (m.gen !== undefined && !m.id) { GEN = m.gen; return; }
  if (m.prime) { early.clear(); const j = m.prime, k = nameOf(j); j.pick = ++PICK; busy++; const p = buildTile(j).finally(() => { if (!--busy) tidy(); }); early.set(k, { p, j }); p.catch(() => { if (early.get(k)?.p === p) early.delete(k); }); return; }
  const k = m.far || m.lite || m.cave || m.pins?.length ? '' : nameOf(m), was = early.get(k); early.delete(k); if (was) was.j.taken = true; busy++;
  try { const [out, xfer] = await (m.cave ? buildCave(m) : was?.p || buildTile(m)); postMessage({ id: m.id, ok: 1, tile: out }, [...new Set(xfer)]); }
  catch (err) { postMessage({ id: m.id, ok: 0, error: String(err && err.stack || err) }); }
  finally { if (!--busy) tidy(); }
};
