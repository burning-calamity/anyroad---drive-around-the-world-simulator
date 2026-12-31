import * as THREE from 'three';
import { env } from './sky.js';
const N = 260;
export class Effects { // dust and tyre smoke, plus skid marks
  constructor(scene) {
    this.i = 0; this.life = new Float32Array(N); this.max = new Float32Array(N).fill(1); this.vel = new Float32Array(N * 3);
    const g = this.g = new THREE.BufferGeometry(); this.p = new Float32Array(N * 3); this.c = new Float32Array(N * 4); this.s = new Float32Array(N); this.size = new Float32Array(N);
    for (const [k, a, n] of [['position', this.p, 3], ['aC', this.c, 4], ['aS', this.s, 1]]) { const b = new THREE.BufferAttribute(a, n); b.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, b); }
    this.pts = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uH: { value: 800 }, uL: { value: 1 } },
      vertexShader: 'attribute vec4 aC; attribute float aS; varying vec4 vC; uniform float uH; void main(){ vC=aC; vec4 m=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*m; gl_PointSize=min(420.,aS*uH/max(.5,-m.z)); }',
      fragmentShader: 'varying vec4 vC; uniform float uL; void main(){ vec2 q=gl_PointCoord-.5; float r=length(q)*2.; float a=smoothstep(1.,0.,r); a*=a*vC.a; if(a<.004) discard; gl_FragColor=vec4(vC.rgb*uL,a);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' }));
    this.pts.frustumCulled = false; this.pts.renderOrder = 5; scene.add(this.pts);
    const M = this.M = 900, sg = this.sg = new THREE.BufferGeometry(); this.sp = new Float32Array(M * 12); this.sa = new Float32Array(M * 4); const ix = new Uint32Array(M * 6); for (let i = 0; i < M; i++) ix.set([i * 4, i * 4 + 2, i * 4 + 1, i * 4 + 1, i * 4 + 2, i * 4 + 3], i * 6);
    sg.setAttribute('position', new THREE.BufferAttribute(this.sp, 3).setUsage(THREE.DynamicDrawUsage)); sg.setAttribute('a', new THREE.BufferAttribute(this.sa, 1).setUsage(THREE.DynamicDrawUsage)); sg.setIndex(new THREE.BufferAttribute(ix, 1)); this.si = 0; this.last = [null, null, null, null];
    const sm = new THREE.Mesh(sg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12, side: THREE.DoubleSide, vertexShader: 'attribute float a; varying float v; void main(){ v=a; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'varying float v; void main(){ gl_FragColor=vec4(.012,.012,.013,v*.62); }' })); sm.frustumCulled = false; sm.renderOrder = 2; scene.add(sm);
  }
  puff(x, y, z, vx, vy, vz, col, a, size, life) { const i = this.i = (this.i + 1) % N; this.p.set([x, y, z], i * 3); this.vel.set([vx, vy, vz], i * 3); this.c.set([...col, a], i * 4); this.s[i] = size; this.life[i] = this.max[i] = life; this.c[i * 4 + 3] = a; this.size[i] = a; }
  clear() { this.life.fill(0); this.s.fill(0); this.sa.fill(0); this.sg.attributes.a.needsUpdate = true; this.last = [null, null, null, null]; }
  update(dt, car, h) {
    this.pts.material.uniforms.uH.value = h; this.pts.material.uniforms.uL.value = 1 - env.uNight.value * .9; const sp = car.speed;
    car.wheels.forEach((w, i) => {
      const g = w.g, on = w.contact, p = w.pt;
      if (on && g.water && sp > 2) { if (Math.random() < .8) this.puff(p.x, p.y + .1, p.z, (Math.random() - .5) * 4, 2 + Math.random() * 3, (Math.random() - .5) * 4, [.75, .85, .9], .5, .7, .6); }
      else if (on && (!g.road || g.kind === 3) && sp > 5 && Math.random() < Math.min(.9, sp / 28)) { if (env.uWet.value > .3 && g.cls !== 6) { if (Math.random() < .35) this.puff(p.x, p.y + .12, p.z, car.vel.x * .3 + (Math.random() - .5) * 1.5, 1.4 + Math.random(), car.vel.z * .3 + (Math.random() - .5) * 1.5, [.17, .145, .11], .3, .22, .45); return; } const c = g.cls === 6 ? [.9, .94, 1] : g.cls === 4 || g.kind === 3 ? [.55, .46, .32] : [.36, .31, .21]; this.puff(p.x, p.y + .15, p.z, car.vel.x * .25 + (Math.random() - .5) * 1.5, .7 + Math.random(), car.vel.z * .25 + (Math.random() - .5) * 1.5, c, .34, 1 + sp * .02, 1.1 + Math.random() * .6); }
      else if (on && w.slip > .3 && Math.random() < (sp > 3 ? .5 : .12)) this.puff(p.x, p.y + .12, p.z, car.vel.x * .15, .5, car.vel.z * .15, [.5, .5, .52], Math.min(.16, w.slip * .1), .55, 1.2);
      const mark = on && w.slip > .12 && g.road && g.kind !== 3, L = this.last[i];
      if (mark) {
        if (!L) this.last[i] = { x: p.x, y: p.y, z: p.z, q: null };
        else { const dx = p.x - L.x, dz = p.z - L.z, d = Math.hypot(dx, dz); if (d > 3) this.last[i] = null; else if (d > .28) {
          const nx = -dz / d * .1, nz = dx / d * .1, y = p.y + .012, a = Math.min(1, w.slip * 1.4), k = this.si = (this.si + 1) % this.M, q0 = L.q || [L.x - nx, L.y + .012, L.z - nz, L.x + nx, L.y + .012, L.z + nz], q1 = [p.x - nx, y, p.z - nz, p.x + nx, y, p.z + nz];
          this.sp.set(q0, k * 12); this.sp.set(q1, k * 12 + 6); this.sa.set([L.a ?? a, L.a ?? a, a, a], k * 4); this.sg.attributes.position.needsUpdate = this.sg.attributes.a.needsUpdate = true; this.last[i] = { x: p.x, y: p.y, z: p.z, q: q1, a }; } }
      } else this.last[i] = null;
    });
    if (car.boosting) { const q = car.quat, bx = 2 * (q.x * q.z + q.w * q.y), bz = 1 - 2 * (q.x * q.x + q.y * q.y); this.puff(car.pos.x - bx * 2.3, car.pos.y - .15, car.pos.z - bz * 2.3, car.vel.x * .75, .1, car.vel.z * .75, [.5, 1.2, 3], .55, .55, .16); }
    for (let i = 0; i < N; i++) { if (this.life[i] <= 0) { this.s[i] = 0; continue; } this.life[i] -= dt; const t = Math.max(0, this.life[i] / this.max[i]); for (let k = 0; k < 3; k++) { this.p[i * 3 + k] += this.vel[i * 3 + k] * dt; this.vel[i * 3 + k] *= 1 - 1.4 * dt; } this.s[i] += dt * 2.2; this.c[i * 4 + 3] = this.size[i] * t; }
    for (const k of ['position', 'aC', 'aS']) this.g.attributes[k].needsUpdate = true;
  }
}
