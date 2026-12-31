// Extreme autodrive. No lanes, no lights, no limits: it wants to be at the other end as soon as the car can manage.
//
// Many times a second it lays a grid over the road ahead, the wrong side included, works out where every other car will
// be by the time we get to each bit of it, and searches for a line through the gaps. It tries flat out first, then
// steady, then braking, and takes the fastest that fits. The line is then pulled smooth, which cuts the corners too.
// It never aims at people: they and trains are the only things it always leaves room for.
import { clamp, lerp } from './geo.js';
import { Across } from './across.js';

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const TOP = { 8: 84, 7: 70, 6: 50, 5: 45, 4: 38, 3: 29, 2: 15, 1: 10 }; // as fast as the sight lines on each kind of road allow, m/s
const TRY = [99, 0, -4.5, -9.5], EASY = [99, 0, -2.5, -6.5], CREEP = [99, 1.3, 0, -4.5], CELL = .55, N = 30; // accelerations to consider, sideways step of the grid, points ahead

// The middle of the road d metres on: position, direction, half width
function centre(A, d, h, yaw) {
  const L = A.l; let c, q; if (A.contra) { c = { ...A.contra }; if (!L.advance(c, d, 'main', 2)) return null; const m = L.at(c); return { x: m.x, z: m.z, h: m.h, dx: m.dx, dz: m.dz, hw: c.p.hw, ow: c.p.ow, rank: c.p.rank, br: c.p.br, p: c.p, anti: c.p.ow === -c.dir }; } // on the wrong half: go by the road under the wheels
  if (A.route && A.xz) {
    q = A.point(A.s + d); c = L.locate(q.x, q.z, h, Math.atan2(q.dx, q.dz), 7, true); const m = c && L.at(c), al = m ? m.dx * q.dx + m.dz * q.dz : 0;
    if (!c || Math.hypot(m.x - q.x, m.z - q.z) > c.p.hw + 6) return { x: q.x, z: q.z, h, dx: q.dx, dz: q.dz, hw: 3, ow: 1, rank: 3 };
    const s = al < 0 ? -1 : 1; return { x: m.x, z: m.z, h: m.h, dx: m.dx * s, dz: m.dz * s, hw: c.p.hw, ow: c.p.ow, rank: c.p.rank, br: c.p.br, p: c.p };
  }
  if (!A.cur) return null; c = { ...A.cur }; if (!L.advance(c, d, 'main', 2)) return null; const m = L.at(c); return { x: m.x, z: m.z, h: m.h, dx: m.dx, dz: m.dz, hw: c.p.hw, ow: c.p.ow, rank: c.p.rank, br: c.p.br, p: c.p };
}
const right = (c, x, z) => -(x - c.x) * c.dz + (z - c.z) * c.dx;
const along = A => A.route && !A.contra ? A.s : A.odo;
function walled(W, x, z, h, r) { // a wall, fence or parked car within r of this spot?
  const t = W.tileAt(x, z); if (!t?.wallGrid) return false; const lx = x - t.X, lz = z - t.Zz, [a, b] = W.nearCells(t, t.wallGrid, lx, lz), w = t.walls;
  for (let k = a; k < b; k++) { const i = t.wallGrid.list[k] * 6; if (w[i + 4] > h + 1.5 || w[i + 5] < h + .3) continue; const ex = w[i + 2] - w[i], ez = w[i + 3] - w[i + 1], u = clamp(((lx - w[i]) * ex + (lz - w[i + 1]) * ez) / (ex * ex + ez * ez || 1), 0, 1); if (Math.hypot(lx - w[i] - ex * u, lz - w[i + 1] - ez * u) < r) return true; } return false;
}

