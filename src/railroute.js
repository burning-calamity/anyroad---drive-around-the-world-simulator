// Train journeys: finds stations, and the way along the tracks from one to the next. The network comes from zoomed-out map
// tiles, loaded only where the search gets to; a train cannot turn on the spot, so no bend in the way may be a sharp one.
import { decodeTile } from './mvt.js';
import { lonX, latY, xLon, yLat, EARTH } from './geo.js';

let planet = null; const url = () => planet ||= fetch('https://tiles.openfreemap.org/planet').then(r => r.json()).then(j => j.tiles[0]).catch(e => { planet = null; throw e; });
const seen = new Map(), WANT = new Set(['transportation', 'poi']), U = 4096;
async function tile(z, x, y) { const k = `${z}/${x}/${y}`; if (!seen.has(k)) { if (seen.size > 400) seen.clear(); seen.set(k, (async () => { const r = await fetch((await url()).replace('{z}', z).replace('{x}', x).replace('{y}', y)); if (!r.ok) return {}; const b = new Uint8Array(await r.arrayBuffer()); return b.length ? decodeTile(b, WANT) : {}; })().catch(e => { seen.delete(k); throw e; })); } return seen.get(k); }
const metres = (lat, z) => EARTH * Math.cos(lat * Math.PI / 180) / 2 ** z / U, title = p => p['name:en'] || p['name:latin'] || p.name || 'Station';

// Stations near a place, nearest first; those of one name count once
export async function stationsNear(lat, lon, reach = 12000, most = 8) {
  const z = 12, n = 2 ** z, X = lonX(lon) * n, Y = latY(lat) * n, m = metres(lat, z), out = []; await Promise.all([-1, 0, 1].flatMap(i => [-1, 0, 1].map(async j => { const x = Math.floor(X) + i, y = Math.floor(Y) + j, v = await tile(z, (x + n) % n, y); for (const f of v.poi || []) { if (f.type !== 1 || f.props.class !== 'railway' || !/^(station|halt)$/.test(f.props.subclass || '')) continue; const px = x + f.geom[0][0] / U, py = y + f.geom[0][1] / U, d = Math.hypot(px - X, py - Y) * U * m; if (d < reach) out.push({ name: title(f.props), lat: yLat(py / n), lon: xLon(px / n), d }); } })));
  out.sort((a, b) => a.d - b.d); const o = []; for (const s of out) if (!o.some(p => p.name === s.name || Math.hypot(p.lat - s.lat, (p.lon - s.lon) * .8) < .0012)) o.push(s); return o.slice(0, most);
}

class Heap { constructor() { this.a = []; } push(k, v) { const a = this.a; let i = a.length; a.push([k, v]); while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } } pop() { const a = this.a, r = a[0], l = a.pop(); if (a.length) { a[0] = l; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= a.length) break; if (c + 1 < a.length && a[c + 1][0] < a[c][0]) c++; if (a[i][0] <= a[c][0]) break; [a[c], a[i]] = [a[i], a[c]]; i = c; } } return r; } }

