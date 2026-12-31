// What weather leaves on things: rings that drops make on puddles, and snow. Shared by ground, roads, houses and trees.
export const WET = `
  uniform float uPud, uRainy, uSnowy;
  // height of the little waves on standing water: every drop sends out one ring, three sizes at once, then calms down
  float rings(vec2 p, float t) {
    float h = 0.; for (int k = 0; k < 3; k++) { vec2 q = p * (2.7 + float(k) * 2.1) + float(k) * vec2(3.7, 9.2), c = floor(q); float s0 = fract(sin(dot(c, vec2(127.1, 311.7))) * 43758.5453), a = t * (1.15 + s0 * .8) + s0 * 7., u = fract(a), n = floor(a); vec2 r = fract(sin(vec2(dot(c + n * .37, vec2(269.5, 183.3)), dot(c - n * .53, vec2(419.2, 371.9)))) * 43758.5453);
      float d = length(q - c - .5 - (r - .5) * .55), R = u * .46; h += sin((d - R) * 58.) * exp(-abs(d - R) * 26.) * (1. - u) * (1. - u) * step(r.x * .9, uRainy) * smoothstep(.5, .4, d); } return h; }
  vec3 snowCol(float n) { return vec3(.80, .85, .92) * (.84 + .24 * n); }
`;
