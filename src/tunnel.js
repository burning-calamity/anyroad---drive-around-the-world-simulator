// Tunnels: the tube itself, the wall between two tubes side by side, and a proper mouth where the road goes in.
import { clamp, lerp } from './geo.js';

export const ROOF = 4.8, RAIL_ROOF = 6; // headroom under the ceiling
const Q = 24;

// All roads near a tile as an index: who runs beside, above or below a given spot
export function roadIndex(G) {
  const { nx, nz, nh, covered } = G, R = [], cells = new Map();
  G.near.forEach((l, li) => { if (l.tram) return; for (let j = 1; j < l.n.length; j++) { const a = l.n[j - 1], b = l.n[j]; if (a === b) continue; const k = R.push({ ax: nx[a], az: nz[a], ah: nh[a], bx: nx[b], bz: nz[b], bh: nh[b], hw: l.hw, rank: l.rank, rail: l.kind === 4, li, ow: l.ow || 0, br: l.br, cov: l.br === 2 && covered[a] && covered[b], ex: nx[b] - nx[a], ez: nz[b] - nz[a], L2: (nx[b] - nx[a]) * (nx[b] - nx[a]) + (nz[b] - nz[a]) * (nz[b] - nz[a]) || 1, far: (l.hw + 9.001) ** 2 }) - 1, m = l.hw + 9; for (let u = Math.floor((Math.min(nx[a], nx[b]) - m) / Q); u <= Math.floor((Math.max(nx[a], nx[b]) + m) / Q); u++) for (let v = Math.floor((Math.min(nz[a], nz[b]) - m) / Q); v <= Math.floor((Math.max(nz[a], nz[b]) + m) / Q); v++) { const c = u * 99991 + v; (cells.get(c) || cells.set(c, []).get(c)).push(k); } } });
  const NONE = [], at = (x, z) => cells.get(Math.floor(x / Q) * 99991 + Math.floor(z / Q)) || NONE;
  // roads whose surface covers this spot: f(segment, height there, distance from its middle)
  const each = (x, z, f) => { const l = at(x, z); for (let i = 0; i < l.length; i++) { const s = R[l[i]], ex = s.ex, ez = s.ez, u = clamp(((x - s.ax) * ex + (z - s.az) * ez) / s.L2, 0, 1), dx = x - s.ax - ex * u, dz = z - s.az - ez * u; if (dx * dx + dz * dz > s.far) continue; const d = Math.hypot(dx, dz); if (d < s.hw + 9) f(s, lerp(s.ah, s.bh, u), d); } };
  // the nearest road at this level to one side: sideways distance to its middle, its half width
  const beside = (x, z, h, sx, sz, reach, rail) => { let best = null; for (const t of [.3, .7]) for (const k of at(x + sx * reach * t, z + sz * reach * t)) { const s = R[k]; if (s.rail !== rail || s.rank === 1) continue; const ex = s.bx - s.ax, ez = s.bz - s.az, D = sx * ez - sz * ex; if (Math.abs(D) < 1e-4) continue; const px = s.ax - x, pz = s.az - z, v = (px * ez - pz * ex) / D, u = (px * sz - pz * sx) / D; if (v < .4 || v > reach + s.hw || u < -.02 || u > 1.02) continue; if (Math.abs(lerp(s.ah, s.bh, u) - h) > 3.4) continue; if (!best || v < best.v) best = { v, hw: s.hw, cov: s.cov, br: s.br, ow: s.ow, dx: ex, dz: ez, rank: s.rank, h: lerp(s.ah, s.bh, u) }; } return best; };
  return { each, beside };
}

// How far the walls stand from the middle at a point: less than usual where another tube runs alongside, none where the two join
export function flank(ix, q, hw, sw, rail, ow = 0) {
  return [-1, 1].map(s => { const L = Math.hypot(q.sx, q.sz) || 1, o = ix.beside(q.x, q.z, q.h, q.sx * s / L, q.sz * s / L, hw + sw + 7, rail); if (!o) return { o: hw + sw, open: false }; const gap = o.v - hw - o.hw; if (gap > 2 * sw) return { o: hw + sw, open: false }; const against = ow && o.ow && (q.tx * o.dx + q.tz * o.dz) * ow * o.ow < 0; // traffic the other way gets a wall in between even where it is tight
    if (against && gap > -2.4) return { o: o.v / 2 - .1, open: false }; return gap > .25 ? { o: hw + gap / 2 - .1, open: false } : { o: Math.max(.5, o.v / 2), open: true }; });
}

