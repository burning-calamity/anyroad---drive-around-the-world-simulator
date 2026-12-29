// What the ground is made of. Rock is wrapped round the land from three sides at once and in three sizes, from grain to
// whole cliffs, with layers of sediment in it; grass keeps to gentle slopes, snow to the heights and never to a steep
// face; stone near the water is dark and wet. Every one has its own roughness and its own bumps.
import * as THREE from 'three';
import { pass, target, quad, U } from './gpu.js';
import { env } from './sky.js';
import { photo, CELLS } from './photo.js';
import { clamp } from './geo.js';

export const ground = { uRock: U(null), uSat: U(0), uMask: U(null), uMaskO: U(new THREE.Vector3()), uNoise: U(null) }, MASK = 32;

// One tiling picture with everything a surface needs, baked once on the graphics card.
// Two tiles side by side in an array: 0 rock, 1 loose ground (grass, scree). xy: slope of the bumps, z: height, w: tint
export function bakeRock(r) {
  const n = 1024, t = new THREE.WebGLArrayRenderTarget(n, n, 2, { type: THREE.UnsignedByteType, depthBuffer: false }); Object.assign(t.texture, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, anisotropy: 8 });
  const h = target(n, n, { type: THREE.FloatType, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
  const N = `uvec3 pcg(uvec3 v) { v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }
    vec3 h2(vec2 c, float f, float s) { c = mod(c, f); return vec3(pcg(uvec3(uint(c.x), uint(c.y), uint(s)))) / 4294967295.; }
    float gn(vec2 p, float f, float s) { p *= f; vec2 i = floor(p), q = p - i, w = q * q * q * (q * (q * 6. - 15.) + 10.), e = vec2(0., 1.); float r[4]; for (int k = 0; k < 4; k++) { vec2 o = vec2(k & 1, k >> 1); float a = h2(i + o, f, s).x * 6.2831853; r[k] = dot(vec2(cos(a), sin(a)), q - o); } return mix(mix(r[0], r[1], w.x), mix(r[2], r[3], w.x), w.y); }
    float fb(vec2 p, float f, float s, int n) { float a = 0., k = .5; for (int i = 0; i < n; i++) { a += gn(p, f, s + float(i)) * k; k *= .5; f *= 2.; } return a; }
    vec3 vo(vec2 p, float f, float s) { p *= f; vec2 i = floor(p), q = p - i; float a = 9., b = 9.; float id = 0.; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 o = vec2(x, y); vec3 r = h2(i + o, f, s); vec2 e = o + r.xy - q; float d = dot(e, e); if (d < a) { b = a; a = d; id = r.z; } else if (d < b) b = d; } return vec3(sqrt(a), sqrt(b), id); }`;
  const mh = pass(`out vec4 o; uniform float uK; ${N} void main(){ vec2 p = u; float H, c;
      if (uK < .5) { vec2 w = p + vec2(fb(p, 4., 1., 4), fb(p, 4., 9., 4)) * .09; float big = 0., k = 1.; for (int i = 0; i < 6; i++) { float f = 5. * exp2(float(i)); big += (1. - abs(gn(w, f, 20. + float(i))) * 1.9) * k; k *= .52; } vec3 a = vo(w, 7., 31.), b = vo(w + .37, 19., 37.), e = vo(w, 47., 41.); float crack = smoothstep(.0, .07, a.y - a.x) * .5 + smoothstep(.0, .10, b.y - b.x) * .32 + smoothstep(0., .16, e.y - e.x) * .18; // broken along cracks, blocks at slightly different depths
        H = big * .24 + crack * .34 + a.z * .16 + b.z * .08 + fb(p, 64., 51., 4) * .12; c = clamp(.5 + fb(p, 6., 61., 5) * .9 + (a.z - .5) * .22 + (b.z - .5) * .16, 0., 1.); }
      else { vec3 a = vo(p, 40., 71.), b = vo(p + .21, 90., 73.); H = .4 + fb(p, 10., 81., 6) * .5 + (1. - a.x) * .16 * step(.55, a.z) + (1. - b.x) * .12 + fb(p, 128., 91., 3) * .3; c = clamp(.5 + fb(p, 5., 95., 6) * 1.1 + (b.z - .5) * .2, 0., 1.); }
      o = vec4(H, c, 0., 1.); }`, { uK: U(0) }), ma = pass('out vec4 o; uniform sampler2D t; uniform float uS; void main(){ float e = 1. / 1024.; vec4 c = texture(t, u); float a = texture(t, u + vec2(e, 0.)).r - texture(t, u - vec2(e, 0.)).r, b = texture(t, u + vec2(0., e)).r - texture(t, u - vec2(0., e)).r; o = vec4(clamp(vec2(a, b) * uS + .5, 0., 1.), clamp(c.r, 0., 1.), c.g); }', { t: U(h.texture), uS: U(3) });
  for (const k of [0, 1]) { mh.uniforms.uK.value = k; quad.draw(r, mh, h); ma.uniforms.uS.value = k ? 2.6 : 3.4; quad.draw(r, ma, t, k); } r.setRenderTarget(null);
  const g = r.getContext(), p = r.properties.get(t.texture); r.state.bindTexture(g.TEXTURE_2D_ARRAY, p.__webglTexture); g.texParameteri(g.TEXTURE_2D_ARRAY, g.TEXTURE_BASE_LEVEL, 0); g.generateMipmap(g.TEXTURE_2D_ARRAY); g.texParameteri(g.TEXTURE_2D_ARRAY, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR); r.state.unbindTexture?.(); h.dispose(); mh.dispose(); ma.dispose(); ground.uRock.value = t.texture;
}

const COMMON = `
  #define LAND_KNOWN
  vec4 gLand; float gLandF;
  varying vec3 vW, vNw; varying float vRib; uniform sampler2D uNoise, uWater; uniform highp sampler2DArray uRock; uniform float uSat, uSnow, uTime, uNight, uWet, uSeaOn, uLevel; float gRgh; vec3 gNw;
  // the picture k seen from three sides, s metres across; returns slope of the bumps in the world (xyz), height and tint in two outs
  vec3 wrap3(vec3 p, vec3 n, vec3 w, float s, float k, out float h, out float c) { h = c = 0.; vec3 r = vec3(0.); float W = 0.;
    if (w.x > .06) { vec4 t = texture(uRock, vec3(p.zy / s, k)); vec2 d = t.xy - .5; r += w.x * vec3(0., d.y, d.x); h += t.z * w.x; c += t.w * w.x; W += w.x; }
    if (w.y > .06) { vec4 t = texture(uRock, vec3(p.xz / s, k)); vec2 d = t.xy - .5; r += w.y * vec3(d.x, 0., d.y); h += t.z * w.y; c += t.w * w.y; W += w.y; }
    if (w.z > .06) { vec4 t = texture(uRock, vec3(p.xy / s, k)); vec2 d = t.xy - .5; r += w.z * vec3(d.x, d.y, 0.); h += t.z * w.z; c += t.w * w.z; W += w.z; }
    h /= W; c /= W; return r / W; }
  float bed(float y) { float a = floor(y), f = y - a; float r = fract(sin(a * 91.7) * 43758.5), q = fract(sin((a + 1.) * 91.7) * 43758.5); return mix(r, q, smoothstep(.72, 1., f)); }`;

// far: the wide country, out to the horizon, whose finer slopes come as a picture (relief)
export function groundMaterial(t, map, water, far, relief) {
  const m = new THREE.MeshStandardMaterial({ map, roughness: 1, metalness: 0, envMapIntensity: 1 }), snow = U(Math.max(150, 5200 - Math.max(0, Math.abs(t.lat) - 18) * 78)); m.customProgramCacheKey = () => 'ground' + far;
  // where tunnels cut into this tile: the cuts themselves, and for each square of a 32 by 32 grid which ones reach it
  const tb = t.tubes || [], n = Math.min(254, tb.length / 8); let tData = null, tIndex = null; if (n && !far) {
    const D = new Float32Array(n * 8), ix = new Uint8Array(32 * 32 * 12), cn = new Uint8Array(1024), c = t.S / 32; for (let i = 0; i < n; i++) { const o = i * 8; D.set([tb[o] + t.X, tb[o + 1], tb[o + 2] + t.Zz, tb[o + 3], tb[o + 4] + t.X, tb[o + 5], tb[o + 6] + t.Zz, tb[o + 7]], o); const r = tb[o + 3] + 2, q = v => clamp(Math.floor(v / c), 0, 31); for (let v = q(Math.min(tb[o + 2], tb[o + 6]) - r); v <= q(Math.max(tb[o + 2], tb[o + 6]) + r); v++) for (let u = q(Math.min(tb[o], tb[o + 4]) - r); u <= q(Math.max(tb[o], tb[o + 4]) + r); u++) { const k = v * 32 + u; if (cn[k] < 12) ix[k * 12 + cn[k]++] = i + 1; } }
    tData = new THREE.DataTexture(D, n * 2, 1, THREE.RGBAFormat, THREE.FloatType); tIndex = new THREE.DataTexture(ix, 96, 32, THREE.RGBAFormat); tData.needsUpdate = tIndex.needsUpdate = true; t.res.push(tData, tIndex); }
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, env, ground, { uWater: U(water), uSnow: snow, uRel: U(relief), uSeaOn: U(t.wet === 0 ? 1 : 0), uLevel: U(t.wet ?? 0) }); if (!far) Object.assign(sh.uniforms, photo, { uTD: U(tData || ground.uNoise.value), uTI: U(tIndex || ground.uNoise.value), uTN: U(tData ? 1 : 0), uTO: U(new THREE.Vector3(t.X, t.Zz, t.S)) });
    const vs = [['#include <common>', '#include <common>\nattribute float aRib; varying vec3 vW, vNw; varying float vRib;'], ['#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(position, 1.)).xyz; vRib = aRib;'], ['#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvNw = normal;']];
    const fs = [['#include <common>', `#include <common>\n${COMMON} ${far ? `uniform sampler2D uMask, uRel; uniform vec3 uMaskO;` : 'uniform highp sampler2D uTD, uTI; uniform float uTN; uniform vec3 uTO; uniform sampler2D uPh, uPv; uniform vec4 uPg; uniform vec3 uPc;'}`],
      ['#include <map_fragment>', `
        ${far ? `vec2 mc = floor((vW.xz - uMaskO.xy) / uMaskO.z); if (all(greaterThanEqual(mc, vec2(0.))) && all(lessThan(mc, vec2(${MASK}.))) && texture2D(uMask, (mc + .5) / ${MASK}.).r > .5) discard;` : ''}
        float wm = texture2D(uWater, vMapUv).r * 2. - 1.; if (wm > .5 && normalize(vNw).y > .93 && (uSeaOn < .5 || vW.y < .7 || normalize(vNw).y > .985)) discard; // water is drawn by sea.js, except where the map puts it on a slope
        { vec2 wb = (texture2D(uNoise, vW.xz / 173.).gr - .5) * (1. - uSat) * smoothstep(.10, .01, textureLod(uWater, vMapUv, 3.5).r * 2. - 1.); diffuseColor *= texture2D(map, vMapUv + wb * ${far ? '.0022' : '.0052'}); } // edges between fields, woods and scree wander a little
        ${far ? '' : `if (uTN > .5) { ivec2 cl = ivec2(clamp(floor((vW.xz - uTO.xy) / uTO.z * 32.), 0., 31.)); for (int i = 0; i < 12; i++) { int id = int(texelFetch(uTI, ivec2(cl.x * 3 + i / 4, cl.y), 0)[i % 4] * 255. + .5) - 1; if (id < 0) break; vec4 A = texelFetch(uTD, ivec2(id * 2, 0), 0), B = texelFetch(uTD, ivec2(id * 2 + 1, 0), 0); vec2 e = B.xz - A.xz, p = vW.xz - A.xz; float L2 = dot(e, e), u = dot(p, e) / L2; if (u < -.04 || u > 1.04) continue; float hh = mix(A.y, B.y, clamp(u, 0., 1.)); if (abs(p.x * e.y - p.y * e.x) < A.w * sqrt(L2) && vW.y > hh - .3 && vW.y < hh + B.w) discard; } } // no earth inside a tunnel`}
        float dist = length(vW - cameraPosition); ${far ? 'vec4 rl = texture2D(uRel, vMapUv); vec2 rn = (rl.xy * 255. - 128.) / 127.; vec3 N = normalize(vec3(rn.x, sqrt(max(.02, 1. - dot(rn, rn))), rn.y)); float rib = (rl.z * 255. - 128.) / 127.;' : 'vec3 N = normalize(vNw); float rib = vRib;'}
        float steep = 1. - N.y;
        ${far ? '' : `if (uPg.w > .5) { vec2 g = uPg.xy + vW.xz * uPg.z, uv = g / ${CELLS}.; float d2 = length(vW.xz - uPc.xy) / uPc.z, w = texture2D(uPv, (floor(mod(g, ${CELLS}.)) + .5) / ${CELLS}.).r * smoothstep(4.4, 3.1, d2); if (w > .004) { vec3 hd = textureGrad(uPh, uv, dFdx(g) / ${CELLS}., dFdy(g) / ${CELLS}.).rgb, a = textureLod(uPh, uv, 5.).rgb + .004, b = texture2D(map, vMapUv, 3.).rgb + .004; hd *= mix(vec3(1.), clamp(b / a, .55, 1.7), .6); diffuseColor.rgb = mix(diffuseColor.rgb, hd, w); } } // the sharp photo near the car, matched to the tone of the wide one`}
        if (uSat > .5) { float lu = dot(diffuseColor.rgb, vec3(.3, .55, .15)), dk = 1. - smoothstep(.0, .13, lu); vec3 pc = mix(diffuseColor.rgb, diffuseColor.rgb * 1.45 + vec3(.013, .018, .004), dk) * vec3(1.05, 1.02, .88); pc.b = min(pc.b, max(pc.g * .92, pc.r)); lu = dot(pc, vec3(.3, .55, .15)); pc = max(vec3(0.), mix(vec3(lu), pc, 1.12)); pc *= (.62 * lu / (lu * .72 + .10) * .62 + .05) / max(lu, .01) * .34 + .66; diffuseColor.rgb = pc; } // photos are taken in hard sun: open up the shadows
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.235, .222, .195), smoothstep(-.3, .4, wm)); float draw = 1. - uSat, near1 = exp(-dist / 70.), near2 = exp(-dist / 700.); vec4 n1 = texture2D(uNoise, vW.xz / 47.), n3 = texture2D(uNoise, vW.xz / 710.), n5 = texture2D(uNoise, vW.zx / 190.);
        vec3 tw = pow(abs(N), vec3(5.)); tw /= tw.x + tw.y + tw.z; vec3 bump = vec3(0.); float h1, c1, h2, c2, h3, c3;
        // --- loose ground: whatever the map says grows here, with grain close to
        vec3 soil = diffuseColor.rgb; { float g = (n1.r - .5) * .2 + (n3.g - .5) * .26 + (n5.r - .5) * .16; vec3 b1 = vec3(0.); if (near2 > .02) { vec4 q = texture(uRock, vec3(vW.xz / 7.3, 1.)), q2 = texture(uRock, vec3(vW.zx / 1.7, 1.)); g += ((q.w - .5) * .5 + (q.z - .5) * .5) * near2 * .7 + ((q2.z - .5) * .9 + (q2.w - .5) * .3) * near1; bump += vec3(q.x - .5, 0., q.y - .5) * .55 * near2 + vec3(q2.y - .5, 0., q2.x - .5) * .8 * near1; }
          soil *= 1. + g * mix(1., .45 + .7 * near1, uSat); soil *= mix(vec3(1.), mix(vec3(1.14, 1.02, .8), vec3(.84, 1.0, .86), smoothstep(.3, .7, n3.g * .6 + n1.a * .4)), draw * .8 * smoothstep(.08, .24, 1. - min(soil.r, min(soil.g, soil.b)) / max(.01, max(soil.r, max(soil.g, soil.b))))); }
        float rough = .93;
        // grass gives way to stony ground, then to bare rock, as it gets steeper; hollows keep their soil longest
        float tilt = steep + (n1.r - .5) * .10 + (n5.g - .5) * .07 + rib * .05, stony = smoothstep(.13, .25, tilt), rockK = smoothstep(.23, .34, tilt) * mix(1., .55, uSat);
        soil = mix(soil, soil * vec3(.92, .84, .72) * .72 + vec3(.052, .044, .034), stony * .75 * draw);
        if (rockK > .003) {
          vec3 k1 = wrap3(vW, N, tw, 2.7, 0., h1, c1), k2 = wrap3(vW + 31., N, tw, 19., 0., h2, c2), k3 = wrap3(vW - 77., N, tw, 128., 0., h3, c3); float f1 = exp(-dist / 55.), f2 = exp(-dist / 900.), f3 = exp(-dist / 9000.);
          // beds of sediment, tilted and warped, each of its own colour and hardness
          float y = vW.y + dot(vW.xz, vec2(.10, .06)) + (n3.r - .5) * 70. + (h3 - .5) * 5., lay = bed(y / 11.), thin = bed(y / 2.3 + 17.), thick = bed(y / 67. + 5.); float lie = smoothstep(.20, .42, steep), seen = smoothstep(2200., 300., dist) * lie, wide = smoothstep(9000., 1500., dist) * lie; // beds show on a face, not on a slope one could walk
          vec3 rock = mix(vec3(.205, .19, .172), vec3(.36, .335, .30), clamp(c3 * .5 + c2 * .35 + c1 * .3 * f1 - .06, 0., 1.)); rock = mix(rock, rock * mix(vec3(1.14, 1.0, .84), vec3(.86, .93, 1.02), thick), .8); rock *= 1. + (lay - .5) * .36 * wide + (thin - .5) * .24 * seen; rock = mix(rock, vec3(dot(rock, vec3(.33))) * mix(soil / max(.03, dot(soil, vec3(.33))), vec3(1.), .55), .45 * draw);
          rock *= mix(1., .42 + 1.05 * h1, f1 * .85) * mix(1., .42 + 1.08 * h2, f2 * .9) * mix(1., .55 + .85 * h3, f3); rock *= 1. + rib * .22; rock = mix(rock, rock * vec3(.78, .84, .70) * .8, smoothstep(.55, .72, n5.a + rib * -.2) * smoothstep(.62, .4, steep) * .6); // lichen and seepage
          bump = mix(bump, k1 * 1.5 * f1 + k2 * 2.1 * f2 + k3 * 1.9 * f3 + vec3(0., 1., 0.) * ((fract(y / 11.) - .5) * .22 * wide * (lay - .2) + (fract(y / 2.3) - .5) * .20 * seen * thin), rockK); soil = mix(soil, rock, mix(rockK, min(rockK, .6), uSat)); rough = mix(rough, .78 - .16 * h2 * f2, rockK);
        }
        // snow: only high up, only where it can lie; deepest in the gullies
        float line = vW.y + (n3.r - .5) * 420. + (n1.g - .5) * 90. - rib * 160. + N.z * 60.; float sn = smoothstep(uSnow - 130., uSnow + 190., line) * smoothstep(.40, .24, steep + (n1.r - .5) * .1 + rib * .06) * draw; if (sn > .003) { soil = mix(soil, vec3(.82, .86, .92) * (.94 + .1 * n5.r), sn); rough = mix(rough, .62 - .12 * n1.b, sn); bump *= 1. - .82 * sn; }
        // the waterline: stone and sand are dark and shiny where the water has just been
        float fineK; vec4 land = topAt(vW.xz, fineK); gLand = land; gLandF = fineK; float shore = -land.z, wetK = fineK * smoothstep(7. + n1.r * 5., 1., shore) * step(0., shore) * smoothstep(4.5 + n1.r * 2., .9, vW.y - uLevel); /* only as high as the waves reach */ wetK = max(wetK, smoothstep(.1, .45, wm) * mix(1., .35, step(.5, wm))); soil *= 1. - .56 * wetK; rough = mix(rough, .24, wetK * .85); bump *= 1. - .35 * wetK;
        soil *= 1. - .22 * uWet; rough = mix(rough, .55, uWet * .6); diffuseColor.rgb = soil; gRgh = rough; bump -= N * dot(bump, N); gNw = normalize(N - bump);`],
      ['#include <roughnessmap_fragment>', 'float roughnessFactor = gRgh;'],
      ['#include <normal_fragment_begin>', 'float faceDirection = 1.; vec3 normal = normalize((viewMatrix * vec4(gNw, 0.)).xyz), nonPerturbedNormal = normalize((viewMatrix * vec4(N, 0.)).xyz);']];
    for (const [a, b] of vs) sh.vertexShader = sh.vertexShader.replace(a, () => b); for (const [a, b] of fs) { if (!sh.fragmentShader.includes(a)) throw new Error('ground: ' + a); sh.fragmentShader = sh.fragmentShader.replace(a, () => b); }
  };
  return m;
}
