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
  metro: { name: 'Undercity', note: 'For the metro lines below big cities', kind: 'metro', cars: ['mhead', ...fill('mmid', 4), 'mhead'], top: 23, acc: 1.2, brk: 1.25, cab: [2.5, -.5], metro: 1 },
  tram: { name: 'City Tram', note: 'For tram lines in town', kind: 'lightrail', cars: ['lhead', 'lmid', 'lmid', 'lhead'], top: 20, acc: 1.2, brk: 1.7, cab: [2.6, -.9], tram: 1 },
};
const G = 9.81, A = new Vector3(), B = new Vector3(), D = new Vector3(), E = new Euler();

export class TrainDriver {
  constructor(trains) { this.tr = trains; this.l = trains.l; this.w = trains.w; this.pos = new Vector3(); this.vel = new Vector3(); this.quat = new Quaternion(); this.rail = true; this.wheels = []; this.chute = false; this.boost = 0; this.grounded = 4; this.offroad = 0; this.hit = 0; this.T = null; this.v = 0; this.s = { L: 10, W: 1.45, H: 3.9, com: 0, mass: 4e5 }; this.auto = false; this.score = 0; this.say = ''; this.gas = 0; this.over = 0; this.limit = 0; this.boost = 1; this.boosting = false; this.kick = 0; this.nav = null; }
  impulse() {} unit(v) { return Math.round(v * 3.6) + ' km/h'; } get speed() { return Math.abs(this.v); } get vf() { return this.v; }
  // Nearest usable track to a point: { t, p, i, d }
  find(x, z, tram, h, metro) {
    let best = null, bs = 1e9; for (const t of this.w.near.values()) { if (t.state !== 3) continue; const a = t.pathPts, lx = x - t.X, lz = z - t.Zz; for (const p of t.paths) { if (p.kind !== 4 || p.n < 2 || metro && p.sub !== 2 || !metro && p.deep) continue; const off = metro ? (p.sv ? 60 : 0) : (p.sv ? 60 : 0) + (p.br === 2 ? 90 : 0) + ((p.sub === 1) === !!tram ? 0 : 400) + (p.sub === 2 ? 40 : 0); for (let i = 0; i < p.n - 1; i++) { const k = (p.o + i) * 3, ex = a[k + 3] - a[k], ez = a[k + 4] - a[k + 1], u = clamp(((lx - a[k]) * ex + (lz - a[k + 1]) * ez) / (ex * ex + ez * ez || 1), 0, 1), d = Math.hypot(a[k] + ex * u - lx, a[k + 1] + ez * u - lz) + (h === undefined ? 0 : Math.abs(a[k + 2] - h) * 3), s = d + off; if (s < bs) { bs = s; best = { t, p, i, d, u }; } } } } return best;
  }
  // Put the chosen train on the track nearest x, z. False when there is none in reach
  place(id, x, z, yaw, colour, reach = 700, h) {
    const spec = this.spec = TRAINS[id], L = this.l, f = this.find(x, z, spec.tram, h, spec.metro); if (!f || f.d > reach) return false; const tr = this.tr; if (tr.me) tr.list = tr.list.filter(T => T !== tr.me); tr.me = null;
    const flipped = c => { const r = L.seg({ t: c.t, p: c.p, dir: -c.dir, i: c.p.n - 2 - c.i, u: 0 }); r.u = Math.max(0, r.len - c.u); return r; }, cur = dir => { const c = L.seg({ t: f.t, p: f.p, dir, i: dir > 0 ? f.i : f.p.n - 2 - f.i, u: 0 }); c.u = c.len * (dir > 0 ? f.u : 1 - f.u); return c; };
    const free = c => { const k = { ...c }; let d = 0; while (d < 4000 && L.advance(k, 40, 'main', 0)) d += 40; return d; }, face = c => { const q = L.at(c); return yaw === undefined ? free(c) - (c.p.ow === -c.dir ? 1500 : 0) : (q.dx * Math.sin(yaw) + q.dz * Math.cos(yaw)) * 1e4 + free(c) * .1; };
    const dirs = [cur(1), cur(-1)].sort((a, b) => face(b) - face(a)); let cars = [...spec.cars];
    for (let tries = 0; tries < 12; tries++) { const len = cars.reduce((a, k) => a + STOCK[k][0] + .5, 0); for (const c of dirs) { const back = flipped(c); for (let d = 0; d < len * .8 && L.advance(back, 10, 'main', 0);) d += 10; const T = tr.build(spec.kind, flipped(back), cars, colour); if (T) { tr.list = tr.list.filter(o => { const t = [T.trail[0], T.trail[T.trail.length >> 1], T.trail[T.trail.length - 1]]; return !o.trail.some((e, i) => i % 6 === 0 && t.some(q => Math.hypot(q.x - e.x, q.z - e.z) < 180)); }); T.me = true; T.v = 0; if (this.nav) { this.nav.frame(this.w); this.nav.known.clear(); this.nav.k = 0; T.nav = this.nav; } this.T = tr.me = T; tr.list.push(T); this.v = 0; this.look = null; this.fork = null; this.doors = 0; this.over = 0; this.ran = false; this.sync(1); return true; } } if (cars.length < 3) break; cars.splice(cars.length - 2, cars.length > 6 ? 3 : 1); }
    return false;
  }
  leave() { this.nav = null; const tr = this.tr; if (tr.me) tr.list = tr.list.filter(T => T !== tr.me); tr.me = null; this.T = null; }
  sync() {
    const T = this.T, c = T.cars[0], s = T.s - c.m; this.tr.at(T, s + c.L * .34, A); this.tr.at(T, s - c.L * .34, B); D.subVectors(A, B); this.pos.copy(A).add(B).multiplyScalar(.5); this.grade = D.y / (Math.hypot(D.x, D.z) || 1); this.quat.setFromEuler(E.set(-Math.atan(this.grade), Math.atan2(D.x, D.z), 0, 'YXZ')); D.normalize(); this.vel.copy(D).multiplyScalar(this.v); this.s.L = c.L / 2;
  }
  // The next switches on the way we are going: { left, right } in metres from here, each undefined where there is none within D
  points(D) {
    const L = this.l, T = this.T, c = { ...(T.over?.c || T.c), want: 0 }, r = {}; let d = c.len - c.u; for (let g = 0; g < 900 && d < D && !(r.left && r.right); g++) { const o = L.ways(c); if (!o.length) break; if (o.length > 1 && d > 4) for (const q of o) { const s = q.side - o[0].side; if (s < -.012 && !r.left) r.left = d; if (s > .012 && !r.right) r.right = d; } const q = o[0]; Object.assign(c, { t: q.t, p: q.p, dir: q.dir, i: q.i, u: 0, a: q.a, b: q.b, len: q.len }); d += c.len; } return r;
  }
  // The driver asks for the track on one side: the next switch that way, or, where a track runs alongside and no switch is near,
  // straight across to it. Asking again takes it back. Returns what will happen: { how: 'switch' | 'cross' | 'stay' | 'busy' | '', d }
  choose(side) {
    const T = this.T, tr = this.tr; if (!T) return { how: '' }; const c = T.c; if (T.over?.c) return { how: 'cross', d: 0 }; const again = c.want === side || T.over?.side === side; c.want = 0; T.over = null; tr.laid?.(null); this.tick = 0; this.look = null; this.fork = this.points(3000); this.forkAt = T.s; if (again) return { how: 'stay' };
    const k = side < 0 ? 'left' : 'right', d = this.fork[k], soon = Math.max(60, this.v * this.v / this.spec.brk * .3); const x = d < 350 && d > soon * .2 ? null : tr.crossing(T, side, 700, this.v);
    if (x && !(d < x.d + 150)) { const o = { ...c, want: 0 }; tr.l.advance(o, x.d); const b = tr.beside(o, side, 11), e = b && tr.l.at(b); if (e && tr.list.some(t => t !== T && t.trail.some((p, i) => i % 5 === 0 && Math.hypot(p.x - e.x, p.z - e.z) < 130 && Math.abs(-(p.x - e.x) * e.dz + (p.z - e.z) * e.dx) < 2 && Math.abs(p.h - e.h) < 3))) return { how: 'busy' }; T.over = { side, s0: T.s + x.d, L: x.L }; tr.laid?.(T); return { how: 'cross', d: x.d }; }
    if (d) { c.want = side; return { how: 'switch', d }; } return { how: '' };
  }
  // One line for the panel: what the points are set to, or where the next switches are
  route(say) { const T = this.T, f = this.fork || {}, on = T.s - (this.forkAt || 0), at = v => v - on > 0 ? v - on : 0; if (T.over) return T.over.c ? `Crossing to the ${T.over.side < 0 ? 'left' : 'right'} track` : `Crossing ${T.over.side < 0 ? 'left' : 'right'} in ${say(Math.max(0, T.over.s0 - T.s))}`; const w = T.c.want, d = w && at(w < 0 ? f.left : f.right); if (w) return d ? `Points set ${w < 0 ? 'left' : 'right'} in ${say(d)}` : `Points set ${w < 0 ? 'left' : 'right'}`; const l = at(f.left), r = at(f.right); return l || r ? `Switch: ${[l && 'left in ' + say(l), r && 'right in ' + say(r)].filter(Boolean).join(', ')}` : ''; }
  // Walk to the other cab: the tail becomes the nose
  reverse() {
    const T = this.T, tr = this.tr; if (!T) return 'No train'; if (this.v > .4) return 'Stop the train first'; const total = T.len - .5, tail = T.s - total; tr.at(T, tail, A); tr.at(T, tail + 5, B); const c = this.l.locate(A.x, A.z, A.y, Math.atan2(A.x - B.x, A.z - B.z), 3); if (!c) return 'No track behind';
    const old = T.trail.filter(e => e.s > tail - .5); T.trail = old.reverse().map(e => ({ s: T.s - e.s, x: e.x, z: e.z, h: e.h, dx: -e.dx, dz: -e.dz })); T.s = total; T.c = c; T.c.want = 0; T.over = null; tr.laid?.(null); T.cars.reverse(); for (const k of T.cars) { k.m = total - k.m; k.flip = !k.flip; } while (T.trail.length > 2 && T.trail[T.trail.length - 1].s > total) T.trail.pop(); tr.mark(T); T.stops.clear(); this.look = null; this.fork = null; this.sync(); return '';
  }
  // A journey from station to station: the autopilot follows it. Null ends it
  follow(nav) { this.nav = nav; this.look = null; if (this.T) { this.T.nav = nav; this.T.c.guide = nav; this.T.stops.clear(); } if (nav) { this.auto = true; this.check = true; } }
  // Keeps to the planned way: over to the track beside where that is the right one. Returns an event or null
  steer(v) {
    const T = this.T, n = this.nav, tr = this.tr; n.frame(this.w); T.nav = n; T.c.guide = n; if (T.over?.c) T.over.c.guide = n; if (this.tick % 10 && !this.check) return null; const q = tr.nose(T); n.move(q.x, q.z, v, q.dx, q.dz);
    if (this.check && this.doors <= 0) { this.check = false; if (v < 1 && n.turned(q)) { this.v = 0; this.reverse(); return { type: 'turn' }; } }
    n.away = n.d > 170 ? n.away + 1 : 0; if (n.away > 18) { n.away = -120; return { type: 'lost' }; }
    if (this.tick % 60 === 0 && !T.over && !T.c.want && v < 60 && n.stray(tr.l, T.c) > 15) { const own = n.stray(tr.l, T.c, 1500); for (const side of [-1, 1]) { const x = tr.crossing(T, side, 650, v); if (!x) continue; const o = { ...T.c, want: 0 }; tr.l.advance(o, x.d); const b = tr.beside(o, side, 11); if (!b || n.stray(tr.l, b, 1500 - x.d) > own - 8) continue; const e = tr.l.at(b); if (tr.list.some(t => t !== T && t.trail.some((p, i) => i % 5 === 0 && Math.hypot(p.x - e.x, p.z - e.z) < 130 && Math.abs(-(p.x - e.x) * e.dz + (p.z - e.z) * e.dx) < 2))) continue; T.over = { side, s0: T.s + x.d, L: x.L }; tr.laid?.(T); this.look = null; break; } } return null;
  }
  update(dt, inp) {
    const T = this.T, S = this.spec, tr = this.tr; this.hit = 0; if (!T) return null; let ev = null; this.tick = (this.tick || 0) + 1; const v = this.v; if (this.nav) ev = this.steer(v);
    // boost: more pull and a higher top speed for as long as there is some left; it fills up again by itself
    const push = this.boosting = !!inp.boost && this.boost > 0 && this.doors <= 0 && (this.auto || inp.throttle > 0); this.boost = clamp(this.boost + (push ? -dt / 16 : dt / 26), 0, 1); if (push && this.boost < .01) this.boost = -.06; this.kick = clamp(this.kick + (push ? dt / 1.2 : -dt / 9), 0, 1); const top0 = S.top * (1 + .4 * this.kick), pull = S.acc * (1 + 1.6 * this.kick);
    if (!this.look || this.tick % 10 === 0) { this.look = tr.look(T, clamp(300 + v * v / S.brk * .95, 500, 3600), S.brk * .58); this.at = T.s; if (this.tick % 30 === 0 || !this.fork) { this.fork = this.points(3000); this.forkAt = T.s; } }
    const E = this.look, on = T.s - this.at, limit = this.limit = Math.min(top0, E.limit), stop = E.stop && { ...E.stop, d: E.stop.at - on }; this.stop = stop; let gas = inp.throttle, brk = inp.brake, hard = inp.hand ? 1 : 0; const B = S.brk; this.say = '';
    const last = E.pts[E.pts.length - 1], tile = this.w.tileAt(last.x + last.dx * 30, last.z + last.dz * 30), loading = E.end < 1e8 && (!tile || tile.state < 3), end = E.end - on;
    if (this.doors > 0) { this.doors -= dt; gas = 0; brk = 1; this.say = `Doors open. ${Math.max(1, Math.ceil(this.doors))} s`; if (this.doors <= 0) { ev = { type: 'depart' }; if (this.nav && !this.nav.stop) { ev = { type: 'journey', name: this.nav.route.stops.at(-1).name }; this.follow(null); this.auto = false; } else if (this.nav) this.check = true; } }
    else if (this.auto) { let top = Math.min(top0 * .98, limit, E.v); if (stop) top = Math.min(top, Math.sqrt(2 * B * .68 * Math.max(0, stop.d - .4))); const held = E.gap < 1e8 ? E.vo + Math.sqrt(2 * B * .6 * Math.max(0, E.gap - on - 60)) : 1e9; top = Math.min(top, held); top = Math.min(top, Math.sqrt(2 * B * .6 * Math.max(0, end - 14))); const e = top - v; gas = e > .15 ? clamp(e * .7, .12, 1) : 0; brk = e < -.3 ? clamp(-e * .5, 0, 1) : 0; if (stop && stop.d < 1.5 && v < 1.5) brk = 1; this.say = held <= top && held < S.top * .8 ? 'Signal at red: train ahead' : stop && stop.d < 900 ? `Stopping at ${stop.name || 'the next station'}` : top < v + 2 && top < S.top * .8 ? 'Slowing for a bend' : ''; }
    if (this.auto && !this.ran && this.doors <= 0 && v < .2 && stop && stop.d < 14) this.ran = true; // it starts out standing in a station: that counts as having stopped there
    // the autopilot does not give up at the end of the line, nor behind a train that stands or crawls
    if (this.auto && !this.nav && this.doors <= 0) {
      this.idle = v < .3 && end < 170 && !loading && E.gap > 1e8 && !(stop && stop.d > 0 && stop.d < end) ? (this.idle || 0) + dt : 0; if (this.idle > 4) { this.idle = 0; if (!this.reverse()) { this.v = 0; return { type: 'turn', end: true }; } }
      this.behind = E.gap - on < 800 && E.who && E.who.v < Math.min(9, limit * .35) && !T.over && !T.c.want ? (this.behind || 0) + dt : 0; this.rest = Math.max(0, (this.rest || 0) - dt); if (this.behind > 3 && !this.rest) { this.rest = 25; for (const side of [1, -1]) { const h = this.choose(side).how; if (h === 'cross') break; if (h === 'switch') this.choose(side); } return ev; } if (T.over) this.say ||= 'Passing the train ahead on the other track';
    }
    // protection: the train will not run off the end of the line or into the one in front
    const cap = Math.min(Math.sqrt(2 * B * .95 * Math.max(0, end - 7)), E.gap < 1e8 ? E.vo + Math.sqrt(2 * B * .95 * Math.max(0, E.gap - on - 26)) : 1e9); if (v > cap) { gas = 0; brk = 1; hard = v > cap * 1.06 ? 1 : hard; this.say = loading ? 'Waiting for the line ahead to load' : E.gap < end ? 'Signal at red: the train ahead will clear' : 'End of the line. Stop, then press R to change ends'; } else if (end < 60 && v < .5) this.say = loading ? 'Waiting for the line ahead to load' : 'End of the line. Press R to change ends'; this.red = E.gap < 1e8 && E.gap - on < 500 + v * 8; if (this.red && E.who && v < .4 && E.who.v < .4 && this.doors <= 0) { this.held = (this.held || 0) + dt; if (this.held > 16) { E.who.gone = true; this.held = 0; this.look = null; } } else this.held = 0; // nobody waits for ever
    const fast = v / Math.max(6, limit); this.over = fast > 1.12 ? this.over + dt : Math.max(0, this.over - dt * 2); if (fast > 1.12) { this.say = `Too fast for this bend. Slow to ${this.unit(limit)}`; if (this.over > .8) { gas = 0; brk = Math.max(brk, .55); } this.hit = 0; }
    const a = gas * pull * Math.min(1, top0 * .42 / Math.max(1, v)) * Math.max(-.5, 1 - (v / top0) ** 6) - (hard ? B * 1.5 : brk * B) * (v > .05 ? 1 : 0) - .012 - v * v * 6e-6 - G * (this.grade || 0) * .6; this.gas = T.gas = gas; this.braking = brk > .1 || hard; this.v = v + a * dt; if (this.v < 0 || (v < .3 && gas < .05 && Math.abs(a) < .8)) this.v = Math.max(0, gas > .05 ? this.v : 0); this.acc = a;
    if (this.v > 3) this.ran = true; if (!tr.run(T, this.v * dt)) this.v = 0; T.v = this.v; this.sync();
    if (stop && this.doors <= 0) { if (this.ran && this.v < .25 && Math.abs(stop.d) < 45) { this.ran = false; const off = Math.abs(stop.d), pts = Math.round(clamp(110 - off * 3, 10, 100)); this.score += pts; T.stops.add(stop.k); this.look = null; this.doors = 9; if (stop.nav) this.nav.i++; ev = { type: 'stop', name: stop.name, off, pts }; } else if (stop.d < -70) { T.stops.add(stop.k); this.look = null; if (stop.nav) { this.nav.i++; if (!this.nav.stop) this.follow(null); } ev = { type: 'missed', name: stop.name }; } }
    return ev;
  }
}
