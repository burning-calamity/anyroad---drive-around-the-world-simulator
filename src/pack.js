// A city tile is a million corners. This puts them in as few bytes as they need (directions in eight bits, colours in sixteen) and
// sorts the triangles into squares of some five hundred metres, so that only the squares in view have to be drawn.
const N = 4, BASE = new Uint16Array(512), SHIFT = new Uint8Array(512); // N x N squares; the tables turn 32-bit numbers into 16-bit ones
for (let i = 0; i < 256; i++) { const e = i - 127, [b, s] = e < -27 ? [0, 24] : e < -14 ? [0x0400 >> (-e - 14), -e - 1] : e <= 15 ? [(e + 15) << 10, 13] : [0x7c00, e < 128 ? 24 : 13]; BASE[i] = b; BASE[i | 256] = b | 0x8000; SHIFT[i] = SHIFT[i | 256] = s; }

export function half4(a, n) { // rows of n numbers, always kept as four, the fourth being 1 if there was none
  const m = a.length / n, u = new Uint32Array(a.buffer, a.byteOffset, a.length), o = new Uint16Array(m * 4); if (n === 4) { for (let i = 0; i < u.length; i++) { const v = u[i], e = v >>> 23; o[i] = BASE[e] + ((v & 0x7fffff) >> SHIFT[e]); } return o; }
  for (let i = 0, k = 0, q = 0; i < m; i++, q += 4) { for (let j = 0; j < n; j++) { const v = u[k++], e = v >>> 23; o[q + j] = BASE[e] + ((v & 0x7fffff) >> SHIFT[e]); } o[q + 3] = 0x3c00; } return o;
}
export function dirs(a, T = Int8Array) { const m = a.length / 3, o = new T(m * 4), k = T === Int8Array ? 127 : 32767; for (let i = 0, p = 0, q = 0; i < m; i++, p += 3, q += 4) { o[q] = Math.round(a[p] * k); o[q + 1] = Math.round(a[p + 1] * k); o[q + 2] = Math.round(a[p + 2] * k); } return o; }

// P: positions, I: triangles (put in order here), S: width of the tile. homes: rows of nine that begin with where a house's
// triangles start; a house is never divided, and its row moves with it. Gives rows of nine: first, count, middle x y z, radius, top, and how many of
// the triangles are longer than 70 and than 35 centimetres: these come first, so the small ones can be left out where they would be less than a dot
export function squares(P, I, S, homes) {
  const m = I.length / 3, k = N / S, row9 = [], cell = (x, z) => { const u = x * k | 0, v = z * k | 0; return (v < 0 ? 0 : v >= N ? N - 1 : v) * N + (u < 0 ? 0 : u >= N ? N - 1 : u); }, from = new Uint32Array(N * N + 1), J = new Uint32Array(I.length);
  if (homes) {
    const n = homes.length / 9, lead = n ? homes[0] : I.length, at = new Uint8Array(n), end = i => i + 1 < n ? homes[i * 9 + 9] : I.length; for (let i = 0; i < n; i++) { const a = homes[i * 9], b = end(i); at[i] = b > a ? cell(P[I[a] * 3], P[I[a] * 3 + 2]) : i ? at[i - 1] : 0; from[at[i] + 1] += b - a; } from[1] += lead; // whatever comes before the first house goes with the first square
    for (let c = 0; c < N * N; c++) from[c + 1] += from[c]; const to = from.slice(), H = new Float32Array(homes.length), row = new Uint32Array(N * N + 1); for (let i = 0; i < n; i++) row[at[i] + 1]++; for (let c = 0; c < N * N; c++) row[c + 1] += row[c]; J.set(I.subarray(0, lead)); to[0] += lead;
    for (let i = 0; i < n; i++) { const a = homes[i * 9], b = end(i), c = at[i], r = row[c]++ * 9; J.set(I.subarray(a, b), to[c]); H.set(homes.subarray(i * 9, i * 9 + 9), r); H[r] = to[c]; to[c] += b - a; } homes.set(H);
  } else {
    const at = new Uint8Array(m), part = new Uint32Array(N * N * 3 + 1), d = (a, b) => (P[a] - P[b]) ** 2 + (P[a + 1] - P[b + 1]) ** 2 + (P[a + 2] - P[b + 2]) ** 2; for (let t = 0, i = 0; t < m; t++, i += 3) { const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3, l = Math.max(d(a, b), d(b, c), d(c, a)); part[(at[t] = cell((P[a] + P[b] + P[c]) / 3, (P[a + 2] + P[b + 2] + P[c + 2]) / 3) * 3 + (l > .49 ? 0 : l > .1225 ? 1 : 2)) + 1] += 3; }
    for (let c = 0; c < N * N * 3; c++) part[c + 1] += part[c]; for (let c = 0; c <= N * N; c++) from[c] = part[c * 3]; for (let c = 0; c < N * N; c++) row9.push(part[c * 3 + 1] - from[c], part[c * 3 + 2] - from[c]); const to = part; for (let t = 0, i = 0; t < m; t++, i += 3) { const q = to[at[t]]; J[q] = I[i]; J[q + 1] = I[i + 1]; J[q + 2] = I[i + 2]; to[at[t]] = q + 3; }
  }
  I.set(J); const out = []; for (let c = 0; c < N * N; c++) { const a = from[c], b = from[c + 1]; if (b <= a) continue; let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9; for (let i = a; i < b; i++) { const v = J[i] * 3, x = P[v], y = P[v + 1], z = P[v + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; } out.push(a, b - a, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + .1, y1, row9[c * 2] ?? b - a, row9[c * 2 + 1] ?? b - a); }
  return new Float64Array(out);
}
