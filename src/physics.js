// Rigid-body car on four spring-damper wheels. Local axes: +z forward, +y up, +x left.
import { Vector3, Quaternion, Matrix4 } from '../vendor/three.core.js';
import { clamp, lerp } from './geo.js';

export const SPECS = {
  coupe: { name: 'Meridian GT', note: 'Rear drive, quick, loves a mountain pass', mass: 1380, power: 330e3, force: 10500, mu: 1.28, off: .62, k: 62000, c: 5200, rest: .30, travel: .22, radius: .34, track: .80, base: 1.32, com: .50, front: .15, drag: .40, brake: 1, L: 2.2, W: .93, H: 1.28 },
  hatch: { name: 'Tarmac Hopper', note: 'Four-wheel drive, light, happy on gravel', mass: 1190, power: 235e3, force: 10800, mu: 1.18, off: .84, k: 46000, c: 4300, rest: .36, travel: .28, radius: .34, track: .78, base: 1.27, com: .52, front: .5, drag: .42, brake: .95, L: 2.0, W: .9, H: 1.46 },
  super: { name: 'Vento S', note: 'Mid-engined and fierce, glued to the road', mass: 1420, power: 520e3, force: 14200, mu: 1.45, off: .55, k: 78000, c: 6000, rest: .24, travel: .15, radius: .35, track: .80, base: 1.36, com: .42, front: .3, drag: .36, brake: 1.12, L: 2.23, W: .98, H: 1.14 },
  saloon: { name: 'Regent E', note: 'Big electric cruiser, smooth and quiet', mass: 2050, power: 380e3, force: 15500, mu: 1.2, off: .62, k: 88000, c: 8200, rest: .32, travel: .24, radius: .36, track: .81, base: 1.5, com: .46, front: .45, drag: .34, brake: 1, L: 2.42, W: .92, H: 1.45, ev: 1 },
  classic: { name: 'Pippin 600', note: 'Tiny sixties runabout, fits anywhere', mass: 640, power: 52e3, force: 4300, mu: 1.08, off: .66, k: 26000, c: 2300, rest: .28, travel: .22, radius: .28, track: .62, base: .95, com: .47, front: 0, drag: .34, brake: .9, L: 1.57, W: .73, H: 1.34 },
  pickup: { name: 'Drover 250', note: 'Workhorse with a bed and plenty of pull', mass: 2350, power: 290e3, force: 19000, mu: 1.04, off: .92, k: 80000, c: 7600, rest: .42, travel: .34, radius: .41, track: .85, base: 1.72, com: .64, front: .4, drag: .62, brake: .95, L: 2.72, W: .98, H: 1.86 },
  van: { name: 'Wayfarer', note: 'Camper van, in no hurry at all', mass: 1750, power: 88e3, force: 8600, mu: 1.0, off: .66, k: 64000, c: 6200, rest: .32, travel: .26, radius: .34, track: .80, base: 1.42, com: .62, front: 0, drag: .74, brake: .9, L: 2.46, W: .93, H: 2.08 },
  bus: { name: 'Omnibus 12', note: 'Eleven metres of city bus. Swing wide', mass: 9600, power: 330e3, force: 46000, mu: 1.0, off: .5, k: 330000, c: 36000, rest: .34, travel: .24, radius: .48, track: 1.03, base: 2.85, com: .92, front: 0, drag: 2.4, brake: .95, L: 5.6, W: 1.24, H: 3.05, tyre: .15 },
  racer: { name: 'Monoposto 3.0', note: 'Single-seat racer. Tarmac only', mass: 780, power: 560e3, force: 12800, mu: 1.85, off: .4, k: 70000, c: 4600, rest: .2, travel: .1, radius: .34, track: .76, base: 1.5, com: .32, front: 0, drag: .5, brake: 1.3, L: 2.4, W: .92, H: 1.02, tyre: .17 },
  hyper: { name: 'Tempest 1700', note: 'Hypercar. 490 km/h flat out, 620 on boost', mass: 1290, power: 1270e3, force: 20500, mu: 1.72, off: .45, k: 104000, c: 8600, rest: .28, travel: .21, down: 1.15, radius: .355, track: .79, base: 1.4, com: .40, front: .38, drag: .345, brake: 1.4, L: 2.36, W: .99, H: 1.09, tyre: .135 },
  truck: { name: 'Atlas 4x4', note: 'Long suspension, climbs nearly anything', mass: 1950, power: 250e3, force: 19500, mu: 1.05, off: .98, k: 58000, c: 6400, rest: .46, travel: .38, radius: .43, track: .84, base: 1.42, com: .62, front: .5, drag: .62, brake: .95, L: 2.25, W: .97, H: 1.9 },
};
// Ways a car can handle. grip, loose: on the road and off it; front, rear: share of the sideways grip; help: how firmly the car is kept
// turning as the wheels point; side: how quickly a sideways slide is killed; tc: most of the grip the engine may use; abs: most the brakes
// may; turn, lock: how far the wheels can be turned at speed; counter: steering into a slide by itself; peak: slip angle where the tyre
// grips best; fall: grip left beyond it; yaw: how soon a spin dies down; glide: scraping along a wall without being caught by it
export const HANDLING = {
  easy: { grip: 1.22, loose: 1.22, front: 1, rear: 1, help: 7, side: 2.4, tc: .72, abs: 1, turn: 12.4, lock: .012, top: .56, counter: .35, peak: .105, fall: .8, yaw: .9, glide: 1 },
  real: { grip: 1.12, loose: 1.02, front: 1, rear: 1.1, help: 3.4, side: 1.15, tc: .8, abs: .86, turn: 11.6, lock: .018, top: .56, counter: .4, peak: .1, fall: .9, yaw: 1.5, glide: .4 },
  sport: { grip: 1.2, loose: .98, front: 1.03, rear: 1.05, help: 1.5, side: .5, tc: .92, abs: .92, turn: 13, lock: .035, top: .58, counter: .5, peak: .095, fall: .88, yaw: 1.3, glide: .3 },
  rally: { grip: 1.02, loose: 1.45, front: 1.04, rear: .98, help: 1.7, side: .5, tc: .95, abs: .9, turn: 13, lock: .06, top: .6, counter: .6, peak: .14, fall: .94, yaw: 1.4, glide: .5 },
  drift: { grip: 1.08, loose: 1, front: 1.12, rear: .74, help: 0, side: 0, tc: 1.3, abs: .9, turn: 13, lock: .14, top: .62, counter: .86, peak: .12, fall: .97, yaw: 2.3, glide: .3 },
  ice: { grip: 1, loose: 1, front: 1, rear: 1, help: 0, side: 0, tc: 9, abs: 1, turn: 13, lock: .075, top: .58, counter: .55, peak: .105, fall: .8, yaw: .9, glide: 0 },
};
// With the car driving itself the same tyres are in steadier hands: it never asks for more than they give
const STEADY = { help: 7, side: 2.6, tc: .7, abs: .9, rear: 1.08, counter: .3, turn: 12.4, lock: .012, yaw: 1.6, fall: .92, peak: .1, glide: 1 };
const G = 9.81, v1 = new Vector3(), v2 = new Vector3(), v3 = new Vector3(), up = new Vector3(), fwd = new Vector3(), n = new Vector3(), wf = new Vector3(), ws = new Vector3(), P = new Vector3(), F = new Vector3(), T = new Vector3(), r = new Vector3(), f = new Vector3(), q1 = new Quaternion(), LEFT = new Vector3();
const curve = (x, fall) => { const a = Math.abs(x), y = a < 1 ? a * (1.5 - .5 * a * a) : Math.max(fall, 1 - .05 * (a - 1)); return x < 0 ? -y : y; };

