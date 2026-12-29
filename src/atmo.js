// The air. Sunlight is scattered by the molecules of the air (Rayleigh, which makes the sky blue) and by haze (Mie, which
// makes the glow round the sun), and the ozone layer keeps the evening sky blue overhead. All of it is worked out from
// the real numbers for Earth: three small tables hold how much sunlight gets through, how much light bounces about more
// than once, and what the whole sky looks like from where the camera is.
import * as THREE from 'three';
import { pass, target, quad, U } from './gpu.js';

export const E0 = 5.4; // sunlight above the air, in the units the rest of the game is lit with
export const air = { uTrT: U(null), uMsT: U(null), uSkyT: U(null), uMie: U(5), uAlt: U(100), uGloom: U(0), uGlow: U(new THREE.Vector4(0, 0, 0, 1)), uSunD: U(new THREE.Vector3(0, 1, 0)), uE0: U(E0) };
// uMie: haze, 1 is the clearest day there is. uGloom: how overcast. uGlow: light of the night sky, and how much of the day is left

export const ATMO = `
  const float RG = 6360e3, RT = 6460e3, PI_ = 3.14159265; const vec3 BR = vec3(5.802, 13.558, 33.1) * 1e-6, OZ = vec3(.650, 1.881, .085) * 1e-6;
  uniform float uMie; uniform sampler2D uTrT;
  void airAt(float h, out vec3 sR, out float sM, out vec3 ext) { h = max(h, 0.); float r = exp(-h / 8000.), m = exp(-h / 1200.) * uMie; sR = BR * r; sM = 3.996e-6 * m; ext = sR + 4.44e-6 * m + OZ * max(0., 1. - abs(h - 25e3) / 15e3); }
  float edge(float r, float mu, float R) { float d = r * r * (mu * mu - 1.) + R * R; return d < 0. ? -1. : -r * mu + sqrt(d); } // to the sphere of radius R, from inside it
  float ground(float r, float mu) { float d = r * r * (mu * mu - 1.) + RG * RG; return d < 0. || mu > 0. ? -1. : max(0., -r * mu - sqrt(d)); }
  vec2 trUV(float r, float mu) { float H = sqrt(RT * RT - RG * RG), p = sqrt(max(0., r * r - RG * RG)), d = max(0., edge(r, mu, RT)), a = RT - r, b = p + H; return vec2((d - a) / (b - a), p / H); }
  vec3 sunThrough(float h, float mu) { float r = RG + max(h, 1.); vec3 t = texture(uTrT, trUV(r, mu)).rgb; float hz = -sqrt(max(0., 1. - RG * RG / (r * r))); return t * smoothstep(hz - .012, hz + .012, mu); } // the sun is a disc: it sets gradually
  float phR(float c) { return .0596831 * (1. + c * c); }
  float phM(float c, float g) { float k = .1193662 * (1. - g * g) / (2. + g * g); return k * (1. + c * c) / pow(max(1. + g * g - 2. * g * c, 1e-4), 1.5); }`;
// Reading the finished sky, in any shader: the light that arrives from direction d, without the sun's own disc
export const SKY = `
  uniform sampler2D uSkyT; uniform float uAlt; uniform vec3 uSunD; uniform vec4 uGlow;
  vec3 sky(vec3 d) {
    float r = 6360e3 + max(uAlt, 1.), hz = acos(clamp(sqrt(r * r - 6360e3 * 6360e3) / r, 0., 1.)), zh = 3.14159265 - hz, a = acos(clamp(d.y, -1., 1.)), v = a < zh ? (1. - sqrt(max(0., 1. - a / zh))) * .5 : .5 + .5 * sqrt(clamp((a - zh) / hz, 0., 1.));
    vec2 q = d.xz, s = uSunD.xz; float c = dot(q, s) / max(1e-5, length(q) * length(s)); vec3 l = texture(uSkyT, vec2(sqrt(clamp(.5 - .5 * c, 0., 1.)), clamp(v, .004, .996))).rgb;
    return l + uGlow.rgb * mix(1., .34, smoothstep(0., .5, d.y)); }`;

const MARCH = `
  uniform sampler2D uMsT; uniform float uAlt; uniform vec3 uSunD;
  vec3 multi(float h, float mu) { return texture(uMsT, vec2(mu * .5 + .5, clamp(h / 1e5, 0., 1.))).rgb; }`;

