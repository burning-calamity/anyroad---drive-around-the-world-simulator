// Animals, bells and water, worked out number by number: each function gives one sound as samples between -1 and 1.
// They are made when first needed and kept. R: samples a second, T: turns in radians
const T = Math.PI * 2, R = 24000, noise = () => Math.random() * 2 - 1;
const make = (len, f) => { const a = new Float32Array(Math.round(len * R)); f(a); let m = 1e-6; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i])); for (let i = 0; i < a.length; i++) a[i] *= .9 / m; const e = Math.min(240, a.length >> 2); for (let i = 0; i < e; i++) { a[i] *= i / e; a[a.length - 1 - i] *= i / e; } return a; };
// a whistle whose pitch follows f(0..1) and whose loudness follows g(0..1), added from time t on; h: overtones
const whistle = (a, t, len, f, g, vol = 1, h = [1]) => { const n = Math.round(len * R), o = Math.round(t * R); let p = 0; for (let i = 0; i < n && o + i < a.length; i++) { const u = i / n; p += T * f(u) / R; let v = 0; for (let k = 0; k < h.length; k++) v += h[k] * Math.sin(p * (k + 1)); a[o + i] += v * g(u) * vol; } };
const hump = u => Math.sin(Math.PI * u) ** 2, fall = u => Math.min(1, u * 30) * (1 - u) ** 2, lerp = (a, b, u) => a + (b - a) * u;
// a ring of partials that die away one by one, as a bell does: [pitch, strength, seconds]
const strike = (a, t, list, vol = 1) => { const o = Math.round(t * R); for (const [f, v, d] of list) for (let i = 0; o + i < a.length; i++) { const s = i / R; if (s > d * 5) break; a[o + i] += Math.sin(T * f * s) * v * vol * Math.exp(-s / d) * Math.min(1, s * 400); } };
const soft = (a, k) => { let y = 0; for (let i = 0; i < a.length; i++) a[i] = y += (a[i] - y) * k; }, sharp = (a, k) => { let y = 0; for (let i = 0; i < a.length; i++) { y += (a[i] - y) * k; a[i] -= y; } };
const bellOf = f => [[f * .5, .5, 2.6], [f, .8, 1.9], [f * 1.19, .55, 1.5], [f * 1.5, .35, 1.1], [f * 2, .7, 1.0], [f * 2.52, .25, .6], [f * 3.01, .3, .45], [f * 4.17, .2, .25]];

