// Towers, cables and hangers for big bridges. The plan for a bridge is made once for its whole length from map data
// alone, and each tile then draws only the pieces that stand inside it, so nothing is doubled or cut in half.
import { clamp, lerp } from './geo.js';
import { SPANS } from './spans.js';
import { zones, doubleDeck } from './viaduct.js';

const STEEL = [.60, .63, .64], hex = c => /^#[0-9a-f]{6}$/i.test(c || '') ? [1, 3, 5].map(i => (parseInt(c.slice(i, i + 2), 16) / 255) ** 2.2) : null;

function wet(net, x, z) { // is this point on mapped water?
  const k = 4096 / net.S, px = x * k, py = z * k;
  for (const f of net.T.vt.water || []) { if (f.type !== 3 || f.props.brunnel === 'tunnel') continue; let on = false; for (const r of f.geom) for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > py) !== (r[j + 1] > py) && px < (r[j] - r[i]) * (py - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) on = !on; if (on) return true; } // each water on its own: a river and a bay mapped over each other are still water
  return false;
}

// Tall narrow things in one tile that could be bridge towers
export function tallThings(T, polygons) {
  const U = T.S / 4096, out = [];
  for (const f of T.vt.building || []) {
    const H = f.props.render_height || 0; if (f.type !== 3 || H < 40) continue;
    for (const p of polygons(f.geom)) {
      const o = p[0]; let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (let i = 0; i < o.length; i += 2) { a = Math.min(a, o[i]); b = Math.max(b, o[i]); c = Math.min(c, o[i + 1]); d = Math.max(d, o[i + 1]); }
      const x = (a + b) / 2, z = (c + d) / 2; if (x < 0 || z < 0 || x >= 4096 || z >= 4096) continue; const w = (b - a) * U, l = (d - c) * U; if (Math.max(w, l) > 85) continue;
      out.push({ x: x * U, z: z * U, r: Math.max(w, l) / 2, H, H0: f.props.render_min_height || 0, col: hex(f.props.colour), base: T.demAt(x * U, z * U) });
    }
  }
  return out;
}

