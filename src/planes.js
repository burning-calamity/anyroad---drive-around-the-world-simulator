// Aircraft: airliners high overhead with contrails, arrivals and departures lined up with real runways, a light aircraft
// or helicopter pottering about lower down, and airliners parked on the mapped aprons.
import * as THREE from 'three';
import { env } from './sky.js';
import { planeGeometry, planeMaterial } from './planemesh.js';

const LIVERY = ['#1c4f9c', '#c21f2e', '#0d7a5f', '#e07b1a', '#3b2a6b', '#0f2c4d', '#d4a017', '#1a1c20'];
// Runway pieces that lie on one line and touch, made whole again: [{ a, b, L }]
export function whole(all) {
  const absorb = (o, r) => { // stretch o over r if they lie on one line and touch
    const ux = (o.b.x - o.a.x) / o.L, uz = (o.b.z - o.a.z) / o.L, s = p => (p.x - o.a.x) * ux + (p.z - o.a.z) * uz, off = p => Math.abs((p.z - o.a.z) * ux - (p.x - o.a.x) * uz); if (off(r.a) > 30 || off(r.b) > 30) return false;
    const lo = Math.min(s(r.a), s(r.b)), hi = Math.max(s(r.a), s(r.b)); if (lo > o.L + 90 || hi < -90) return false;
    const { x, z } = o.a, from = Math.min(0, lo), to = Math.max(o.L, hi); o.a = { x: x + ux * from, z: z + uz * from }; o.b = { x: x + ux * to, z: z + uz * to }; o.L = to - from; return true;
  };
  const join = list => { const out = []; for (const r of list.sort((p, q) => q.L - p.L)) if (!out.some(o => absorb(o, r))) out.push(r); return out; };
  return join(join(all));
}
const STAND = ['jet', 'jet', 'jet', 'regional', 'jet', 'jet', 'biz'], pick = l => l[Math.random() * l.length | 0];
export class Planes {
  constructor(scenes, world) {
    this.w = world; this.scenes = scenes; this.list = []; this.on = true; this.t = 0; this.next = 0; this.seen = new Set();
    const N = { jet: [80, 10], wide: [26, 8], jumbo: [10, 6], regional: [24, 6], biz: [12, 6], prop: [8, 4], biplane: [4, 4], fighter: [4, 4], heli: [4, 4] };
    this.im = {}; // each kind exists in both scenes: near ones cast shadows and land, far ones are specks with trails
    for (const k in N) { const g = planeGeometry(k), mat = planeMaterial(k); ['near', 'far'].forEach((s, i) => { const m = new THREE.InstancedMesh(g, mat, N[k][i]); m.count = 0; m.visible = false; m.frustumCulled = false; m.castShadow = s === 'near'; m.setColorAt(0, new THREE.Color(1, 1, 1)); scenes[s].add(m); this.im[k + s] = m; }); }
    this.rotor = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 5.2, .02, 40), new THREE.MeshBasicMaterial({ color: 0x33383c, transparent: true, opacity: .16, depthWrite: false, side: THREE.DoubleSide })); this.rotor.visible = false; scenes.near.add(this.rotor);
    const tg = new THREE.PlaneGeometry(1, 1, 1, 24); this.trails = Array.from({ length: 6 }, () => { const m = new THREE.Mesh(tg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uA: { value: 0 }, uC: env.uHorizon, uS: env.uSunCol, uN: env.uNight }, vertexShader: 'varying vec2 u; void main(){ u = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'varying vec2 u; uniform float uA, uN; uniform vec3 uC, uS; void main(){ float w = mix(.95, .2, pow(u.y, 3.)), x = abs(u.x - .5) * 2., l = exp(-pow((x - .3) / (.24 * w), 2.)) + exp(-pow(x / (.5 * w), 2.)) * .4 * (1. - u.y); float a = l * smoothstep(0., .5, u.y) * smoothstep(1., .985, u.y) * uA; gl_FragColor = vec4(mix(uC, vec3(1.), .5) * (1. - uN * .85) + uS * .12 * (1. - uN), a * .55); }' })); m.visible = false; m.frustumCulled = false; m.renderOrder = 3; scenes.far.add(m); return m; });
  }
  setOrigin() { this.list = []; this.t = 0; this.next = .5; this.turn = 0; }
  runways() { // the map cuts runways at tile edges, and near and far tiles both carry them: put each back together
    const all = []; for (const m of [this.w.near, this.w.far]) for (const t of m.values()) if (t.group && t.runways) for (const r of t.runways) { const a = { x: r[0] + t.X, z: r[1] + t.Zz }, b = { x: r[2] + t.X, z: r[3] + t.Zz }, L = Math.hypot(b.x - a.x, b.z - a.z); if (L > 40) all.push({ a, b, L }); }
    return whole(all);
  }
  height(x, z, h) { const t = this.w.tileAt(x, z); if (t?.H && t.state >= 2) { G.h = h; return this.w.ground(x, z, h + 60, G).h; } for (const f of this.w.far.values()) if (f.H && x >= f.X && z >= f.Zz && x < f.X + f.S && z < f.Zz + f.S) return this.w.terrainH(f, x - f.X, z - f.Zz); return null; }
  spawn(px, pz, py) {
    const R = this.runways().filter(r => r.L > 800), col = new THREE.Color(LIVERY[Math.random() * LIVERY.length | 0]), n = k => this.list.filter(p => p.job === k).length, near = R.filter(r => Math.hypot(r.a.x - px, r.a.z - pz) < 14000);
    if (near.length && n('land') + n('depart') < 3) { // use a real runway, alternately in and out, always the same way for a given runway
      const r = near.sort((p, q) => Math.hypot(p.a.x - px, p.a.z - pz) - Math.hypot(q.a.x - px, q.a.z - pz))[Math.random() * Math.min(2, near.length) | 0], a = r.a.x + r.a.z < r.b.x + r.b.z ? r.a : r.b, b = a === r.a ? r.b : r.a, dx = (b.x - a.x) / r.L, dz = (b.z - a.z) / r.L, h = this.height(a.x, a.z, py) ?? py, out = this.turn++ & 1; if (this.list.some(p => p.rw === a.x && (p.s > (out ? -5500 : -99999) && p.s < r.L))) return;
      const kind = r.L > 2700 ? pick(['jet', 'jet', 'jet', 'wide', 'wide', 'jumbo', 'regional', 'biz']) : r.L > 1900 ? pick(['jet', 'jet', 'regional', 'biz']) : pick(['regional', 'biz', 'prop', 'prop']), slow = kind === 'prop' ? .45 : kind === 'regional' ? .8 : 1; this.list.push({ kind, job: out ? 'depart' : 'land', col, slow, ax: a.x, az: a.z, dx, dz, L: r.L, h, rw: a.x, s: out ? 60 : -(4200 + Math.random() * 5000), v: out ? 0 : 74 * slow, hold: out ? 4 : 0, x: 0, y: 0, z: 0, pitch: 0, roll: 0, yaw: Math.atan2(dx, dz) }); return;
    }
    if (n('cruise') < 3) { const a = Math.random() * 6.283, d = 9000 + Math.random() * 9000, side = (Math.random() - .5) * 15000; this.list.push({ kind: pick(['jet', 'jet', 'wide', 'wide', 'jumbo', 'biz']), job: 'cruise', col, x: px - Math.sin(a) * d + Math.cos(a) * side, z: pz - Math.cos(a) * d - Math.sin(a) * side, y: py + 6500 + Math.random() * 3500, yaw: a, v: 215, pitch: 0, roll: 0, far: 26000, trail: 5000 + Math.random() * 6000 }); return; }
    if (n('low') < 1) { const kind = pick(['heli', 'heli', 'heli', 'prop', 'prop', 'prop', 'biplane', 'fighter']), heli = kind === 'heli', quick = kind === 'fighter' ? 3 : 1, a = Math.random() * 6.283, d = 1500 + Math.random() * 900; this.list.push({ kind, job: 'low', col, x: px - Math.sin(a) * d, z: pz - Math.cos(a) * d, y: Math.min(py, 3000) + 230, yaw: a + (Math.random() - .5) * .5, v: (heli ? 38 : 47) * quick, agl: quick > 1 ? 420 : heli ? 130 + Math.random() * 90 : 200 + Math.random() * 180, pitch: 0, roll: 0, far: 4200, turnT: 6 + Math.random() * 10, w: 0 }); }
  }
  update(dt, car) {
    const px = car.pos.x, pz = car.pos.z, py = car.pos.y; this.t += dt; if (this.on && this.t > this.next) { this.next = this.t + (this.t < 4 ? .4 : 5 + Math.random() * 7); this.spawn(px, pz, py); }
    for (const p of this.list) {
      if (p.job === 'cruise') { p.x += Math.sin(p.yaw) * p.v * dt; p.z += Math.cos(p.yaw) * p.v * dt; }
      else if (p.job === 'land') { // three degrees down to the threshold, flare, roll out, turn off
        p.s += p.v * dt; const dn = p.L * .16; if (p.s < dn - 260) { p.y = p.h + (dn - 260 - p.s) * .0524 + 9; p.pitch = .045; } else if (p.s < dn) { const u = (p.s - dn + 260) / 260; p.y = p.h + 9 * (1 - u) ** 2; p.pitch = .045 + u * .07; } else { p.y = p.h; p.pitch = Math.max(0, p.pitch - dt * .05); p.v = Math.max(9, p.v - (p.v > 25 ? 2.6 : 1.3) * dt); } if (p.s > p.L * .9 || (p.v <= 9 && p.s > p.L * .55 && (p.idle = (p.idle || 0) + dt) > 9)) p.gone = true; p.x = p.ax + p.dx * p.s; p.z = p.az + p.dz * p.s; }
      else if (p.job === 'depart') { if (p.hold > 0) p.hold -= dt; else p.v = Math.min((p.up ? 125 : 82) * p.slow, p.v + (p.up ? 1.4 : 2.7) * dt); p.s += p.v * dt; if (!p.up && (p.v > 76 * p.slow || p.s > p.L * .82)) { p.up = 1; p.vy = 0; } if (p.up) { p.vy = Math.min(p.v * .19, p.vy + 3.2 * dt); p.alt = (p.alt || 0) + p.vy * dt; p.pitch = Math.min(.24, p.pitch + dt * .09); } p.y = p.h + (p.alt || 0); p.x = p.ax + p.dx * p.s; p.z = p.az + p.dz * p.s; if (p.s > 15000) p.gone = true; }
      else { p.turnT -= dt; if (p.turnT < 0) { p.turnT = 9 + Math.random() * 14; const back = Math.atan2(px - p.x, pz - p.z), e = Math.atan2(Math.sin(back - p.yaw), Math.cos(back - p.yaw)); p.w = Math.hypot(px - p.x, pz - p.z) > 1300 ? Math.sign(e) * .11 : (Math.random() - .5) * .16; } p.roll += (-p.w * 3.2 - p.roll) * Math.min(1, dt); p.yaw += p.w * dt; p.x += Math.sin(p.yaw) * p.v * dt; p.z += Math.cos(p.yaw) * p.v * dt; const g = this.height(p.x + Math.sin(p.yaw) * 260, p.z + Math.cos(p.yaw) * 260, p.y) ?? p.y - p.agl; const vy = Math.max(-5, Math.min(9, (g + p.agl - p.y) * .12)); p.y += vy * dt; p.pitch += (vy / p.v * .8 - (p.kind === 'heli' ? .08 : 0) - p.pitch) * Math.min(1, dt); }
      if (p.far && Math.hypot(p.x - px, p.z - pz) > p.far) p.gone = true;
    }
    if (this.list.some(p => p.gone) || !this.on) this.list = this.on ? this.list.filter(p => !p.gone) : [];
    const n = {}; for (const k in this.im) n[k] = 0; let tr = 0; this.rotor.visible = false; for (const t of this.trails) t.visible = false;
    const put = (kind, x, y, z, yaw, pitch, roll, col) => { const d = Math.hypot(x - px, y - py, z - pz), k = kind + (d < 5200 ? 'near' : 'far'), m = this.im[k]; if (n[k] >= m.instanceMatrix.count) return; M4.compose(V.set(x, y, z), Q.setFromEuler(E.set(-pitch, yaw, roll, 'YXZ')), ONE); m.setMatrixAt(n[k], M4); m.setColorAt(n[k]++, col); };
    for (const p of this.list) { put(p.kind, p.x, p.y, p.z, p.yaw, p.pitch, p.roll, p.col); if (p.kind === 'heli') { this.rotor.visible = true; this.rotor.position.set(p.x, p.y + 3.25, p.z); this.rotor.rotation.set(-p.pitch, p.yaw, p.roll, 'YXZ'); }
      if (p.job === 'cruise' && tr < this.trails.length) { const t = this.trails[tr++], L = p.trail, fx = Math.sin(p.yaw), fz = Math.cos(p.yaw); t.visible = true; t.material.uniforms.uA.value = 1; t.position.set(p.x - fx * (L / 2 + 30), p.y + 3, p.z - fz * (L / 2 + 30)); t.scale.set(75, L, 1); t.rotation.set(-Math.PI / 2, 0, p.yaw, 'YXZ'); t.quaternion.setFromEuler(E.set(0, p.yaw, 0, 'YXZ')).multiply(FLAT); } }
    for (const t of this.w.near.values()) if (t.state === 3 && t.stands?.length) for (let i = 0; i < t.stands.length; i += 4) put(STAND[(t.stands[i] * 3 + t.stands[i + 2] * 5 | 0) % STAND.length], t.stands[i] + t.X, t.stands[i + 1], t.stands[i + 2] + t.Zz, t.stands[i + 3], 0, 0, C.set(LIVERY[(t.stands[i] * 7 + t.stands[i + 2] | 0) % LIVERY.length]));
    for (const k in this.im) { const m = this.im[k]; m.count = n[k]; m.visible = n[k] > 0; if (n[k]) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; } }
  }
}
const G = { h: 0 }, M4 = new THREE.Matrix4(), V = new THREE.Vector3(), Q = new THREE.Quaternion(), E = new THREE.Euler(), ONE = new THREE.Vector3(1, 1, 1), C = new THREE.Color(), FLAT = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