// Headroom at a point: the usual, or less where a street passes close above
export function headroom(ix, q, w, rail) { let H = rail ? RAIL_ROOF : ROOF; for (const o of [-w[0].o, -w[0].o / 2, 0, w[1].o / 2, w[1].o]) ix.each(q.x + q.sx * o, q.z + q.sz * o, (s, h, d) => { if (!s.cov && !s.rail && d < s.hw + 1.6 && h > q.h + 2.6) H = Math.min(H, h - q.h - .55); }); return Math.max(rail ? 4.2 : 2.9, H); }

const SHELL = [.30, .295, .28], PANEL = [.60, .60, .57], KERB = [.24, .24, .235], CON = [.62, .61, .58], GLOW = [3.4, 3.1, 2.5];

// One stretch of tube between two points a and b (each with x z h sx sz and w = flank())
export function tube(misc, a, b, rail, s0, walls, ix) {
  const Ha = a.H, Hb = b.H, at = (q, o, y) => [q.x + q.sx * o, q.h + y, q.z + q.sz * o], pan = rail ? .92 : Math.min(3.1, Ha - 1, Hb - 1);
  for (const e of [0, 1]) { const s = e ? 1 : -1, p = a.w[e], q = b.w[e], solid = !p.open && !q.open; if (!solid) continue;
    const P = y => at(a, s * p.o, y), R = y => at(b, s * q.o, y);
    if (ix) { // where another tunnel joins from the side, no wall across its way
      const A = P(0), B = R(0), ex = B[0] - A[0], ez = B[2] - A[2], l = Math.hypot(ex, ez) || 1; let cut = false; for (const t of [.05, .35, .65, .95]) ix.each(lerp(A[0], B[0], t), lerp(A[2], B[2], t), (o, y, d) => { if (o.rail === !!rail && o.rank !== 1 && d < o.hw - .3 && Math.abs(y - lerp(a.h, b.h, t)) < 2.2 && Math.abs((o.bx - o.ax) * ex + (o.bz - o.az) * ez) / l / (Math.hypot(o.bx - o.ax, o.bz - o.az) || 1) < .985) cut = true; }); if (cut) continue; }
    misc.quad(P(-.3), R(-.3), R(.9), P(.9), KERB); misc.quad(P(.9), R(.9), R(pan), P(pan), rail ? SHELL : PANEL); misc.quad(P(pan), R(pan), R(Hb - .8), P(Ha - .8), SHELL); misc.quad(P(Ha - .8), R(Hb - .8), at(b, s * (q.o - .8), Hb), at(a, s * (p.o - .8), Ha), SHELL);
    if (walls) walls.push([P(0)[0], P(0)[2], R(0)[0], R(0)[2], Math.min(a.h, b.h) - 1, Math.min(a.h + Ha, b.h + Hb)]);
  }
  const ea = [-1, 1].map((s, e) => s * (a.w[e].open ? a.w[e].o + .3 : a.w[e].o - .8)), eb = [-1, 1].map((s, e) => s * (b.w[e].open ? b.w[e].o + .3 : b.w[e].o - .8)), one = a.w[0].open || b.w[0].open, two = a.w[1].open || b.w[1].open;
  if (one !== (a.w[0].open && b.w[0].open)) { ea[0] = -a.w[0].o - .1; eb[0] = -b.w[0].o - .1; } if (two !== (a.w[1].open && b.w[1].open)) { ea[1] = a.w[1].o + .1; eb[1] = b.w[1].o + .1; }
  misc.quad(at(a, ea[0], Ha), at(a, ea[1], Ha), at(b, eb[1], Hb), at(b, eb[0], Hb), [.17, .17, .17]);
  if (a.bare || b.bare) { // it lies in the open: a slab on top, and walls on the outside
    const o0 = [-a.w[0].o - .35, -b.w[0].o - .35], o1 = [a.w[1].o + .35, b.w[1].o + .35], C = [.47, .46, .44]; { const F = [at(a, o0[0], Ha + .2), at(b, o0[1], Hb + .2), at(b, o1[1], Hb + .2), at(a, o1[0], Ha + .2)]; misc.quad(...F, C); misc.quad(...F.reverse(), C); } for (const e of [0, 1]) { if (a.w[e].open || b.w[e].open) continue; const u = e ? o1 : o0, F = [at(a, u[0], -.6), at(b, u[1], -.6), at(b, u[1], Hb + .2), at(a, u[0], Ha + .2)]; misc.quad(...F, C); misc.quad(...F.reverse(), C); } }
  if (rail) return; // lights: a pair of fittings on the ceiling every ten metres
  const L = b.s - a.s; for (let k = Math.ceil(s0 / 10); k * 10 < s0 + L; k++) { const t = (k * 10 - s0) / L, t2 = Math.min(1, t + 1.7 / L), w = Math.min(a.w[0].o, a.w[1].o); for (const s of w > 4 ? [-1, 1] : [0]) { const V = (u, o) => { const p = at(a, o, Ha - .07), q = at(b, o, Hb - .07); return [lerp(p[0], q[0], u), lerp(p[1], q[1], u), lerp(p[2], q[2], u)]; }, c = s * w * .5; misc.quad(V(t, c - .17), V(t, c + .17), V(t2, c + .17), V(t2, c - .17), GLOW); } }
}

