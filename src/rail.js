// Driving a train. It stays on the rails by itself; the driver looks after speed, junctions and station stops.
import { Vector3, Quaternion, Euler } from '../vendor/three.core.js';
import { clamp } from './geo.js';
import { STOCK } from './trainmesh.js';

const fill = (k, n) => Array(n).fill(k);
export const TRAINS = {
  bullet: { name: 'Hayate 320', note: 'High-speed express, 320 km/h', kind: 'bullet', cars: ['bhead', ...fill('bmid', 6), 'bhead'], top: 89, acc: .85, brk: 1.15, cab: [2.6, -3.2] },
  meteor: { name: 'Meteor', note: 'Long-distance flyer, 300 km/h', kind: 'meteor', cars: ['ihead', ...fill('imid', 6), 'ihead'], top: 83, acc: .8, brk: 1.1, cab: [2.7, -1.6] },
  local: { name: 'Metro Regional', note: 'Quick off the mark, stops everywhere', kind: 'local', cars: ['head', 'mid', 'mid', 'head'], top: 44, acc: 1.1, brk: 1.25, cab: [2.75, -.4] },
  double: { name: 'Twin Deck', note: 'Double-decker commuter', kind: 'double', cars: ['dhead', 'dmid', 'dmid', 'dmid', 'dhead'], top: 44, acc: .85, brk: 1.1, cab: [3.2, .1] },
  steam: { name: 'Ember Special', note: 'Steam engine and six old coaches', kind: 'steam', cars: ['steam', 'tender', ...fill('coach', 6)], top: 36, acc: .42, brk: .8, cab: [3.75, -9.2] },
  freight: { name: 'Prairie Hauler', note: 'Two diesels, sixteen wagons, no hurry', kind: 'haul', cars: ['diesel', 'diesel', 'stack', 'stack', 'stack', 'tank', 'tank', 'tank', 'auto', 'auto', 'hopper', 'hopper', 'hopper', 'box', 'box', 'timber', 'timber', 'box'], top: 31, acc: .26, brk: .6, cab: [3.7, -3] },
  tram: { name: 'City Tram', note: 'For tram lines in town', kind: 'lightrail', cars: ['lhead', 'lmid', 'lmid', 'lhead'], top: 20, acc: 1.2, brk: 1.7, cab: [2.6, -.9], tram: 1 },
};
const G = 9.81, A = new Vector3(), B = new Vector3(), D = new Vector3(), E = new Euler();

