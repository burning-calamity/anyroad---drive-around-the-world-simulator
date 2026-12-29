// Car bodies: smooth skins drawn through a few cross-sections, with real wheel openings. Panel gaps, lamps, grille and
// trim are worked out in the paint itself, so they stay sharp however close the camera gets.
import * as THREE from 'three';
import { clamp, lerp } from './geo.js';

const cr = (a, b, c, d, t, k = .5) => { const m0 = (c - a) * k, m1 = (d - b) * k, t2 = t * t, t3 = t2 * t; return (2 * t3 - 3 * t2 + 1) * b + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * c + (t3 - t2) * m1; };
// Cross-sections in between the given ones
export function between(secs, step) {
  const out = [], n = secs.length; for (let i = 0; i < n - 1; i++) { const L = secs[i + 1].z - secs[i].z, m = Math.max(1, Math.ceil(L / step)); for (let j = 0; j < m; j++) { const t = j / m, s = { v: i + t }; for (const e of ['z', 'w', 'y0', 'y1', 'c']) { const a = secs[Math.max(0, i - 1)], b = secs[i], c = secs[i + 1], d = secs[Math.min(n - 1, i + 2)]; if (e === 'z') { s.z = lerp(b.z, c.z, t); continue; } // slopes per metre, so uneven spacing does not make the skin wobble
    const sl = (p, q) => (q[e] - p[e]) / ((q.z - p.z) || 1), s1 = sl(b, c), m0 = i ? lim(sl(a, b), s1) : s1, m1 = i < n - 2 ? lim(s1, sl(c, d)) : s1, t2 = t * t, t3 = t2 * t; s[e] = (2 * t3 - 3 * t2 + 1) * b[e] + (t3 - 2 * t2 + t) * m0 * L + (-2 * t3 + 3 * t2) * c[e] + (t3 - t2) * m1 * L; } out.push(s); } } out.push({ ...secs[n - 1], v: n - 1 }); return out;
}
const lim = (a, b) => a * b <= 0 ? 0 : 2 * a * b / (a + b); // harmonic mean: never overshoots
const fine = (pts, m) => { const out = []; for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < m; j++) { const a = pts[Math.max(0, i - 1)], b = pts[i], c = pts[i + 1], d = pts[Math.min(pts.length - 1, i + 2)], t = j / m; out.push([cr(a[0], b[0], c[0], d[0], t, .42), cr(a[1], b[1], c[1], d[1], t, .42), i + t]); } out.push([...pts[pts.length - 1], pts.length - 1]); return out; };

