// The road network around one map tile, with heights.
//
// Map data comes in square tiles, but roads do not care about tiles. To make sure two neighbouring tiles
// always agree on how high a road is where they meet, every tile
//  1. turns its own lines into a small "net" (always from its own data, so the result is always the same),
//  2. stitches its net to the eight around it before working out any heights, and
//  3. follows each bridge or tunnel from end to end, across as many tiles as it takes, by one shared rule.
import { clamp, lerp, sstep } from './geo.js';
import { settle, roof, part } from './levels.js';
import { meet } from './seam.js';
import { wideWater } from './bridge.js';

export const EXT = 4096;
export const DECK2 = 7.4; // how far a railway deck hangs below the road deck it shares a bridge with
const MARGIN = 520; // metres of neighbouring roads that can influence heights in this tile

// half width (m), rank, marking kind. Kinds: 0 plain, 1 centre line, 2 one-way lanes, 3 unpaved, 4 rail, 5 runway
const ROAD = {
  motorway: [5.8, 8, 2], trunk: [5, 7, 1], primary: [5.2, 6, 1], secondary: [4.6, 5, 1], tertiary: [4, 4, 1],
  minor: [3.3, 3, 0], busway: [3.2, 3, 0], raceway: [6, 6, 2], service: [2.2, 2, 0], track: [1.7, 1, 3], rail: [1.6, 0, 4], transit: [1.5, 0, 4],
};
// steepest believable gradient by rank; anything beyond is noise in the elevation data
const GRADE = [.05, .4, .33, .3, .2, .18, .16, .13, .085];

export function collectLines(vt, hilly) {
  const lines = [], paint = [];
  for (const f of vt.transportation || []) {
    if (f.type !== 2) continue;
    const p = f.props, r = ROAD[p.class];
    if (!r) { if (p.class === 'path' && p.brunnel !== 'tunnel') for (const g of f.geom) paint.push({ g, w: p.subclass === 'pedestrian' ? 5 : 1.8 }); continue; }
    if (r[2] === 4 && p.brunnel === 'tunnel' && (!hilly || p.class !== 'rail' || p.service || p.subclass === 'subway')) continue; // through hills the main lines keep their tunnels; under a city they would only undermine the streets
    const tram = p.subclass === 'tram' ? 1 : 0;
    let [hw, rank, kind] = r;
    const ow = p.oneway === 1 || p.oneway === true ? 1 : p.oneway === -1 ? -1 : 0;
    if (p.ramp) { hw = 3.2; kind = 2; }
    else if (ow && kind === 1) kind = 2;
    if (kind < 3 && (p.surface === 'unpaved')) kind = 3;
    for (const g of f.geom) lines.push({ g, hw: tram ? 1.2 : hw, rank, kind, ow, tram, sub: tram ? 1 : p.class === 'transit' ? 2 : 0, sv: p.service ? 1 : 0, ramp: p.ramp ? 1 : 0, br: p.brunnel === 'bridge' ? 1 : p.brunnel === 'tunnel' ? 2 : 0, layer: p.layer || 0 });
  }
  for (const f of vt.aeroway || []) {
    if (f.type !== 2) continue;
    const rw = f.props.class === 'runway';
    if (rw || f.props.class === 'taxiway') for (const g of f.geom) lines.push({ g, hw: rw ? 22 : 9, rank: rw ? 2 : 1, kind: rw ? 5 : 0, ow: 0, ramp: 0, br: 0, layer: 0, aero: 1 });
  }
  return { lines, paint };
}

