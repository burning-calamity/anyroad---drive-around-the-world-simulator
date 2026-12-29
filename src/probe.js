// What shiny things mirror. A small cube of pictures is kept round the player, with sky, clouds, land, houses and bridges
// in it; its sides are drawn afresh one after the other, a third of a side a frame, so none is ever more than a third of a second old. Paint,
// glass, metal and wet roads all look into it. A second cube holds the clouds alone, for the sea. For puddles there is
// more: they follow the mirrored ray through the last picture on the screen, so what stands next to them shows up exactly.
import * as THREE from 'three';
import { pass, target, quad, U } from './gpu.js';
import { air, SKY } from './atmo.js';
import { lit } from './shade.js';

const N = 128, M = 64;
export const last = { uLast: U(null), uLastVP: U(new THREE.Matrix4()), uLastOn: U(0) }; // the picture before this one, at half size, with the distance of every dot
export const heaven = { uHeaven: U(null) };
// Follows a ray from p along r through the last picture; returns colour, and how sure it is
export const TRACE = `uniform sampler2D uLast; uniform mat4 uLastVP; uniform float uLastOn;
  vec4 traceLast(vec3 p, vec3 r, float j) { if (uLastOn < .5) return vec4(0.); float t = .25 + .3 * j, was = 0.; for (int i = 0; i < 22; i++) { vec3 w = p + r * t; vec4 q = uLastVP * vec4(w, 1.); if (q.w < .2) return vec4(0.); vec2 u = q.xy / q.w * .5 + .5; if (u.x < .002 || u.x > .998 || u.y < .002 || u.y > .998) return vec4(0.); float d = texture2D(uLast, u).a, o = q.w - d;
      if (o > .02 && o < .35 + t * .16) { float a = was, b = t; for (int k = 0; k < 4; k++) { float m = (a + b) * .5; vec4 z = uLastVP * vec4(p + r * m, 1.); if (z.w > texture2D(uLast, z.xy / z.w * .5 + .5).a + .02) b = m; else a = m; } q = uLastVP * vec4(p + r * b, 1.); u = q.xy / q.w * .5 + .5; vec2 e = min(u, 1. - u); return vec4(texture2D(uLast, u).rgb, smoothstep(0., .08, min(e.x, e.y)) * smoothstep(130., 60., t)); }
      was = t; t = t * 1.27 + .12; } return vec4(0.); }`;