// Where the towers stand when nobody has mapped them. The map does show the water, and in it the small islands that bridge
// piers stand on: wide gaps between two of those, or between two shores, are the ones a big bridge crosses in one leap.
function stands(ch) { // every place a pier could stand, along the bridge
  if (ch.stands) return ch.stands; const { pts, L } = ch, run = [], C = ch.stands = [], W = (p, x, z) => wet(p.net, x, z) ? 1 : 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], x = p.net.nx[p.id], z = p.net.nz[p.id], o = pts[i + 1], put = (w, s) => { const q = run[run.length - 1]; if (q && q.w === w) q.b = s; else run.push({ w, a: s, b: s }); }; put(W(p, x, z), p.s); if (o && o.net === p.net && o.s - p.s > 5) put(W(p, (x + o.net.nx[o.id]) / 2, (z + o.net.nz[o.id]) / 2), (p.s + o.s) / 2); }
  run.forEach((r, i) => { if (r.w) { if (!i) C.push({ s: 0, end: 1 }); if (i === run.length - 1) C.push({ s: L, end: 1 }); return; } const len = r.b - r.a; if (i && i < run.length - 1 && len < 130) C.push({ s: (r.a + r.b) / 2, isle: 1 }); else { if (i) C.push({ s: r.a + 12 }); if (i < run.length - 1) C.push({ s: r.b - 12, on: 1 }); } }); return C;
}
function leaps(ch) {
  if (ch.leaps) return ch.leaps; const { pts, L, prof: h } = ch, out = ch.leaps = [], C = stands(ch); if (!h) return out;
  const lift = s => { const i = Math.min(pts.length - 1, idx(pts, s)); return h[i] - pts[i].net.n0[pts[i].id]; }; out.isles = C.map(c => c.s);
  // open water lies on both sides of a crossing; a motorway built above a city river has houses to its left and right and stands on ordinary piers
  const open = (a, b) => { let n = 0, w = 0; for (let k = 2; k <= 8; k++) { const i = clamp(idx(pts, a + (b - a) * k / 10), 1, pts.length - 1), u = pts[i], v = pts[i - 1].net === u.net ? pts[i - 1] : pts[i + 1]?.net === u.net ? pts[i + 1] : null; if (!v) continue; const x = u.net.nx[u.id], z = u.net.nz[u.id], ex = x - v.net.nx[v.id], ez = z - v.net.nz[v.id], l = Math.hypot(ex, ez) || 1; for (const d of [-75, 75]) { const X = x - ez / l * d, Z = z + ex / l * d; if (X < 0 || Z < 0 || X > u.net.S || Z > u.net.S) continue; n++; if (wet(u.net, X, Z)) w++; } } return !n || w >= n * .4; };
  for (let i = 1; i < C.length; i++) { const p = C[i - 1], q = C[i], g = q.s - p.s, isle = p.isle || q.isle; if (!p.isle && !p.on && !p.end) continue; if (!open(p.s, q.s)) continue; if (g < 330 || (!isle && g < 420) || lift((p.s + q.s) / 2) < 14) continue;
    if (g > 3400) { const m = Math.max(1, Math.round(g / 1000 - .7)), D = g / (m + .7), t = []; for (let k = 0; k <= m; k++) t.push(p.s + D * (.35 + k)); out.push(t); }
    else if (g > 1800) out.push([p.s + g * .2, q.s - g * .2]); else if (p.end || q.end || (!isle && g <= 760)) out.push([p.s + g * .235, q.s - g * .235]); else out.push([p.s, q.s]); }
  return out;
}
// The real bridges this one is, if it is a well-known long one: where its main span begins and ends, how high, how built
export function real(ch) {
  if (ch.real !== undefined) return ch.real; ch.real = []; const { pts, L } = ch; if (ch.type !== 1 || L < 250) return ch.real; const best = new Map();
  for (const net of new Set(pts.map(p => p.net))) { const N = 2 ** 14; net.know ||= SPANS.map((k, i) => { const q = Math.sin(k[0] * Math.PI / 180); return { i, x: ((k[1] + 180) / 360 * N - net.x) * net.S, z: ((.5 - Math.log((1 + q) / (1 - q)) / (4 * Math.PI)) * N - net.y) * net.S }; }).filter(k => k.x > -300 && k.z > -300 && k.x < net.S + 300 && k.z < net.S + 300);
    for (const k of net.know) for (const p of pts) if (p.net === net) { const d = Math.hypot(net.nx[p.id] - k.x, net.nz[p.id] - k.z); if (d < 150 && !(best.get(k.i)?.d <= d)) best.set(k.i, { d, s: p.s }); } }
  if (!best.size) return ch.real; const feet = stands(ch).map(c => c.s); /* the map's own towers and islands say exactly where */
  for (const net of new Set(pts.map(p => p.net))) for (const t of net.tall || []) { let bd = 42, s = -1; for (const p of pts) if (p.net === net) { const d = Math.hypot(net.nx[p.id] - t.x, net.nz[p.id] - t.z); if (d < bd) { bd = d; s = p.s; } } if (s >= 0 && t.H > 40) feet.push(s); }
  for (const [i, { s }] of best) { const [, , span, kind, room, high] = SPANS[i]; let a = s - span / 2, b = s + span / 2, bs = 640; for (const p of feet) for (const q of feet) { const d = q - p; if (Math.abs(d / span - 1) > .09) continue; const v = Math.abs((p + q) / 2 - s) + Math.abs(d - span) * 2; if (v < bs) { bs = v; a = p; b = q; } } const e = pts[Math.min(pts.length - 1, idx(pts, (a + b) / 2))]; if (a < -span * .12 || b > L + span * .12) continue; ch.real.push({ a, b, span: b - a, kind, high, room: wet(e.net, e.net.nx[e.id], e.net.nz[e.id]) ? room : 0 }); }
  return ch.real;
}
export const wetShare = ch => { let a = 0, b = 0; for (const p of ch.pts) { if (p.s < ch.L * .06 || p.s > ch.L * .94) continue; b++; if (wet(p.net, p.net.nx[p.id], p.net.nz[p.id])) a++; } return b ? a / b : 0; }; // how much of a bridge runs over water
export const wideWater = ch => { const C = stands(ch), o = []; for (let i = 1; i < C.length; i++) { const p = C[i - 1], q = C[i], g = q.s - p.s; if ((p.isle || q.isle) && (p.isle || p.on) && !q.end && g > 900 && g < 3400) o.push([p.s, q.s]); } return o; }; // long stretches of sea between two piers: ships pass here, so the deck has to be high
function plan(ch) { // { towers, groups: [{ towers, spans, stay, first, last }] }, a group being one suspension or cable-stayed bridge
  if (ch.big !== undefined) return ch.big; ch.big = null; const { pts, L, prof: h } = ch; if (ch.type !== 1 || ch.rank < 5 || L < 260 || !h) return null;
  const towers = [], seen = new Set();
  for (const p of pts) { if (seen.has(p.net)) continue; seen.add(p.net); for (const t of p.net.tall || []) {
    let bd = t.H > 90 ? 42 : 18, at = -1; for (let i = 0; i < pts.length; i++) if (pts[i].net === p.net) { const d = Math.hypot(p.net.nx[pts[i].id] - t.x, p.net.nz[pts[i].id] - t.z); if (d < bd) { bd = d; at = i; } }
    if (at < 0 || (bd > 18 && (t.r > 16 || !stands(ch).some(c => !c.end && Math.abs(c.s - pts[at].s) < 90)))) continue; /* a leg well to the side of the road counts where the water begins or a pier stands */ const top = t.H0 < -20 ? h[at] + t.H : t.base + t.H; if (top < h[at] + 22 || h[at] - pts[at].net.n0[pts[at].id] < 9) continue; // a tower rises well above a deck that is itself up in the air
    const s = pts[at].s, near = towers.find(q => Math.abs(q.s - s) < 45); if (near) { near.top = Math.max(near.top, top); near.col ||= t.col; near.fine ||= t.H0 > 5; near.parts.push(t); } else towers.push({ s, top, col: t.col, fine: t.H0 > 5, mid: t.H0 < -20, parts: [t] });
  } }
  const isles = leaps(ch).isles || []; let links = []; // which neighbours in the row belong to the same bridge
  const known = real(ch), row = towers.length ? [] : [...known.filter(k => k.kind === 's' || k.kind === 'c').map(k => [k.a, k.b]), ...leaps(ch).filter(t => !known.some(k => k.kind && t[t.length - 1] > k.a - 40 && t[0] < k.b + 40))];
  if (!towers.length) for (const t of row) t.forEach((s, k) => { let i = towers.findIndex(q => Math.abs(q.s - s) < 30); if (i < 0) i = towers.push({ s, top: 0, col: null, parts: [] }) - 1; if (k) links.push([towers.findIndex(q => Math.abs(q.s - t[k - 1]) < 30), i]); });
  else { towers.sort((a, b) => a.s - b.s); for (let i = 1; i < towers.length; i++) { const d = towers[i].s - towers[i - 1].s; if (d > 90 && d < 2300) links.push([i - 1, i]); } }
  if (!towers.length) return null; const groups = towers.map(t => [t]); for (const [i, j] of links) { const a = groups.find(g => g.includes(towers[i])), b = groups.find(g => g.includes(towers[j])); if (a !== b) { a.push(...b); groups.splice(groups.indexOf(b), 1); } }
  const list = groups.map(g => { g.sort((a, b) => a.s - b.s); const spans = [], n = g.length; for (let i = 1; i < n; i++) spans.push([i - 1, i]); const wide = Math.max(0, ...spans.map(([a, b]) => g[b].s - g[a].s)), own = known.find(k => k.kind && Math.abs((k.a + k.b) / 2 - (g[0].s + g[n - 1].s) / 2) < k.span * .3), stay = own ? own.kind === 'c' : wide <= 520, sea = t => { const p = pts[Math.min(pts.length - 1, idx(pts, t.s))]; return wet(p.net, p.net.nx[p.id], p.net.nz[p.id]) || isles.some(c => Math.abs(c - t.s) < 9); }, deck = s => h[Math.min(pts.length - 1, idx(pts, s))];
    for (const t of g) { t.sea = sea(t); t.wide = wide; } if (own?.high) for (const t of g) if (!t.top && own.high > deck(t.s) + 25) t.top = own.high; for (const t of g) if (!t.top) t.top = deck(t.s) + (stay ? clamp(wide * .22, 34, 105) : clamp(wide * .1 + 8, 34, 150));
    // on either side the cables run to the next island or shore, or as far as they usually would, but stop before the first slip road so that no hanger lands in a lane
    const side = (t, d, o) => { const span = o ? Math.abs(o.s - t.s) : 200, want = (stay ? .46 : .38) * span, next = isles.map(c => (c - t.s) * d).filter(e => e > Math.max(55, span * .16) && e < want * 1.35).sort((a, b) => a - b)[0]; let R = Math.min(next ?? want, d < 0 ? t.s : L - t.s); for (const q of towers) if (!g.includes(q) && (q.s - t.s) * d > 0) R = Math.min(R, (q.s - t.s) * d * .48);
      for (let r = 60; r < R; r += 12) { const p = pts[Math.min(pts.length - 1, idx(pts, t.s + d * r))]; if (slipNear(p.net, p.net.nx[p.id], p.net.nz[p.id], 27)) return Math.max(stay ? 0 : 60, r - 16); } return R; };
    return { towers: g, spans, stay, first: g[0].s - side(g[0], -1, g[1]), last: g[n - 1].s + side(g[n - 1], 1, g[n - 2]) }; });
  list.sort((a, b) => a.first - b.first); towers.sort((a, b) => a.s - b.s); return ch.big = { towers, groups: list };
}

