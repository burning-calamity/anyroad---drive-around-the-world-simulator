// The road network around one map tile, with heights.
//
// Map data comes in square tiles, but roads do not care about tiles. To make sure two neighbouring tiles
// always agree on how high a road is where they meet, every tile
//  1. turns its own lines into a small "net" (always from its own data, so the result is always the same),
//  2. stitches its net to the eight around it before working out any heights, and
//  3. follows each bridge or tunnel from end to end, across as many tiles as it takes, by one shared rule.
import { clamp, lerp, sstep } from './geo.js';
import { drives } from './drives.js';
import { fords } from './fords.js';
import { settle, roof, part } from './levels.js';
import { elevate } from './elevated.js';
import { meet } from './seam.js';
import { wideWater, wetShare, real } from './bridge.js';
import { metroDepth } from './metro.js';

export const EXT = 4096;
export const DECK2 = 11; // how far a railway deck hangs below the road deck it shares a bridge with
const MARGIN = 520; // metres of neighbouring roads that can influence heights in this tile

// half width (m), rank, marking kind. Kinds: 0 plain, 1 centre line, 2 one-way lanes, 3 unpaved, 4 rail, 5 runway
const ROAD = {
  motorway: [5.8, 8, 2], trunk: [5, 7, 1], primary: [5.2, 6, 1], secondary: [4.6, 5, 1], tertiary: [4, 4, 1],
  minor: [3.3, 3, 0], busway: [3.2, 3, 0], raceway: [6, 6, 2], service: [2.2, 2, 0], track: [1.7, 1, 3], rail: [1.6, 0, 4], transit: [1.5, 0, 4],
};
// steepest believable gradient by rank; anything beyond is noise in the elevation data
const GRADE = [.05, .4, .33, .3, .2, .18, .16, .13, .085];

export function collectLines(vt, S = 1900) {
  const lines = [], paint = [];
  for (const f of vt.transportation || []) {
    if (f.type !== 2) continue;
    const p = f.props, r = ROAD[p.class];
    if (!r) { if (p.class === 'path' && p.brunnel !== 'tunnel' && p.subclass !== 'platform') for (const g of f.geom) paint.push({ g, w: p.subclass === 'pedestrian' ? 5 : 1.8, sub: p.subclass, br: p.brunnel === 'bridge' ? 1 : 0 }); continue; }
    if (r[2] === 4 && p.brunnel === 'tunnel' && p.service) continue; // no sidings below ground
    const tram = p.subclass === 'tram' ? 1 : 0;
    let [hw, rank, kind] = r;
    const ow = p.oneway === 1 || p.oneway === true ? 1 : p.oneway === -1 ? -1 : 0;
    if (p.ramp) { hw = 3.2; kind = 2; }
    else if (ow && kind === 1) kind = 2;
    if (kind < 3 && (p.surface === 'unpaved')) kind = 3;
    for (const g of f.geom) lines.push({ g, pk: p.service === 'parking_aisle' ? 1 : 0, hw: tram ? 1.2 : p.service === 'parking_aisle' ? 3 : hw, rank, kind, ow, tram, sub: tram ? 1 : p.class === 'transit' ? 2 : 0, sv: p.service ? 1 : 0, ramp: p.ramp ? 1 : 0, toll: p.toll ? 1 : 0, br: p.brunnel === 'bridge' ? 1 : p.brunnel === 'tunnel' && !(rank < 4 && kind < 4 && !((p.layer || 0) < 0)) ? 2 : 0, layer: p.layer || 0 }); // a small street in a "tunnel" at ground level only passes under a building
  }
  for (const f of vt.aeroway || []) {
    if (f.type !== 2) continue;
    const rw = f.props.class === 'runway';
    if (rw || f.props.class === 'taxiway') for (const g of f.geom) lines.push({ g, hw: rw ? 22 : 9, rank: rw ? 2 : .5, kind: rw ? 5 : 0, ow: 0, ramp: 0, br: 0, layer: 0, aero: 1 }); // half a rank: no traffic on taxiways
  }
  // the airport's own roads that cross a runway or a taxiway are not for the public either
  const U = S / 4096, air = lines.filter(l => l.aero); if (air.length) for (const l of lines) { if (l.aero || l.kind > 3 || l.rank > 2 || l.br) continue; let hit = false; for (let i = 0; i + 3 < l.g.length && !hit; i += 2) { const ax = l.g[i], ay = l.g[i + 1], ex = l.g[i + 2] - ax, ey = l.g[i + 3] - ay, n = Math.max(1, Math.ceil(Math.hypot(ex, ey) * U / 15)); for (let k = 0; k <= n && !hit; k++) { const x = ax + ex * k / n, y = ay + ey * k / n; for (const a of air) { const R = (a.kind === 5 ? 45 : 13) / U; for (let j = 0; j + 3 < a.g.length && !hit; j += 2) { const px = a.g[j], py = a.g[j + 1], qx = a.g[j + 2] - px, qy = a.g[j + 3] - py, t = Math.max(0, Math.min(1, ((x - px) * qx + (y - py) * qy) / (qx * qx + qy * qy || 1))); if (Math.hypot(x - px - qx * t, y - py - qy * t) < R) hit = true; } if (hit) break; } } } if (hit) l.rank = .8; }
  weld(lines, U); switches(lines, U); const up = daylight(lines), kept = new Set(up); return { lines: fords(up, vt, U).lines, paint, deep: lines.filter(l => !kept.has(l)) }; // the deep ones are metro lines that stay below ground here: metro.js
}

