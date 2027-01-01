// Finds the nearest railway or runway to any spot, using zoomed-out map tiles so one small download covers a whole region.
import { decodeTile } from './mvt.js';
import { lonX, latY, xLon, yLat, EARTH } from './geo.js';
import { whole } from './planes.js';

let planet = null; const url = () => planet ||= fetch('https://tiles.openfreemap.org/planet').then(r => r.json()).then(j => j.tiles[0]).catch(e => { planet = null; throw e; });
const seen = new Map();
async function tile(z, x, y, want) { const n = 2 ** z, k = `${z}/${x}/${y}`; if (y < 0 || y >= n) return {}; if (!seen.has(k)) { if (seen.size > 40) seen.clear(); seen.set(k, (async () => { const r = await fetch((await url()).replace('{z}', z).replace('{x}', ((x % n) + n) % n).replace('{y}', y)); if (!r.ok) return {}; const b = new Uint8Array(await r.arrayBuffer()); return b.length ? decodeTile(b, want) : {}; })().catch(e => { seen.delete(k); throw e; })); } return seen.get(k); }
const WANT = new Set(['transportation', 'aeroway', 'poi']);
async function around(lat, lon, z) { // the nine tiles about a point, with lines in metres from it
  const n = 2 ** z, X = lonX(lon) * n, Y = latY(lat) * n, S = EARTH * Math.cos(lat * Math.PI / 180) / n, out = []; await Promise.all([-1, 0, 1].flatMap(i => [-1, 0, 1].map(async j => { const x = Math.floor(X) + i, y = Math.floor(Y) + j, v = await tile(z, x, y, WANT); out.push([v, g => { const o = []; for (let k = 0; k < g.length; k += 2) o.push([(x - X + g[k] / 4096) * S, (y - Y + g[k + 1] / 4096) * S]); return o; }]); }))); return out;
}
const back = (lat, lon, x, z) => { const M = EARTH * Math.cos(lat * Math.PI / 180); return { lat: yLat(latY(lat) + z / M), lon: xLon(lonX(lon) + x / M) }; };

export async function nearestRail(lat, lon) {
  for (const z of [10, 8]) { let best = null, bs = 1e12; for (const [v, m] of await around(lat, lon, z)) for (const f of v.transportation || []) { if (f.type !== 2 || f.props.class !== 'rail' || f.props.brunnel === 'tunnel' || f.props.service || /funicular|monorail/.test(f.props.subclass || '')) continue; for (const g of f.geom) { const p = m(g); for (let i = 1; i < p.length; i++) { const [ax, az] = p[i - 1], ex = p[i][0] - ax, ez = p[i][1] - az, u = Math.max(0, Math.min(1, -(ax * ex + az * ez) / (ex * ex + ez * ez || 1))), x = ax + ex * u, zz = az + ez * u, d = Math.hypot(x, zz); if (d < bs) { bs = d; best = { x, z: zz }; } } } } if (best) return { ...back(lat, lon, best.x, best.z), d: bs }; }
  return null;
}
// The nearest station of a metro: { lat, lon, d, name }, or null
export async function nearestMetro(lat, lon) {
  let best = null; for (const [v, m] of await around(lat, lon, 12)) for (const f of v.poi || []) { if (f.type !== 1 || f.props.class !== 'railway' || f.props.subclass !== 'subway') continue; const [x, z] = m(f.geom[0])[0], d = Math.hypot(x, z); if (!best || d < best.d) best = { ...back(lat, lon, x, z), d, name: f.props['name:en'] || f.props['name:latin'] || f.props.name || '' }; } return best;
}
export async function nearestRunway(lat, lon, need = 500) {
  const all = []; for (const [v, m] of await around(lat, lon, 10)) for (const f of v.aeroway || []) if (f.type === 2 && f.props.class === 'runway') for (const g of f.geom) { const p = m(g), a = p[0], b = p[p.length - 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L > 40) all.push({ a: { x: a[0], z: a[1] }, b: { x: b[0], z: b[1] }, L }); }
  const R = whole(all).filter(r => r.L >= Math.min(need, 400)).map(r => { const ex = r.b.x - r.a.x, ez = r.b.z - r.a.z, u = Math.max(0, Math.min(1, -(r.a.x * ex + r.a.z * ez) / (r.L * r.L))); return { ...r, d: Math.hypot(r.a.x + ex * u, r.a.z + ez * u) }; }); if (!R.length) return null;
  const r = R.sort((p, q) => p.d + (p.L < need ? 9000 : 0) - q.d - (q.L < need ? 9000 : 0))[0], near = Math.hypot(r.a.x, r.a.z) < Math.hypot(r.b.x, r.b.z) ? [r.a, r.b] : [r.b, r.a]; return { ...back(lat, lon, near[0].x, near[0].z), yaw: Math.atan2(near[1].x - near[0].x, near[1].z - near[0].z), L: r.L, d: r.d };
}
