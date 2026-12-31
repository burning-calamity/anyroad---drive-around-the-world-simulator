// One plot, one building. Maps drawn by different hands claim the same ground twice, and a big outline often contains its own
// parts. Every building on the ground is painted on a grid; where two share most of a plot only the better one stays.
import { polygons, ringArea } from './mvt.js';
const EXT = 4096, G = 2048, K = G / EXT;

const fill = (poly, put) => { let y0 = 1e9, y1 = -1e9; const r = poly[0]; for (let i = 1; i < r.length; i += 2) { if (r[i] < y0) y0 = r[i]; if (r[i] > y1) y1 = r[i]; } for (let j = Math.max(0, Math.ceil(y0 * K - .5)); j <= Math.min(G - 1, y1 * K - .5); j++) { const Y = (j + .5) / K, xs = []; for (const g of poly) for (let i = 0, q = g.length - 2; i < g.length; q = i, i += 2) if ((g[i + 1] > Y) !== (g[q + 1] > Y)) xs.push(g[i] + (g[q] - g[i]) * (Y - g[i + 1]) / (g[q + 1] - g[i + 1])); xs.sort((a, b) => a - b); for (let i = 0; i + 1 < xs.length; i += 2) { const b = Math.min(G - 1, xs[i + 1] * K - .5); for (let a = Math.max(0, Math.ceil(xs[i] * K - .5)); a <= b; a++) put(j * G + a); } } };

// list: map features; S: metres across the tile. Returns features of one building each; .owner tells whose ground a point is
export function plots(list, S) {
  const all = [], up = []; for (const f of list) { if (f.type !== 3 || f.props.hide_3d) continue; const low = (f.props.render_min_height || 0) < 3; for (const p of polygons(f.geom)) (low ? all : up).push({ type: 3, props: f.props, geom: p, A: Math.abs(ringArea(p[0])) }); }
  // the better claim first: surveyed models, then hand-drawn, then the national survey, then invented; the larger before the smaller
  const rank = f => f.props.gsi ? 2 : f.props.made ? 3 : 1; all.sort((a, b) => rank(a) - rank(b) || b.A - a.A);
  const id = new Int32Array(G * G).fill(-1), keep = []; for (const f of all) {
    const c = []; fill(f.geom, o => c.push(o)); const by = new Map(); for (const o of c) if (id[o] >= 0) by.set(id[o], (by.get(id[o]) || 0) + 1); let out = false, tot = 0; const h = f.props.render_height || 5; for (const [k, n] of by) { tot += n; const o = keep[k], H = o.props.render_height || 5; if (n > c.length * .5 && (h <= H + .5 || rank(f) > 1)) out = true; } if (tot > c.length * .3 && rank(f) > 1) out = true; if (out && c.length) continue;
    const me = keep.length; keep.push(f); for (const o of c) id[o] = me; }
  const res = [...keep, ...up], k = G / S; res.owner = (x, z) => { const a = Math.floor(x * k), b = Math.floor(z * k); return a < 0 || b < 0 || a >= G || b >= G ? -1 : id[b * G + a]; }; res.on = keep.length; return res;
}
