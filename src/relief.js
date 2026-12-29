// The lie of the land as one picture seen from straight above, at two scales: a sharp one round the player and a wide one
// out to the edge of the map. For every spot it holds the height of the ground, the height below which mountains keep
// the sun out, the distance to the nearest shore, and how much of the sky can be seen from there. The haze, the clouds'
// light shafts, the sea and every sunlit surface read it. It is only redrawn when the land, the sun or the place changes.
import * as THREE from 'three';
import { pass, target, quad, U } from './gpu.js';

const N = 1024; export const relief = { uTop: U(null), uTopA: U(new THREE.Vector4(0, 0, 1 / 6500, 0)), uTopB: U(new THREE.Vector4(0, 0, 1 / 68000, 0)) }; // where each picture starts, one over its width, and the height its heights are counted from: sixteen bits are enough for those, and much quicker to read
export const TOP = `
  uniform highp sampler2D uTop; uniform vec4 uTopA, uTopB;
  float topFine(vec2 p) { vec2 a = abs((p - uTopA.xy) * uTopA.z - .5); return smoothstep(.492, .45, max(a.x, a.y)); }
  vec4 topAt(vec2 p, out float fine) { // height, shade height, shore distance (more than 0 in the water), open sky
    fine = topFine(p); vec4 r = vec4(0.); if (fine < 1.) { vec2 b = clamp((p - uTopB.xy) * uTopB.z, .001, .999); r = texture(uTop, vec2(.5 + b.x * .5, b.y)); r.xy += uTopB.w; }
    if (fine > 0.) { vec2 a = clamp((p - uTopA.xy) * uTopA.z, .001, .999); vec4 q = texture(uTop, vec2(a.x * .5, a.y)); q.xy += uTopA.w; r = mix(r, q, fine); } return r; }
  float hillSun(float y, float shade, float fine) { float w = mix(26., 3., fine); return smoothstep(-w, w, y - shade); }`;
const floats = { type: THREE.FloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };

