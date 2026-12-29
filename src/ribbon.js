// The path autodrive means to take, drawn on the road ahead of the car
import * as THREE from 'three';
import { env } from './sky.js';
const N = 40;
export class Ribbon {
  constructor(scene) {
    this.p = new Float32Array(N * 6); this.u = new Float32Array(N * 4); const g = this.g = new THREE.BufferGeometry(), ix = []; for (let i = 0; i < N - 1; i++) { const a = i * 2; ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } g.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('uv', new THREE.BufferAttribute(this.u, 2).setUsage(THREE.DynamicDrawUsage)); g.setIndex(ix);
    this.m = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16, uniforms: { uTime: env.uTime, uN: env.uNight, uEnd: { value: 100 }, uSlow: { value: 0 } }, vertexShader: 'varying vec2 u; void main(){ u = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: `varying vec2 u; uniform float uTime, uN, uEnd, uSlow; void main(){ float x = abs(u.x), ch = fract((u.y - x * 1.1) / 7. - uTime * .55), a = mix(.16, .5, smoothstep(.0, .06, ch) * smoothstep(.42, .36, ch)) + .5 * smoothstep(.86, .93, x) * smoothstep(1., .97, x); a *= smoothstep(3., 9., u.y) * smoothstep(uEnd, uEnd * .55, u.y); gl_FragColor = vec4(mix(vec3(.05, .42, 1.), vec3(1., .36, .05), uSlow) * mix(1.25, .55, uN), a); }` }));
    this.m.frustumCulled = false; this.m.renderOrder = 4; this.m.visible = false; scene.add(this.m); this.slow = 0;
  }
  update(auto, car, dt) {
    const P = auto.pts; this.m.visible = auto.on && !!P && !car.chute; if (!this.m.visible) return; const n = Math.min(N, P.length), W = .85; let run = 0; this.slow += ((auto.say || auto.wild ? 1 : 0) - this.slow) * Math.min(1, dt * 3); this.m.material.uniforms.uSlow.value = this.slow * .85;
    for (let i = 0; i < N; i++) { const k = Math.min(i, n - 1), q = P[k], a = P[Math.max(0, k - 1)], b = P[Math.min(n - 1, k + 1)], dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1; if (i && i < n) run += Math.hypot(q.x - a.x, q.z - a.z); const y = q.h + .16; this.p.set([q.x - dz / l * W, y, q.z + dx / l * W, q.x + dz / l * W, y, q.z - dx / l * W], i * 6); this.u.set([1, run, -1, run], i * 4); }
    this.m.material.uniforms.uEnd.value = Math.max(20, run); this.g.attributes.position.needsUpdate = this.g.attributes.uv.needsUpdate = true;
  }
}
