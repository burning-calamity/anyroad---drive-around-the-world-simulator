// People on the pavements, on footpaths and in squares. Each is one instance of a single jointed figure: the legs and
// arms swing in the vertex shader. They wait for a gap before crossing, and jump clear of the player's car.
import * as THREE from 'three';
import { mergeGeometries } from '../vendor/BufferGeometryUtils.js';
import { env } from './sky.js';
import { Fleet } from './carmesh.js';

const MAX = 130;
function figure() { // parts: 0 skin, 1 top, 2 trousers, 3 hair, 4 shoes; only some wear 5 a rucksack, 6 a skirt, 7 long hair, 8 a hat. swing: + left leg / right arm, - the other pair
  const out = [], part = (g, id, sw = 0, py = 0, knee = 0) => { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); const n = g.attributes.position.count, a = new Float32Array(n * 4); for (let i = 0; i < n; i++) a.set([id, sw, py, knee], i * 4); g.setAttribute('aL', new THREE.BufferAttribute(a, 4)); out.push(g); };
  const cap = (r0, r1, h, x, y, z, s = 7) => new THREE.CylinderGeometry(r1, r0, h, s, 1).translate(x, y, z), ball = (r, x, y, z, sy = 1) => new THREE.SphereGeometry(r, 9, 7).scale(1, sy, 1).translate(x, y, z);
  part(cap(.15, .19, .5, 0, 1.2, 0, 9).scale(1.05, 1, .68), 1); part(ball(.185, 0, 1.43, 0, .42).scale(1.12, 1, .7), 1); part(cap(.155, .15, .18, 0, .93, 0, 9).scale(1.02, 1, .74), 2); part(cap(.05, .05, .1, 0, 1.52, 0), 0); part(ball(.105, 0, 1.65, .01, 1.18), 0); part(ball(.115, 0, 1.69, -.018, 1.05), 3);
  part(new THREE.BoxGeometry(.27, .36, .13, 2, 2, 1).translate(0, 1.24, -.2), 5); part(new THREE.BoxGeometry(.2, .15, .07).translate(0, 1.16, -.29), 5); part(new THREE.CylinderGeometry(.155, .25, .44, 11, 1, true).scale(1, 1, .82).translate(0, .78, 0), 6); part(ball(.118, 0, 1.63, -.045, 1.25), 7); part(cap(.085, .11, .26, 0, 1.4, -.075, 8).scale(1.1, 1, .6), 7); part(cap(.125, .105, .09, 0, 1.755, -.012, 10), 8); part(new THREE.CylinderGeometry(.155, .155, .012, 12).scale(.86, 1, 1).translate(0, 1.752, .045), 8); part(new THREE.ConeGeometry(.017, .036, 5).rotateX(1.25).translate(0, 1.645, .108), 0);
  for (const s of [-1, 1]) {
    part(cap(.062, .082, .44, s * .085, .70, 0), 2, s, .92); part(cap(.045, .06, .42, s * .085, .28, 0), 2, s, .92, 1); part(new THREE.BoxGeometry(.09, .08, .25).translate(s * .085, .04, .045), 4, s, .92, 1);
    part(cap(.042, .055, .30, s * .235, 1.27, 0), 1, -s * .8, 1.41); part(cap(.034, .042, .28, s * .245, .99, .02), 0, -s * .8, 1.41, 2); part(ball(.042, s * .245, .84, .03), 0, -s * .8, 1.41, 2);
  } return mergeGeometries(out);
}
const TOPS = ['#2b4c7e', '#8c2f39', '#e6e2d8', '#30343a', '#5b7553', '#c98a2b', '#7a5c8f', '#b9c3cc', '#d9d4c7', '#1f6f78', '#a34a28', '#f1f1ee', '#454f63'], LEGS = ['#1f2a3c', '#2b2b2e', '#5a5347', '#38495f', '#8a7f6a', '#15171a', '#6c727a'], SKIN = ['#f0c9a8', '#d9a57c', '#b97e56', '#8a5a3b', '#5d3b27', '#e8b894'], HAIR = ['#1b1512', '#3a2618', '#6b4a2b', '#a98245', '#77726c', '#2a1a12'];

