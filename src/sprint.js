import * as THREE from 'three';
export const GATES = 6;
export class Sprint { // point-to-point dash through beacons placed on real roads
  constructor(scene, world, cb) {
    this.w = world; this.cb = cb; this.on = false;
    const m = this.mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { t: { value: 0 } }, vertexShader: 'varying vec2 u; void main(){ u=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'varying vec2 u; uniform float t; void main(){ float a=pow(1.-u.y,2.2); float r=.65+.35*sin(u.y*90.-t*5.); gl_FragColor=vec4(vec3(1.,.72,.02)*1.5,a*r*.62); }' });
    this.b = new THREE.Group(); const c = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 130, 40, 1, true).translate(0, 62, 0), m), d = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 2.2, 40, 1, true), m); this.b.add(c, d); this.b.visible = false; this.b.traverse(o => { o.renderOrder = 6; }); scene.add(this.b);
  }
  pick(x, z, yaw, wide) {
    for (let i = 0; i < 24; i++) { const a = yaw + (Math.random() - .5) * (wide ? 6.28 : 1.6 + i * .2), d = 380 + Math.random() * 420, tx = x + Math.sin(a) * d, tz = z + Math.cos(a) * d; if (!this.w.tileAt(tx, tz)?.segs) continue; const r = this.w.nearestRoad(tx, tz, (qx, qz, rank) => rank >= 3); if (r && r.d < 160 && Math.hypot(r.x - x, r.z - z) > 260) return r; } return null;
  }
  start(car) { const g = this.pick(car.pos.x, car.pos.z, this.yaw(car)); if (!g) return false; this.on = true; this.n = 0; this.time = -3; this.par = 0; this.set(g, car.pos.x, car.pos.z); return true; }
  yaw(c) { const q = c.quat; return Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)); }
  set(g, x, z) { this.g = g; this.par += Math.hypot(g.x - x, g.z - z) * 1.45 / 17 + 2; this.b.position.set(g.x, g.h, g.z); this.b.visible = true; }
  stop() { this.on = false; this.b.visible = false; }
  update(dt, car) {
    if (!this.on) return; const a = Math.ceil(-this.time); this.time += dt; this.mat.uniforms.t.value += dt; if (this.time < 0 && Math.ceil(-this.time) !== a) this.cb.tick(Math.ceil(-this.time)); if (this.time >= 0 && this.time - dt < 0) this.cb.tick(0);
    const d = this.dist = Math.hypot(car.pos.x - this.g.x, car.pos.z - this.g.z); if (d > 11) return; this.n++;
    if (this.n >= GATES) { this.stop(); const r = this.time / this.par; this.cb.done(this.time, this.par, r < .8 ? 'Gold' : r < 1 ? 'Silver' : r < 1.35 ? 'Bronze' : null); return; }
    const g = this.pick(this.g.x, this.g.z, this.yaw(car)) || this.pick(this.g.x, this.g.z, 0, true); if (!g) { this.stop(); this.cb.lost(); return; } this.cb.gate(this.n); this.set(g, this.g.x, this.g.z);
  }
}
