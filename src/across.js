// The other half of a dual carriageway, seen from ours: where it runs, and where one can get across to it.
import { clamp, lerp } from './geo.js';

const NONE = { f: null, open: false }, STEP = 6, G = { h: 0 };
// Does any wall, barrier or parked car stand on the line from a to b at about height h?
export function barred(W, ax, az, bx, bz, h) {
  const seen = new Set(), n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 8)); for (let q = 0; q <= n; q++) { const x = lerp(ax, bx, q / n), z = lerp(az, bz, q / n), t = W.tileAt(x, z); if (!t?.wallGrid) return true; const w = t.walls, [a, b] = W.nearCells(t, t.wallGrid, x - t.X, z - t.Zz), px = ax - t.X, pz = az - t.Zz, dx = bx - ax, dz = bz - az;
    for (let k = a; k < b; k++) { const j = t.wallGrid.list[k], i = j * 6, id = t.X * 7 + j; if (seen.has(id)) continue; seen.add(id); if (w[i + 4] > h + 1.5 || w[i + 5] < h + .3) continue; const ex = w[i + 2] - w[i], ez = w[i + 3] - w[i + 1], D = dx * ez - dz * ex; if (Math.abs(D) < 1e-6) continue; const ux = w[i] - px, uz = w[i + 1] - pz, u = (ux * ez - uz * ex) / D, v = (ux * dz - uz * dx) / D; if (u > -.02 && u < 1.02 && v > -.05 && v < 1.05) return true; } } return false;
}
// From the wrong half of a dual carriageway: our own half, or null. q is the cursor under us, yaw the way we are going
export function homeOf(L, q, yaw) { const m = L.at(q), dx = -m.dx, dz = -m.dz, sd = L.left ? -1 : 1; for (let g = q.p.hw + 3; g < 46; g += 5) { const c = L.locate(m.x - dz * sd * g, m.z + dx * sd * g, m.h, Math.atan2(dx, dz), .8, true); if (!c || !c.p.ow || c.p.kind > 2 || c.p.rank < q.p.rank - 2) continue; const n = L.at(c); if (n.dx * dx + n.dz * dz > .8) return c; } return null; }
// The other carriageway beside c =  (ours, if c is the wrong one)
// c = { x, z, h, dx, dz, hw, rank }: o is its middle, to our right (+) or left (-)
function find(A, c, far) {
  const L = A.l, w = c.anti ? -1 : 1, sd = (L.left ? 1 : -1) * w; for (let g = c.hw + 3; g < far; g += 5) { const x = c.x - c.dz * sd * g, z = c.z + c.dx * sd * g; if (!(A.w.tileAt(x, z)?.state >= 3)) return undefined; const q = L.locate(x, z, c.h, Math.atan2(-c.dx * w, -c.dz * w), .8, true); if (!q || !q.p.ow || q.p.kind > 2) continue; const m = L.at(q); if ((m.dx * c.dx + m.dz * c.dz) * w > -.8 || q.p.rank < c.rank - 2) continue; const o = -(m.x - c.x) * c.dz + (m.z - c.z) * c.dx; if (o * sd < c.hw * .6 + q.p.hw * .6) continue; return { o, hw: q.p.hw, h: m.h, c: q }; } return null;
}
// Can one drive over at this spot? wide: accept a broad grass strip too
function crossable(W, c, s, wide) {
  const sd = Math.sign(s.o), a = sd * (c.hw - .5), b = s.o - sd * (s.hw - .5), gap = (b - a) * sd - 1; if (gap > (wide ? 34 : 24) || Math.abs(s.h - c.h) > (gap < 2 ? .5 : Math.min(3, .4 + gap * .1))) return false; if (gap < 0) return true;
  const at = l => [c.x - c.dz * l, c.z + c.dx * l], p = at(a), q = at(b); if (barred(W, p[0], p[1], q[0], q[1], Math.min(c.h, s.h))) return false; let last = c.h; const n = Math.max(2, Math.ceil(gap / 2)); for (let k = 1; k <= n; k++) { const [x, z] = at(lerp(a, b, k / n)); G.h = last; const h = W.ground(x, z, last + .8, G).h; if (G.water || Math.abs(h - last) > (wide ? .75 : .4) || (!wide && gap > 3 && !G.road)) return false; last = h; } return true;
}
// What lies across at distance s along our way, remembered as we go. at(s) gives the middle of our own road there.
export class Across {
  constructor(A, wide) { this.A = A; this.wide = wide; this.m = new Map(); this.gaps = []; this.to = -1; }
  raw(k, c) { if (!c.p) return NONE; let r = this.m.get(k); if (!r || Math.hypot(r.x - c.x, r.z - c.z) > 9) { const f = c.ow && c.rank > 4 ? find(this.A, c, this.wide ? 46 : 24) : null; if (f === undefined) return NONE; r = { x: c.x, z: c.z, f, open: f ? crossable(this.A.w, c, f, this.wide) : false }; this.m.set(k, r); } return r; }
  see(s, c) { return this.raw(Math.round(s / STEP), c).f; }
  open(s) { const k = Math.round(s / STEP); return !!(this.m.get(k)?.open && this.m.get(k - 1)?.open !== false && this.m.get(k + 1)?.open !== false); }
  // look further along, a little at a time, for the next places to get back over
  scout(s, reach, centre, n = 5) { const k0 = Math.floor(s / STEP), k1 = Math.ceil((s + reach) / STEP); if (this.to < k0) { this.to = k0; this.h = undefined; } while (n-- > 0 && this.to < k1) { const c = centre(this.to * STEP - s, this.h); if (!c?.p) return; this.h = c.h; this.raw(this.to++, c); } if (this.m.size > 500) for (const k of this.m.keys()) if (k < k0 - 20) this.m.delete(k); }
  next(s, min = 0) { for (let k = Math.ceil((s + min) / STEP); k < this.to; k++) if (this.m.get(k)?.open && this.m.get(k + 1)?.open) return k * STEP - s; return Infinity; }
}