// The mouth: a concrete face with the opening cut out of it, falling away to either side, that holds back the ground.
// (dx, dz) points out of the tunnel.
export function mouth(misc, ix, terr, S, q, dx, dz, rail) {
  const H = q.H, L = Math.hypot(q.sx, q.sz) || 1, ux = q.sx / L, uz = q.sz / L, [l, r] = q.w, W = q.bare ? 1.1 : 9, at = (u, y, o = 0) => [q.x + ux * u + dx * o, y, q.z + uz * u + dz * o], T = (x, z) => terr(clamp(x, 0, S), clamp(z, 0, S));
  const u0 = -l.o - (l.open ? 0 : W), u1 = r.o + (r.open ? 0 : W), n = Math.max(4, Math.ceil((u1 - u0) / .75)); let prev = null;
  for (let i = 0; i <= n; i++) {
    const u = lerp(u0, u1, i / n), e = u < 0 ? -u - l.o : u - r.o, x = q.x + ux * u, z = q.z + uz * u, own = e < 0; const near = Math.min(l.open ? 9 : u + l.o, r.open ? 9 : r.o - u); let lo = own ? q.h + H - Math.max(0, .8 - near) : q.h - 1.2, hi = q.h + H + (q.bare ? .3 : 1.5 - Math.max(0, e - 1.4) * .62), skip = false;
    ix.each(x - dx * 2.5, z - dz * 2.5, (s, h, d) => { if (s.rail !== rail && Math.abs(h - q.h) < 3) return; if (d > s.hw + (s.cov ? 1.2 : .5)) return; if (Math.abs(h - q.h) < 4 && !own && d < s.hw + (s.cov ? Math.min(1.2, 1) : .5)) { if (s.cov) lo = Math.max(lo, h + (s.rail ? RAIL_ROOF : ROOF)); else skip = true; } else if (h > q.h + 4) hi = Math.min(hi, h - .06); }); ix.each(x, z, (s, h, d) => { if (!s.cov && s.br !== 2 && h > q.h + 4 && d < s.hw + 5) hi = Math.min(hi, h + (d > s.hw + 1.2 ? .25 : -.06)); });
    const c = { u, lo, hi, ok: !skip && hi > lo + .05 };
    if (prev?.ok && c.ok) { const j = Math.abs(prev.lo - c.lo) > 1 ? Math.max(prev.lo, c.lo) : null, a = j ?? prev.lo, b = j ?? c.lo; misc.quad(at(prev.u, a), at(c.u, b), at(c.u, c.hi), at(prev.u, prev.hi), CON); misc.quad(at(prev.u, prev.hi), at(c.u, c.hi), at(c.u, c.hi, -.7), at(prev.u, prev.hi, -.7), CON); if (own) misc.quad(at(prev.u, a), at(c.u, b), at(c.u, b, -.7), at(prev.u, a, -.7), CON); if (j !== null) { const up = prev.lo > c.lo ? c : prev, U = (prev.u + c.u) / 2; misc.quad(at(U, up.lo), at(up.u, up.lo), at(up.u, j + .01), at(U, j + .01), CON); misc.quad(at(U, up.lo), at(U, up.lo, -.7), at(U, j, -.7), at(U, j), CON); } }
    prev = c;
  }
}