export const RATE = R, VOICES = {
  // ---- birds
  robin: () => make(1.9, a => { let t = .02; for (let k = 0; k < 7; k++) { const f0 = 2600 + Math.random() * 2600, f1 = f0 * (.7 + Math.random() * .7), l = .07 + Math.random() * .16, w = 20 + Math.random() * 40; whistle(a, t, l, u => lerp(f0, f1, u) + Math.sin(u * w) * 180, hump, .6 + Math.random() * .4); t += l + .03 + Math.random() * .1; } }),
  tit: () => make(1.3, a => { for (let k = 0; k < 4; k++) { whistle(a, k * .3, .10, () => 5200, hump, .9); whistle(a, k * .3 + .13, .13, () => 3900, hump, 1); } }),
  sparrow: () => make(.9, a => { for (let k = 0; k < 3; k++) { const f = 3300 + Math.random() * 900; whistle(a, k * .28 + Math.random() * .05, .09, u => f * (1 + .35 * Math.sin(u * 5)), hump, .7 + Math.random() * .3, [1, .3]); } }),
  blackbird: () => make(2.3, a => { let t = 0; for (let k = 0; k < 5; k++) { const f0 = 1700 + Math.random() * 900, f1 = 1700 + Math.random() * 1100, l = .18 + Math.random() * .2; whistle(a, t, l, u => lerp(f0, f1, u * u) + Math.sin(u * 18) * 25, hump, .9); t += l + .06; } whistle(a, t, .2, u => 5200 + Math.sin(u * 90) * 900, hump, .3); }),
  cuckoo: () => make(3.1, a => { for (let k = 0; k < 2; k++) { whistle(a, k * 1.5, .22, () => 660, hump, 1, [1, .12]); whistle(a, k * 1.5 + .42, .34, () => 525, hump, .9, [1, .12]); } }),
  dove: () => make(2.4, a => { for (const [t, l, v] of [[0, .3, .6], [.42, .62, 1], [1.2, .3, .7], [1.62, .3, .7]]) whistle(a, t, l, u => 430 + 60 * Math.sin(u * 3.1), hump, v, [1, .2, .05]); }),
  crow: () => make(1.7, a => { for (let k = 0; k < 3; k++) { const o = k * .52, f = 520 - k * 10; whistle(a, o, .32, u => f * (1 + .10 * Math.sin(u * 3.1)) + noise() * 60, u => hump(u) ** .6, .8, [.4, .7, .9, .7, .5, .35, .25, .15]); } }),
  woodpecker: () => make(1.1, a => { for (let k = 0; k < 16; k++) { const o = Math.round((k * .055 + k * k * .0006) * R), v = Math.sin((k + 1) / 17 * Math.PI) * .8 + .2; for (let i = 0; i < 700 && o + i < a.length; i++) a[o + i] += (noise() * .5 + Math.sin(T * 950 * i / R)) * v * Math.exp(-i / 110); } }),
  owl: () => make(3.4, a => { whistle(a, 0, .5, u => 390 - 20 * u, hump, .8, [1, .1]); for (const [t, l] of [[1.1, .16], [1.35, .16], [1.62, 1.1]]) whistle(a, t, l, u => 400 - 35 * u + Math.sin(u * 60) * 9, hump, 1, [1, .1]); }),
  parrot: () => make(1.4, a => { for (let k = 0; k < 3; k++) { const f = 1500 + Math.random() * 700; whistle(a, k * .42, .3, u => f * (1 + .4 * Math.sin(u * 6)) + noise() * 160, hump, .9, [.6, .8, .5, .4, .2]); } }),
  gull: () => make(2.2, a => { for (const [t, l, v] of [[0, .55, 1], [.62, .34, .8], [1.02, .28, .7], [1.36, .26, .55], [1.68, .24, .4]]) whistle(a, t, l, u => 1050 + 520 * Math.sin(Math.min(1, u * 1.4) * 2.6) + noise() * 24, u => hump(u) ** .7, v, [.7, .8, .6, .35, .2, .1]); }),
  duck: () => make(1.3, a => { for (let k = 0; k < 4; k++) { whistle(a, k * .27, .19, u => 235 - 40 * u, u => hump(u) ** .5, 1 - k * .18, [.2, .5, .9, 1, .8, .6, .7, .5, .3, .3, .2]); } }),
  swan: () => make(1.0, a => whistle(a, 0, .8, u => 330 + 130 * Math.sin(u * 3), hump, 1, [.6, 1, .7, .4, .3])),
  // ---- other animals
  dog: () => make(1.1, a => { for (const t of [0, .42]) whistle(a, t, .2, u => 420 + 260 * Math.sin(u * 2.6) + noise() * 40, u => hump(u) ** .5, 1, [.7, 1, .8, .5, .35, .2]); soft(a, .5); }),
  frog: () => make(1.0, a => { for (let k = 0; k < 2; k++) { const o = k * .45; whistle(a, o, .3, () => 560, u => hump(u) * (.5 + .5 * Math.sin(u * 95)), 1, [.8, 1, .5, .6, .3]); } }),
  peeper: () => make(.5, a => whistle(a, 0, .16, u => 2500 + 500 * u, hump, 1)),
  crickets: () => make(3, a => { for (let q = 0; q < 6; q++) { const f = 3900 + q * 170 + Math.random() * 90, v = .3 + Math.random() * .7, p = .42 + Math.random() * .22, s = Math.random(); for (let t = s * p; t < 2.9; t += p) for (let k = 0; k < 3; k++) whistle(a, t + k * .042, .03, () => f, hump, v); } }),
  cicadas: () => make(4, a => { for (let q = 0; q < 3; q++) { const f = 4300 + q * 700, s = Math.random() * 6; let p = 0; for (let i = 0; i < a.length; i++) { const t = i / R, sw = .55 + .45 * Math.sin(T * (q ? 1.5 : .5) * t + s); p += T * f / R; a[i] += Math.sin(p + Math.sin(T * 130 * t) * 2.2) * sw * (.6 + .4 * Math.sin(T * 65 * t)) * .5; } } }),
  dolphin: () => make(1.0, a => { whistle(a, 0, .5, u => 5200 + 3600 * Math.sin(u * 5.5), hump, .7); for (let k = 0; k < 16; k++) { const o = Math.round((.5 + k * .022) * R); for (let i = 0; i < 90 && o + i < a.length; i++) a[o + i] += noise() * Math.exp(-i / 22) * .8; } }),
  // ---- water
  blow: () => make(2.2, a => { for (let i = 0; i < a.length; i++) { const u = i / a.length; a[i] = noise() * Math.min(1, u * 14) * (1 - u) ** 2.4; } soft(a, .35); sharp(a, .03); }),
  plop: () => make(.35, a => { whistle(a, 0, .11, u => 420 + 900 * u * u, hump, 1); whistle(a, .10, .08, u => 700 + 900 * u, hump, .5); for (let i = 0; i < a.length; i++) a[i] += noise() * .12 * Math.exp(-i / 1400); }),
  slap: () => make(.5, a => { for (let i = 0; i < a.length; i++) a[i] = noise() * Math.exp(-i / 1500) + Math.sin(T * 78 * i / R) * 1.4 * Math.exp(-i / 1900); soft(a, .22); }),
  lap: () => make(1.1, a => { for (let i = 0; i < a.length; i++) { const u = i / a.length; a[i] = noise() * hump(Math.min(1, u * 1.2)) * (.6 + .4 * Math.sin(u * 40)); } soft(a, .16); sharp(a, .02); }),
  breaker: () => make(5.5, a => { for (let i = 0; i < a.length; i++) { const u = i / a.length; a[i] = noise() * (u < .28 ? (u / .28) ** 2.2 : Math.exp(-(u - .28) * 4.6)); } let y = 0, z = 0; for (let i = 0; i < a.length; i++) { const u = i / a.length, k = .05 + .30 * Math.exp(-(((u - .33) / .16) ** 2)); y += (a[i] - y) * k; z += (y - z) * .5; a[i] = z; } }),
  // ---- bells and the like
  church: () => make(6.5, a => strike(a, 0, bellOf(392))), minster: () => make(8, a => strike(a, 0, bellOf(233))),
  temple: () => make(9, a => { strike(a, 0, [[98, 1, 3.4], [99.1, .8, 3.4], [196, .5, 2.0], [262, .5, 1.6], [361, .3, .9], [520, .2, .4]]); for (let i = 0; i < 900; i++) a[i] += noise() * .3 * Math.exp(-i / 200); }),
  buoy: () => make(3, a => { strike(a, 0, bellOf(720), .8); strike(a, .9, bellOf(735), .4); }),
  crossing: () => make(1.3, a => { for (let k = 0; k < 2; k++) strike(a, k * .65, k ? [[660, 1, .22], [990, .5, .15], [1330, .4, .1], [2010, .3, .06]] : [[740, 1, .22], [1110, .5, .15], [1490, .4, .1], [2230, .3, .06]]); }), // the two notes of a crossing in Japan
  gong: () => make(.75, a => strike(a, 0, [[880, 1, .25], [1320, .7, .2], [2210, .6, .14], [3550, .4, .08]])), // and the one bell elsewhere
  jingle: () => make(3.4, a => { [784, 988, 1175, 1319, 1175, 988, 1175, 1568].forEach((f, i) => strike(a, i * .36, [[f, 1, .5], [f * 2, .35, .3], [f * 3, .12, .15]], .8)); }),
  // ---- machines
  doors: () => make(1.1, a => { for (let i = 0; i < a.length; i++) { const u = i / a.length; a[i] = noise() * (u < .55 ? .5 * hump(u / .55) : .1 * (1 - u)) + (u > .62 && u < .70 ? Math.sin(T * 62 * i / R) * 1.4 * hump((u - .62) / .08) : 0); } sharp(a, .12); }),
  valve: () => make(.5, a => { for (let i = 0; i < a.length; i++) { const u = i / a.length; a[i] = noise() * Math.min(1, u * 30) * Math.exp(-u * 6) * (.7 + .3 * Math.sin(u * 160)); } sharp(a, .25); }), // a turbocharger letting go
  clunk: () => make(.16, a => { for (let i = 0; i < a.length; i++) a[i] = Math.sin(T * 120 * i / R) * Math.exp(-i / 420) + noise() * .5 * Math.exp(-i / 120); }),
  tick: () => make(.05, a => { for (let i = 0; i < a.length; i++) a[i] = (noise() * .6 + Math.sin(T * 1900 * i / R)) * Math.exp(-i / 60); }),
  tock: () => make(.05, a => { for (let i = 0; i < a.length; i++) a[i] = (noise() * .6 + Math.sin(T * 1350 * i / R)) * Math.exp(-i / 60); }),
  squeal: () => make(2.6, a => { for (const [f, v] of [[2380, 1], [2412, .7], [3610, .35], [4790, .2]]) whistle(a, 0, 2.5, u => f * (1 - .02 * u) + Math.sin(u * 60) * 6, u => Math.min(1, u * 5) * (1 - u) ** .5, v); }), // brakes of a train
  siren: () => make(5.2, a => whistle(a, 0, 5.2, u => (u * 8 | 0) % 2 ? 435 : 580, u => hump(u) ** .4, 1, [1, .35, .3, .12])), wail: () => make(6, a => whistle(a, 0, 6, u => 900 - 420 * Math.cos(u * T * 2), u => hump(u) ** .4, 1, [1, .3, .25, .1])),
  hoot: () => make(.45, a => { whistle(a, 0, .4, () => 415, u => hump(u) ** .25, 1, [.6, .8, .6, .4, .3, .2]); whistle(a, 0, .4, () => 523, u => hump(u) ** .25, .8, [.6, .8, .6, .4, .3, .2]); }),
};