// ---------------------------------------------------------------- bridges without towers: arches, trusses, viaducts
// Real ones whose shape everybody knows: [lat, lon, kind, { span, rise, at (centres along the bridge, 0 to 1), col }]
const KNOWN = [
  [-33.8523, 151.2108, 'through', { span: 503, rise: 74, col: [.34, .37, .38] }], [40.6420, -74.1420, 'through', { span: 504, rise: 60, col: [.50, .55, .58] }], [40.7823, -73.9218, 'through', { span: 298, rise: 45, col: [.42, .16, .13] }], [54.9680, -1.6060, 'through', { span: 161, rise: 30, col: [.20, .38, .28] }],
  [50.9414, 6.9655, 'tied', { span: 128, rise: 22, at: [.18, .5, .82], col: [.36, .44, .42] }], [38.0690, -81.0830, 'deckarch', { span: 518, col: [.42, .28, .20] }], [36.3715, -121.9018, 'deckarch', { span: 98 }], [43.0903, -79.0677, 'deckarch', { span: 289, col: [.50, .56, .54] }], [-17.9285, 25.8570, 'deckarch', { span: 156, col: [.44, .46, .47] }], [44.9750, 3.1775, 'deckarch', { span: 165, col: [.56, .22, .20] }], [41.1400, -8.6093, 'deckarch', { span: 172, col: [.38, .41, .44] }],
  [56.0005, -3.3886, 'cantilever', { up: 60, dn: 44, at: [.27, .5, .73], arm: 262, col: [.46, .13, .09] }], [46.7460, -71.2880, 'cantilever', { up: 52, dn: 34, at: [.25, .75], arm: 270, col: [.36, .44, .38] }], [22.5851, 88.3468, 'cantilever', { up: 60, dn: 6, at: [.2, .8], arm: 225, col: [.56, .58, .58] }], [40.7567, -73.9545, 'cantilever', { up: 38, dn: 10, at: [.32, .46, .54, .68], arm: 180, col: [.52, .50, .44] }],
  [56.8762, -5.4317, 'stone', { col: [.58, .57, .54] }], [46.6811, 9.6758, 'stone', {}], [54.2103, -2.3700, 'stone', {}], [43.9475, 4.5350, 'stone', {}],
];
const hash = n => { n = Math.sin(n * 127.1 + 311.7) * 43758.5453; return n - Math.floor(n); };
const PAINT = [[.34, .42, .37], [.45, .48, .50], [.46, .17, .12], [.20, .33, .46], [.66, .68, .67], [.50, .44, .32]];
function overRoad(ch) { // does it cross a road or railway on the ground, away from its own ends?
  if (ch.over !== undefined) return ch.over; ch.over = false; const { pts, L } = ch;
  for (const p of pts) { if (p.s < 9 || p.s > L - 9) continue; const net = p.net; if (!net.floor) { net.floor = new Map(); for (const l of net.lines) if (l.br !== 1 && !l.aero && (l.rank > 1 || l.kind === 4)) for (let j = 0; j < l.n.length; j++) { const a = l.n[j], b = l.n[Math.min(j + 1, l.n.length - 1)]; for (const t of [0, .5]) { const x = net.nx[a] + (net.nx[b] - net.nx[a]) * t, z = net.nz[a] + (net.nz[b] - net.nz[a]) * t, k = Math.floor(x / 16) * 9973 + Math.floor(z / 16); (net.floor.get(k) || net.floor.set(k, []).get(k)).push(x, z, l.hw); } } }
    const x = net.nx[p.id], z = net.nz[p.id]; for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) { const c = net.floor.get((Math.floor(x / 16) + u) * 9973 + Math.floor(z / 16) + v); if (c) for (let k = 0; k < c.length; k += 3) if (Math.hypot(c[k] - x, c[k + 1] - z) < c[k + 2] + 8) return ch.over = true; } }
  return false;
}
function slipNear(net, x, z, R) { // a slip road, up on a bridge itself, within R metres?
  if (!net.slips) { net.slips = new Map(); for (const l of net.lines) if (l.br === 1 && l.ramp) for (const id of l.n) { const k = Math.floor(net.nx[id] / 30) * 9973 + Math.floor(net.nz[id] / 30); (net.slips.get(k) || net.slips.set(k, []).get(k)).push(id); } }
  if (net.slips.size) for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (const id of net.slips.get((Math.floor(x / 30) + u) * 9973 + Math.floor(z / 30) + v) || []) if (Math.hypot(net.nx[id] - x, net.nz[id] - z) < R) return true; return false;
}
// Do other roads join it on the way, or does it end against the side of another bridge? Then a plain deck is all it can be
function meets(ch) {
  if (ch.meets !== undefined) return ch.meets; if (ch.ramp || ch.a.kind === 'join' || ch.b.kind === 'join') return ch.meets = true; const mine = new Set(ch.pts.map(p => p.net.key + ':' + p.id));
  for (const p of ch.pts) { const net = p.net; for (const { l, i } of net.inc.get(p.id) || []) if (l.br === 1 && p.s > 3 && p.s < ch.L - 3) for (const k of [i - 1, i + 1]) if (l.n[k] !== undefined && !mine.has(net.key + ':' + l.n[k])) return ch.meets = true;
    if (slipNear(net, net.nx[p.id], net.nz[p.id], 22)) return ch.meets = true; }
  return ch.meets = false;
}
function style(ch, T) { // decided once per bridge from the map alone, so every tile agrees
  if (ch.look !== undefined) return ch.look; ch.look = null; const { pts, L, prof: h } = ch; if (ch.type !== 1 || !h || L < 24) return null;
  const n = pts.length, mid = pts[n >> 1], net = mid.net, x = (net.x + net.nx[mid.id] / net.S), y = (net.y + net.nz[mid.id] / net.S), M = net.S; let lift = 0, wetAt = 0; for (let i = 0; i < n; i++) { lift = Math.max(lift, h[i] - pts[i].net.n0[pts[i].id]); } for (const k of [.3, .5, .7]) { const p = pts[Math.floor(n * k)]; if (wet(p.net, p.net.nx[p.id], p.net.nz[p.id])) wetAt++; }
  const lat = T.lat, lon = T.lon, N = 2 ** 14; for (const [la, lo, kind, o] of KNOWN) { const dx = (x - (lo + 180) / 360 * N) * M, s = Math.sin(la * Math.PI / 180), dy = (y - (.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * N) * M; if (Math.hypot(dx, dy) < Math.max(260, L * .55) && L > (o.span || 60) * .8 && Math.abs(dx) + Math.abs(dy) < 2600) return ch.look = { kind, lift, known: 1, ...o }; }
  if (L > 640 || ch.rank === 8 && L < 90 || meets(ch)) return null; const r = hash(Math.round(x * 90) * 3.7 + Math.round(y * 90) * 1.3), r2 = hash(r * 911), old = lat > 35 && lat < 61 && lon > -11 && lon < 30, us = lon < -52, rail = ch.rank === 0, col = PAINT[r2 * PAINT.length | 0];
  const road = overRoad(ch); // an arch or a row of stone piers needs the ground to itself
  if (!road && lift > 19 && L > 75 && L < 520 && r < .8) return ch.look = { kind: 'deckarch', span: Math.min(L * .72, lift * 4.2), lift, beton: r2 > .4, col: r2 > .4 ? [.62, .60, .56] : col };
  if (!road && old && (rail || ch.rank < 7) && L < 420 && lift > 4.5 && lift < 34 && r < (rail ? .72 : .42)) return ch.look = { kind: 'stone', lift };
  if (wetAt && L > 62 && L < 300 && r > .5 && ch.rank !== 0) return ch.look = { kind: 'tied', span: Math.min(L * .8, 190), rise: Math.min(L * .8, 190) * .17, lift, col };
  if ((wetAt || lift > 8) && L > 46 && L < 420 && (rail ? r > .3 : ch.rank < 7 && r > (us ? .15 : .34))) return ch.look = { kind: 'truss', lift, col };
  return null;
}
function drawStyle({ T, S, ch, at, width, own, inside, box, look, free, pts, P }) {
  const { L } = ch, Qd = (a, b, c, d, k) => T.quads.quad(a, b, c, d, k), ground = p => T.terr(clamp(p.x, 0, S), clamp(p.z, 0, S)), here = p => inside(p.x, p.z) && own(p), side = (p, e, y, out = 0) => { const w = width(p), u = e ? w[1] + out : w[0] - out; return [p.x + w[2] * u, y, p.z + w[3] * u]; }, low = p => { const w = width(p); return Math.min(p.h, w[4], w[5]); }, STONE = [...(look.col || [.60, .56, .48]), 2], C = [...(look.col || [.45, .48, .5]), look.beton ? 0 : 1];
  const clear = (a, b) => pts.forEach((p, i) => { if (P[i].m >= 0 && p.s > a && p.s < b) free[P[i].m] = 1; });
  if (look.kind === 'stone') { // a row of round arches on tall piers
    clear(-1, L + 1); const D0 = clamp(look.lift * .95, 8, 16), n = Math.max(1, Math.round(L / D0)), D = L / n, pw = clamp(D * .16, 1.2, 2.6), a = (D - pw) / 2;
    for (let k = 0; k < n; k++) { const m = at((k + .5) * D); if (!here(m)) continue; const top = s => low(at(s)) - .1, crown = low(m) - 1.25, spring = crown - a, K = 9, arc = i => { const t = Math.PI * i / K; return [(k + .5) * D - Math.cos(t) * a, spring + Math.sin(t) * a]; };
      for (const e of [0, 1]) for (let i = 0; i < K; i++) { const [s0, y0] = arc(i), [s1, y1] = arc(i + 1), p = at(s0), q = at(s1), A = side(p, e, y0, .25), B = side(q, e, y1, .25), c = side(q, e, top(s1), .25), d = side(p, e, top(s0), .25); e ? Qd(B, A, d, c, STONE) : Qd(A, B, c, d, STONE); if (!e) Qd(side(p, 1, y0, .25), side(q, 1, y1, .25), B, A, STONE.map((v, i) => i > 2 ? v : v * .72)); }
      for (const s0 of k === n - 1 ? [k * D, L] : [k * D]) { const s = clamp(s0, pw / 2, L - pw / 2), p = at(s), g = ground(p) - 3, w = width(p), f = (y, k1, k2) => [[w[0] - .25 * k1, -1], [w[1] + .25 * k1, -1], [w[1] + .25 * k1, 1], [w[0] - .25 * k1, 1]].map(([u, v]) => [p.x + w[2] * u + p.tx * v * pw / 2 * k2, y, p.z + w[3] * u + p.tz * v * pw / 2 * k2]); if (spring - g > .5) T.quads.frustum(f(g, 1 + (spring - g) * .12, 1 + (spring - g) * .022), f(spring, 1, 1), STONE.map((v, i) => i > 2 ? v : v * .93)); for (const e of [0, 1]) { const x0 = side(at(s - pw / 2), e, spring, .25), x1 = side(at(s + pw / 2), e, spring, .25), t = low(p) - .1; e ? Qd(x1, x0, [x0[0], t, x0[2]], [x1[0], t, x1[2]], STONE) : Qd(x0, x1, [x1[0], t, x1[2]], [x0[0], t, x0[2]], STONE); } } } return;
  }
  if (look.kind === 'truss') { // a riveted through truss in spans of fifty metres or so
    const n = Math.max(1, Math.round(L / clamp(L, 44, 76))), D = L / n, H = 7.4, m = Math.max(4, 2 * Math.round(D / 14)); for (let k = 0; k < n; k++) { clear(k * D + 5, (k + 1) * D - 5); let prev = null; for (let i = 0; i <= m; i++) { const s = (k + i / m) * D, p = at(clamp(s, 0, L)), end = i === 0 || i === m, y = low(p), c = [0, 1].map(e => [side(p, e, y - .5, .3), side(p, e, y + (end ? -.5 : H), .3)]), b = { p, c, end }; if (prev && inside((prev.p.x + p.x) / 2, (prev.p.z + p.z) / 2) && own(p)) { for (const e of [0, 1]) { box(prev.c[e][0], c[e][0], .3, C); box(prev.c[e][1], c[e][1], .3, C); if (!end && !prev.end) i & 1 ? box(prev.c[e][0], c[e][1], .17, C) : box(prev.c[e][1], c[e][0], .17, C); if (!end) box(c[e][0], c[e][1], .2, C); } if (!end) { box(c[0][1], c[1][1], .2, C); if (!prev.end) box(prev.c[0][1], c[1][1], .1, C); } box(c[0][0], c[1][0], .25, C); } prev = b; } } return;
  }
  if (look.kind === 'cantilever') { // the Forth pattern: great double arms balanced on their piers
    const a = look.at.map(t => t * L); for (const c of a) { const m = 12; clear(c - look.arm, c + look.arm); for (const d of [-1, 1]) { let prev = null; for (let i = 0; i <= m; i++) { const u = i / m, s = c + d * u * look.arm; if (s < 0 || s > L) break; const p = at(s), y = low(p), up = y + 6 + (look.up - 6) * (1 - u) ** 1.15, dn = y - 3 - (look.dn - 3) * (1 - u) ** 1.7, g = i ? -1e9 : ground(p) - 2, q = [0, 1].map(e => [side(p, e, Math.max(dn, g), .5 + (1 - u) * 5), side(p, e, up, .5)]), b = { p, q }, r = lerp(1.25, .4, u); if (prev && inside((prev.p.x + p.x) / 2, (prev.p.z + p.z) / 2) && own(p)) for (const e of [0, 1]) { box(prev.q[e][0], q[e][0], r, C); box(prev.q[e][1], q[e][1], r * .8, C); box(prev.q[e][i & 1 ? 0 : 1], q[e][i & 1 ? 1 : 0], r * .55, C); box(q[e][0], q[e][1], r * .45, C); } if (here(p) && i % 2 === 0) { box(q[0][1], q[1][1], .4, C); box(q[0][0], q[1][0], .5, C); } if (!i && here(p)) for (const e of [0, 1]) { box(q[e][0], q[e][1], 1.5, C); box(q[e][0], q[1 - e][1], .5, C); T.quads.frustum([[-3.4, -3.4], [3.4, -3.4], [3.4, 3.4], [-3.4, 3.4]].map(([x, z]) => [q[e][0][0] + x, g - 4, q[e][0][2] + z]), [[-2.6, -2.6], [2.6, -2.6], [2.6, 2.6], [-2.6, 2.6]].map(([x, z]) => [q[e][0][0] + x, q[e][0][1] + 1, q[e][0][2] + z]), [.55, .53, .49]); } prev = b; } } } return;
  }
  const centres = (look.at || [.5]).map(t => t * L), deck = look.kind === 'deckarch', thr = look.kind === 'through';
  for (const c of centres) { const span = Math.min(look.span, L * .96), s0 = clamp(c - span / 2, 0, L - span), step = deck ? clamp(span / 14, 7, 26) : clamp(span / 18, 6, 18), n = Math.max(6, 2 * Math.round(span / step / 2)), A = at(s0), B = at(s0 + span), base = deck || thr ? Math.max(Math.min(ground(A), ground(B)) + 2, Math.min(A.h, B.h) - (deck ? look.lift * .94 : 24)) : 0; clear(s0 - (thr ? 6 : 0), s0 + span + (thr ? 6 : 0)); let prev = null;
    for (let i = 0; i <= n; i++) {
      const u = i / n, k = 4 * u * (1 - u), p = at(s0 + u * span), y = low(p), top = deck ? y - 2 : y + look.rise, bot = deck || thr ? base : y - .3, rib = lerp(bot, top, k), th = thr ? lerp(clamp(span * .036, 4, 18), clamp(span * .02, 2.2, 9), k) : 0, out = deck ? -(width(p)[1] - width(p)[0]) * .16 : .55, q = [0, 1].map(e => [side(p, e, rib, out), side(p, e, rib - th, out)]), b = { p, q }, r = thr ? clamp(span * .0032, .5, 1.5) : deck ? clamp(span * .006, .55, 1.6) : clamp(span * .006, .45, .95);
      if (prev && inside((prev.p.x + p.x) / 2, (prev.p.z + p.z) / 2) && own(p)) for (const e of [0, 1]) { box(prev.q[e][0], q[e][0], r, C); if (thr) { box(prev.q[e][1], q[e][1], r, C); box(prev.q[e][i & 1 ? 0 : 1], q[e][i & 1 ? 1 : 0], r * .45, C); } }
      if (here(p) && i && i < n) for (const e of [0, 1]) { const d = side(p, e, y - (deck ? .8 : .2), out); if (thr) box(q[e][0], q[e][1], r * .5, C); if (deck) { if (d[1] - rib > 1) box(q[e][0], d, r * .5, C); } else if (rib - th > y + 1) box([d[0], rib - th, d[2]], d, thr ? .16 : .09, thr ? C : [.72, .73, .73]); }
      if (here(p) && (deck ? i % 2 === 0 : rib - th > y + 6.4)) { box(q[0][0], q[1][0], r * .55, C); if (thr) box(q[0][1], q[1][1], r * .5, C); if (prev && !deck && prev.q[0][1][1] > y + 6.4) { box(prev.q[0][0], q[1][0], r * .3, C); box(prev.q[1][0], q[0][0], r * .3, C); } }
      if (here(p) && (i === 0 || i === n) && (deck || thr)) for (const e of [0, 1]) { const [x, , z] = q[e][0], g = ground(p) - 5; if (base + 1 > g) T.quads.frustum([[-2.6, -2.6], [2.6, -2.6], [2.6, 2.6], [-2.6, 2.6]].map(([a, b]) => [x + a * 1.3, g, z + b * 1.3]), [[-2.6, -2.6], [2.6, -2.6], [2.6, 2.6], [-2.6, 2.6]].map(([a, b]) => [x + a, base + 1.4, z + b]), [.56, .54, .50]); if (thr && span > 250) for (const w of [-1, 1]) { const o = side(p, e, 0, 7), d = (i ? 1 : -1) * 5; T.quads.frustum([[-4, -4], [4, -4], [4, 4], [-4, 4]].map(([a, b]) => [o[0] + a + p.tx * d, g, o[2] + b + p.tz * d]), [[-3.4, -3.4], [3.4, -3.4], [3.4, 3.4], [-3.4, 3.4]].map(([a, b]) => [o[0] + a + p.tx * d, y + 34, o[2] + b + p.tz * d]), [.62, .58, .50]); if (w > 0) break; } }
      prev = b;
    } }
}

const GIRD = [.50, .53, .54, 1], CONC = [.60, .59, .56, 0], WIRE = [.66, .68, .69, 3], BEACON = [1.9, .10, .06, 0];
// One suspension or cable-stayed bridge: towers on their foundations, cables, and the blocks that hold the ends
function suspend({ T, S, ch, feet, g, at, width, own, under, inside, box, rod, ground, paint, look }) {
  const { L } = ch, { towers, spans, stay, first, last } = g, mid0 = towers.some(t => t.mid), steel = paint || !stay || look > .62, col = paint ? [...paint, 1] : steel ? [...(stay ? [.70, .72, .72] : look > .8 ? [.40, .50, .46] : look < .18 ? [.44, .55, .62] : [.60, .63, .64]), 1] : [.66, .65, .62, 0], A = stay && !mid0 && !towers.some(t => t.parts.length) && look > .4, cross = !stay && look < .72;
  const edge = [0, 1].map(e => p => { const w = width(p), u = mid0 ? (w[0] + w[1]) / 2 : w[e] + (e ? -.5 : .5); return [p.x + w[2] * u, p.z + w[3] * u]; }), // the very edge of the deck
    socket = (p, e, d) => { const w = width(p), s = e ? -1 : 1; box([d[0] - p.tx * .32, d[1] - .15, d[2] - p.tz * .32], [d[0] + p.tx * .32, d[1] - .15, d[2] + p.tz * .32], .24, GIRD); box([d[0], d[1], d[2]], [d[0], d[1] + .75, d[2]], .12, GIRD); box([d[0], d[1] - .62, d[2]], [d[0] + w[2] * s * 1.6, d[1] - .62, d[2] + w[3] * s * 1.6], .17, GIRD); }, // where a hanger holds it
     deckAt = (p, e) => { const [x, z] = edge[e](p), w = width(p); return [x, (mid0 ? p.h : w[4 + e]) - .15, z]; };
  for (const t of towers) {
    const p = at(t.s); if (!inside(p.x, p.z) || !own(p) || t.fine || t.mid) continue; const [lo, hi, nx, nz, hl, hr] = width(p), dn = Math.min(p.h, hl, hr), up1 = Math.max(p.h, hl, hr), g0 = ground(p), rise = t.top - p.h, dt = clamp(rise * .035, 1.3, 3.8), dw = clamp(rise * .022, 1, 2.6), q = (u, v, y) => [p.x + nx * u + p.tx * v, y, p.z + nz * u + p.tz * v], block = (u, v, a, b, y0, y1, k, c) => T.quads.frustum([[-a, -b], [a, -b], [a, b], [-a, b]].map(([i, j]) => q(u + i, v + j, y0)), [[-a * k, -b * k], [a * k, -b * k], [a * k, b * k], [-a * k, b * k]].map(([i, j]) => q(u + i, v + j, y1)), c);
    const cu = (lo + hi) / 2, half = (hi - lo) / 2, legs = [[lo - dw, -1], [hi + dw, 1]].map(([o0, d]) => { let o = o0; for (let k = 0; k < 7 && T.blocked?.(p.x + nx * o, p.z + nz * o, dn - 3, dw + .8); k++) o += d * 1.6; return [o, d]; });
    const apex = 1.1 + dw * .4, lean = (o, d, y) => A ? cu + d * lerp(Math.abs(o - cu), apex, clamp((y - p.h) / (t.top - p.h), -.35, 1)) : o - d * (y - g0) * .012, foot = t.sea ? g0 + 6 : g0 + 3; feet.push([p.x, p.z, half + dw * 3 + 12]);
    // what it stands on: a great block of concrete in the sea with a step round it, or a plinth for each leg on land
    if (t.sea) { const a = half + dw * 2 + (A ? half * .35 : 0) + 5, b = clamp(rise * .16, 9, 21); block(cu, 0, a + 2.4, b + 2.4, g0 - 9, g0 + 2.6, .985, CONC); block(cu, 0, a, b, g0 + 2.4, foot, .97, CONC); }
    for (const [o, d] of legs) { const f = (y, k) => [[-dw * k, -dt * k], [dw * k, -dt * k], [dw * k, dt * k], [-dw * k, dt * k]].map(([a, b]) => q(lean(o, d, y) + a, b, y)); const n = 3; for (let k = 0; k < n; k++) { const y0 = lerp(g0 - 4, t.top, k / n), y1 = lerp(g0 - 4, t.top, (k + 1) / n), w = v => lerp(1.18, .8, v); T.quads.frustum(f(y0, w(k / n)), f(y1, w((k + 1) / n)), col); }
      if (!t.sea) { block(lean(o, d, g0), 0, dw * 2.1, dt * 1.9, g0 - 5, foot, .9, CONC); } block(lean(o, d, foot), 0, dw * 1.45, dt * 1.35, foot - .5, foot + 1.6, .92, CONC);
      if (!A) { block(lean(o, d, t.top), 0, dw * 1.05, dt * 1.1, t.top - .4, t.top + 1.7, .8, col); block(lean(o, d, t.top), 0, .28, .28, t.top + 1.7, t.top + 2.5, 1, BEACON); if (!stay) box(q(lean(o, d, t.top), 0, t.top + .35), q((d < 0 ? lo + .5 : hi - .5) + d * .3, 0, t.top + .35), .62, col); /* the saddle reaches in to the cable */ } }
    if (A) { block(cu, 0, apex + dw * 1.1, dt * .9, t.top - rise * .06, t.top + 1.4, .8, col); block(cu, 0, .28, .28, t.top + 1.4, t.top + 2.2, 1, BEACON); }
    const bar = (y, k) => box(q(lean(...legs[0], y), 0, y), q(lean(...legs[1], y), 0, y), k, col), below = dn - (under(p) ? 12 : 5.4); if (below - g0 > 6) bar(below, 1.5);
    const levels = A ? [] : cross ? [up1 + 9, ...[.42, .70].map(k => p.h + rise * k), t.top - 1.8] : [p.h + rise * .42, p.h + rise * .72, t.top - 1.6]; levels.forEach((y, k) => { if (y < up1 + 8) return; bar(y, k === levels.length - 1 ? 1.6 : 1.2); });
    if (cross) { const X = (y0, y1) => { if (y1 - y0 < 9) return; for (const [a, b] of [[0, 1], [1, 0]]) box(q(lean(...legs[a], y0), 0, y0), q(lean(...legs[b], y1), 0, y1), .62, col); }; for (let k = 1; k < levels.length; k++) X(levels[k - 1], levels[k]); let y0 = foot + 2; while (below - y0 > 9) { const y1 = Math.min(below, y0 + half * 2.1); X(y0, below - y1 < 9 ? below : y1); if (below - y1 < 9) break; y0 = y1; bar(y0, .9); } }
  }
  const step = 13, seen = p => p.x > -40 && p.z > -40 && p.x < S + 40 && p.z < S + 40;
  if (stay) { for (const [i, t] of towers.entries()) for (const d of [-1, 1]) { const o = towers[i + d], R = o ? Math.abs(o.s - t.s) * .5 - 5 : d < 0 ? t.s - first : last - t.s, base = at(t.s); if (R < 24 || base.x < -400 || base.z < -400 || base.x > S + 400 || base.z > S + 400) continue; const w = width(base), n = Math.max(3, Math.round(R / 12.5)); for (let k = 1; k <= n; k++) { const r = 11 + (R - 11) * (k / n), p = at(t.s + d * r); if (!inside(p.x, p.z) || !own(p)) continue; const y = lerp(base.h + (t.top - base.h) * .52, t.top - 2, k / n); for (const e of [0, 1]) { const f = A ? [base.x + w[2] * ((w[0] + w[1]) / 2 + (e ? .8 : -.8)), base.z + w[3] * ((w[0] + w[1]) / 2 + (e ? .8 : -.8))] : edge[e](base), c = deckAt(p, e); rod(c, [f[0], y, f[1]], .11, [.78, .79, .78, 3], 5); box(c, [c[0], c[1] + .9, c[2]], .24, GIRD); } } } return; }
  const wire = clamp(Math.max(...spans.map(([a, b]) => towers[b].s - towers[a].s)) * .00052, .3, .58), strand = (s0, s1, y, out) => { // a cable from s0 to s1 whose height is y(s), with hangers down to the deck; out(s): how far it swings clear of the deck
    const n = Math.max(2, Math.ceil(Math.abs(s1 - s0) / step)); let a = null;
    for (let i = 0; i <= n; i++) { const s = lerp(s0, s1, i / n), p = at(s); if (!seen(p)) { a = null; continue; } const mine = own(p), c = [0, 1].map(e => { const d = deckAt(p, e), w = width(p), o = out ? out(s) * (e ? 1 : -1) : 0; return [d[0] + w[2] * o, y(s), d[2] + w[3] * o]; }), b = { p, c, mine }; if (a && mine && inside((a.p.x + p.x) / 2, (a.p.z + p.z) / 2)) for (const e of [0, 1]) rod(a.c[e], c[e], wire, WIRE, 7); if (mine && i > 0 && i < n && inside(p.x, p.z)) for (const e of [0, 1]) { const d = deckAt(p, e); if (c[e][1] - d[1] > 2.6) { rod(d, c[e], .055, WIRE, 4); socket(p, e, d); box([c[e][0], c[e][1] - wire - .28, c[e][2]], [c[e][0], c[e][1] + wire + .06, c[e][2]], wire * .62, WIRE); } } a = b; }
  };
  for (const [i, j] of spans) { const a = towers[i], b = towers[j], low = at((a.s + b.s) / 2).h + 3, D = b.s - a.s; strand(a.s, b.s, s => { const u = (s - a.s) / D, l = lerp(a.top, b.top, u); return l - 4 * u * (1 - u) * ((a.top + b.top) / 2 - low); }); }
  for (const [t, d] of [[towers[0], -1], [towers[towers.length - 1], 1]]) { const D = d < 0 ? t.s - first : last - t.s; if (D < 25) continue; const end = at(t.s + d * D).h, OUT = 2.9; strand(t.s, t.s + d * D, s => { const u = Math.abs(s - t.s) / D; return lerp(t.top, end + .7, u) - 4 * u * (1 - u) * D * .05; }, s => { const u = clamp((Math.abs(s - t.s) - D + 80) / 66, 0, 1); return OUT * u * u * (3 - 2 * u); });
    const q = at(t.s + d * D), g0 = ground(q); if (inside(q.x, q.z) && own(q) && q.h - g0 > 6) { const f = (y, k, l) => [[0, -1], [1, -1], [1, 1], [0, 1]].map(([e, b]) => { const c = edge[e](q), w = width(q), a = e ? 1 : -1; return [c[0] + w[2] * a * 1.6 * k + q.tx * b * l, y, c[1] + w[3] * a * 1.6 * k + q.tz * b * l]; }); const top = q.h - (under(q) ? 10.8 : 1.6); T.quads.frustum(f(g0 - 7, 3.4, 13), f(Math.min(top, g0 + 4), 3.1, 12.4), CONC); if (top - g0 > 6) T.quads.frustum(f(g0 + 3.8, 1.6, 9), f(top, 1, 5.5), CONC); }
    // on it, either side of the deck, a housing the cable runs into; it slopes down to the back
    if (inside(q.x, q.z) && own(q)) { const w = width(q), foot0 = q.h - g0 > 6 ? Math.min(q.h - (under(q) ? 10.8 : 1.6), q.h - 1.6) - 1.2 : g0 - 2; for (const e of [0, 1]) { const a = e ? 1 : -1, c = edge[e](q), V = (o, v, y) => [c[0] + w[2] * a * o + q.tx * d * v, y, c[1] + w[3] * a * o + q.tz * d * v], ring = (v0, v1, y0, y1, k) => [V(.75 - k, v0, y0), V(OUT * 2 - .35 + k, v0, y0), V(OUT * 2 - .35 + k, v1, y1), V(.75 - k, v1, y1)], lo = ring(-5.5, 13, foot0, foot0, .0), hi = ring(-3.2, 9, end + 2.5, end - 1.4, 0), R = (e ? 1 : -1) * d > 0 ? x => x : x => x.reverse(); T.quads.frustum(R(lo), R(hi), CONC); const m = V(OUT - .5 + .5, -4.4, end + .55); box([m[0] - q.tx * d * .5, m[1] - .1, m[2] - q.tz * d * .5], [m[0] + q.tx * d * 1.6, m[1] + .2, m[2] + q.tz * d * 1.6], wire + .42, GIRD); } } } // the block that holds the end of the cable
}

// Where to put the joints of a truss or girder: evenly, but always one where the bridge crosses from one map tile to the next,
// so that both tiles find the same ones however much of the bridge each of them knows
function joints(ch) {
  if (ch.joints) return ch.joints; const { pts, L } = ch, cut = [0], out = []; for (let i = 1; i < pts.length; i++) if (pts[i].net !== pts[i - 1].net && pts[i].s - cut[cut.length - 1] > 2) cut.push(pts[i].s); if (L - cut[cut.length - 1] > 2) cut.push(L); else cut[cut.length - 1] = L;
  for (let k = 1; k < cut.length; k++) { const n = Math.max(2, 2 * Math.round((cut[k] - cut[k - 1]) / 26)); for (let i = k > 1 ? 1 : 0; i <= n; i++) out.push([lerp(cut[k - 1], cut[k], i / n), i]); } return ch.joints = out;
}
export function bridges(T, G, box, rod = box) {
  const { S } = T, claims = [], posts = [], solids = [], feet = [], frames = [], truss = [], free = new Uint8Array(G.nx.length), decks = new Map(), Q = 40;
  const railBr = new Map(), minor = new Map(), low = new Map(), file = (m, id, hw) => { const k = Math.floor(G.nx[id] / Q) * 9973 + Math.floor(G.nz[id] / Q); (m.get(k) || m.set(k, []).get(k)).push(id, hw); };
  for (const l of G.near) if (l.br === 1) for (const id of l.n) { if (l.rank > 4) { if (!l.ramp) file(decks, id, l.hw); continue; } file(l.kind === 4 ? railBr : minor, id, l.hw); if (l.kind === 4 && G.slung[id] < 0) { file(low, id, l.hw); free[id] = 3; } }
  const inside = (x, z) => x >= 0 && z >= 0 && x < S && z < S;
  for (const ch of G.chains) {
    if (ch.type !== 1 || ch.pts.some(p => { const m = G.maps.get(p.net.key)?.[p.id] ?? -1; return m >= 0 && G.gone[m]; })) continue; const shape = style(ch, T), big = !shape?.known && !ch.ramp && plan(ch) || { towers: [], groups: [] }, { pts, prof, L } = ch, { towers, groups } = big, look = towers.length ? null : shape; if (!look && (ch.ramp || ch.rank < 5 || (!towers.length && !low.size))) continue; const group = ch.rank === 0 ? railBr : ch.rank < 5 ? minor : decks; const P = pts.map(p => ({ x: p.net.nx[p.id] + (p.net.x - T.x) * S, z: p.net.nz[p.id] + (p.net.y - T.y) * S, m: G.maps.get(p.net.key)?.[p.id] ?? -1 }));
    const hung = s => groups.some(g => s > g.first && s < g.last);
    for (const t of towers) for (const q of t.parts) for (const p of pts) { claims.push({ x: q.x + (netOf(ch, q).x - T.x) * S, z: q.z + (netOf(ch, q).y - T.y) * S, r: q.r + 4, steel: t.fine || t.mid, deck: t.mid ? prof[idx(pts, t.s)] : null }); break; }
    const at = s => { s = clamp(s, 0, L); const i = Math.max(1, idx(pts, s)), a = P[i - 1], b = P[i], u = clamp((s - pts[i - 1].s) / (pts[i].s - pts[i - 1].s || 1), 0, 1), dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz), c = d > .01 ? null : P[i - 2] || P[i + 1] || b, ex = c ? (i > 1 ? b.x - c.x : c.x - a.x) : dx, ez = c ? (i > 1 ? b.z - c.z : c.z - a.z) : dz, e = Math.hypot(ex, ez) || 1, ha = a.m >= 0 ? G.nh[a.m] : prof[i - 1], hb = b.m >= 0 ? G.nh[b.m] : prof[i]; return { x: lerp(a.x, b.x, u), z: lerp(a.z, b.z, u), h: lerp(ha, hb, u), tx: ex / e, tz: ez / e, s }; };
    // Twin carriageways share one set of towers: the one with its twin on the right draws for both
    const here = P.filter(p => p.x > -90 && p.z > -90 && p.x < S + 90 && p.z < S + 90); if (here.length < 2) continue; const A = here[0], B = here[here.length - 1], flip = (B.x - A.x) * .3342 + (B.z - A.z) * .9425 < 0 ? -1 : 1, hwOwn = ch.rank === 0 ? 2.1 : ch.rank < 5 ? 3.6 : ch.rank === 8 ? 5.8 : 5;
    const width = p => { // sideways reach of the whole crossing at p: [left, right] distances along the normal, and the deck height at each side
      if (p.w) return p.w; let lo = -hwOwn, hi = hwOwn, hl = p.h, hr = p.h; const nx = -p.tz * flip, nz = p.tx * flip; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const a = group.get((Math.floor(p.x / Q) + i) * 9973 + Math.floor(p.z / Q) + j); if (a) for (let k = 0; k < a.length; k += 2) { const dx = G.nx[a[k]] - p.x, dz = G.nz[a[k]] - p.z, v = dx * nx + dz * nz, w = Math.abs(dx * p.tx + dz * p.tz); if (w > 7 || Math.abs(v) < (ch.rank ? 5 : 2.6) || Math.abs(v) > (ch.rank ? 34 : 26) || Math.abs(G.nh[a[k]] - p.h) > (ch.rank ? 9 : 2.5)) continue; if (v - a[k + 1] < lo) { lo = v - a[k + 1]; hl = G.nh[a[k]]; } if (v + a[k + 1] > hi) { hi = v + a[k + 1]; hr = G.nh[a[k]]; } } }
      return p.w = [lo - 1.7, hi + 1.7, nx, nz, hl, hr];
    };
    pts.forEach((p, i) => { if (P[i].m >= 0 && hung(p.s)) free[P[i].m] = 1; });
    if (look) { drawStyle({ T, S, ch, at, width, own: p => width(p)[0] > -hwOwn - 2, inside, box, look, free, pts, P }); if (!low.size || ch.rank < 5) continue; }
    // is there a railway deck slung underneath here?
    const under = p => { if (p.u !== undefined) return p.u; const [lo, hi, nx, nz] = width(p); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const a = low.get((Math.floor(p.x / Q) + i) * 9973 + Math.floor(p.z / Q) + j); if (a) for (let k = 0; k < a.length; k += 2) { const dx = G.nx[a[k]] - p.x, dz = G.nz[a[k]] - p.z, v = dx * nx + dz * nz; if (Math.abs(dx * p.tx + dz * p.tz) < 9 && v > lo && v < hi && p.h - G.nh[a[k]] > 3) return p.u = true; } } return p.u = false; };
    const own = p => width(p)[0] > -hwOwn - 2; // nothing further out on the left: this chain is the leftmost
    const paint = towers.find(t => t.col)?.col, look1 = hash(Math.round((pts[0].net.x + pts[pts.length - 1].net.x) * .5) * 3.1 + Math.round((pts[0].net.y + pts[pts.length - 1].net.y) * .5) * 7.7), ground = p => T.terr(clamp(p.x, 0, S), clamp(p.z, 0, S));
    // What carries the deck: a truss with the railway inside it, or a slim box girder. Drawn by the leftmost carriageway for the whole width.
    const dp0 = 13, ns = joints(ch); let prev = null, legs = 0; const Z = low.size ? zones(ch, groups, stands(ch).filter(c => c.isle).map(c => c.s), s => { const q = pts[Math.min(pts.length - 1, idx(pts, s))]; return wet(q.net, q.net.nx[q.id], q.net.nz[q.id]); }) : null; if (Z) doubleDeck({ T, S, G, Z, ns, at, width, own, under, hung, inside, box, ground, low, Q, frames, truss, posts, solids, towers });
    for (const [s, i] of ns) { if (Z && !hung(s)) { prev = null; continue; }
      const p = at(s); if (p.x < -40 || p.z < -40 || p.x > S + 40 || p.z > S + 40) { prev = null; continue; } if (!own(p)) { prev = null; continue; }
      const w = width(p), tr = under(p), hu = hung(s), y = Math.min(p.h, w[4], w[5]), at2 = (u, h) => [p.x + w[2] * u, h, p.z + w[3] * u], q = { L: w[0] + .5, R: w[1] - .5, y, tr, hu, at2, p, i };
      if (prev && inside((prev.p.x + p.x) / 2, (prev.p.z + p.z) / 2) && Math.abs(prev.L - q.L) < 3 && Math.abs(prev.R - q.R) < 3) {
        const a = prev, b = q;
        if (a.tr && b.tr) {
          truss.push([p.x, p.z]); const dp = 13; for (const e of ['L', 'R']) { const A = h => a.at2(a[e], a.y + h), B = h => b.at2(b[e], b.y + h); box(A(-1.5), B(-1.5), .46, GIRD); box(A(-dp), B(-dp), .46, GIRD); box(B(-1.5), B(-dp), .26, GIRD); i & 1 ? box(A(-dp), B(-1.5), .36, GIRD) : box(A(-1.5), B(-dp), .36, GIRD); }
          box(b.at2(b.L, b.y - dp), b.at2(b.R, b.y - dp), .3, GIRD); box(b.at2(b.L, b.y - 1.7), b.at2(b.R, b.y - 1.7), .3, GIRD); box(i & 1 ? a.at2(a.L, a.y - dp) : a.at2(a.R, a.y - dp), i & 1 ? b.at2(b.R, b.y - dp) : b.at2(b.L, b.y - dp), .14, GIRD);
          T.quads.quad(a.at2(a.L, a.y - 1.32), b.at2(b.L, b.y - 1.32), b.at2(b.R, b.y - 1.32), a.at2(a.R, a.y - 1.32), [.30, .31, .32]); T.quads.quad(a.at2(a.L, a.y - .16), a.at2(a.R, a.y - .16), b.at2(b.R, b.y - .16), b.at2(b.L, b.y - .16), [.34, .34, .33]);
        } else if (a.hu || b.hu) { // box girder, wider at the top
          const f = (q, u, h) => q.at2(u, q.y + h), A = [[a.L, -.14], [a.R, -.14], [a.R - 3, -3], [a.L + 3, -3]].map(([u, h]) => f(a, u, h)), B = [[b.L, -.14], [b.R, -.14], [b.R - 3, -3], [b.L + 3, -3]].map(([u, h]) => f(b, u, h)); for (let k = 0; k < 4; k++) { const n = (k + 1) % 4; T.quads.quad(A[k], A[n], B[n], B[k], k ? GIRD : [.34, .34, .33]); }
        }
      }
      // away from the cables a double-decker stands on portal frames, legs outside both decks
      if (tr && !hu && i % 6 === 0 && i > 0 && inside(p.x, p.z)) { const g = ground(p), over = towers.some(t => Math.abs(t.s - s) < 30); if (y - g > 6 && !over) { for (const u of [q.L - .9, q.R + .9]) { { const c = at2(u, 0); if (T.blocked?.(c[0], c[2], y - 3, 1.5)) continue; posts.push([c[0], c[2]]); } const f = (h, k) => [[-1.1, -1.3], [1.1, -1.3], [1.1, 1.3], [-1.1, 1.3]].map(([a, b]) => { const c = at2(u + a * k, h); return [c[0] + p.tx * b * k, h, c[2] + p.tz * b * k]; }); frames.push([p.x, p.z]); T.quads.frustum(f(g - 4, 1.35), f(y - 1.4, 1), CONC); T.quads.frustum(f(g - 4, 2.7), f(g + .8, 2.4), CONC); } if (y - g > 15) for (const h of [y - dp0 - 1, y - 2.2]) box(at2(q.L - 1, h), at2(q.R + 1, h), .85, CONC); } }
      prev = q;
    }
    for (const g of groups) suspend({ T, S, ch, feet, g, at, width, own, under, inside, box, rod, ground, paint, look: look1 });
  }
  // other decks slung from the same cables (a twin alongside) need no piers either
  const slung = new Map(); for (let i = 0; i < free.length; i++) if (free[i] === 1) { const k = Math.floor(G.nx[i] / Q) * 9973 + Math.floor(G.nz[i] / Q); (slung.get(k) || slung.set(k, []).get(k)).push(i); }
  if (slung.size) for (const l of G.near) if (l.br === 1) for (const id of l.n) { if (free[id]) continue; const u = Math.floor(G.nx[id] / Q), v = Math.floor(G.nz[id] / Q); for (let a = -1; a <= 1 && !free[id]; a++) for (let b = -1; b <= 1; b++) if ((slung.get((u + a) * 9973 + v + b) || []).some(j => Math.hypot(G.nx[j] - G.nx[id], G.nz[j] - G.nz[id]) < 26 && Math.abs(G.nh[j] - G.nh[id]) < 3.5)) { free[id] = 2; break; } } // at the same height: not a motorway high above an arched street bridge
  // road decks over a slung railway stand on the shared portal frames, not on piers of their own through the tracks
  if (low.size) for (const l of G.near) if (l.br === 1 && l.rank > 3) for (const id of l.n) { const u = Math.floor(G.nx[id] / Q), v = Math.floor(G.nz[id] / Q); for (let a = -1; a <= 1 && !free[id]; a++) for (let b = -1; b <= 1; b++) if ((low.get((u + a) * 9973 + v + b) || []).some((j, k) => !(k & 1) && Math.hypot(G.nx[j] - G.nx[id], G.nz[j] - G.nz[id]) < 17)) { free[id] = 3; break; } }
  // only where a truss or girders of the double-decker were really drawn; anywhere else a deck gets girders and piers of its own
  if (low.size) { const near = new Set(); for (const [x, z] of truss) { const u = Math.floor(x / 20), v = Math.floor(z / 20); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) near.add((u + a) * 9973 + v + b); } for (let i = 0; i < free.length; i++) if (free[i] === 3 && inside(G.nx[i], G.nz[i]) && !near.has(Math.floor(G.nx[i] / 20) * 9973 + Math.floor(G.nz[i] / 20))) free[i] = 0; }
  return { claims, posts, solids, free, feet, legs: frames, truss };
}
const netOf = (ch, t) => ch.pts.find(p => p.net.tall?.includes(t)).net;
function idx(pts, s) { let a = 0, b = pts.length - 1; while (a < b) { const m = (a + b) >> 1; pts[m].s < s ? a = m + 1 : b = m; } return a; }
