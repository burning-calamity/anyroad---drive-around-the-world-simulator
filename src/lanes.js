// Following roads: which one a car is on, where it goes next, and which side to drive on.
// A cursor is { t: tile, p: path, dir: 1 | -1, i: segment, u: metres along it } with a, b, len of the current segment.
import { clamp } from './geo.js';

// Places that drive on the left, as [south, north, west, east]
const LEFT = [[49.8, 61, -11, 1.8], [30, 45.6, 129.6, 146], [-48, -10.5, 112, 180], [5, 34, 61, 92], [5.6, 20.5, 97.3, 102.3], [-11, 7, 95, 141], [-35, -17, 11.5, 41], [-17, 5, 29, 42], [34.5, 35.8, 32, 34.7], [35.7, 36.2, 14, 14.7], [22.1, 22.6, 113.8, 114.5], [17.6, 18.6, -78.5, -76]];
export const driveLeft = (lat, lon) => LEFT.some(([a, b, c, d]) => lat > a && lat < b && lon > c && lon < d);
// Traffic lights run a 26 s cycle: one direction, all red, the other, all red. sig is 0 for none, else 1 + axis + 2 * phase.
export const CYCLE = 26; export function light(sig, time) { const ax = (sig - 1) & 1, t = (time + ((sig - 1) >> 1)) % CYCLE, u = (t - ax * 13 + CYCLE) % CYCLE; return u < 9 ? 2 : u < 11 ? 1 : 0; } // 2 green, 1 amber, 0 red
export const SPEED = { 8: 30, 7: 24, 6: 18, 5: 17, 4: 14, 3: 10, 2: 6, 1: 5 }; // usual speed by road rank, m/s

// Two stretches with one name, or with a road number in common, are the same road
export const sameRoad = (a, b) => !!a && !!b && ((!!a[0] && a[0] === b[0]) || (!!a[1] && !!b[1] && (a[1] === b[1] || a[1].split(/[;,]/).some(r => b[1].split(/[;,]/).includes(r)))));

