import * as THREE from 'three';
import { mergeGeometries } from '../vendor/BufferGeometryUtils.js';
// Trees are a trunk plus cards of painted foliage. Every card is shaded as if it sat on a round crown, so the
// light wraps round the tree; the painted edges give a leafy outline. uv.x > 1 marks bark, which needs no painting.
const rnd = s => () => { s = Math.sin(s * 127.1 + 311.7) * 43758.5453; s -= Math.floor(s); return s; };
function foliage() { // left half: broad leaves, right half: needles
  const N = 512, c = document.createElement('canvas'); c.width = N * 2; c.height = N; const g = c.getContext('2d'), r = rnd(.37);
  const leaf = (x, y, a, l, w, col) => { g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = col; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(l * .45, -w, l, 0); g.quadraticCurveTo(l * .45, w, 0, 0); g.fill(); g.restore(); };
  for (let i = 0; i < 620; i++) { const a = r() * 6.283, d = Math.sqrt(r()) * N * .41, k = i / 620, v = 95 + k * 110 + r() * 40; leaf(N / 2 + Math.cos(a) * d, N / 2 + Math.sin(a) * d * .94, r() * 6.283, 26 + r() * 26, 7 + r() * 7, `rgb(${v * .93 | 0},${v | 0},${v * .82 | 0})`); }
  for (let b = 0; b < 30; b++) { const y = N * (.06 + .88 * b / 30), w = N * (.1 + .36 * (b / 30)) * (.8 + r() * .35); for (const s of [-1, 1]) for (let i = 0; i < 34; i++) { const t = i / 34, v = 80 + r() * 100 + t * 40, x = N * 1.5 + s * w * t, yy = y + t * t * 26; leaf(x, yy, (s > 0 ? .5 : Math.PI - .5) + (r() - .5) * 1.7, 15 + r() * 15, 2.4, `rgb(${v * .9 | 0},${v | 0},${v * .9 | 0})`); } }
  const im = g.getImageData(0, 0, N * 2, N).data, d = new Uint8Array(N * N * 8); for (let y = 0; y < N; y++) for (let x = 0; x < N * 2; x++) { const o = (y * N * 2 + x) * 4, q = ((N - 1 - y) * N * 2 + x) * 4, a = im[o + 3]; d[q + 3] = a; for (let k = 0; k < 3; k++) d[q + k] = a > 20 ? im[o + k] : [138, 150, 124][k]; } // leaf colour behind the cut-outs, so edges do not go dark
  const t = new THREE.DataTexture(d, N * 2, N); t.needsUpdate = true; t.magFilter = THREE.LinearFilter; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; return t;
}
export function treeMaterial(env) {
  const m = new THREE.MeshLambertMaterial({ map: foliage(), vertexColors: true, side: THREE.DoubleSide, alphaTest: .4, alphaToCoverage: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor }); // the blending only keeps count of what is covered: behind a leaf there is ground, not sky
  m.onBeforeCompile = sh => { sh.uniforms.uTime = env.uTime; sh.uniforms.uSun = env.uSun; sh.uniforms.uSunCol = env.uSunCol; sh.uniforms.uClip = env.uClip;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime; varying vec3 vTW; varying float vBark;').replace('#include <begin_vertex>', `#include <begin_vertex>
      vBark = step(1.5, uv.x); vec3 org = (modelMatrix * instanceMatrix * vec4(0., 0., 0., 1.)).xyz; float sw = smoothstep(1., 8., position.y); transformed.x += sin(uTime * 1.3 + org.x * .31 + position.y * .5) * .09 * sw; transformed.z += cos(uTime * 1.1 + org.z * .27 + position.x * .6) * .07 * sw; vTW = (modelMatrix * instanceMatrix * vec4(transformed, 1.)).xyz;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vTW; varying float vBark; uniform vec3 uSun, uSunCol; uniform float uClip;').replace('#include <map_fragment>', `{ float cd = length(vTW - cameraPosition) / uClip; if (cd < 1. && fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(.0671, .00584)))) > smoothstep(.72, 1., cd)) discard; }
if (vBark < .5) { vec4 tx = texture2D(map, vMapUv); diffuseColor.rgb = clamp(diffuseColor.rgb, 0., 1.) * tx.rgb * 1.55; float lod = length(fwidth(vMapUv)) * 512.; diffuseColor.a *= clamp(tx.a * (1. + lod * .14), 0., 1.); }`)
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);') // cards are lit by the crown they belong to, from either side
      .replace('#include <opaque_fragment>', 'if (vBark < .5) outgoingLight += diffuseColor.rgb * uSunCol * gLit.x * 1.5 * pow(max(dot(normalize(vTW - cameraPosition), uSun), 0.), 5.);\n#include <opaque_fragment>'); };
  return m;
}
export function treeDepth(m) { return new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: m.map, alphaTest: .4, side: THREE.DoubleSide }); }

const finish = (pos, nor, uv, col) => { const g = new THREE.BufferGeometry(); for (const [k, a, n] of [['position', pos, 3], ['normal', nor, 3], ['uv', uv, 2], ['color', col, 3]]) g.setAttribute(k, new THREE.Float32BufferAttribute(a, n)); return g; };
function trunk(r, h, sides, lo = '#4a3a2a', hi = '#6a563f', bend = 0) { const g = new THREE.CylinderGeometry(r * .6, r, h, sides, 1, true).translate(0, h / 2, 0).toNonIndexed(), p = g.attributes.position, a = new THREE.Color(lo), b = new THREE.Color(hi), t = new THREE.Color(), c = [], uv = []; for (let i = 0; i < p.count; i++) { const y = p.getY(i) / h; p.setX(i, p.getX(i) + bend * y * y); t.lerpColors(a, b, y); c.push(t.r, t.g, t.b); uv.push(2, 0); } g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); return g; }
// cards: [centre, right, up, crown centre, shade]; half = 0 broadleaf, 1 needles
function cards(list, half, lo, hi, y0, y1) {
  const pos = [], nor = [], uv = [], col = [], A = new THREE.Color(lo), B = new THREE.Color(hi), t = new THREE.Color();
  for (const [c, r, u, k, sh = 1] of list) for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) { const p = [0, 1, 2].map(n => c[n] + r[n] * i + u[n] * j), d = p.map((v, n) => v - k[n]); d[1] += .35; const l = Math.hypot(...d) || 1; pos.push(...p); nor.push(d[0] / l, d[1] / l, d[2] / l); uv.push((half + (i + 1) / 2) / 2, (j + 1) / 2); t.lerpColors(A, B, Math.max(0, Math.min(1, (p[1] - y0) / (y1 - y0)))).multiplyScalar(sh); col.push(t.r, t.g, t.b); }
  return finish(pos, nor, uv, col);
}
function crown(n, seed, R, Y, squash, size, half, cols) { const r = rnd(seed), out = []; for (let i = 0; i < n; i++) { const y = 1 - 2 * (i + .5) / n, a = i * 2.39996 + r(), q = Math.sqrt(1 - y * y), k = .62 + r() * .22, c = [Math.cos(a) * q * R * k, Y + y * R * squash * k, Math.sin(a) * q * R * k], b = r() * 6.283, e = (r() - .5) * 1.5, s = size * (.8 + r() * .4); out.push([c, [Math.cos(b) * s, Math.sin(e) * s * .3, Math.sin(b) * s], [-Math.sin(b) * Math.sin(e) * s, Math.cos(e) * s, Math.cos(b) * Math.sin(e) * s], [0, Y - R * .2, 0], .72 + .4 * (y + 1) / 2 + r() * .08]); } return cards(out, half, ...cols, Y - R, Y + R); }
function pine(n, w, seed) { const out = [], r = rnd(seed); for (let i = 0; i < n; i++) { const a = i / n * Math.PI + r() * .2; out.push([[0, 5, 0], [Math.cos(a) * w, 0, Math.sin(a) * w], [0, 4.2, 0], [0, 3, 0], .82 + r() * .3]); } return out; }
export function treeGeometry() { // [type][lod]: 0 broadleaf, 1 conifer, 2 palm
  const L = ['#38511f', '#86a14a'], K = ['#21382a', '#4a6b45'];
  const tiers = (n, m, s) => { const out = [], r = rnd(s); for (let k = 0; k < n; k++) { const y = 1.7 + k * (6.4 / n), w = 2.3 * (1 - k / n) + .35; for (let i = 0; i < m; i++) { const a = i / m * 6.283 + k * 1.1 + r() * .3, dx = Math.cos(a), dz = Math.sin(a); out.push([[dx * w * .52, y, dz * w * .52], [-dz * w * .72, 0, dx * w * .72], [-dx * w * .62, .62 * w * .62, -dz * w * .62], [0, y - 1, 0], .72 + .35 * k / n]); } } return out; };
  const palm = (n, w) => { const pos = [], nor = [], uv = [], col = [], a = new THREE.Color('#4d6b2a'), b = new THREE.Color('#8fae52'), t = new THREE.Color(), top = 7.1; for (let f = 0; f < n; f++) { const an = f * 2.39996, dx = Math.cos(an), dz = Math.sin(an), lift = .9 - (f % 3) * .5; let p = null; for (let k = 0; k <= 5; k++) { const v = k / 5, h = top + lift * v * 1.6 - (2.2 + (f % 3) * .5) * v * v, w2 = w * Math.sin(Math.min(1, v * 1.15 + .12) * Math.PI) ** .7, x = dx * v * 3.3, z = dz * v * 3.3, q = [[x - dz * w2, h - w2 * .55, z + dx * w2], [x, h, z], [x + dz * w2, h - w2 * .55, z - dx * w2]]; if (p) for (const [i, j] of [[0, 1], [1, 2]]) for (const u of [p[i], p[j], q[j], p[i], q[j], q[i]]) { pos.push(...u); nor.push(dx * .3, .95, dz * .3); uv.push(2, 0); t.lerpColors(a, b, Math.random()); col.push(t.r, t.g, t.b); } p = q; } } return finish(pos, nor, uv, col); };
  const plain = g => { g.deleteAttribute('uv2'); return g.index ? g.toNonIndexed() : g; }, join = l => mergeGeometries(l.map(plain));
  return [
    [join([trunk(.24, 3.6, 7), trunk(.12, 5.2, 5, '#4a3a2a', '#6a563f', .7), crown(34, .21, 2.9, 5.2, .86, 1.45, 0, L)]), join([trunk(.22, 3.2, 3), crown(11, .53, 2.7, 5.1, .86, 2.0, 0, L)])],
    [join([trunk(.2, 7.5, 6, '#3d3026', '#4d3d30'), cards([...tiers(7, 6, .4), ...pine(2, 1.9, .2)], 1, ...K, 1, 9)]), join([trunk(.2, 2, 3), cards(pine(3, 2.4, .7), 1, ...K, 1, 9)])],
    [join([trunk(.2, 7.2, 7, '#6b5b45', '#8b7a5e', .25), palm(13, .42)]), join([trunk(.2, 7.2, 3, '#6b5b45', '#8b7a5e', .25), palm(6, .6)])],
  ];
}
