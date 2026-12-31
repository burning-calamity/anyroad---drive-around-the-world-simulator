// Paints a tile's ground: a colour image, a land-class grid (for trees, grip and dust) and a water mask.
import { photoShift } from './aerial.js';
import { polygons, ringArea } from './mvt.js';
import { streams } from './fords.js';

export const C = { BARE: 0, GRASS: 1, WOOD: 2, FARM: 3, SAND: 4, ROCK: 5, ICE: 6, URBAN: 7, BUILT: 8, LAKE: 9, WET: 10, SCRUB: 11, OCEAN: 12, PARK: 13, HOUSE: 14 };
const EXT = 4096;
const css = c => `rgb(${c.map(v => Math.round(Math.max(0, Math.min(255, v)))).join()})`;
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const h1 = n => { n = Math.sin(n * 91.7) * 43758.5; return n - Math.floor(n); };

// class -> [land class, colour, share of local biome colour]
const COVER = {
  wood: [C.WOOD, [74, 98, 52], .25], grass: [C.GRASS, [124, 146, 78], .4], farmland: [C.FARM, [168, 160, 100], .4],
  sand: [C.SAND, [222, 202, 156], .1], rock: [C.ROCK, [142, 134, 124], .3], ice: [C.ICE, [236, 242, 247], 0], wetland: [C.WET, [112, 128, 86], .3],
};
const SUB = { park: [C.PARK, [116, 146, 72], .2], garden: [C.PARK, [112, 142, 72], .2], golf_course: [C.PARK, [116, 156, 74], .1], scrub: [C.SCRUB, [122, 130, 78], .45], shrubbery: [C.SCRUB, [96, 122, 64], .3], recreation_ground: [C.PARK, [120, 150, 76], .2] };
const USE = {
  residential: [C.URBAN, [158, 156, 134], .35], neighbourhood: null, suburb: null, quarter: null, commercial: [C.URBAN, [164, 160, 150], .15], retail: [C.URBAN, [168, 162, 150], .15],
  industrial: [C.URBAN, [156, 150, 142], .15], railway: [C.URBAN, [132, 124, 114], .1], school: [C.URBAN, [156, 160, 124], .2], university: [C.URBAN, [154, 158, 124], .2], hospital: [C.URBAN, [164, 162, 146], .2],
  cemetery: [C.PARK, [118, 138, 84], .2], pitch: [C.GRASS, [104, 150, 78], 0], playground: [C.URBAN, [196, 170, 128], 0], stadium: [C.URBAN, [150, 150, 146], 0], track: [C.URBAN, [176, 98, 74], 0],
  military: null, quarry: [C.ROCK, [176, 164, 146], .1], garages: [C.URBAN, [140, 138, 134], 0], bus_station: [C.URBAN, [128, 128, 128], 0], zoo: [C.PARK, [120, 144, 80], .2], theme_park: [C.PARK, [134, 146, 96], .2], dam: [C.URBAN, [160, 156, 148], 0],
};

// A swatch of rooftops, gardens and streets to fill distant towns with; m is pixels per metre
const swatch = new Map();
function roofs(g, m, big) {
  const key = m.toFixed(3) + big; let cv = swatch.get(key); if (!cv) {
    const n = 512, C = [[168, 150, 132], [150, 96, 78], [128, 128, 130], [196, 190, 180], [176, 116, 88], [112, 112, 116], [208, 206, 200]]; cv = new OffscreenCanvas(n, n); const q = cv.getContext('2d'); q.fillStyle = big ? 'rgb(142,140,134)' : 'rgb(140,146,112)'; q.fillRect(0, 0, n, n); const st = Math.max(3, (big ? 80 : 40) * m), cols = Math.round(n / st), w = n / cols;
    for (let j = 0, i = 0; j < cols; j++) for (let x = 0; x < cols; x++, i++) { const r = h1(i * 1.31 + 7), p = h1(i * 2.17 + 3); if (!big && r > .82) { q.fillStyle = 'rgba(84,110,60,.85)'; q.fillRect(x * w, j * w, w * .8, w * .8); continue; } const t = C[(p * 7) | 0]; q.fillStyle = css(t.map(v => v * (.84 + r * .28))); q.fillRect((x + .1 + p * .1) * w, (j + .1 + r * .12) * w, w * (.45 + p * .32), w * (.42 + r * .34)); }
    q.fillStyle = 'rgba(136,134,130,.75)'; for (let i = 0; i < cols; i += 5) { q.fillRect(i * w - w * .1, 0, Math.max(1, w * .2), n); q.fillRect(0, i * w - w * .1, n, Math.max(1, w * .2)); } if (swatch.size > 12) swatch.clear(); swatch.set(key, cv);
  }
  return g.createPattern(cv, 'repeat');
}