// ---------------------------------------------------------------- one tile's net
// Lines are cut exactly at the tile edge and resampled to a point every 9 m or so. T gives S (tile size, m) and demAt.
const relief = (S, demAt) => { let a = 1e9, b = -1e9; for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) { const h = demAt(S * i / 6, S * j / 6); a = Math.min(a, h); b = Math.max(b, h); } return b - a; };
// The map gives streets a class, not a width. Between houses, a street is only as wide as the houses leave it.
function fitStreets(lines, vt, U) {
  const C = 48, cells = new Map(), B = []; for (const f of vt.building || []) if (f.type === 3) for (const g of f.geom) for (let i = 0; i + 3 < g.length; i += 2) { const k = B.push(g[i], g[i + 1], g[i + 2], g[i + 3]) - 4; for (let u = Math.floor(Math.min(g[i], g[i + 2]) / C); u <= Math.floor(Math.max(g[i], g[i + 2]) / C); u++) for (let v = Math.floor(Math.min(g[i + 1], g[i + 3]) / C); v <= Math.floor(Math.max(g[i + 1], g[i + 3]) / C); v++) { const c = u * 9973 + v; (cells.get(c) || cells.set(c, []).get(c)).push(k); } }
  if (!B.length) return; const least = { 2: 1.7, 3: 2.35, 4: 3 };
  for (const l of lines) { const min = least[l.rank]; if (!min || l.ramp || l.aero || l.kind > 3 || l.br) continue; const g = l.g, d = []; for (let i = 0; i + 3 < g.length; i += 2) { const ex = g[i + 2] - g[i], ez = g[i + 3] - g[i + 1], L = Math.hypot(ex, ez), n = Math.max(1, Math.round(L * U / 6)); for (let j = 0; j < n; j++) { const x = g[i] + ex * (j + .5) / n, z = g[i + 1] + ez * (j + .5) / n; let b = l.hw + .3, r = b / U; for (let u = Math.floor((x - r) / C); u <= Math.floor((x + r) / C); u++) for (let v = Math.floor((z - r) / C); v <= Math.floor((z + r) / C); v++) { const near = cells.get(u * 9973 + v); if (near) for (const k of near) { const x0 = B[k], x1 = B[k + 2], z0 = B[k + 1], z1 = B[k + 3]; if ((x0 < x1 ? x0 : x1) > x + r || (x0 < x1 ? x1 : x0) < x - r || (z0 < z1 ? z0 : z1) > z + r || (z0 < z1 ? z1 : z0) < z - r) continue; const ax = B[k + 2] - B[k], az = B[k + 3] - B[k + 1], t = clamp(((x - B[k]) * ax + (z - B[k + 1]) * az) / (ax * ax + az * az || 1), 0, 1); b = Math.min(b, Math.hypot(x - B[k] - ax * t, z - B[k + 1] - az * t) * U); r = b / U; } } d.push(b); } }
    d.sort((a, b) => a - b); const w = Math.max(min, Math.min(l.hw, Math.round((d[Math.floor(d.length * .04)] - .3) * 10) / 10)); if (w < l.hw - .15) { l.hw = w; l.tight = 1; } }
}
export function makeNet(T, vt) {
  const { S, demAt } = T, U = S / EXT, { lines, paint } = collectLines(vt, relief(S, demAt) > 110); fitStreets(lines, vt, U);
  const nx = [], nz = [], n0 = [], seen = new Map(), net = { x: T.x, y: T.y, key: T.x + '/' + T.y, S, paint, lines: [], border: [[], [], [], []], side: new Map(), inc: new Map() };
  const node = (x, z) => { nx.push(x); nz.push(z); n0.push(demAt(x, z)); return nx.length - 1; };
  const vertex = (px, py) => { // shared point: a real map vertex, or a cut on the tile edge
    const k = Math.round(px * 8) + ',' + Math.round(py * 8); let id = seen.get(k);
    if (id === undefined) {
      seen.set(k, id = node(px * U, py * U)); const sd = px <= 0 ? 0 : px >= EXT ? 1 : py <= 0 ? 2 : py >= EXT ? 3 : -1;
      if (sd >= 0) { const c = sd < 2 ? py : px; net.side.set(id, [sd, c]); net.border[sd].push([c, id]); if (sd === 0) nx[id] = 0; if (sd === 1) nx[id] = S; if (sd === 2) nz[id] = 0; if (sd === 3) nz[id] = S; }
    }
    return id;
  };
  for (const L of lines) {
    const g = L.g, n = g.length / 2; let cur = null;
    const tan = i => { // unit tangent at vertex i, or null at sharp corners and ends
      if (i <= 0 || i >= n - 1) return null;
      let ax = g[2 * i] - g[2 * i - 2], ay = g[2 * i + 1] - g[2 * i - 1], bx = g[2 * i + 2] - g[2 * i], by = g[2 * i + 3] - g[2 * i + 1];
      const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by); if (!la || !lb) return null;
      ax /= la; ay /= la; bx /= lb; by /= lb; if (ax * bx + ay * by < .25) return null;
      const m = Math.hypot(ax + bx, ay + by); return [(ax + bx) / m, (ay + by) / m];
    };
    const close = () => { if (cur && cur.n.length > 1) { cur.len = cur.s[cur.s.length - 1]; cur.li = net.lines.length; net.lines.push(cur); } cur = null; };
    const put = id => { const a = cur.n; if (a.length && a[a.length - 1] === id) return; const p = a[a.length - 1]; cur.s.push(a.length ? cur.s[a.length - 1] + Math.hypot(nx[id] - nx[p], nz[id] - nz[p]) : 0); a.push(id); };
    for (let i = 0; i < n - 1; i++) {
      const ax = g[2 * i], ay = g[2 * i + 1], bx = g[2 * i + 2], by = g[2 * i + 3], ex = bx - ax, ey = by - ay; if (!ex && !ey) continue;
      let t0 = 0, t1 = 1; for (const [p, q] of [[-ex, ax], [ex, EXT - ax], [-ey, ay], [ey, EXT - ay]]) { if (p === 0) { if (q < 0) t1 = -1; } else if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p); }
      if (t0 >= t1) { close(); continue; }
      const fix = v => v < 1e-6 ? 0 : v > EXT - 1e-6 ? EXT : v, at = t => t === 0 ? [ax, ay] : t === 1 ? [bx, by] : [fix(ax + ex * t), fix(ay + ey * t)];
      if (t0 > 0) close();
      if (!cur) cur = { n: [], s: [], hw: L.hw, rank: L.rank, kind: L.kind, ow: L.ow, ramp: L.ramp, br: L.br, layer: L.layer, aero: L.aero, tram: L.tram, sub: L.sub, sv: L.sv, tight: L.tight, g: L.aero ? .03 : L.tram ? .12 : L.ramp ? .1 : GRADE[L.rank] };
      put(vertex(...at(t0)));
      const len = Math.hypot(ex, ey) * U, dx = ex * U / len, dz = ey * U / len, ta = tan(i) || [dx, dz], tb = tan(i + 1) || [dx, dz], q = Math.min(len, 32), m = Math.ceil(len * (t1 - t0) / 9);
      for (let j = 1; j < m; j++) {
        const t = lerp(t0, t1, j / m), t2 = t * t, t3 = t2 * t, a = t3 - 2 * t2 + t, b = t3 - t2, lx = (ax + ex * t) * U, lz = (ay + ey * t) * U;
        // sideways part of a Hermite curve only, so spacing stays even; straight close to the tile edge so both sides meet
        const w = sstep(8, 50, Math.min(lx, lz, S - lx, S - lz)), sd = (-(a * ta[0] + b * tb[0]) * dz + (a * ta[1] + b * tb[1]) * dx) * q * w;
        put(node(lx - dz * sd, lz + dx * sd));
      }
      put(vertex(...at(t1)));
      if (t1 < 1) close();
    }
    close();
  }
  // Rack railways and funiculars climb far more steeply than ordinary lines: a line that keeps climbing with the land is one of them
  for (const l of net.lines) { if (l.kind !== 4 || l.tram || l.br) continue; const m = l.n.length, w = Math.min(300, l.len * .98), g = []; if (l.len < 50) continue; for (let i = 0, j = 0; i < m; i++) { while (j < m && l.s[j] - l.s[i] < w) j++; if (j >= m) break; g.push(Math.abs(n0[l.n[j]] - n0[l.n[i]]) / (l.s[j] - l.s[i])); } g.sort((a, b) => a - b); const k = (g[Math.floor(g.length * .8)] || 0) * 1.2; if (k > l.g) l.g = Math.min(.55, k); }
  join(net.lines, nx, nz, node, net.side); aprons(net.lines, nx, nz, node);
  net.nx = Float64Array.from(nx); net.nz = Float64Array.from(nz); net.n0 = Float64Array.from(n0);
  // where lines start, end or share a point
  const count = new Uint8Array(nx.length); for (const l of net.lines) for (const id of l.n) if (count[id] < 9) count[id]++;
  for (const l of net.lines) l.n.forEach((id, i) => { if (count[id] > 1 || i === 0 || i === l.n.length - 1 || net.side.has(id)) (net.inc.get(id) || net.inc.set(id, []).get(id)).push({ l, i }); });
  net.chains = new Map(); return net;
}

