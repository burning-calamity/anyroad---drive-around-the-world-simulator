// Mountain detail. The elevation data gives one height every twenty metres or so, smoothed: the shape of a mountain, but
// none of its texture. This adds what is missing, without moving any peak: crests from ridged noise in a warped domain,
// ledges on the cliffs, and gullies that run down the slope wherever the slope leads. Every value depends only on the
// place on Earth and the lie of the land there, so neighbouring tiles, near or far, agree.
const T = 4096, COS = new Float32Array(T + 1), SIN = new Float32Array(T + 1); for (let i = 0; i <= T; i++) { COS[i] = Math.cos(i / T * 6.283185307); SIN[i] = Math.sin(i / T * 6.283185307); }
const GX = new Float32Array(256), GZ = new Float32Array(256); for (let i = 0; i < 256; i++) { const a = i / 256 * 6.283185307; GX[i] = Math.cos(a); GZ[i] = Math.sin(a); }
const hash = (x, z, s) => { let h = Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(s, 1442695041) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return (h ^ h >>> 16) >>> 0; };
const sstep = (a, b, v) => { v = (v - a) / (b - a); v = v < 0 ? 0 : v > 1 ? 1 : v; return v * v * (3 - 2 * v); };

// gradient noise, about -.7 to .7
function noise(x, z, s) {
  const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j, a = u * u * u * (u * (u * 6 - 15) + 10), b = v * v * v * (v * (v * 6 - 15) + 10);
  const g = (p, q, du, dv) => { const k = hash(p, q, s) & 255; return GX[k] * du + GZ[k] * dv; }, A = g(i, j, u, v), B = g(i + 1, j, u - 1, v), C = g(i, j + 1, u, v - 1), D = g(i + 1, j + 1, u - 1, v - 1);
  return A + (B - A) * a + (C + (D - C) * a - A - (B - A) * a) * b;
}
// Furrows: stripes that run at right angles to (ux, uz), from pivots scattered one to a cell so that they fork and join.
// Leaves the height (-1 to 1) in out[0] and its slope across the stripes in out[1].
const out = [0, 0];
function furrow(x, z, ux, uz, s) {
  const i = Math.floor(x), j = Math.floor(z); let c = 0, d = 0, W = 0;
  for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) {
    const h = hash(i + p, j + q, s), dx = x - i - p - .5 - ((h & 1023) / 1023 - .5) * .9, dz = z - j - q - .5 - ((h >>> 10 & 1023) / 1023 - .5) * .9, r = 1 - (dx * dx + dz * dz) * .62; if (r <= 0) continue;
    const w = r * r * r; let a = (dx * ux + dz * uz) * 1.25; a = (a - Math.floor(a)) * T | 0; c += w * COS[a]; d -= w * SIN[a]; W += w;
  }
  if (W < 1e-4) { out[0] = out[1] = 0; return; } out[0] = c / W; out[1] = d / W * 7.85;
}