// Skin through mirrored sections. holes: wheel openings [z, y, radius]. Carries aU: position round the ring, and along the car.
export function skin(secs, ring, { step = .07, sub = 3, holes = [], caps = true } = {}) {
  const S = between(secs, step), pos = [], uv = [], idx = []; let K = 0;
  for (const s of S) { const h = fine(ring(s), sub), full = [...h, ...h.slice(0, -1).reverse().map(([x, y, u]) => [-x, y, u])]; K = full.length; for (const [x, y, u] of full) { pos.push(x, y, s.z); uv.push(u, s.v); } }
  const inside = new Uint8Array(pos.length / 3), wide = Math.max(...secs.map(s => s.w)); for (let i = 0; i < inside.length; i++) for (const [z, y, r] of holes) if (Math.abs(pos[i * 3]) > wide * .55 && Math.hypot(pos[i * 3 + 1] - y, pos[i * 3 + 2] - z) < r) inside[i] = 1;
  const tri = (a, b, c) => { if (inside[a] && inside[b] && inside[c]) return; idx.push(a, b, c); }; for (let i = 1; i < S.length; i++) for (let k = 0; k < K; k++) { const k2 = (k + 1) % K, a = (i - 1) * K + k, b = (i - 1) * K + k2, c = i * K + k, d = i * K + k2; tri(a, b, d); tri(a, d, c); }
  for (let i = 0; i < inside.length; i++) if (inside[i]) for (const [z, y, r] of holes) { const dy = pos[i * 3 + 1] - y, dz = pos[i * 3 + 2] - z, d = Math.hypot(dy, dz); if (d < r && d > .001) { pos[i * 3 + 1] = y + dy / d * r; pos[i * 3 + 2] = z + dz / d * r; } } // edges of the opening drawn on to the circle
  if (caps) for (const e of [0, S.length - 1]) { const o = pos.length / 3; for (let k = 0; k < K; k++) { pos.push(pos[(e * K + k) * 3], pos[(e * K + k) * 3 + 1], pos[(e * K + k) * 3 + 2]); uv.push(uv[(e * K + k) * 2], uv[(e * K + k) * 2 + 1]); } for (let k = 1; k < K - 1; k++) e ? idx.push(o, o + k, o + k + 1) : idx.push(o, o + k + 1, o + k); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
// How far out the skin is at height y, z along the car
export function sideAt(secs, ring, z, y) { const S = between(secs, .05); let s = S[0]; for (const q of S) if (Math.abs(q.z - z) < Math.abs(s.z - z)) s = q; const h = ring(s); for (let i = 0; i < h.length - 1; i++) if ((h[i][1] - y) * (h[i + 1][1] - y) <= 0) return lerp(h[i][0], h[i + 1][0], (y - h[i][1]) / ((h[i + 1][1] - h[i][1]) || 1)); return y < h[0][1] ? h[0][0] : s.w; }
// The rolled edge of a wheel opening, and the dark housing behind it
export function arch(secs, ring, [z, y, r], y0, deep = .5) {
  const n = 26, a0 = Math.asin(clamp((y0 - y) / r, -1, .3)), lip = [], li = [], well = [], wi = []; for (const s of [-1, 1]) { const o = lip.length / 3, q = well.length / 3; for (let i = 0; i <= n; i++) { const a = lerp(a0, Math.PI - a0, i / n), c = Math.cos(a), t = Math.sin(a), Y = y + t * r, Z = z + c * r, X = sideAt(secs, ring, Z, Math.max(Y, y0 + .02)); for (const [dx, dr] of [[-.03, -.004], [.008, -.006], [.012, .012], [-.004, .03]]) lip.push(s * (X + dx), Y + t * dr, Z + c * dr); well.push(s * (X - .012), Y - t * .004, Z - c * .004, s * deep, Y - t * .004, Z - c * .004, s * deep, y, z); }
    for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) { const a = o + i * 4 + k, b = a + 1, c = a + 4, d = c + 1; s > 0 ? li.push(a, b, d, a, d, c) : li.push(a, d, b, a, c, d); } const a = q + i * 3, b = a + 3; wi.push(a, a + 1, b + 1, a, b + 1, b, a + 1, a + 2, b + 1); } }
  const mk = (p, ix) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(p.length / 3 * 2).fill(-9), 2)); g.setIndex(ix); g.computeVertexNormals(); return g; }; return { lip: mk(lip, li), well: mk(well, wi) };
}

// ---------------------------------------------------------------- paint that knows where it is on the car
const HEAD = 'varying vec3 vPo, vNo; varying vec2 vRing;', VERT = [['#include <common>', '#include <common>\n' + HEAD], ['#include <begin_vertex>', '#include <begin_vertex>\nvPo = position; vNo = normal; vRing = uv;']];
const apply = (sh, vs, fs) => { for (const [a, b] of vs) sh.vertexShader = sh.vertexShader.replace(a, b); for (const [a, b] of fs) sh.fragmentShader = sh.fragmentShader.replace(a, b); };
const LIB = `${HEAD}
  float gRough, gMetal, gCoat, gBump; vec3 gGlow;
  float ln(float d, float w) { float a = fwidth(d) + 1e-5; return clamp((w * .5 + a * .5 - abs(d)) / a, 0., 1.) * min(1., w / a); }
  float fillIn(float d) { return clamp(.5 - d / (fwidth(d) + 1e-5), 0., 1.); }
  float rbox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return min(max(q.x, q.y), 0.) + length(max(q, 0.)) - r; }`;
