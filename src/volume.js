// Clouds and haze, both marched through step by step. Clouds are carved out of a three-dimensional noise (Perlin-Worley):
// a broken layer that floats above the peaks, and a few single clouds along the way that one can fly into. The haze is
// thicker low down, and at every step it asks whether a mountain or a cloud stands between it and the sun: where one
// does, the air stays dark, and the gaps between become shafts of light.
import * as THREE from 'three';
import { pass, target, quad, U, IGN } from './gpu.js';
import { air, ATMO, SKY } from './atmo.js';
import { relief, TOP } from './relief.js';
import { lit } from './shade.js';

export const PUFFS = 6, HOLES = 20; const OFF = [[0, 0], [1, 1], [1, 0], [0, 1]]; // which pixel of each block of four has its turn
export const RAY = `uniform mat3 uCamR; uniform vec3 uCamP; uniform vec2 uTan; vec3 rayAt(vec2 q) { return uCamR * vec3((q * 2. - 1.) * uTan, -1.); }`;
const NOISE = `
  uvec3 pcg(uvec3 v) { v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }
  vec3 h3(vec3 c, float f, uint s) { return vec3(pcg(uvec3(mod(c, f)) + s)) / 4294967295.; }
  float worley(vec3 p, float f, uint s) { p *= f; vec3 i = floor(p), q = p - i; float d = 9.; for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) for (int c = -1; c <= 1; c++) { vec3 o = vec3(a, b, c), e = o + h3(i + o, f, s) - q; d = min(d, dot(e, e)); } return 1. - min(1., sqrt(d)); }
  float gr(vec3 i, vec3 d, float f, uint s) { vec3 g = h3(i, f, s) * 2. - 1.; return dot(normalize(g + 1e-4), d); }
  float perlin(vec3 p, float f, uint s) { p *= f; vec3 i = floor(p), q = p - i, w = q * q * q * (q * (q * 6. - 15.) + 10.); vec2 e = vec2(0., 1.);
    return mix(mix(mix(gr(i, q, f, s), gr(i + e.yxx, q - e.yxx, f, s), w.x), mix(gr(i + e.xyx, q - e.xyx, f, s), gr(i + e.yyx, q - e.yyx, f, s), w.x), w.y), mix(mix(gr(i + e.xxy, q - e.xxy, f, s), gr(i + e.yxy, q - e.yxy, f, s), w.x), mix(gr(i + e.xyy, q - e.xyy, f, s), gr(i + e.yyy, q - e.yyy, f, s), w.x), w.y), w.z); }
  float remap(float v, float a, float b, float c, float d) { return c + (v - a) / (b - a) * (d - c); }`;
