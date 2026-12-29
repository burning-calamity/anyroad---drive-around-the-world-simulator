// Where map tiles meet. Each tile works out its own road levels, and in the busiest interchanges two neighbours can
// come to different answers. So a tile is told how high the roads of finished neighbours cross into it, and meets them.
const W = 7; // x, z, height, rank, bridge, half width, rail

// Road ends of finished tiles along the edges of the tile at X, Z (S metres wide), in its own coordinates
export function edgePins(tiles, X, Z, S) {
  const out = []; for (const t of tiles) { if (!t.paths || !t.pathPts || t.dead || t.far) continue; const dx = t.X - X, dz = t.Zz - Z; if (Math.abs(dx) > S * 1.01 || Math.abs(dz) > S * 1.01 || Math.hypot(dx, dz) < 1) continue;
    for (const p of t.paths) for (const e of [0, 1]) if (e ? p.e1 : p.e0) { const o = (p.o + (e ? p.n - 1 : 0)) * 3, x = t.pathPts[o] + dx, z = t.pathPts[o + 1] + dz; if (x < -4 || z < -4 || x > S + 4 || z > S + 4) continue; out.push(x, z, t.pathPts[o + 2], p.rank, p.br || 0, p.hw, p.kind === 4 ? 1 : 0); } } return new Float32Array(out);
}
const find = (pins, x, z, h, rank, br, hw, rail) => { let b = -1, bs = 9; for (let k = 0; k < pins.length; k += W) { if (pins[k + 6] !== rail) continue; const d = Math.hypot(pins[k] - x, pins[k + 1] - z); if (d > 2.6) continue; const s = d * 2 + Math.abs(pins[k + 2] - h) * .2 + (pins[k + 3] === rank ? 0 : 2.5) + (pins[k + 4] === (br || 0) ? 0 : 1.5) + (Math.abs(pins[k + 5] - hw) < .3 ? 0 : .5); if (s < bs) { bs = s; b = k; } } return b; };
// The largest step between a finished tile and its neighbours
export function worstStep(t, pins) { let m = 0; for (const p of t.paths) if (p.rank > 2 || p.kind === 4) for (const e of [0, 1]) if (e ? p.e1 : p.e0) { const o = (p.o + (e ? p.n - 1 : 0)) * 3, k = find(pins, t.pathPts[o], t.pathPts[o + 1], t.pathPts[o + 2], p.rank, p.br, p.hw, p.kind === 4 ? 1 : 0); if (k >= 0) m = Math.max(m, Math.abs(pins[k + 2] - t.pathPts[o + 2])); } return m; }

// Ease the roads of this tile to the heights their other halves already have. finish() puts junctions and neighbours level again
export function meet({ lines, nx, nz, nh, N, E, rim }, pins, finish) {
  if (!pins?.length) return 0; const goal = new Map(); for (const l of lines) for (const j of [0, l.n.length - 1]) { const i = l.n[j]; if (!rim[i] || goal.has(i)) continue; const k = find(pins, nx[i], nz[i], nh[i], l.rank, l.br, l.hw, l.kind === 4 ? 1 : 0); if (k >= 0) goal.set(i, pins[k + 2]); }
  let moved = 0; for (let round = 0; round < 3; round++) {
    const sum = new Float64Array(N), wt = new Float64Array(N), top = new Float64Array(N), src = []; for (const [i, h] of goal) { const v = h - nh[i]; if (Math.abs(v) > .015) src.push([i, v]); } if (!src.length) break; moved = Math.max(moved, ...src.map(s => Math.abs(s[1])));
    for (const [i0, v] of src) { const R = Math.min(230, Math.max(30, Math.abs(v) * 15)), best = new Map([[i0, 0]]), q = [i0]; for (let h = 0; h < q.length; h++) { const i = q[h], d = best.get(i), e = E[i]; for (let j = 0; j < e.length; j += 4) { const o = e[j], u = d + e[j + 1]; if (u < R && !(best.get(o) <= u)) { best.set(o, u); q.push(o); } } } for (const [i, d] of best) { const s = 1 - d / R, w = s * s * (3 - 2 * s); sum[i] += w * v; wt[i] += w; top[i] = Math.max(top[i], w); } }
    for (let i = 0; i < N; i++) if (wt[i] > 0 && !goal.has(i)) nh[i] += sum[i] / wt[i] * top[i]; for (const [i, h] of goal) nh[i] = h; if (round < 2) finish();
  } for (const [i, h] of goal) nh[i] = h; return moved;
}