// The map often leaves out the last few metres of a siding, the ones with the switch in them: it stops three metres beside the
// main line. Where the track next to it carries on, the siding is led across to it in an easy curve
function switches(lines, U) {
  const R = lines.filter(l => l.kind === 4 && !l.tram && !l.aero), key = (x, y) => Math.round(x * 8) + ',' + Math.round(y * 8), used = new Map(); for (const l of R) for (let i = 0; i < l.g.length; i += 2) { const k = key(l.g[i], l.g[i + 1]); used.set(k, (used.get(k) || 0) + 1); }
  const foot = (g, x, y) => { let b = null, bd = 1e9; for (let i = 2; i < g.length; i += 2) { const ex = g[i] - g[i - 2], ey = g[i + 1] - g[i - 1], L = ex * ex + ey * ey; if (!L) continue; const t = clamp(((x - g[i - 2]) * ex + (y - g[i - 1]) * ey) / L, 0, 1), px = g[i - 2] + ex * t, py = g[i - 1] + ey * t, d = Math.hypot(px - x, py - y); if (d < bd) { bd = d; const m = Math.sqrt(L); b = { i, t, x: px, y: py, d, ux: ex / m, uy: ey / m }; } } return b; }, box = new Map(), near = (l, x, y, r) => { let b = box.get(l); if (!b) { b = [1e9, 1e9, -1e9, -1e9]; for (let i = 0; i < l.g.length; i += 2) { b[0] = Math.min(b[0], l.g[i]); b[1] = Math.min(b[1], l.g[i + 1]); b[2] = Math.max(b[2], l.g[i]); b[3] = Math.max(b[3], l.g[i + 1]); } box.set(l, b); } return x > b[0] - r && y > b[1] - r && x < b[2] + r && y < b[3] + r; };
  const along = (g, s) => { for (let i = 2; i < g.length; i += 2) { const d = Math.hypot(g[i] - g[i - 2], g[i + 1] - g[i - 1]); if (s <= d || i === g.length - 2) { const t = d ? Math.min(1, s / d) : 0; return [g[i - 2] + (g[i] - g[i - 2]) * t, g[i - 1] + (g[i + 1] - g[i - 1]) * t]; } s -= d; } };
  // one siding after another leaves the same track: when that track's own end is bent over to the next, those that had joined it there join it anew
  const onto = new Map(); let turn = R; for (let pass = 0; pass < 4 && turn.length; pass++) { const again = new Set(); for (const l of turn) for (const e of [1, 0]) { let g = Array.from(l.g); if (!e) { const r = []; for (let i = g.length - 2; i >= 0; i -= 2) r.push(g[i], g[i + 1]); g = r; } const n = g.length, X = g[n - 2], Y = g[n - 1]; if (X < 30 || Y < 30 || X > EXT - 30 || Y > EXT - 30 || used.get(key(X, Y)) > 1) continue; let len = 0; for (let i = 2; i < n; i += 2) len += Math.hypot(g[i] - g[i - 2], g[i + 1] - g[i - 1]); if (len * U < 34) continue;
    let hit = null; for (let back = 0; back <= 70 && !hit; back += 10) { const s = len - back / U; if (s * U < 30) break; const [x, y] = along(g, s), [ax, ay] = along(g, Math.max(0, s - 14 / U)), hl = Math.hypot(x - ax, y - ay) || 1, hx = (x - ax) / hl, hy = (y - ay) / hl; if (x < 30 || y < 30 || x > EXT - 30 || y > EXT - 30) break; for (const B of R) { if (B === l || B.br !== l.br || B.br && B.layer !== l.layer || !near(B, x, y, 13 / U)) continue; const f = foot(B.g, x, y); if (!f || f.d * U < .8 || f.d * U > 13 || hit && f.d > hit.f.d) continue; const cs = f.ux * hx + f.uy * hy; if (Math.abs(cs) < .95) continue; const m = B.g.length; let rest = 0; if (cs > 0) { rest = Math.hypot(B.g[f.i] - f.x, B.g[f.i + 1] - f.y); for (let i = f.i + 2; i < m; i += 2) rest += Math.hypot(B.g[i] - B.g[i - 2], B.g[i + 1] - B.g[i - 1]); } else { rest = Math.hypot(B.g[f.i - 2] - f.x, B.g[f.i - 1] - f.y); for (let i = f.i - 2; i > 0; i -= 2) rest += Math.hypot(B.g[i] - B.g[i - 2], B.g[i + 1] - B.g[i - 1]); } const E = cs > 0 ? [B.g[m - 2], B.g[m - 1]] : [B.g[0], B.g[1]]; if (rest * U < 60 && !(used.get(key(...E)) > 1) && E[0] > 0 && E[1] > 0 && E[0] < EXT && E[1] < EXT || rest * U < 4) continue; /* a row of tracks that all end here is a terminus */ hit = { B, f, s }; } }
    if (!hit) continue; const { B, s } = hit, Lc = Math.min(clamp(hit.f.d * U * 8, 34, 90) / U, s - 6 / U), out = []; if (Lc * U < 24) continue; let run = 0; for (let i = 0; i < n; i += 2) { if (i) run += Math.hypot(g[i] - g[i - 2], g[i + 1] - g[i - 1]); if (run < s - Lc - 2 / U) out.push(g[i], g[i + 1]); } const k = Math.max(5, Math.round(Lc * U / 7)); for (let i = 0; i <= k; i++) { const t = i / k, p = along(g, s - Lc * (1 - t)), q = foot(B.g, ...p), w = t * t * t * (t * (t * 6 - 15) + 10); out.push(p[0] + (q.x - p[0]) * w, p[1] + (q.y - p[1]) * w); }
    const J = foot(B.g, out[out.length - 2], out[out.length - 1]), b = Array.from(B.g); out[out.length - 2] = J.x; out[out.length - 1] = J.y; b.splice(J.i, 0, J.x, J.y); B.g = b; used.set(key(J.x, J.y), 2); if (!e) { const r = []; for (let i = out.length - 2; i >= 0; i -= 2) r.push(out[i], out[i + 1]); l.g = r; } else l.g = out; box.delete(l); (onto.get(B) || onto.set(B, []).get(B)).push([l, J.x, J.y]); { const mine = onto.get(l); if (mine) onto.set(l, mine.filter(([o, x, y]) => { for (let i = 0; i < l.g.length; i += 2) if (l.g[i] === x && l.g[i + 1] === y) return true; used.delete(key(x, y)); again.add(o); return false; })); } } turn = [...again]; }
}

// An underground line is only wanted where it comes up somewhere on this tile: there the track has to go on into its tunnel
function daylight(lines) {
  const sub = lines.filter(l => l.sub === 2); if (!sub.some(l => l.br === 2)) return lines; const at = new Map(), seen = new Set(sub.filter(l => l.br !== 2)), go = [...seen], keys = l => { const o = []; for (let i = 0; i < l.g.length; i += 2) o.push(Math.round(l.g[i] * 8) * 1e6 + Math.round(l.g[i + 1] * 8)); return o; };
  for (const l of sub) for (const k of keys(l)) (at.get(k) || at.set(k, []).get(k)).push(l); while (go.length) for (const k of keys(go.pop())) for (const o of at.get(k)) if (!seen.has(o)) { seen.add(o); go.push(o); } return lines.filter(l => l.sub !== 2 || seen.has(l));
}