// How thick the cloud is at p, 0 to 1. uLay: foot, thickness, cover, how solid
export const CLOUD = `
  uniform highp sampler3D uN3, uD3; uniform vec4 uLay; uniform vec3 uWind; uniform vec4 uPuff[${PUFFS}], uPuffR[${PUFFS}]; uniform vec4 uHole[${HOLES}], uHoleC; uniform int uHoles;
  float remap(float v, float a, float b, float c, float d) { return c + (v - a) / (b - a) * (d - c); }
  float full(vec4 n) { float w = dot(n.gba, vec3(.625, .25, .125)) - 1.; return clamp(((n.r - w) / (1. - w) - .71) * 4.4, 0., 1.); } // the noise, stretched to fill 0 to 1
  float billow(vec3 p) { vec3 w = texture(uD3, p).rgb; return dot(w, vec3(.56, .28, .16)); }
  // both of these return how deep inside the cloud p is: less than 0 is clear air, .3 is solid
  float layerE(vec3 p, bool fine) {
    float h = (p.y - uLay.x) / uLay.y; if (h <= 0. || h >= 1.) return -1.; vec3 q = p + uWind; float grow = uWind.y / 7500.; vec4 m = texture(uN3, vec3(q.xz / 27000., .37 + grow * .5)); float c = mix(clamp((m.g - .32) * 3.4, 0., 1.), .42, smoothstep(.95, .45, uLay.z) * .5) * .6 + clamp((texture(uN3, vec3(q.zx / 8437.5, .71 + grow)).r - .59) * 3.8, 0., 1.) * .4; // uWind: how far the wind has carried them, and in y how far they have boiled up
    c = smoothstep(.86 - uLay.z, 1.18 - uLay.z, c); if (c <= 0.) return -1.; float top = .30 + .70 * c, g = smoothstep(0., .09, h) * smoothstep(top, top * .35, h);
    float e = full(texture(uN3, q / 3375.)) * g - 1. + c * .92; if (fine && e > -.24) e += (billow((q + vec3(0., uWind.y, 0.)) / 450.) - .5) * .46 * mix(-.6, 1., clamp(h * 6., 0., 1.)); return e; } // the finer noise pushes the surface in and out, in knobs above and in wisps below
  // a single cloud: a handful of billows on a flat base
  float puffE(vec3 p, int i, bool fine) {
    vec3 q = (p - uPuff[i].xyz) / uPuffR[i].xyz; if (dot(q, q) > 1.) return -1.; float s = uPuffR[i].w, e = 1. - length((q - vec3(0., -.12, 0.)) / vec3(.72, .62, .72)); for (int k = 0; k < 5; k++) { float a = float(k) * 2.4 + s * 3., r = .30 + .22 * fract(s * 5.3 + float(k) * .37); vec3 o = vec3(cos(a) * .47, -.26 + .46 * fract(s * 2.7 + float(k) * .618), sin(a) * .47); e = max(e, 1. - length(q - o) / r); }
    e = min(e, (q.y + .47) * 2.2); if (e <= -.1) return e - .3; vec3 o = p - uPuff[i].xyz + vec3(s * 977., uWind.y, s * 331.); e = e * 1.25 - (1. - full(texture(uN3, o / 1700.))) * .46; if (fine) e += (billow(o / 300.) - .5) * .42 + (billow(o / 97.) - .5) * .13; return e; }
  float layer(vec3 p, bool fine) { return smoothstep(0., .34, layerE(p, fine)) * uLay.w; }
  float puff(vec3 p, int i, bool fine) { return smoothstep(0., .30, puffE(p, i, fine)) * uPuff[i].w; }
  // the tunnel an aircraft leaves behind: wide open where it has just passed, closing again with time
  float hole(vec3 p) { if (uHoles == 0) return 1.; vec3 g = p - uHoleC.xyz; if (dot(g, g) > uHoleC.w) return 1.; float k = 1., rag = .45 + 1.05 * texture(uN3, p / 150.).g + (texture(uD3, p / 37.).r - .5) * .35; for (int i = 0; i < uHoles; i += 2) { vec3 a = uHole[i].xyz, d = uHole[i + 1].xyz - a; float t = clamp(dot(p - a, d) / max(dot(d, d), 1e-3), 0., 1.), r = mix(uHole[i].w, uHole[i + 1].w, t) * rag; if (r > .5) k = min(k, smoothstep(r * .55, r * 1.35, length(p - a - d * t))); } return k; }`;

