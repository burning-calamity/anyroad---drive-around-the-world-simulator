// Trains, metros and trams running on the mapped tracks. The leading axle follows the track; every carriage is then
// placed by two points further back along the line it has already covered, so long trains bend properly through curves.
import * as THREE from 'three';
import { Lanes } from './lanes.js';
import { STOCK, stockMaterial } from './trainmesh.js';

const many = (k, n) => Array(Math.max(0, n)).fill(k), any = l => l[Math.random() * l.length | 0], between = (a, b) => a + (Math.random() * (b - a + 1) | 0);
const RED = ['#c4262e', '#1f6fb2', '#1d8a4e', '#e08a1e', '#7a3b8f'], FAST = ['#1d4fa0', '#0f3d7a', '#b3202a', '#2a2f36'], GOODS = ['#b5391f', '#2d5d8c', '#c79a2b', '#3f6f4b', '#8c8f92', '#6b3a2a'];
export const KINDS = { // make-up of the train, cruising speed (m/s), colours, wagons painted one by one?
  bullet: [() => ['bhead', ...many('bmid', between(4, 7)), 'bhead'], 72, FAST], meteor: [() => ['ihead', ...many('imid', between(4, 7)), 'ihead'], 62, ['#c8161d', '#1d4fa0', '#d9541e', '#0c5f4a']],
  local: [() => ['head', ...many('mid', between(1, 5)), 'head'], 29, RED], double: [() => ['dhead', ...many('dmid', between(2, 5)), 'dhead'], 33, ['#c4262e', '#1f5fa8', '#1d8a4e', '#e0a21a']],
  intercity: [() => ['loco', ...many('imid', between(4, 8))], 38, ['#b3202a', '#1f5fa8', '#1d6d54', '#3a3f45']], railcar: [() => many('rail', between(1, 2)), 25, ['#c4262e', '#e0a21a', '#1d6d54', '#2d5d8c']],
  silver: [() => ['diesel', ...many('silver', between(4, 8))], 33, ['#1f4f8a', '#2a5d86', '#7a2430']], steam: [() => ['steam', 'tender', ...many('coach', between(4, 6))], 21, ['#6b1f22', '#1c4a34', '#1f3557']],
  freight: [() => { const t = any([['box', 'tank', 'cont', 'cont', 'hopper', 'timber'], ['cont'], ['tank'], ['hopper'], ['auto']]); return ['loco', ...Array.from({ length: between(8, 13) }, () => any(t))]; }, 20, GOODS, 1],
  haul: [() => { const t = any([['stack'], ['hopper'], ['box', 'tank', 'hopper', 'auto', 'timber'], ['auto'], ['tank']]); return ['diesel', 'diesel', ...Array.from({ length: between(10, 15) }, () => any(t))]; }, 18, GOODS, 1],
  metro: [() => ['mhead', ...many('mmid', between(2, 5)), 'mhead'], 18, ['#1f6fb2', '#c4262e', '#1d8a4e', '#e0a21a']],
  tram: [() => ['thead', 'tmid', 'thead'], 11, ['#c4262e', '#1d6d54', '#e0a21a', '#1f5fa8']], lightrail: [() => ['lhead', 'lmid', 'lmid', 'lhead'], 13, ['#c4262e', '#1d6d54', '#1f5fa8', '#7a3b8f']], oldtram: [() => ['oldtram'], 9, ['#e0a21a', '#1d6d54', '#a3242b']],
};
const LINES = { jp: { bullet: 3, local: 6, freight: 1, railcar: .5 }, eu: { meteor: 2, local: 3, double: 1.6, intercity: 1.5, freight: 1.8, railcar: .7, steam: .3 }, us: { silver: 3, haul: 5, double: 1.5, steam: .25 }, cn: { bullet: 4, local: 3, freight: 3 }, au: { double: 4, local: 2, haul: 2 }, any: { local: 4, intercity: 3, freight: 3, railcar: 1 } };
const region = (la, lo) => la > 30 && la < 45.7 && lo > 129.3 && lo < 146 ? 'jp' : la > 34 && la < 71 && lo > -11 && lo < 40 ? 'eu' : la > 14 && la < 72 && lo > -170 && lo < -52 ? 'us' : la > 18 && la < 54 && lo > 73 && lo < 135 ? 'cn' : la > -48 && la < -10 && lo > 110 && lo < 180 ? 'au' : 'any';
const draw = w => { let s = 0; for (const k in w) s += w[k]; s *= Math.random(); for (const k in w) if ((s -= w[k]) <= 0) return k; return Object.keys(w)[0]; };
const MAX = 64, GAP = .5, TURNS = /head$|^rail$|^oldtram$/; // these face outwards at the back of a train

