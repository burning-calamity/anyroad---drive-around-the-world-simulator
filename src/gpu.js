// Small tools for drawing whole-screen passes, and a stopwatch that asks the graphics card itself how long each took.
import * as THREE from 'three';

const TRI = new THREE.BufferGeometry(); TRI.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
const VS = 'out vec2 u; void main(){ u = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }';
export const U = v => ({ value: v });
export const pass = (fragmentShader, uniforms = {}, extra = {}) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: 'precision highp sampler3D; precision highp sampler2DArray; in vec2 u;\n' + fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, fog: false, ...extra });
export const target = (w, h, o = {}) => { const t = new THREE.WebGLRenderTarget(Math.max(1, w | 0), Math.max(1, h | 0), { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false, ...o }); return t; };
// A cheap, well spread pattern of random-looking numbers, one per pixel; k moves it on from frame to frame
export const IGN = 'float ign(vec2 p, float k){ p += k * 5.588238; return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }\n';

class Quad {
  constructor() { this.scene = new THREE.Scene(); this.mesh = new THREE.Mesh(TRI); this.mesh.frustumCulled = false; this.scene.add(this.mesh); this.scene.matrixWorldAutoUpdate = false; this.cam = new THREE.Camera(); }
  draw(r, mat, target, layer) { this.mesh.material = mat; r.setRenderTarget(target, layer); r.render(this.scene, this.cam); }
}
export const quad = new Quad();

// Milliseconds the graphics card spends on each named part of a frame. Only one query can run at a time, so parts follow
// one another; the answers arrive a few frames later.
export class Meter {
  constructor(renderer) { const g = this.g = renderer.getContext(); this.x = g.getExtension('EXT_disjoint_timer_query_webgl2'); this.on = false; this.pool = []; this.wait = []; this.sum = new Map(); this.ms = new Map(); this.n = 0; this.cur = null; this.frame = 0; this.log = null; }
  start(name) { if (!this.on || !this.x) return; this.stop(); const q = this.pool.pop() || this.g.createQuery(); this.g.beginQuery(this.x.TIME_ELAPSED_EXT, q); this.cur = { name, q, f: this.frame }; }
  stop() { if (!this.cur) return; this.g.endQuery(this.x.TIME_ELAPSED_EXT); this.wait.push(this.cur); this.cur = null; }
  end() { // of the frame
    if (!this.on) return; this.stop(); this.frame++; const bad = this.g.getParameter(this.x.GPU_DISJOINT_EXT);
    while (this.wait.length) { const e = this.wait[0]; if (!this.g.getQueryParameter(e.q, this.g.QUERY_RESULT_AVAILABLE)) break; const v = this.g.getQueryParameter(e.q, this.g.QUERY_RESULT) / 1e6; this.pool.push(e.q); this.wait.shift(); if (bad) continue; if (this.sumF !== e.f) { this.close(); this.sumF = e.f; } this.sum.set(e.name, (this.sum.get(e.name) || 0) + v); }
  }
  close() { if (this.sum.size) { for (const [k, v] of this.sum) { const o = this.ms.get(k); this.ms.set(k, o === undefined ? v : o + (v - o) * .08); } for (const k of this.ms.keys()) if (!this.sum.has(k)) this.ms.set(k, this.ms.get(k) * .92); this.log?.push(Object.fromEntries(this.sum)); } this.sum.clear(); }
  reset() { this.ms.clear(); this.sum.clear(); }
  get total() { let s = 0; for (const v of this.ms.values()) s += v; return s; }
}
