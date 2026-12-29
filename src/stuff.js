// What roads, bridges, walls and street furniture are made of: asphalt fresh and old, concrete slabs, cobbles and brick for
// roads; concrete, painted steel, masonry, bare metal and enamel for everything built beside and under them. Every one has
// its own colour, roughness, share of metal and bumps, worked out from where a point lies, so nothing is a picture.
import * as THREE from 'three';
import { env } from './sky.js';
import { ground } from './rock.js';
import { SKIN } from './skin.js';
import { last, TRACE } from './probe.js';

const FN = SKIN.replace(/varying[^;]*;/g, ''), { uNoise, uSat } = ground;
const patch = (sh, vs, fs) => { for (const [k, l] of [['vertexShader', vs], ['fragmentShader', fs]]) for (const [a, b] of l) { if (!sh[k].includes(a)) throw new Error('stuff: ' + a); sh[k] = sh[k].replace(a, () => b); } };
const PBR = [['#include <roughnessmap_fragment>', 'float roughnessFactor = gRg;'], ['#include <metalnessmap_fragment>', 'float metalnessFactor = gMt;']];

export function roadMaterial() {
  const m = new THREE.MeshStandardMaterial({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4, roughness: 1, metalness: 0 });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, env, last, { uNoise, uSat });
    patch(sh, [['#include <common>', '#include <common>\nattribute vec4 aR, aJ; varying vec3 vW; varying vec4 vR, vJ;'], ['#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(position,1.)).xyz; vR = aR; vJ = aJ;']], [
      ['#include <common>', `#include <common>
        varying vec3 vW; varying vec4 vR, vJ; uniform sampler2D uNoise; uniform float uNight, uTime, uShade, uWet; float gStud, gPud; ${FN} ${TRACE}
        float ln(float d, float w, float aa) { return clamp((w * .5 + aa * .5 - abs(d)) / aa, 0., 1.) * min(1., w / aa); }`],
      ['#include <map_fragment>', `
        float code = floor(vR.w + .5), sf = floor(code / 10. + .01), kd = code - sf * 10., ac = vR.x, al = vR.y, hw = vR.z, aa = max(fwidth(ac), .004), sh = abs(ac) - hw, al2 = max(fwidth(al), .004);
        vec4 n1 = texture2D(uNoise, vW.xz / 31.), n2 = texture2D(uNoise, vW.xz / 2.6), n4 = texture2D(uNoise, vW.zx / 9.7);
        float dist = length(vW - cameraPosition), far = exp(-dist / 70.), close = exp(-dist / 22.), g = (n1.r - .5) * .22 + (n2.b - .5) * .4 * far, wear = smoothstep(.9, .2, abs(abs(mod(ac + hw, 3.5) - 1.75) - .85)) * (kd == 1. || kd == 2. ? 1. : .3);
        gMt = 0.; gHt = 0.; gStud = 0.; gPud = 0.; vec3 c; vec4 n0 = close > .02 ? texture2D(uNoise, vW.xz / .74) : vec4(.5);
        if (sf == 2.) { // concrete slabs with sawn joints, tyre-dark in the tracks
          c = vec3(.335, .33, .31) * (1. + g * .55); vec2 q = vec2(mod(ac + hw, 3.6), mod(al, 5.2)), sl = floor(vec2((ac + hw) / 3.6, al / 5.2)); float d = min(min(q.x, 3.6 - q.x), min(q.y, 5.2 - q.y)), j = 1. - smoothstep(.008, .008 + max(aa, al2), d); c *= .93 + .14 * hn(sl); c *= 1. - .5 * j * far; c *= 1. - wear * .2; c *= 1. - .35 * far * smoothstep(.016, .0, abs(n4.r - .5 + (n2.a - .5) * .05)) * smoothstep(.55, .7, n1.g); gRg = .82 - wear * .05; gHt = -j * .006 + (n0.b - .5) * .0016 * close + sin(al * 210.) * .0005 * close; }
        else if (sf == 3.) { // setts: rows of small rounded stones
          vec2 b = vec2(ac / .115, al / .165); b.y += .5 * mod(floor(b.x), 2.); vec2 id = floor(b), q = fract(b) - .5; float r = hn(id + .5), lod = 1. - smoothstep(.25, .8, max(fwidth(b.x), fwidth(b.y))); float dome = 1. - smoothstep(.26, .5, max(abs(q.x), abs(q.y)) + dot(q, q) * .22); c = mix(vec3(.23, .225, .215), vec3(.33, .30, .265), r) * (1. + g * .5); c = mix(c, mix(vec3(.10, .095, .085), c * 1.12, dome), lod * .9); gRg = mix(.86, .56 + r * .16, dome * lod); gHt = dome * .011 * lod; }
        else if (sf == 4.) { // clinker bricks laid across
          vec2 b = vec2(ac / .20, al / .10); b.x += .5 * mod(floor(b.y), 2.); vec2 id = floor(b), q = fract(b); float r = hn(id + .5), lod = 1. - smoothstep(.25, .8, max(fwidth(b.x), fwidth(b.y))), jo = smoothstep(0., .05, min(q.x, 1. - q.x)) * smoothstep(0., .1, min(q.y, 1. - q.y)); c = mix(vec3(.27, .135, .095), vec3(.36, .20, .14), r) * (1. + g * .6); c = mix(c, mix(vec3(.13, .11, .09), c, jo), lod); gRg = .74; gHt = jo * .005 * lod; }
        else { bool old = sf == 1.; c = (old ? vec3(.225, .222, .212) : vec3(.150, .150, .153)) * (1. + g * .8);
          float grit = (n0.r + n0.b - 1.) * close; c *= 1. + grit * (old ? 1.1 : .8); // stones in the tar, seen from close by
          c *= 1. - wear * (old ? .10 : .13); c *= 1. + (smoothstep(.56, .6, n1.a) - .5) * .1 * far; float crack = smoothstep(.012, .0, abs(n4.r - .5 + (n2.a - .5) * .05)) * smoothstep(.5, .68, n1.g); c *= 1. - .24 * far * crack;
          float seal = old ? smoothstep(.010, .006, abs(n1.r - .5 + (n4.b - .5) * .05)) * smoothstep(.55, .62, n4.g) : 0.; c = mix(c, vec3(.07), seal * .6 * far); vec2 mq = vec2(ac + hw, al) / vec2(1.75, 7.); float mend = step(.94, hn(floor(mq) + .5)) * step(.12, fract(mq.x)) * step(.2 + .5 * hn(floor(mq) + 9.5), fract(mq.y)) * (old ? 1. : .5); c *= 1. - .16 * mend; // sealed cracks, square patches
          gRg = mix(.90 - wear * .05, .5, max(seal, mend * .15)); gHt = grit * .0035 - crack * .003 * far; }
        c *= 1. - .3 * smoothstep(hw - 1.1, hw + .1, abs(ac)) * (.4 + n2.r * .8);
        float mark = 0.; vec3 mc = vec3(.72), oil = c; float side = ac < 0. ? vJ.z : vJ.w, edge = mix(1., smoothstep(0., al2, mod(al, 4.)) * smoothstep(2. + al2, 2., mod(al, 4.)), smoothstep(.2, .7, side)); // where a slip road joins, the line at the edge is broken
        float open = vJ.y > .9 ? smoothstep(11., 11.6, vJ.x) : smoothstep(7., 9., vJ.x);
        if (kd == 1.) { mark = ln(abs(ac) - hw + .32, .13, aa) * edge; float ph = mod(al, 12.); mark = max(mark, ln(ac, .14, aa) * smoothstep(0., al2, ph) * smoothstep(5. + al2, 5., ph)); }
        else if (kd == 2.) { mark = ln(abs(ac) - hw + .45, .17 + .1 * side, aa) * edge; float nl = max(1., floor((2. * hw - 1.6) / 3.4 + .5)), lw = (2. * hw - .9) / nl, t = ac + hw - .45, q = floor(t / lw + .5); float ph = mod(al, 13.); if (q > .5 && q < nl - .5) mark = max(mark, ln(t - q * lw, .14, aa) * smoothstep(0., al2, ph) * smoothstep(4. + al2, 4., ph)); }
        else if (kd == 5.) { float ph = mod(al, 50.); mark = max(ln(ac, .9, aa) * step(ph, 30.), ln(abs(ac) - hw + 1.6, .9, aa)); open = 1.; }
        else if (kd == 3.) { c = mix(vec3(.30, .235, .16), vec3(.38, .31, .215), n1.g) * (1. + g * 1.3); float rut = smoothstep(.45, .1, abs(abs(ac) - .8)); c = mix(c * mix(vec3(1.), vec3(.72, .86, .55), smoothstep(.35, .05, abs(ac)) * .8), c * 1.13, rut); c *= 1. + (n0.r - .5) * .7 * close; gRg = .96; gHt = (n0.r - .5) * .014 * close + (n2.b - .5) * .03 * far - rut * .03; }
        else if (kd == 4.) { c = mix(vec3(.2, .18, .16), vec3(.3, .27, .24), n2.r) * (1. + g); c *= 1. + (n0.r - .5) * 1.2 * close; gHt = (n0.r - .5) * .03 * close; float sl = step(mod(al, .65), .26) * step(abs(ac), 1.28); c = mix(c, vec3(.15, .115, .085), sl * smoothstep(.4, .1, al2)); float rl = ln(abs(ac) - .74, .09, aa), top = ln(abs(ac) - .74, .05, aa); c = mix(c, mix(vec3(.20, .11, .07), vec3(.62, .61, .60), top), rl); gRg = mix(.95, mix(.7, .22, top), rl); gMt = rl * mix(.3, 1., top); gHt *= 1. - rl; }
        else if (kd == 6.) { if (abs(abs(ac) - .74) > .085) discard; float top = step(abs(abs(ac) - .74), .045); c = mix(vec3(.10), vec3(.60, .59, .58), top); gRg = mix(.8, .24, top); gMt = top; }
        mark *= open; if (sf > 2.5) mark *= .0;
        if (vJ.y > .9 && kd < 2.5 && hw > 3.1 && sf < 2.5) { float zb = smoothstep(7., 7.12, vJ.x) * smoothstep(9.9, 9.78, vJ.x), st = abs(fract(ac / 1.05) - .5) * 1.05; mark = max(mark, zb * clamp((.27 - st) / aa + .5, 0., 1.) * step(abs(ac), hw - .35)); mark = max(mark, smoothstep(10.7, 10.8, vJ.x) * smoothstep(11.15, 11.05, vJ.x) * step(abs(ac), hw - .4)); } // zebra crossing and stop line
        mark *= .62 + n1.g * .35 + (n2.g - .5) * .5 * far; mark = clamp(mark, 0., 1.); c = mix(c, mc, mark); if (kd < 2.5 || kd == 5.) { gRg = mix(gRg, .55, mark); gHt = mix(gHt, .0025, mark); }
        if (sh > 0. && kd < 2.5) { float on = smoothstep(0., aa, sh); vec2 fl = vec2(sh / .5, al / .5); float fv = 1. - smoothstep(.2, .7, max(fwidth(fl.x), fwidth(fl.y))); vec2 fq = fract(fl); float fj = smoothstep(0., .02, min(fq.x, 1. - fq.x)) * smoothstep(0., .02, min(fq.y, 1. - fq.y)); vec3 walk = vec3(.37, .36, .335) * (1. + g * .7) * mix(1., (.9 + .2 * hn(floor(fl) + .5)) * mix(.62, 1., fj), fv), verge = mix(vec3(.21, .2, .13), vec3(.27, .24, .17), n1.g) * (1. + g * 1.4) * (1. + (n0.r - .5) * .8 * close); float kerb = 1. - smoothstep(.12, .2, sh); vec3 kc = vec3(.46) * (1. - .3 * far * smoothstep(.02, 0., abs(mod(al, 1.) - .5) - .488));
          c = mix(c, vJ.y > .5 ? mix(walk, kc, kerb) : verge, on); gRg = mix(gRg, vJ.y > .5 ? .84 : .97, on); gHt = mix(gHt, vJ.y > .5 ? fj * .003 * fv : (n0.r - .5) * .02 * close, on); }
        if (sh > (kd == 4. ? 1.12 : vJ.y > .9 && hw > 3.2 ? 2.75 : 1.55)) gHt = 0.; // over the edge the pattern would be stretched
        if (sh > (vJ.y > .9 && hw > 3.2 ? 3. : 1.9)) { float y = vW.y / .42, row = floor(y), bx = al / .95 + fract(row * .5) + fract(row * .37) * .4; vec2 q = vec2(fract(bx), fract(y)); float joint = smoothstep(.0, .07, min(q.x, 1. - q.x)) * smoothstep(.0, .13, min(q.y, 1. - q.y)); float s = hn(vec2(floor(bx), row) + .5); c = vec3(.35, .33, .295) * (.78 + s * .36) * mix(1., mix(.5, 1., joint), far) * (1. + g * .8); gRg = .92; gHt = (joint * .02 + n2.b * .015) * far; }
        if (vJ.y > .5 && vJ.y < .6 && kd < 2.5 && sh < 0.) { float j = abs(mod(al, 38.) - 19.), k = 1. - smoothstep(.035, .035 + al2, j), e = smoothstep(.035, .045, j) * (1. - smoothstep(.12, .12 + al2, j)); c = mix(c, vec3(.03), k * .75); c = mix(c, vec3(.34), e * .5); gRg = mix(gRg, .4, e * .7); gMt = max(gMt, e * .7); c *= 1. + .035 * step(9.5, mod(al, 19.)); }
        if (kd == 2. && sh < 0. && open > .5) { float nl = max(1., floor((2. * hw - 1.6) / 3.4 + .5)), lw = (2. * hw - .9) / nl, t = ac + hw - .45, q = floor(t / lw + .5); vec2 e = vec2(t - q * lw, mod(al + 4.5, 13.) - 6.5); if (q > .5 && q < nl - .5) gStud = 1. - smoothstep(.055, .055 + max(aa, al2) * .7, max(abs(e.x), abs(e.y))); vec2 r = vec2(abs(ac) - hw + .16, mod(al + 4.5, 13.) - 6.5); gStud = max(gStud, (1. - smoothstep(.05, .05 + max(aa, al2) * .7, max(abs(r.x), abs(r.y)))) * .8); c = mix(c, vec3(.62), gStud * .7); gRg = mix(gRg, .2, gStud); }
        if (uWet > .01) { gPud = smoothstep(.5, .72, texture2D(uNoise, vW.xz / 17.).r * .7 + texture2D(uNoise, vW.zx / 5.).g * .3) * step(kd, 2.5) * step(sh, 0.) * (1. - .5 * step(2.5, sf)); c *= mix(1., .55, uWet * (1. - .3 * gMt)); gRg = mix(gRg, mix(gRg * .37, .035, gPud), uWet); gHt *= 1. - gPud * uWet; if (gPud > .02) { vec2 rp = texture2D(uNoise, vW.xz / .9 + uTime * vec2(.9, .7)).rg - .5; gHt += (rp.x + rp.y) * .0035 * uWet * gPud * close; } }
        diffuseColor.rgb = c;`],
      ...PBR, ['#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif (far > .05) normal = bumped(normal, gHt);'],
      ['#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        if (uWet > .01 && gRg < .5 && dist < 160.) { vec3 Vd = normalize(vW - cameraPosition), Nw = normalize((vec4(normal, 0.) * viewMatrix).xyz); Nw = normalize(mix(vec3(0., 1., 0.), Nw, .7)); vec3 Rw = reflect(Vd, Nw); Rw += vec3(n0.r - .5, (n0.g - .5) * 1.4, n0.b - .5) * .13 * (1. - gPud) * far; Rw.y = abs(Rw.y) + .01; vec4 s = traceLast(vW + vec3(0., .03, 0.), normalize(Rw), fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))))); radiance = mix(radiance, min(s.rgb, 30.), s.a * smoothstep(.5, .16, gRg) * smoothstep(160., 110., dist)); }`],
      ['#include <opaque_fragment>', `outgoingLight += diffuseColor.rgb * vec3(1., .74, .42) * uNight * uWet * .1;
        #include <opaque_fragment>`],
      ['#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (vJ.y > .7 && kd < 3.) { float q = mod(al, 34.) - 17.; totalEmissiveRadiance += diffuseColor.rgb * vec3(1., .74, .42) * uNight * (.62 * exp(-(q * q + ac * ac * 1.6) / 75.) + .045); }
        totalEmissiveRadiance += vec3(1., .96, .85) * gStud * uNight * 2.2 * exp(-dist / 55.);`]]);
  };
  return m;
}

// Everything built beside the road. The colour's fourth number says what it is: 0 concrete, 1 painted steel, 2 masonry,
// 3 bare metal, 4 cast iron, 5 enamel. Colours above 1 are lamps, above 19 traffic lights.
export function structureMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 1, metalness: 0 });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { uNoise, uNight: env.uNight, uTime: env.uTime, uWet: env.uWet });
    patch(sh, [['#include <common>', '#include <common>\nvarying vec3 vW, vNw;'], ['#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(position, 1.)).xyz; vNw = normal;']], [
      ['#include <common>', `#include <common>\nvarying vec3 vW, vNw; uniform sampler2D uNoise; uniform float uNight, uTime, uWet; ${FN}`],
      ['#include <color_fragment>', `diffuseColor.rgb *= vColor.rgb; gRg = .9; gMt = 0.; gHt = 0.;
        if (vColor.r < 1.) { vec3 N = normalize(vNw), c = diffuseColor.rgb; float kd = floor(vColor.a + .5), dist = length(vW - cameraPosition), far = exp(-dist / 60.), up = abs(N.y); vec2 p = up > .7 ? vW.xz : vec2(dot(vW.xz, normalize(vec2(-N.z, N.x) + 1e-5)), vW.y), a = fwidth(p) + 1e-4; float px = max(a.x, a.y), side = 1. - smoothstep(.5, .8, up); // p: place on the surface in metres
          vec4 t1 = texture2D(uNoise, p / 13.), t2 = texture2D(uNoise, p / 2.3), t3 = far > .05 ? texture2D(uNoise, p / .61) : vec4(.5); float run = texture2D(uNoise, vec2(p.x / 1.9, p.y / 31.)).r; // run: what rain has washed down the face
          if (kd == 1.) { vec3 pl = plates(p, 3.4, 1.5, 1.7); float seam = max(pl.x, .0), rust = smoothstep(.60, .74, t1.r * .55 + t2.b * .45 + seam * .12 * far) * (.4 + .6 * smoothstep(.45, .65, run)); c *= .9 + .16 * t1.g + (pl.z - .5) * .07; c *= 1. - .45 * seam * far; c *= 1. - .22 * smoothstep(.5, .75, run) * side; c = mix(c, vec3(.21, .085, .035) * (.7 + .7 * t2.r), rust * .8); gRg = mix(.38 + .14 * t2.g, .9, rust); gHt = (pl.y * .007 - seam * .004) * far; }
          else if (kd == 2.) { vec2 b = vec2(p.x / .92, p.y / .44); b.x += .5 * mod(floor(b.y), 2.) + .2 * hn(vec2(floor(b.y), 3.)); vec2 q = fract(b), w = fwidth(b); float lod = 1. - smoothstep(.2, .7, max(w.x, w.y)), jo = smoothstep(0., .045, min(q.x, 1. - q.x)) * smoothstep(0., .09, min(q.y, 1. - q.y)), r = hn(floor(b) + .5); c *= mix(1., (.74 + .42 * r) * mix(.52, 1., jo), lod) * (.84 + .32 * t1.r); c = mix(c, c * vec3(.55, .62, .42), smoothstep(.55, .75, t1.a * .6 + run * .4) * .5); c *= 1. + (t3.b - .5) * .5 * far; gRg = .93; gHt = (jo * .022 + t3.b * .008 + r * .006) * lod * far; }
          else if (kd == 3.) { float sp = vn(p * 34.) * far; c *= .92 + .16 * t2.b + (sp - .3) * .14; float rust = smoothstep(.72, .8, t2.r * .6 + t1.b * .4); c = mix(c, vec3(.24, .11, .05), rust * .5); gMt = .9 * (1. - rust); gRg = .36 + .16 * t2.g + rust * .4; }
          else if (kd == 4.) { gMt = .35; gRg = .48 + .2 * t2.g; c *= .9 + .2 * t2.b; }
          else if (kd == 5.) { gRg = .22 + .2 * t2.b; c *= .92 + .12 * t1.r; }
          else { float lift = abs(fract(p.y / 1.8) - .5) * 1.8, form = abs(fract(p.x / 2.4) - .5) * 2.4, w = max(a.y, .002), jy = (1. - smoothstep(.006, .010 + w, .9 - lift)) / (1. + w * 25.), jx = (1. - smoothstep(.004, .008 + a.x, 1.2 - form)) / (1. + a.x * 40.); vec2 th = vec2(form - .6, lift - .45); float tie = (1. - smoothstep(.016, .024 + px * .5, length(th))) * step(px, .03); if (up > .7) jy = tie = 0.;
            c *= .80 + t1.r * .28 + (t2.b - .5) * .16 + (t3.r - .5) * .14 * far; c *= 1. - .34 * smoothstep(.48, .74, run) * side; c = mix(c, c * vec3(.80, .86, .70), smoothstep(.60, .78, t1.a) * .4); c *= 1. - .30 * max(jy, jx * side) - .5 * tie; float pit = smoothstep(.70, .78, t3.b) * far; c *= 1. - .25 * pit; gRg = .88 + .08 * t2.g; gHt = -(max(jy, jx) * .004 + tie * .012 + pit * .002) * far; }
          if (uWet > .01) { c *= 1. - .35 * uWet * (1. - gMt); gRg = mix(gRg, gRg * .42 + .02, uWet * (up > .7 ? 1. : .7)); }
          diffuseColor.rgb = c; }`],
      ...PBR, ['#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif (gHt != 0.) normal = bumped(normal, gHt);'],
      ['#include <emissivemap_fragment>', '#include <emissivemap_fragment>\nif (vColor.r > 19.) { float lamp = floor(vColor.r - 19.5), u = mod(uTime + vColor.g * 100. - vColor.b * 13. + 26., 26.), st = u < 9. ? 2. : u < 11. ? 1. : 0.; diffuseColor.rgb = vec3(.015); totalEmissiveRadiance = (lamp == 0. ? vec3(1., .05, .03) : lamp == 1. ? vec3(1., .55, .04) : vec3(.05, 1., .45)) * (st == lamp ? 3.2 : .05); } else if (vColor.r > 1.) totalEmissiveRadiance += vColor.rgb * (vColor.r > 2. ? .5 : 2.2 * uNight);']]);
  };
  return m;
}