export async function paintGround({ parks = [], lat = 45, holes, vt, S, far, biome, G, tex, tile, sat, get }) {
  const N = sat && !far ? Math.min(tex, 1024) : tex, k = N / EXT, KN = far ? 256 : 512, kk = KN / EXT, WN = far ? 512 : 1024, wk = WN / EXT;
  const cv = new OffscreenCanvas(N, N), g = cv.getContext('2d', { alpha: false });
  const cc = new OffscreenCanvas(KN, KN), q = cc.getContext('2d', { willReadFrequently: true, alpha: false });
  const wc = new OffscreenCanvas(WN, WN), w = wc.getContext('2d', { willReadFrequently: true, alpha: false });
  const mean = biome.mean, sq = 1 / S * EXT; // metres -> tile units
  // local natural colour, slightly deepened from the pale atlas palette
  const deep = c => { const m = (c[0] + c[1] + c[2]) / 3, sat = (Math.max(...c) - Math.min(...c)) / Math.max(...c, 1), d = c.map(v => (m + (v - m) * 1.5) * .72), pale = Math.max(0, Math.min(1, (.15 - sat) / .07)) * Math.max(0, Math.min(1, (m - 165) / 30)) * Math.max(0, Math.min(1, (64 - Math.abs(lat)) / 6)); return mix(d, [122, 128, 84], pale * .85); }; // the atlas prints mild lowlands almost white; give them grass
  const b = new OffscreenCanvas(biome.N, biome.N), bg = b.getContext('2d'), id = bg.createImageData(biome.N, biome.N);
  biome.col.forEach((c, i) => { const d = deep(c); id.data.set([d[0], d[1], d[2], 255], i * 4); }); bg.putImageData(id, 0, 0);
  g.imageSmoothingQuality = 'high'; const cell = N / (biome.N - 2); g.drawImage(b, -cell, -cell, N + 2 * cell, N + 2 * cell);
  const bio = deep(mean);
  q.fillStyle = '#000'; q.fillRect(0, 0, KN, KN); w.fillStyle = '#000'; w.fillRect(0, 0, WN, WN);
  const trace = (c, geom, s) => { c.beginPath(); for (const r of geom) { c.moveTo(r[0] * s, r[1] * s); for (let i = 2; i < r.length; i += 2) c.lineTo(r[i] * s, r[i + 1] * s); } };
  const fill = (geom, d, jitter = 0) => { trace(g, geom, k); let c = mix(d[1], bio, d[2]); if (jitter) c = c.map(v => v * (1 + jitter)); g.fillStyle = css(c); g.fill(); trace(q, geom, kk); q.fillStyle = `rgb(${d[0] * 16},0,0)`; q.fill(); };
  // where most houses are small and low there are gardens round them, not paving, unless the land is too dry for it
  let small = 0, all = 0; if (!far) for (const f of vt.building || []) if (f.type === 3) for (const r of f.geom) { all++; if ((f.props.render_height || 5) < 9.5 && Math.abs(ringArea(r)) / sq / sq < 420) small++; }
  const lush = Math.max(0, Math.min(1, (mean[1] - Math.max(mean[0], mean[2] * .9)) / 14 + .45)), homes = all > 12 ? Math.max(0, Math.min(1, (small / all - .55) / .2)) * lush : 0;
  for (const f of vt.landuse || []) if (f.type === 3) { const d = USE[f.props.class]; if (d && d[0] === C.URBAN) fill(f.geom, homes > .1 && f.props.class === 'residential' ? [d[0], mix(d[1], [112, 136, 72], homes * .85), .18] : d); }
  if (far && !sat) for (const f of vt.landuse || []) if (f.type === 3 && /residential|suburb|quarter|neighbourhood|commercial|retail|industrial/.test(f.props.class)) { trace(g, f.geom, k); g.fillStyle = roofs(g, sq * k, /commercial|industrial|retail/.test(f.props.class)); g.fill('evenodd'); } // towns seen from afar or from the air
  // Closely built blocks are paved between the buildings
  let built = 0; for (const f of vt.building || []) if (f.type === 3) for (const r of f.geom) built += Math.abs(ringArea(r));
  const dense = Math.max(0, Math.min(1, (built / EXT / EXT - .07) / .12));
  if (!far && dense > .05) for (const f of vt.building || []) if (f.type === 3) { trace(g, f.geom, k); g.lineJoin = 'round'; g.strokeStyle = g.fillStyle = `rgba(146,145,141,${(Math.min(1, .45 + 1.7 * dense) * (1 - homes * .45)).toFixed(2)})`; g.lineWidth = (34 - 29 * homes) * sq * k; g.stroke(); g.fill(); trace(q, f.geom, kk); q.strokeStyle = `rgb(${C.URBAN * 16},0,0)`; q.lineWidth = 30 * sq * kk; q.stroke(); }
  for (const f of vt.landcover || []) if (f.type === 3) {
    const d = SUB[f.props.subclass] || COVER[f.props.class]; if (!d) continue;
    if (d[0] === C.FARM || d[0] === C.GRASS) for (const p of polygons(f.geom)) { const r = h1(p[0][0] + p[0][1] * 3.1); fill(p, d, (r - .5) * (d[0] === C.FARM ? .28 : .1)); if (d[0] === C.FARM && !far) furrows(p, r); }
    else fill(f.geom, d);
  }
  function furrows(p, r) { g.save(); trace(g, p, k); g.clip('evenodd'); let x0 = 1e9, x1 = 0, y0 = 1e9, y1 = 0; for (let i = 0; i < p[0].length; i += 2) { x0 = Math.min(x0, p[0][i]); x1 = Math.max(x1, p[0][i]); y0 = Math.min(y0, p[0][i + 1]); y1 = Math.max(y1, p[0][i + 1]); } const cx = (x0 + x1) / 2 * k, cy = (y0 + y1) / 2 * k, R = Math.hypot(x1 - x0, y1 - y0) / 2 * k, st = 9 * sq * k; g.translate(cx, cy); g.rotate(r * 3.14); g.strokeStyle = r > .5 ? 'rgba(70,60,25,.13)' : 'rgba(255,245,190,.14)'; g.lineWidth = st * .45; g.beginPath(); for (let t = -R; t < R; t += st) { g.moveTo(-R, t); g.lineTo(R, t); } g.stroke(); g.restore(); }
  for (const f of vt.landuse || []) if (f.type === 3) { const d = USE[f.props.class]; if (d && d[0] !== C.URBAN) fill(f.geom, d); }
  for (const f of vt.aeroway || []) if (f.type === 3) fill(f.geom, [C.BUILT, f.props.class === 'aerodrome' ? [136, 144, 100] : [138, 138, 138], .1]);

  let photo = null, shift = [0, 0], wb = [1, 1, 1, 0]; if (sat) { // satellite photos replace the painted colours; land classes and water stay
    const up = 2, n = 2 ** up, // sharper photos of the ground close by come from photo.js
      s = N / n, jobs = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) jobs.push(get(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${tile.z + up}/${tile.y * n + j}/${tile.x * n + i}`).then(r => r && r.blob()).then(b => b && createImageBitmap(b)).then(b => { if (b) { g.drawImage(b, i * s, j * s, s, s); seen++; } }).catch(() => {}));
    let seen = 0; const off = far ? null : photoShift(get, tile, S, vt.building || []).catch(() => [0, 0]); await Promise.all(jobs); if (!far) { shift = await off; const [a, b] = shift.map(v => -v / S * N); if (a || b) g.drawImage(cv, 0, 0, N, N, a, b, N, N); } if (seen) { // many of these photos lean to green, some do not: the greys of the place itself say by how much
      const im = g.getImageData(0, 0, N, N), d = im.data, m = [0, 0, 0], e = [0, 0, 0]; let c = 0, q = 0; for (let i = 0; i < d.length; i += 44) { const R = d[i], G = d[i + 1], B = d[i + 2], l = R * .3 + G * .55 + B * .15, mx = Math.max(R, G, B), s = (mx - Math.min(R, G, B)) / (mx || 1); if (l > 60 && l < 205 && s < .17) { m[0] += R; m[1] += G; m[2] += B; c++; } else if (l > 12 && l < 46) { e[0] += R; e[1] += G; e[2] += B; q++; } }
      if (c > 400) { const M = (m[0] + m[1] + m[2]) / 3, lim = v => Math.max(.945, Math.min(1.06, v)); wb = [lim(M / m[0] * 1.008), lim(M / m[1]), lim(M / m[2] * .985), q > 200 ? Math.max(0, Math.min(6, (e[1] - (e[0] + e[2]) / 2) / q * .7)) : 0]; } for (let i = 0; i < d.length; i += 4) { const l = d[i] * .3 + d[i + 1] * .55 + d[i + 2] * .15; d[i] *= wb[0]; d[i + 1] = d[i + 1] * wb[1] - (l < 90 ? (90 - l) / 90 * wb[3] : 0); d[i + 2] *= wb[2]; } g.putImageData(im, 0, 0); if (!far && seen === n * n) photo = { d, n: N }; }
  }
  const line = (c, geom, s, width, col) => { trace(c, geom, s); c.strokeStyle = col; c.lineWidth = width * sq * s; c.stroke(); };
  for (const c of [g, q, w]) c.lineJoin = c.lineCap = 'round';
  // water: colour under the shader, class, and mask
  for (const f of vt.water || []) if (f.type === 3 && f.props.brunnel !== 'tunnel') {
    if (!sat) { trace(g, f.geom, k); g.fillStyle = '#3f6f86'; g.fill(); if (!far) { g.strokeStyle = 'rgba(158,146,118,.94)'; g.lineWidth = 6 * sq * k; g.stroke(); } }
    trace(q, f.geom, kk); q.fillStyle = `rgb(${(f.props.class === 'ocean' ? C.OCEAN : C.LAKE) * 16},0,0)`; q.fill();
    trace(w, f.geom, wk); w.fillStyle = '#fff'; w.fill();
  }
  for (const f of vt.waterway || []) if (f.type === 2 && f.props.brunnel !== 'tunnel' && !/^(river|canal)$/.test(f.props.class) && !far && !sat) line(g, f.geom, k, 1.6, 'rgba(92,122,128,.7)');
  for (const { g: r, w: wd } of streams(vt, S / 4096)) { if (far) line(w, [r], wk, wd, '#fff'); if (!sat) line(g, [r], k, wd, '#3f6f86'); line(q, [r], kk, wd + 1, `rgb(${(far ? C.LAKE : C.BUILT) * 16},0,0)`); } // close by they get a channel of their own: brooks.js

  if (far) { // distant roads are only paint
    for (const f of vt.transportation || []) if (f.type === 2 && !sat && /motorway|trunk|primary|secondary/.test(f.props.class) && f.props.brunnel !== 'tunnel') line(g, f.geom, k, f.props.class === 'motorway' ? 22 : 13, 'rgba(112,110,108,.8)');
  } else {
    for (const p of G.paint) { if (!sat) line(g, [p.g], k, p.w, dense > .08 ? 'rgba(150,148,143,.7)' : p.w > 3 ? '#b9b2a4' : 'rgba(196,182,150,.8)'); line(q, [p.g], kk, p.w + 1, `rgb(${C.BUILT * 16},0,0)`); }
    for (const l of G.near) if (l.br === 0 && !l.tram) {
      const pts = []; for (const i of l.n) pts.push(G.nx[i] * sq, G.nz[i] * sq);
      if (!sat) line(g, [pts], k, l.hw * 2 + 3, l.kind === 3 ? '#9a8a6a' : 'rgba(122,120,114,.75)');
      line(q, [pts], kk, l.hw * 2 + 6, `rgb(${C.BUILT * 16},0,0)`); w.lineCap = 'butt'; line(w, [pts], wk, l.hw * 2 + 5, '#000'); w.lineCap = 'round'; // up to where its bridge begins, not a step further
    }
    for (const p of parks) { if (!sat) { trace(g, p.geom, k); g.fillStyle = 'rgba(104,103,100,.9)'; g.fill(); } trace(q, p.geom, kk); q.fillStyle = `rgb(${C.BUILT * 16},0,0)`; q.fill(); }
    for (const f of vt.building || []) if (f.type === 3) { if (!sat) { trace(g, f.geom, k); g.fillStyle = 'rgba(96,92,84,.55)'; g.fill(); } trace(q, f.geom, kk); q.fillStyle = q.strokeStyle = `rgb(${C.HOUSE * 16},0,0)`; q.lineWidth = 2; q.fill(); q.stroke(); }
  }
  const cd = q.getImageData(0, 0, KN, KN).data, cls = new Uint8Array(KN * KN);
  // Where two kinds of ground meet, the blended edge can happen to read as a third. For most that only means a tree too many,
  // but sea and lakes pull the ground down: they count only if the map has any here, and never as a line one pixel thin
  const wet = { [C.OCEAN * 16]: 0, [C.LAKE * 16]: 0 }; for (const f of vt.water || []) if (f.type === 3 && f.props.brunnel !== 'tunnel') wet[(f.props.class === 'ocean' ? C.OCEAN : C.LAKE) * 16] = 1; const is = (x, y, v) => x >= 0 && y >= 0 && x < KN && y < KN && cd[(y * KN + x) * 4] === v;
  for (let i = 0; i < cls.length; i++) { const v = cd[i * 4], x = i % KN, y = i / KN | 0; cls[i] = v % 16 || (v in wet && !(wet[v] && (is(x - 1, y, v) || is(x + 1, y, v)) && (is(x, y - 1, v) || is(x, y + 1, v)))) ? (x ? cls[i - 1] : y ? cls[i - KN] : 0) : v / 16; }
  const wd = w.getImageData(0, 0, WN, WN).data, water = new Uint8Array(WN * WN);
  for (let i = 0; i < water.length; i++) water[i] = 128 + wd[i * 4] / 2; // half way up is land, below that is a hole
  if (holes?.length) { w.fillStyle = '#000'; w.fillRect(0, 0, WN, WN); for (const [x0, z0, x1, z1, hw] of holes) { w.lineCap = 'butt'; w.strokeStyle = '#fff'; w.lineWidth = hw * 2 * sq * wk; w.beginPath(); w.moveTo(x0 * sq * wk, z0 * sq * wk); w.lineTo(x1 * sq * wk, z1 * sq * wk); w.stroke(); } const m = w.getImageData(0, 0, WN, WN).data; for (let i = 0; i < water.length; i++) if (m[i * 4] > 127) water[i] = 0; }
  return { wb, shift, photo, bitmap: cv.transferToImageBitmap(), cls, clsN: KN, water, waterN: WN };
}