const FRAG = [['#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = gRough;'], ['#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = gMetal;'], ['#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.clearcoat *= gCoat;'], ['#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n{ vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition), r1 = cross(py, normal), r2 = cross(normal, px); float dt = dot(px, r1); normal = normalize(abs(dt) * normal - sign(dt) * (dFdx(gBump) * r1 + dFdy(gBump) * r2)); }'], ['#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += gGlow;']];

export function bodyPaint(color, sh, spec, lamps) {
  const e = sh.body[sh.body.length - 1], b0 = sh.body[0], mid = sh.body[4], y0 = sh.body[3].y0, L1 = e.z, L0 = b0.z, h = e.y1 - e.y0, round = sh.round || sh.tall ? 1 : 0, cab = sh.cab, two = sh.doors === 4;
  const m = new THREE.MeshPhysicalMaterial({ color, metalness: .42, roughness: .34, clearcoat: 1, clearcoatRoughness: .05, envMapIntensity: 1 }), v = (...a) => ({ value: new THREE.Vector4(...a) }), u = {
    uLamp: v(sh.lampX, sh.lampY, sh.lampZ - .42, round), uTail: v(sh.lampX, sh.tailY, sh.tailZ + .34, sh.bar || sh.doors === 2 ? 1 : 0), uEnd: v(L0, L1, y0, mid.y1), uDoor: v(spec.base - spec.radius - .15, two ? .02 : -.34, two ? -spec.base + spec.radius + .16 : -99, cab ? cab[0].z : 0), uNose: v(e.w, e.y0 + h * .34, h, sh.tall ? 1 : 0), uCabF: v(cab ? cab[cab.length - 1].z : 0, Math.max(...sh.body.map(q => q.w)), sh.plain ? 0 : 1, 0), ...lamps };
  m.onBeforeCompile = s => { Object.assign(s.uniforms, u); apply(s, VERT, [['#include <common>', '#include <common>\n' + LIB + '\nuniform vec4 uLamp, uTail, uEnd, uDoor, uNose, uCabF; uniform float uHead, uStop, uLeft, uRight;'], ['#include <map_fragment>', `
      vec3 p = vPo, n = normalize(vNo); float ax = abs(p.x), side = smoothstep(.45, .7, abs(n.x)), topq = smoothstep(.55, .8, n.y), nose = step(uLamp.z, p.z), rear = step(p.z, uTail.z); gRough = roughness; gMetal = metalness; gCoat = 1.; gBump = 0.; gGlow = vec3(0.); vec3 c = diffuseColor.rgb;
      float ringy = step(0., vRing.x); // the arch lips are painted but plain
      c *= 1. + .05 * (fract(sin(dot(floor(p.xz * 900.) + floor(p.y * 900.), vec2(12.9898, 78.233))) * 43758.5453) - .5) * smoothstep(6., 1., length(vViewPosition)); // flakes
      // shut lines: doors, bonnet, boot
      float lo = uEnd.z + .13, hi = uEnd.w - .012, inY = smoothstep(lo - .004, lo + .004, p.y) * step(p.y, hi + .02), gap = 0.;
      float lean = (p.y - lo) * .1; gap = max(gap, ln(p.z - uDoor.x + lean * .4, .009) * inY); gap = max(gap, ln(p.z - uDoor.y - lean * .3, .009) * inY); if (uDoor.z > -50.) gap = max(gap, ln(p.z - uDoor.z - lean * 1.2, .009) * inY);
      gap = max(gap, ln(p.y - lo, .009) * step(p.z, uDoor.x) * step(max(uDoor.z, -50.) > -49. ? uDoor.z : uDoor.y, p.z)); gap *= side * uCabF.z;
      float bon = ln(ax - (uCabF.y * .80 - max(0., p.z - uCabF.x) * .06), .008) * step(uCabF.x - .1, p.z) * step(p.z, uLamp.z + .25) + ln(p.z - uLamp.z - .27 + ax * ax * .22, .008) * step(ax, uCabF.y * .74); gap = max(gap, bon * topq * uCabF.z);
      gap = max(gap, (ln(ax - uCabF.y * .74, .008) * step(p.z, uDoor.w + .1) * topq + ln(p.y - uTail.y - .085, .008) * step(ax, uCabF.y * .74) * rear * (1. - topq)) * uCabF.z);
      c *= 1. - gap * .93 * ringy; gCoat *= 1. - gap; gBump = -gap * .0016 * ringy;
      { float dust = smoothstep(uEnd.z + .42, uEnd.z + .02, p.y) * (.35 + .65 * fract(sin(dot(floor(p.xz * 60.) + floor(p.y * 60.), vec2(12.9898, 78.233))) * 43758.5453)) * .13 * ringy; c = mix(c, vec3(.16, .14, .115), dust); gRough = mix(gRough, .8, dust); gCoat *= 1. - dust * 1.6; } // road dust thrown up from below
      float hnd = fillIn(rbox(vec2(p.z - uDoor.y - .16, p.y - uEnd.w + .10), vec2(.085, .012), .01)); if (uDoor.z > -50.) hnd = max(hnd, fillIn(rbox(vec2(p.z - uDoor.z - .2, p.y - uEnd.w + .10), vec2(.085, .012), .01))); c *= 1. - hnd * side * .72 * uCabF.z;
      // dark lower edge all round, a little deeper at both ends
      float sill = fillIn(p.y - uEnd.z - .062 - .07 * max(smoothstep(uEnd.y - .55, uEnd.y - .1, p.z), smoothstep(uEnd.x + .55, uEnd.x + .1, p.z))); if (vRing.x < 0.) sill = 0.;
      // grille and intake
      float gr = 0.; if (uCabF.z > .5 && nose > .5) { float d = rbox(vec2(ax, p.y - uNose.y + uNose.w * .02), vec2(uNose.x * (uNose.w > .5 ? .92 : 1.02), uNose.z * (uNose.w > .5 ? .34 : .20)), .04); gr = fillIn(d) * smoothstep(uEnd.y - .42, uEnd.y - .36, p.z); }
      float trim = max(sill, gr); c = mix(c, vec3(.012), trim); gRough = mix(gRough, .62, trim); gMetal = mix(gMetal, 0., trim); gCoat *= 1. - trim; if (gr > .5) c += vec3(.05) * smoothstep(.6, .9, abs(fract(p.y * 34.) - .5) * 2.);
      // lamps, wrapped round the corners of the body
      if (uLamp.w < .5) {
        vec2 q = vec2(ax - uLamp.x, p.y - uLamp.y - (ax - uLamp.x) * .16); float k = clamp((p.z - uLamp.z) / .5, 0., 1.), d = rbox(q, vec2(.235, .058 - .02 * smoothstep(.0, -.2, q.x)), .03); float glassy = fillIn(d) * nose * smoothstep(.02, .10, p.z - uLamp.z) * step(-.3, n.z);
        float cell = smoothstep(.034, .026, length(vec2(abs(q.x + .02) - .075, (q.y) * 1.25))), drl = fillIn(abs(d + .016) - .0055); vec3 lens = mix(vec3(.02, .022, .026), vec3(.7, .74, .78), cell); c = mix(c, lens, glassy); gRough = mix(gRough, .08, glassy); gMetal = mix(gMetal, cell * .8, glassy); gGlow += glassy * (vec3(1., .95, .86) * cell * uHead * 1.2 + vec3(.9, .96, 1.) * drl * (1.1 + uHead * .25)); gGlow += glassy * drl * vec3(1., .42, .02) * (p.x > 0. ? uLeft : uRight) * 1.2; }
      if (rear > .5 && uCabF.z > .5) { vec2 q = vec2(ax - uTail.x + .02, p.y - uTail.y + (ax - uTail.x) * -.08); float d = rbox(q, vec2(.21, .05), .022), g2 = fillIn(d) * step(n.z, .35); float bar = uTail.w * fillIn(rbox(vec2(ax, p.y - uTail.y), vec2(uTail.x, .012), .01)) * step(n.z, -.2); float led = smoothstep(.35, .5, abs(fract(q.y * 26. + .5) - .5) * 2.), rim = max(fillIn(d - .014) * step(n.z, .35), uTail.w * fillIn(rbox(vec2(ax, p.y - uTail.y), vec2(uTail.x + .02, .034), .02)) * step(n.z, -.2)); c = mix(c, vec3(.006), rim); gRough = mix(gRough, .15, rim); gMetal *= 1. - rim; g2 = max(g2, bar); c = mix(c, vec3(.30, .006, .008), g2); gRough = mix(gRough, .12, g2); gMetal *= 1. - g2; gGlow += g2 * vec3(1., .035, .02) * uStop * mix(.7, 2., max(led, bar)); float am = fillIn(rbox(q - vec2(.15, 0.), vec2(.055, .036), .015)) * step(n.z, .35); gGlow += am * vec3(1., .36, .02) * (p.x > 0. ? uLeft : uRight) * 1.4; }
      diffuseColor.rgb = c;`], ...FRAG]); }; m.customProgramCacheKey = () => 'body1'; return m;
}
// The glasshouse: windows, with the roof and pillars left in body colour
export function cabPaint(color, sh, roof) {
  const c = sh.cab, m = new THREE.MeshPhysicalMaterial({ color, metalness: .42, roughness: .34, clearcoat: 1, clearcoatRoughness: .05, envMapIntensity: 1 }), n = c.length - 1, u = { uZ: { value: new THREE.Vector4(c[1].z, c[n - 1].z, sh.doors === 4 ? .04 : -.36, sh.doors === 4 ? -99 : -99) }, uV: { value: new THREE.Vector2(n, 0) }, uRoof: { value: new THREE.Color(roof ?? 0xffffff) }, uTwo: { value: roof ? 1 : 0 } };
  m.onBeforeCompile = s => { Object.assign(s.uniforms, u); apply(s, VERT, [['#include <common>', '#include <common>\n' + LIB + '\nuniform vec4 uZ; uniform vec2 uV; uniform vec3 uRoof; uniform float uTwo;'], ['#include <map_fragment>', `
      float r = vRing.x, v = vRing.y, ar = fwidth(r) + 1e-4, front = v - uV.x + 1., back = 1. - v; gGlow = vec3(0.); gBump = 0.; vec3 body = mix(diffuseColor.rgb, uRoof, uTwo);
      float roofM = smoothstep(1.72 - ar, 1.72 + ar, r) * step(back, .02) * step(front, .03); // over the heads
      float pillar = 0.; if (front > .0) pillar = smoothstep(1.55 - ar, 1.55 + ar, r) * smoothstep(2.45 + ar, 2.45 - ar, r) + smoothstep(.965, .985, front); if (back > .0) pillar = smoothstep(1.35 - ar, 1.35 + ar, r) * smoothstep(2.55 + ar, 2.55 - ar, r) + smoothstep(.93, .96, back) + smoothstep(.30, .33, back) * step(r, 1.4);
      float edge = smoothstep(.16 + ar, .16 - ar, r); // the rubber along the foot of the windows
      float b = ln(vPo.z - uZ.z + vPo.y * .06, .055) * step(r, 1.8) * step(back, 0.) * step(front, 0.);
      float solid = clamp(max(roofM, pillar), 0., 1.) * (1. - edge), blk = max(edge, b) * (1. - solid); vec3 gl = vec3(.010, .013, .016); if (front > .0 && r > 2.45) gl = mix(gl, vec3(.05, .075, .09), smoothstep(.1, .0, front) * .8);
      diffuseColor.rgb = mix(mix(gl, vec3(.01), blk), body, solid); gRough = mix(mix(.045, .6, blk), roughness, solid); gMetal = metalness * solid; gCoat = max(solid, .6 * (1. - blk));`], ...FRAG]); }; m.customProgramCacheKey = () => 'cab1'; return m;
}