// The map drops points it can do without, often the very point where two streets cross. Put them back: wherever roads on
// the same level cross, or one ends against another, both lines get one shared point there.
function join(lines, nx, nz, node, side) {
  const C = 14, grid = new Map(), add = new Map(), ok = l => l.kind < 4 && l.rank > 0 && !l.aero, note = (l, i, t, id) => { (add.get(l) || add.set(l, []).get(l)).push([i, t, id]); };
  const cells = (a, b, r, f) => { for (let u = Math.floor((Math.min(nx[a], nx[b]) - r) / C); u <= Math.floor((Math.max(nx[a], nx[b]) + r) / C); u++) for (let v = Math.floor((Math.min(nz[a], nz[b]) - r) / C); v <= Math.floor((Math.max(nz[a], nz[b]) + r) / C); v++) f(u * 99991 + v); };
  lines.forEach((l, li) => { if (ok(l)) for (let i = 1; i < l.n.length; i++) cells(l.n[i - 1], l.n[i], 0, k => (grid.get(k) || grid.set(k, []).get(k)).push([li, i])); });
  const done = new Set(), used = new Map(); for (const l of lines) for (const id of l.n) used.set(id, (used.get(id) || 0) + 1);
  for (const list of grid.values()) for (let p = 0; p < list.length; p++) for (let q = p + 1; q < list.length; q++) {
    const [la, i] = list[p], [lb, j] = list[q]; if (la === lb) continue; const A = lines[la], B = lines[lb]; if (A.br || B.br || A.layer !== B.layer) continue; const a = A.n[i - 1], b = A.n[i], c = B.n[j - 1], d = B.n[j]; if (a === c || a === d || b === c || b === d) continue;
    const key = la * 1e9 + i * 1e5 + lb * 31 + j * 7919; if (done.has(key)) continue; done.add(key); const rx = nx[b] - nx[a], rz = nz[b] - nz[a], sx = nx[d] - nx[c], sz = nz[d] - nz[c], D = rx * sz - rz * sx; if (Math.abs(D) < .12 * Math.hypot(rx, rz) * Math.hypot(sx, sz)) continue;
    const t = ((nx[c] - nx[a]) * sz - (nz[c] - nz[a]) * sx) / D, u = ((nx[c] - nx[a]) * rz - (nz[c] - nz[a]) * rx) / D; if (t < 0 || t > 1 || u < 0 || u > 1) continue; const L1 = Math.hypot(rx, rz), L2 = Math.hypot(sx, sz);
    const e1 = t * L1 < 1.2 ? a : (1 - t) * L1 < 1.2 ? b : -1, e2 = u * L2 < 1.2 ? c : (1 - u) * L2 < 1.2 ? d : -1; if (e1 >= 0 && e2 < 0) note(B, j, u, e1); else if (e2 >= 0 && e1 < 0) note(A, i, t, e2); else if (e1 < 0) { const id = node(nx[a] + rx * t, nz[a] + rz * t); note(A, i, t, id); note(B, j, u, id); }
  }
  for (const l of lines) if (ok(l)) for (const e of [0, l.n.length - 1]) { // ends that stop just short of, or just touching, another road
    const id = l.n[e]; if (used.get(id) > 1 || side.has(id)) continue; let best = null, bd = 1.8; cells(id, id, 2, k => { for (const [lb, j] of grid.get(k) || []) { const B = lines[lb]; if (B === l || B.br !== l.br || B.layer !== l.layer) continue; const c = B.n[j - 1], d = B.n[j], ex = nx[d] - nx[c], ez = nz[d] - nz[c], L = ex * ex + ez * ez; if (!L) continue; const u = clamp(((nx[id] - nx[c]) * ex + (nz[id] - nz[c]) * ez) / L, 0, 1), r = Math.hypot(nx[c] + ex * u - nx[id], nz[c] + ez * u - nz[id]); if (r < bd) { bd = r; best = [B, j, u]; } } }); if (best) note(...best, id);
  }
  for (const [l, list] of add) { list.sort((p, q) => q[0] - p[0] || q[1] - p[1]); const fresh = new Set(list.map(e => e[2])), plain = i => i > 0 && i < l.n.length - 1 && used.get(l.n[i]) === 1 && !side.has(l.n[i]) && !fresh.has(l.n[i]), far = (i, id) => Math.hypot(nx[l.n[i]] - nx[id], nz[l.n[i]] - nz[id]);
    for (const [i, , id] of list) { if (l.n[i] === id || l.n[i - 1] === id || l.n.slice(Math.max(0, i - 3), i + 3).includes(id)) continue; const a = plain(i - 1) && far(i - 1, id) < 4.5, b = plain(i) && far(i, id) < 4.5; if (b) l.n[i] = id; else if (a) l.n[i - 1] = id; else l.n.splice(i, 0, id); } // take the place of a filler point close by, so points stay evenly spaced
    l.s = [0]; for (let i = 1; i < l.n.length; i++) l.s.push(l.s[i - 1] + Math.hypot(nx[l.n[i]] - nx[l.n[i - 1]], nz[l.n[i]] - nz[l.n[i - 1]])); l.len = l.s[l.s.length - 1]; }
}

// A side street meets a wider road at its edge, not at its middle: give it a point there, so the junction can be flat
function aprons(lines, nx, nz, node) {
  const wide = new Map(), ok = l => l.kind < 4 && !l.aero && l.br === 0; for (const l of lines) if (ok(l)) for (const id of l.n) { const w = wide.get(id); if (!w) wide.set(id, [l.hw, 0, 1]); else { w[2]++; if (l.hw > w[0]) { w[1] = w[0]; w[0] = l.hw; } else if (l.hw > w[1]) w[1] = l.hw; } }
  for (const l of lines) { if (!ok(l)) continue; const out = [l.n[0]]; let more = false;
    const edge = id => { const w = wide.get(id); return w[2] < 2 ? 0 : (w[0] > l.hw ? w[0] : w[1]) + .5; };
    for (let i = 1; i < l.n.length; i++) { const a = l.n[i - 1], b = l.n[i], L = Math.hypot(nx[b] - nx[a], nz[b] - nz[a]), ra = edge(a), rb = edge(b); for (const s of [ra && L > ra + 1.6 ? ra : 0, rb && L > rb + 1.6 ? L - rb : 0]) if (s && (s === ra || !(ra && L > ra + 1.6 && L - rb < ra + 1.6))) { out.push(node(nx[a] + (nx[b] - nx[a]) * s / L, nz[a] + (nz[b] - nz[a]) * s / L)); more = true; } out.push(b); }
    if (more) { l.n = out; l.s = [0]; for (let i = 1; i < out.length; i++) l.s.push(l.s[i - 1] + Math.hypot(nx[out[i]] - nx[out[i - 1]], nz[out[i]] - nz[out[i - 1]])); l.len = l.s[l.s.length - 1]; } }
}