export class Trains {
  constructor(scene, world) { this.w = world; this.scene = scene; this.l = new Lanes(world, true); this.list = []; this.on = true; this.t = 0; this.beat = 0; this.haz = []; this.me = null; this.mat = stockMaterial(); this.im = {}; this.puff = null; }
  mesh(k) { return this.im[k] ||= (() => { const m = new THREE.InstancedMesh(STOCK[k][1](), this.mat, MAX); m.count = 0; m.frustumCulled = false; m.userData.cave = true; m.castShadow = m.receiveShadow = true; m.setColorAt(0, new THREE.Color(1, 1, 1)); this.scene.add(m); return m; })(); }
  setOrigin(lat, lon) { this.laid(null); this.list = []; this.haz = []; this.t = 0; this.me = null; this.l.setOrigin(lat, lon); this.where = region(lat, lon); }
  addTile(t) { this.l.addTile(t); t.track = 0; for (const p of t.paths) if (p.kind === 4 && !p.sv && !p.deep) t.track += p.n; }
  // A tile has got its metro: index its tracks anew
  dug(t) { this.l.dropTile(t); this.l.addTile(t); }
  dropTile(t) { this.l.dropTile(t); }
  // Put a train together with its tail at cursor c and draw it forward until all of it is on the track
  build(kind, c, cars = KINDS[kind][0](), colour) {
    const [, v, cols, mixed] = KINDS[kind], len = cars.reduce((a, k) => a + STOCK[k][0] + GAP, 0), T = { kind, v: v * .8, top: v * (.86 + Math.random() * .22), c, s: 0, len, trail: [], cars: [], wait: 0, stops: new Set(), col: new THREE.Color(colour || any(cols)) }; let back = 0;
    cars.forEach((k, i) => { const L = STOCK[k][0]; T.cars.push({ k, m: back + L / 2, L, flip: i > 0 && i === cars.length - 1 && TURNS.test(k), col: mixed && !/loco|diesel/.test(k) ? new THREE.Color(any(cols)) : T.col }); back += L + GAP; }); this.mark(T); return this.run(T, len + 4) ? T : null;
  }
  spawn(px, pz, fresh, reach = 1500) {
    const ts = [...this.w.near.values()].filter(t => t.state === 3 && t.track); if (!ts.length) return; const t = ts[Math.random() * ts.length | 0], P = t.paths.filter(p => p.kind === 4 && !p.sv && p.n > 2 && (this.deep ? p.sub === 2 : !p.deep)); if (!P.length) return; const p = P[Math.random() * P.length | 0], i = Math.random() * (p.n - 1) | 0;
    let c = this.l.seg({ t, p, dir: Math.random() < .5 ? 1 : -1, i, u: 0 }); const q = this.l.at(c), d = Math.hypot(q.x - px, q.z - pz); if (d < (fresh ? 90 : 420) || d > reach) return;
    // on double track keep to the side people here drive on
    for (const g of [4, 5.5, 3.2]) { const s = this.l.left ? -1 : 1, o = this.l.locate(q.x - q.dz * s * g, q.z + q.dx * s * g, q.h, Math.atan2(q.dx, q.dz), .4, true); if (o && Math.abs(this.l.offset(o, q.x, q.z)) > 2) { c = this.l.seg({ t, p, dir: -c.dir, i: p.n - 2 - i, u: 0 }); break; } }
    const kind = p.sub === 1 ? draw(this.where === 'us' || this.where === 'au' ? { lightrail: 5, tram: 2, oldtram: 1 } : { tram: 4, lightrail: 3, oldtram: .7 }) : p.sub === 2 ? 'metro' : draw(LINES[this.where]), T = this.build(kind, c); if (!T || this.clash(T)) return; this.list.push(T);
  }
  clash(T) { const F = [T.trail[0], T.trail[T.trail.length >> 1], T.trail[T.trail.length - 1]]; for (const o of this.list) { const near = o.me ? 700 : 260; for (const e of o.trail) for (const f of F) if (Math.abs(e.x - f.x) < near + 40 && Math.hypot(e.x - f.x, e.z - f.z) < near && Math.abs(e.h - f.h) < 4 && this.sameTrack(e, f, near)) return true; } return false; } // not on top of another train
  sameTrack(e, f, near = 260) { const dx = f.x - e.x, dz = f.z - e.z; return Math.abs(-dx * e.dz + dz * e.dx) < (near > 300 ? 5 : 2.4); }
  // Where the leading axle is. While it crosses to the track beside (T.over), somewhere between the two
  nose(T) {
    const q = this.l.at(T.c), o = T.over; if (!o?.c) return q; const e = this.l.at(o.c), t = Math.max(0, Math.min(1, (T.s - o.s0) / o.L)), k = t * t * t * (t * (t * 6 - 15) + 10), f = 30 * t * t * (1 - t) * (1 - t) / o.L, dx = q.dx + (e.dx - q.dx) * k + (e.x - q.x) * f, dz = q.dz + (e.dz - q.dz) * k + (e.z - q.z) * f, l = Math.hypot(dx, dz) || 1; return { x: q.x + (e.x - q.x) * k, z: q.z + (e.z - q.z) * k, h: q.h + (e.h - q.h) * k, dx: dx / l, dz: dz / l };
  }
  // The track beside a cursor, side -1 left or 1 right: a cursor on it at the same height along the line, or null
  beside(c, side, max = 8.5) {
    const q = this.l.at(c), tram = c.p.sub === 1; let best = null, bo = max; for (const t of this.w.near.values()) { if (t.state !== 3 || q.x < t.X - 12 || q.z < t.Zz - 12 || q.x > t.X + t.S + 12 || q.z > t.Zz + t.S + 12) continue; const a = t.pathPts, lx = q.x - t.X, lz = q.z - t.Zz; for (const p of t.paths) { if (p.kind !== 4 || (p.sub === 1) !== tram || p.br === 2 !== (c.p.br === 2)) continue; for (let i = 0; i < p.n - 1; i++) { const k = (p.o + i) * 3, ex = a[k + 3] - a[k], ez = a[k + 4] - a[k + 1], L2 = ex * ex + ez * ez; if (L2 < .01) continue; const u = ((lx - a[k]) * ex + (lz - a[k + 1]) * ez) / L2; if (u < -.02 || u > 1.02) continue; const vx = a[k] + ex * u - lx, vz = a[k + 1] + ez * u - lz, off = (-vx * q.dz + vz * q.dx) * side; if (off < 2.3 || off > bo) continue; const cs = (ex * q.dx + ez * q.dz) / Math.sqrt(L2); if (Math.abs(cs) < .985 || Math.abs(a[k + 2] + (a[k + 5] - a[k + 2]) * u - q.h) > 1.1) continue; bo = off; best = { t, p, i, u, dir: cs > 0 ? 1 : -1 }; } } }
    if (!best) return null; const { t, p, i, u, dir } = best, r = this.l.seg({ t, p, dir, i: dir > 0 ? i : p.n - 2 - i, u: 0 }); r.u = r.len * (dir > 0 ? u : 1 - u); return r;
  }
  // The first place within D metres where both tracks run side by side long enough to cross over: { d, L, c }
  crossing(T, side, D, v) {
    const L = Math.max(36, Math.min(330, v * 4)), c = { ...T.c, want: 0 }, lead = Math.max(6, v * .7); let d = 0; if (!this.l.advance(c, lead)) return null; for (d = lead; d < D; d += 12) { const o = this.beside(c, side); if (o) { const a = { ...c }, b = { ...o }; let ok = true; for (let s = 0; s < L + 8 && ok; s += 8) { ok = this.l.advance(a, 8) && this.l.advance(b, 8); if (ok) { const p = this.l.at(a), q = this.l.at(b), w = (-(q.x - p.x) * p.dz + (q.z - p.z) * p.dx) * side; ok = w > 1.6 && w < 11 && Math.abs(q.h - p.h) < 1.6 && Math.abs((q.x - p.x) * p.dx + (q.z - p.z) * p.dz) < 6; } } if (ok) return { d, L, side }; } if (!this.l.advance(c, 12)) return null; } return null;
  }
  // Rails and sleepers for a crossover, laid ahead of the player's train and lifted when it is done with them
  laid(T) {
    if (this.xo) { this.xo.removeFromParent(); this.xo.geometry.dispose(); this.xo = null; } const o = T?.over; if (!o) return; const a = { ...T.c, want: 0 }; if (!this.l.advance(a, Math.max(0, o.s0 - T.s))) return; const b = this.beside(a, o.side, 11); if (!b) return; const F = { c: a, s: 0, over: { c: b, s0: 0, L: o.L } }, pos = [], nor = [], col = [], ix = [], n = Math.ceil(o.L / 1.4), X0 = this.l.at(a), Q = [];
    for (let i = 0; i <= n; i++) { Q.push(this.nose(F)); F.s += o.L / n; if (!this.l.advance(a, o.L / n) || !this.l.advance(b, o.L / n)) break; }
    const box = (p, q, w, y0, y1, c) => { const o0 = pos.length / 3, P = (e, u, y) => pos.push(e.x - e.dz * u - X0.x, e.h + y - X0.h, e.z + e.dx * u - X0.z), side = (u, v, y, z, N) => { const k = pos.length / 3; P(p, u, y); P(q, u, y); P(q, v, z); P(p, v, z); for (let i = 0; i < 4; i++) { nor.push(...N); col.push(...c); } ix.push(k, k + 2, k + 1, k, k + 3, k + 2); }; void o0; side(w[0], w[1], y1, y1, [0, 1, 0]); side(w[1], w[1], y1, y0, [-p.dz, 0, p.dx]); side(w[0], w[0], y0, y1, [p.dz, 0, -p.dx]); };
    for (let i = 1; i < Q.length; i++) { const p = Q[i - 1], q = Q[i], m = 1 / Math.SQRT2; void m; for (const s of [-.7175, .7175]) box(p, q, [s - .036, s + .036], .02, .19, [.52, .50, .47, 3]); const k = { ...p, x: p.x + (q.x - p.x) * .2, z: p.z + (q.z - p.z) * .2 }, e = { ...p, x: p.x + (q.x - p.x) * .42, z: p.z + (q.z - p.z) * .42 }; box(k, e, [-1.28, 1.28], -.02, .10, [.30, .28, .26, 0]); }
    const g = new THREE.BufferGeometry(); for (const [k, v, z] of [['position', pos, 3], ['normal', nor, 3], ['color', col, 4]]) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(v), z)); g.setIndex(ix); const me = this.xo = new THREE.Mesh(g, this.w.mMisc); me.position.set(X0.x, X0.h, X0.z); me.receiveShadow = true; me.frustumCulled = false; this.scene.add(me); this.xoT = T;
  }
  mark(T) { const q = this.nose(T); T.trail.push({ s: T.s, x: q.x, z: q.z, h: q.h, dx: q.dx, dz: q.dz }); }
  run(T, d) { // move the leading axle d metres on, dropping breadcrumbs
    while (d > 0) { const st = Math.min(d, 2.5), o = T.over; if (o && !o.c && T.s >= o.s0) { o.s0 = T.s; o.c = this.beside(T.c, o.side, 11); if (!o.c) T.over = null; } if (!this.l.advance(T.c, st, 'main', 0) && !o?.c) return false; T.s += st; d -= st; if (o?.c) { if (!this.l.advance(o.c, st, 'main', 0)) return false; if (T.s >= o.s0 + o.L) { T.c = o.c; T.c.want = 0; T.over = null; } } const l = T.trail[T.trail.length - 1]; if (T.s - l.s >= 2.4) this.mark(T); } while (T.trail.length > 4 && T.trail[1].s < T.s - T.len - 12) T.trail.shift(); return true;
  }
  at(T, s, o) { const a = T.trail; let lo = 0, hi = a.length - 1; if (s >= a[hi].s) { const e = a[hi], q = this.nose(T), k = T.s - e.s > .01 ? Math.min(1, (s - e.s) / (T.s - e.s)) : 0; o.set(e.x + (q.x - e.x) * k, e.h + (q.h - e.h) * k, e.z + (q.z - e.z) * k); return o; } while (lo < hi - 1) { const m = (lo + hi) >> 1; a[m].s <= s ? lo = m : hi = m; } const p = a[lo], q = a[hi] || p, k = q.s > p.s ? Math.max(0, Math.min(1, (s - p.s) / (q.s - p.s))) : 0; return o.set(p.x + (q.x - p.x) * k, p.h + (q.h - p.h) * k, p.z + (q.z - p.z) * k); }
  // What lies along the line for the next D metres: the speed the bends allow, stations, the train in front, where the track gives out
  // Is something at e in the way of a train at q? On the track itself, or on one that runs into it and is already too close to pass
  fouls(e, q) { const x = e.x - q.x, z = e.z - q.z, d = Math.abs(-x * q.dz + z * q.dx); return d < 1.7 || d < 3 && Math.abs(x * q.dx + z * q.dz) < 5 && Math.abs(e.dx * q.dz - e.dz * q.dx) > .022; }
  look(T, D, dec = .75) {
    let c = { ...(T.over?.c || T.c) }, over = T.over && !T.over.c ? T.over.s0 - T.s : 1e9; const S = 12, P = [], L = this.l, st = new Map(), tram = T.c.p.sub === 1, r = { v: 1e9, limit: 1e9, end: Infinity, stop: null, gap: Infinity, vo: 0, pts: P, bendAt: 0 }; const others = this.list.filter(o => o !== T && o.trail.length);
    for (let s = 0; s <= D; s += S) {
      if (s >= over) { over = 1e9; const b = this.beside(c, T.over.side, 11); if (b) c = b; } const q = L.at(c); q.s = s; P.push(q); const n = P.length;
      if (n > 6 && !T.over) { const a = P[n - 7], b = P[n - 4], ax = b.x - a.x, az = b.z - a.z, bx = q.x - b.x, bz = q.z - b.z, k = Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz)) / 36; if (k > 1e-4) { const u = Math.max(tram ? 4 : 7, Math.sqrt(1.25 / k)); if (b.s < 60) r.limit = Math.min(r.limit, u); const now = Math.sqrt(u * u + 2 * dec * Math.max(0, b.s - 24)); if (now < r.v) { r.v = now; r.bendAt = b.s; r.bend = u; } } }
      for (const e of c.t.stations || []) { if (tram ? e[3] !== 'tram_stop' : c.p.deep || c.p.sub === 2 && c.p.br === 2 && c.t.cave?.group ? e[3] !== 'metro' || Math.abs(e[4] - q.h) > 5 : T.c.p.sub === 2 ? /tram|bus|halt|metro/.test(e[3]) : !/^(station|halt)$/.test(e[3])) continue; const dx = e[0] + c.t.X - q.x, dz = e[1] + c.t.Zz - q.z, d = Math.hypot(dx, dz); if (d > (tram ? 30 : e[3] === 'metro' ? 34 + T.len * .5 : 55)) continue; const k = e[2] || e[0] + ',' + e[1], o = st.get(k); if (!o || d < o.d) st.set(k, { d, s: s + dx * q.dx + dz * q.dz, name: e[2], k, x: q.x, z: q.z }); }
      if (r.gap === Infinity) for (const o of others) { const h = o.trail, m = h[h.length >> 1]; if (Math.abs(m.x - q.x) > o.len + 20 || Math.abs(m.z - q.z) > o.len + 20) continue; for (let i = 0; i < h.length; i += 3) if (Math.abs(h[i].x - q.x) < 8 && Math.abs(h[i].z - q.z) < 8 && Math.abs(h[i].h - q.h) < 3 && this.fouls(h[i], q)) { const cs = h[i].dx * q.dx + h[i].dz * q.dz; r.gap = s; r.vo = Math.max(0, o.v * cs); r.who = o; r.meets = cs < 0; break; } }
      if (!L.advance(c, S, 'main', 0)) { r.end = s + c.len - c.u; break; }
    }
    for (const e of [...st.values()].sort((a, b) => a.s - b.s)) { const at = e.s + Math.min(tram ? T.len * .4 : 90, T.len * .5); if (T.stops.has(e.k) || at < -12) continue; e.at = Math.min(at, r.end - 6); r.stop = e; break; } if (T.nav) { const n = T.nav.ahead(P, T.len, r.end); if (n && T.c.p.sub === 2) { const e = [...st.values()].find(e => e.name && e.name === n.name) || [...st.values()].find(e => Math.abs(e.s - n.s) < 130); if (e) { n.s = e.s; n.at = Math.min(e.s + Math.min(90, T.len * .5), r.end - 6); } } /* the platform, not where the map has the name */ if (!T.nav.all || n && (!r.stop || r.stop.at > n.at - 260)) r.stop = n; } return r;
  }
  update(dt, car, onHit) {
    const px = car.pos.x, pz = car.pos.z, far = car.fly ? 2600 : 2100; this.t += dt; this.beat++; let track = 0; if (this.on) { for (const t of this.w.near.values()) if (t.state === 3) track += t.track || 0; const want = Math.min(car.fly ? 10 : 7, track / 260 + (track > 20 ? 1 : 0)) + (this.me ? 1 : 0); if (this.list.length < want && (this.t < 3 || this.beat % 20 === 0)) for (let i = 0; i < 4; i++) this.spawn(px, pz, this.t < 3 && !this.me, car.fly ? 2400 : 1500); }
    if (this.xo && this.xoT !== this.me) this.laid(null); else if (this.xo && !this.xoT.over && !(this.xoEnd > this.xoT.s)) { if (this.xoEnd === undefined) this.xoEnd = this.xoT.s + this.xoT.len + 60; else { this.laid(null); this.xoEnd = undefined; } } // the whole train has passed
    const haz = this.beat % 5 === 0 ? [] : null; let ix = 0;
    for (const T of this.list) {
      const e = T.trail[T.trail.length - 1], d = Math.hypot(e.x - px, e.z - pz); ix++;
      if (!T.me) {
        if (!T.eye || (this.beat + ix * 3) % 15 === 0) { T.eye = this.look(T, Math.min(1100, 120 + T.v * T.v * .9), T.kind === 'freight' || T.kind === 'haul' ? .45 : .7); T.eyeS = T.s; } const E = T.eye, on = T.s - T.eyeS, goods = T.kind === 'freight' || T.kind === 'haul', brk = goods ? .55 : .9; let top = Math.min(T.top, E.v + on * .02);
        if (E.stop && !goods && T.kind !== 'bullet' && T.kind !== 'meteor') { const f = E.stop.at - on; top = Math.min(top, Math.sqrt(2 * brk * Math.max(0, f))); if (f < 2.5 && T.v < 1.2) { T.stops.add(E.stop.k); T.wait = T.c.p.sub === 1 ? 7 : 12; T.eye = null; } }
        // face to face with the player on one track: the other train clears the line, out of sight if it can
        if (E.gap < 1e8 && (E.who?.me || E.meets)) { T.jam = (T.jam || 0) + dt; if ((E.meets && d > 330) || T.jam > (E.who?.me ? 5 : 12) && T.v < 1) T.gone = true; } else T.jam = 0;
        if (E.gap - on < 32 && T.v < .5 && !(T.wait > 0)) { T.pile = (T.pile || 0) + dt; if (T.pile > (d > 300 ? 1 : 5)) T.gone = true; } else T.pile = 0; // two that ran into each other where tracks join would wait for one another for ever
        if (E.gap < 1e8) top = Math.min(top, E.vo + Math.sqrt(2 * brk * Math.max(0, E.gap - on - 45)));
        if (T.wait > 0) { T.wait -= dt; top = 0; } T.v += Math.max(-1.6 * dt, Math.min((goods ? .22 : .75) * dt, top - T.v)); T.v = Math.max(0, T.v);
        if (!this.run(T, T.v * dt)) { T.stuck = (T.stuck || 0) + dt; T.v = 0; } if (d > far || (T.stuck > (d > 260 ? .1 : 20)) || !this.on) T.gone = true;
      }
      if (haz && d < 420 && T.c.p.sub !== 1) { const c = { ...T.c }; for (let k = 0; k < T.v * 4.5; k += 9) { const q = this.l.at(c); haz.push([q.x, q.z, q.h]); if (!this.l.advance(c, 9, 'main', 0)) break; } }
      if (d < 420 + T.len) for (const c of T.cars) { this.at(T, T.s - c.m, A); if (Math.abs(A.x - px) > 70 || Math.abs(A.z - pz) > 70) continue; if (haz) for (const f of [-.4, 0, .4]) { this.at(T, T.s - c.m + c.L * f, B); haz.push([B.x, B.z, B.y, T.c.p.sub === 1 ? T.v : 0]); } if (!car.rail && !car.fly) this.bump(T, c, car, onHit); }
      if (this.puff && d < 900 && (T.kind === 'steam' || T.cars[0].k === 'diesel')) { const wet = T.kind === 'steam', run = T.gas ?? Math.min(1, .25 + T.v / 20); if (Math.random() < dt * (wet ? 7 + T.v * .7 : 5) * run) { this.at(T, T.s - T.cars[0].m + (wet ? 5.4 : 0), A); const g = wet ? .82 + Math.random() * .14 : .2; this.puff(A.x, A.y + (wet ? 4.8 : 4.8), A.z, e.dx * T.v * .35, wet ? 4.5 : 2.5, e.dz * T.v * .35, [g, g, g], wet ? .42 : .2, wet ? 1.5 : .8, wet ? 3.2 : 1.6); } }
    }
    if (haz) this.haz = haz; if (this.list.some(T => T.gone)) this.list = this.list.filter(T => !T.gone); this.draw();
  }
  draw() {
    const n = {}; for (const T of this.list) for (const c of T.cars) { if (T.me && this.inside && c === T.cars[0] && c.k !== 'steam') continue; const m = this.mesh(c.k), j = n[c.k] = n[c.k] || 0; if (j >= MAX) continue; n[c.k]++; const s = T.s - c.m; this.at(T, s + c.L * .34, A); this.at(T, s - c.L * .34, B); D.subVectors(A, B); const f = c.flip ? Math.PI : 0; E.set(-Math.atan2(D.y, Math.hypot(D.x, D.z)) * (f ? -1 : 1), Math.atan2(D.x, D.z) + f, 0, 'YXZ'); M4.compose(A.add(B).multiplyScalar(.5).setY(A.y + .02), Qn.setFromEuler(E), ONE); m.setMatrixAt(j, M4); m.setColorAt(j, c.col); }
    for (const k in this.im) { const m = this.im[k]; m.count = n[k] || 0; m.visible = m.count > 0; if (m.count) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; } }
  }
  bump(T, c, car, onHit) { // a train does not give way
    const s = T.s - c.m; this.at(T, s + c.L * .4, A2); this.at(T, s - c.L * .4, B2); if (Math.abs(car.pos.y - (A2.y + B2.y) / 2) > 3.4) return; const dx = A2.x - B2.x, dz = A2.z - B2.z, L = Math.hypot(dx, dz) || 1, fx = dx / L, fz = dz / L, rx = car.pos.x - (A2.x + B2.x) / 2, rz = car.pos.z - (A2.z + B2.z) / 2, f = rx * fx + rz * fz, r = -rx * fz + rz * fx, W = 1.45 + 1.05; if (Math.abs(f) > c.L / 2 + 1.6 || Math.abs(r) > W) return;
    const sd = r < 0 ? -1 : 1, nx = -fz * sd, nz = fx * sd, pen = W - Math.abs(r); car.pos.x += nx * pen; car.pos.z += nz * pen; const vn = (car.vel.x - fx * T.v) * nx + (car.vel.z - fz * T.v) * nz, rel = Math.hypot(car.vel.x - fx * T.v, car.vel.z - fz * T.v); if (Math.abs(f) > c.L / 2 - 1) { car.vel.x = fx * T.v + nx * 5; car.vel.z = fz * T.v + nz * 5; } else if (vn < 0) { car.vel.x -= nx * vn * 1.3; car.vel.z -= nz * vn * 1.3; } if (rel > 3) onHit(Math.min(9, rel * .4));
  }
}
const A = new THREE.Vector3(), B = new THREE.Vector3(), A2 = new THREE.Vector3(), B2 = new THREE.Vector3(), D = new THREE.Vector3(), E = new THREE.Euler(), Qn = new THREE.Quaternion(), M4 = new THREE.Matrix4(), ONE = new THREE.Vector3(1, 1, 1);