function plan(A, R, car, yaw, sp, world) {
  const s = car.s, W = s.W || .93, px = car.pos.x, pz = car.pos.z, far = s.power > 1e6 ? 1.14 : 1, topOf = r => (TOP[r] || 25) * (r > 6 ? far : 1), ds = clamp(sp * .21, 3.4, 9.5 * far), S = []; let h = A.h, end = Infinity;
  for (let k = 0; k < N; k++) { const c = centre(A, k * ds, h, yaw); if (!c) { end = k * ds; break; } h = c.h; c.d = k * ds; S.push(c); } if (S.length < 4) return false; const n = S.length;
  const l0 = right(S[0], px, pz), fx = Math.sin(yaw), fz = Math.cos(yaw), dry = 1 - .3 * (car.slick || 0), grip = Math.min(9.4, s.mu * 7.3) * dry * (s.H > 1.8 ? .72 : 1) * (A.gentle ? .42 : 1), brake = (A.gentle ? 5.5 : 8.6) * dry * Math.min(1, s.brake);
  // how wide the road is for us, and how fast it can be taken
  const lim = S.map((c, k) => Math.max(.3, c.hw - W - .06 - Math.min(.75, Math.max(0, sp - 25) * .012)) + (R.jam > .8 && !c.br && k < 14 ? Math.min(2.3, k * .5) : 0)), cap = new Float64Array(n).fill(1e3);
  const soft = A.gentle, Ax = A.contra ? A.otherSide ||= new Across(A, true) : A.across, base = along(A), exit = A.route ? A.next()?.d ?? 1e9 : 1e9; Ax.scout(base, soft ? 320 : 1150, (d, h2) => centre(A, d, h2 ?? A.h, yaw), 6);
  let use = soft || A.over; if (!use && !A.stay && !(R.rest > 0) && S[0].ow && S[0].rank > 4 && (!A.route || (exit > 500 + sp * 12 && A.left > 1200))) { const g = Ax.next(base, 5); if (g < n * ds) use = Ax.next(base, g + 110) < 1150; }
  const strip = [], span = S.map((c, k) => { const H = [-lim[k], lim[k]], f = use ? Ax.see(base + k * ds, c) : null; if (!f) { strip.push(null); return [H]; } const e = Math.max(.3, f.hw - W - .4), O = [f.o - e, f.o + e]; strip.push([f.o, f.hw]); return Ax.open(base + k * ds) || (O[0] < H[1] && O[1] > H[0]) ? [[Math.min(H[0], O[0]), Math.max(H[1], O[1])]] : [H, O]; });
  const inside = (k, l) => { for (const q of span[k]) if (l >= q[0] && l <= q[1]) return q; return null; }, other = (k, l) => strip[k] !== null && Math.abs(l - strip[k][0]) < strip[k][1] && Math.abs(l) > S[k].hw, wrong = (k, l) => S[k].anti ? !other(k, l) : other(k, l);
  const lost = S.map((c, k) => { if (k > 6 || inside(k, l0)) return null; let e = 0, bd = 1e9; for (const q of span[k]) for (const v of q) if (Math.abs(v - l0) < bd) { bd = Math.abs(v - l0); e = v; } const far = l0 + Math.sign(e - l0) * Math.min(bd, k * .6); return [Math.min(e, far), Math.max(e, far)]; }); // the way back from wherever we have strayed to
  for (let k = 0; k < n; k++) cap[k] = soft ? Math.min(A.over ? 20 : 26, (topOf(S[k].rank)) * .5) : A.over ? Math.min(66, topOf(S[k].rank)) : topOf(S[k].rank); for (let k = 1; k < n - 1; k++) { const a = S[k - 1], b = S[k], c = S[k + 1], t = Math.abs(wrap(Math.atan2(c.dx, c.dz) - Math.atan2(a.dx, a.dz))) / (2 * ds) * .72; if (t > .002) cap[k] = Math.min(cap[k], Math.max(5, Math.sqrt(grip / t))); void b; }
  if (R.cap && R.d0 !== undefined) for (let k = 1; k < n; k++) { const i = Math.round((k * ds + A.odo - R.d0) / R.ds); if (R.cap[i] !== undefined) cap[k] = Math.min(Math.max(cap[k], R.cap[i]), R.cap[i] * 1.12); } // last time's line knows better how tight it really is
  for (let k = n - 2; k >= 0; k--) cap[k] = Math.min(cap[k], Math.sqrt(cap[k + 1] ** 2 + 2 * brake * ds));

  // everyone else, as they will move: along the road, or straight across it
  const obs = []; const add = (x, z, y, v, yw, L, Wd, m, solid) => {
    let j = -1, bd = 1e9; for (let k = 0; k < n; k++) { const d = (S[k].x - x) ** 2 + (S[k].z - z) ** 2; if (d < bd) { bd = d; j = k; } } if (Math.sqrt(bd) > 14 + v * 4 + (use ? 16 : 0)) return; const c = S[j], st = strip[j]; if (Math.abs(y - c.h) > 3.2) return;
    const ux = Math.sin(yw), uz = Math.cos(yw), cs = ux * c.dx + uz * c.dz, a = (x - c.x) * c.dx + (z - c.z) * c.dz, lat = right(c, x, z), along = Math.abs(cs) > .82 && (Math.abs(lat) < c.hw + 2.6 || st !== null && Math.abs(lat - st[0]) < st[1] + 2.6); if (along && c.d + a < -L - s.L - 1 && v * cs < sp + 1) return; // behind us, and staying there
    let vl = along ? v * (uz * c.dx - ux * c.dz) : 0; if (Math.abs(vl) < .35) vl = 0; vl = clamp(vl, -3, 3); // changing lanes, or joining from a slip road
    obs.push({ vl, along, s: c.d + a, lat, v: along ? v * cs : v, x, z, ux, uz, L: along ? L : L * Math.abs(cs) + Wd * Math.sqrt(1 - cs * cs), W: along ? Wd : Wd * Math.abs(cs) + L * Math.sqrt(1 - cs * cs), m, solid });
  };
  for (const c of world.cars) if (Math.abs(c.x - px) < 330 && Math.abs(c.z - pz) < 330) add(c.x, c.z, c.h, c.loose ? 0 : c.v, c.yaw, c.L || 2.2, c.W || .9, 0, 0);
  for (const [x, z, y] of world.cross) add(x, z, y, 0, yaw, .5, .5, 1.1, 0); for (const [x, z, y] of world.haz) { const c = S.find(c => Math.hypot(c.x - x, c.z - z) < ds + 3 && Math.abs(c.h - y) < 3); if (c) add(x, z, y, 0, yaw, 4, 60, 0, 1); }

  let lMin = l0, lMax = l0; for (const q of span) for (const [a, b] of q) { lMin = Math.min(lMin, a); lMax = Math.max(lMax, b); } const I = Math.ceil(-Math.min(0, lMin) / CELL) + 1, M = I + Math.ceil(Math.max(0, lMax) / CELL) + 2, i0 = clamp(Math.round(l0 / CELL) + I, 0, M - 1), aMax = Math.min(7, s.force / s.mass * .85), side = A.l.left ? -1 : 1, wheel = car.easy || car.aid ? 1 : .8; let best = null;
  const shut = []; if (R.jam > .8) for (let k = 0; k < Math.min(n, 14); k++) { const c = S[k], set = shut[k] = new Set(); for (let i = 0; i < M; i++) { const l = (i - I) * CELL; if (Math.abs(l) > c.hw - W - .3 && walled(A.w, c.x - c.dz * l, c.z + c.dx * l, c.h, W + .25)) set.add(i); } }
  for (const acc of sp < 4 ? CREEP : soft ? EASY : TRY) {
    let v = sp, t = 0; const cost = [new Float64Array(M).fill(Infinity)], from = [null], bars = [[]], T = [0]; cost[0][i0] = 0; let k = 1, ok = true;
    for (; k < n; k++) {
      const a = acc === 99 ? Math.min(soft ? 2.4 : aMax, s.power / s.mass / Math.max(8, v) * .8) : acc, v1 = Math.min(Math.sqrt(Math.max(0, v * v + 2 * a * ds)), Math.max(cap[k], Math.sqrt(Math.max(0, v * v - 2 * 10.5 * ds)))); if (v1 < .4 && acc < 0) break; const dt = ds / Math.max(.6, (v + v1) / 2); t += dt; v = v1; T.push(t); if (t > 5.2) { bars.push([]); }
      const bar = [], c = S[k]; if (t <= 5.2) for (const o of obs) { let lat = o.lat + o.vl * Math.min(t, 2.4); if (o.along) { if (Math.abs(o.s + o.v * t - c.d) > o.L + s.L + .5 + ds * .5 + Math.abs(o.v) * .04 * Math.min(t, 3)) continue; if (o.v < -1 && o.s + o.v * t < -4) continue; } else { const x = o.x + o.ux * o.v * t, z = o.z + o.uz * o.v * t; if (Math.abs((x - c.x) * c.dx + (z - c.z) * c.dz) > o.L + s.L + .5 + ds * .5 + o.v * .12 * Math.min(t, 3)) continue; lat = right(c, x, z); } const m = o.W + W + (soft ? .5 : S[0].rank < 7 ? .55 : .2) + v * .0045 + o.m + (o.along ? 0 : o.v * .1 * Math.min(t, 2)); bar.push([lat - m - (o.vl < 0 ? .25 : 0), lat + m + (o.vl > 0 ? .25 : 0), o]); } if (t <= 5.2) bars.push(bar);
      const cur = new Float64Array(M).fill(Infinity), bk = new Int16Array(M).fill(-1), pv = cost[k - 1], reach = Math.max(1, Math.floor(Math.min(clamp(1.6 + v * .16, 1.6, 6.4) * dt, ds * .5) * wheel / CELL)), ls = lost[k]; let any = false;
      for (let i = 0; i < M; i++) { const l = (i - I) * CELL; if (!(inside(k, l) || ls && l >= ls[0] - .3 && l <= ls[1] + .3) || shut[k]?.has(i)) continue; let e = 0, hit = false; for (const b of bar) { if (l > b[0] && l < b[1]) { hit = true; break; } const g = l <= b[0] ? b[0] - l : l - b[1]; if (g < .5) e += (.5 - g) * .9; } if (hit) continue; if (!c.ow && l * side < W * .6) e += .1; if (use && (c.anti || Math.abs(l) > lim[k])) e += wrong(k, l) ? .3 + Math.min(1.2, (R.wrong || 0) * .06) + (soft ? .25 + (strip[k] ? Math.abs(l - strip[k][0]) * .015 : 0) : 0) : other(k, l) ? 0 : .3; const was = R.at?.(c.d + A.odo); if (was !== undefined) e += Math.min(1.5, Math.abs(l - was)) * .07;
        let m = Infinity, w = -1; for (let j = Math.max(0, i - reach); j <= Math.min(M - 1, i + reach); j++) { const q = pv[j] + Math.abs(i - j) * CELL * .2; if (q < m) { m = q; w = j; } } if (w >= 0 && m < Infinity) { cur[i] = m + e; bk[i] = w; any = true; } }
      if (!any) { ok = false; bars.length = k; break; } cost.push(cur); from.push(bk);
    }
    const last = cost.length - 1; let e = Infinity, end = -1; for (let i = 0; i < M; i++) if (cost[last][i] < e) { e = cost[last][i]; end = i; } if (end < 0) continue; const over = ok && !!use && wrong(last, (end - I) * CELL); if (best?.over ? ok && !over : ok || !best || last > best.last + 1 || (acc < -5 && last >= best.last)) best = { acc, ok, last, end, from, bars, T, over }; if (ok && !(over && (R.wrong || 0) > 9 && acc > -5)) break; // been on the wrong side long enough: rather slow down and get back
  }
  if (!best || best.last < 1) { R.blocked = true; R.acc = -9.5; if (!R.P) return false; return true; }
  // read the line back, then smooth it inside the gap it goes through
  const m = best.last + 1, l = new Float64Array(m), lo = new Float64Array(m), hi = new Float64Array(m); for (let k = m - 1, i = best.end; k >= 0; k--) { l[k] = (i - I) * CELL; if (k) i = best.from[k][i]; } l[0] = l0;
  for (let k = 1; k < m; k++) { let q = inside(k, l[k]); if (!q) { q = span[k][0]; for (const v of span[k]) if (Math.min(Math.abs(v[0] - l[k]), Math.abs(v[1] - l[k])) < Math.min(Math.abs(q[0] - l[k]), Math.abs(q[1] - l[k]))) q = v; } lo[k] = Math.min(q[0], l[k]); hi[k] = Math.max(q[1], l[k]); for (const [a, b] of best.bars[k] || []) if (l[k] >= b) lo[k] = Math.max(lo[k], b); else if (l[k] <= a) hi[k] = Math.min(hi[k], a); const x = px + fx * k * ds, z = pz + fz * k * ds, d = right(S[k], x, z), dev = .5 * 11 * (k * ds / Math.max(3, sp)) ** 2 + .05; if (k < 7) { lo[k] = Math.max(lo[k], d - dev); hi[k] = Math.min(hi[k], d + dev); if (lo[k] > hi[k]) lo[k] = hi[k] = clamp(l[k], d - dev, d + dev); } l[k] = clamp(l[k], lo[k], hi[k]); }
  const X = new Float64Array(m), Z = new Float64Array(m), put = k => { X[k] = S[k].x - S[k].dz * l[k]; Z[k] = S[k].z + S[k].dx * l[k]; }; for (let k = 0; k < m; k++) put(k);
  const go = (k, x, z, w) => { const c = S[k]; l[k] = clamp(l[k] + (right(c, x, z) - l[k]) * w, lo[k], hi[k]); put(k); };
  for (let it = 0; it < 14; it++) for (let k = 1; k < m - 1; k++) go(k, (X[k - 1] + X[k + 1]) / 2, (Z[k - 1] + Z[k + 1]) / 2, .8);
  for (let it = 0; it < 46; it++) for (let q = 1; q < m - 1; q++) { const k = it & 1 ? m - 1 - q : q, a = k > 1 ? k - 2 : -1, x0 = a < 0 ? px - fx * ds : X[a], z0 = a < 0 ? pz - fz * ds : Z[a], b = k < m - 2; go(k, b ? (-x0 + 4 * X[k - 1] + 4 * X[k + 1] - X[k + 2]) / 6 : (-x0 + 2 * X[k - 1] + X[k + 1] * 1) / 2 * .5 + (X[k - 1] + X[k + 1]) / 4, b ? (-z0 + 4 * Z[k - 1] + 4 * Z[k + 1] - Z[k + 2]) / 6 : (-z0 + 2 * Z[k - 1] + Z[k + 1] * 1) / 2 * .5 + (Z[k - 1] + Z[k + 1]) / 4, .85); }
  // how fast that line can be driven
  const P = [], turn = new Float64Array(m); for (let k = 0; k < m; k++) { const a = Math.max(0, k - 1), b = Math.min(m - 1, k + 1); P.push({ x: X[k], z: Z[k], h: S[k].h, d: k * ds, a: Math.atan2(X[b] - X[a], Z[b] - Z[a]) }); } P[0].a = m > 1 ? Math.atan2(X[1] - X[0], Z[1] - Z[0]) : yaw;
  for (let k = 1; k < m - 1; k++) { const a = Math.atan2(X[k] - X[k - 1], Z[k] - Z[k - 1]), b = Math.atan2(X[k + 1] - X[k], Z[k + 1] - Z[k]); turn[k] = wrap(b - a) / Math.max(1, (Math.hypot(X[k + 1] - X[k], Z[k + 1] - Z[k]) + Math.hypot(X[k] - X[k - 1], Z[k] - Z[k - 1])) / 2); } turn[0] = turn[1]; if (m > 2) turn[m - 1] = turn[m - 2];
  const c2 = []; for (let k = 0; k < m; k++) { const t = Math.max(Math.abs(turn[k]) * .85, (Math.abs(turn[Math.max(0, k - 1)]) + 2 * Math.abs(turn[k]) + Math.abs(turn[Math.min(m - 1, k + 1)])) / 4); let v = Math.min(soft ? cap[k] : A.over ? Math.min(66, topOf(S[k].rank)) : topOf(S[k].rank), t > .0015 ? Math.max(4.2, Math.sqrt(grip / t)) : 1e3); if (k && k < m - 1) { const g = (S[k].h - S[k - 1].h) / ds - (S[k + 1].h - S[k].h) / ds; if (g / ds > .003) v = Math.min(v, Math.max(9, Math.sqrt(8.4 * ds / g))); } P[k].k = turn[k]; c2.push(v); }
  let v = 1e3, need = 0; for (let k = 0; k < m; k++) { const d = Math.max(.5, k * ds - 1 - sp * .06); v = Math.min(v, Math.sqrt(c2[k] ** 2 + 2 * brake * .92 * d)); need = Math.max(need, (sp * sp - c2[k] ** 2) / (2 * Math.max(1.5, d))); }
  Object.assign(R, { P, ds, d0: A.odo, cap: c2, v, need, acc: best.ok ? best.acc : -9.5, blocked: !best.ok, end, at: d => { const i = (d - R.d0) / ds; if (i < 0 || i > m - 1) return; const k = Math.min(m - 2, i | 0); return lerp(l[k], l[k + 1], i - k); } }); return true;
}