export class Atmo {
  constructor(renderer) {
    this.r = renderer; this.tr = target(256, 64); this.ms = target(32, 32); this.sk = target(256, 192); this.read = target(96, 64, { type: THREE.FloatType }); this.sk.texture.wrapS = THREE.ClampToEdgeWrapping; air.uTrT.value = this.tr.texture; air.uMsT.value = this.ms.texture; air.uSkyT.value = this.sk.texture;
    this.mTr = pass(`out vec4 o; ${ATMO} void main(){ float H = sqrt(RT * RT - RG * RG), p = H * u.y, r = sqrt(p * p + RG * RG), a = RT - r, b = p + H, d = a + u.x * (b - a), mu = d < 1. ? 1. : clamp((H * H - p * p - d * d) / (2. * r * d), -1., 1.); vec3 s = vec3(0.), sR, e; float sM, dt = d / 40.; for (int i = 0; i < 40; i++) { float t = (float(i) + .5) * dt, q = sqrt(r * r + t * t + 2. * r * mu * t); airAt(q - RG, sR, sM, e); s += e * dt; } o = vec4(exp(-s), 1.); }`, air);
    this.mMs = pass(`out vec4 o; ${ATMO} void main(){ float mu = u.x * 2. - 1., r = RG + 10. + u.y * (RT - RG - 20.); vec3 sun = vec3(sqrt(1. - mu * mu), mu, 0.), L = vec3(0.), F = vec3(0.);
      for (int j = 0; j < 64; j++) { float a = 2.39996323 * float(j), y = 1. - (float(j) + .5) / 32.; vec3 d = vec3(cos(a) * sqrt(1. - y * y), y, sin(a) * sqrt(1. - y * y)); float g = ground(r, d.y), T = g >= 0. ? g : edge(r, d.y, RT), dt = T / 20.; vec3 tr = vec3(1.), l = vec3(0.), f = vec3(0.);
        for (int i = 0; i < 20; i++) { float t = (float(i) + .3) * dt; vec3 p = vec3(0., r, 0.) + d * t; float q = length(p), sM; vec3 sR, e; airAt(q - RG, sR, sM, e); vec3 st = exp(-e * dt), s = sR + sM, k = (1. - st) / max(e, 1e-9); l += tr * s * .0795775 * sunThrough(q - RG, dot(p, sun) / q) * k; f += tr * s * k; tr *= st; }
        if (g >= 0.) { vec3 p = normalize(vec3(0., r, 0.) + d * g); float c = max(0., dot(p, sun)); l += tr * .3 / PI_ * c * sunThrough(1., c); } L += l / 64.; F += f / 64.; }
      o = vec4(L / (1. - F), 1.); }`, air);
    this.mSk = pass(`out vec4 o; ${ATMO} ${MARCH} uniform float uGloom, uE0; void main(){ float r = RG + max(uAlt, 1.), hz = acos(clamp(sqrt(r * r - RG * RG) / r, 0., 1.)), zh = PI_ - hz, a; if (u.y < .5) { float c = 1. - 2. * u.y; a = zh * (1. - c * c); } else { float c = 2. * u.y - 1.; a = zh + hz * c * c; }
      float c = 1. - 2. * u.x * u.x, sa = sin(a), su = sqrt(max(0., 1. - uSunD.y * uSunD.y)); vec3 d = vec3(sa * c, cos(a), sa * sqrt(max(0., 1. - c * c))), sun = vec3(su, uSunD.y, 0.), L = vec3(0.), tr = vec3(1.); float g = ground(r, d.y), T = g >= 0. ? g : edge(r, d.y, RT), cs = dot(d, sun), pr = phR(cs), pm = phM(cs, .8), t0 = 0.;
      for (int i = 0; i < 40; i++) { float k = (float(i) + 1.) / 40., t1 = T * k * k, dt = t1 - t0, t = t0 + dt * .4; t0 = t1; vec3 p = vec3(0., r, 0.) + d * t; float q = length(p), sM; vec3 sR, e; airAt(q - RG, sR, sM, e); float ms = dot(p, sun) / q; vec3 st = exp(-e * dt), s = (sR * pr + sM * pm) * sunThrough(q - RG, ms) + (sR + sM) * multi(q - RG, ms); L += tr * s * (1. - st) / max(e, 1e-9); tr *= st; }
      if (g >= 0.) { vec3 p = normalize(vec3(0., r, 0.) + d * g); float q = dot(p, sun); L += tr * vec3(.09, .1, .1) / PI_ * (max(0., q) * sunThrough(1., q) + multi(1., q) * PI_); }
      L *= uE0; float y = dot(L, vec3(.3, .5, .2)); o = vec4(mix(L, vec3(.93, .98, 1.05) * mix(y, .5 * uSunD.y + .1, .5) * (uGloom > .8 ? .5 : .72), uGloom * smoothstep(-.05, .1, uSunD.y)), 1.); }`, air);
    this.mRd = pass(`out vec4 o; ${SKY} void main(){ float a = u.x * 6.2831853, y = u.y * 2. - 1., s = sqrt(1. - y * y); o = vec4(sky(vec3(cos(a) * s, y, sin(a) * s)), 1.); }`, air);
    this.sh = new THREE.SphericalHarmonics3(); this.buf = new Float32Array(96 * 64 * 4); this.key = '';
  }
  tables() { if (this.key === air.uMie.value) return; this.key = air.uMie.value; const t = this.r.getRenderTarget(); quad.draw(this.r, this.mTr, this.tr); quad.draw(this.r, this.mMs, this.ms); this.r.setRenderTarget(t); }
  view(alt) { this.tables(); air.uAlt.value = Math.max(2, alt); const t = this.r.getRenderTarget(); quad.draw(this.r, this.mSk, this.sk); this.r.setRenderTarget(t); }
  // Sunlight as it reaches the ground, worked out here too since the lamps need it
  sunlight(y, h = 200) { const H = [0, 0, 0], RG = 6360e3, RT = 6460e3, r = RG + h, mie = air.uMie.value, d = Math.sqrt(r * r * (y * y - 1) + RT * RT) - r * y, n = 60; if (y < 0 && r * r * (y * y - 1) + RG * RG > 0) return H; for (let i = 0; i < n; i++) { const k0 = i / n, k1 = (i + 1) / n, t = d * (k0 * k0 + k1 * k1) / 2, dt = d * (k1 * k1 - k0 * k0), q = Math.sqrt(r * r + t * t + 2 * r * y * t) - RG, R = Math.exp(-q / 8000), M = Math.exp(-q / 1200) * mie * 4.44e-6, O = Math.max(0, 1 - Math.abs(q - 25e3) / 15e3); [5.802, 13.558, 33.1].forEach((b, j) => { H[j] += (b * 1e-6 * R + M + [.65, 1.881, .085][j] * 1e-6 * O) * dt; }); } return H.map(v => Math.exp(-v) * E0); }
  // The light of the whole sky and of the sunlit ground, for everything that is not in direct sun
  ambient(bounce, cloud = null) { // bounce: [r, g, b] of the ground as seen from above; cloud: [r, g, b, share of the sky], since clouds light the shade too
    quad.draw(this.r, this.mRd, this.read); this.r.readRenderTargetPixels(this.read, 0, 0, 96, 64, this.buf); this.r.setRenderTarget(null); const c = this.sh.coefficients, B = Array(9), D = new THREE.Vector3(), b = this.buf, up = [0, 0, 0], hz = [0, 0, 0], zen = [0, 0, 0]; let nh = 0, nz = 0; for (const v of c) v.set(0, 0, 0);
    for (let j = 0; j < 64; j++) for (let i = 0; i < 96; i++) { const o = (j * 96 + i) * 4, y = (j + .5) / 32 - 1, s = Math.sqrt(1 - y * y), a = (i + .5) / 96 * 6.2831853, w = 4 * Math.PI / 6144, col = y > 0 ? [b[o], b[o + 1], b[o + 2]] : bounce; if (cloud && y > 0) for (let k = 0; k < 3; k++) col[k] += (cloud[k] - col[k]) * cloud[3]; D.set(Math.cos(a) * s, y, Math.sin(a) * s); THREE.SphericalHarmonics3.getBasisAt(D, B); for (let k = 0; k < 9; k++) { c[k].x += col[0] * B[k] * w; c[k].y += col[1] * B[k] * w; c[k].z += col[2] * B[k] * w; } if (y > 0) for (let k = 0; k < 3; k++) up[k] += col[k] * y * w; if (y > .02 && y < .14) { nh++; for (let k = 0; k < 3; k++) hz[k] += col[k]; } if (y > .8) { nz++; for (let k = 0; k < 3; k++) zen[k] += col[k]; } }
    return { sh: this.sh, up, horizon: hz.map(v => v / nh), zenith: zen.map(v => v / nz) };
  }
}