// at(i, j): the plain height at grid point i, j, also a few points outside the grid. n cells of c metres; (x0, z0): the
// place on Earth of point 0, 0 in Mercator metres and k real metres to one of them. Returns what to add to each height,
// and how much of a groove (-) or a rib (+) each point is.
export function mountains(at, n, c, x0, z0, k) {
  const far = c > 24, R = far ? 1 : Math.max(2, Math.round(38 / c)), pad = R + 2, N = n + 1 + 2 * pad, B = new Float32Array(N * N), V = n + 1, add = new Float32Array(V * V), rib = new Float32Array(V * V); let lo = 1e9, hi = -1e9;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const h = B[j * N + i] = at(i - pad, j - pad); if (h < lo) lo = h; if (h > hi) hi = h; }
  if (hi - lo < 40) return { add, rib, any: false };
  const E0 = new Float32Array(N * N), M = new Float32Array(N * N), H = Float32Array.from(B), st = c / k, waves = [[610, 11], [290, 23], [137, 37], [66, 41], [31, 53], [15, 61]].filter(w => w[0] * k > c * 2.2); let any = false;
  // where it is steep enough to be a mountainside at all
  for (let j = R; j < N - R; j++) for (let i = R; i < N - R; i++) { const o = j * N + i, gx = (B[o + R] - B[o - R]) / (2 * R * c), gz = (B[o + R * N] - B[o - R * N]) / (2 * R * c), s = Math.sqrt(gx * gx + gz * gz); if ((M[o] = sstep(.16, .66, s)) > 0) any = true; }
  if (!any) return { add, rib, any };
  // the elevation data is a soft picture of the land: bring back the edge of the crests and the depth of the gullies it has blurred
  const S0 = far ? .42 : 1.15, r2 = Math.max(1, Math.round(R * .7)); for (let j = R; j < N - R; j++) for (let i = R; i < N - R; i++) { const o = j * N + i, m = M[o]; if (m <= 0) continue; const d = B[o] - (B[o - R] + B[o + R] + B[o - R * N] + B[o + R * N] + B[o - r2 - r2 * N] + B[o + r2 - r2 * N] + B[o - r2 + r2 * N] + B[o + r2 + r2 * N]) / 8, q = d * S0 * m; E0[o] = q / (1 + Math.abs(q) / 16); }
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const o = j * N + i, m = M[o]; if (m <= 0) continue; const x = x0 + (i - pad) * st, z = z0 + (j - pad) * st;
    // the domain is bent twice, so that ridges wander and branch as real ones do
    const ax = noise(x / 1250, z / 1250, 1) * 420, az = noise(x / 1250, z / 1250, 2) * 420, bx = noise((x + ax) / 330, (z + az) / 330, 3) * 120, bz = noise((x + ax) / 330, (z + az) / 330, 4) * 120, X = x + ax + bx, Z = z + az + bz; let h = 0, w = 1;
    for (const [L, s] of waves) { let r = 1 - Math.abs(noise(X / L, Z / L, s)) * 1.9; if (r < 0) r = 0; r *= r; h += (r - .42) * w * L * .07; w = Math.min(1, r * 1.35 + .12); }
    h = h * k * m + E0[o];
    if (m > .8) { const g = (Math.abs(B[o + 1] - B[o - 1]) + Math.abs(B[o + N] - B[o - N])) / (2 * c), P = 46, t = (B[o] + h + noise(x / 420, z / 420, 71) * 90 + (x * .06 + z * .035)) / P, f = t - Math.floor(t), e = f < .66 ? f * .42 : .2772 + (f - .66) * 2.1259; h += (e - f) * P * .5 * sstep(.8, 1, m) * sstep(-.2, .3, noise(x / 700, z / 700, 73)) * sstep(9, 5, g * c / P * 34); } // ledges, where the rock is layered
    H[o] = B[o] + h;
  }
  const gw = [[260, 101], [118, 103], [53, 107], [24, 109]].filter(w => w[0] * k * .8 > c * 2);
  for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
    const o = (j + pad) * N + i + pad, m = M[o]; if (m <= 0) continue; const x = x0 + i * st, z = z0 + j * st; let gx = (H[o + 2] - H[o - 2]) / (4 * c) * .5 + (B[o + R] - B[o - R]) / (2 * R * c) * .5, gz = (H[o + 2 * N] - H[o - 2 * N]) / (4 * c) * .5 + (B[o + R * N] - B[o - R * N]) / (2 * R * c) * .5, h = 0, e = 0, a = 1;
    for (const [L, s] of gw) {
      const g = Math.sqrt(gx * gx + gz * gz) + 1e-5, ux = -gz / g, uz = gx / g, S = L * k, d = S * .098 * Math.min(1, g * 1.15) * a; furrow(x / L + s * 7.3, z / L, ux, uz, s);
      const v = out[0], t = v > 0 ? v * v : -v * v * .7 + v * .3; h += t * d; e += v * a; const sl = out[1] * d / S * .8; gx += ux * sl; gz += uz * sl; a *= .55 + .45 * (v * .5 + .5); // the next, finer furrows run into the sides of these
    }
    const q = j * V + i; add[q] = H[o] - B[o] + h * m; rib[q] = Math.max(-1, Math.min(1, e * .45)) * m;
  }
  return { add, rib, any };
}
