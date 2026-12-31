// Other road users. Each one follows its lane, keeps its distance, plans the next turn and signals it, gives way where it
// should, and changes lanes to get past slower ones. Long vehicles swing their tails round corners.
import * as THREE from 'three';
import { Fleet, TRAFFIC } from './carmesh.js';
import { SPEED, light } from './lanes.js';
const COLS = ['#e9e9e6', '#d8dadc', '#f4f4f1', '#1c1e21', '#3a3f45', '#8a8f94', '#9c1f1f', '#1f3f7a', '#2f5d50', '#c9b27c', '#e0a21a', '#5c7285', '#6d2430', '#b8bcbf'];
const BUSY = { 8: 22, 7: 17, 6: 13, 5: 10, 4: 8, 3: 5, 2: 2, 1: 1 }; // vehicles to keep on the player's own road, by rank
const MASS = { bike: 260, classic: 700, van: 2300, lorry: 9000, artic: 24000, bus: 12000, coach: 14000 }, PACE = { bike: 1.1, super: 1.18, lorry: .84, artic: .8, bus: .82, coach: .92, classic: .86, van: .96 };
const VIVID = { taxi: 1, police: 1, bus: 1, coach: 1, lorry: 1, artic: 1 }, pick = l => l[Math.random() * l.length | 0], LONG = { lorry: 1, artic: 1, bus: 1, coach: 1 };
const inBox = (la, lo, s, n, w, e) => la > s && la < n && lo > w && lo < e;

// What is likely to come along, given where we are and what sort of road it is
export function mix(lat, lon, rank, town) {
  const w = { hatch: 26, saloon: 19, suv: 19, classic: 1.4, super: 1.2, pickup: 3, taxi: town ? 5 : 1, police: 1, van: 9, lorry: 4, artic: 0, bus: town ? 4 : 1, coach: 0, bike: 4 };
  if (rank >= 7) Object.assign(w, { artic: 10, coach: 2.5, lorry: 6, bus: 0, bike: 2, taxi: 1 }); else if (rank === 6) w.artic = 2; else if (rank <= 3) Object.assign(w, { lorry: 1, bus: .4, van: 7 });
  if (inBox(lat, lon, 24, 60, -170, -52) || inBox(lat, lon, -48, -10, 110, 180)) Object.assign(w, { pickup: 15, suv: 27, hatch: 11, bike: 2 }); // North America, Australia
  else if (inBox(lat, lon, -12, 36, 60, 130)) { w.bike = rank >= 7 ? 6 : 30; w.pickup = 7; } else if (inBox(lat, lon, 35, 47, 5, 30)) { w.bike = 10; w.classic = 4; }
  return w;
}
export function draw(w) { let s = 0; for (const k in w) s += w[k]; s *= Math.random(); for (const k in w) if ((s -= w[k]) <= 0) return k; return 'hatch'; }
export function paint(k, lat, lon) {
  if (!VIVID[k]) return pick(COLS); if (k === 'police') return '#f2f3f4'; if (k === 'bus') return pick(inBox(lat, lon, 49.8, 61, -11, 1.8) ? ['#c21f1f', '#c21f1f', '#1f6b46'] : ['#1f5fa8', '#c21f2e', '#e3e4e2', '#2b8a57', '#e08a1e']);
  if (k === 'taxi') return inBox(lat, lon, 24, 50, -125, -66) || inBox(lat, lon, 36, 42, 26, 45) ? '#f2b90c' : inBox(lat, lon, 49.8, 61, -11, 1.8) ? '#15171a' : inBox(lat, lon, 47, 55, 5.8, 15) ? '#efe6c0' : pick(['#f2b90c', '#eceeed', '#15171a']);
  return pick(['#1d4fa0', '#b3202a', '#e8e8e4', '#2f6b4f', '#e08a1e', '#3a3f45', '#5b2a78']);
}