export class Relief {
  constructor(renderer, world) {
    this.r = renderer; this.w = world; this.scene = new THREE.Scene(); this.scene.matrixWorldAutoUpdate = false; this.cam = new THREE.Camera(); const two = { ...floats, format: THREE.RGFormat }, one = { ...floats, format: THREE.RedFormat };
    this.raw = target(N, N, two); this.sh = [target(N, N, one), target(N, N, one)]; this.jf = [0, 1].map(() => target(N, N, { format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })); this.vis = target(N / 2, N / 2, { type: THREE.UnsignedByteType }); this.top = target(2 * N, N); relief.uTop.value = this.top.texture;
    this.lv = [{ E: 6500, u: relief.uTopA, step: 520, at: [1e9, 1e9], dirty: true, t: 0 }, { E: 68000, u: relief.uTopB, step: 5200, at: [1e9, 1e9], dirty: true, t: 0 }]; this.job = null; this.sun = new THREE.Vector3(0, 1, 0);
    const u = this.u = { t: U(null), t2: U(null), tJ: U(null), uD: U(new THREE.Vector4()), uE: U(1), uK: U(1), uTopB: relief.uTopB, uTop: relief.uTop, uO: U(new THREE.Vector3()) };
    this.mSeed = pass('out vec4 o; uniform sampler2D t; void main(){ ivec2 p = ivec2(gl_FragCoord.xy); float a = texelFetch(t, p, 0).g - .5; bool e = false; for (int i = 0; i < 4; i++) { ivec2 q = clamp(p + ivec2(i == 0 ? 1 : i == 1 ? -1 : 0, i == 2 ? 1 : i == 3 ? -1 : 0), ivec2(0), ivec2(1023)); if ((texelFetch(t, q, 0).g - .5) * a < 0.) e = true; } o = vec4(e ? gl_FragCoord.xy : vec2(-9999.), 0., 1.); }', u);
    this.mJump = pass('out vec4 o; uniform sampler2D tJ; uniform float uK; void main(){ vec2 b = texelFetch(tJ, ivec2(gl_FragCoord.xy), 0).xy; float d = distance(b, gl_FragCoord.xy); for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { ivec2 q = ivec2(gl_FragCoord.xy) + ivec2(i, j) * int(uK); if (any(lessThan(q, ivec2(0))) || any(greaterThan(q, ivec2(1023)))) continue; vec2 c = texelFetch(tJ, q, 0).xy; float e = distance(c, gl_FragCoord.xy); if (e < d) { d = e; b = c; } } o = vec4(b, 0., 1.); }', u);
    // How high the shade of the mountains reaches: each pass looks twice as far towards the sun as the one before
    this.mShade = pass('out vec4 o; uniform sampler2D t; uniform vec4 uD; void main(){ float a = texture(t, u).r; vec2 q = u + uD.xy; float b = all(greaterThan(q, vec2(0.))) && all(lessThan(q, vec2(1.))) ? texture(t, q).r - uD.z : -1e4; o = vec4(max(a, b), 0., 0., 1.); }', u);
    this.mVis = pass('out vec4 o; uniform sampler2D t; uniform float uE; void main(){ float h = texture(t, u).r + uE * .0009, s = 0.; for (int i = 0; i < 8; i++) { float a = (float(i) + .5) * .785398, m = 0., r = uE / 1024. * 1.5; vec2 d = vec2(cos(a), sin(a)); for (int j = 0; j < 9; j++) { m = max(m, (texture(t, u + d * r / uE).r - h) / r); r *= 1.75; } s += 1. - m / sqrt(1. + m * m); } o = vec4(s / 8., 0., 0., 1.); }', u);
    this.mAll = pass(`out vec4 o; uniform sampler2D t, t2, tJ, uTop; uniform sampler2D tV; uniform vec4 uD, uTopB; uniform vec3 uO; uniform float uE, uK, uBase; void main(){ vec2 g = texture(t, u).rg; vec2 q = u + uD.xy; float s = all(greaterThan(q, vec2(0.))) && all(lessThan(q, vec2(1.))) ? texture(t2, q).r - uD.z : -1e4;
      if (uK < .5) { vec2 b = (uO.xy + u * uE - uTopB.xy) * uTopB.z; if (all(greaterThan(b, vec2(.002))) && all(lessThan(b, vec2(.998)))) s = max(s, texture(uTop, vec2(.5 + b.x * .5, b.y)).g + uTopB.w); } // what lies beyond the edge of the sharp picture still casts a shade into it
      float d = min(distance(texelFetch(tJ, ivec2(gl_FragCoord.x - uK * 1024., gl_FragCoord.y), 0).xy, vec2(gl_FragCoord.x - uK * 1024., gl_FragCoord.y)) * uE / 1024., 9e3); o = vec4(g.r - uBase, max(s - uBase, -3e4), g.g > .5 ? d : -d, texture(tV, u).r); }`, { ...u, tV: U(this.vis.texture), uBase: U(0) });
  }
  // One flat copy of a tile's ground, drawn from above
  mat(water) { return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, side: THREE.DoubleSide, uniforms: { uWater: U(water), uO: this.u.uO }, vertexShader: 'uniform vec3 uO; out vec3 v; void main(){ vec4 w = modelMatrix * vec4(position, 1.); v = vec3(uv, w.y); gl_Position = vec4((w.xz - uO.xy) * uO.z * 2. - 1., 0., 1.); }', fragmentShader: 'in vec3 v; out vec4 o; uniform sampler2D uWater; void main(){ o = vec4(v.z, texture(uWater, v.xy).r * 2. - 1., 0., 1.); }' }); }
  touch(far) { this.lv[far ? 1 : 0].dirty = true; }
  light(dir) { this.sun.copy(dir); this.lv[0].dirty = this.lv[1].dirty = true; }
  reset() { for (const l of this.lv) { l.dirty = true; l.at = [1e9, 1e9]; l.t = 0; } this.job = null; this.gen = (this.gen || 0) + 1; }
  update(x, z, all) { // a step at a time, so no frame has to wait; all: finish now
    this.lv[1].E = Math.max(40000, this.w.farRadius * 2.6); this.lv[1].step = this.lv[1].E / 13;
    do {
      if (!this.job) { const now = performance.now(), i = this.lv.findIndex((l, i) => (l.dirty || Math.hypot(x - l.at[0], z - l.at[1]) > l.step) && (all || now - l.t > (l.fresh ? 700 : 150))); if (i < 0) return; const l = this.lv[i], q = l.E / N; l.dirty = false; l.t = now; l.fresh = (l.fresh || 0) + 1; l.at = [x, z]; this.job = { l, i, k: 0, ox: Math.round((x - l.E / 2) / q) * q, oz: Math.round((z - l.E / 2) / q) * q, gen: this.gen }; }
      this.step(this.job);
    } while (all || this.job?.quick);
  }
  step(J) {
    const r = this.r, u = this.u, { l } = J, E = l.E, was = r.getRenderTarget(), ac = r.autoClear, sun = this.sun, sh = Math.hypot(sun.x, sun.z) || 1e-4, dx = sun.x / sh, dz = sun.z / sh, tan = Math.max(.012, sun.y / sh), auto = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false; r.autoClear = false;
    if (J.k === 0) { // the tiles themselves, far ones first
      this.scene.children.length = 0; let n = 0; for (const m of J.i ? [this.w.far, this.w.near] : [this.w.far, this.w.near]) for (const t of m.values()) if (t.cap && t.group) { t.cap.renderOrder = n++; this.scene.children.push(t.cap); } u.uO.value.set(J.ox, J.oz, 1 / E); r.setRenderTarget(this.raw); r.setClearColor(0, 0); r.clear(); if (n) r.render(this.scene, this.cam); this.scene.children.length = 0;
    } else if (J.k === 1) { u.t.value = this.raw.texture; quad.draw(r, this.mSeed, this.jf[0]); let a = 0; for (let k = 512; k >= 1; k /= 2) { u.tJ.value = this.jf[a].texture; u.uK.value = k; quad.draw(r, this.mJump, this.jf[a ^= 1]); } J.j = a; }
    else if (J.k === 2) { let a = 0, src = this.raw; for (let k = 1; k <= 512; k *= 2) { const L = k * E / N; u.t.value = src.texture; u.uD.value.set(dx * L / E, dz * L / E, L * tan, 0); quad.draw(r, this.mShade, this.sh[a]); src = this.sh[a]; a ^= 1; } J.s = a ^ 1; }
    else { u.t.value = this.raw.texture; u.uE.value = E; quad.draw(r, this.mVis, this.vis); const L = 2.2 * E / N; u.t2.value = this.sh[J.s].texture; u.tJ.value = this.jf[J.j].texture; u.uD.value.set(dx * L / E, dz * L / E, L * tan, 0); u.uK.value = J.i; u.uO.value.set(J.ox, J.oz, 1 / E); const uT = this.mAll.uniforms.uTop, keep = this.keep ||= target(2 * N, N); let base = this.w.tileAt(l.at[0], l.at[1]); base = Math.round((base?.H ? base.H[base.H.length >> 1] : 0) / 10) * 10; this.mAll.uniforms.uBase.value = base; // read the old picture while drawing the new one
      this.copy ||= pass('out vec4 o; uniform sampler2D t; void main(){ o = texelFetch(t, ivec2(gl_FragCoord.xy), 0); }', { t: U(null) }); this.copy.uniforms.t.value = this.top.texture; quad.draw(r, this.copy, keep); uT.value = keep.texture; this.top.viewport.set(J.i * N, 0, N, N); quad.draw(r, this.mAll, this.top); this.top.viewport.set(0, 0, 2 * N, N); uT.value = this.top.texture; l.u.value.set(J.ox, J.oz, 1 / E, base); if (J.i) this.lv[0].dirty = true; }
    r.setRenderTarget(was); r.autoClear = ac; r.shadowMap.autoUpdate = auto; this.job = ++J.k > 3 ? null : J;
  }
}