// ---------------------------------------------------------------- walking along roads, across tiles
const rail = l => l.kind === 4;
const dirOf = (net, l, i, d) => { const a = l.n[i], b = l.n[i + d], x = net.nx[b] - net.nx[a], z = net.nz[b] - net.nz[a], m = Math.hypot(x, z) || 1; return [x / m, z / m]; };
function halves(net, id) { const r = []; for (const { l, i } of net.inc.get(id) || []) { if (i > 0) r.push({ l, i, d: -1 }); if (i < l.n.length - 1) r.push({ l, i, d: 1 }); } return r; }
// At a junction, roads of one type are paired off straightest first. That depends only on the shape of the junction.
function partner(net, id, l, i, back, type) {
  const h = halves(net, id).filter(e => e.l.br === type && rail(e.l) === rail(l)); const me = h.findIndex(e => e.l === l && e.i === i && e.d === back); if (me < 0 || h.length < 2) return null;
  const v = h.map(e => dirOf(net, e.l, e.i, e.d)), c = []; for (let a = 0; a < h.length; a++) for (let b = a + 1; b < h.length; b++) { const s = -(v[a][0] * v[b][0] + v[a][1] * v[b][1]); if (s > .6) c.push([s + (h[a].l.rank === h[b].l.rank ? .02 : 0), a, b]); }
  c.sort((p, q) => q[0] - p[0]); const used = new Set(); for (const [, a, b] of c) { if (used.has(a) || used.has(b)) continue; used.add(a); used.add(b); if (a === me) return h[b]; if (b === me) return h[a]; } return null;
}
async function cross(netAt, net, id, l) { // carry on into the neighbouring tile
  const [sd, c] = net.side.get(id), nb = await netAt(net.x + [-1, 1, 0, 0][sd], net.y + [0, 0, -1, 1][sd]); if (!nb) return null; let best = null, bs = 3;
  for (const [c2, id2] of nb.border[sd ^ 1]) { const e = Math.abs(c - c2); if (e > 2.5) continue; for (const o of nb.inc.get(id2)) if ((o.i === 0 || o.i === o.l.n.length - 1) && o.l.br === l.br && rail(o.l) === rail(l)) { const s = e + (o.l.rank === l.rank ? 0 : .4); if (s < bs) { bs = s; best = { net: nb, l: o.l, i: o.i, d: o.i ? -1 : 1 }; } } }
  return best;
}
async function walk(netAt, { net, l, i, d }, type, limit, visit) {
  let s = 0;
  for (let steps = 0; ; steps++) {
    const a = l.n[i], id = l.n[i + d]; s += Math.hypot(net.nx[id] - net.nx[a], net.nz[id] - net.nz[a]); i += d; visit(net, id, s, l, d > 0 ? i - 1 : i);
    if (s > limit || steps > 6000) return { kind: 'far', net, id, l, i, d, s };
    if ((i === 0 || i === l.n.length - 1) && net.side.has(id)) { const x = await cross(netAt, net, id, l); if (!x) return { kind: 'end', net, id, l, i, d, s }; ({ net, l, i, d } = x); visit(net, l.n[i], s, null, 0); continue; }
    if (!net.inc.has(id)) continue;
    const p = partner(net, id, l, i, -d, type); if (p) { ({ l, i, d } = p); continue; }
    const h = halves(net, id).filter(e => rail(e.l) === rail(l)); return { kind: h.some(e => e.l.br !== type) ? 'end' : h.length > 1 ? 'join' : 'end', net, id, l, i, d, s };
  }
}

// ---------------------------------------------------------------- bridges and tunnels
// A chain is one bridge or tunnel from end to end, whichever tile you start from.
const type2 = l => l.br === 2;
async function chainFor(netAt, net, l, seg) {
  const key = l.li * 65536 + seg, had = net.chains.get(key) || netAt.mine?.get(net)?.get(key); if (had) return had;
  // under a flat city there is no need to follow a line to its far end: it runs a steady depth below the street
  if (type2(l) && net.relief === undefined) { let a = 1e9, b = -1e9; for (const h of net.n0) { a = Math.min(a, h); b = Math.max(b, h); } net.relief = b - a; }
  const type = l.br, limit = type === 2 ? l.sub === 2 ? 700 : rail(l) && net.relief < 70 ? 2200 : 14000 : 5200, len0 = l.s[seg + 1] - l.s[seg], back = [], fwd = [], marks = [];
  const b = await walk(netAt, { net, l, i: seg + 1, d: -1 }, type, limit, (n, id, s, ln, sg) => { back.push([n, id, len0 - s]); if (ln) marks.push([n, ln, sg, s]); });
  const f = await walk(netAt, { net, l, i: seg, d: 1 }, type, limit, (n, id, s, ln, sg) => { fwd.push([n, id, s]); if (ln) marks.push([n, ln, sg, s]); });
  const s0 = back[back.length - 1][2], pts = [...back.reverse(), ...fwd].map(([n, id, s]) => ({ net: n, id, s: s - s0 })), ch = { type, pts, L: pts[pts.length - 1].s, a: b, b: f, rank: l.rank, ramp: l.ramp, g: l.g, layer: l.layer, index: new Map(), prof: null };
  pts.forEach((p, i) => ch.index.set(p.net.key + ':' + p.id, i)); const whole = b.kind !== 'far' && f.kind !== 'far';
  // A chain seen from end to end is the same for every tile. One too long for that is cut off some way out on either side, so each
  // tile keeps its own and only the one: two of them would draw the same stretch of bridge twice
  const mine = netAt.mine ||= new Map(); for (const [n, ln, sg, s] of marks) if (whole || s < limit - 600) { const m = whole ? n.chains : mine.get(n) || mine.set(n, new Map()).get(n), k = ln.li * 65536 + sg; if (!m.has(k)) m.set(k, ch); } return ch;
}
async function endHeight(netAt, e, ch, depth) {
  const t = e.net.n0[e.id], up = ch.type === 1; if (e.kind === 'far') return t + (up ? 8 : -10);
  if (e.kind === 'join') { // runs into the side of another bridge or tunnel
    if (depth < 3) for (const h of halves(e.net, e.id)) { if (h.l.br !== ch.type || (h.l === e.l && h.i === e.i)) continue; if (!partner(e.net, e.id, h.l, h.i, h.d, ch.type)) continue; const c2 = await chainFor(netAt, e.net, h.l, h.d > 0 ? h.i : h.i - 1), p = await profile(netAt, c2, depth + 1), k = c2.index.get(e.net.key + ':' + e.id); if (k !== undefined) return p[k]; }
    return t + (up ? 6 : -8);
  }
  // Runs back to ground level. Elevation data sags at the lip of a valley and bulges over a tunnel mouth, so take
  // the height from the road leading up to it, as steep as that road could plausibly be.
  let best = t, go = null, bs = -.3; const v = dirOf(e.net, e.l, e.i, -e.d);
  for (const h of halves(e.net, e.id)) { if (h.l.br || rail(h.l) !== rail(e.l)) continue; const q = dirOf(e.net, h.l, h.i, h.d), s = -(q[0] * v[0] + q[1] * v[1]); if (s > bs) { bs = s; go = h; } }
  if (go) await walk(netAt, { net: e.net, ...go }, 0, 340, (n, id, s) => { const h = n.n0[id]; best = up ? Math.max(best, h - ch.g * s) : Math.min(best, h + ch.g * s); });
  return up ? Math.min(best, t + 30) : Math.max(best, t - 30);
}
async function profile(netAt, ch, depth = 0) { // height at every point of the chain
  if (ch.profs?.[depth]) return ch.profs[depth]; // kept per depth, so the answer never depends on which bridge was asked about first
  const { pts, L } = ch, hA = await endHeight(netAt, ch.a, ch, depth), hB = await endHeight(netAt, ch.b, ch, depth), farA = ch.a.kind === 'far', farB = ch.b.kind === 'far', n = pts.length, h = new Float64Array(n), line = s => lerp(hA, hB, L ? s / L : 0);
  if (ch.type === 2) { const a = farA && !farB ? hB : hA, b = farB && !farA ? hA : hB; for (let i = 0; i < n; i++) { const s = pts[i].s; h[i] = lerp(a, b, L ? s / L : 0) - Math.min(9, Math.max(0, Math.min(s, L - s) - 6) * .08); }
    if (L > 220) { // and always below the ground or the water above it, diving no more steeply than it must
      const cap = pts.map((p, i) => { const e = Math.min(farA ? 1e9 : p.s, farB ? 1e9 : L - p.s); return e > 90 ? p.net.n0[p.id] - 6.5 : 1e9; }); let g = .06; for (let i = 0; i < n; i++) if (cap[i] < 1e8) { if (!farA) g = Math.max(g, (hA - cap[i]) / Math.max(1, pts[i].s)); if (!farB) g = Math.max(g, (hB - cap[i]) / Math.max(1, L - pts[i].s)); } g = Math.min(g * 1.03, .16);
      for (let i = 1; i < n; i++) cap[i] = Math.min(cap[i], cap[i - 1] + g * (pts[i].s - pts[i - 1].s)); for (let i = n - 2; i >= 0; i--) cap[i] = Math.min(cap[i], cap[i + 1] + g * (pts[i + 1].s - pts[i].s)); for (let i = 0; i < n; i++) { const e = Math.min(farA ? 1e9 : pts[i].s, farB ? 1e9 : L - pts[i].s); h[i] = Math.min(h[i], Math.max(cap[i], e < 90 ? (pts[i].s < L / 2 ? hA : hB) - .2 * e - .01 : -1e9)); } } }
  else if (L <= 4000 && !farA && !farB) { // one straight grade with a gentle crown, higher when it would skim the water
    let c = 0, k = 0; for (const p of pts) if (p.s > L * .25 && p.s < L * .75) { c += line(p.s) - p.net.n0[p.id]; k++; } c = k ? c / k : 0;
    const H = Math.min(L * .012, 5) + clamp((L - 500) / 2000, 0, 1) * clamp(26 - c, 0, 15), D = Math.min(L / 2, 700) || 1; for (let i = 0; i < n; i++) { const u = clamp(Math.min(pts[i].s, L - pts[i].s) / D, 0, 1); h[i] = line(pts[i].s) + H * (1 - (1 - u) ** 2); }
  } else { // long viaduct: rides a steady distance above the lie of the land, tied down at whichever ends exist
    const e = Float64Array.from(pts, p => p.net.n0[p.id] + 7), w = 1100; for (const [a, b] of wideWater(ch)) for (let i = 0; i < n; i++) if (pts[i].s > a && pts[i].s < b) e[i] = Math.max(e[i], pts[i].net.n0[pts[i].id] + 7 + 44 * sstep(0, .3 * (b - a), Math.min(pts[i].s - a, b - pts[i].s))); // room for ships
    for (let i = 1; i < n; i++) e[i] = Math.max(e[i], e[i - 1] - .03 * (pts[i].s - pts[i - 1].s)); for (let i = n - 2; i >= 0; i--) e[i] = Math.max(e[i], e[i + 1] - .03 * (pts[i + 1].s - pts[i].s));
    let lo = 0; for (let i = 0; i < n; i++) { const s = pts[i].s; while (pts[lo].s < s - w) lo++; let a = 0, b = 0; for (let j = lo; j < n && pts[j].s < s + w; j++) { const k = w - Math.abs(pts[j].s - s); a += k * e[j]; b += k; } h[i] = b ? a / b : e[i]; const k = Math.max(farA ? 1 : 0, sstep(0, 1300, s)) * 1, q = Math.max(farB ? 1 : 0, sstep(0, 1300, L - s)); h[i] = lerp(hB, lerp(hA, h[i], k), q); }
  }
  (ch.profs ||= [])[depth] = h; if (!depth) ch.prof = h; return h;
}