// The network, growing tile by tile. Places are in units of the tile grid of this zoom
class Rails {
  constructor(z, lat, busy) { this.z = z; this.m = metres(lat, z); this.x = []; this.y = []; this.to = []; this.ids = new Map(); this.done = new Map(); this.cells = new Map(); this.ends = new Map(); this.busy = busy; this.tol = Math.max(3, 15 / this.m); this.C = Math.max(64, Math.ceil(this.tol * 4)); }
  node(x, y) { const k = Math.round(x) + ',' + Math.round(y); let i = this.ids.get(k); if (i === undefined) { i = this.x.length; this.ids.set(k, i); this.x.push(x); this.y.push(y); this.to.push([]); } return i; }
  link(a, b, w = 1) { if (a === b || this.to[a].some(e => e[0] === b)) return; const d = Math.hypot(this.x[a] - this.x[b], this.y[a] - this.y[b]) * w; this.to[a].push([b, d]); this.to[b].push([a, d]); }
  cell(x, y) { return Math.floor(x / this.C) * 1e6 + Math.floor(y / this.C); }
  near(x, y, r, f) { const C = this.C, hit = new Set(); for (let u = Math.floor((x - r) / C); u <= Math.floor((x + r) / C); u++) for (let v = Math.floor((y - r) / C); v <= Math.floor((y + r) / C); v++) for (const s of this.cells.get(u * 1e6 + v) || []) { if (hit.has(s)) continue; hit.add(s); const [a, b] = s, ax = this.x[a], ay = this.y[a], ex = this.x[b] - ax, ey = this.y[b] - ay, L2 = ex * ex + ey * ey || 1, t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / L2)), d = Math.hypot(ax + ex * t - x, ay + ey * t - y); if (d <= r) f(s, d, t); } }
  has(x, y) { return this.done.get(Math.floor(x / U) + '/' + Math.floor(y / U)) === true; }
  load(X, Y) { const n = 2 ** this.z, k = X + '/' + Y; if (Y < 0 || Y >= n) return Promise.resolve(); const h = this.done.get(k); if (h) return h === true ? Promise.resolve() : h; const p = tile(this.z, ((X % n) + n) % n, Y).then(v => { this.add(v, X, Y); this.done.set(k, true); this.busy?.(this.done.size); }); this.done.set(k, p); return p; }
  add(v, X, Y) {
    const ox = X * U, oy = Y * U, fresh = []; for (const f of v.transportation || []) { const p = f.props; if (f.type !== 2 || !/^(rail|transit)$/.test(p.class) || /^(tram|subway|monorail|funicular)$/.test(p.subclass || '')) continue; for (const g of f.geom) { let q = -1, first = -1; for (let i = 0; i < g.length; i += 2) { const a = this.node(ox + g[i], oy + g[i + 1]); if (first < 0) first = a; if (q >= 0 && q !== a) { this.link(q, a, p.service ? 1.4 : 1); const s = [q, a], x0 = Math.min(this.x[q], this.x[a]), x1 = Math.max(this.x[q], this.x[a]), y0 = Math.min(this.y[q], this.y[a]), y1 = Math.max(this.y[q], this.y[a]); for (let u = Math.floor(x0 / this.C); u <= Math.floor(x1 / this.C); u++) for (let w = Math.floor(y0 / this.C); w <= Math.floor(y1 / this.C); w++) { const k = u * 1e6 + w; (this.cells.get(k) || this.cells.set(k, []).get(k)).push(s); } } q = a; } if (q >= 0 && q !== first) fresh.push([first, g.length > 3 ? this.node(ox + g[2], oy + g[3]) : q], [q, this.node(ox + g[g.length - 4], oy + g[g.length - 3])]); } }
    // the end of a line lies upon another line: tie the two together there. Ends met before may touch what is new
    const near = [...fresh]; for (const [k, l] of this.ends) { const [a, b] = k.split('/').map(Number); if (Math.abs(a - X) < 2 && Math.abs(b - Y) < 2) near.push(...l); } this.ends.set(X + '/' + Y, fresh);
    for (const [e, i] of near) { const x = this.x[e], y = this.y[e], hx = x - this.x[i], hy = y - this.y[i], hl = Math.hypot(hx, hy) || 1; this.near(x, y, this.tol, s => { const [a, b] = s; if (a === e || b === e || a === i && b === e) return; const ex = this.x[b] - this.x[a], ey = this.y[b] - this.y[a], l = Math.hypot(ex, ey) || 1; if (Math.abs(ex * hx + ey * hy) / l / hl < .82) return; this.link(e, a); this.link(e, b); }); }
  }
}