export class People {
  constructor(scene, world, lanes) {
    this.w = world; this.l = lanes; this.list = []; this.on = true; this.beat = 0; this.cross = []; this.spots = []; this.t = 0;
    const g = new THREE.InstancedBufferGeometry().copy(figure()); this.at = {}; for (const [k, n] of [['aGait', 2], ['aTop', 3], ['aLeg', 3], ['aSkin', 3], ['aHair', 3]]) { const a = this.at[k] = new THREE.InstancedBufferAttribute(new Float32Array(MAX * n), n); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); }
    const m = new THREE.MeshLambertMaterial(), pose = `
      float lg = aL.y, ph = aGait.x, am = aGait.y, a = sin(ph) * lg * am, kn = aL.w > 1.5 ? .35 + am * .5 : aL.w > .5 ? max(0., -sin(ph + .9 * sign(lg)) * sign(lg)) * am * 1.5 : 0.;`, bend = (v, w) => `${v}.yz = mat2(cos(${w}), sin(${w}), -sin(${w}), cos(${w})) * ${v}.yz;`;
    const vs = s => s.replace('#include <common>', '#include <common>\nattribute vec4 aL; attribute vec2 aGait; attribute vec3 aTop, aLeg, aSkin, aHair; varying vec3 vP, vQ; varying vec4 vL;').replace('#include <begin_vertex>', `#include <begin_vertex>
      { ${pose} float kp = aL.w > 1.5 ? 1.13 : .49; if (aL.w > .5) { transformed.y -= kp; ${bend('transformed', 'aL.w > 1.5 ? -kn : kn')} transformed.y += kp; } if (abs(lg) > .01) { transformed.y -= aL.z; ${bend('transformed', 'a')} transformed.y += aL.z; } transformed.y += abs(cos(ph)) * .03 * am; float sA = fract(dot(aTop, vec3(12.9, 78.2, 37.7)) * 43.7), sB = fract(dot(aSkin + aHair * 1.7, vec3(31.9, 17.2, 57.7)) * 23.3); bool skirt = sB < .24; if (aL.x > 4.5 && (aL.x < 5.5 ? sA > .30 : aL.x < 6.5 ? !skirt : aL.x < 7.5 ? sB > .46 : sA < .86 || sB < .46)) transformed = vec3(0., 1.1, 0.); /* not worn: shrunk to nothing inside the body */
        vP = aL.x < .5 ? aSkin : aL.x < 1.5 ? aTop : aL.x < 2.5 ? skirt && position.y < .9 ? aSkin * .96 : aLeg : aL.x < 3.5 ? aHair : aL.x < 4.5 ? vec3(.03) : aL.x < 5.5 ? mix(aLeg, vec3(.30, .09, .05), step(.18, sA)) * .8 : aL.x < 6.5 ? aLeg : aL.x < 7.5 ? aHair : mix(aTop, vec3(.06, .07, .10), .7); vQ = aSkin; vL = vec4(position, aL.x < .5 ? 0. : aL.x < 1.5 ? 1. + .98 * sA : 3.); }`);
    m.onBeforeCompile = sh => { sh.vertexShader = vs(sh.vertexShader); sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vP, vQ; varying vec4 vL;').replace('#include <map_fragment>', `diffuseColor.rgb = vP; { float w = fwidth(vL.y) + 1e-5, near = 1. - smoothstep(.006, .016, w); vec3 c = vP; vec2 f = vec2(abs(vL.x), vL.y);
      if (near > .01) { if (vL.w < .5 && vL.y > 1.56 && vL.z > .03) { float e = smoothstep(.0155 + w, .0115, length((f - vec2(.036, 1.668)) * vec2(1., 1.5))), p = smoothstep(.0085 + w, .0055, length(f - vec2(.036, 1.667))), b = smoothstep(.005 + w, .002, abs(vL.y - 1.692 - (f.x - .036) * -.12)) * smoothstep(.028, .018, abs(f.x - .038)), m = smoothstep(.0045 + w, .0015, abs(vL.y - 1.606 - f.x * f.x * 5.)) * smoothstep(.030, .020, f.x); c = mix(c, vec3(.78, .77, .74), e); c = mix(c, vec3(.035, .022, .016), p); c = mix(c, c * .28, b * .8); c = mix(c, vec3(.42, .12, .10), m * .75); c *= 1. + .10 * smoothstep(.05, .0, length(f - vec2(.06, 1.63))) * vec3(1.4, .2, .1); }
        else if (vL.w > .99 && vL.w < 2.) { float s = vL.w - 1.; if (abs(vL.x) < .17 && vL.y > .98) { if (s < .22) c = mix(c, vec3(.82, .81, .77), step(.5, fract(vL.y * 11.)) * .9); else if (s < .36) { vec2 q = abs(fract(vec2(vL.x, vL.y) * 9.) - .5); c *= .72 + .5 * step(.25, q.x) * .6 + .4 * step(.25, q.y) * .6; } float v = vL.y - 1.385; if (vL.z > .0 && v > 0.) { float k = s > .5 ? .55 : .3; c = mix(c, s > .5 ? vec3(.80, .80, .77) : vQ, smoothstep(w, 0., abs(vL.x) - v * k)); } if (s > .5 && vL.z > 0. && v < .02) c *= 1. - .5 * smoothstep(.004 + w, .002, abs(vL.x)); } c *= .90 + .14 * smoothstep(.95, 1.1, vL.y); } diffuseColor.rgb = mix(vP, c, near); } }`); };
    this.m = new THREE.InstancedMesh(g, m, MAX); this.m.count = 0; this.m.frustumCulled = false; this.m.userData.cave = true; this.m.castShadow = this.m.receiveShadow = true; this.m.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }); this.m.customDepthMaterial.onBeforeCompile = sh => { sh.vertexShader = vs(sh.vertexShader); }; scene.add(this.m);
  }
  setOrigin() { this.stay = null; this.list = []; this.spots = []; this.cross = []; this.t = 0; }
  dropTile(t) { this.list = this.list.filter(p => p.c?.t !== t && p.walk?.t !== t); this.spots = this.spots.filter(s => s[0] !== t); }
  scout(px, pz) { // where could someone be walking within sight?
    const out = [], R = 135; for (const t of this.w.near.values()) { if (t.state !== 3 || (t.d ?? 0) > R) continue; const lx = px - t.X, lz = pz - t.Zz, a = t.pathPts;
      for (const p of t.paths) if (p.town && p.rank > 1 && p.rank < 7 && p.kind < 3 && !p.br) for (let i = 0; i < p.n - 1; i += 2) { const o = (p.o + i) * 3; if (!(t.pathSide[p.o + i] & t.pathSide[p.o + i + 1])) continue; if (Math.abs(a[o] - lx) < R && Math.abs(a[o + 1] - lz) < R) out.push([t, p, i]); }
      const W = t.walkPts, ix = t.walkIx; for (let k = 0; k < ix.length; k += 3) for (let i = 0; i < ix[k + 1] - 1; i++) { const o = (ix[k] + i) * 2; if (Math.abs(W[o] - lx) < R && Math.abs(W[o + 1] - lz) < R) out.push([t, null, i, k]); } }
    this.spots = out; const old = this.stay || new Map(), stay = this.stay = new Map(); for (const t of this.w.near.values()) { const W = t.state === 3 && t.waiting; if (!W) continue; for (let i = 0; i < W.length; i += 4) { const x = W[i] + t.X, z = W[i + 2] + t.Zz; if (Math.abs(x - px) > 130 || Math.abs(z - pz) > 130 || Math.abs(W[i + 1] - (this.y ?? W[i + 1])) > 7) continue; for (let k = 0; k < 3; k++) { const id = t.x + '/' + t.y + '/' + i + '/' + k, r = Math.sin((W[i] + k * 7.3) * 91.7 + W[i + 2]) * 43758.5, f = r - Math.floor(r); if (f > [.7, .4, .2][k]) continue; if (old.has(id)) { stay.set(id, old.get(id)); continue; } const s = Math.sin(W[i + 3]), c = Math.cos(W[i + 3]), a = (k - .8) * .8 + f; stay.set(id, { x: x + c * a, y: W[i + 1], z: z - s * a, yaw: W[i + 3] + (f - .35) * 1.6, size: .92 + f * .2, ph: f * 6, look: [TOPS, LEGS, SKIN, HAIR].map(l => new THREE.Color(l[Math.random() * l.length | 0])) }); } } } // passengers waiting on platforms
  }
  spawn(px, pz, fx, fz, fresh) {
    if (!this.spots.length) return; const [t, p, i, k] = this.spots[Math.random() * this.spots.length | 0]; if (t.dead) return; const q = { t0: Math.random() * 9, v: 1.05 + Math.random() * .7, ph: Math.random() * 6, off: 0, cross: 0, wait: 0, amp: 1, size: .92 + Math.random() * .16, idle: Math.random() < .1 ? 4 + Math.random() * 20 : 0 };
    if (p) { q.c = this.l.seg({ t, p, dir: Math.random() < .5 ? 1 : -1, i: 0, u: 0 }); q.c.i = q.c.dir > 0 ? i : p.n - 2 - i; this.l.seg(q.c); q.c.u = Math.random() * q.c.len; const f = t.pathSide[p.o + i] & t.pathSide[p.o + i + 1], s = f === 3 ? Math.random() < .5 ? 1 : -1 : f === 2 ? 1 : -1; q.side = s * q.c.dir; q.off = q.side * this.edge(p); const e = this.l.at(q.c, q.off); q.x = e.x; q.z = e.z; q.h = e.h; q.yaw = Math.atan2(e.dx, e.dz); }
    else { q.walk = { t, k, i, dir: Math.random() < .5 ? 1 : -1, u: 0 }; q.off = (Math.random() - .5) * Math.min(3.4, t.walkIx[k + 2] * .7); this.onPath(q, 0); }
    const dx = q.x - px, dz = q.z - pz, d = Math.hypot(dx, dz), ahead = dx * fx + dz * fz; if (d > 125 || d < (fresh ? 6 : ahead > 0 ? 62 : 20)) return; q.look = [TOPS, LEGS, SKIN, HAIR].map(a => new THREE.Color(a[Math.random() * a.length | 0])); if (Math.random() < .18) q.look[1] = q.look[0].clone(); this.list.push(q);
  }
  edge(p) { return p.br === 1 ? p.hw - .5 : p.tight ? p.hw - .3 : p.hw + (p.sw > 2 ? 2.35 : 1); } // where the pavement is
  // is there pavement on this side k points further on?
  free(c, side, k) { const i = c.i + k; if (i < 0 || i >= c.p.n) return true; return !!(c.t.pathSide[c.p.o + (c.dir > 0 ? i : c.p.n - 1 - i)] & (side * c.dir > 0 ? 2 : 1)); }
  // a gap in the traffic round this spot?
  gap(q, cars, dx, dz, sp, along) { for (const o of cars) if (Math.abs(o.h - q.h) < 2 && o.v > 2 && Math.hypot(o.x - q.x, o.z - q.z) < 8 + o.v * 1.8) return false; return !(Math.hypot(dx, dz) < 9 + sp * 1.9 && sp > 2 && along > -2); }
  turnBack(q) { const c = q.c; c.dir *= -1; c.i = c.p.n - 2 - c.i; c.u = c.len - c.u; this.l.seg(c); c.u = Math.max(0, Math.min(c.len, c.u)); q.side *= -1; q.off *= -1; }
  onPath(q, d) { // along a footpath, turning back at its ends
    const w = q.walk, t = w.t, W = t.walkPts, n = t.walkIx[w.k + 1], o = t.walkIx[w.k]; let a, b, L; for (let g = 0; g < 30; g++) { const i = w.i, j = i + w.dir; if (j < 0 || j >= n) { w.dir *= -1; w.u = 0; continue; } a = (o + i) * 2; b = (o + j) * 2; L = Math.hypot(W[b] - W[a], W[b + 1] - W[a + 1]) || .01; if (w.u + d <= L) { w.u += d; break; } d -= L - w.u; w.u = 0; w.i = j; }
    const X = t.walkX, want = X[a / 2] === 2 || X[b / 2] === 2 ? 0 : q.off, u = Math.min(1, w.u / L), dx = (W[b] - W[a]) / L, dz = (W[b + 1] - W[a + 1]) / L; w.off = w.off === undefined ? want : w.off + Math.max(-d * .5, Math.min(d * .5, want - w.off)); const x = W[a] + (W[b] - W[a]) * u - dz * w.off * w.dir, z = W[a + 1] + (W[b + 1] - W[a + 1]) * u + dx * w.off * w.dir; q.tx = x + t.X; q.tz = z + t.Zz; if (q.x === undefined) { q.x = q.tx; q.z = q.tz; q.yaw = Math.atan2(dx, dz); } q.goalYaw = Math.atan2(dx, dz); const Y = t.walkY; if (Y && Y[a / 2] > -9e3 && Y[b / 2] > -9e3) { q.h = Y[a / 2] + (Y[b / 2] - Y[a / 2]) * u; return; } /* on a bridge or a jetty */ G.h = q.h ?? this.w.terrainH(t, x, z); q.h = this.w.ground(q.x, q.z, (q.h ?? G.h) + 2, G).h;
  }
  update(dt, car, cars, time) {
    const px = car.pos.x, pz = car.pos.z, sp = car.speed, fx = sp > 1 ? car.vel.x / sp : 0, fz = sp > 1 ? car.vel.z / sp : 0; this.t += dt; if (!this.on || car.fly && car.agl > 240 || car.chute && car.pos.y > (this.floor ?? 0) + 220) { this.m.count = 0; return; }
    this.y = car.rail ? car.pos.y : undefined; if (this.beat++ % 24 === 0) this.scout(px, pz); const night = env.uNight.value, want = this.deep ? 0 : Math.min(MAX, this.spots.length * .55 * (1 - night * .55)); for (let i = 0; i < (this.t < 2 ? 24 : 3) && this.list.length < want; i++) this.spawn(px, pz, fx, fz, this.t < 2);
    this.cross = []; let n = 0; const col = this.at;
    for (const q of this.list) { if (this.deep) break;
      const dx = q.x - px, dz = q.z - pz, d = Math.hypot(dx, dz); if (d > 150) { q.gone = true; continue; } let v = q.v, yaw = q.goalYaw ?? q.yaw;
      if (q.idle > 0) { q.idle -= dt; v = 0; } else if (Math.random() < dt * .012) q.idle = 3 + Math.random() * 8;
      const along = dx * fx + dz * fz, across = -dx * fz + dz * fx, near = Math.abs(car.pos.y - car.s.com - q.h) < 2.5; // about to be run over? leap aside
      if (near && sp > 2.5 && along > -1 && along < sp * 1.15 + 3 && Math.abs(across) < 2.1 && !(q.dodge > 0)) { q.dodge = .8; const s = across < 0 ? -1 : 1; q.jx = -fz * s; q.jz = fx * s; }
      if (q.dodge > 0) { q.dodge -= dt; q.x += q.jx * 6.2 * dt; q.z += q.jz * 6.2 * dt; yaw = Math.atan2(q.jx, q.jz); v = 5; q.hop = Math.sin(Math.max(0, q.dodge) / .8 * Math.PI) * .35; }
      else {
        q.hop = 0;
        if (q.walk) { const w = q.walk, X = w.t.walkX, o = w.t.walkIx[w.k], n = w.t.walkIx[w.k + 1], here = X[o + w.i] === 1, next = X[o + Math.max(0, Math.min(n - 1, w.i + w.dir))] === 1; if (here || next) { if (!here && !(q.over > 0)) { q.wait += dt; if (q.wait > 9 || this.gap(q, cars, dx, dz, sp, along)) { q.over = 6; q.wait = 0; } else v = 0; } if (q.over > 0 || here) { v = Math.max(v, q.v * 1.25); q.idle = 0; this.cross.push([q.x, q.z, q.h]); } } else q.wait = 0; if (q.over > 0) q.over -= dt; this.onPath(q, v * dt); const k = Math.min(1, dt * 3); q.x += (q.tx - q.x) * k; q.z += (q.tz - q.z) * k; }
        else {
          const c = q.c, j = c.t.pathJ[c.p.o + (c.dir > 0 ? c.i : c.p.n - 1 - c.i)], j2 = c.t.pathJ[c.p.o + (c.dir > 0 ? c.i + 1 : c.p.n - 2 - c.i)], jd = j + (j2 - j) * c.u / c.len;
          if (!q.cross && jd > 7.6 && jd < 9.4 && q.done !== c.p && c.p.town) { q.done = c.p; if (Math.random() < .3) { q.cross = -Math.sign(q.off || 1); q.wait = 0; } }
          if (q.cross) { // at a zebra crossing: look, then walk straight over
            const lim = this.edge(c.p), start = Math.abs(q.off + q.cross * lim) < .5; let clear = true; if (start) { q.wait += dt; if (q.wait < 7) for (const o of cars) if (Math.abs(o.h - q.h) < 2 && o.v > 2 && Math.hypot(o.x - q.x, o.z - q.z) < 8 + o.v * 1.8) { clear = false; break; } if (Math.hypot(dx, dz) < 9 + sp * 1.9 && sp > 2 && along > -2) clear = false; }
            const e = this.l.at(c, q.off); if (start && !clear) v = 0; else { q.off += q.cross * v * dt; if (Math.abs(q.off) < c.p.hw + 1.2) this.cross.push([q.x, q.z, q.h]); if (q.off * q.cross >= lim) { q.off = q.cross * lim; q.side = q.cross; q.cross = 0; } }
            yaw = Math.atan2(-e.dz * (q.cross || q.side), e.dx * (q.cross || q.side)); q.x += (e.x - q.x) * Math.min(1, dt * 5); q.z += (e.z - q.z) * Math.min(1, dt * 5); q.h += (e.h + (Math.abs(q.off) > c.p.hw ? .12 : 0) - q.h) * Math.min(1, dt * 9);
          } else {
            const on = this.free(c, q.side, 0), next = this.free(c, q.side, 1);
            if (!next || !on) { const far = [2, 3].some(k => this.free(c, q.side, k)); if (on && !far && !(q.over > 0)) { this.turnBack(q); } else if (on && !(q.over > 0)) { q.wait += dt; if (q.wait > 8 || this.gap(q, cars, dx, dz, sp, along)) { q.over = 7; q.wait = 0; } else v = 0; } else { v = Math.max(v, q.v * 1.2); q.idle = 0; this.cross.push([q.x, q.z, q.h]); if (!on && !(q.over > 0)) q.stray = (q.stray || 0) + dt; } } else { q.wait = 0; q.stray = 0; } if (q.over > 0) q.over -= dt; if (q.stray > 4) { q.gone = true; continue; }
            if (v) { const p0 = c.p; if (!this.l.advance(c, v * dt, 'random', 2)) { c.dir *= -1; c.i = 0; this.l.seg(c); c.u = 0; q.side *= -1; } else if (c.p !== p0 && (!c.p.town || c.p.rank > 6 || c.p.br || c.p.kind > 2)) { q.gone = d > 45; if (q.gone) continue; this.turnBack(q); } else if (c.p !== p0 && !this.free(c, q.side, 0) && this.free(c, -q.side, 0)) q.side *= -1; } const lim = q.side * this.edge(c.p); q.off += (lim - q.off) * Math.min(1, dt * 1.4); const e = this.l.at(c, q.off); yaw = Math.atan2(e.dx, e.dz); const k = Math.min(1, dt * 3.2); q.x += (e.x - q.x) * k; q.z += (e.z - q.z) * k; q.h += (e.h + .12 - q.h) * Math.min(1, dt * 6);
          }
        }
        if (near && d < 1.5) { const k = (1.5 - d) / (d || 1); q.x += dx * k; q.z += dz * k; } // never under the car
      }
      q.yaw += Math.atan2(Math.sin(yaw - q.yaw), Math.cos(yaw - q.yaw)) * Math.min(1, dt * 7); q.amp += ((v > .1 ? Math.min(1.25, .55 * v / 1.35) : 0) - q.amp) * Math.min(1, dt * 6); q.ph += dt * (v > 3 ? 13 : v * 5.1);
      if (d > 135 || n >= MAX) continue; M4.compose(V.set(q.x, q.h + (q.hop || 0), q.z), Q.setFromAxisAngle(UP, q.yaw), S.setScalar(q.size)); this.m.setMatrixAt(n, M4); col.aGait.setXY(n, q.ph, q.amp); q.look[0].toArray(col.aTop.array, n * 3); q.look[1].toArray(col.aLeg.array, n * 3); q.look[2].toArray(col.aSkin.array, n * 3); q.look[3].toArray(col.aHair.array, n * 3); n++;
    }
    if (this.stay) for (const q of this.stay.values()) { if (n >= MAX) break; if (Math.abs(q.x - px) > 125 || Math.abs(q.z - pz) > 125) continue; M4.compose(V.set(q.x, q.y, q.z), Q.setFromAxisAngle(UP, q.yaw + Math.sin(this.t * .3 + q.ph) * .25), S.setScalar(q.size)); this.m.setMatrixAt(n, M4); col.aGait.setXY(n, q.ph, .03); q.look[0].toArray(col.aTop.array, n * 3); q.look[1].toArray(col.aLeg.array, n * 3); q.look[2].toArray(col.aSkin.array, n * 3); q.look[3].toArray(col.aHair.array, n * 3); n++; }
    if (this.list.some(q => q.gone)) this.list = this.list.filter(q => !q.gone); this.m.count = n; if (n) { this.m.instanceMatrix.needsUpdate = true; for (const k in col) col[k].needsUpdate = true; }
  }
}
// Cars parked along the kerb. Tiles say where; the nearest few hundred are drawn.
const COLS = ['#e9e9e6', '#d8dadc', '#f4f4f1', '#1c1e21', '#3a3f45', '#8a8f94', '#9c1f1f', '#1f3f7a', '#2f5d50', '#c9b27c', '#5b2333'], PM = 260;
const KINDS = ['hatch', 'saloon', 'suv', 'van', 'classic', 'pickup'], PARK = ['hatch', 'saloon', 'suv', 'hatch', 'suv', 'saloon', 'hatch', 'van', 'saloon', 'suv', 'pickup', 'hatch', 'classic'];
export class Parked {
  constructor(scene, world) { this.w = world; this.f = new Fleet(scene, KINDS, { all: 40, hatch: 110, saloon: 90, suv: 90 }); this.key = ''; this.all = []; }
  update(x, z) {
    const ready = [...this.w.near.values()].filter(t => t.state === 3 && (t.d ?? 0) < 260), k = Math.round(x / 18) + ',' + Math.round(z / 18) + ',' + ready.map(t => t.x + '/' + t.y).join(); if (k === this.key) return; this.key = k; const near = [];
    for (const t of ready) { const a = t.parked; for (let i = 0; i < a.length; i += 5) { const d = (a[i] + t.X - x) ** 2 + (a[i + 2] + t.Zz - z) ** 2; if (d < 260 ** 2) near.push([d, t, i]); } } near.sort((p, q) => p[0] - q[0]); const n = Math.min(PM, near.length); this.all.length = 0;
    for (let j = 0; j < n; j++) { const [, t, i] = near[j], a = t.parked; M4.compose(V.set(a[i] + t.X, a[i + 1] + .1, a[i + 2] + t.Zz), Q.setFromAxisAngle(UP, a[i + 3] + (a[i + 4] - .5) * .05), S.setScalar(1)); this.all.push([PARK[a[i + 4] * 7919 % PARK.length | 0], M4.clone(), new THREE.Color(COLS[a[i + 4] * 997 % COLS.length | 0]), V.clone()]); }
  }
  clear() { this.all = []; this.key = ''; } // somewhere else: the cars of the last place must not hang about
  // Only those the camera can see, or whose shadow might fall into the picture
  cull(cam) { FR.setFromProjectionMatrix(PV.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)); this.f.begin(); for (const [k, m, c, p] of this.all) { BALL.center.copy(p); BALL.radius = 14; if (FR.intersectsSphere(BALL)) this.f.put(k, m, c); } this.f.end(); }
}
const FR = new THREE.Frustum(), PV = new THREE.Matrix4(), BALL = new THREE.Sphere();
const G = { h: 0 }, M4 = new THREE.Matrix4(), V = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), C = new THREE.Color();