// The map leaves out points it can do without, often the very one where a slip road leaves the expressway or a siding the main
// line. A line that ends upon another gets its point back in that other line, before bridges and curves are worked out.
function weld(lines, U) {
  const C = 48, grid = new Map(), key = (x, y) => Math.round(x * 8) + ',' + Math.round(y * 8), used = new Map(), ok = l => l.kind !== 5 && !l.aero, near = 2.6 / U; for (const l of lines) if (ok(l)) for (let i = 0; i < l.g.length; i += 2) { const k = key(l.g[i], l.g[i + 1]); used.set(k, (used.get(k) || 0) + 1); }
  lines.forEach((l, li) => { if (ok(l)) for (let i = 2; i < l.g.length; i += 2) { const ax = l.g[i - 2], ay = l.g[i - 1], bx = l.g[i], by = l.g[i + 1]; for (let u = Math.floor((Math.min(ax, bx) - near) / C); u <= Math.floor((Math.max(ax, bx) + near) / C); u++) for (let v = Math.floor((Math.min(ay, by) - near) / C); v <= Math.floor((Math.max(ay, by) + near) / C); v++) { const k = u * 9973 + v; (grid.get(k) || grid.set(k, []).get(k)).push(li, i); } } });
  const put = new Map(); for (const l of lines) { if (!ok(l)) continue; const g = l.g, n = g.length; for (const e of [0, n - 2]) { const x = g[e], y = g[e + 1]; if (x < 0 || y < 0 || x > EXT || y > EXT || used.get(key(x, y)) > 1) continue; const b = e ? n - 4 : 2; let hx = x - g[b], hy = y - g[b + 1]; const hl = Math.hypot(hx, hy) || 1; hx /= hl; hy /= hl; let best = null, bd = near; const list = grid.get(Math.floor(x / C) * 9973 + Math.floor(y / C)) || [];
    for (let q = 0; q < list.length; q += 2) { const B = lines[list[q]], i = list[q + 1]; if (B === l || (B.kind === 4) !== (l.kind === 4) || !!B.tram !== !!l.tram) continue; const ax = B.g[i - 2], ay = B.g[i - 1], ex = B.g[i] - ax, ey = B.g[i + 1] - ay, L = ex * ex + ey * ey; if (!L) continue; const t = clamp(((x - ax) * ex + (y - ay) * ey) / L, 0, 1), d = Math.hypot(ax + ex * t - x, ay + ey * t - y), along = Math.abs(ex * hx + ey * hy) / Math.sqrt(L); if (d >= bd || B.br + l.br === 3 || (B.br !== l.br || B.layer !== l.layer) && along < .9) continue; /* what runs in a tunnel never touches a bridge above it */ bd = d; best = [B, i, t]; }
    if (best) { const [B, i, t] = best, ax = B.g[i - 2], ay = B.g[i - 1], bx = B.g[i], by = B.g[i + 1]; let px = x, py = y; if (Math.min(ax, ay, bx, by) < 0 || Math.max(ax, ay, bx, by) > EXT) { px = ax + (bx - ax) * t; py = ay + (by - ay) * t; if (px < 1 || py < 1 || px > EXT - 1 || py > EXT - 1) continue; const h = l.g = Array.from(l.g); h[e] = px; h[e + 1] = py; } /* a piece that crosses the tile edge must not move at all, or the neighbour will not find it again */ (put.get(B) || put.set(B, []).get(B)).push([i, t, px, py]); used.set(key(px, py), 2); } } }
  for (const [B, list] of put) { list.sort((p, q) => q[0] - p[0] || q[1] - p[1]); const g = Array.from(B.g); for (const [i, , x, y] of list) if (!(g[i] === x && g[i + 1] === y) && !(g[i - 2] === x && g[i - 1] === y)) g.splice(i, 0, x, y); B.g = g; }
}