const BACK = new THREE.Vector2(-1, -1), NONE = new THREE.Vector2(0, 0);
export class Volume {
  constructor(renderer) {
    this.r = renderer; const three = n => new THREE.WebGL3DRenderTarget(n, n, n, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping, generateMipmaps: false }); this.n3 = three(128); this.d3 = three(32);
    for (const t of [this.n3, this.d3]) { t.texture.wrapS = t.texture.wrapT = t.texture.wrapR = THREE.RepeatWrapping; t.texture.minFilter = t.texture.magFilter = THREE.LinearFilter; }
    const mb = pass(`out vec4 o; uniform float uZ; ${NOISE} void main(){ vec3 p = vec3(u, uZ); float a = 0., k = 1., f = 4., t = 0.; for (int i = 0; i < 4; i++) { a += perlin(p, f, uint(i * 7 + 3)) * k; t += k; k *= .5; f *= 2.; } a = clamp(a / t * 1.25 + .5, 0., 1.); vec3 w = vec3(worley(p, 4., 11u) * .625 + worley(p, 8., 13u) * .25 + worley(p, 16., 17u) * .125, worley(p, 8., 13u) * .625 + worley(p, 16., 17u) * .25 + worley(p, 32., 19u) * .125, worley(p, 16., 17u) * .65 + worley(p, 32., 19u) * .35); o = vec4(clamp(remap(a, 0., 1., w.x, 1.), 0., 1.), w); }`, { uZ: U(0) }),
      md = pass(`out vec4 o; uniform float uZ; ${NOISE} void main(){ vec3 p = vec3(u, uZ); o = vec4(worley(p, 3., 5u), worley(p, 6., 7u), worley(p, 12., 9u), 1.); }`, { uZ: U(0) });
    for (const [m, t, n] of [[mb, this.n3, 128], [md, this.d3, 32]]) for (let i = 0; i < n; i++) { m.uniforms.uZ.value = (i + .5) / n; quad.draw(renderer, m, t, i); } renderer.setRenderTarget(null); mb.dispose(); md.dispose();
    const v4 = n => Array.from({ length: n }, () => new THREE.Vector4());
    this.cam = { uCamR: U(new THREE.Matrix3()), uCamP: U(new THREE.Vector3()), uTan: U(new THREE.Vector2()), uFrame: U(0) };
    this.cl = { uN3: U(this.n3.texture), uD3: U(this.d3.texture), uLay: U(new THREE.Vector4(2500, 700, .5, 1)), uWind: U(new THREE.Vector3()), uPuff: U(v4(PUFFS)), uPuffR: U(v4(PUFFS)), uHole: U(v4(HOLES)), uHoleC: U(new THREE.Vector4()), uHoles: U(0), uSun: U(new THREE.Vector3(0, 1, 0)), uAmb: U(new THREE.Color()), uDens: U(.034), uMoon: U(new THREE.Color(0, 0, 0)), uTint: U(new THREE.Color(1, 1, 1)) };
    this.fog = { uFog: U(new THREE.Vector4(0, 0, 100, 0)), uReach: U(26000), uSand: U(new THREE.Vector3(1, 1, 1)) }; // fog: density at its foot, height of the foot, how fast it thins out
    const steps = { uSteps: U(110), uLSteps: U(5) }; this.q = steps;
    // distance to whatever the camera sees, at half size: the nearer or the farther of four pixels, by turns
    this.mDist = pass(`out vec4 o; uniform highp sampler2D tN, tF; uniform vec4 uNF, uFF; uniform vec2 uTan; uniform float uSelf; float lin(float d, vec4 n) { return n.x * n.y / (n.y - d * (n.y - n.x)); }
      float at(ivec2 p) { float a = texelFetch(tN, p, 0).r; if (a < 1.) { a = lin(a, uNF); if (a > uSelf) return a; } a = texelFetch(tF, p, 0).r; return a < 1. ? lin(a, uFF) : 1e6; }
      void main(){ ivec2 p = ivec2(gl_FragCoord.xy), q = p * 2, m = textureSize(tN, 0) - 1; float a = at(min(q, m)), b = at(min(q + ivec2(1, 0), m)), c = at(min(q + ivec2(0, 1), m)), d = at(min(q + 1, m)); o = vec4(((p.x + p.y) & 1) == 0 ? min(min(a, b), min(c, d)) : max(max(a, b), max(c, d)), 0., 0., 1.); }`, { tN: U(null), tF: U(null), uNF: U(new THREE.Vector4()), uFF: U(new THREE.Vector4()), uTan: this.cam.uTan, uSelf: this.self = U(0) }); // uSelf: nearer than this is the aircraft one flies oneself, which must not leave its outline in the clouds
    this.mCloud = pass(`layout(location = 0) out vec4 o; layout(location = 1) out vec4 oD; ${ATMO} ${RAY} ${IGN} ${CLOUD} uniform sampler2D tDist; uniform float uFrame, uDens, uE0, uReach; uniform vec2 uOff; uniform vec3 uSun, uAmb, uMoon, uTint; uniform vec4 uBolt; uniform int uSteps, uLSteps;
      float dens(vec3 p, bool fine, int in1) { float d = layer(p, fine); if (in1 >= 0) d = max(d, puff(p, in1, fine)); return d; }
      void main(){
        ivec2 me = ivec2(gl_FragCoord.xy) * 2 + ivec2(uOff), sz = textureSize(tDist, 0); me = min(me, sz - 1); vec3 w = rayAt((vec2(me) + .5) / vec2(sz)); float l = length(w); vec3 d = w / l; float z = texelFetch(tDist, me, 0).r, end = min(z > 9e5 ? 1e6 : z * l, uReach * 1.7), t = 1e9;
        vec2 iv[${PUFFS + 1}]; { float a = (uLay.x - uCamP.y) / d.y, b = (uLay.x + uLay.y - uCamP.y) / d.y; iv[0] = vec2(max(0., min(a, b)), min(end, max(a, b))); if (uLay.z <= 0. || iv[0].x > uReach * 1.55) iv[0] = vec2(1e9, -1.); }
        for (int i = 0; i < ${PUFFS}; i++) { vec3 r = uPuffR[i].xyz, o1 = (uCamP - uPuff[i].xyz) / r, d1 = d / r; float A = dot(d1, d1), B = dot(o1, d1), C = dot(o1, o1) - 1., D = B * B - A * C; iv[i + 1] = D <= 0. || uPuff[i].w <= 0. ? vec2(1e9, -1.) : vec2(max(0., (-B - sqrt(D)) / A), min(end, (-B + sqrt(D)) / A)); }
        for (int i = 0; i <= ${PUFFS}; i++) if (iv[i].y > iv[i].x) t = min(t, iv[i].x);
        o = vec4(0., 0., 0., 1.); oD = vec4(0.); if (t > 1e8) return;
        float j = ign(vec2(me), uFrame), cs = dot(d, uSun), T = 1., W = 0., M = 0.; vec3 L = vec3(0.), sun = sunThrough(uLay.x, uSun.y) * uE0 * uTint + uMoon; bool first = true; float near0 = 0.;
        // light bounces about inside a cloud: three rounds, each softer and more even than the last
        vec3 ph = vec3(mix(phM(cs, .82), phM(cs, -.2), .42) + .012, mix(phM(cs, .5), phM(cs, -.1), .5), .0796);
        for (int s = 0; s < uSteps; s++) {
          int at = -1; bool in0 = t >= iv[0].x && t < iv[0].y; float nx = 1e9; for (int i = 0; i <= ${PUFFS}; i++) { if (iv[i].y <= iv[i].x) continue; if (i > 0 && t >= iv[i].x && t < iv[i].y) at = i - 1; if (iv[i].x > t) nx = min(nx, iv[i].x); }
          if (!in0 && at < 0) { if (nx > 1e8) break; t = nx; first = true; near0 = 0.; continue; }
          float ds = at >= 0 ? clamp(t * .009, 9., 60.) : clamp(t * .011, 26., 300.); ds *= 1. + 3. * smoothstep(.45, 1., float(s) / float(uSteps));
          if (first) { t += ds * 3. * fract(j + float(s) * .618) * (near0 > 0. ? .33 : 1.); first = false; } vec3 p = uCamP + d * t;
          if (near0 <= 0.) { float e = in0 ? layerE(p, false) : -1.; if (at >= 0) e = max(e, puffE(p, at, false)); if (e < -.24) { t += max(ds * 3., !in0 && at >= 0 ? clamp(-e - .42, 0., 1.) * uPuffR[at].y * .8 : 0.); continue; } near0 = 7.; t = max(t - ds * 3., at >= 0 && !in0 ? iv[at + 1].x : iv[0].x); first = true; continue; } // long strides until something is close, then back one and through it in short ones
          float k = in0 ? layer(p, true) : 0.; bool own = false; if (at >= 0) { float k1 = puff(p, at, true); own = k1 > k; k = max(k, k1); } if (k > 0.) k *= hole(p); near0 = k > .003 ? 7. : near0 - 1.;
          if (k > .003) {
            float tau = 0., r = 0., q = 26. + 24. * fract(j * 7.13 + float(s) * .618); for (int i = 0; i < uLSteps; i++) { vec3 g = p + uSun * (r + q * .5); tau += dens(g, false, at) * q; r += q; q *= 1.95; } tau *= uDens;
            float hh = own || !in0 ? clamp((p.y - uPuff[max(at, 0)].y) / uPuffR[max(at, 0)].y * .6 + .55, 0., 1.) : (p.y - uLay.x) / uLay.y; vec3 e = exp(-tau * vec3(1., .34, .11)); float dark = 1. - .72 * exp(-k * uDens * 130.); vec3 li = sun * (ph.x * e.x * mix(dark, 1., clamp(cs, 0., 1.)) + ph.y * e.y * .62 * dark + ph.z * e.z * .5) * 3.1 + uAmb * mix(.42, 1.05, hh); if (uBolt.w > 0.) { vec3 b = p - uBolt.xyz; float q2 = dot(b, b); li += vec3(.72, .82, 1.) * uBolt.w * (9. * exp(-q2 / 3.6e5) + 2.2 * exp(-q2 / 4.5e6)); } // lightning shines from within
            float st = exp(-k * uDens * ds); L += T * (1. - st) * li; float g = T * (1. - st); W += g; M += g * t; T *= st; if (T < .012) { T = 0.; break; } t += ds;
          } else t += ds; }
        o = vec4(L, T); oD = vec4(W > 0. ? M / W : 0., 0., 0., 1.); }`, { ...air, ...this.cam, ...this.cl, ...steps, uReach: this.fog.uReach, uBolt: this.bolt = U(new THREE.Vector4()), uOff: U(new THREE.Vector2()), tDist: U(null) });
    // Blend with the last frames, moved to where they belong now
    this.mHist = pass(`layout(location = 0) out vec4 o; layout(location = 1) out vec4 oD; ${RAY} uniform sampler2D tC, tM, tH, tHD; uniform vec2 uOff; uniform mat4 uWas; uniform float uMix; uniform vec3 uDrift;
      void main(){ ivec2 me = ivec2(gl_FragCoord.xy), mx = textureSize(tC, 0) - 1, q0 = min(me >> 1, mx); bool gap = me - q0 * 2 != ivec2(uOff); vec2 at = (vec2(me) - uOff) * .5; vec4 a = vec4(1e9), b = vec4(-1e9), c = vec4(0.); float W = 0., d = 0., near = 0.; for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { ivec2 e = clamp(q0 + ivec2(i, j), ivec2(0), mx); vec4 q = texelFetch(tC, e, 0); a = min(a, q); b = max(b, q); vec2 f = max(1. - abs(vec2(q0 + ivec2(i, j)) - at), 0.); float w = f.x * f.y; c += q * w; W += w; float m = texelFetch(tM, e, 0).r; if (m > 0. && w > near) { near = w; d = m; } else if (d <= 0.) d = m; } c /= max(W, 1e-4); // the one new pixel in four as it is, the others from their neighbours
        vec3 r = rayAt(u); vec4 p = uWas * vec4(uCamP + r / length(r) * (d > 0. ? d : 3e4) - uDrift, 1.); vec2 h = p.xy / p.w * .5 + .5; float k = p.w > 0. && all(greaterThan(h, vec2(0.))) && all(lessThan(h, vec2(1.))) ? (gap ? uMix * .18 : uMix * 1.35) : 1.; if (uMix > .9) k = 1.; vec4 m = (a + b) * .5, e = (b - a) * .5 + .012; o = mix(clamp(texture(tH, h), m - e * 1.25, m + e * 1.25), c, k); oD = vec4(d, 0., 0., 1.); }`, { ...this.cam, tC: U(null), tM: U(null), tH: U(null), tHD: U(null), uOff: U(new THREE.Vector2()), uWas: U(new THREE.Matrix4()), uMix: U(.12), uDrift: this.drift = U(new THREE.Vector3()) });
    this.mAir = pass(`layout(location = 0) out vec4 o; layout(location = 1) out vec4 oT; ${ATMO} ${RAY} ${IGN} ${TOP} ${SKY} uniform sampler2D tDist, tC, tM, uMsT, uCSh; uniform float uFrame, uE0, uReach, uClouds, uSteps2; uniform vec3 uSun, uAmb, uMoon, uTint, uSand; uniform vec4 uFog, uCShO, uSunS;
      vec3 multi(float h, float mu) { return texture(uMsT, vec2(mu * .5 + .5, clamp(h / 1e5, 0., 1.))).rgb; }
      void main(){
        vec3 w = rayAt(u); float l = length(w); vec3 d = w / l; float z = texelFetch(tDist, ivec2(gl_FragCoord.xy), 0).r; bool far = z > 9e5; float D = far ? 1e6 : z * l, end = min(D, uReach * 1.25); vec4 cl = uClouds > .5 ? texture(tC, u) : vec4(0., 0., 0., 1.); float dc = uClouds > .5 ? texture(tM, u).r : 0.; if (dc <= 0.) dc = 1e7;
        float n = clamp(ceil(sqrt(end) * .22), 3., uSteps2), j = ign(gl_FragCoord.xy, uFrame), cs = dot(d, uSun), pr = phR(cs), pm = phM(cs, .76), pf = mix(phM(cs, .72), .0796, .35), t0 = 0., mu = uSun.y; vec3 T = vec3(1.), Sb = vec3(0.), Sa = vec3(0.), Fb = vec3(0.), Fa = vec3(0.), Tc = vec3(1.); float Tf = 1., Tfc = 1.; bool past = false;
        for (float i = 0.; i < n; i++) { float t1 = end * pow((i + 1.) / n, 1.8), dt = t1 - t0, t = t0 + dt * j; if (!past && t > dc) { past = true; Tc = T; Tfc = Tf; } t0 = t1; vec3 p = uCamP + d * t; float h = max(p.y, 0.), sM, fine; vec3 sR, e; airAt(h, sR, sM, e);
          vec4 g = topAt(p.xz, fine); float v = hillSun(p.y, g.y, fine); { vec2 q = (p.xz + uSunS.xy * p.y - uCShO.xy) * uCShO.z; vec2 k = abs(q - .5); v *= mix(1., texture(uCSh, q).r, uCShO.w * smoothstep(.5, .44, max(k.x, k.y)) * smoothstep(uSunS.w, uSunS.z, p.y)); }
          float f = uFog.x * exp(-max(0., p.y - uFog.y) / uFog.z) * smoothstep(-90., 0., p.y - uFog.y + 60.); vec3 sun = sunThrough(h, mu) * uE0 * uTint + uMoon, dir = (sR * pr + sM * pm) * sun, all1 = dir * v + (sR + sM) * (multi(h, mu) * uE0 + uGlow.rgb), fg = f * uSand * (sun * v * pf + uAmb * .85);
          vec3 se = e + f, st = exp(-se * dt), k = T * (1. - st) / max(se, 1e-9), S = (all1 + fg) * k; if (past) Sa += S; else Sb += S; vec3 q = (fg * dt * Tf - dir * (1. - v) * dt * T); if (past) Fa += q; else Fb += q; T *= st; Tf *= exp(-f * dt); }
        if (!past) { Tc = T; Tfc = Tf; } vec3 c = cl.rgb * Tc, lift = (Fb + Fa) * cl.a;
        // where nothing solid is in the way the finished sky lies behind it all; it already holds the light of the clear air
        vec3 overSky = Sb * (1. - cl.a) + lift + c; if (far) { o = vec4(max(overSky, -sky(d) * Tf * cl.a), 1.); oT = vec4(vec3(Tf * cl.a), 1.); return; }
        float edge = smoothstep(.70, .97, length(d.xz) * D / uReach); o = vec4(Sb + Sa * cl.a + c, 1.); oT = vec4(T * cl.a, 1.); if (edge > 0.) { o.rgb = mix(o.rgb, sky(d) * Tf * cl.a + overSky, edge); oT.rgb *= 1. - edge; } }`, { ...air, ...relief, ...this.cam, ...this.fog, uSun: this.cl.uSun, uAmb: this.cl.uAmb, uMoon: this.cl.uMoon, uTint: this.cl.uTint, uCSh: lit.uCSh, uCShO: lit.uCShO, uSunS: lit.uSunS, uClouds: U(1), uSteps2: U(26), tDist: U(null), tC: U(null), tM: U(null) });
    this.mHaze = pass(`layout(location = 0) out vec4 o; layout(location = 1) out vec4 oT; ${RAY} uniform sampler2D tL, tT, tHL, tHT, tDist; uniform mat4 uWas; uniform float uMix;
      void main(){ ivec2 i = ivec2(gl_FragCoord.xy), m = textureSize(tL, 0) - 1; vec4 c = texelFetch(tL, i, 0), t = texelFetch(tT, i, 0), a = c, b = c, s = t, e = t; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { ivec2 q = clamp(i + ivec2(x, y), ivec2(0), m); vec4 v = texelFetch(tL, q, 0), w = texelFetch(tT, q, 0); a = min(a, v); b = max(b, v); s = min(s, w); e = max(e, w); }
        vec3 r = rayAt(u); float z = texelFetch(tDist, i, 0).r; vec4 p = uWas * vec4(uCamP + r * min(z, 4e4), 1.); vec2 h = p.xy / p.w * .5 + .5; float k = p.w > 0. && all(greaterThan(h, vec2(0.))) && all(lessThan(h, vec2(1.))) ? uMix : 1.; o = mix(clamp(texture(tHL, h), a, b), c, k); oT = mix(clamp(texture(tHT, h), s, e), t, k); }`, { ...this.cam, tL: U(null), tT: U(null), tHL: U(null), tHT: U(null), tDist: U(null), uWas: U(new THREE.Matrix4()), uMix: U(.12) });
    // Shadow of the clouds on the land: how much sun gets through, looking down along the sunlight
    this.shadow = target(512, 512, { type: THREE.UnsignedByteType, format: THREE.RedFormat }); this.shO = U(new THREE.Vector4());
    this.mShadow = pass(`out vec4 o; ${CLOUD} uniform vec4 uO; uniform vec3 uSl; uniform float uDens; void main(){ vec2 q = uO.xy + u / uO.z; float s = 0.; if (uLay.z > 0.) for (int i = 0; i < 9; i++) { float y = uLay.x + uLay.y * (float(i) + .5) / 9.; s += layer(vec3(q + uSl.xy * y, y).xzy, false); } s *= uLay.y / 9. * uSl.z * uDens; for (int i = 0; i < ${PUFFS}; i++) { vec2 e = (q + uSl.xy * uPuff[i].y - uPuff[i].xz) / uPuffR[i].xz; s += 3. * smoothstep(1., .2, dot(e, e)) * uPuff[i].w; } o = vec4(exp(-s * .55), 0., 0., 1.); }`, { ...this.cl, uO: this.shO, uSl: U(new THREE.Vector3()) });
    this.was = new THREE.Matrix4(); this.vp = new THREE.Matrix4(); this.flip = 0; this.fresh = true; this.on = true; this.shT = 0; this.list = Array.from({ length: PUFFS }, (_, i) => ({ x: 0, y: 0, z: 0, k: 0, seed: i + 1, r: 600, h: 260, live: false })); this.trail = []; this.base = null; { const W = this.cl.uWind.value; W.set(Math.random() * 27e4, Math.random() * 27e4, Math.random() * 27e4); }
  }
  size(w, h) {
    w = Math.ceil(w / 2); h = Math.ceil(h / 2); this.free(); const two = () => { const t = target(w, h, { count: 2 }); t.textures[1].minFilter = t.textures[1].magFilter = THREE.NearestFilter; return t; }; this.dist = target(w, h, { type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); this.cw = w; this.ch = h; { const [a, b] = [w, h]; w = Math.ceil(w / 2); h = Math.ceil(h / 2); this.c = two(); w = a; h = b; this.c.textures[0].minFilter = this.c.textures[0].magFilter = THREE.NearestFilter; } this.hist = [two(), two()]; this.raw = target(w, h, { count: 2 }); this.ah = [target(w, h, { count: 2 }), target(w, h, { count: 2 })]; this.a = this.ah[0]; this.fresh = true;
  }
  free() { for (const t of [this.dist, this.c, ...(this.hist || []), this.raw, ...(this.ah || [])]) t?.dispose(); }
  reset() { this.base = null; this.fresh = true; this.trail = []; for (const p of this.list) p.live = false; }
  // Where the clouds are. ground: height of the land here, peak: the highest summit about, kind: the weather
  weather(dt, wx, cam, me, ground, peak, flying) {
    const L = this.cl.uLay.value, W = this.cl.uWind.value, N = wx.now, want = Math.max(ground + N.up, peak + 120 + 300 * Math.max(0, 1 - N.grey * 2)), [dx0, dz0] = wx.drift, turn = v => ((v % 270000) + 270000) % 270000; W.x = turn(W.x - dt * dx0); W.z = turn(W.z - dt * dz0); W.y = turn(W.y + dt * (2.6 + N.wind * .12) * wx.pace); this.drift.value.x += dx0 * dt; this.drift.value.z += dz0 * dt; if (this.base === null || Math.abs(want - this.base) > 700) this.base = want; else this.base += Math.max(-dt * 14, Math.min(dt * 14, want - this.base));
    L.set(this.base, N.thick, N.cover, N.solid); const single = Math.max(0, Math.min(1, N.cover * 5 - .3)) * (N.grey > .97 ? 0 : 1);
    // single clouds: at the aircraft's own height, along the way it is going
    const v = me.vel, sp = Math.hypot(v.x, v.z), dx = sp > 5 ? v.x / sp : Math.sin(1), dz = sp > 5 ? v.z / sp : Math.cos(1), P = cam.position; let i = 0; for (const p of this.list) {
      const ax = p.x - P.x, az = p.z - P.z, along = ax * dx + az * dz, d = Math.hypot(ax, az); if (p.live && (d > 17000 || (along < -3500 && d > 5200))) p.live = false;
      if (!p.live && single > .05) { const s = Math.random, far = p.seen ? 9500 + s() * 5000 : 2200 + i * 2300 + s() * 900, side = (s() - .5) * (i % 2 ? 5200 : 1100), low = ground + 750, y = flying ? P.y + v.y / Math.max(30, sp) * far * .35 + (s() - .5) * (i % 2 ? 520 : 170) : ground + 1100 + s() * 500; p.r = 480 + s() * 520; p.h = p.r * (.42 + s() * .2); p.x = P.x + dx * far - dz * side; p.z = P.z + dz * far + dx * side; p.y = Math.max(low, y); if (Math.abs(p.y - this.base - L.y / 2) < L.y * .5 + p.h && !flying) p.y = Math.max(low, this.base - p.h * 1.6); p.k = p.seen ? 0 : 1; p.live = p.seen = true; p.seed = 1 + s() * 7; }
      p.k = p.k < single ? Math.min(single, p.k + dt * .35) : Math.max(single, p.k - dt * .2); p.x += dx0 * dt * .8; p.z += dz0 * dt * .8; this.cl.uPuff.value[i].set(p.x, p.y, p.z, p.live && p.y < 9000 ? p.k * .95 : 0); this.cl.uPuffR.value[i++].set(p.r, p.h, p.r * .85, p.seed); }
  }
  // Everything that flies pushes the cloud aside. list: { id, x, y, z, r }, r being about the half span
  carve(dt, list) {
    for (const t of this.trail) t.age += dt; this.trail = this.trail.filter(t => t.age < 26); for (const a of list) { const m = this.trail.filter(t => t.id === a.id), l = m[m.length - 1]; if (!l || Math.hypot(l.x - a.x, l.y - a.y, l.z - a.z) > Math.max(70, a.v * .55)) this.trail.push({ ...a, age: 0 }); }
    const P = this.cam.uCamP.value, seg = [], size = t => (t.r * 1.5 + 13) * Math.min(1, .34 + t.age * .7) * Math.max(0, 1 - Math.max(0, t.age - 5) / 21); for (const a of list) { const m = this.trail.filter(t => t.id === a.id); m.push({ ...a, age: 0 }); for (let i = 1; i < m.length; i++) { const p = m[i - 1], q = m[i]; if (Math.hypot(p.x - q.x, p.z - q.z) < 2500) seg.push({ p, q, d: Math.hypot((p.x + q.x) / 2 - P.x, (p.y + q.y) / 2 - P.y, (p.z + q.z) / 2 - P.z) }); } }
    seg.sort((a, b) => a.d - b.d); const n = Math.min(seg.length, HOLES / 2), H = this.cl.uHole.value, C = this.cl.uHoleC.value; C.set(0, 0, 0, 0); for (let i = 0; i < n; i++) { const { p, q } = seg[i]; H[i * 2].set(p.x, p.y, p.z, size(p)); H[i * 2 + 1].set(q.x, q.y, q.z, size(q)); C.x += p.x + q.x; C.y += p.y + q.y; C.z += p.z + q.z; } if (n) { C.x /= 2 * n; C.y /= 2 * n; C.z /= 2 * n; let m = 0; for (let i = 0; i < n * 2; i++) m = Math.max(m, Math.hypot(H[i].x - C.x, H[i].y - C.y, H[i].z - C.z) + H[i].w * 1.5); C.w = m * m; } this.cl.uHoles.value = n * 2;
  }
  sun(dir, moon, amb, strength, tint) { this.cl.uTint.value.setRGB(...tint); this.cl.uSun.value.copy(dir); this.cl.uMoon.value.copy(moon); this.cl.uAmb.value.copy(amb); this.strength = strength; this.shT = 0; }
  look(cam) { cam.updateMatrixWorld(); const c = this.cam, t = Math.tan(cam.fov * Math.PI / 360); c.uCamR.value.setFromMatrix4(cam.matrixWorld); c.uCamP.value.setFromMatrixPosition(cam.matrixWorld); c.uTan.value.set(t * cam.aspect, t); }
  shade(x, z, force) { // redraw the clouds' shadow now and then
    if (!force && this.shT-- > 0) return; this.shT = this.quick ? 1 : 8; const s = this.cl.uSun.value, y = Math.max(.12, s.y), E = 26000, q = E / 512, O = this.shO.value; O.set(Math.round((x - E / 2) / q) * q, Math.round((z - E / 2) / q) * q, 1 / E, 0); this.mShadow.uniforms.uSl.value.set(s.x / y, s.z / y, 1 / y); quad.draw(this.r, this.mShadow, this.shadow); lit.uCSh.value = this.shadow.texture; lit.uCShO.value.set(O.x, O.y, O.z, this.strength ?? 1); let lo = this.cl.uLay.value.z > 0 ? this.cl.uLay.value.x : 1e5; for (const p of this.list) if (p.live && p.k > .1) lo = Math.min(lo, p.y - p.h * .5); lit.uSunS.value.set(-s.x / y, -s.z / y, lo - 60, lo + 250);
  }
  // The clouds alone, looking any way from any place, with fewer steps: for mirrors
  peek(R, pos, dist, out) {
    const c = this.cam, u = this.mCloud.uniforms, r0 = c.uCamR.value, p0 = c.uCamP.value, t0 = c.uTan.value, d0 = u.tDist.value, o0 = u.uOff.value, s0 = this.q.uSteps.value, l0 = this.q.uLSteps.value; c.uCamR.value = R; c.uCamP.value = pos; c.uTan.value = BACK; u.tDist.value = dist.texture; u.uOff.value = NONE; this.q.uSteps.value = 54; this.q.uLSteps.value = 3; quad.draw(this.r, this.mCloud, out);
    c.uCamR.value = r0; c.uCamP.value = p0; c.uTan.value = t0; u.tDist.value = d0; u.uOff.value = o0; this.q.uSteps.value = s0; this.q.uLSteps.value = l0;
  }
  draw(meter, near, far, cam, farCam, frame) { // near, far: pictures with depth; leaves this.a (light added, light let through)
    const r = this.r, d = this.mDist.uniforms, c = this.mCloud.uniforms, h = this.mHist.uniforms, a = this.mAir.uniforms; this.cam.uFrame.value = frame % 64; this.vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    d.tN.value = near.depthTexture; d.tF.value = far.depthTexture; d.uNF.value.set(cam.near, cam.far, 0, 0); d.uFF.value.set(farCam.near, farCam.far, 0, 0); meter.start('Haze and light shafts'); quad.draw(r, this.mDist, this.dist); c.tDist.value = a.tDist.value = this.dist.texture; const on = this.on && (this.cl.uLay.value.z > 0 || this.list.some(p => p.k > 0)); a.uClouds.value = on ? 1 : 0;
    if (on) { meter.start('Clouds'); { const o = OFF[frame % 4]; c.uOff.value.set(...o); h.uOff.value.set(...o); } quad.draw(r, this.mCloud, this.c); const out = this.hist[this.flip], old = this.hist[this.flip ^= 1]; h.tC.value = this.c.textures[0]; h.tM.value = this.c.textures[1]; h.tH.value = old.textures[0]; h.tHD.value = old.textures[1]; h.uWas.value.copy(this.was); h.uMix.value = this.fresh ? 1 : .12; quad.draw(r, this.mHist, out); this.drift.value.set(0, 0, 0); a.tC.value = out.textures[0]; a.tM.value = out.textures[1]; } this.lit = on ? a.tC.value : null;
    meter.start('Haze and light shafts'); quad.draw(r, this.mAir, this.raw); { const z = this.mHaze.uniforms, k = this.turn = (this.turn || 0) ^ 1, old = this.ah[k ^ 1]; z.tL.value = this.raw.textures[0]; z.tT.value = this.raw.textures[1]; z.tHL.value = old.textures[0]; z.tHT.value = old.textures[1]; z.tDist.value = this.dist.texture; z.uWas.value.copy(this.was); z.uMix.value = this.fresh ? 1 : .14; quad.draw(r, this.mHaze, this.a = this.ah[k]); } this.fresh = false; this.was.copy(this.vp);
  }
}
