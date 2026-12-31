// The weather. Every kind of it is one row of numbers, and sky, clouds, rain, sea, roads and grip all read the same row, so
// a change of weather is nothing but a slow blend from one row to the next. The wind belongs to it too.
// grey: how dull the sky, sun: how much of the sun comes through, haze: dust and damp high up, mist and mistH: mist near the
// ground per metre and how high it reaches, wet: how wet the roads, pud: how full the puddles, shade: how strong the
// clouds' shadows, up/thick/cover/solid: the layer of cloud, far: how far one sees, in metres, rain and snow: how much is
// falling, wind: metres a second, lie: snow lying on the ground, bolt: lightning strokes a minute, slick: lost grip, dust: sand in the air
const KEYS = ['grey', 'sun', 'haze', 'mist', 'mistH', 'wet', 'pud', 'shade', 'up', 'thick', 'cover', 'solid', 'far', 'rain', 'snow', 'wind', 'lie', 'bolt', 'slick', 'dust'];
const row = (...v) => Object.fromEntries(KEYS.map((k, i) => [k, v[i]]));
export const WEATHER = {
  clear: row(0, 1, 3, 2e-5, 300, 0, 0, .92, 2300, 420, .19, .9, 32000, 0, 0, 3, 0, 0, 0, 0),
  fair: row(0, 1, 4.5, 3.2e-5, 300, 0, 0, .92, 1500, 760, .46, 1, 26000, 0, 0, 6.5, 0, 0, 0, 0),
  cloudy: row(.42, .82, 6.5, 6e-5, 320, 0, 0, .9, 1150, 900, .68, 1, 18000, 0, 0, 8, 0, 0, 0, 0),
  overcast: row(.82, .5, 8, 1.0e-4, 360, 0, 0, .7, 850, 820, 1.02, .85, 11000, 0, 0, 7, 0, 0, 0, 0),
  hazy: row(.12, .8, 26, 1.5e-4, 900, 0, 0, .7, 2100, 420, .22, .6, 9000, 0, 0, 2.5, 0, 0, 0, .10),
  drizzle: row(.88, .42, 10, 2.4e-4, 460, .6, .3, .7, 680, 900, 1.05, .85, 5200, .22, 0, 5, 0, 0, .5, 0),
  rain: row(.9, .4, 11, 2.6e-4, 520, 1, .62, .8, 780, 1100, 1.05, .8, 4200, .7, 0, 10, 0, 0, .9, 0),
  heavy: row(.96, .3, 12, 5.0e-4, 620, 1, 1, .8, 650, 1500, 1.16, 1, 2400, 1.25, 0, 15, 0, 0, 1.05, 0),
  storm: row(1, .24, 12, 4.2e-4, 640, 1, 1, .85, 700, 2500, 1.12, 1.15, 2900, 1.5, 0, 21, 0, 8, 1.1, 0),
  fog: row(.85, .42, 8, 1 / 300, 150, .35, 0, 0, 1000, 800, 0, .8, 420, 0, 0, 1.5, 0, 0, .3, 0),
  snow: row(.8, .55, 8, 3.2e-4, 520, .12, 0, .7, 700, 900, 1.05, .8, 3600, 0, .65, 4, .92, 0, 2.0, 0),
  blizzard: row(.95, .4, 9, 1 / 260, 420, .1, 0, .6, 500, 1300, 1.12, 1, 380, 0, 1.6, 20, 1, 0, 2.3, 0),
  winter: row(0, 1, 3, 2.6e-5, 260, .1, 0, .92, 1900, 520, .3, .9, 30000, 0, 0, 3, 1, 0, 1.9, 0),
  dust: row(.55, .7, 22, 1 / 240, 1200, 0, 0, .5, 2300, 420, .1, .6, 700, 0, 0, 19, 0, 0, .25, 1),
};
// What may follow what, when the weather is left to itself
const NEXT = { clear: 'fair fair hazy', hazy: 'clear fair', fair: 'clear cloudy cloudy', cloudy: 'fair overcast drizzle', overcast: 'cloudy drizzle rain', drizzle: 'overcast rain cloudy', rain: 'heavy drizzle overcast', heavy: 'storm rain', storm: 'heavy rain', fog: 'overcast fair', snow: 'blizzard overcast winter', blizzard: 'snow', winter: 'clear snow', dust: 'hazy' };
const COLD = { drizzle: 'snow', rain: 'snow', heavy: 'blizzard', storm: 'blizzard', fair: 'winter' }, lerp = (a, b, k) => a + (b - a) * k, calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
export const WIND = { calm: .8, breeze: 7, windy: 15, gale: 27 };