// ---------------------------------------------------------------- one tile's net
// Lines are cut exactly at the tile edge and resampled to a point every 9 m or so. T gives S (tile size, m) and demAt.
// The map gives streets a class, not a width. Between houses, a street is only as wide as the houses leave it.
function fitStreets(lines, vt, U) {
  const C = 48, cells = new Map(), B = []; for (const f of vt.building || []) if (f.type === 3) for (const g of f.geom) for (let i = 0; i + 3 < g.length; i += 2) { const k = B.push(g[i], g[i + 1], g[i + 2], g[i + 3]) - 4; for (let u = Math.floor(Math.min(g[i], g[i + 2]) / C); u <= Math.floor(Math.max(g[i], g[i + 2]) / C); u++) for (let v = Math.floor(Math.min(g[i + 1], g[i + 3]) / C); v <= Math.floor(Math.max(g[i + 1], g[i + 3]) / C); v++) { const c = u * 9973 + v; (cells.get(c) || cells.set(c, []).get(c)).push(k); } }
  if (!B.length) return; const least = { 2: 1.7, 3: 2.35, 4: 3 };
  for (const l of lines) { const min = least[l.rank]; if (!min || l.ramp || l.aero || l.kind > 3 || l.br) continue; const g = l.g, d = []; for (let i = 0; i + 3 < g.length; i += 2) { const ex = g[i + 2] - g[i], ez = g[i + 3] - g[i + 1], L = Math.hypot(ex, ez), n = Math.max(1, Math.round(L * U / 6)); for (let j = 0; j < n; j++) { const x = g[i] + ex * (j + .5) / n, z = g[i + 1] + ez * (j + .5) / n; let b = l.hw + .3, r = b / U; for (let u = Math.floor((x - r) / C); u <= Math.floor((x + r) / C); u++) for (let v = Math.floor((z - r) / C); v <= Math.floor((z + r) / C); v++) { const near = cells.get(u * 9973 + v); if (near) for (const k of near) { const x0 = B[k], x1 = B[k + 2], z0 = B[k + 1], z1 = B[k + 3]; if ((x0 < x1 ? x0 : x1) > x + r || (x0 < x1 ? x1 : x0) < x - r || (z0 < z1 ? z0 : z1) > z + r || (z0 < z1 ? z1 : z0) < z - r) continue; const ax = B[k + 2] - B[k], az = B[k + 3] - B[k + 1], t = clamp(((x - B[k]) * ax + (z - B[k + 1]) * az) / (ax * ax + az * az || 1), 0, 1); b = Math.min(b, Math.hypot(x - B[k] - ax * t, z - B[k + 1] - az * t) * U); r = b / U; } } d.push(b); } }
    d.sort((a, b) => a - b); const w = Math.max(min, Math.min(l.hw, Math.round((d[Math.floor(d.length * .04)] - .3) * 10) / 10)); if (w < l.hw - .15) { l.hw = w; l.tight = 1; } }
}
// How high the big bridges stand, as far as radar has seen them: net.up holds metres above the ground beneath for each point, what
// stands beside the bridge taken off. net.pair is 1 for a road deck with a railway under it, 2 for that railway.
function spans(net, T) {
  const { nx, nz, n0, lines } = net, N = nx.length, big = lines.filter(l => l.br === 1 && !l.tram && !l.ramp && (l.kind === 4 ? !l.sv : l.rank > 4)); net.up = new Float32Array(N); net.pair = new Uint8Array(N); if (!big.length) return; const cell = new Map(), key = (x, z) => Math.floor(x / 16) * 9973 + Math.floor(z / 16);
  for (const l of big) for (const id of l.n) { const k = key(nx[id], nz[id]); (cell.get(k) || cell.set(k, []).get(k)).push(id, l.kind === 4 ? 1 : 0, l.layer); }
  for (const l of big) { const rail = l.kind === 4 ? 1 : 0; for (let i = 0; i < l.n.length; i++) { const id = l.n[i], a = l.n[Math.max(0, i - 1)], b = l.n[Math.min(l.n.length - 1, i + 1)]; let tx = nx[b] - nx[a], tz = nz[b] - nz[a]; const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
    if (l.layer > 0 || rail) { let on = false; for (let u = -1; u <= 1 && !on; u++) for (let v = -1; v <= 1 && !on; v++) { const q = cell.get(key(nx[id] + u * 16, nz[id] + v * 16)); if (q) for (let k = 0; k < q.length; k += 3) if (q[k + 1] !== rail && (rail ? q[k + 2] >= l.layer : l.layer >= q[k + 2]) && Math.hypot(nx[q[k]] - nx[id], nz[q[k]] - nz[id]) < 14) { on = true; break; } } if (on) net.pair[id] = rail ? 2 : 1; }
    if (!T.radar) continue; const at = o => T.radar(nx[id] - tz * o, nz[id] + tx * o), top = Math.max(at(-9), at(0), at(9)), off = o => at(o) - T.demAt(nx[id] - tz * o, nz[id] + tx * o), side = [off(-190), off(-145), off(145), off(190)].sort((a, b) => a - b); net.up[id] = Math.max(0, top - n0[id] - Math.max(0, (side[1] + side[2]) / 2)); } } // radar smears a bridge some eighty metres to each side
}
// The height above the ground every point of a chain ought to have, or null for a small bridge
function stance(ch) {
  if (ch.want !== undefined) return ch.want; const { pts, L } = ch, rail = ch.rail; if (L < 420 || ch.rank < 5 && !rail || ch.ramp) return ch.want = null; const n = pts.length, w = new Float64Array(n), two = new Uint8Array(n); let lo = 0, hi = 0;
  for (let i = 0; i < n; i++) { while (pts[lo].s < pts[i].s - 60) lo++; let c = 0, k = 0; for (let j = lo; j < n && pts[j].s < pts[i].s + 60; j++) { k++; if (pts[j].net.pair?.[pts[j].id]) c++; } two[i] = c * 2 > k ? 1 : 0; } lo = 0;
  for (let i = 0; i < n; i++) { while (pts[lo].s < pts[i].s - 260) lo++; const v = []; for (let j = lo; j < n && pts[j].s < pts[i].s + 260; j++) v.push(pts[j].net.up?.[pts[j].id] || 0); v.sort((a, b) => a - b); let u = v[Math.floor(v.length * .68)] || 0; if (u < 7) u = 0; u = Math.min(u, 74); const base = two[i] ? 8 + (rail ? 0 : DECK2) : rail ? 8 : ch.rank > 6 ? 10 : 7.5; w[i] = Math.max(base, u - (two[i] && rail ? DECK2 : 0)); hi = Math.max(hi, w[i]); } void hi; return ch.want = w;
}
export function makeNet(T, vt) {
  const { S, demAt } = T, U = S / EXT, { lines, paint, deep } = collectLines(vt, S); fitStreets(lines, vt, U);
  const nx = [], nz = [], n0 = [], seen = new Map(), net = { x: T.x, y: T.y, key: T.x + '/' + T.y, S, paint, deep, lines: [], border: [[], [], [], []], side: new Map(), inc: new Map() };
  const node = (x, z) => { nx.push(x); nz.push(z); n0.push(demAt(x, z)); return nx.length - 1; };
  const vertex = (px, py, L) => { // shared point: a real map vertex, or a cut on the tile edge
    const k = Math.round(px * 8) + ',' + Math.round(py * 8); let id = seen.get(k);
    if (id === undefined && (px <= 0 || py <= 0 || px >= EXT || py >= EXT)) { const sd = px <= 0 ? 0 : px >= EXT ? 1 : py <= 0 ? 2 : 3, c = sd < 2 ? py : px, q = net.border[sd].find(b => Math.abs(b[0] - c) < (L.kind === 4 ? 1.5 : 2.6) && b[2].br === L.br && b[2].layer === L.layer && (b[2].kind === 4) === (L.kind === 4)); if (q) seen.set(k, id = q[1]); } // two streets that meet right on the edge
    if (id === undefined) {
      seen.set(k, id = node(px * U, py * U)); const sd = px <= 0 ? 0 : px >= EXT ? 1 : py <= 0 ? 2 : py >= EXT ? 3 : -1;
      if (sd >= 0) { const c = sd < 2 ? py : px; net.side.set(id, [sd, c]); net.border[sd].push([c, id, L]); if (sd === 0) nx[id] = 0; if (sd === 1) nx[id] = S; if (sd === 2) nz[id] = 0; if (sd === 3) nz[id] = S; }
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
      if (!cur) cur = { n: [], s: [], hw: L.hw, rank: L.rank, kind: L.kind, ow: L.ow, ramp: L.ramp, br: L.br, ford: L.ford, toll: L.toll, layer: L.layer, aero: L.aero, tram: L.tram, sub: L.sub, sv: L.sv, pk: L.pk, tight: L.tight, g: L.aero ? .03 : L.tram ? .12 : L.ramp ? .1 : GRADE[Math.ceil(L.rank)] };
      put(vertex(...at(t0), L));
      const len = Math.hypot(ex, ey) * U, dx = ex * U / len, dz = ey * U / len, ta = tan(i) || [dx, dz], tb = tan(i + 1) || [dx, dz], q = Math.min(len, 32), m = Math.ceil(len * (t1 - t0) / 9);
      for (let j = 1; j < m; j++) {
        const t = lerp(t0, t1, j / m), t2 = t * t, t3 = t2 * t, a = t3 - 2 * t2 + t, b = t3 - t2, lx = (ax + ex * t) * U, lz = (ay + ey * t) * U;
        // sideways part of a Hermite curve only, so spacing stays even; straight close to the tile edge so both sides meet
        const w = sstep(8, 50, Math.min(lx, lz, S - lx, S - lz)), sd = (-(a * ta[0] + b * tb[0]) * dz + (a * ta[1] + b * tb[1]) * dx) * q * w;
        put(node(lx - dz * sd, lz + dx * sd));
      }
      put(vertex(...at(t1), L));
      if (t1 < 1) close();
    }
    close();
  }
  // Rack railways and funiculars climb far more steeply than ordinary lines: a line that keeps climbing with the land is one of them
  for (const l of net.lines) { if (l.kind !== 4 || l.tram || l.br) continue; const m = l.n.length, w = Math.min(300, l.len * .98), g = []; if (l.len < 50) continue; for (let i = 0, j = 0; i < m; i++) { while (j < m && l.s[j] - l.s[i] < w) j++; if (j >= m) break; g.push(Math.abs(n0[l.n[j]] - n0[l.n[i]]) / (l.s[j] - l.s[i])); } g.sort((a, b) => a - b); const k = (g[Math.floor(g.length * .8)] || 0) * 1.2; if (k > l.g) l.g = Math.min(.55, k); }
  missed(net.lines, net.side); join(net.lines, nx, nz, node, net.side, wayOn(vt, U, demAt)); aprons(net.lines, nx, nz, node);
  net.nx = Float64Array.from(nx); net.nz = Float64Array.from(nz); net.n0 = Float64Array.from(n0);
  spans(net, T);
  // where lines start, end or share a point
  const count = new Uint8Array(nx.length); for (const l of net.lines) for (const id of l.n) if (count[id] < 9) count[id]++;
  for (const l of net.lines) l.n.forEach((id, i) => { if (count[id] > 1 || i === 0 || i === l.n.length - 1 || net.side.has(id)) (net.inc.get(id) || net.inc.set(id, []).get(id)).push({ l, i }); });
  net.chains = new Map(); return net;
}

