// Grass and weeds growing near the car. One pool of tufts is laid on a grid that moves with the car; each tuft's place,
// size and colour depend only on where it stands, so nothing shifts as you drive.
import * as THREE from 'three';
import { env } from './sky.js';
const STEP = .86, h = (x, z, k) => { const v = Math.sin(x * 127.1 + z * 311.7 + k * 74.7) * 43758.5453; return v - Math.floor(v); };
//            none bare grass wood farm sand rock ice urban built lake wet scrub ocean park
const GROW = { 0: [.4, .5], 1: [.95, .8], 2: [.6, .7], 3: [.8, .9], 10: [.9, 1.1], 11: [.75, 1], 13: [.7, .45] };
export class Grass {
  constructor(scene, world) {
    this.w = world; this.R = 34; const N = this.N = Math.ceil(this.R * 2 / STEP), max = this.max = 5600, blades = [];
    for (let i = 0; i < 13; i++) { const a = i * 2.4, r = .05 + .24 * ((i * .618) % 1), x = Math.cos(a) * r, z = Math.sin(a) * r, l = .3 + .3 * ((i * .37) % 1), w = .026, c = Math.cos(a + 1), s = Math.sin(a + 1), o = .12 + .1 * ((i * .71) % 1); blades.push([x - c * w, 0, z - s * w], [x + c * w, 0, z + s * w], [x + Math.cos(a) * o, l, z + Math.sin(a) * o]); }
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(blades.flat(), 3)); this.a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4); this.c = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3); this.a.setUsage(THREE.DynamicDrawUsage); this.c.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aP', this.a); g.setAttribute('aC', this.c); g.instanceCount = 0;
    this.m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ side: THREE.DoubleSide })); this.m.material.onBeforeCompile = sh => { sh.uniforms.uTime = env.uTime; sh.uniforms.uEye = this.eye = { value: new THREE.Vector3() }; sh.uniforms.uR = { value: this.R };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aP; attribute vec3 aC; varying vec3 vG; uniform float uTime, uR; uniform vec3 uEye;').replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0., 1., 0.);').replace('#include <begin_vertex>', `float d = distance(aP.xz, uEye.xz), k = aP.w * (1. - smoothstep(uR * .55, uR, d)), a = fract(aP.x * 7.3 + aP.z * 3.1) * 6.28; vec3 p = position * vec3(1.35, 1., 1.35); p.xz = mat2(cos(a), -sin(a), sin(a), cos(a)) * p.xz; p *= k; p.x += sin(uTime * 2.1 + aP.x * .6 + aP.z * .3) * .09 * position.y * k; vec3 transformed = p + aP.xyz; vG = aC * mix(.62, 1.2, smoothstep(0., .45, position.y));`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vG;').replace('#include <map_fragment>', 'diffuseColor.rgb = vG;').replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;'); };
    this.m.frustumCulled = false; this.m.receiveShadow = true; scene.add(this.m); this.at = null; this.on = true;
  }
  clear() { this.at = null; this.m.geometry.instanceCount = 0; }
  update(x, z) {
    this.m.visible = this.on && !this.w.tun && !this.buried; if (!this.m.visible) return; if (this.eye) this.eye.value.set(x, 0, z); const gx = Math.round(x / STEP / 4) * 4, gz = Math.round(z / STEP / 4) * 4, k = gx + ',' + gz + ',' + this.w.near.size; if (this.at === k) return; this.at = k;
    const W = this.w, n = this.N >> 1, A = this.a.array, C = this.c.array; let c = 0, t = null, X0 = 0, Z0 = 0, Y = W.lat0 || 0; const dry = Math.abs(Y) < 34 ? .5 : .2;
    for (let j = -n; j <= n && c < this.max; j++) for (let i = -n; i <= n && c < this.max; i++) {
      if (i * i + j * j > n * n) continue; const ix = gx + i, iz = gz + j, r = h(ix, iz, 1), px = (ix + (h(ix, iz, 2) - .5) * .9) * STEP, pz = (iz + (h(ix, iz, 3) - .5) * .9) * STEP; if (!t || px < X0 || pz < Z0 || px >= X0 + t.S || pz >= Z0 + t.S) { t = W.tileAt(px, pz); if (!t || t.state < 3) { t = null; continue; } X0 = t.X; Z0 = t.Zz; }
      const lx = px - X0, lz = pz - Z0, cl = t.cls[(lz / t.S * t.clsN | 0) * t.clsN + (lx / t.S * t.clsN | 0)], q = GROW[cl]; if (!q || r > q[0]) continue; if (W.onAnyRoad(t, lx, lz)) continue; const y = W.terrainH(t, lx, lz); if (y > (t.green ?? 2600)) continue;
      const s = (.55 + h(ix, iz, 4) * .75) * q[1] * (h(Math.round(ix / 6), Math.round(iz / 6), 5) * .7 + .55), v = h(ix, iz, 6), d = dry + v * .3; A[c * 4] = px; A[c * 4 + 1] = y - .03; A[c * 4 + 2] = pz; A[c * 4 + 3] = s; C[c * 3] = .19 + .24 * d + v * .04; C[c * 3 + 1] = .29 + .1 * d + v * .06; C[c * 3 + 2] = .07 + .06 * d; c++;
    }
    this.m.geometry.instanceCount = c; this.a.needsUpdate = this.c.needsUpdate = true;
  }
}