// ---------------------------------------------------------------- the network for one tile
class Heap {
  constructor() { this.a = []; }
  push(k, v) { const a = this.a; let i = a.length; a.push([k, v]); while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() { const a = this.a, r = a[0], l = a.pop(); if (a.length) { a[0] = l; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= a.length) break; if (c + 1 < a.length && a[c + 1][0] < a[c][0]) c++; if (a[i][0] <= a[c][0]) break; [a[c], a[i]] = [a[i], a[c]]; i = c; } } return r; }
}

export async function buildRoadGraph(T, netAt) {
  const tm = [performance.now()], tick = () => tm.push(performance.now()); const { S } = T, WX = (T.x * S) % 40, WZ = (T.y * S) % 40, around = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];
  const nets = await Promise.all(around.map(([i, j]) => netAt(T.x + i, T.y + j)));
  const nx = [], nz = [], n0 = [], rim = [], lines = [], maps = new Map(), pins = new Map(), U = S / EXT;
  // Stitch: a road cut at a tile edge continues in the neighbour's data from (almost) the same point
  nets.forEach((net, k) => {
    if (!net) return; const ox = around[k][0] * S, oz = around[k][1] * S, map = new Int32Array(net.nx.length).fill(-1); maps.set(net.key, map);
    const near = id => { const x = net.nx[id] + ox, z = net.nz[id] + oz; return x > -MARGIN && z > -MARGIN && x < S + MARGIN && z < S + MARGIN; };
    const take = id => { // the two tiles round the crossing point differently: they meet half way
      if (map[id] >= 0) return map[id]; const x = net.nx[id] + ox, z = net.nz[id] + oz, edge = net.side.has(id);
      if (edge) { const br = net.inc.get(id)[0].l.br, u = Math.round(x / U / 4), v = Math.round(z / U / 4); let best = -1, bd = 2.6 * U; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of pins.get((u + i) + ',' + (v + j)) || []) { if (p.key === net.key) continue; const d = Math.hypot(nx[p.id] - x, nz[p.id] - z) + (p.br !== br ? 1.1 * U : 0); if (d < bd) { bd = d; best = p.id; } } if (best >= 0) { n0[best] = (n0[best] + net.n0[id]) / 2; nx[best] = (nx[best] + x) / 2; nz[best] = (nz[best] + z) / 2; return map[id] = best; } (pins.get(u + ',' + v) || pins.set(u + ',' + v, []).get(u + ',' + v)).push({ id: nx.length, br, key: net.key }); }
      nx.push(x); nz.push(z); n0.push(net.n0[id]); rim.push(edge && !k ? 1 : 0); return map[id] = nx.length - 1;
    };
    for (const l of net.lines) {
      let run = null; const end = () => { if (run && run.n.length > 1) lines.push(run); run = null; };
      for (let i = 0; i < l.n.length; i++) { if (k && !near(l.n[i])) { end(); continue; } if (!run) run = { ...l, n: [], s: [], own: !k, net, src: l, from: i }; run.n.push(take(l.n[i])); run.s.push(l.s[i]); } end();
    }
  });
  const N = nx.length, nh = Float64Array.from(n0), adj = Array.from({ length: N }, () => []), E = Array.from({ length: N }, () => []);
  for (const l of lines) for (let i = 1; i < l.n.length; i++) { const a = l.n[i - 1], b = l.n[i], d = Math.hypot(nx[a] - nx[b], nz[a] - nz[b]); if (a === b) continue; adj[a].push(b, l.rank); adj[b].push(a, l.rank); E[a].push(b, d, l.g, l.br); E[b].push(a, d, l.g, l.br); }

  tick(); // Bridges and tunnels first
  const deck = new Uint8Array(N), covered = new Uint8Array(N), pri = new Uint8Array(N), done = new Set(), special = lines.filter(l => l.br);
  for (const l of special) for (let i = 0; i < l.n.length - 1; i++) {
    const ch = await chainFor(netAt, l.net, l.src, l.from + i); if (done.has(ch)) continue; done.add(ch); const h = await profile(netAt, ch);
    ch.pts.forEach((p, k) => {
      const m = maps.get(p.net.key)?.[p.id]; if (!(m >= 0)) return; const tip = ch.pts[k].s < .01 ? ch.a : ch.L - ch.pts[k].s < .01 ? ch.b : null, w = !tip ? 3 : tip.kind === 'join' ? 1 : 2; // a bridge running through a point outranks one ending there
      if (w > pri[m] || (w === pri[m] && ch.type === 1 && h[k] > nh[m])) { pri[m] = w; nh[m] = h[k]; } deck[m] = ch.type; if (ch.type === 2 && n0[m] - nh[m] > 4.6) covered[m] = 1;
    });
  }
  tick(); // Ground roads: smooth out noise, holding on to the ends of bridges and tunnels
  const held = i => deck[i] || E[i].length <= 4; let cur = Float64Array.from(nh), nxt = Float64Array.from(nh);
  for (let it = 0; it < 26; it++) { for (let i = 0; i < N; i++) if (!held(i)) { const a = E[i]; let s = 0; for (let j = 0; j < a.length; j += 4) s += cur[a[j]]; nxt[i] = cur[i] + .6 * (s / (a.length / 4) - cur[i]); } [cur, nxt] = [nxt, cur]; }
  // then limit the gradient: fill dips and shave bumps that no road of that class would have
  const limit = (src, sg, all) => { const v = src.map(h => h * sg), q = [], inq = new Uint8Array(N); for (let i = 0; i < N; i++) { q.push(i); inq[i] = 1; } for (let p = 0; p < q.length && p < N * 12; p++) { const i = q[p], a = E[i]; inq[i] = 0; for (let j = 0; j < a.length; j += 4) { const b = a[j]; if (deck[b] && !all) continue; const f = v[i] - a[j + 1] * a[j + 2]; if (v[b] < f - .002) { v[b] = f; if (!inq[b]) { inq[b] = 1; q.push(b); } } } } return v; };
  const even = (all, k) => { const a = limit(nh, 1, all), b = limit(nh, -1, all); for (let i = 0; i < N; i++) if (all || !deck[i]) nh[i] = lerp(-b[i], a[i], k); };
  const fill = limit(cur, 1), shave = limit(cur, -1), lean = new Float64Array(N), ds = new Float64Array(N).fill(1e9), hp = new Heap();
  for (let i = 0; i < N; i++) if (deck[i]) { ds[i] = 0; lean[i] = deck[i] === 1 ? 1 : -1; for (let j = 3; j < E[i].length; j += 4) if (!E[i][j]) { hp.push(0, i); break; } }
  while (hp.a.length) { const [d, i] = hp.pop(); if (d > ds[i]) continue; const a = E[i]; for (let j = 0; j < a.length; j += 4) { const b = a[j], e = d + a[j + 1]; if (e < 170 && e < ds[b]) { ds[b] = e; lean[b] = lean[i]; hp.push(e, b); } } }
  for (let i = 0; i < N; i++) if (!deck[i]) nh[i] = lerp(-shave[i], fill[i], .5 + .5 * lean[i] * (1 - sstep(60, 170, ds[i])));

  even(false, .5);
  // The two halves of a dual carriageway run level with each other
  const Q = 40, cellOf = (x, z) => Math.floor((x + WX) / Q) * 9973 + Math.floor((z + WZ) / Q), index = ls => { const g = new Map(); for (const l of ls) for (let i = 1; i < l.n.length; i++) { const a = l.n[i - 1], b = l.n[i], k = cellOf((nx[a] + nx[b]) / 2, (nz[a] + nz[b]) / 2); (g.get(k) || g.set(k, []).get(k)).push([a, b, l]); } return g; };
  // nearest line running alongside point i of line l, between r0 and r1 metres away
  const beside = (g, l, i, r0, r1, ok) => {
    const p = l.n[i], q = l.n[i ? i - 1 : 1], ux = nx[p] - nx[q], uz = nz[p] - nz[q], ul = Math.hypot(ux, uz) || 1, cu = Math.floor((nx[p] + WX) / Q), cv = Math.floor((nz[p] + WZ) / Q); let best = null, bd = 1e9;
    for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (const [a, b, o] of g.get((cu + u) * 9973 + cv + v) || []) { if (o === l || !ok(o)) continue; const ex = nx[b] - nx[a], ez = nz[b] - nz[a], L = Math.hypot(ex, ez); if (!L || Math.abs(ux * ex + uz * ez) / ul / L < .94) continue; const t = ((nx[p] - nx[a]) * ex + (nz[p] - nz[a]) * ez) / L / L; if (t < -.1 || t > 1.1) continue; const r = Math.hypot(nx[p] - nx[a] - ex * t, nz[p] - nz[a] - ez * t); if (r < r0 || r > (r1 ?? o.hw + .8) || r > bd) continue; bd = r; best = { h: lerp(nh[a], nh[b], t), r, o }; } return best;
  };
  const twin = lines.filter(l => l.ow && l.rank > 5 && !l.ramp), twins = index(twin), d = new Float64Array(N);
  const pair = (reach, flat) => {
    for (const l of twin) for (let i = 0; i < l.n.length; i++) { const p = l.n[i], o = beside(twins, l, i, 6, 32, o => o.rank === l.rank && (o.br === 2) === (l.br === 2)); d[p] = o && Math.abs(o.h - nh[p]) < (l.br === 1 && o.o.br === 1 ? 40 : reach) ? (o.h - nh[p]) / 2 : 0; } // decks side by side always level; roads on the ground may keep to their own terrace
    for (let it = 0; it < flat; it++) { const v = Float64Array.from(d); for (const l of twin) for (let i = 1; i < l.n.length - 1; i++) d[l.n[i]] = (v[l.n[i - 1]] + 2 * v[l.n[i]] + v[l.n[i + 1]]) / 4; }
    for (const l of twin) for (const p of l.n) { nh[p] += d[p]; d[p] = 0; }
  };
  pair(8, 14);
  // A railway bridge drawn on top of a road bridge is a second deck: below the road, unless the map says above
  const slung = new Int8Array(N), rails = lines.filter(l => l.kind === 4 && l.br && !l.tram), roofs = index(lines.filter(l => l.kind < 4 && l.br && l.rank > 3));
  for (const l of rails) for (let i = 0; i < l.n.length; i++) { const o = beside(roofs, l, i, 0, undefined, o => o.br === l.br); if (o && (l.br === 1 || Math.abs(o.h - nh[l.n[i]]) < 9)) slung[l.n[i]] = l.br === 1 && l.layer > o.o.layer ? 1 : -1; } // and the same where the two run on through a hill together
  for (const l of rails) { let last = -1; for (let i = 0; i < l.n.length; i++) if (slung[l.n[i]]) { if (last >= 0 && l.s[i] - l.s[last] < 90) for (let k = last + 1; k < i; k++) slung[l.n[k]] = slung[l.n[i]]; last = i; } }

  tick(); // Lift decks clear of whatever they cross, a layer at a time, easing the lift out along the connected roads
  const cell = 40, buckets = new Map(), layers = [...new Set(lines.filter(l => l.br === 1).map(l => l.layer))].sort((a, b) => a - b);
  const put = (a, b, l) => { for (let i = Math.floor((Math.min(nx[a], nx[b]) + WX) / cell); i <= Math.floor((Math.max(nx[a], nx[b]) + WX) / cell); i++) for (let j = Math.floor((Math.min(nz[a], nz[b]) + WZ) / cell); j <= Math.floor((Math.max(nz[a], nz[b]) + WZ) / cell); j++) { const k = i * 9973 + j; (buckets.get(k) || buckets.set(k, []).get(k)).push(a, b, l.br ? l.layer : -99, l.hw, l.br); } };
  if (layers.length) for (const l of lines) if (l.br !== 2 && l.rank !== 1) for (let i = 1; i < l.n.length; i++) put(l.n[i - 1], l.n[i], l);
  const reach = (from, R, f) => { const d = new Map([[from, 0]]), h = new Heap(); h.push(0, from); while (h.a.length) { const [e, i] = h.pop(); if (e > d.get(i)) continue; if (f(i, e) === false) return; const a = E[i]; for (let j = 0; j < a.length; j += 4) { const b = a[j], v = e + a[j + 1]; if (v < R && !covered[b] && !(d.get(b) <= v)) { d.set(b, v); h.push(v, b); } } } };
  const joined = (a, p) => { let hit = false; reach(a, 220, i => { if (i === p) { hit = true; return false; } }); return hit; };
  for (const lay of layers) {
    const need = new Map(), ask = (i, v) => { if (v > .3 && v > (need.get(i) || 0)) need.set(i, Math.min(v, 11)); };
    for (const l of lines) if (l.br === 1 && l.layer === lay) for (let i = 1; i < l.n.length; i++) {
      const a = l.n[i - 1], b = l.n[i], k = []; for (let u = Math.floor((Math.min(nx[a], nx[b]) + WX) / cell); u <= Math.floor((Math.max(nx[a], nx[b]) + WX) / cell); u++) for (let v = Math.floor((Math.min(nz[a], nz[b]) + WZ) / cell); v <= Math.floor((Math.max(nz[a], nz[b]) + WZ) / cell); v++) { const c = buckets.get(u * 9973 + v); if (c) for (const e of c) k.push(e); } if (!k.length) continue;
      const rx = nx[b] - nx[a], rz = nz[b] - nz[a], rl = Math.hypot(rx, rz) || 1;
      for (let j = 0; j < k.length; j += 5) {
        const p = k[j], q = k[j + 1]; if (k[j + 2] >= lay || p === a || p === b || q === a || q === b || slung[p] || slung[q] || slung[a] || slung[b]) continue;
        const sx = nx[q] - nx[p], sz = nz[q] - nz[p], sl = Math.hypot(sx, sz) || 1, D = rx * sz - rz * sx, px = nx[p] - nx[a], pz = nz[p] - nz[a];
        if (Math.abs(D) > 1e-6) { const t = (px * sz - pz * sx) / D, u = (px * rz - pz * rx) / D; if (t >= 0 && t <= 1 && u >= 0 && u <= 1) { const v = lerp(nh[p], nh[q], u) + 6.2 - lerp(nh[a], nh[b], t); ask(a, v); ask(b, v); continue; } }
        if (k[j + 4] === 1 && Math.abs(D) < .3 * rl * sl) { // double-decker: one bridge running along on top of another
          const u = clamp(-(px * sx + pz * sz) / sl / sl, 0, 1), d = Math.hypot(px + sx * u, pz + sz * u); if (d < .55 * (l.hw + k[j + 3]) && lerp(nh[p], nh[q], u) + 6.2 - nh[a] > .3 && !joined(a, p)) ask(a, lerp(nh[p], nh[q], u) + 6.2 - nh[a]);
        }
      }
    }
    const lift = new Map(); for (const [i, v] of need) { const R = 70 + v * 13; reach(i, R, (j, d) => { const u = v * (1 - sstep(10, R, d)); if (u > (lift.get(j) || 0)) lift.set(j, u); }); } for (const [i, v] of lift) nh[i] += v;
  }
  tick(); even(true, .6);
  // Where carriageways overlap (merges, forks, parallel lanes) pull them to a common height so there is no step
  lines.forEach((l, i) => { l.ix = i; }); const near = new Map(), C2 = 20, home = new Int32Array(N).fill(-1), touch = new Map(); // roads that share a point: just after they part they must stay level for as long as they overlap
  { const by = new Map(); for (const l of lines) if (l.kind < 4) for (const id of l.n) { if (home[id] < 0) home[id] = l.ix; (by.get(id) || by.set(id, new Set()).get(id)).add(l.ix); } for (const [id, s] of by) if (s.size > 1) for (const a of s) { const t = touch.get(a) || touch.set(a, new Map()).get(a); for (const b of s) if (b !== a) (t.get(b) || t.set(b, []).get(b)).push(id); } }
  lines.forEach(l => { if (l.tram) return; for (let i = 1; i < l.n.length; i++) { const a = l.n[i - 1], b = l.n[i], m = l.hw + 5; for (let u = Math.floor((Math.min(nx[a], nx[b]) - m + WX) / C2); u <= Math.floor((Math.max(nx[a], nx[b]) + m + WX) / C2); u++) for (let v = Math.floor((Math.min(nz[a], nz[b]) - m + WZ) / C2); v <= Math.floor((Math.max(nz[a], nz[b]) + m + WZ) / C2); v++) { const k = u * 99991 + v; (near.get(k) || near.set(k, []).get(k)).push(a, b, l.hw, l.kind === 4 ? -1 : l.rank, l.ix); } } });
  const hwOf = new Float32Array(N), rankOf = new Uint8Array(N), track = new Uint8Array(N); for (const l of lines) for (const id of l.n) { hwOf[id] = Math.max(hwOf[id], l.rank < 1 && !l.tram ? 0 : l.hw); rankOf[id] = Math.max(rankOf[id], l.rank); if (l.kind === 4 && !l.tram) { track[id] = 1; hwOf[id] = l.hw; } }
  const links = [];
  for (let i = 0; i < N; i++) {
    if (!hwOf[i]) continue; const k = near.get(Math.floor((nx[i] + WX) / C2) * 99991 + Math.floor((nz[i] + WZ) / C2)); if (!k) continue;
    for (let j = 0; j < k.length; j += 5) {
      const a = k[j], b = k[j + 1]; if ((k[j + 3] < 0) !== !!track[i]) continue; if (a === i || b === i || (covered[a] & covered[b]) !== covered[i]) continue;
      const ex = nx[b] - nx[a], ez = nz[b] - nz[a], L2 = ex * ex + ez * ez; if (!L2) continue; const t = clamp(((nx[i] - nx[a]) * ex + (nz[i] - nz[a]) * ez) / L2, 0, 1), d = Math.hypot(nx[i] - nx[a] - ex * t, nz[i] - nz[a] - ez * t), R = hwOf[i] + k[j + 2] + (track[i] ? 1.6 : 0); if (d >= R + 1) continue; if ((deck[a] === 2 && deck[b] === 2) !== (deck[i] === 2) && (covered[a] | covered[b] | covered[i] || d > R - .5)) continue; // a slip road may join a tunnel's open approach, never the tunnel
      const gap = Math.abs(lerp(nh[a], nh[b], t) - nh[i]); if (gap < 3 || (gap < 7 && d < R - .5 && touch.get(home[i])?.get(k[j + 4])?.some(q => Math.hypot(nx[q] - nx[i], nz[q] - nz[i]) < 110))) links.push(i, a, b, t, (1 - sstep(k[j + 2] * .8, R + 1, d)) * (track[i] || rankOf[i] === k[j + 3] ? .6 : rankOf[i] < k[j + 3] ? 1 : .12)); // inside a junction the lesser road takes the level of the greater
    }
  }
  const agree = (n, flat) => { for (let it = 0; it < n && links.length; it++) {
    const dh = new Float64Array(N), w = new Float64Array(N); for (let j = 0; j < links.length; j += 5) { const i = links[j]; dh[i] += (lerp(nh[links[j + 1]], nh[links[j + 2]], links[j + 3]) - nh[i]) * links[j + 4]; w[i] += links[j + 4]; }
    for (let i = 0; i < N; i++) if (w[i]) nh[i] += .4 * dh[i] / Math.max(1, w[i]);
    if (it < flat) { const s = new Float64Array(N); for (let i = 0; i < N; i++) if (w[i] && adj[i].length >= 4) { const a = adj[i]; let v = 0; for (let q = 0; q < a.length; q += 2) v += nh[a[q]]; s[i] = .25 * (v / (a.length / 2) - nh[i]) * Math.min(1, w[i]); } for (let i = 0; i < N; i++) nh[i] += s[i]; }
  } };
  agree(12, 12); even(true, .5);
  const soften = n => { for (let it = 0; it < n; it++) { const v = Float64Array.from(nh); for (let i = 0; i < N; i++) { const a = E[i]; if (a.length < 8) continue; let s = 0, w = 0; for (let j = 0; j < a.length; j += 4) { const k = 1 / Math.max(3, a[j + 1]); s += v[a[j]] * k; w += k; } nh[i] = v[i] + .5 * (s / w - v[i]); } } }; // rounds off crests and dips
  soften(10);
  agree(9, 9); soften(4); pair(14, 10); agree(5, 5); even(true, .5); soften(3); agree(3, 3); pair(6, 3); even(true, .5);
  const net2 = { lines, nx, nz, nh, n0, E, deck, covered, slung, N, gx: T.x * S, gz: T.y * S }; settle(net2, 2); even(true, .5); soften(3); const stat = settle(net2, 3); for (let k = 0; k < 3; k++) { even(true, .5); stat.finish(); } // where everything cannot be had at once, a road that can be driven comes first
  // Hang the second decks, easing them back to their own line over 400 m where the road parts from them
  { const want = new Map(); for (const l of rails) for (let i = 0; i < l.n.length; i++) if (slung[l.n[i]]) { const o = beside(roofs, l, i, 0, 30, o => o.br === l.br); if (o) want.set(l.n[i], o.h + slung[l.n[i]] * DECK2 - nh[l.n[i]]); }
    if (want.size) { const best = new Map(), hp = new Heap(); for (const [i, v] of want) { best.set(i, [0, v]); hp.push(0, i); } while (hp.a.length) { const [e, i] = hp.pop(), b = best.get(i); if (e > b[0]) continue; const a = E[i]; for (let j = 0; j < a.length; j += 4) { const o = a[j], v = e + a[j + 1]; if (v < 400 && (!covered[o] || track[o]) && !(best.get(o)?.[0] <= v)) { best.set(o, [v, b[1]]); hp.push(v, o); } } } const add = new Map(); for (const [i, [e, v]] of best) add.set(i, v * (1 - sstep(0, 400, e)));
      for (let it = 0; it < 6; it++) { const c = new Map(add); for (const [i] of add) { const a = E[i]; let s = 0, n = 0; for (let j = 0; j < a.length; j += 4) if (c.has(a[j])) { s += c.get(a[j]); n++; } if (n > 1) add.set(i, (c.get(i) + s / n) / 2); } } for (const [i, v] of add) nh[i] += v; } }
  meet({ lines, nx, nz, nh, N, E, rim }, T.pins, () => { stat.finish(); even(true, .5); }); part({ nx, nz, nh, N, covered, geo: net2.geo, rim }); roof({ lines, nx, nz, nh, n0, deck, covered, N });
  tick(); const time = tm.slice(1).map((t, i) => Math.round(t - tm[i])).concat(N, done.size);
  const close = l => l.own || l.n.some(i => nx[i] > -70 && nz[i] > -70 && nx[i] < S + 70 && nz[i] < S + 70);
  return { stat, time, lines: lines.filter(l => l.own), near: lines.filter(close), paint: nets[0].paint, nx, nz, nh, n0, adj, covered, slung, rim, U, maps, chains: [...done] };
}