// A few metres of expressway between bridges, without the mark of a bridge: nobody comes down to the ground for that
function missed(lines, side) {
  const at = new Map(); for (const l of lines) for (const id of l.n) (at.get(id) || at.set(id, new Set()).get(id)).add(l); const seen = new Set(), ok = l => !l.br && l.kind < 3 && l.rank > 6 && l.len < 160;
  for (const s of lines) { if (!ok(s) || seen.has(s)) continue; const group = [s]; let len = 0, lay = 9, held = 0, bad = false; seen.add(s); for (let i = 0; i < group.length; i++) { const l = group[i]; len += l.len; for (const id of l.n) { if (side.has(id)) bad = true; for (const o of at.get(id)) { if (o === l || group.includes(o)) continue; if (ok(o) && !seen.has(o)) { seen.add(o); group.push(o); } else if (o.br === 1 && o.rank > 6) { held++; lay = Math.min(lay, o.layer || 1); } else bad = true; } } for (const id of [l.n[0], l.n[l.n.length - 1]]) if (at.get(id).size < 2) bad = true; } if (bad || held < 2 || len > 260) continue; for (const l of group) { l.br = 1; l.layer = lay; } }
}
// Is the ground between two points free: no house, no water, no railway, and not too steep for a street?
function wayOn(vt, U, demAt) {
  let boxes = null; return (x0, z0, x1, z1) => { if (Math.abs(demAt(x0, z0) - demAt(x1, z1)) > Math.max(1.2, Math.hypot(x1 - x0, z1 - z0) * .13)) return false; if (!boxes) { boxes = []; for (const k of ['building', 'water']) for (const f of vt[k] || []) if (f.type === 3 && f.props.brunnel !== 'tunnel') for (const r of f.geom) { let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (let i = 0; i < r.length; i += 2) { if (r[i] < a) a = r[i]; if (r[i] > b) b = r[i]; if (r[i + 1] < c) c = r[i + 1]; if (r[i + 1] > d) d = r[i + 1]; } boxes.push([a, b, c, d, r]); } }
    const L = Math.hypot(x1 - x0, z1 - z0) || 1, px = -(z1 - z0) / L * 3, pz = (x1 - x0) / L * 3, A = (Math.min(x0, x1) - 4) / U, B = (Math.max(x0, x1) + 4) / U, C = (Math.min(z0, z1) - 4) / U, D = (Math.max(z0, z1) + 4) / U; for (const [a, b, c, d, r] of boxes) { if (a > B || b < A || c > D || d < C) continue; for (const s of [-1, 0, 1]) for (let i = 0; i <= 8; i++) { const x = (x0 + (x1 - x0) * i / 8 + px * s) / U, z = (z0 + (z1 - z0) * i / 8 + pz * s) / U; let on = false; for (let q = 0, p = r.length - 2; q < r.length; p = q, q += 2) if ((r[q + 1] > z) !== (r[p + 1] > z) && x < (r[p] - r[q]) * (z - r[q + 1]) / (r[p + 1] - r[q + 1]) + r[q]) on = !on; if (on) return false; } } return true; };
}
// The map drops points it can do without, often the very point where two streets cross. Put them back: wherever roads on
// the same level cross, or one ends against another, both lines get one shared point there.
function join(lines, nx, nz, node, side, open) {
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
    const id = l.n[e]; if (used.get(id) > 1 || side.has(id)) continue; let best = null, bd = 1.8; cells(id, id, 2, k => { for (const [lb, j] of grid.get(k) || []) { const B = lines[lb]; if (B === l || B.br !== l.br || B.layer !== l.layer) continue; const c = B.n[j - 1], d = B.n[j], ex = nx[d] - nx[c], ez = nz[d] - nz[c], L = ex * ex + ez * ez; if (!L) continue; const u = clamp(((nx[id] - nx[c]) * ex + (nz[id] - nz[c]) * ez) / L, 0, 1), r = Math.hypot(nx[c] + ex * u - nx[id], nz[c] + ez * u - nz[id]); if (r < bd) { bd = r; best = [B, j, u]; } } }); if (best) { note(...best, id); continue; }
    const bk = l.n[e ? e - 1 : 1], hx = nx[id] - nx[bk], hz = nz[id] - nz[bk], hl = Math.hypot(hx, hz) || 1; bd = 6.5; if (!l.br) cells(id, id, 7, k => { for (const [lb, j] of grid.get(k) || []) { const B = lines[lb]; if (B === l || B.br || B.layer !== l.layer) continue; const c = B.n[j - 1], d = B.n[j], ex = nx[d] - nx[c], ez = nz[d] - nz[c], L = ex * ex + ez * ez; if (!L) continue; const u = clamp(((nx[id] - nx[c]) * ex + (nz[id] - nz[c]) * ez) / L, 0, 1), px = nx[c] + ex * u - nx[id], pz = nz[c] + ez * u - nz[id], r = Math.hypot(px, pz); if (r < bd && (px * hx + pz * hz) / hl / (r || 1) > .6) { bd = r; best = [B, j, u, px, pz]; } } });
    // a street that ends within sight of another, straight ahead and with nothing between, goes on to meet it
    if (!best && !l.br && l.rank > 2 && l.rank < 6 && !l.ramp && l.len > 30) { bd = 38; cells(id, id, 38, k => { for (const [lb, j] of grid.get(k) || []) { const B = lines[lb]; if (B === l || B.br || B.layer !== l.layer || B.rank < 2 || B.rank > 5 || B.ramp) continue; const c = B.n[j - 1], d = B.n[j], ex = nx[d] - nx[c], ez = nz[d] - nz[c], L = ex * ex + ez * ez; if (!L) continue; const u = clamp(((nx[id] - nx[c]) * ex + (nz[id] - nz[c]) * ez) / L, 0, 1), px = nx[c] + ex * u - nx[id], pz = nz[c] + ez * u - nz[id], r = Math.hypot(px, pz); if (r < bd && (px * hx + pz * hz) / hl / (r || 1) > .8) { bd = r; best = [B, j, u, px, pz]; } } }); if (best) { const n = Math.ceil(bd / 6); let ok = open(nx[id], nz[id], nx[id] + best[3], nz[id] + best[4]); for (const k of new Set(Array.from({ length: n + 1 }, (_, i) => Math.floor((nx[id] + best[3] * i / n) / C) * 99991 + Math.floor((nz[id] + best[4] * i / n) / C)))) for (const [lb, j] of grid.get(k) || []) { const B = lines[lb]; if (B === l || B === best[0]) continue; const c = B.n[j - 1], d = B.n[j], sx = nx[d] - nx[c], sz = nz[d] - nz[c], D = best[3] * sz - best[4] * sx; if (Math.abs(D) < 1e-6) continue; const t = ((nx[c] - nx[id]) * sz - (nz[c] - nz[id]) * sx) / D, w = ((nx[c] - nx[id]) * best[4] - (nz[c] - nz[id]) * best[3]) / D; if (t > .02 && t < .98 && w >= 0 && w <= 1) ok = false; } if (!ok) best = null; else { const m = Math.floor(bd / 9), add = []; for (let i = 1; i <= m; i++) add.push(node(nx[id] + best[3] * i / (m + 1), nz[id] + best[4] * i / (m + 1))); if (e) l.n.push(...add); else l.n.unshift(...add.reverse()); for (const a of add) used.set(a, 2); } } }
    if (best) { const m = node(nx[id] + best[3], nz[id] + best[4]); note(best[0], best[1], best[2], m); if (e) l.n.push(m); else l.n.unshift(m); l.s = [0]; for (let i = 1; i < l.n.length; i++) l.s.push(l.s[i - 1] + Math.hypot(nx[l.n[i]] - nx[l.n[i - 1]], nz[l.n[i]] - nz[l.n[i - 1]])); l.len = l.s[l.s.length - 1]; used.set(id, 2); used.set(m, 2); }
  }
  { const rails = lines.filter(l => l.kind === 4 && !l.tram); if (rails.length > 1) for (const l of rails) for (const e of [0, l.n.length - 1]) { const id = l.n[e]; if (used.get(id) > 1 || side.has(id)) continue; let best = null, bd = 2; for (const B of rails) { if (B === l || B.br !== l.br) continue; for (let j = 1; j < B.n.length; j++) { const c = B.n[j - 1], d = B.n[j]; if (Math.min(nx[c], nx[d]) > nx[id] + 2 || Math.max(nx[c], nx[d]) < nx[id] - 2 || Math.min(nz[c], nz[d]) > nz[id] + 2 || Math.max(nz[c], nz[d]) < nz[id] - 2) continue; const ex = nx[d] - nx[c], ez = nz[d] - nz[c], L = ex * ex + ez * ez; if (!L) continue; const u = clamp(((nx[id] - nx[c]) * ex + (nz[id] - nz[c]) * ez) / L, 0, 1), r = Math.hypot(nx[c] + ex * u - nx[id], nz[c] + ez * u - nz[id]); if (r < bd) { bd = r; best = [B, j, u]; } } } if (best) note(...best, id); } }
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
  const s0 = back[back.length - 1][2], pts = [...back.reverse(), ...fwd].map(([n, id, s]) => ({ net: n, id, s: s - s0 })), ch = { type, pts, L: pts[pts.length - 1].s, a: b, b: f, rank: l.rank, sub: l.sub, rail: l.kind === 4 && !l.tram, ramp: l.ramp, g: l.g, layer: l.layer, index: new Map(), prof: null, nets: new Set(pts.map(p => p.net)) };
  pts.forEach((p, i) => ch.index.set(p.net.key + ':' + p.id, i)); const whole = b.kind !== 'far' && f.kind !== 'far';
  // A chain seen from end to end is the same for every tile. One too long for that is cut off some way out on either side, so each
  // tile keeps its own and only the one: two of them would draw the same stretch of bridge twice
  const mine = netAt.mine ||= new Map(); for (const [n, ln, sg, s] of marks) if (whole || s < limit - 600) { const m = whole ? n.chains : mine.get(n) || mine.set(n, new Map()).get(n), k = ln.li * 65536 + sg; if (!m.has(k)) m.set(k, ch); } return ch;
}
async function endHeight(netAt, e, ch, depth) {
  const t = e.net.n0[e.id], up = ch.type === 1, sub = e.l.sub === 2; if (e.kind === 'far') return t + (up ? 8 : sub ? -metroDepth(e.l.layer) : -10);
  if (e.kind === 'join') { // runs into the side of another bridge or tunnel
    if (depth < 3) for (const h of halves(e.net, e.id)) { if (h.l.br !== ch.type || (h.l === e.l && h.i === e.i)) continue; if (!partner(e.net, e.id, h.l, h.i, h.d, ch.type)) continue; const c2 = await chainFor(netAt, e.net, h.l, h.d > 0 ? h.i : h.i - 1), p = await profile(netAt, c2, depth + 1), k = c2.index.get(e.net.key + ':' + e.id); if (k !== undefined) return p[k]; }
    return t + (up ? 6 : -8);
  }
  // Runs back to ground level. Elevation data sags at the lip of a valley and bulges over a tunnel mouth, so take
  // the height from the road leading up to it, as steep as that road could plausibly be.
  if (!up && !halves(e.net, e.id).some(h => h.l.br !== 2 && rail(h.l) === rail(e.l))) return t - (sub ? metroDepth(e.l.layer) : 11); // an underground terminus, or a line that is not followed any further: it does not come up
  let best = t, go = null, bs = -.3; const v = dirOf(e.net, e.l, e.i, -e.d);
  for (const h of halves(e.net, e.id)) { if (h.l.br || rail(h.l) !== rail(e.l)) continue; const q = dirOf(e.net, h.l, h.i, h.d), s = -(q[0] * v[0] + q[1] * v[1]); if (s > bs) { bs = s; go = h; } }
  if (go) await walk(netAt, { net: e.net, ...go }, 0, 340, (n, id, s) => { const h = n.n0[id]; best = up ? Math.max(best, h - ch.g * s) : Math.min(best, h + ch.g * s); });
  return up ? Math.min(best, t + 30) : Math.max(best, t - 30);
}
// Where metro lines that see daylight somewhere on a tile leave it below ground: x, z on that tile, and the height
export async function metroEnds(netAt, net) {
  const o = []; for (const b of net.border) for (const [, id, L] of b) { if (L.sub !== 2 || L.br !== 2) continue; for (const { l, i } of net.inc.get(id) || []) { if (l.sub !== 2 || l.br !== 2 || i && i < l.n.length - 1) continue; const ch = await chainFor(netAt, net, l, i ? i - 1 : 0), h = await profile(netAt, ch), k = ch.index.get(net.key + ':' + id); if (k !== undefined) o.push([net.nx[id], net.nz[id], h[k]]); break; } } return o;
}
async function profile(netAt, ch, depth = 0) { // height at every point of the chain
  if (ch.profs?.[depth]) return ch.profs[depth]; // kept per depth, so the answer never depends on which bridge was asked about first
  const { pts, L } = ch; let hA = await endHeight(netAt, ch.a, ch, depth), hB = await endHeight(netAt, ch.b, ch, depth); if (ch.type === 2 && ch.a.l.sub === 2) { if (hA > hB) hB = Math.max(hB, hA - .07 * L); else hA = Math.max(hA, hB - .07 * L); } /* a metro line dives no more steeply than that; the tile next door asks how far it got */ const farA = ch.a.kind === 'far', farB = ch.b.kind === 'far', n = pts.length, h = new Float64Array(n), line = s => lerp(hA, hB, L ? s / L : 0);
  if (ch.type === 2) { const a = farA && !farB ? hB : hA, b = farB && !farA ? hA : hB; for (let i = 0; i < n; i++) { const s = pts[i].s; h[i] = lerp(a, b, L ? s / L : 0) - Math.min(9, Math.max(0, Math.min(s, L - s) - 6) * .08); }
    if (L > 220) { // and always below the ground or the water above it, diving no more steeply than it must
      const cap = pts.map((p, i) => { const e = Math.min(farA ? 1e9 : p.s, farB ? 1e9 : L - p.s); return e > 90 ? p.net.n0[p.id] - 6.5 : 1e9; }); let g = .06; for (let i = 0; i < n; i++) if (cap[i] < 1e8) { if (!farA) g = Math.max(g, (hA - cap[i]) / Math.max(1, pts[i].s)); if (!farB) g = Math.max(g, (hB - cap[i]) / Math.max(1, L - pts[i].s)); } g = Math.min(g * 1.03, .16);
      for (let i = 1; i < n; i++) cap[i] = Math.min(cap[i], cap[i - 1] + g * (pts[i].s - pts[i - 1].s)); for (let i = n - 2; i >= 0; i--) cap[i] = Math.min(cap[i], cap[i + 1] + g * (pts[i + 1].s - pts[i].s)); for (let i = 0; i < n; i++) { const e = Math.min(farA ? 1e9 : pts[i].s, farB ? 1e9 : L - pts[i].s); h[i] = Math.min(h[i], Math.max(cap[i], e < 90 ? (pts[i].s < L / 2 ? hA : hB) - .2 * e - .01 : -1e9)); } } }
  else if (L <= 4000 && !farA && !farB) { // one straight grade with a gentle crown, higher when it would skim the water
    let c = 0, k = 0; for (const p of pts) if (p.s > L * .25 && p.s < L * .75) { c += line(p.s) - p.net.n0[p.id]; k++; } c = k ? c / k : 0;
    const want = stance(ch), wm = want ? want.reduce((a, v) => a + v, 0) / n : 7.5, sea = L > 300 ? sstep(.10, .35, wetShare(ch)) : 1, H = Math.min(L * .012, 5) * lerp(.35, 1, sea) + lerp(clamp((L - 250) / 450, 0, 1) * clamp(Math.min(wm, 12) - c, 0, 10), clamp((L - 500) / 2000, 0, 1) * clamp(26 - c, 0, 15), sea), D = Math.min(L / 2, 700) || 1; for (let i = 0; i < n; i++) { const u = clamp(Math.min(pts[i].s, L - pts[i].s) / D, 0, 1); h[i] = line(pts[i].s) + H * (1 - (1 - u) ** 2); }
    if (!ch.rail && L > 12 && L < 700 && c + H < 5.2 && wetShare(ch) > .3) { const add = Math.min(clamp(1.7 + L * .03, 2, 5.2) - c - H, L * (L < 30 ? .04 : .03)); if (add > .05) for (let i = 0; i < n; i++) h[i] += add * Math.sin(Math.PI * pts[i].s / L) ** 2; } // over a river or a canal it arches up, so that boats fit under it
    if ((sea < 1 || want) && L > 500) { // a viaduct across a town or a plain keeps clear of whatever hump lies under it
      const e = Float64Array.from(pts, (p, i) => p.net.n0[p.id] + (want ? want[i] : 6.4)); for (let i = 1; i < n; i++) e[i] = Math.max(e[i], e[i - 1] - .035 * (pts[i].s - pts[i - 1].s)); for (let i = n - 2; i >= 0; i--) e[i] = Math.max(e[i], e[i + 1] - .035 * (pts[i + 1].s - pts[i].s)); const w = 160; let lo = 0; for (let i = 0; i < n; i++) { const s = pts[i].s; while (pts[lo].s < s - w) lo++; let a = 0, b = 0; for (let j = lo; j < n && pts[j].s < s + w; j++) { const k = w - Math.abs(pts[j].s - s); a += k * e[j]; b += k; } const q = Math.min(s, L - s), m = Math.min(b ? a / b : e[i], line(s) + .045 * q); if (m > h[i]) h[i] = lerp(h[i], m, want && wm > 12 ? 1 : 1 - sea); } }
  } else { // long viaduct: rides a steady distance above the lie of the land, tied down at whichever ends exist
    const want = stance(ch), e = Float64Array.from(pts, (p, i) => p.net.n0[p.id] + (want ? want[i] : 7)), w = 700; for (const [a, b] of wideWater(ch)) if (!real(ch).some(r => r.room && r.a < b && r.b > a)) for (let i = 0; i < n; i++) if (pts[i].s > a && pts[i].s < b) e[i] = Math.max(e[i], pts[i].net.n0[pts[i].id] + 7 + (clamp(28 + (b - a) * .025, 44, 60) + (pts[i].net.pair?.[pts[i].id] === 1 ? DECK2 : 0)) * sstep(0, .3 * (b - a), Math.min(pts[i].s - a, b - pts[i].s))); // room for ships
    for (let i = 1; i < n; i++) e[i] = Math.max(e[i], e[i - 1] - .03 * (pts[i].s - pts[i - 1].s)); for (let i = n - 2; i >= 0; i--) e[i] = Math.max(e[i], e[i + 1] - .03 * (pts[i + 1].s - pts[i].s));
    let lo = 0; for (let i = 0; i < n; i++) { const s = pts[i].s; while (pts[lo].s < s - w) lo++; let a = 0, b = 0; for (let j = lo; j < n && pts[j].s < s + w; j++) { const k = w - Math.abs(pts[j].s - s); a += k * e[j]; b += k; } h[i] = b ? a / b : e[i]; const k = Math.max(farA ? 1 : 0, sstep(0, 1300, s)) * 1, q = Math.max(farB ? 1 : 0, sstep(0, 1300, L - s)); h[i] = lerp(hB, lerp(hA, h[i], k), q); }
  }
  if (ch.type === 1) for (const r of real(ch)) if (r.room) { // a well-known bridge: the room it really leaves for ships
    const m = (r.a + r.b) / 2; for (let i = 0; i < n; i++) { const p = pts[i], x = Math.max(0, Math.abs(p.s - m) - r.span * .22), drop = x < 200 ? .03 * x * x / 400 : .03 * (x - 100), ea = farA ? 1e9 : p.s, eb = farB ? 1e9 : L - p.s, v = Math.min(1 + r.room + 5 + (!ch.rail && p.net.pair?.[p.id] === 1 ? DECK2 : 0) - drop, hA + .05 * ea, hB + .05 * eb), k = Math.min(5, ea * .03, eb * .03) + .001, u = clamp(.5 + .5 * (v - h[i]) / k, 0, 1); h[i] = lerp(h[i], v, u) + k * u * (1 - u) * .5; } }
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
      if (edge) { const own = net.inc.get(id)[0].l, br = own.br, u = Math.round(x / U / 4), v = Math.round(z / U / 4); let best = -1, bd = 2.6 * U; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of pins.get((u + i) + ',' + (v + j)) || []) { if (p.key === net.key || rail(p.l) !== rail(own)) continue; const d = Math.hypot(nx[p.id] - x, nz[p.id] - z) + (p.br !== br ? 1.1 * U : 0) + (p.l.rank !== own.rank ? .9 * U : 0) + (p.l.ow !== own.ow ? .5 * U : 0); if (d < bd) { bd = d; best = p.id; } } if (best >= 0) { n0[best] = (n0[best] + net.n0[id]) / 2; nx[best] = (nx[best] + x) / 2; nz[best] = (nz[best] + z) / 2; return map[id] = best; } (pins.get(u + ',' + v) || pins.set(u + ',' + v, []).get(u + ',' + v)).push({ id: nx.length, br, key: net.key, l: own }); }
      nx.push(x); nz.push(z); n0.push(net.n0[id]); rim.push(edge && !k ? 1 : 0); return map[id] = nx.length - 1;
    };
    for (const l of net.lines) {
      let run = null; const end = () => { if (run && run.n.length > 1) lines.push(run); run = null; };
      for (let i = 0; i < l.n.length; i++) { if (k && !near(l.n[i])) { end(); continue; } if (!run) run = { ...l, n: [], s: [], own: !k, net, src: l, from: i }; run.n.push(take(l.n[i])); run.s.push(l.s[i]); } end();
    }
  });
  const into = drives({ lots: T.lots, lines, nx, nz, S, vt: T.vt, demAt: T.demAt, net: nets[0], put: (x, z) => { nx.push(x); nz.push(z); n0.push(T.demAt(x, z)); rim.push(0); return nx.length - 1; } });
  const N = nx.length, nh = Float64Array.from(n0), adj = Array.from({ length: N }, () => []), E = Array.from({ length: N }, () => []);
  // Second look at the tile edges: a line that found no partner because the two maps differ by a little more takes the nearest one of its kind
  { const deg = new Map(), at = new Map(); for (const l of lines) l.n.forEach((id, i) => deg.set(id, (deg.get(id) || 0) + (i > 0) + (i < l.n.length - 1))); const all = [...pins.values()].flat(), way = p => { for (const l of at.get(p.id) || []) { const n = l.n, i = n[0] === p.id ? 1 : n.length - 2, x = nx[n[i]] - nx[p.id], z = nz[n[i]] - nz[p.id], d = Math.hypot(x, z) || 1; return [x / d, z / d]; } return null; }; const ends = new Set(all.map(p => p.id)); for (const l of lines) for (const id of new Set([l.n[0], l.n[l.n.length - 1]])) if (ends.has(id)) (at.get(id) || at.set(id, []).get(id)).push(l);
    for (const p of all) { if (deg.get(p.id) !== 1) continue; let best = null, bd = 3.4; const w = way(p); if (!w) continue; for (const q of all) { if (q.id === p.id || q.key === p.key || rail(q.l) !== rail(p.l) || q.br !== p.br || deg.get(q.id) === undefined) continue; const x = nx[q.id] - nx[p.id], z = nz[q.id] - nz[p.id], d0 = Math.hypot(x, z); if (d0 > 3.4) continue; const v = way(q), ahead = v ? -(v[0] * w[0] + v[1] * w[1]) : 0, one = deg.get(q.id) === 1; if (rail(p.l) && (!one || ahead < .9) || !one && d0 > 2.6) continue; const d = d0 + (one ? 0 : 1) + (ahead > .9 ? 0 : .5); if (d < bd) { bd = d; best = q; } }
      if (!best) continue; const a = best.id, b = p.id; if (deg.get(a) === 1) { nx[a] = (nx[a] + nx[b]) / 2; nz[a] = (nz[a] + nz[b]) / 2; } if (rim[b]) rim[a] = 1; for (const l of at.get(b)) { l.n = l.n.map(id => id === b ? a : id); (at.get(a) || at.set(a, []).get(a)).push(l); } for (const m of maps.values()) for (let i = 0; i < m.length; i++) if (m[i] === b) m[i] = a; deg.set(a, deg.get(a) + 1); deg.delete(b); p.id = a; } }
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
  tick(); even(true, .6); const viaducts = elevate({ lines, nx, nz, nh, n0, E, deck, covered, slung, N });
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
  // A metro line leaves the tile at the depth its chain says, whatever was evened out since: next door it goes on from there, and that tile
  // may have been dug long before this one
  for (const ch of done) { if (ch.type !== 2 || ch.sub !== 2 || !ch.prof) continue; for (const e of [ch.a, ch.b]) { if (!e.net.side.has(e.id)) continue; const m = maps.get(e.net.key)?.[e.id], k = ch.index.get(e.net.key + ':' + e.id); if (!(m >= 0) || k === undefined) continue; const dh = ch.prof[k] - nh[m]; if (Math.abs(dh) < .02) continue; const d = new Map([[m, 0]]), q = [m]; for (let p = 0; p < q.length; p++) { const i = q[p], a = E[i]; for (let j = 0; j < a.length; j += 4) { const v = d.get(i) + a[j + 1]; if (v < 110 && deck[a[j]] === 2 && !(d.get(a[j]) <= v)) { d.set(a[j], v); q.push(a[j]); } } } for (const [i, v] of d) nh[i] += dh * (1 - sstep(0, 110, v)); } }
  // A drive or a siding that comes to an end up in the air leads to nothing: take it away, back to where it leaves the road or
  // touches the ground. One that runs into a building is the way to its car park and stays
  const gone = new Uint8Array(N), next = i => { const o = []; for (let j = 0; j < E[i].length; j += 4) if (!gone[E[i][j]] && !o.includes(E[i][j])) o.push(E[i][j]); return o; }, sort = new Uint8Array(N); for (const l of lines) { const s = l.kind === 4 ? l.sv && !l.tram ? 1 : 2 : l.rank < 4 && !l.aero ? 1 : 2; for (const i of l.n) sort[i] = Math.max(sort[i], s); }
  const U1 = S / EXT, housed = (x, z, up) => { for (const [k, net] of nets.entries()) { if (!net?.T) continue; const px = (x - around[k][0] * S) / U1, pz = (z - around[k][1] * S) / U1; if (px < -40 || pz < -40 || px > EXT + 40 || pz > EXT + 40) continue; const R = 5 / U1; for (const f of net.T.vt.building || []) if (f.type === 3 && (f.props.render_height || 5) > up - 1) for (const g of f.geom) { let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (let i = 0; i < g.length; i += 2) { a = Math.min(a, g[i]); b = Math.max(b, g[i]); c = Math.min(c, g[i + 1]); d = Math.max(d, g[i + 1]); } if (px < a - R || px > b + R || pz < c - R || pz > d + R) continue; let on = false; for (let i = 0, j = g.length - 2; i < g.length; j = i, i += 2) { if ((g[i + 1] > pz) !== (g[j + 1] > pz) && px < (g[j] - g[i]) * (pz - g[i + 1]) / (g[j + 1] - g[i + 1]) + g[i]) on = !on; const ex = g[j] - g[i], ez = g[j + 1] - g[i + 1], t = clamp(((px - g[i]) * ex + (pz - g[i + 1]) * ez) / (ex * ex + ez * ez || 1), 0, 1); if (Math.hypot(g[i] + ex * t - px, g[i + 1] + ez * t - pz) < R) return true; } if (on) return true; } } return false; };
  const alone = i => { const a = E[i][0], ex = nx[i] - nx[a], ez = nz[i] - nz[a], l = Math.hypot(ex, ez) || 1; for (const o of lines) if (!o.n.includes(i) && (o.kind === 4) === !!track[i]) for (const j of o.n) if (!gone[j] && Math.abs(nx[j] - nx[i]) < 9 && Math.abs(nz[j] - nz[i]) < 9 && Math.hypot(nx[j] - nx[i], nz[j] - nz[i]) < (track[i] ? 8.5 : 5) && Math.abs(nh[j] - nh[i]) < 1.8) return false; void l; return true; };
  for (let i = 0; i < N; i++) { if (sort[i] !== 1 || rim[i] || nh[i] - n0[i] < 2.4 || nx[i] < -MARGIN + 30 || nz[i] < -MARGIN + 30 || nx[i] > S + MARGIN - 30 || nz[i] > S + MARGIN - 30) continue; const o = next(i); if (o.length > 1 || !alone(i) || housed(nx[i], nz[i], nh[i] - n0[i])) continue; let p = -1, q = i, L = 0; const cut = [i]; while (L < 420) { const m = next(q).filter(k => k !== p); if (!m.length) break; const k = m[0]; L += Math.hypot(nx[k] - nx[q], nz[k] - nz[q]); p = q; q = k; if (next(q).length > 2 || sort[q] !== 1 || nh[q] - n0[q] < .9) break; cut.push(q); } if (L < 420) for (const k of cut) gone[k] = 1; }
  if (gone.some(v => v)) { for (const l of [...lines]) { if (!l.n.some(i => gone[i])) continue; const runs = []; let run = null; l.n.forEach((id, k) => { if (gone[id]) { run = null; return; } if (!run) runs.push(run = { ...l, n: [], s: [] }); run.n.push(id); run.s.push(l.s[k]); }); lines.splice(lines.indexOf(l), 1, ...runs.filter(q => q.n.length > 1)); } for (let i = 0; i < N; i++) for (let k = adj[i].length - 2; k >= 0; k -= 2) if (gone[adj[i][k]] || gone[i]) adj[i].splice(k, 2); }
  tick(); const time = tm.slice(1).map((t, i) => Math.round(t - tm[i])).concat(N, done.size);
  const close = l => l.own || l.n.some(i => nx[i] > -70 && nz[i] > -70 && nx[i] < S + 70 && nz[i] < S + 70);
  return { stat, into, time, viaducts, gone, lines: lines.filter(l => l.own), near: lines.filter(close), paint: nets[0].paint, nx, nz, nh, n0, adj, covered, slung, rim, U, maps, chains: [...done] };
}