export class Traffic {
  constructor(scene, world, lanes) {
    this.w = world; this.l = lanes; this.cars = []; this.on = true; this.t = 0; this.km = 0; this.max = 60;
    this.f = new Fleet(scene, Object.keys(TRAFFIC), { all: 12, hatch: 26, saloon: 24, suv: 26, van: 16, pickup: 16, bike: 22 });
  }
  setOrigin(lat = 0, lon = 0) { this.cars = []; this.t = 0; this.lat = lat; this.lon = lon; }
  addTile(t) { t.km = 0; for (const p of t.paths) if (p.rank > 2 && p.kind < 3) t.km += (p.n - 1) * .0085; this.sum(); }
  dropTile(t) { this.sum(); this.cars = this.cars.filter(c => c.t !== t && c.nx?.t !== t); }
  sum() { let a = 0; for (const t of this.w.near.values()) if (!t.dead) a += t.km || 0; this.km = a / Math.max(1, this.w.near.size / 4); }
  // the test driver uses these
  pt(c, i) { return this.l.pt(c, i); } seg(c) { return this.l.seg(c); } turn(c) { return this.l.turn(c); }

  add(c, px, pz, near, far) {
    const q = this.l.at(c), d = Math.hypot(q.x - px, q.z - pz); if (d < near || d > far || c.p.kind > 3 || c.p.n < 2) return false; const k = draw(mix(this.lat, this.lon, c.p.rank, c.p.town)), K = this.f.k[k];
    for (const o of this.cars) if (Math.abs(o.x - q.x) < 40 && Math.abs(o.z - q.z) < 40 && Math.hypot(o.x - q.x, o.z - q.z) < (c.p.ow || Math.sin(o.yaw || 0) * q.dx + Math.cos(o.yaw || 0) * q.dz > 0 ? 11 + o.L + K.L : 5 + Math.max(o.L, K.L)) && Math.abs(o.h - q.h) < 4) return false;
    const r = Math.random(), fast = c.p.ow && r > (LONG[k] ? .92 : .6), off = this.l.lane(c.p, fast), p = this.l.at(c, off), rush = k === 'police' && Math.random() < .3;
    this.cars.push(Object.assign(c, { k, L: K.L, W: K.W, base: K.base, v: (SPEED[c.p.rank] || 9) * .8 * (PACE[k] || 1), acc: 0, yaw: Math.atan2(p.dx, p.dz), off, fast, r, rush, blink: 0, x: p.x - p.dx * K.base / 2, z: p.z - p.dz * K.base / 2, h: p.h + .06, rx: p.x - p.dx * K.base, rz: p.z - p.dz * K.base, rh: p.h, pitch: 0, roll: 0, spin: 0, steer: 0, nx: null, calm: 0, col: new THREE.Color(paint(k, this.lat, this.lon)) })); return true;
  }
  // On the player's own road: run along it, ahead or behind, and set a car down there going either way
  along(px, pz, near, far) {
    const me = this.me; if (!me) return false; const c = { ...me }, ahead = Math.random() < .72; if (!ahead) { if (c.p.ow) return this.behind(c, px, pz, near, far); c.dir *= -1; c.i = c.p.n - 2 - c.i; this.l.seg(c); c.u = c.len - me.u; }
    if (!this.l.advance(c, near + Math.random() * (far - near), 'main', 2)) return false;
    if (!c.p.ow) { if (Math.random() < .58) { c.dir *= -1; c.i = c.p.n - 2 - c.i; const u = c.len - c.u; this.l.seg(c); c.u = u; } }
    else if (Math.random() < .45) return this.opposite(c, px, pz, near, far);
    return this.add(c, px, pz, near * .8, far * 1.1);
  }
  behind(c, px, pz, near, far) { // one-way road: walk back along this path only
    let d = near + Math.random() * (far - near) * .5; c.u -= d; while (c.u < 0 && c.i > 0) { c.i--; this.l.seg(c); c.u += c.len; } if (c.u < 0) return false; return this.add(c, px, pz, near * .8, far);
  }
  opposite(c, px, pz, near, far) { // the other half of a dual carriageway
    const q = this.l.at(c), left = this.l.left ? 1 : -1; for (const gap of [13, 17, 22, 28, 36]) { const x = q.x - q.dz * left * gap, z = q.z + q.dx * left * gap, o = this.l.locate(x, z, q.h, Math.atan2(-q.dx, -q.dz), 1, true); if (o && o.p.ow && o.p.rank >= c.p.rank - 1) { const e = this.l.at(o); if (e.dx * q.dx + e.dz * q.dz < -.7) return this.add(o, px, pz, near * .8, far * 1.1); } } return false;
  }
  around(px, pz, near, far) { // anywhere on the streets nearby, bigger roads first
    const a = Math.random() * 6.283, d = near + Math.random() * (far - near), x = px + Math.sin(a) * d, z = pz + Math.cos(a) * d, t = this.w.tileAt(x, z); if (!t || t.state < 3) return false;
    let best = null, bs = 1e9; const lx = x - t.X, lz = z - t.Zz; for (let k = 0; k < 14; k++) { const p = t.paths[Math.random() * t.paths.length | 0]; if (!p || p.rank < 3 || p.kind > 2) continue; const i = Math.random() * (p.n - 1) | 0, o = (p.o + i) * 3, s = Math.hypot(t.pathPts[o] - lx, t.pathPts[o + 1] - lz) - p.rank * 40; if (s < bs) { bs = s; best = [p, i]; } }
    if (!best) return false; const [p, i] = best, dir = p.ow || (Math.random() < .5 ? 1 : -1); return this.add(this.l.seg({ t, p, dir, i, u: 0 }), px, pz, near, far);
  }
  // Decide in good time where to go at the end of this road: c.nx is the next stretch, false a dead end
  plan(c) { if (c.nx !== null) return c.nx; const e = { t: c.t, p: c.p, dir: c.dir, i: c.p.n - 2, u: 0 }; this.l.seg(e); const dx = (e.b[0] - e.a[0]) / e.len, dz = (e.b[1] - e.a[1]) / e.len; const how = c.k === 'artic' || c.k === 'coach' ? 'main' : 'random'; if (!this.l.turn(e, how) && !this.l.turn(e, how, 1)) return c.nx = false; /* where a big road goes on only as a driveway or a track, that is the way on */ const qx = (e.b[0] - e.a[0]) / e.len, qz = (e.b[1] - e.a[1]) / e.len; e.bend = Math.atan2(-dx * qz + dz * qx, dx * qx + dz * qz) * -1; return c.nx = e; } // bend: positive to the right
  step(c, d) { c.u += d; for (let g = 0; c.u > c.len && g < 60; g++) { c.u -= c.len; if (++c.i < c.p.n - 1) { this.l.seg(c); continue; } const n = this.plan(c); if (!n) { c.i = c.p.n - 2; this.l.seg(c); c.u = c.len; return false; } const u = c.u; c.t = n.t; c.p = n.p; c.dir = n.dir; c.i = n.i; this.l.seg(c); c.u = u; c.nx = null; c.gave = 0; } return true; }
  // The next stretch of our own line, as points [x, z, h, dx, dz, distance]
  ahead(c, D) {
    const P = [], L = this.l, off = c.off; let k = c, i = c.i, s = -c.u; for (let g = 0; g < 40 && s < D; g++) { const a = L.pt(k, i), b = L.pt(k, i + 1), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || .01, dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l; for (let u = Math.max(0, -s) + (P.length ? 2.5 : 0); u < l && s + u < D; u += 5) P.push([a[0] + dx * u - dz * off, a[1] + dz * u + dx * off, a[2] + (b[2] - a[2]) * u / l, dx, dz, s + u]); s += l; if (++i >= k.p.n - 1) { if (k !== c) break; const n = this.plan(c); c.toEnd = s; if (!n) { c.stopAt = s; break; } k = n; i = n.i; } } return P;
  }
  update(dt, car, onHit, world = NONE) {
    const px = car.pos.x, pz = car.pos.z, L = this.l, high = car.fly ? 1 : 0; this.t += dt; const fast = Math.min(1, car.speed / 30), near = high ? 60 : this.t < 3 ? 38 : 150 + 90 * fast, far = high ? 1300 : 400 + 200 * fast;
    if (this.on) {
      if (!this.me || (this.beat = (this.beat || 0) + 1) % 12 === 0) this.me = car.chute || car.fly || car.rail ? null : L.locate(px, pz, car.pos.y - .5, Math.atan2(car.vel.x + 1e-4, car.vel.z)) || L.locate(px, pz, car.pos.y - .5, 0);
      const want = this.me ? BUSY[this.me.p.rank] || 3 : 0, all = high ? this.max : Math.min(this.max, want + Math.max(4, Math.min(30, this.km * 1.8))); let mine = 0; if (this.me) for (const c of this.cars) if (c.p.rank === this.me.p.rank && !c.loose) mine++;
      for (let i = 0; i < 4; i++) { if (this.me && mine < want && this.cars.length < this.max) { if (this.along(px, pz, near, far)) mine++; } else if (this.cars.length < all) this.around(px, pz, near, high ? far : Math.min(far, 460)); }
    }
    this.you = !this.me || car.fly || car.rail || car.chute || car.speed < 1 ? null : { x: px, z: pz, h: car.pos.y - .5, yaw: Math.atan2(car.vel.x, car.vel.z), v: car.speed, p: this.me.p, dir: this.me.dir, L: car.s.L }; // the player counts as traffic when others give way
    const cars = this.cars, tick = this.tick = (this.tick || 0) + 1; for (let ci = 0; ci < cars.length; ci++) { const c = cars[ci];
      const d = Math.hypot(c.x - px, c.z - pz); if (d > far + 120 || (!this.on && d > 60) || (c.loose > 14 && d > 40)) { c.gone = true; continue; }
      if (c.loose) { c.loose += dt; const k = Math.exp(-dt * 1.1); c.vx *= k; c.vz *= k; c.w *= Math.exp(-dt * 1.4); c.x += c.vx * dt; c.z += c.vz * dt; c.yaw += c.w * dt; c.h = this.w.ground(c.x, c.z, c.h + .5, G).h; c.v = 0; c.blink = 3; c.brake = 1; }
      else {
        if ((tick + ci) % (d > 220 ? 6 : 3) === 0 || c.goal === undefined) this.think(c, car, world, d);
        c.acc += Math.max(-14 * dt, Math.min(6 * dt, c.goal - c.acc)); c.v = Math.max(0, c.v + c.acc * dt); c.brake = c.acc < -.9 || c.v < .2 ? 1 : 0;
        c.wait = c.v < .3 && !c.light ? (c.wait || 0) + dt : 0; if (c.wait > (d > 45 ? 7 : 14)) { c.gone = true; continue; } // no endless stand-offs
        if (!this.step(c, c.v * dt)) { if (!c.p.ow && !(c.dir > 0 ? c.p.e1 : c.p.e0) && !LONG[c.k]) { c.dir *= -1; c.i = 0; c.nx = null; L.seg(c); c.u = 0; } else { c.gone = true; continue; } }
        const want = L.lane(c.p, c.fast); c.off += Math.max(-1.6 * dt, Math.min(1.6 * dt, want - c.off)) * Math.min(1, c.v / 4 + (c.shift > 0 ? .5 : .15)); if (Math.abs(want - c.off) > 6) c.off = want;
        // the front axle runs along the lane and drags the back one after it
        const q = L.at(c, c.off); if (c.fx === undefined) { c.fx = q.x; c.fz = q.z; c.fh = q.h; } const sm = d > 220 ? 1 : Math.min(1, dt * 9) * .8 + .2; c.fx += (q.x - c.fx) * sm; c.fz += (q.z - c.fz) * sm; c.fh += (q.h - c.fh) * sm; let ax = c.fx - c.rx, az = c.fz - c.rz, al = Math.hypot(ax, az); if (al > c.base * 3 || al < .05) { ax = q.dx; az = q.dz; al = 1; } ax /= al; az /= al; c.rx = c.fx - ax * c.base; c.rz = c.fz - az * c.base; c.rh += (c.fh - c.rh) * Math.min(1, c.v * dt / c.base * 1.6 + (Math.abs(c.fh - c.rh) > 3 ? 1 : 0));
        c.yaw = Math.atan2(ax, az); c.x = (c.fx + c.rx) / 2; c.z = (c.fz + c.rz) / 2; if (d < 160 && (tick + ci) % 5 === 0) { const g = this.w.ground(c.x, c.z, (c.fh + c.rh) / 2 + .9, G); c.over2 = g.road ? Math.max(0, Math.min(.7, g.h - (c.fh + c.rh) / 2)) : 0; } c.lift = (c.lift || 0) + ((c.over2 || 0) - (c.lift || 0)) * Math.min(1, dt * 5); /* on top of whichever road lies uppermost where two run into each other */ c.h = (c.fh + c.rh) / 2 + .03 + c.lift; const st = Math.atan2(q.dx * az - q.dz * ax, q.dx * ax + q.dz * az); c.steer += (Math.max(-.6, Math.min(.6, st * 1.6)) - c.steer) * Math.min(1, dt * 6); c.pitch = Math.atan2(c.fh - c.rh, c.base) + Math.max(-.03, Math.min(.03, c.acc * .0055)); c.roll += ((c.k === 'bike' ? -c.steer * c.v * .11 : c.steer * c.v * .012) - c.roll) * Math.min(1, dt * 4);
      }
      if (car.water) continue; if (car.rail) this.strike(c, car, onHit); else if (d < 7 + c.L && Math.abs(car.pos.y - c.h) < 2.6) this.bump(c, car, onHit);
    }
    if (cars.some(c => c.gone)) this.cars = cars.filter(c => !c.gone); const F = this.f; F.begin();
    for (const c of this.cars) { c.spin = (c.spin + c.v * dt / .35) % 6.2832; m.compose(p.set(c.x, c.h, c.z), q.setFromEuler(e.set(-(c.loose ? 0 : c.pitch), c.yaw, c.loose ? 0 : c.roll, 'YXZ')), one); F.put(c.k, m, c.col, c.spin, c.steer, c.brake, c.rush && !c.loose ? 4 : c.blink); } F.end();
  }
  // Is there room for c in the other lane, seen from where it is now?
  room(c, other, top, car) {
    const L = this.l, v = c.v, to = L.lane(c.p, other), q = L.at(c), ox = q.x - q.dz * to, oz = q.z + q.dx * to, tight = v < 5 ? 2.2 : 9; for (const o of [...this.cars, car]) { if (o === c) continue; const x = o.x ?? o.pos.x, z = o.z ?? o.pos.z, dx = x - ox, dz = z - oz, f = dx * q.dx + dz * q.dz, vo = o === car ? car.speed : o.v; if (Math.abs(-dx * q.dz + dz * q.dx) < 1.8 && f > -(tight + c.L + (o.L || 2.2) + Math.max(0, vo - v) * (v < 6 ? 2 : 3)) && f < tight + c.L + (o.L || o.s?.L || 2.2) + Math.max(0, (other ? v : Math.max(v, top * .8)) - vo) * 2.6) return false; } return true;
  }
  // Choose an acceleration: the usual speed for this road, held back by whatever is in the way
  think(c, car, world, far) {
    const L = this.l, v = c.v, D = Math.min(95, 14 + c.L + v * 3), P = (c.stopAt = undefined, c.toEnd = undefined, this.ahead(c, D)); let top = (SPEED[c.p.rank] || 9) * (.88 + c.r * .24) * (c.fast ? 1.14 : 1) * (PACE[c.k] || 1) * (c.rush ? 1.35 : 1), gap = 1e9, dv = 0, lead = null; const nose = c.L - c.base / 2; c.light = false;
    const see = (s, vo) => { s -= nose; if (s < gap) { gap = s; dv = v - vo; } }, hit = (x, z, h, w) => { for (const q of P) { const dx = x - q[0], dz = z - q[1]; if (dx > 6 || dx < -6 || dz > 6 || dz < -6) continue; const f = dx * q[3] + dz * q[4]; if (f > 2.6 || f < -2.6 || Math.abs(-dx * q[4] + dz * q[3]) > w || Math.abs(h - q[2]) > 3) continue; const s = q[5] + f; return s > 0 ? [s, q] : null; } return null; };
    // bends, and how hard the next turn is
    for (let i = 2; i < P.length; i++) { const a = P[i - 2], b = P[i], cs = a[3] * b[3] + a[4] * b[4]; if (cs < .995) { const k = Math.acos(Math.max(-1, Math.min(1, cs))) / Math.max(6, b[5] - a[5]), u = Math.max(2.6, Math.sqrt(2.3 / k)); top = Math.min(top, Math.sqrt(u * u + 2 * 2 * Math.max(0, a[5] - 2))); } } if (c.stopAt !== undefined) { if (c.p.rank < 7) see(c.stopAt + 1, 0); }
    const n = c.nx, swing = n && c.toEnd < 55 && Math.abs(n.bend) > .45 ? Math.sign(n.bend) : 0; c.blink = swing ? (swing > 0 ? 2 : 1) : c.shift > 0 ? c.side : 0; if (c.shift > 0) c.shift -= .05;
    // red lights
    c.past = Math.max(0, (c.past || 0) - v * .05); { let to = c.len - c.u; for (let i = c.i + 1; i < c.p.n && to < 18 + v * 3.6; i++) { const sg = c.t.pathSig[c.p.o + (c.dir > 0 ? i : c.p.n - 1 - i)]; if (sg) { const line = to - 12.4 - nose; if (line < -1.5) c.past = 26; else if (!(c.past > 0) && !c.rush) { const st = light(sg, world.time); if (st === 0 || (st === 1 && line > v * v / 7)) { see(line + nose + 1.6, 0); c.light = line < 30; } break; } } if (i + 1 < c.p.n) { const a = L.pt(c, i), b = L.pt(c, i + 1); to += Math.hypot(b[0] - a[0], b[1] - a[1]); } } }
    if (world.beg && far < 90 && !c.rush) for (const q of world.beg) { const b = hit(q.x, q.z, q.h, 2.4); if (b && Math.abs(b[1][3] * q.dx + b[1][4] * q.dz) < .82 && b[0] - nose > 3.5 + v * v / 5.5) see(b[0] - 3.4, 0); } // let someone in who has waited long enough
    // people crossing, trains, everyone else on the road, and the player
    if (far < 480) { for (const [x, z, h] of world.cross) if (Math.abs(x - c.x) < 50 && Math.abs(z - c.z) < 50) { const b = hit(x, z, h, 2.3); if (b) see(b[0] - 2.5, 0); } for (const [x, z, h, u] of world.haz) if (Math.abs(x - c.x) < 60 && Math.abs(z - c.z) < 60) { const b = hit(x, z, h, u ? 1.6 : 3); if (b) see(b[0] - (u ? 2 : 5), u || 0); } }
    for (const o of this.cars) { if (o === c || Math.abs(o.x - c.x) > D + 9 || Math.abs(o.z - c.z) > D + 9) continue; const fx = Math.sin(o.yaw), fz = Math.cos(o.yaw); let b = null; for (const s of o.L > 3 ? [-1, 0, 1] : [0]) { const e = hit(o.x + fx * s * (o.L - 1), o.z + fz * s * (o.L - 1), o.h, .55 + (o.W + c.W) * .42); if (e && (!b || e[0] < b[0])) { b = e; b.k = o.L > 3 ? 1 : o.L; } } if (!b) continue; const vo = o.loose ? 0 : o.v * (fx * b[1][3] + fz * b[1][4]); if (vo < -.5) { if (Math.abs(b[0]) < 9) continue; } const g = b[0] - b.k - nose; if (g < gap) lead = o; see(b[0] - b.k, Math.max(0, vo)); }
    if (!car.fly && !car.rail && far < D + 14) { const f = V.set(0, 0, 1).applyQuaternion(car.quat); const hx = Math.sin(c.yaw), hz = Math.cos(c.yaw), behind = (car.pos.x - c.x) * hx + (car.pos.z - c.z) * hz < c.L && car.vel.x * hx + car.vel.z * hz > 1; for (const t of car.speed > 2 && !behind ? v < 1.5 ? [0, .7, 1.4, 2.1] : [0, .7] : [0]) { const b = hit(car.pos.x + car.vel.x * t, car.pos.z + car.vel.z * t, car.pos.y - .4, 1.95); if (b && !(t && v > 1.5 && b[0] - nose - car.s.L < 1.2 + v * v / 11)) { see(b[0] - car.s.L, Math.max(0, car.vel.x * b[1][3] + car.vel.z * b[1][4])); if (!t) lead = car; } } void f; }
    if (c.fast && n && (!n.p.ow || n.p.hw < 4.6) && c.toEnd < 130) { // two lanes become one: filter in where there is room, and fall in behind the car alongside where there is not
      if (this.room(c, false, top, car) || c.toEnd < 9) { c.side = L.lane(c.p, false) > c.off ? 2 : 1; c.fast = false; c.shift = 2.4; c.calm = 6; } else { const q = L.at(c), to = L.lane(c.p, false), ox = q.x - q.dz * to, oz = q.z + q.dx * to; let bf = 1e9, bv = 0; for (const o of this.cars) { if (o === c || o.loose) continue; const dx = o.x - ox, dz = o.z - oz, f = dx * q.dx + dz * q.dz; if (Math.abs(-dx * q.dz + dz * q.dx) < 1.8 && f > -1.5 && f < bf) { bf = f; bv = o.v; } } if (bf < 40) see(bf - (c.toEnd < 60 ? 5 : 3) + nose, bv); see(c.toEnd - 3, 0); } }
    // give way to anyone on a bigger road, or on an equal one coming from the nearside, before pulling out
    if (n && c.toEnd < 34 && c.toEnd > 3 && !(c.past > 0) && !c.light && (n.p.rank > c.p.rank || Math.abs(n.bend) > .5)) { const J = n.a, mine = c.toEnd / Math.max(2.5, v); for (const o of this.you && Math.hypot(this.you.x - J[0], this.you.z - J[1]) < 260 ? [this.you, ...this.cars] : this.cars) { if (o === c || o.loose || o.p === c.p && o.dir === c.dir || o !== this.you && (c.gave || 0) > 3.4) continue; const dx = J[0] - o.x, dz = J[1] - o.z, dd = Math.hypot(dx, dz); if (dd > Math.max(48, o.v * 3) || Math.abs(o.h - J[2]) > 4 || o.v < 1) continue; const cs = (dx * Math.sin(o.yaw) + dz * Math.cos(o.yaw)) / (dd || 1); if (cs < .55 && dd > 6) continue; const theirs = dd / o.v; if ((o.p.rank > c.p.rank || (o.p.rank === c.p.rank && theirs < mine)) && theirs < mine + 2.4 && theirs > mine - 2.6) { const line = c.toEnd - Math.max(3, Math.max(n.p.hw, o.p.hw || 0) - 1); if (line - nose > -1.6) { see(line, 0); c.gave = (c.gave || 0) + .05; } break; } } }
    // the same where our own road carries straight on across a bigger one
    if (c.p.rank < 6 && !c.light && !(c.past > 0) && !c.rush && c.t.pathTop) { let to = c.len - c.u; for (let i = c.i + 1; i < c.p.n && to < 34; i++) { const k = c.p.o + (c.dir > 0 ? i : c.p.n - 1 - i); if (c.t.pathTop[k] > c.p.rank && !c.t.pathSig[k]) { const top = c.t.pathTop[k], J = L.pt(c, i), line = to - nose - 5.5; if (line < -1.5 || c.over === k) { c.over = k; break; } if (c.held !== k) { c.held = k; c.wait2 = 0; } if (c.wait2 > 5) break; const mine = to / Math.max(3, v), gone = (to + 9 + c.L) / Math.max(3.5, v); for (const o of this.you ? [this.you, ...this.cars] : this.cars) { if (o === c || o.loose || o.p.rank < top || o.v < 1) continue; const dx = J[0] - o.x, dz = J[1] - o.z, dd = Math.hypot(dx, dz); if (dd > Math.max(48, o.v * 5) || Math.abs(o.h - J[2]) > 3) continue; if ((dx * Math.sin(o.yaw) + dz * Math.cos(o.yaw)) / (dd || 1) < .7 && dd > 7) continue; const theirs = dd / o.v; if (theirs < gone + 1.2 && theirs > mine - 2.2) { see(line + nose + 1, 0); if (v < 1) c.wait2 += .05; break; } } break; } if (i + 1 < c.p.n) { const a = L.pt(c, i), b = L.pt(c, i + 1); to += Math.hypot(b[0] - a[0], b[1] - a[1]); } } }
    // pass slower traffic where there is a second lane, then move back
    if (c.p.ow && c.p.hw > 4.6 && (c.calm -= .05) < 0 && !(!c.fast && n && (!n.p.ow || n.p.hw < 4.6) && c.toEnd < 150)) { const other = !c.fast, vl = !lead ? 0 : lead === car ? car.speed : lead.loose ? 0 : lead.v, slow = lead && gap < (vl < 2 ? 95 : 12 + v * 1.6) && vl < top * .86; /* round anything standing in the road, the player included, as soon as it comes into sight */ if ((!c.fast && slow) || (c.fast && c.r < .8 && gap > 60) || (c.fast && slow && c.r > .5)) { const to = L.lane(c.p, other); if (this.room(c, other, top, car)) { c.side = to > c.off ? 2 : 1; c.fast = other; c.shift = 2.4; c.calm = 4 + c.r * 5; } } }
    // intelligent-driver model
    const amax = c.k === 'bike' || c.k === 'super' ? 3 : LONG[c.k] ? 1.1 : 2, b = 2.4, s0 = 2.1, want = s0 + Math.max(0, v * (.95 + c.r * .5) + v * dv / (2 * Math.sqrt(amax * b))), room = Math.max(.25, gap); let a = amax * (1 - (v / Math.max(.5, top)) ** 4); if (v > top) a = Math.max(-3.4, (top - v) * 1.4); if (gap < 1e8) a = Math.min(a, amax * (1 - (want / room) ** 2)); c.goal = Math.max(-8.5, a);
  }
  strike(c, T, onHit) { // the player's train does not stop for cars
    const f = V.set(0, 0, 1).applyQuaternion(T.quat), dx = c.x - T.pos.x, dz = c.z - T.pos.z, a = dx * f.x + dz * f.z, r = -dx * f.z + dz * f.x; if (Math.abs(c.h - T.pos.y) > 4 || a > T.s.L + c.L * .7 || a < -T.s.L || Math.abs(r) > 1.5 + c.W || c.hitBy > this.t) return; if (!c.loose) { c.loose = .01; c.w = 0; } const s = r < 0 ? -1 : 1, v = T.speed; c.hitBy = this.t + .6; c.vx = f.x * v * .7 - f.z * s * (3 + v * .25); c.vz = f.z * v * .7 + f.x * s * (3 + v * .25); c.w = s * (1 + v * .12); if (v > 2) onHit(Math.min(8, v * .4));
  }
  bump(c, car, onHit) {
    const s = Math.sin(c.yaw), k = Math.cos(c.yaw), f = V.set(0, 0, 1).applyQuaternion(car.quat), M = MASS[c.k] || 1350, R = c.W + (car.s.W || .93) - .02, n = Math.max(1, Math.ceil((c.L - c.W) / c.W)), La = c.L - c.W, l = Math.max(.2, car.s.L - .95), kb = Math.max(1, Math.ceil(l / 1.2));
    for (let ia = -n; ia <= n; ia++) for (let ib = -kb; ib <= kb; ib++) {
      const a = La * ia / n, b = l * ib / kb, ox = c.x + s * a, oz = c.z + k * a, mx = car.pos.x + f.x * b, mz = car.pos.z + f.z * b; let dx = mx - ox, dz = mz - oz; const d = Math.hypot(dx, dz); if (d >= R || d < .01) continue; dx /= d; dz /= d;
      if (!c.loose) { c.loose = .01; c.vx = s * c.v; c.vz = k * c.v; c.w = 0; } const pen = R - d, sh = M / (M + car.s.mass); car.pos.x += dx * pen * sh; car.pos.z += dz * pen * sh; c.x -= dx * pen * (1 - sh); c.z -= dz * pen * (1 - sh);
      const vn = (car.vel.x - c.vx) * dx + (car.vel.z - c.vz) * dz; if (vn >= 0) continue; const j = -1.25 * vn / (1 / car.s.mass + 1 / M); car.impulse(dx * j, 0, dz * j, (f.x * b - dx * .9) * .5, 0, (f.z * b - dz * .9) * .5); c.vx -= dx * j / M; c.vz -= dz * j / M; const rx = s * a + dx * .9, rz = k * a + dz * .9; c.w += Math.max(-5, Math.min(5, (rz * -dx - rx * -dz) * j / (M * 2))); onHit(-vn);
    }
  }
}
const NONE = { cross: [], haz: [], time: 0 };
const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1), V = new THREE.Vector3(), G = { h: 0 };