export class TrainDriver {
  constructor(trains) { this.tr = trains; this.l = trains.l; this.w = trains.w; this.pos = new Vector3(); this.vel = new Vector3(); this.quat = new Quaternion(); this.rail = true; this.wheels = []; this.chute = false; this.boost = 0; this.grounded = 4; this.offroad = 0; this.hit = 0; this.T = null; this.v = 0; this.s = { L: 10, W: 1.45, H: 3.9, com: 0, mass: 4e5 }; this.auto = false; this.score = 0; this.say = ''; this.gas = 0; this.over = 0; this.limit = 0; }
  impulse() {} unit(v) { return Math.round(v * 3.6) + ' km/h'; } get speed() { return Math.abs(this.v); } get vf() { return this.v; }
  // Nearest usable track to a point: { t, p, i, d }
  find(x, z, tram, h) {
    let best = null, bs = 1e9; for (const t of this.w.near.values()) { if (t.state !== 3) continue; const a = t.pathPts, lx = x - t.X, lz = z - t.Zz; for (const p of t.paths) { if (p.kind !== 4 || p.n < 2) continue; const off = (p.sv ? 60 : 0) + (p.br === 2 ? 90 : 0) + ((p.sub === 1) === !!tram ? 0 : 400) + (p.sub === 2 ? 40 : 0); for (let i = 0; i < p.n - 1; i++) { const k = (p.o + i) * 3, ex = a[k + 3] - a[k], ez = a[k + 4] - a[k + 1], u = clamp(((lx - a[k]) * ex + (lz - a[k + 1]) * ez) / (ex * ex + ez * ez || 1), 0, 1), d = Math.hypot(a[k] + ex * u - lx, a[k + 1] + ez * u - lz) + (h === undefined ? 0 : Math.abs(a[k + 2] - h) * 3), s = d + off; if (s < bs) { bs = s; best = { t, p, i, d, u }; } } } } return best;
  }
  // Put the chosen train on the track nearest x, z. False when there is none in reach
  place(id, x, z, yaw, colour, reach = 700, h) {
    const spec = this.spec = TRAINS[id], L = this.l, f = this.find(x, z, spec.tram, h); if (!f || f.d > reach) return false; const tr = this.tr; if (tr.me) tr.list = tr.list.filter(T => T !== tr.me); tr.me = null;
    const flipped = c => { const r = L.seg({ t: c.t, p: c.p, dir: -c.dir, i: c.p.n - 2 - c.i, u: 0 }); r.u = Math.max(0, r.len - c.u); return r; }, cur = dir => { const c = L.seg({ t: f.t, p: f.p, dir, i: dir > 0 ? f.i : f.p.n - 2 - f.i, u: 0 }); c.u = c.len * (dir > 0 ? f.u : 1 - f.u); return c; };
    const free = c => { const k = { ...c }; let d = 0; while (d < 4000 && L.advance(k, 40, 'main', 0)) d += 40; return d; }, face = c => { const q = L.at(c); return yaw === undefined ? free(c) - (c.p.ow === -c.dir ? 1500 : 0) : (q.dx * Math.sin(yaw) + q.dz * Math.cos(yaw)) * 1e4 + free(c) * .1; };
    const dirs = [cur(1), cur(-1)].sort((a, b) => face(b) - face(a)); let cars = [...spec.cars];
    for (let tries = 0; tries < 12; tries++) { const len = cars.reduce((a, k) => a + STOCK[k][0] + .5, 0); for (const c of dirs) { const back = flipped(c); for (let d = 0; d < len * .8 && L.advance(back, 10, 'main', 0);) d += 10; const T = tr.build(spec.kind, flipped(back), cars, colour); if (T) { tr.list = tr.list.filter(o => { const t = [T.trail[0], T.trail[T.trail.length >> 1], T.trail[T.trail.length - 1]]; return !o.trail.some((e, i) => i % 6 === 0 && t.some(q => Math.hypot(q.x - e.x, q.z - e.z) < 180)); }); T.me = true; T.v = 0; this.T = tr.me = T; tr.list.push(T); this.v = 0; this.look = null; this.fork = null; this.doors = 0; this.over = 0; this.ran = false; this.sync(1); return true; } } if (cars.length < 3) break; cars.splice(cars.length - 2, cars.length > 6 ? 3 : 1); }
    return false;
  }
  leave() { const tr = this.tr; if (tr.me) tr.list = tr.list.filter(T => T !== tr.me); tr.me = null; this.T = null; }
  sync() {
    const T = this.T, c = T.cars[0], s = T.s - c.m; this.tr.at(T, s + c.L * .34, A); this.tr.at(T, s - c.L * .34, B); D.subVectors(A, B); this.pos.copy(A).add(B).multiplyScalar(.5); this.grade = D.y / (Math.hypot(D.x, D.z) || 1); this.quat.setFromEuler(E.set(-Math.atan(this.grade), Math.atan2(D.x, D.z), 0, 'YXZ')); D.normalize(); this.vel.copy(D).multiplyScalar(this.v); this.s.L = c.L / 2;
  }
  // The next place where the line divides: { s: metres away, pick: 'left' | 'right' | 'straight on', ways }
  points(D) {
    const L = this.l, c = { ...this.T.c }; let d = 0; for (let g = 0; g < 60 && d < D; g++) { d += c.len - c.u; while (++c.i < c.p.n - 1) { L.seg(c); d += c.len; } c.i = c.p.n - 2; L.seg(c); const o = L.options(c, 'main', 0); if (!o.length) return null; if (o.length > 1 && Math.max(...o.map(q => q[0].side)) - Math.min(...o.map(q => q[0].side)) > .012 && d > 5) { const by = [...o].sort((a, b) => a[0].side - b[0].side), i = by.indexOf(o[0]); return { s: d, ways: o.length, pick: i === 0 ? 'left' : i === by.length - 1 ? 'right' : 'straight on' }; } const q = o[0][0]; Object.assign(c, { t: q.t, p: q.p, dir: q.dir, i: q.i, u: 0, a: q.a, b: q.b, len: q.len }); } return null;
  }
  choose(side) { const T = this.T; if (!T) return; T.c.want = T.c.want === side ? 0 : side; this.tick = 0; this.fork = this.points(1600); return this.fork; }
  // Walk to the other cab: the tail becomes the nose
  reverse() {
    const T = this.T, tr = this.tr; if (!T) return 'No train'; if (this.v > .4) return 'Stop the train first'; const total = T.len - .5, tail = T.s - total; tr.at(T, tail, A); tr.at(T, tail + 5, B); const c = this.l.locate(A.x, A.z, A.y, Math.atan2(A.x - B.x, A.z - B.z), 3); if (!c) return 'No track behind';
    const old = T.trail.filter(e => e.s > tail - .5); T.trail = old.reverse().map(e => ({ s: T.s - e.s, x: e.x, z: e.z, h: e.h, dx: -e.dx, dz: -e.dz })); T.s = total; T.c = c; T.c.want = 0; T.cars.reverse(); for (const k of T.cars) { k.m = total - k.m; k.flip = !k.flip; } while (T.trail.length > 2 && T.trail[T.trail.length - 1].s > total) T.trail.pop(); tr.mark(T); T.stops.clear(); this.look = null; this.fork = null; this.sync(); return '';
  }
  update(dt, inp) {
    const T = this.T, S = this.spec, tr = this.tr; this.hit = 0; if (!T) return null; let ev = null; this.tick = (this.tick || 0) + 1; const v = this.v;
    if (!this.look || this.tick % 10 === 0) { this.look = tr.look(T, clamp(300 + v * v / S.brk * .95, 500, 3600), S.brk * .5); this.at = T.s; if (this.tick % 30 === 0 || !this.fork) this.fork = this.points(1600); this.forkAt = T.s; }
    const E = this.look, on = T.s - this.at, limit = this.limit = Math.min(S.top, E.limit), stop = E.stop && { ...E.stop, d: E.stop.at - on }; this.stop = stop; let gas = inp.throttle, brk = inp.brake, hard = inp.hand ? 1 : 0; const B = S.brk; this.say = '';
    const last = E.pts[E.pts.length - 1], tile = this.w.tileAt(last.x + last.dx * 30, last.z + last.dz * 30), loading = E.end < 1e8 && (!tile || tile.state < 3), end = E.end - on;
    if (this.doors > 0) { this.doors -= dt; gas = 0; brk = 1; this.say = `Doors open. ${Math.max(1, Math.ceil(this.doors))} s`; if (this.doors <= 0) ev = { type: 'depart' }; }
    else if (this.auto) { let top = Math.min(S.top * .97, limit, E.v); if (stop) top = Math.min(top, Math.sqrt(2 * B * .62 * Math.max(0, stop.d))); const held = E.gap < 1e8 ? E.vo + Math.sqrt(2 * B * .6 * Math.max(0, E.gap - on - 60)) : 1e9; top = Math.min(top, held); top = Math.min(top, Math.sqrt(2 * B * .6 * Math.max(0, end - 14))); const e = top - v; gas = e > .15 ? clamp(e * .7, .12, 1) : 0; brk = e < -.3 ? clamp(-e * .5, 0, 1) : 0; if (stop && stop.d < 1.5 && v < 1.5) brk = 1; this.say = held <= top && held < S.top * .8 ? 'Signal at red: train ahead' : stop && stop.d < 900 ? `Stopping at ${stop.name || 'the next station'}` : top < v + 2 && top < S.top * .8 ? 'Slowing for a bend' : ''; }
    // protection: the train will not run off the end of the line or into the one in front
    const cap = Math.min(Math.sqrt(2 * B * .95 * Math.max(0, end - 7)), E.gap < 1e8 ? E.vo + Math.sqrt(2 * B * .95 * Math.max(0, E.gap - on - 26)) : 1e9); if (v > cap) { gas = 0; brk = 1; hard = v > cap * 1.06 ? 1 : hard; this.say = loading ? 'Waiting for the line ahead to load' : E.gap < end ? 'Signal at red: the train ahead will clear' : 'End of the line. Stop, then press R to change ends'; } else if (end < 60 && v < .5) this.say = loading ? 'Waiting for the line ahead to load' : 'End of the line. Press R to change ends'; this.red = E.gap < 1e8 && E.gap - on < 500 + v * 8;
    const fast = v / Math.max(6, limit); this.over = fast > 1.12 ? this.over + dt : Math.max(0, this.over - dt * 2); if (fast > 1.12) { this.say = `Too fast for this bend. Slow to ${this.unit(limit)}`; if (this.over > .8) { gas = 0; brk = Math.max(brk, .55); } this.hit = 0; }
    const a = gas * S.acc * Math.min(1, S.top * .42 / Math.max(1, v)) * (1 - (v / S.top) ** 6) - (hard ? B * 1.5 : brk * B) * (v > .05 ? 1 : 0) - .012 - v * v * 6e-6 - G * (this.grade || 0) * .6; this.gas = T.gas = gas; this.braking = brk > .1 || hard; this.v = v + a * dt; if (this.v < 0 || (v < .3 && gas < .05 && Math.abs(a) < .8)) this.v = Math.max(0, gas > .05 ? this.v : 0); this.acc = a;
    if (this.v > 3) this.ran = true; if (!tr.run(T, this.v * dt)) this.v = 0; T.v = this.v; this.sync();
    if (stop && this.doors <= 0) { if (this.ran && this.v < .25 && Math.abs(stop.d) < 45) { this.ran = false; const off = Math.abs(stop.d), pts = Math.round(clamp(110 - off * 3, 10, 100)); this.score += pts; T.stops.add(stop.k); this.look = null; this.doors = 9; ev = { type: 'stop', name: stop.name, off, pts }; } else if (stop.d < -70) { T.stops.add(stop.k); this.look = null; ev = { type: 'missed', name: stop.name }; } }
    return ev;
  }
}
