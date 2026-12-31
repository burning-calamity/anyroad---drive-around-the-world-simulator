// Flying. Lift, drag, stall and gravity act on a point; the attitude is steered by a fly-by-wire controller.
// Easy: the stick asks for a bank angle and a climb angle, and letting go returns to straight flight.
// Realistic: the stick asks for roll rate and pull, so loops and rolls work and nothing levels itself.
// Local axes as for the car: +z forward, +y up, +x left.
import { Vector3, Quaternion } from '../vendor/three.core.js';
import { clamp, lerp } from './geo.js';

// vs: stall speed, vmax, a0: thrust, roll and pitch rates, gear: height of the body above the wheels, span: half, hard: touchdown limit
export const PLANES = {
  prop: { name: 'Skylark', note: 'Four-seat trainer. Slow and forgiving', vs: 23, vmax: 68, a0: 3.4, roll: 1.4, pitch: .9, bank: 55, gmax: 3.4, gear: 1.35, span: 5.5, len: 3.9, hard: 6, fixed: 1, need: 450, prop: 1 },
  biplane: { name: 'Barnstormer', note: 'Open-cockpit biplane, made for loops', vs: 19, vmax: 64, a0: 5.2, roll: 2.8, pitch: 1.7, bank: 65, gmax: 5, gear: 1.45, span: 4.4, len: 3.4, hard: 6.5, fixed: 1, need: 300, prop: 1 },
  biz: { name: 'Swift Six', note: 'Business jet, quick and tidy', vs: 45, vmax: 235, a0: 4.4, roll: 1.2, pitch: .55, bank: 50, gmax: 2.6, gear: 1.9, span: 7.7, len: 9, hard: 6, need: 1200 },
  jet: { name: 'Skyliner', note: 'Airliner for a hundred and fifty', vs: 58, vmax: 245, a0: 3.1, roll: .62, pitch: .34, bank: 35, gmax: 2.2, gear: 3.6, span: 17.9, len: 19, hard: 6, need: 1800 },
  jumbo: { name: 'Sky Queen', note: 'Four engines and an upper deck', vs: 64, vmax: 250, a0: 2.7, roll: .45, pitch: .26, bank: 30, gmax: 2, gear: 5.9, span: 33, len: 35, hard: 6, need: 2300 },
  dart: { name: 'Nightjar', note: 'Mach 3 and climbing. The higher, the faster', vs: 76, vmax: 740, low: 390, a0: 10.5, burner: 1, roll: 2.1, pitch: .95, bank: 62, gmax: 5, gear: 2.5, span: 8.4, len: 15.5, hard: 8, need: 2000 },
  fighter: { name: 'Peregrine', note: 'Twin-engine jet with afterburners', vs: 56, vmax: 330, a0: 9, burner: 1, roll: 3.4, pitch: 1.3, bank: 72, gmax: 7.5, gear: 2.0, span: 5.5, len: 8.5, hard: 8, need: 1100 },
};
const G = 9.81, A0 = .27, wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), fwd = new Vector3(), up = new Vector3(), left = new Vector3(), dir = new Vector3(), acc = new Vector3(), v1 = new Vector3(), v2 = new Vector3(), q1 = new Quaternion(), GR = { h: 0 };