export class CarBody {
  constructor(spec) {
    this.pos = new Vector3(); this.vel = new Vector3(); this.ang = new Vector3(); this.quat = new Quaternion(); this.steer = 0; this.chute = false; this.boost = 1; this.goal = null; this.handle('easy');
    this.wheels = [0, 1, 2, 3].map(i => ({ x: i & 1 ? -1 : 1, z: i < 2 ? 1 : -1, comp: 0, contact: false, slip: 0, spin: 0, g: { h: 0 }, pt: new Vector3() })); this.setSpec(spec);
  }
  // mode: a name from HANDLING; aid: the car is driving itself
  handle(mode, aid = false) { this.mode = HANDLING[mode] ? mode : 'easy'; this.aid = aid; this.H = aid ? { ...HANDLING[this.mode], ...STEADY } : HANDLING[this.mode]; }
  get easy() { return this.mode === 'easy'; }
  setSpec(s) { this.s = s; const m = s.mass; this.I = new Vector3(m / 12 * (s.H ** 2 + (2 * s.L) ** 2), m / 12 * ((2 * s.W) ** 2 + (2 * s.L) ** 2) * 1.05, m / 12 * ((2 * s.W) ** 2 + s.H ** 2) * 1.7); }
  place(x, y, z, heading) { this.pos.set(x, y + this.s.com + .1, z); this.vel.set(0, 0, 0); this.ang.set(0, 0, 0); this.quat.setFromAxisAngle(v1.set(0, 1, 0), heading); this.wet = 0; this.over = 0; this.lost = 0; this.parked = true; this.floor = null; this.sx = undefined; }
  get speed() { return this.vel.length(); }
  addForce(fv, pt) { F.add(fv); T.add(v3.copy(pt).sub(this.pos).cross(fv)); }
  velAt(pt, out) { return out.copy(pt).sub(this.pos).cross(this.ang).negate().add(this.vel); }
  impulse(jx, jy, jz, rx, ry, rz) {
    const m = this.s.mass; this.vel.x += jx / m; this.vel.y += jy / m; this.vel.z += jz / m;
    this.ang.y += (rz * jx - rx * jz) / this.I.y;
  }
  update(dt, inp, world) {
    this.hit = 0; const k = Math.max(1, Math.ceil(dt * 240)), h = dt / k; for (let i = 0; i < k; i++) this.step(h, inp, world);
    this.lost = this.astray ? (this.lost || 0) + dt : 0; const wet = this.wheels.filter(w => w.g.water && w.contact).length > 2; this.wet = wet ? (this.wet || 0) + dt : 0;
    up.set(0, 1, 0).applyQuaternion(this.quat); this.over = up.y < .25 && this.speed < 4 ? (this.over || 0) + dt : 0;
  }
  // The ground at a spot of the car. Behind the wall of a tunnel there is no floor, only the mountain on top: the tunnel floor goes on there
  under(world, x, z, y, o) {
    world.ground(x, z, y, o, this.pos.y); const f = this.floor; o.lost = false;
    if (o.up && f && o.h > this.pos.y + 1.4) { o.h = f.h + clamp((x - f.x) * f.gx + (z - f.z) * f.gz, -3, 3); o.road = o.tunnel = o.lost = true; o.kind = 0; o.water = o.up = false; o.cls = 0; } return o;
  }
  step(dt, inp, world) {
    const s = this.s, m = s.mass, ho = this.H; F.set(0, -m * G, 0); T.set(0, 0, 0);
    up.set(0, 1, 0).applyQuaternion(this.quat); fwd.set(0, 0, 1).applyQuaternion(this.quat);
    const vf = this.vel.dot(fwd), sp = this.vel.length(), left0 = LEFT.set(1, 0, 0).applyQuaternion(this.quat), vs = this.vel.dot(left0);
    this.vf = vf;
    if (this.chute) { // under the canopy: steady sink, steerable glide
      this.vel.y += (-13 - this.vel.y) * Math.min(1, dt * 1.6) + G * dt; const gl = 9 + inp.throttle * 9;
      this.vel.x += (fwd.x * gl - this.vel.x) * dt * .9; this.vel.z += (fwd.z * gl - this.vel.z) * dt * .9;
      this.ang.multiplyScalar(1 - 2.5 * dt); this.ang.y += inp.steer * 2.6 * dt; if (Math.abs(inp.steer) > .3) this.goal = null;
      if (this.goal) { // nobody steering: glide on to the chosen spot and line up with the road
        const g = this.goal, t = Math.max(.35, (this.pos.y - g.h - .6) / 12.5), dx = g.x - this.pos.x, dz = g.z - this.pos.z, k = Math.min(1, dt * 3.2), l = Math.hypot(dx, dz) / t, c = l > 30 ? 30 / l : 1; this.vel.x += (dx / t * c - this.vel.x) * k; this.vel.z += (dz / t * c - this.vel.z) * k;
        const y = Math.atan2(fwd.x, fwd.z), e = Math.atan2(Math.sin(g.a - y), Math.cos(g.a - y)); this.ang.y += (e * 1.6 - this.ang.y) * Math.min(1, dt * 4);
      }
      T.addScaledVector(v2.copy(up).cross(v3.set(0, 1, 0)), m * 7);
    }
    // steering: lock shrinks with speed, plus automatic counter-steer in a slide
    const slide = sp > 4 && vf > 2 ? Math.atan2(vs, vf) : 0, lim = Math.min(ho.top, Math.atan(2 * s.base * ho.turn / Math.max(1, vf * vf)) + ho.lock);
    const target = inp.wheel != null ? clamp(inp.wheel, -.6, .6) : clamp(inp.steer * lim + clamp(slide, -.6, .6) * ho.counter, -.62, .62); this.steer += clamp(target - this.steer, -dt * 3.4, dt * 3.4);
    // pedals: brake becomes reverse once stopped
    let drive = inp.throttle, brake = inp.brake; if (inp.brake > 0 && vf < 1.2 && inp.throttle < .1) { drive = vf > -11 ? -.55 * inp.brake : 0; brake = 0; } if (inp.throttle > 0 && vf < -1.2) { brake = inp.throttle; drive = 0; }
    const boost = inp.boost && this.boost > 0 && drive > 0; this.boosting = boost;
    this.boost = clamp(this.boost + (boost ? -dt / 5 : dt / 9), 0, 1); if (boost && this.boost < .01) this.boost = -.0001;
    const eng = drive * Math.min(s.force * (boost ? 1.35 : 1), s.power * (boost ? 1.9 : 1) / Math.max(3, Math.abs(vf))) * .92;
    const idle = Math.abs(inp.throttle) + inp.brake < .02; if (!idle || this.chute) this.parked = false;
    let grounded = 0, bank = false; this.offroad = 0;
    for (const w of this.wheels) {
      const front = w.z > 0; P.set(w.x * s.track, .04, w.z * s.base).applyQuaternion(this.quat).add(this.pos); w.contact = false;
      const g = this.under(world, P.x, P.z, P.y - s.radius, w.g); if (!g.ok) { if (P.y - s.radius < g.h) this.vel.y = Math.max(this.vel.y, 0); }
      const e = .35, hx = this.under(world, P.x + e, P.z, P.y - s.radius, G1).h, hz = this.under(world, P.x, P.z + e, P.y - s.radius, G1).h, sink = g.water ? 1.2 : 0;
      n.set(clamp((g.h - hx) / e, -2.2, 2.2), 1, clamp((g.h - hz) / e, -2.2, 2.2)).normalize();
      const un = up.dot(n); w.pt.set(P.x, g.h, P.z); if (un < .25) { w.comp = 0; continue; }
      const dist = (P.y - g.h + sink) * n.y / un, comp = s.rest + s.radius - dist; w.comp = comp; w.slip = 0;
      if (comp <= 0) continue;
      grounded++; w.contact = true; if (!g.road) this.offroad++;
      this.velAt(w.pt, v2); const vn = v2.dot(n); let N = s.k * comp - s.c * vn; if (comp > s.travel) N += s.k * 5 * (comp - s.travel) - s.c * 1.5 * Math.min(0, vn); if (vn > .4 && comp > s.travel * .7) N *= .35; N = clamp(N, 0, m * G * (g.up ? 1.6 : 5)); // run into a bank steeper than a wheel can climb, the car is lifted out of it, not thrown
      this.addForce(f.copy(n).multiplyScalar(N), w.pt);
      // tyre
      const a = front ? this.steer : 0; wf.set(Math.sin(a), 0, Math.cos(a)).applyQuaternion(this.quat); wf.addScaledVector(n, -wf.dot(n)).normalize(); ws.copy(n).cross(wf);
      const lv = v2.dot(wf), sv = v2.dot(ws), surf = (g.water ? .3 : g.road ? (g.kind === 3 ? lerp(s.off, s.mu, .35) : s.mu) : g.cls === 6 ? .35 : g.cls === 4 ? s.off * .8 : s.off) * (g.water ? 1 : g.road ? ho.grip : ho.loose) * (1 - .16 * (this.slick || 0));
      let grip = surf * Math.min(N, m * G * .8), latGrip = grip * (front ? ho.front : ho.rear); const hb = inp.hand && !front;
      let fx = eng * (front ? s.front : 1 - s.front) / 2; fx = clamp(fx, -ho.tc * grip, ho.tc * grip); const hold = m / 4 / dt * .25;
      if (brake > 0) fx -= Math.sign(lv) * Math.min(Math.min(brake * s.brake, ho.abs * Math.max(1, s.brake)) * grip * (front ? 1 : .75), Math.abs(lv) * hold);
      if (hb) { fx = -Math.sign(lv) * Math.min(grip * .55, Math.abs(lv) * hold); latGrip *= .6; }
      else if (idle) fx -= Math.sign(lv) * Math.min((sp < 1.5 || this.parked ? .8 : .035) * grip, Math.abs(lv) * hold);
      const over = Math.abs(fx) / (grip + 1); fx = clamp(fx, -grip, grip);
      const al = Math.atan2(sv, Math.max(Math.abs(lv), 2.4)), x = al / (g.road ? ho.peak : ho.peak * 1.52); let fy = -latGrip * curve(x, ho.fall) * Math.sqrt(Math.max(.2, 1 - (fx / (grip + 1)) ** 2 * .85));
      fy = clamp(fy, -Math.abs(sv) * hold * 1.6, Math.abs(sv) * hold * 1.6);
      w.slip = Math.max(sp > 4 ? Math.max(0, Math.abs(x) - 1.15) * Math.min(1, sp / 12) : 0, over > 1.12 && sp < 40 ? over - 1.1 : 0, hb && sp > 3 ? .8 : 0);
      f.copy(wf).multiplyScalar(fx).addScaledVector(ws, fy); F.add(f);
      // act part-way up towards the centre of mass so hard cornering leans rather than rolls the car
      r.copy(w.pt).sub(this.pos); const rh = r.dot(up); r.addScaledVector(up, -rh * .72); T.add(v3.copy(r).cross(f));
      const drag = g.water ? 900 : g.road ? 0 : 26; if (drag) this.addForce(f.copy(v2).multiplyScalar(-drag), w.pt);
      // a steep bank is not a ramp: taken fast, it swallows the speed instead of throwing the car over the roofs
      if (!g.road && n.y < .98 && v2.x * n.x + v2.z * n.z < 0) { const hv = Math.hypot(v2.x, v2.z), much = hv - 13, rise = -(v2.x * n.x + v2.z * n.z) / n.y / (hv + .1); if (much > 0) { const k = m * 1.2 * clamp((rise - .2) / .3, 0, 1) * much / hv; F.x -= v2.x * k; F.z -= v2.z * k; if (rise > .3) bank = true; } }
      const target = hb ? 0 : lv + (over > 1.1 && drive ? Math.sign(eng) * 9 * Math.min(1, over - 1) : 0); w.spin = target / s.radius;
    }
    this.grounded = grounded;
    if (ho.help && grounded > 2 && !this.chute) { // stability help: turn as fast as the wheels point, no faster, and do not slide sideways
      const hb = inp.hand, want = clamp(vf * Math.tan(this.steer) / (2 * s.base), -13.5 / Math.max(3, Math.abs(vf)), 13.5 / Math.max(3, Math.abs(vf))), k = hb ? Math.min(1.2, ho.help) : ho.help * Math.min(1, sp / 5); T.addScaledVector(up, (want - this.ang.dot(up)) * this.I.y * k);
      if (!hb && sp > 3) F.addScaledVector(left0, -vs * m * ho.side);
    } else if (this.easy && !grounded && !this.chute) T.addScaledVector(v2.copy(up).cross(v3.set(0, 1, 0)), m * 3);
    if (!grounded && !this.chute) { // gentle air control and self-righting
      T.addScaledVector(v2.copy(up).cross(v3.set(0, 1, 0)), m * 1.1); T.addScaledVector(up, inp.steer * m * .5);
      for (const w of this.wheels) w.spin += (inp.throttle * 60 - w.spin * .2) * dt;
    }
    if (this.chute && grounded) { this.chute = false; this.landed = true; }
    F.addScaledVector(this.vel, -s.drag * sp - .012 * m * (grounded ? 1 : 0)); if (grounded) F.addScaledVector(up, -(s.down ?? .45) * sp * sp);
    // shell against ground
    for (let i = 0; i < 8; i++) {
      P.set(i & 1 ? s.W * .9 : -s.W * .9, i & 4 ? s.H - s.com - .08 : -s.com + s.radius * .75, i & 2 ? s.L * .93 : -s.L * .93).applyQuaternion(this.quat).add(this.pos);
      // only surfaces the shell has just touched count, or those that lie under the middle of the car, never a deck passing overhead
      const g = this.under(world, P.x, P.z, P.y - .4, G1), pen = g.h - (g.water ? 1.2 : 0) - P.y; if (pen <= 0 || pen > .6 && (g.up || g.h > this.pos.y) || !g.ok) continue;
      this.velAt(P, v2); const N = clamp(m * 160 * pen - m * 9 * v2.y, 0, m * 60) * (v2.y > .3 ? .25 : 1); f.set(0, N, 0); const hs = Math.hypot(v2.x, v2.z);
      if (hs > .1) { const mu = Math.min(.45 * N, hs * m / 8 / dt * .3); f.x = -v2.x / hs * mu; f.z = -v2.z / hs * mu; } this.addForce(f, P); this.hit = Math.max(this.hit, Math.min(6, -v2.y * .5)); this.scrape = hs;
    }
    this.vel.addScaledVector(F, dt / m);
    q1.copy(this.quat).conjugate(); T.applyQuaternion(q1); v2.copy(this.ang).applyQuaternion(q1); v2.x += T.x / this.I.x * dt; v2.y += T.y / this.I.y * dt; v2.z += T.z / this.I.z * dt;
    const yd = inp.hand ? .15 : grounded ? ho.yaw : .3; v2.x *= 1 - .6 * dt; v2.z *= 1 - .6 * dt; v2.y *= 1 - yd * dt; this.ang.copy(v2.applyQuaternion(this.quat)); if (this.ang.lengthSq() > 64) this.ang.setLength(8);
    if (bank && this.vel.y > 8.5) this.vel.y = 8.5; const y0 = this.pos.y; this.pos.addScaledVector(this.vel, dt); this.rest(world, y0); const w = this.ang, q = this.quat; q1.set(w.x * dt / 2, w.y * dt / 2, w.z * dt / 2, 0).multiply(q); q.set(q.x + q1.x, q.y + q1.y, q.z + q1.z, q.w + q1.w).normalize();
    this.solids(world);
  }
  // However fast it comes down, and whichever way up, the middle of the car never passes through what it was above a moment ago
  rest(world, y0) {
    const p = this.pos, v = this.vel, g = this.under(world, p.x, p.z, y0 - .4, G2); if (!g.ok) return; const e = 1, slope = () => { const a = this.under(world, p.x + e, p.z, y0 - .4, G1).h - g.h, b = this.under(world, p.x, p.z + e, y0 - .4, G1).h - g.h; return [clamp(a / e, -.7, .7), clamp(b / e, -.7, .7)]; };
    if (g.tunnel) { if (!g.lost) { const f = this.floor ||= { n: 0, gx: 0, gz: 0 }; if (f.n-- <= 0) { f.n = 12; const [a, b] = slope(); f.gx = clamp(a, -.12, .12); f.gz = clamp(b, -.12, .12); } f.h = g.h; f.x = p.x; f.z = p.z; } const top = g.h + 4.2; if (y0 <= top + .05 && p.y > top) { p.y = top; if (v.y > 0) v.y *= -.1; } } else if (!g.up) this.floor = null;
    this.astray = !!g.lost; const low = g.h - (g.water ? 1.2 : 0) + .2; if (p.y >= low) return; const [a, b] = slope(), up = clamp(a * v.x + b * v.z, 0, 8); if (v.y < up) { this.hit = Math.max(this.hit, Math.min(7, (up - v.y) * .3)); v.y = up; } p.y = low;
  }
  // Pushed by another car, or simply very fast, it may be behind a wall before the wall is asked: put it back on its own side
  hem(world, t) {
    const p = this.pos, ox = this.sx, oz = this.sz, dx = p.x - ox, dz = p.z - oz, d = Math.hypot(dx, dz); if (!(d > .25 && d < 9)) return; const s = this.s, y0 = p.y - s.com + .35, y1 = p.y + s.H - s.com, W = t.walls; let first = 1, hx = 0, hz = 0;
    for (const u of d > 3 ? [0, .5, 1] : [0, 1]) { const [a, b] = world.nearCells(t, t.wallGrid, ox + dx * u - t.X, oz + dz * u - t.Zz); for (let k = a; k < b; k++) { const i = t.wallGrid.list[k] * 6; if (W[i + 4] > y1 || W[i + 5] < y0) continue; const ax = W[i] + t.X - ox, az = W[i + 1] + t.Zz - oz, ex = W[i + 2] - W[i], ez = W[i + 3] - W[i + 1], D = dx * ez - dz * ex; if (Math.abs(D) < 1e-6) continue; const q = (ax * ez - az * ex) / D, r = (ax * dz - az * dx) / D; if (q > 0 && q < first && r >= 0 && r <= 1) { first = q; const l = Math.hypot(ex, ez), sg = D > 0 ? 1 : -1; hx = -ez / l * sg; hz = ex / l * sg; } } }
    if (first === 1) return; const vn = this.vel.x * hx + this.vel.z * hz; p.x = ox + dx * first + hx * .3; p.z = oz + dz * first + hz * .3; if (vn < 0) { this.vel.x -= vn * 1.1 * hx; this.vel.z -= vn * 1.1 * hz; this.hit = Math.max(this.hit, -vn); }
  }
  solids(world) { // walls and tree trunks, resolved in plan view with a row of discs
    let t = world.tileAt(this.pos.x, this.pos.z); const s = this.s; if (!t || !t.wallGrid || t.state < 2) { this.sx = undefined; return; } this.hem(world, t); const t0 = t;
    fwd.set(0, 0, 1).applyQuaternion(this.quat); const R = s.W + .02, y0 = this.pos.y - s.com + .35, y1 = this.pos.y + s.H - s.com;
    const nd = Math.max(1, Math.ceil((s.L - R) / R)); for (let c = -nd; c <= nd; c++) {
      const o = c / nd * (s.L - R); t = t0; let cx = this.pos.x + fwd.x * o - t.X, cz = this.pos.z + fwd.z * o - t.Zz; if (cx < 0 || cz < 0 || cx > t.S || cz > t.S) { const n = world.tileAt(cx + t.X, cz + t.Zz); if (n?.wallGrid && n.state >= 2) { cx += t.X - n.X; cz += t.Zz - n.Zz; t = n; } } // the nose may be over the edge of the map tile already
      const push = (nx, nz, pen, e) => {
        this.pos.x += nx * pen; this.pos.z += nz * pen; cx += nx * pen; cz += nz * pen; const rx = cx + t.X - nx * R - this.pos.x, rz = cz + t.Zz - nz * R - this.pos.z;
        const vx = this.vel.x + this.ang.y * rz, vz = this.vel.z - this.ang.y * rx, vn = vx * nx + vz * nz; if (vn >= 0) return;
        const rn = rz * nx - rx * nz, j = -(1 + e) * vn / (1 / s.mass + rn * rn / this.I.y); const tx = -nz, tz = nx, vt = vx * tx + vz * tz, jt = clamp(-vt * s.mass * lerp(.2, .06, this.H.glide), -j * .3, j * .3); if (this.H.glide > .3 && Math.abs(vt) > Math.abs(vn) * 1.2) { const y = Math.atan2(tx * Math.sign(vt), tz * Math.sign(vt)), e = Math.atan2(Math.sin(y - Math.atan2(fwd.x, fwd.z)), Math.cos(y - Math.atan2(fwd.x, fwd.z))); this.ang.y += clamp(e, -.6, .6) * Math.min(1, -vn * .5) * this.H.glide; }
        this.impulse(nx * j + tx * jt, 0, nz * j + tz * jt, rx, 0, rz); this.hit = Math.max(this.hit, -vn);
      };
      let [a, b] = world.nearCells(t, t.wallGrid, cx, cz); const W = t.walls;
      for (let k = a; k < b; k++) {
        const i = t.wallGrid.list[k] * 6; if (W[i + 4] > y1 || W[i + 5] < y0) continue; const ex = W[i + 2] - W[i], ez = W[i + 3] - W[i + 1], L2 = ex * ex + ez * ez || 1, u = clamp(((cx - W[i]) * ex + (cz - W[i + 1]) * ez) / L2, 0, 1), dx = cx - W[i] - ex * u, dz = cz - W[i + 1] - ez * u, d = Math.hypot(dx, dz);
        if (d < R && d > 1e-5) push(dx / d, dz / d, R - d, .15);
      }
      if (!t.treeGrid) continue; [a, b] = world.nearCells(t, t.treeGrid, cx, cz); const A = t.treeCol;
      for (let k = a; k < b; k++) { const i = t.treeGrid.list[k] * 4, dx = cx - A[i], dz = cz - A[i + 1], d = Math.hypot(dx, dz), rr = R + A[i + 3]; if (d < rr && d > 1e-5 && y0 < A[i + 2] + 5 && y1 > A[i + 2]) push(dx / d, dz / d, rr - d, .1); }
    }
    this.sx = this.pos.x; this.sz = this.pos.z;
  }
}
const G1 = { h: 0 }, G2 = { h: 0 };