export class Lanes {
  constructor(world, rails = false) { this.w = world; this.ends = new Map(); this.left = false; this.rails = rails; } // rails: follow railway lines instead of roads
  fits(rank, kind) { return this.rails ? kind === 4 : rank >= 1 && kind <= 3; }
  setOrigin(lat, lon) { this.left = driveLeft(lat, lon); }
  key(x, z) { return Math.round(x / 3) + ',' + Math.round(z / 3); }
  addTile(t) {
    const K = this.rails ? 'railKeys' : 'endKeys'; t[K] = []; t.paths.forEach((p, i) => { if (!this.fits(p.rank, p.kind)) return; for (const e of [0, 1]) { const o = (p.o + (e ? p.n - 1 : 0)) * 3, x = t.pathPts[o] + t.X, z = t.pathPts[o + 1] + t.Zz, k = this.key(x, z); (this.ends.get(k) || this.ends.set(k, []).get(k)).push({ t, i, e, x, z }); t[K].push(k); } });
  }
  dropTile(t) { for (const k of t[this.rails ? 'railKeys' : 'endKeys'] || []) { const a = this.ends.get(k)?.filter(r => r.t !== t); a?.length ? this.ends.set(k, a) : this.ends.delete(k); } }
  pt(c, i) { const p = c.p, k = (p.o + (c.dir > 0 ? i : p.n - 1 - i)) * 3, a = c.t.pathPts; return [a[k] + c.t.X, a[k + 1] + c.t.Zz, a[k + 2]]; }
  seg(c) { c.a = this.pt(c, c.i); c.b = this.pt(c, c.i + 1); c.len = Math.hypot(c.b[0] - c.a[0], c.b[1] - c.a[1]) || .01; return c; }
  pathOf(t, j) { let lo = 0, hi = t.paths.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; t.paths[m].s <= j ? lo = m : hi = m - 1; } return t.paths[lo]; } // path that owns road segment j
  cursor(t, j, x, z, yaw) { // cursor at road segment j nearest to x, z; two-way roads take the direction closest to yaw
    const p = this.pathOf(t, j), k = j - p.s, c = this.seg({ t, p, dir: 1, i: k, u: 0 }), dx = (c.b[0] - c.a[0]) / c.len, dz = (c.b[1] - c.a[1]) / c.len; const dir = p.ow || (Math.sin(yaw) * dx + Math.cos(yaw) * dz < 0 ? -1 : 1);
    if (dir < 0) { c.dir = -1; c.i = p.n - 2 - k; this.seg(c); } c.u = clamp(((x - c.a[0]) * (c.b[0] - c.a[0]) + (z - c.a[1]) * (c.b[1] - c.a[1])) / c.len, 0, c.len); return c;
  }
  // The road under a car: closest carriageway at about height h that runs roughly its way
  known(t, j, road) { const p = this.pathOf(t, j), k = t.pathNm ? t.pathNm[p.o + j - p.s] : -1; return k >= 0 && sameRoad(road, t.names[k]) ? 3 : 0; }
  locate(x, z, h, yaw, slack = 4, strict = false, road = null) {
    const t = this.w.tileAt(x, z); if (!t || t.state < 3 || !t.segGrid) return null; const lx = x - t.X, lz = z - t.Zz, [a, b] = this.w.nearCells(t, t.segGrid, lx, lz), G = t.segs, fx = Math.sin(yaw), fz = Math.cos(yaw); let best = -1, bs = 1e9;
    for (let k = a; k < b; k++) {
      const j = t.segGrid.list[k], o = j * 10; if (!this.fits(G[o + 9], G[o + 7])) continue; const ex = G[o + 3] - G[o], ez = G[o + 4] - G[o + 1], L2 = ex * ex + ez * ez; if (L2 < .01) continue; const u = clamp(((lx - G[o]) * ex + (lz - G[o + 1]) * ez) / L2, 0, 1), d = Math.hypot(lx - G[o] - ex * u, lz - G[o + 1] - ez * u); if (d > G[o + 6] + slack) continue;
      const dh = Math.abs(G[o + 2] + (G[o + 5] - G[o + 2]) * u - h); if (dh > 3.2) continue; const al = Math.abs(ex * fx + ez * fz) / Math.sqrt(L2); if (strict && al < .8) continue; const s = d + dh * 1.5 + (1 - al) * 9 - G[o + 9] * .25 - (road ? this.known(t, j, road) : 0); if (s < bs) { bs = s; best = j; }
    }
    return best < 0 ? null : this.cursor(t, best, x, z, yaw);
  }
  // What the road under a cursor is called: [name, number], or null
  nameOf(c) { const m = c.t.pathNm; if (!m) return null; const k = m[c.p.o + (c.dir > 0 ? c.i : c.p.n - 2 - c.i)]; return k >= 0 ? c.t.names[k] : null; }
  about(c) { c.dir *= -1; c.i = c.p.n - 2 - c.i; const u = c.len - c.u; this.seg(c); c.u = clamp(u, 0, c.len); return c; } // the same spot, facing the other way
  // Move a cursor on to the next road. pick = 'random' for traffic, 'main' to stay on the road most drivers would call this one.
  // On rails, c.want (-1 left, 1 right) sets the points: see fork.
  turn(c, pick = 'random', minRank = 3) { if (pick === 'main') c.road = this.nameOf(c) || c.road; const opt = this.options(c, pick, minRank); if (!opt.length) return false; const q = opt[0][0]; Object.assign(c, { t: q.t, p: q.p, dir: q.dir, i: q.i, u: 0, a: q.a, b: q.b, len: q.len }); if (c.anti && q.p.ow !== -q.dir) c.anti = false; return true; }
  // How much the way on along q looks like staying on the same road. Its name or number says most, then how straight on it
  // is and whether it is as big a road; a slip road is a way off, and a real turn is only for where the road ends.
  judge(c, q, cs) {
    const p = q.p, o = c.p, nm = this.nameOf(q), same = sameRoad(c.road, nm); let s = cs - (cs < .5 ? (.5 - cs) * .8 : 0) - (p.ow === -q.dir ? .25 : 0) + (p.kind === o.kind && p.hw === o.hw ? .1 : 0);
    if (same) s += cs > .2 ? 1.2 : .5; else if (c.road && nm) s -= .15; if (p.ramp && !o.ramp) s -= .9; if (!o.ramp) s -= Math.min(.5, Math.abs(p.rank - o.rank) * .12); else if (!p.ramp) s += .3; return s;
  }
  options(c, pick = 'random', minRank = 3) {
    const [x, z] = c.b, dx = c.b[0] - c.a[0], dz = c.b[1] - c.a[1], opt = [], kx = Math.round(x / 3), kz = Math.round(z / 3), low = Math.min(minRank, c.p.rank);
    const add = (t, p, dir, i, h) => { if (p.rank < low) return; const q = this.seg({ t, p, dir, i, u: 0 }), cs = ((q.b[0] - q.a[0]) * dx + (q.b[1] - q.a[1]) * dz) / (q.len * c.len); if (cs < (this.rails ? p.sub === 1 ? .3 : .8 : -.6) || Math.abs(q.a[2] - c.b[2]) > 2) return; const side = (dx * (q.b[1] - q.a[1]) - dz * (q.b[0] - q.a[0])) / (q.len * c.len); q.side = side; opt.push([q, pick === 'main' ? this.judge(c, q, cs) : (cs + 1.2) * p.rank * Math.random()]); };
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const r of this.ends.get((kx + i) + ',' + (kz + j)) || []) { if (Math.hypot(r.x - x, r.z - z) > 2.2) continue; const p = r.t.paths[r.i], dir = r.e ? -1 : 1; if ((r.t === c.t && p === c.p) || (p.ow === -dir && !this.rails && !c.anti)) continue; add(r.t, p, dir, 0); }
    const t = this.w.tileAt(x, z); // roads we meet partway along
    if (t?.segGrid && t.state === 3) { const lx = x - t.X, lz = z - t.Zz, [a, b] = this.w.nearCells(t, t.segGrid, lx, lz), G = t.segs; for (let k = a; k < b; k++) {
      const j = t.segGrid.list[k], o = j * 10; if (G[o + 9] < low || !this.fits(G[o + 9], G[o + 7])) continue; const v = Math.hypot(G[o] - lx, G[o + 1] - lz) < 1 ? 0 : Math.hypot(G[o + 3] - lx, G[o + 4] - lz) < 1 ? 1 : -1; if (v < 0) continue;
      const p = this.pathOf(t, j), n = j - p.s + v; if (p === c.p || n < 1 || n > p.n - 2) continue; for (const dir of [1, -1]) if (p.ow !== -dir || this.rails || c.anti) add(t, p, dir, dir > 0 ? n : p.n - 1 - n);
    } }
    if (c.anti) for (const o of opt) if (o[0].p.ow === -o[0].dir) o[1] -= .3; // but takes the first proper way on
    if (this.rails && c.p.sub === 1 && t?.state === 3) { const lx = x - t.X, lz = z - t.Zz, a = t.pathPts; for (const p of t.paths) if (p.kind === 4 && p.sub === 1 && p !== c.p) for (let i = 1; i < p.n - 1; i++) { const k = (p.o + i) * 3; if (Math.abs(a[k] - lx) < 1.2 && Math.abs(a[k + 1] - lz) < 1.2) { add(t, p, 1, i); add(t, p, -1, p.n - 1 - i); break; } } } // tram tracks are not in the road index
    return opt.sort((a, b) => b[1] - a[1]);
  }
  // Rails: all the ways on from the end of the segment a cursor is on, the usual one first. A switch may lie anywhere along a
  // stretch of track, not only at its end.
  ways(c) {
    const o = this.options(c, 'main', 0).map(e => e[0]); if (c.i < c.p.n - 2) { const q = this.seg({ t: c.t, p: c.p, dir: c.dir, i: c.i + 1, u: 0 }), dx = c.b[0] - c.a[0], dz = c.b[1] - c.a[1]; q.side = (dx * (q.b[1] - q.a[1]) - dz * (q.b[0] - q.a[0])) / (q.len * c.len); o.unshift(q); } return o;
  }
  // The track that leaves the usual one towards the wanted side right here, or null
  fork(c, want) { const o = this.ways(c); if (o.length < 2) return null; const m = o[0]; let b = null; for (const q of o) if ((q.side - m.side) * want > .012 && (!b || (q.side - b.side) * want > 0)) b = q; return b; }
  advance(c, d, pick = 'main', minRank = 3) { // run a cursor d metres on; false where the road ends
    c.u += d; for (let g = 0; c.u > c.len && g < 400; g++) { c.u -= c.len; if (this.rails && c.guide && !c.want) { const q = c.guide.next(this, c); if (q) { Object.assign(c, q); continue; } } if (this.rails && c.want) { const q = this.fork(c, c.want); if (q) { Object.assign(c, { t: q.t, p: q.p, dir: q.dir, i: q.i, a: q.a, b: q.b, len: q.len, want: 0 }); continue; } } if (++c.i >= c.p.n - 1) { c.i = c.p.n - 2; this.seg(c); const u = c.u; if (!this.turn(c, pick, minRank)) { c.u = c.len; return false; } c.u = u; } else { const a = c.a, b = c.b, l = c.len; this.seg(c); if (pick === 'main' && !this.rails && ((b[0] - a[0]) * (c.b[0] - c.a[0]) + (b[1] - a[1]) * (c.b[1] - c.a[1])) / l / c.len < .8) this.corner(c, minRank); } } return true;
  }
  // The map strings streets of one class together, round corners too. Where the line we follow bends sharply, see whether the road itself goes straight on
  corner(c, minRank) {
    const b = { ...c, i: c.i - 1 }; this.seg(b); b.road = this.nameOf(b) || c.road; const cs = ((c.b[0] - c.a[0]) * (b.b[0] - b.a[0]) + (c.b[1] - c.a[1]) * (b.b[1] - b.a[1])) / c.len / b.len, opt = this.options(b, 'main', minRank)[0]; if (!opt || opt[0].p === c.p) return;
    if (opt[1] > this.judge(b, c, cs) + .15) { const q = opt[0], u = c.u; Object.assign(c, { t: q.t, p: q.p, dir: q.dir, i: q.i, u, a: q.a, b: q.b, len: q.len, road: b.road }); }
  }
  at(c, off = 0) { const u = c.u / c.len, dx = (c.b[0] - c.a[0]) / c.len, dz = (c.b[1] - c.a[1]) / c.len; return { x: c.a[0] + (c.b[0] - c.a[0]) * u - dz * off, z: c.a[1] + (c.b[1] - c.a[1]) * u + dx * off, h: c.a[2] + (c.b[2] - c.a[2]) * u, dx, dz }; }
  offset(c, x, z) { return -(x - c.a[0]) * (c.b[1] - c.a[1]) / c.len + (z - c.a[1]) * (c.b[0] - c.a[0]) / c.len; } // how far x, z is to the driver's right of the centre line
  lane(p, fast = false) { return p.ow ? (fast === this.left ? 1 : -1) * Math.max(0, p.hw * .42 - .3) : (this.left ? -1 : 1) * Math.min(p.hw * .5, 2.1); } // where to drive: outer lane, or the overtaking one
}