export class Plane {
  constructor(world, planes) { this.w = world; this.pl = planes; this.pos = new Vector3(); this.vel = new Vector3(); this.quat = new Quaternion(); this.fly = true; this.wheels = []; this.chute = false; this.boost = 0; this.grounded = 0; this.offroad = 0; this.hit = 0; this.easy = true; this.p = this.q = this.r = 0; this.throttle = 0; this.gt = 0; this.ap = null; this.dead = 0; this.set('prop'); }
  set(id) { this.id = id; const s = PLANES[id]; this.s = { ...s, L: s.len, W: s.span, H: 3, com: 0, mass: 6e4 }; }
  impulse() {} get speed() { return this.vel.length(); } get vf() { return this.vel.dot(fwd.set(0, 0, 1).applyQuaternion(this.quat)); }
  start(x, y, z, yaw, v, ground) { this.pos.set(x, y, z); this.quat.setFromAxisAngle(v1.set(0, 1, 0), yaw); this.vel.set(Math.sin(yaw) * v, 0, Math.cos(yaw) * v); this.p = this.q = this.r = 0; this.gt = 0; this.throttle = ground ? 0 : .62; this.ap = null; this.dead = 0; this.onGround = !!ground; this.gearDown = 1; this.ready = 0; this.burner = false; this.stall = false; this.agl = ground ? 0 : 400; this.air = ground ? 0 : 9; }
  under(x, z, h) { const g = this.w.ground(x, z, h, GR); if (g.ok) { this.surf = g; return g.water ? g.h - .2 : g.h; } const y = this.pl.height(x, z, h); this.surf = null; return y ?? -1e4; }
  get yaw() { fwd.set(0, 0, 1).applyQuaternion(this.quat); return Math.atan2(fwd.x, fwd.z); }
  // Ask the autopilot: { mode: 'hold' | 'goto' | 'land', ... }
  pilot(ap) { this.ap = ap; if (ap) { ap.alt ??= Math.max(this.pos.y, 60); ap.yaw ??= this.yaw; ap.v ??= clamp(this.speed, this.s.vs * 1.7, this.s.vmax * .86); } }
  // Pick a runway and which end to land from: the approach that needs the least manoeuvring
  runway(list) {
    let best = null, bs = 1e9; for (const r of list) { if (r.L < this.s.need * .7) continue; for (const [a, b] of [[r.a, r.b], [r.b, r.a]]) { const dx = (b.x - a.x) / r.L, dz = (b.z - a.z) / r.L, D = this.final(), fx = a.x - dx * D, fz = a.z - dz * D, d = Math.hypot(fx - this.pos.x, fz - this.pos.z), s = d + Math.abs(wrap(Math.atan2(fx - this.pos.x, fz - this.pos.z) - this.yaw)) * 900 + Math.abs(wrap(Math.atan2(dx, dz) - this.yaw)) * 700 - Math.min(r.L, 3000) * .4; if (s < bs) { bs = s; best = { a, b, L: r.L, dx, dz }; } } } return best;
  }
  final() { return clamp(this.s.vs * 95, 2600, 7000); }
  fly1(dt) { // autopilot: returns the bank, climb angle and speed it wants
    const a = this.ap, s = this.s, V = this.speed, yaw = Math.atan2(this.vel.x, this.vel.z), rate = V * V / (G * Math.tan(.42)); let hdg = a.yaw, alt = a.alt, v = a.v, gam = null; a.say = '';
    const ahead = (sec, off = 0) => this.under(this.pos.x + Math.sin(yaw + off) * V * sec, this.pos.z + Math.cos(yaw + off) * V * sec, 1e5), crest = Math.max(ahead(3), ahead(8), ahead(15), ahead(24), a.mode === 'land' ? -1e4 : ahead(36), a.mode === 'land' ? -1e4 : ahead(50));
    if (a.mode === 'goto') { const dx = a.x - this.pos.x, dz = a.z - this.pos.z, d = a.d = Math.hypot(dx, dz); v = Math.min(v, Math.max(s.vs * 2.2, d / 55)); if (d < Math.max(900, rate * 1.2)) a.round = true; else if (d > rate * 3.2) a.round = false; hdg = a.round ? Math.atan2(dx, dz) + 1.45 : Math.atan2(dx, dz); if (a.round) { a.say = 'Circling your destination'; v = Math.min(v, s.vmax * .6); } }
    if (a.mode === 'land') {
      const r = a.r, D = this.final(), px = this.pos.x - r.a.x, pz = this.pos.z - r.a.z, along = px * r.dx + pz * r.dz, cross = -px * r.dz + pz * r.dx, top = a.h ??= this.under(r.a.x, r.a.z, 1e5), rh = Math.atan2(r.dx, r.dz), err = Math.abs(wrap(yaw - rh)); a.d = Math.hypot(px, pz); // cross: positive to the right of the centreline
      const vp = s.vs * 1.8, R = vp * vp / (G * Math.tan(Math.min(s.bank, 32) * .01745)) * 1.25, sd = cross < 0 ? -1 : 1; // R: a comfortable turn at pattern speed
      // The pattern: out beside the runway and past the final fix, round, and in towards the extended centre line
      if (!a.fin) {
        alt = Math.max(top + D * .0524 + 40, crest + 160); a.leg ??= along < -D * .9 - R * .5 ? 'in' : 'out'; if (a.leg === 'out' && along < -D - R * 2.4) a.leg = 'in'; else if (a.leg === 'in' && along > -D * .5) a.leg = 'out';
        if (a.leg === 'out') { const o = -(D + R * 2.8), side = Math.max(R * 1.9, Math.min(Math.abs(cross), R * 3)) * sd, gx = r.a.x + r.dx * o - r.dz * side - this.pos.x, gz = r.a.z + r.dz * o + r.dx * side - this.pos.z; hdg = Math.atan2(gx, gz); v = clamp(Math.hypot(gx, gz) / 40, s.vs * 1.8, Math.max(s.vs * 1.9, Math.min(s.vmax * .7, s.vs * 3))); }
        else { hdg = rh + clamp(cross / (V * 11), -1.25, 1.25); v = vp; }
        a.say = 'Lining up with the runway'; if (a.leg === 'in' && along < -D * .5 && Math.abs(cross) < Math.max(200, -along * .09) && err < .5) a.fin = true;
      } else if (!this.onGround && along > -D * .42 && along < 200 && Math.abs(cross) > Math.max(17, -along * .06)) { a.fin = a.flare = false; a.leg = 'out'; } // not lined up: better another try than the grass
      if (a.fin) { const d = Math.max(0, -along); hdg = rh + clamp(cross / Math.max(240, V * 9), -.6, .6); const want = top + s.gear + Math.min(D * .0524 + 40, Math.max(0, d - 60) * .0524), e = want - (this.pos.y); gam = clamp(-.0524 + e / Math.max(120, V * 4), -.16, .06); v = s.vs * 1.32; a.say = `On approach, ${Math.round(d / 100) / 10} km to touchdown`; if (d > 300 && crest > this.pos.y - 25 && this.agl < 60) gam = .06; const h = this.pos.y - s.gear - top; if (h < 4 + s.vs * .2 && along > -600) { gam = clamp(-.008 - h * .0021 + Math.max(0, -this.vel.y - 1.2) * .02, -.06, .03); v = s.vs * 1.1; a.flare = true; a.say = 'Touching down'; } if (along > r.L * .6 && !this.onGround) { a.fin = a.flare = false; a.leg = 'out'; a.say = 'Going around'; } }
    }
    if (gam === null) { const e = Math.max(alt, crest + (a.mode === 'land' ? 90 : 240)) - this.pos.y; gam = clamp(e / Math.max(260, V * 7), -.12, V > s.vs * 1.5 ? .24 : .06); if (crest > this.pos.y - 110) { gam = Math.min(.42, gam + .2); a.say = 'Climbing over high ground'; } }
    this.throttle = clamp(this.throttle + clamp((v - V) * .06 - this.dv * .35 + (gam > .05 ? .03 : 0), -.6, .6) * dt, a.flare ? 0 : .04, 1); if (a.flare) this.throttle = Math.max(0, this.throttle - dt * .6); this.brakeAir = V > v * (a.fin ? 1.06 : 1.18) && gam < .02 && !a.flare;
    return [clamp(-wrap(hdg - yaw) * (a.fin ? 3.4 : a.leg === 'in' ? 2.2 : 1.15), -1, 1) * Math.min(s.bank, 32) * .01745, gam]; // heading grows to the left, so a left turn is a negative bank
  }
  update(dt, inp) { this.hit = 0; this.event = null; if (this.dead > 0) { this.dead -= dt; this.vel.multiplyScalar(Math.exp(-dt * 3)); if (this.dead <= 0) this.event = { type: 'again' }; return this.event; } const n = Math.max(1, Math.ceil(dt * 120)), h = dt / n; for (let i = 0; i < n && !this.dead; i++) this.step(h, inp); return this.event; }
  step(dt, inp) {
    const s = this.s, P = this.pos, vel = this.vel; fwd.set(0, 0, 1).applyQuaternion(this.quat); up.set(0, 1, 0).applyQuaternion(this.quat); left.set(1, 0, 0).applyQuaternion(this.quat); const V = Math.max(.01, vel.length()), v0 = this.v0 ?? V; this.dv = (this.dv || 0) + ((V - v0) / dt - (this.dv || 0)) * Math.min(1, dt * 3); this.v0 = V;
    dir.copy(V > 2 ? vel : fwd).normalize(); const Q = (V / s.vs) ** 2, bank = Math.atan2(left.y, Math.max(up.y, this.easy ? .05 : -1)), gam = Math.asin(clamp(dir.y, -1, 1)), al = V > 2 ? Math.atan2(-vel.dot(up), Math.max(.1, vel.dot(fwd))) : 0, be = V > 2 ? Math.asin(clamp(vel.dot(left) / V, -1, 1)) : 0;
    let want = null, stick = inp.pitch || 0, st = inp.steer || 0; if (this.ap && !this.onGround) { if (Math.abs(st) > .35 || Math.abs(stick) > .35) { this.ap = null; this.event = { type: 'hands' }; } else want = this.fly1(dt); } if (!want) { this.brakeAir = false; this.throttle = clamp(this.throttle + (inp.power || 0) * dt * .55, 0, 1); }
    this.burner = !!(inp.boost && s.burner && this.throttle > .5); const over = inp.boost && !s.burner ? 1.18 : this.burner ? 1.9 : 1, brake = inp.hand || this.brakeAir;
    // forces
    const cl = al < A0 ? Math.max(-.6, al / A0) : Math.max(.3, 1 - (al - A0) * 3), gl = this.onGround ? .75 : 1, L = clamp(Q * cl * G * gl, -s.gmax * .5 * G, s.gmax * G); acc.set(0, -G, 0); v1.copy(up).addScaledVector(dir, -up.dot(dir)).normalize(); acc.addScaledVector(v1, L); acc.addScaledVector(left, -clamp(be, -.4, .4) * Q * G * .55);
    const low = !s.fixed && this.gearDown ? .5 * Math.min(2.5, Q) * .3 : 0, drag = s.a0 * (V / (s.low ? lerp(s.low, s.vmax, clamp((P.y - 1500) / 9000, 0, 1)) : s.vmax)) ** 2 + // thin air high up is what the fastest ones need
      .085 * G * Math.min(Q, 12) * cl * cl + low + (brake && !this.onGround ? 1.2 + Q * .12 : 0); acc.addScaledVector(dir, -drag); acc.addScaledVector(fwd, s.a0 * over * this.throttle * (s.prop ? 1.35 - .35 * V / s.vmax : 1)); vel.addScaledVector(acc, dt);
    if (this.bumps && !this.onGround) { const b = this.bumps; vel.y += b.y * dt; this.p += b.roll * dt * 7; this.q += b.pitch * dt * 7; this.r += b.yaw * dt * 7; } // the air is not always smooth
    // attitude
    const hold = clamp((V / s.vs - .3) * 1.6, 0, 1); let p, qn; const carry = (L - G * v2.set(0, 1, 0).dot(v1)) / Math.max(12, V);
    if (this.easy || want) {
      const bt = want ? want[0] : -st * s.bank * .01745, top = V > s.vs * 1.35 ? .52 : .2; if (want) this.gt = want[1]; else if (Math.abs(stick) > .05) this.gt = clamp(this.gt + stick * dt * (.32 + s.pitch * .3), -.62, top); else { this.gt -= clamp(this.gt, -dt * .25, dt * .25) * (Math.abs(this.gt) < .035 ? 1 : 0); this.gt = Math.min(this.gt, top); } if (V < s.vs * 1.16 && !this.onGround) this.gt = Math.min(this.gt, -.12 * (s.vs * 1.16 / V)); if (!want && !this.onGround && this.gt < -.02) { const t = this.agl / Math.max(4, -vel.y); if (t < 5 && this.agl < 220 && this.agl > 14 && !(this.runwayNear)) this.gt = Math.max(this.gt, -.09); }
      const n = clamp((Math.cos(gam) + (this.gt - gam) * V / G * 1.3) / Math.max(.35, Math.cos(bank)), -.6, s.gmax); this.need = n; p = clamp((bt - bank) * 2.4, -s.roll, s.roll) * hold; qn = (A0 * clamp(n / Math.max(Q, .3), -.5, 1) - al) * 3.6 + carry;
    } else { const n = up.y + stick * (stick > 0 ? s.gmax - 1 : 1.6 + s.gmax * .2); this.need = Math.abs(n); p = -st * s.roll * hold; qn = clamp((A0 * clamp(n / Math.max(Q, .3), -.6, 1.08) - al) * 3.6, -s.pitch * 1.6, s.pitch * 1.6) + carry; }
    let r = clamp(be * 2.6, -.6, .6) - G * left.y / Math.max(14, V) * .9; this.stall = !this.onGround && V < s.vs * 1.1 * Math.sqrt(clamp(this.need || 1, .6, 3));
    // ground
    const g0 = this.under(P.x, P.z, P.y - s.gear + 2.2), agl = this.agl = P.y - s.gear - g0; if (agl <= 0) this.touch(g0, bank, gam, dt); else if (agl > .35) { if (this.onGround && agl > .6) { this.onGround = false; this.event = { type: 'off' }; } this.air = (this.air || 0) + dt; }
    if (this.onGround) {
      const e = 4, gp = Math.atan2(this.under(P.x + fwd.x * e, P.z + fwd.z * e, P.y + 1) - this.under(P.x - fwd.x * e, P.z - fwd.z * e, P.y + 1), 2 * e), pit = Math.asin(clamp(fwd.y, -1, 1)), rot = V > s.vs * 1.02 && (stick > .1) ? Math.min(.2, .1 + stick * .1) : this.ap?.flare ? 0 : V > s.vs * 1.45 && this.throttle > .8 && this.easy ? .12 : 0; if (rot) this.gt = .14; else this.gt = 0;
      qn = clamp((gp + rot - pit) * 3, -.5, .5); p = clamp(-bank * 5, -2, 2); r = st * Math.min(1, V / 5) * (V < 16 ? .55 : 8 / V); if (this.ap?.mode === 'land') { const a = this.ap.r, cx = -(P.x - a.a.x) * a.dz + (P.z - a.a.z) * a.dx; r = clamp(wrap(Math.atan2(a.dx, a.dz) + clamp(cx / 90, -.2, .2) - Math.atan2(fwd.x, fwd.z)) * 1.6, -.3, .3); this.throttle = 0; }
      const fl = Math.hypot(vel.x, vel.z) || 1, lat = vel.x * left.x + vel.z * left.z, k = Math.min(1, dt * 7); vel.x -= left.x * lat * k; vel.z -= left.z * lat * k; const rough = this.surf && !this.surf.road, stop = (brake || this.ap?.mode === 'land' ? 4.6 : inp.power < 0 && this.throttle === 0 ? 3 : .18) + (rough ? .9 : 0), dv = Math.min(fl, stop * dt); if (this.throttle < .02 || stop > 1 || rough) { vel.x -= vel.x / fl * dv; vel.z -= vel.z / fl * dv; } if (this.ap?.mode === 'land' && fl < 1.5) { this.ap = null; this.event = { type: 'landed' }; }
    }
    const k = Math.min(1, dt * 7); this.p += (p - this.p) * k; this.q += (qn - this.q) * Math.min(1, dt * 9); this.r += (r - this.r) * k; v1.copy(fwd).multiplyScalar(this.p).addScaledVector(left, -this.q).addScaledVector(up, this.r); q1.set(v1.x * dt / 2, v1.y * dt / 2, v1.z * dt / 2, 0).multiply(this.quat); this.quat.set(this.quat.x + q1.x, this.quat.y + q1.y, this.quat.z + q1.z, this.quat.w + q1.w).normalize();
    v2.copy(P); P.addScaledVector(vel, dt); this.gearDown = s.fixed || this.onGround || (this.agl < 260 && V < s.vs * 2.3) ? 1 : 0; this.grounded = this.onGround ? 4 : 0; if (this.agl < 420 && this.solid(v2, P)) this.crash(V, 'building'); if (P.y > 14000) { P.y = 14000; vel.y = Math.min(0, vel.y); }
  }
  touch(g0, bank, gam, dt) {
    const s = this.s, vs = -this.vel.y, w = this.surf?.water; this.pos.y = g0 + s.gear; if (!this.onGround) { const lim = s.hard * (this.easy ? 1.7 : 1), nose = Math.asin(clamp(fwd.y, -1, 1)); if (vs > lim || Math.abs(bank) > (this.easy ? .75 : .45) || nose < (this.easy ? -.42 : -.2) || up.y < .3) return this.crash(vs * 2, 'ground'); if (w && this.speed > 4) return this.crash(6, 'water'); this.onGround = true; if (this.air > 2) this.event = { type: 'touch', vs, runway: !!this.surf?.road, v: this.speed }; this.air = 0; } this.vel.y = Math.max(this.vel.y, 0); if (w) this.vel.multiplyScalar(Math.exp(-dt * 1.2));
  }
  crash(v, what) { if (this.dead > 0) return; this.dead = 2.4; this.hit = Math.min(12, 4 + v * .2); this.throttle = 0; this.ap = null; this.event = { type: 'crash', what }; this.vel.multiplyScalar(.12); }
  solid(a, b) { // did the nose or a wingtip pass through a wall?
    const t = this.w.tileAt(b.x, b.z); if (!t?.wallGrid || t.state < 3) return false; const s = this.s, W = t.walls; for (const [x, z] of [[0, s.len * .9], [s.span * .92, 0], [-s.span * .92, 0]]) { v1.set(x, 0, z).applyQuaternion(this.quat); const x0 = a.x + v1.x - t.X, z0 = a.z + v1.z - t.Zz, x1 = b.x + v1.x - t.X, z1 = b.z + v1.z - t.Zz, y = b.y + v1.y; if (x1 < 0 || z1 < 0 || x1 > t.S || z1 > t.S) continue; const [i0, i1] = this.w.nearCells(t, t.wallGrid, x1, z1); for (let k = i0; k < i1; k++) { const i = t.wallGrid.list[k] * 6; if (y < W[i + 4] || y > W[i + 5] || W[i + 5] - W[i + 4] < 1.6) continue; const ex = W[i + 2] - W[i], ez = W[i + 3] - W[i + 1], f = (px, pz) => (px - W[i]) * ez - (pz - W[i + 1]) * ex, g = (px, pz) => (px - x0) * (z1 - z0) - (pz - z0) * (x1 - x0); if (f(x0, z0) * f(x1, z1) < 0 && g(W[i], W[i + 1]) * g(W[i + 2], W[i + 3]) < 0) return true; } } return false;
  }
}
