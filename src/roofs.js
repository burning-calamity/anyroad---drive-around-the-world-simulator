// Roofs that fit the house. A real outline is rarely a rectangle: here one ridge is cut to whatever shape the walls have, and
// houses with corners get a main roof and lower wings whose slopes run into each other.
import earcut from '../vendor/earcut.js';
const clamp = (v, a, b) => v < a ? a : v > b ? b : v, lerp = (a, b, t) => a + (b - a) * t;
const inside = (P, x, y) => { let on = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > y) !== (P[j][1] > y) && x < (P[j][0] - P[i][0]) * (y - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) on = !on; return on; };
const cut = (P, f) => { const o = []; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length], a = f(p), b = f(q); if (a >= 0) o.push(p); if (a * b < 0) { const t = a / (a - b); o.push([lerp(p[0], q[0], t), lerp(p[1], q[1], t)]); } } return o; };
const local = (r, R) => { const P = []; for (let i = 0; i < r.length; i += 2) P.push([r[i] * R.ux + r[i + 1] * R.uz, -r[i] * R.uz + r[i + 1] * R.ux]); return P; };

// The body of a house and its wings: the largest rectangles that fit inside the outline, square to its main direction.
// Returns { list, cover }, cover being the share of the outline they fill
export function wings(r, R, max = 4) {
  const P = local(r, R), cuts = k => { const o = []; for (const q of P.map(p => p[k]).sort((a, b) => a - b)) if (!o.length || q - o[o.length - 1] > .8) o.push(q); else if (q === P.reduce((m, p) => Math.max(m, p[k]), -1e9)) o[o.length - 1] = q; return o; }, A = cuts(0), B = cuts(1), n = A.length - 1, m = B.length - 1; if (n < 1 || m < 1 || n > 11 || m > 11) return { list: [], cover: 0 };
  const W = n + 1, on = [], full = new Float64Array(W * (m + 1)), left = Array.from({ length: n * m }, () => true); let all = 0, done = 0; const area = (i, j) => (A[i + 1] - A[i]) * (B[j + 1] - B[j]);
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { let c = 0; for (const [u, v] of [[.5, .5], [.12, .12], [.88, .12], [.12, .88], [.88, .88]]) if (inside(P, lerp(A[i], A[i + 1], u), lerp(B[j], B[j + 1], v))) c++; const q = on[j * n + i] = c === 5; if (c > 2) all += area(i, j); full[(j + 1) * W + i + 1] = full[j * W + i + 1] + full[(j + 1) * W + i] - full[j * W + i] + (q ? 0 : 1); }
  const list = []; for (let k = 0; k < max; k++) { let best = null, bs = k ? 5 : 0; for (let j0 = 0; j0 < m; j0++) for (let j1 = j0 + 1; j1 <= m; j1++) { const h = B[j1] - B[j0]; if (h < 1.7) continue; for (let i0 = 0; i0 < n; i0++) for (let i1 = i0 + 1; i1 <= n; i1++) { const w = A[i1] - A[i0]; if (w < 1.7) continue; if (full[j1 * W + i1] - full[j0 * W + i1] - full[j1 * W + i0] + full[j0 * W + i0]) break; let g = 0; if (k) { for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) if (left[j * n + i]) g += area(i, j); if (g < 5) continue; g += w * h * .04; } else g = w * h; if (g > bs) { bs = g; best = [i0, i1, j0, j1]; } } }
    if (!best) break; const [i0, i1, j0, j1] = best; for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) if (left[j * n + i]) { left[j * n + i] = false; done += area(i, j); } const a0 = A[i0], a1 = A[i1], b0 = B[j0], b1 = B[j1]; list.push(a1 - a0 >= b1 - b0 ? { ux: R.ux, uz: R.uz, a0, a1, b0, b1, ar: (a1 - a0) * (b1 - b0) } : { ux: -R.uz, uz: R.ux, a0: b0, a1: b1, b0: -a1, b1: -a0, ar: (a1 - a0) * (b1 - b0) }); }
  return { list, cover: all ? done / all : 0 };
}

