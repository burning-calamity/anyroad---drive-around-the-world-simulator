// Rain: streaks in a box that travels with the camera. The clouds themselves are in volume.js.
import * as THREE from 'three';
import { env } from './sky.js';

export class Rain {
  constructor(scenes) {
    const n = 4200, q = new Float32Array(n * 6), e = new Float32Array(n * 2); for (let i = 0; i < n; i++) { const p = [Math.random(), Math.random(), Math.random()]; q.set([...p, ...p], i * 6); e.set([0, 1], i * 2); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(q, 3)); g.setAttribute('e', new THREE.BufferAttribute(e, 1)); this.vel = { value: new THREE.Vector3() }; this.off = { value: new THREE.Vector3() };
    this.m = new THREE.LineSegments(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uO: this.off, uV: this.vel, uHorizon: env.uHorizon }, vertexShader: 'attribute float e; uniform vec3 uO, uV; varying float vA; const vec3 B = vec3(34., 24., 34.); void main(){ vec3 p = (fract(position - uO / B) - .5) * B; vec3 w = p - uV * e * .028; vA = (1. - e) * smoothstep(17., 9., length(p.xz)) * smoothstep(.8, 2.5, length(p)); gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * w, 1.); }', fragmentShader: 'uniform vec3 uHorizon; varying float vA; void main(){ gl_FragColor = vec4(uHorizon * 1.1 + .06, vA * .5); }' }));
    this.m.frustumCulled = false; this.m.visible = false; this.m.renderOrder = 7; scenes.near.add(this.m); this.fall = new THREE.Vector3();
  }
  // kind: the weather; vel: speed of the camera, so rain slants; roofed: in a tunnel
  update(dt, kind, vel, roofed) {
    this.m.visible = kind === 'rain' && !roofed; if (!this.m.visible) return;
    this.fall.set(1.4, -10.5, .6); this.off.value.addScaledVector(vel, dt).addScaledVector(this.fall, -dt); this.off.value.x %= 3400; this.off.value.y %= 2400; this.off.value.z %= 3400; this.vel.value.copy(this.fall).sub(vel).clampLength(0, 46);
  }
}
