// The skin of machines: riveted plates with gaps between them, paint worn down to bare metal along the edges, soot where
// the exhaust blows. Each comes with its own roughness, its own share of metal and its own bumps, all worked out in the
// shader from where a point lies on the machine, so it stays sharp at any distance.
export const SKIN = `
  varying vec3 vPo, vNo; varying vec4 vSk; float gRg, gMt, gHt;
  float hn(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3. - 2. * f); return mix(mix(hn(i), hn(i + vec2(1., 0.)), f.x), mix(hn(i + vec2(0., 1.)), hn(i + 1.), f.x), f.y); }
  float slit(float d, float w, float a) { return clamp((w * .5 + a * .5 - d) / a, 0., 1.) * min(1., w / a); }
  // q: place on the skin in metres; P, Q: length and width of a plate. Returns gap, rivets, and a number for the plate
  vec3 plates(vec2 q, float P, float Q, float s) {
    vec2 a = fwidth(q) + 1e-5; float r = floor(q.x / P), fx = q.x - r * P, dx = min(fx, P - fx), y = q.y + hn(vec2(r, 3.7)) * Q, c = floor(y / Q), fy = y - c * Q, dy = min(fy, Q - fy), g = max(slit(dx, .011 * s, a.x), slit(dy, .011 * s, a.y));
    float sp = .088 * s, rr = .0125 * s, row = .042 * s, m = max(a.x, a.y), vis = smoothstep(rr * 2.4, rr * .9, m); float v = 0.; if (vis > 0.) { vec2 u = vec2(dx - row, mod(q.y, sp) - sp * .5), w = vec2(mod(q.x, sp) - sp * .5, dy - row); float d = min(dot(u, u), dot(w, w)); v = clamp(1. - d / (rr * rr), 0., 1.) * vis; } return vec3(g, v, hn(vec2(r, c) + .5)); }
  vec3 bumped(vec3 n, float h) { vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition), r1 = cross(py, n), r2 = cross(n, px); float det = dot(px, r1); return normalize(abs(det) * n - sign(det) * (dFdx(h) * r1 + dFdy(h) * r2)); }`;
export const SKIN_V = ['varying vec3 vPo, vNo; varying vec4 vSk;', 'vPo = position; vNo = normal;'];
// the places in three's own shader where the numbers above take effect
export const skinned = f => { f('#include <roughnessmap_fragment>', 'float roughnessFactor = gRg;'); f('#include <metalnessmap_fragment>', 'float metalnessFactor = gMt;'); f('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = bumped(normal, gHt);'); };