export const roofer = ({ m, tri, face }) => {
  // One ridge along R over the outline r (a wider one, E, for the eaves), cut to its shape. Walls are carried up to meet it.
  const fitted = (r, E, R, y, rise, hip, col, kind, seed, gable, gkind = 0) => {
    const { ux, uz, a0, a1, b0, b1 } = R, hw = (b1 - b0) / 2 || 1, bm = (b0 + b1) / 2, q = hip ? Math.min((a1 - a0) / 2 - .05, hw * .92) : 1e6, len = Math.hypot(hw, rise), H = (p, s) => y + rise * Math.min(1 - Math.abs(s - bm) / hw, (p - a0) / q + (hip ? 0 : 9), (a1 - p) / q + (hip ? 0 : 9)), P = local(E, R), side = d => ([p, s]) => 1 - d * (s - bm) / hw;
    const plane = (Q, gp, gs, uv) => { if (Q.length < 3) return; const f = Q.flat(), t = earcut(f), l = Math.hypot(gp, 1, gs), np = -gp / l, ns = -gs / l, o = m.count; for (const [p, s] of Q) m.v(p * ux - s * uz, H(p, s), p * uz + s * ux, np * ux - ns * uz, 1 / l, np * uz + ns * ux, { color: col, aB: [...uv(p, s), seed, kind] }); for (let i = 0; i < t.length; i += 3) { const [a, b, c] = [t[i], t[i + 1], t[i + 2]], up = (Q[b][1] - Q[a][1]) * (Q[c][0] - Q[a][0]) - (Q[b][0] - Q[a][0]) * (Q[c][1] - Q[a][1]); if (Math.abs(up) > 1e-6) up > 0 ? tri(o + a, o + b, o + c) : tri(o + a, o + c, o + b); } };
    for (const d of [1, -1]) { let Q = cut(P, v => d * (v[1] - bm)); if (hip) { const f = side(d); Q = cut(Q, v => (v[0] - a0) / q - f(v)); Q = cut(Q, v => (a1 - v[0]) / q - f(v)); } plane(Q, 0, -d * rise / hw, (p, s) => [p, (1 - Math.abs(s - bm) / hw) * len]); }
    if (hip) for (const d of [1, -1]) { const e = v => d > 0 ? (a1 - v[0]) / q : (v[0] - a0) / q; let Q = cut(P, v => side(1)(v) - e(v)); Q = cut(Q, v => side(-1)(v) - e(v)); plane(Q, -d * rise / q, 0, (p, s) => [s, e([p, s]) * len]); }
    const w = local(r, R), n = w.length, at = (p, s, h) => [p * ux - s * uz, h, p * uz + s * ux]; for (let i = 0; i < n; i++) { const a = w[i], b = w[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < .1) continue; const T = [0, 1], x = (bm - a[1]) / (b[1] - a[1]); if (x > .02 && x < .98) T.push(x); if (hip && L > 2) T.push(.25, .5, .75); T.sort((p, q) => p - q); const up = T.map(t => { const p = lerp(a[0], b[0], t), s = lerp(a[1], b[1], t); return [p, s, Math.max(y, H(p, s))]; }); if (up.every(v => v[2] < y + .04)) continue; for (let k = 1; k < up.length; k++) { const c = up[k - 1], d = up[k], pts = [at(d[0], d[1], y), at(c[0], c[1], y)]; if (c[2] > y + .01) pts.push(at(c[0], c[1], c[2])); if (d[2] > y + .01) pts.push(at(d[0], d[1], d[2])); if (pts.length > 2) face(pts, gable, gkind, seed); } }
    // the edge of the roof has a thickness
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; if (Math.hypot(b[0] - a[0], b[1] - a[1]) < .4) continue; const h0 = H(...a), h1 = H(...b); face([at(b[0], b[1], h1 - .16), at(a[0], a[1], h0 - .16), at(a[0], a[1], h0 + .015), at(b[0], b[1], h1 + .015)], [.42, .41, .39]); }
    return y + rise;
  };
  return { fitted };
};