// One leg of the journey. Returns the points of the way, in tile units, or null
async function leg(R, A, B, tiles) {
  const at = p => [lonX(p.lon) * 2 ** R.z * U, latY(p.lat) * 2 ** R.z * U], [ax, ay] = at(A), [bx, by] = at(B), around = async (x, y) => { const r = 700 / R.m, q = []; for (const i of [-1, 1]) for (const j of [-1, 1]) q.push(R.load(Math.floor((x + i * r) / U), Math.floor((y + j * r) / U))); await Promise.all(q); }; await Promise.all([around(ax, ay), around(bx, by)]);
  const feet = (x, y) => { const o = []; for (const r of [130, 420, 1100]) { R.near(x, y, r / R.m, (s, d, t) => o.push([s, d, t])); if (o.length) break; } o.sort((p, q) => p[1] - q[1]); return o.filter(p => p[1] <= o[0][1] + 45 / R.m); }; const from = feet(ax, ay), goal = new Map(); if (!from.length) return null;
  const arrive = feet(bx, by); if (!arrive.length) return null; for (const [s, d, t] of arrive) { const L = Math.hypot(R.x[s[0]] - R.x[s[1]], R.y[s[0]] - R.y[s[1]]); for (const [n, l, o] of [[s[0], t * L, s[1]], [s[1], (1 - t) * L, s[0]]]) { const k = n + ':' + o, x = R.x[s[0]] + (R.x[s[1]] - R.x[s[0]]) * t, y = R.y[s[0]] + (R.y[s[1]] - R.y[s[0]]) * t; if (!goal.has(k) || goal.get(k)[0] > l + d) goal.set(k, [l + d, x, y]); } }
  const open = new Heap(), best = new Map(), prev = new Map(), fin = new Map(), h = i => Math.hypot(R.x[i] - bx, R.y[i] - by) * .995; for (const [s, d, t] of from) { const x = R.x[s[0]] + (R.x[s[1]] - R.x[s[0]]) * t, y = R.y[s[0]] + (R.y[s[1]] - R.y[s[0]]) * t; for (const [n, o] of [[s[0], s[1]], [s[1], s[0]]]) { const g = Math.hypot(R.x[n] - x, R.y[n] - y) + d * 1.2, k = n + ':' + o; if (g < (best.get(k) ?? 1e18)) { best.set(k, g); prev.set(k, [null, x, y]); open.push(g + h(n), [n, o, g]); } } }
  for (let steps = 0; open.a.length && steps < 6e5; steps++) {
    const [, [n, o, g]] = open.pop(), k = n + ':' + o; if (o !== 'end' && g > best.get(k)) continue;
    if (o === 'end') { const pts = [[fin.get(n)[1], fin.get(n)[2]]]; let q = n; while (q) { const [a] = q.split(':').map(Number); pts.push([R.x[a], R.y[a]]); const p = prev.get(q); if (!p[0]) { pts.push([p[1], p[2]]); break; } q = p[0]; } return pts.reverse(); }
    const X = Math.floor(R.x[n] / U), Y = Math.floor(R.y[n] / U); if (!R.has(R.x[n], R.y[n])) { if (R.done.size >= tiles) return null; await R.load(X, Y); } { const fx = R.x[n] - X * U, fy = R.y[n] - Y * U, near = [[fx < 60, -1, 0], [fx > U - 60, 1, 0], [fy < 60, 0, -1], [fy > U - 60, 0, 1]].filter(e => e[0] && R.done.get((X + e[1]) + '/' + (Y + e[2])) !== true); if (near.length && R.to[n].length < 3) await Promise.all(near.map(e => R.load(X + e[1], Y + e[2]))); }
    const ix = R.x[n] - R.x[o], iy = R.y[n] - R.y[o], il = Math.hypot(ix, iy); for (const [q, d] of R.to[n]) { if (q === o) continue; const ex = R.x[q] - R.x[n], ey = R.y[q] - R.y[n], l = Math.hypot(ex, ey); if (l * il > 0 && (ix * ex + iy * ey) / l / il < (l * R.m < 24 || il * R.m < 24 ? .2 : .72)) continue; const end = goal.get(n + ':' + q), nk = q + ':' + n, ng = g + d; if (end && !(fin.get(k)?.[0] <= end[0])) { fin.set(k, end); open.push(g + end[0], [k, 'end', g + end[0]]); } if (ng < (best.get(nk) ?? 1e18)) { best.set(nk, ng); prev.set(nk, [k]); open.push(ng + h(q), [q, n, ng]); } }
  } return null;
}

// The whole journey: { pts: [[lat, lon]], s: metres along at each point, n, length, stops: [{ name, lat, lon, s }] }
export async function railRoute(stops, busy) {
  if (stops.length < 2) throw new Error('two stops'); const lat = stops.reduce((a, s) => a + s.lat, 0) / stops.length, span = (a, b) => Math.hypot((a.lat - b.lat) * 111320, (a.lon - b.lon) * 111320 * Math.cos(lat * Math.PI / 180)), nets = {}, pts = [], s = [], at = []; let run = 0;
  const net = z => nets[z] ||= new Rails(z, lat, n => busy?.(Object.values(nets).reduce((a, r) => a + r.done.size, 0))); for (let i = 1; i < stops.length; i++) { const A = stops[i - 1], B = stops[i], D = span(A, B), zs = D < 130e3 ? [12, 10] : [10]; let w = null, R = null; for (const z of zs) { R = net(z); w = await leg(R, A, B, z === 12 ? 420 : 260); if (w) break; } if (!w) throw Object.assign(new Error('no track'), { a: A, b: B });
    const n = 2 ** R.z * U; w.forEach(([x, y], k) => { const p = [yLat(y / n), xLon(x / n)]; if (pts.length) { const q = pts[pts.length - 1], d = Math.hypot((p[0] - q[0]) * 111320, (p[1] - q[1]) * 111320 * Math.cos(p[0] * Math.PI / 180)); if (d < .5 && k) return; run += d; } pts.push(p); s.push(run); if (!k && i === 1) at.push(0); }); at.push(run); }
  return { pts, s: Float64Array.from(s), n: pts.length, length: run, stops: stops.map((p, i) => ({ name: p.name, lat: p.lat, lon: p.lon, s: at[i] })) };
}