export class Weather {
  constructor() { this.now = { ...WEATHER.fair }; this.kind = 'fair'; this.to = null; this.from = null; this.k = 1; this.auto = false; this.stay = 0; this.gust = 'auto'; this.pace = 1; this.t = 0; this.tick = 0; this.vx = 6; this.vz = 2; this.speed = 6.5; this.flash = 0; this.strike = null; this.next = 6; this.cold = false; }
  // kind: a row of the table, or 'auto' for weather that changes by itself
  set(kind) { this.auto = kind === 'auto'; if (this.auto) { this.stay = 25; if (this.k >= 1) return; } else { if (!WEATHER[kind]) kind = 'fair'; Object.assign(this.now, WEATHER[kind]); this.kind = kind; this.k = 1; this.to = null; this.speed = WIND[this.gust] ?? this.now.wind; } }
  // true: the numbers have moved enough for sky and light to be worked out again
  update(dt) {
    this.t += dt; const N = this.now; let stir = false;
    if (this.auto && this.k >= 1 && (this.stay -= dt) <= 0) { const l = NEXT[this.kind].split(' '); let to = l[Math.random() * l.length | 0]; if (this.cold && COLD[to]) to = COLD[to]; if (!this.cold && this.kind === 'snow' && to === 'winter') to = 'cloudy'; this.from = { ...N }; this.to = to; this.k = 0; }
    if (this.k < 1) { this.k = Math.min(1, this.k + dt / 45); const k = this.k * this.k * (3 - 2 * this.k), B = WEATHER[this.to]; for (const q of KEYS) N[q] = q === 'mist' || q === 'far' ? Math.exp(lerp(Math.log(this.from[q]), Math.log(B[q]), k)) : lerp(this.from[q], B[q], q === 'rain' || q === 'snow' ? Math.max(0, k * 1.6 - .6) + (this.from[q] > B[q] ? Math.min(1, k * 1.6) - Math.max(0, k * 1.6 - .6) : 0) : q === 'pud' && this.from[q] > B[q] ? Math.max(0, k * 2 - 1) : k); if (this.k >= 1) { this.kind = this.to; this.to = null; this.stay = 80 + Math.random() * 120; } if ((this.tick -= dt) <= 0 || this.k >= 1) { this.tick = 1; stir = true; } }
    // the wind: a steady part, gusts on top, and it turns a little
    const v = WIND[this.gust] ?? N.wind, g = 1 + (Math.sin(this.t * .37) * .5 + Math.sin(this.t * .91 + 2) * .3 + Math.sin(this.t * 2.3 + 1) * .2) * Math.min(.45, .12 + v * .016), a = .33 + Math.sin(this.t * .021) * .35; this.speed = v; this.vx = Math.cos(a) * v * g; this.vz = Math.sin(a) * v * g;
    // lightning: two or three flickers, a stroke somewhere about, and thunder when the sound has arrived
    this.strike = null; if (N.bolt > .05 && (this.next -= dt) <= 0) { this.next = 60 / N.bolt * (.35 + Math.random() * 1.3); const b = Math.random() * 6.283, d = 900 + Math.random() ** 1.4 * 7500; this.strike = { x: Math.cos(b) * d, z: Math.sin(b) * d, d, seed: Math.random() * 1e4, open: Math.random() < .62 }; this.fl = { t: 0, k: Math.min(1, 2600 / (d + 900)), n: 1 + Math.random() * 2.6 | 0, s: this.strike }; }
    if (this.fl) { const f = this.fl; f.t += dt; const p = f.t * 1000; let e = 0; if (calm) e = .35 * Math.sin(Math.min(1, p / 500) * 3.14); else for (let i = 0; i <= f.n; i++) { const q = p - i * (70 + i * 45); if (q > 0) e = Math.max(e, Math.exp(-q / 55) * (1 - i * .22)); } this.flash = e * f.k; if (p > 800) { this.fl = null; this.flash = 0; } } return stir;
  }
  // where the clouds drift to, metres a second: high up it always blows a good deal harder
  get drift() { const v = Math.hypot(this.vx, this.vz) || 1, s = (11 + this.speed * 1.5) * this.pace; return [this.vx / v * s, this.vz / v * s]; }
}