export class Probe {
  constructor(renderer, scenes, volume) {
    this.r = renderer; this.sc = scenes; this.v = volume; const o = { type: THREE.HalfFloatType, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.cube = new THREE.WebGLCubeRenderTarget(N, { ...o, depthBuffer: true }); this.sky = new THREE.WebGLCubeRenderTarget(M, { ...o, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }); heaven.uHeaven.value = this.sky.texture;
    this.clean = new THREE.WebGLCubeRenderTarget(N, { ...o, depthBuffer: false }); this.near = new THREE.CubeCamera(1.6, 2600, this.cube); this.far = new THREE.CubeCamera(60, 90000, this.cube); for (const c of [this.near, this.far]) { c.coordinateSystem = renderer.coordinateSystem; c.updateCoordinateSystem(); for (const k of c.children) k.layers.set(2); } // only land, roads, houses and bridges are on layer 2, and every light: were one missing, all materials would have to change over
    this.pm = new THREE.PMREMGenerator(renderer); this.out = null; this.i = 0; this.t = 0; this.fresh = true; this.on = true; this.below = new THREE.Color(); this.dist = target(M * 2, M * 2, { type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); renderer.setRenderTarget(this.dist); renderer.setClearColor(0xffffff, 1); renderer.clear(true, false, false); renderer.setRenderTarget(null); this.cl = target(M, M, { count: 2 });
    const cam = { uCamR: U(new THREE.Matrix3()) }; this.mFar = pass('out vec4 o; void main(){ o = vec4(1e6); }'); quad.draw(renderer, this.mFar, this.dist); renderer.setRenderTarget(null);
    this.mCopy = pass('out vec4 o; uniform sampler2D t; void main(){ o = texelFetch(t, ivec2(gl_FragCoord.xy), 0); if (!(o.r + o.g + o.b + o.a >= 0. && o.r + o.g + o.b < 1e4)) o = vec4(0., 0., 0., 1.); }', { t: U(null) });
    // One dot that is not a number, or far too bright, would spread over everything that shines: they are taken out first
    this.mClean = pass('out vec4 o; uniform samplerCube t; uniform mat3 uCamR; void main(){ vec3 c = textureLod(t, uCamR * vec3(1. - u * 2., -1.), 0.).rgb; if (!(c.r >= 0. && c.r < 1e4) || !(c.g >= 0. && c.g < 1e4) || !(c.b >= 0. && c.b < 1e4)) c = vec3(0.); float m = max(c.r, max(c.g, c.b)); o = vec4(c * min(1., 45. / max(m, 1e-3)), 1.); }', { t: U(this.cube.texture), ...cam });
    this.mBack = pass(`out vec4 o; ${SKY} uniform mat3 uCamR; uniform sampler2D t; uniform vec3 uBelow; void main(){ vec3 d = normalize(uCamR * vec3(1. - u * 2., -1.)); vec4 c = texture(t, u); vec3 s = sky(d); s = mix(s, uBelow, smoothstep(.01, -.04, d.y)); o = vec4(s * c.a + c.rgb, 1.); }`, { ...air, ...cam, t: U(this.cl.textures[0]), uBelow: U(this.below) });
  }
  reset() { this.fresh = true; }
  // One side of the cube, in two halves: sky, clouds and the far country, then what is near
  back(i, pos, bare) {
    const r = this.r, V = this.v, back = this.mBack.uniforms; for (const c of [this.near, this.far]) { c.position.copy(pos); c.updateMatrixWorld(true); } const R = back.uCamR.value.setFromMatrix4(this.near.children[i].matrixWorld);
    if (V.on && (V.cl.uLay.value.z > 0 || V.list.some(p => p.k > 0))) V.peek(R, pos, this.dist, this.cl); else { r.setRenderTarget(this.cl); r.setClearColor(0, 1); r.clear(true, false, false); }
    this.mCopy.uniforms.t.value = this.cl.textures[0]; quad.draw(r, this.mCopy, this.sky, i); r.setRenderTarget(this.cube, i); r.setClearColor(0, 1); r.clear(true, true, false); quad.draw(r, this.mBack, this.cube, i); if (!bare && i !== 2 && i !== 3) this.show(this.sc.far, this.far.children[i], i); if (bare) this.wash(i);
  }
  wash(i) { this.mClean.uniforms.uCamR.value.setFromMatrix4(this.near.children[i].matrixWorld); quad.draw(this.r, this.mClean, this.clean, i); }
  front(i) { this.r.setRenderTarget(this.cube, i); this.r.clear(false, true, false); this.show(this.sc.near, this.near.children[i], i); this.wash(i); }
  show(sc, cam, i) { const auto = sc.matrixWorldAutoUpdate; sc.matrixWorldAutoUpdate = false; lit.uMir.value = 1; this.r.setRenderTarget(this.cube, i); this.r.render(sc, cam); lit.uMir.value = 0; sc.matrixWorldAutoUpdate = auto; }
  soften() { this.out = this.pm.fromCubemap(this.clean.texture, this.out); if (this.sc.near.environment !== this.out.texture) { this.sc.near.environment = this.out.texture; this.sc.near.environmentIntensity = 1; } }
  // A third of a side each frame: every side comes round again within a third of a second
  update(pos, below, meter) {
    if (!this.fresh && !this.on) return; meter?.start('What shiny things mirror'); this.below.copy(below); const r = this.r, was = r.getRenderTarget(), ac = r.autoClear, auto = r.shadowMap.autoUpdate; r.autoClear = false; r.shadowMap.autoUpdate = false;
    if (!this.out) { for (let i = 0; i < 6; i++) this.back(i, pos, true); this.soften(); } // the very first time there has to be something to mirror already
    if (this.fresh) { for (let i = 0; i < 6; i++) { this.back(i, pos, !this.on); if (this.on) this.front(i); } this.soften(); this.fresh = false; this.t = 0; }
    else { const k = this.t++ % 3; if (k === 0) this.back(this.i, pos); else if (k === 1) this.front(this.i); else { this.soften(); this.i = (this.i + 1) % 6; } }
    r.setRenderTarget(was); r.autoClear = ac; r.shadowMap.autoUpdate = auto; meter?.stop();
  }
}