// One frame of driving. Returns an event name like the careful driver does, or null.
export function race(A, dt, car, inp, world, yaw, sp) {
  const R = A.rush ||= { beat: 0, miss: 0, seen: new Map(), jam: 0, t: 0, top: 0 }; R.t += dt; const soft = A.gentle; if (A.over) { R.wrong = (R.wrong || 0) + dt; R.far = (R.far || 0) + sp * dt; if (!R.was) { R.was = true; R.trips = (R.trips || 0) + 1; } } else if (R.was) { R.was = false; R.wrong = 0; R.rest = 5; } R.rest = Math.max(0, (R.rest || 0) - dt); R.top = Math.max(R.top, sp); inp.hand = inp.boost = false; inp.throttle = inp.brake = 0; A.blink = 0;
  if (!R.P || ++R.beat % 2 === 0) {
    if (plan(A, R, car, yaw, sp, world)) R.lost = 0; else if (!A.route && !A.cur && !A.contra) return 'noroad'; else if (!R.P) return A.route ? 'stuck' : 'roadend'; else if ((R.lost = (R.lost || 0) + dt * 2) > .25) { // the road has run out: stop, then turn round
      inp.wheel = A.wheel ?? 0; if (sp > 1.2) { inp.brake = 1; return null; } R.lost = 0; R.P = null; if (A.route) return 'stuck'; if (car.s.L > 3.2) return 'roadend'; A.uturn = { to: yaw + Math.PI, go: 1, t: 0, all: 0 }; return null; } }
  const P = R.P, n = P.length; let run = clamp(A.odo - R.d0, 0, R.ds * (n - 1)); const at = d => { const i = clamp(d / R.ds, 0, n - 1.001), k = i | 0, u = i - k, a = P[k], b = P[k + 1]; return { x: lerp(a.x, b.x, u), z: lerp(a.z, b.z, u), a: a.a + wrap(b.a - a.a) * u, k: lerp(a.k || 0, b.k || 0, u) }; };
  const fx = Math.sin(yaw), fz = Math.cos(yaw), q = at(run), f = at(run + .8 + sp * .13), dx = Math.sin(q.a), dz = Math.cos(q.a), off = -(car.pos.x - q.x) * dz + (car.pos.z - q.z) * dx, turn = wrap(q.a - yaw); A.pts = P; A.end = R.end;
  if (Math.abs(turn) > 1.7 && sp < 7) { A.uturn = { to: q.a, go: 1, t: 0, all: 0 }; R.P = null; return null; }
  // steering: the bend of the line, plus whatever it takes to get back on it
  const most = Math.atan(2 * car.s.base * 13.2 / Math.max(1, sp * sp)) + .015, want = clamp(Math.atan(2 * car.s.base * f.k) + turn * .95 + Math.atan(2.1 * off / (sp + 3)), -Math.min(.58, most), Math.min(.58, most)); A.wheel = (A.wheel ?? want) + clamp(want - (A.wheel ?? want), -5 * dt, 5 * dt); inp.wheel = A.wheel;
  // pedals: all or nothing, more or less
  let v = R.v; if (R.acc === 0) v = Math.min(v, sp + .2); else if (R.acc === 1.3) v = Math.min(v, sp + .8); else if (R.acc < 0) v = Math.min(v, sp + R.acc * .4); if (R.blocked && sp < 2.5) v = 0; if (A.route) v = Math.min(v, Math.sqrt(2 * 6.5 * Math.max(.2, A.left - 5))); if (R.end < 1e8) v = Math.min(v, Math.sqrt(2 * 6 * Math.max(0, R.end - 8))); if (Math.abs(turn) > .5) v = Math.min(v, 9); if (inp.stop > .3) v = Math.min(v, sp * .5); if (A.route && A.back2 && !A.back2.done) v = Math.min(v, 3 + Math.sqrt(2 * 6 * Math.max(0, A.back2.s - A.s - 6)));
  if ((R.need || 0) > 6.4) v = Math.min(v, sp - 1);
  if (v > sp + .25) { inp.throttle = clamp((v - sp) / 2.5 + .35, 0, soft ? .5 : 1); inp.boost = !soft && v > sp + 5 && sp > 9 && car.boost > (R.hot ? .02 : .5) && Math.abs(f.k) * sp * sp < 5; R.hot = inp.boost; } else if (sp > v + .3) inp.brake = clamp(Math.max((sp - v) / 2.4, R.acc < -5 ? .85 : R.acc < 0 ? .4 : 0, (R.need || 0) / 11), .12, 1); else inp.throttle = .28; if (v < .6 && sp < 1.2) { inp.throttle = 0; inp.hand = true; } A.v = v;
  // close shaves, each car counted once
  for (const c of world.cars) { const x = c.x - car.pos.x, z = c.z - car.pos.z; if (x > 9 || x < -9 || z > 9 || z < -9 || Math.abs(c.h - A.h) > 2.5) continue; const a = x * fx + z * fz, b = Math.abs(-x * fz + z * fx), cs = Math.sin(c.yaw) * fx + Math.cos(c.yaw) * fz, rel = Math.abs(sp - (c.loose ? 0 : c.v) * cs); if (Math.abs(a) < car.s.L + (c.L || 2.2) * Math.abs(cs) + .4 && !soft && b - (c.W || .9) * Math.abs(cs) - (c.L || 2.2) * Math.sqrt(Math.max(0, 1 - cs * cs)) - car.s.W < .95 && rel > 5 && !R.seen.has(c)) { R.seen.set(c, R.t); R.miss++; R.last = R.t; } } if (R.seen.size > 60) for (const [c, t] of R.seen) if (R.t - t > 8) R.seen.delete(c);
  A.say = soft ? A.over ? 'On the other side. Crossing back at the next gap' : 'Back on our side' : A.over ? 'Wrong side!' : R.blocked && sp > 3 ? 'No gap. Braking!' : R.t - (R.last ?? -9) < 1.1 ? 'Close one' : ''; A.lead = 1e9; A.why = { say: A.say, lead: 1e9, end: R.end };
  R.jam = (R.blocked && sp < 2.5) || (R.acc === 0 && sp < 1) ? R.jam + dt : Math.max(0, R.jam - dt * (sp > 6 ? 1 : .15)); A.stuck = v > 2.5 && sp < .6 ? A.stuck + dt : 0; A.astray = car.grounded && car.offroad > 2 && !(R.jam > .5) ? (A.astray || 0) + dt : 0; if (A.stuck > 3 || A.astray > 3) { A.stuck = A.astray = 0; R.P = null; return 'stuck'; }
  if (R.jam > 5) { let b = null, bd = 16; for (const c of world.cars) { const x = c.x - car.pos.x, z = c.z - car.pos.z, d = Math.hypot(x, z); if (x * fx + z * fz > 0 && d < bd) { bd = d; b = c; } } if (b) b.gone = true; R.jam = 1.5; } // boxed in on every side
  if (sp < 1.5 && R.end < 11) { const c = centre(A, 0, A.h, yaw); if (car.s.L > 3.2 || !c || c.ow) return 'roadend'; A.uturn = { to: yaw + Math.PI, go: 1, t: 0, all: 0 }; R.P = null; } return null;
}
