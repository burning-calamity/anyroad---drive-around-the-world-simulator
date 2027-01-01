// Which tree grows where. The types are those of trees.js: 0 broadleaf, 1 conifer, 2 palm, 3 cushion pine, 4 slim column, 5 birch,
// 6 coloured crown, 7 bamboo, 8 willow, 9 umbrella thorn, 10 gum tree, 11 cedar, 12 bush, 13 saguaro, 14 plane tree,
// 15 northern spruce, 16 olive, 17 banana, 18 jacaranda, 19 zelkova, 20 baobab, 21 maritime pine, 22 redwood, 23 mangrove, 24 larch, 25 coconut palm, 26 date palm, 27 oak,
// 28 banyan, 29 ginkgo, 30 Joshua tree, 31 aspen, 32 dragon tree, 33 flame tree, 34 monkey puzzle, 35 flowering shrub, 36 dead tree,
// 37 copper beech, 38 cedar of Lebanon, 39 horse chestnut, 40 magnolia, 41 fan palm, 42 tree fern, 43 kapok, 44 fruit tree, 45 juniper, 46 agave,
// 47 prickly pear, 48 Scots pine, 49 travellers' palm. In woods the same kind stands
// together, as it does where people planted it or one seeded the next; along streets and in parks they are mixed.
import { C } from './paint.js';

// What a field is planted with, by climate and habit: 1 wheat, 2 maize, 3 sunflowers, 4 vines, 5 lavender, 6 tulips, 7 rice, 8 tea, 9 cabbage,
// 10 rape, 11 cotton, 12 sugar cane, 13 a mown meadow with bales, 0 fallow. r: a number of the field
export function cropOf(lat, lon, reg, r, y = 100) {
  const A = Math.abs(lat), pick = l => { let s = 0; for (const [p] of l) s += p; s *= r; for (const [p, k] of l) if ((s -= p) < 0) return k; return 0; }, wine = lat > 36 && lat < 50.5 && lon > -9 && lon < 30 || lat > 35 && lat < 47 && lon < -117 && lon > -124 || lat < -29 && lat > -42, box = (a, b, c, d) => lat > a && lat < b && lon > c && lon < d;
  if (box(51.9, 53, 4.2, 5.2)) return pick([[5, 6], [2, 9], [2, 13], [1, 0]]); if (box(43.2, 44.8, 4.6, 6.8)) return pick([[4, 5], [4, 4], [1, 3], [1, 1], [1, 0]]); if (box(43, 46.5, -1.5, .8) || box(46.8, 47.6, 4.6, 5.1) || box(48.8, 49.3, 3.6, 4.3) || box(43, 44, 10.8, 11.8) || box(38.1, 38.7, -122.7, -122.2)) return pick([[7, 4], [1, 3], [1, 1], [1, 13]]);
  if (reg === 'jp') return box(34.6, 35.1, 137.8, 138.6) ? pick([[4, 8], [4, 7], [1, 9], [1, 0]]) : lat > 41.4 ? pick([[2, 1], [2, 2], [2, 5], [2, 13], [1, 9]]) : pick([[7, 7], [1.4, 9], [.5, 8], [1, 0]]); if (reg === 'cn') return lat < 31 ? pick([[6, 7], [1.5, 10], [1.2, 8], [1, 9], [.8, 12]]) : pick([[4, 1], [4, 2], [1, 9], [1, 0]]);
  if (reg === 'sea') return pick([[7, 7], [1, 12], [1, 2], [1, 9]]); if (reg === 'in') return lat < 13 && y > 700 ? pick([[5, 8], [1, 0]]) : pick([[4, 7], [3, 1], [1.5, 12], [1.5, 11], [1, 10]]); if (reg === 'us') return lat < 36.5 && lon > -103 ? pick([[3, 11], [2, 2], [2, 13], [1, 0]]) : lon > -103 && lat < 48 ? pick([[6, 2], [2, 1], [1, 3], [1, 13]]) : wine && y < 700 ? pick([[3, 4], [2, 9], [2, 13], [1, 1]]) : pick([[5, 1], [1.5, 10], [2, 13], [1, 0]]);
  if (A < 24) return pick([[3, 12], [3, 2], [1.5, 11], [1, 9], [1.5, 0]]); if (A < 36 && !wine) return pick([[3, 1], [1.5, 11], [1, 9], [2, 0]]); if (A < 47) return pick([[3, 1], [2, 2], [2, 3], [wine && y < 600 ? 2.2 : 0, 4], [1, 13], [.8, 9]]); return pick([[4, 1], [2.4, 10], [1.6, 2], [wine && y < 350 ? .7 : 0, 4], [2, 13], [.8, 9], [.5, 0]]);
}
const hash = n => { n = Math.sin(n * 127.1 + 311.7) * 43758.5453; return n - Math.floor(n); };
export function flora({ lat, lon, reg, tx, ty, S }) {
  const A = Math.abs(lat), jp = reg === 'jp', dry = lon < -102 && lon > -118.5 && lat > 24 && lat < 35.5, savanna = lon > -18 && lon < 52 && lat < 16 && lat > -30 && (A > 3 || lon > 33.5), oz = reg === 'au' && lon < 155 && lat < -10, sea = reg === 'sea' || reg === 'cn' && lat < 31, coast = y => y < 45, violet = reg !== 'jp' && (reg === 'la' || reg === 'au' || reg === 'af' || lon < -115 && lat > 32 && lat < 35) && A > 14 && A < 36, warm = reg === 'med' || reg === 'fr' && lat < 44.6 || reg === 'us' && lat < 39 && lon < -117;
  const mix = (h, list) => { for (const [p, t] of list) if ((h -= p) < 0) return t; return 0; };
  // coloured crowns: the first third of the numbers is pink, then red, then gold
  const tint = (r, pink, red) => { const a = hash(r * 77.7); return ((a < pink ? 0 : a < pink + red ? 1 : 2) + Math.min(.98, Math.max(.02, r))) / 3; };
  const redwood = lon < -119.3 && lon > -125 && lat > 35.6 && lat < 42.6, joshua = lat > 33.2 && lat < 37.6 && lon > -118.6 && lon < -112.8, aspen = lon > -121 && lon < -102 && lat > 35 && lat < 58, dragon = lat > 26 && lat < 40 && lon < -13 && lon > -32, chile = lat < -24 && lat > -46 && lon < -48 && lon > -76, desert = reg === 'me' || lat > 14 && lat < 34.5 && lon > -17 && lon < 60, monsoon = reg === 'in' || reg === 'sea' || reg === 'cn' && lat < 27 || A < 20 && lon > 65 && lon < 160, oaks = A > 35 && A < 59.5 && !jp && reg !== 'nord', larch = lat > 43.5 && lat < 48.5 && lon > 5 && lon < 17 || lat > 42 && lon > 80 && lon < 175 || jp && lat > 41.4;
  const nz = lat < -34 && lon > 165, fern = nz || lat < -37 && lon > 140 && lon < 150, rain = A < 12 && (lon < -45 && lon > -80 || lon > 8 && lon < 30 || lon > 95 && lon < 155), levant = lat > 30 && lat < 40 && lon > 24 && lon < 45, cali = lat > 31 && lat < 38.5 && lon < -115 && lon > -123, scots = A > 51 && A < 68 && lon > -8 && lon < 60, temper = A > 40 && A < 58 && !jp && reg !== 'nord';
  const bloom = r => (Math.floor(hash(r * 53.3) * 5) + Math.min(.98, Math.max(.02, r))) / 5; // five colours of flowering shrubs
  const con = y => A > 57 ? .85 : Math.max(.12, Math.min(.95, (y - (1500 - A * 18)) / 500));
  // x, z: place in the tile; y: height above the sea; k: kind of ground; wet: water close by; r, h: two numbers of this tree
  return (x, z, y, k, wet, r, h) => {
    const X = tx * S + x, Z = ty * S + z, g = hash(Math.floor((X + 40 * Math.sin(Z / 90)) / 85) * 3.7 + Math.floor((Z + 40 * Math.sin(X / 110)) / 85) * 9.1), wood = k === C.WOOD, tame = k === C.URBAN || k === C.PARK || k === C.BARE || k === C.GRASS;
    const out = (t, q = r) => [t, q];
    if (h > .9935 && wood && A > 20) return out(36); if (A < 27.5 && wet && y < 4 && k !== C.URBAN && k !== C.PARK && h < .8) return out(23);
    if (fern && (wood ? h < .30 : k === C.PARK && h < .12)) return out(42); if (rain && wood && h < .07) return out(43); if (nz && wood && h > .9) return out(1);
    if (joshua && !wood && y > 450 && y < 1900 && k !== C.PARK && k !== C.URBAN && h < .30) return out(30);
    if (dry && !wood) return out(k !== C.PARK && k !== C.URBAN ? h < .28 ? 13 : h < .42 ? 46 : h < .58 ? 47 : h < .70 && y > 900 ? 45 : 12 : mix(h, [[.30, 2], [.16, 13], [.24, 12], [.08, 4], [.22, 0]]));
    if (k === C.SCRUB && h > .22 && !savanna) return out(warm || desert ? h < .34 ? 45 : h < .44 && lat < 42 ? 47 : h < .50 && lat < 42 ? 46 : 12 : A > 30 && lat < 47 && h < .36 ? 45 : 12);
    if (cali && tame && h < .22) return out(h < .17 ? 41 : 46); if (levant && tame && h > .30 && h < .38) return out(38);
    if (savanna && !wood) return out(A < 20 || lat > 0 ? (h < .62 ? 9 : h < .8 ? 12 : k === C.URBAN && h < .9 ? 2 : h > .965 && y < 1100 ? 20 : 0) : h < .4 ? 9 : 0);
    if (violet && tame && h > .42 && h < .60) return out(18); if (tame && h > .945 && A < 58 && k !== C.BARE) return out(35, bloom(r));
    if (redwood && wood && y < 1900 && g < .62) return out(h < .42 ? 22 : h < con(y) + .3 ? 1 : 0); if (dragon && !wood && h < .12) return out(32); if (chile && wood && g < .5 && h < .75) return out(34); if (chile && tame && h < .10) return out(34);
    if (aspen && wood && y > 1500 && g > .62) return out(h < .93 ? 31 : 1); if (larch && wood && y > (lat > 48 ? 250 : jp ? 200 : 1250) && g > .52 && h < .85) return out(24);
    if (wet && A > 26 && !wood && h < .5) return out(8);
    if (oz) return out(wood ? (g < .8 || h < .5 ? 10 : 0) : h < .55 ? 10 : h < .66 && A < 30 ? 2 : h < .76 ? 12 : 0);
    if (jp) {
      if (tame && lat > 30 && h > .60 && h < .69) return out(29);
      if (wood) return out(lat > 41.5 ? (h < con(y) + .2 ? 1 : g < .3 ? 5 : 0) : y > 1500 ? (g < .3 ? 5 : 1) : g < .33 ? (h < .9 ? 11 : 0) : g < .44 && y < 280 ? (h < .92 ? 7 : 0) : g < .55 && y < 350 ? (h < .6 ? coast(y) ? 21 : 3 : 0) : h < .08 ? 11 : h < .13 ? 6 : 0, h >= .08 && h < .13 ? tint(r, .4, .45) : r);
      if (tame) { const t = mix(h, [[.24, 0], [.20, 19], [.20, 6], [.13, 3], [.05, coast(y) ? 21 : 3], [.06, 4], [.06, 12], [.06, 1]]); return out(lat < 28 && h < .5 ? 2 : t, t === 6 ? tint(r, k === C.PARK ? .62 : .45, .2) : r); }
      return out(h < .12 ? 3 : h < .2 ? 19 : 0);
    }
    if (A < 27) { if (!wood && desert) return out(h < .52 ? 26 : h < .66 ? 2 : h < .86 ? 12 : 9); if ((k === C.SAND || y < 7 && k !== C.URBAN) && !wood) return out(h < .80 ? 25 : 12); if (tame && h > .80) return out(monsoon && h > .90 ? 28 : h < .845 ? 49 : 33); if (wood) return out(sea && g < .22 ? (h < .85 ? 7 : 0) : A < 23 ? (h < .1 ? 2 : 0) : h < con(y) ? 1 : 0); return out(h < .46 ? 2 : h < .60 ? 17 : h < .66 ? 12 : sea && h < .73 ? 7 : 0); }
    if (sea && wood && g < .25 && y < 900) return out(h < .85 ? 7 : 0);
    if (desert && !wood && lon > -10) return out(h < .46 ? 26 : h < .62 ? 16 : h < .78 ? 4 : 12); if (reg === 'cn' && tame && h < .16) return out(29);
    if (warm) { if (wood) return out(h < con(y) ? 1 : g < .38 ? coast(y) && h < .7 ? 21 : 3 : g < .5 && h < .4 ? 4 : 0); if (k === C.FARM && lon > -10) return out(g < .22 ? 44 : h < .74 ? 16 : h < .84 ? 4 : h < .92 ? 3 : 0); if (tame || k === C.FARM) return out(mix(h, [[.20, 3], [.18, 4], [.10, 12], [.06, 6], [.16, lon > -10 ? 16 : 0], [.16, 14], [.14, 0]]), h >= .48 && h < .54 ? tint(r, .5, .1) : r); }
    if (wood && (A > 57 || reg === 'nord' && A > 55) && h < con(y)) return out(g < .72 ? 15 : 1);
    if (scots && wood && g > .58 && g < .80 && y < 900) return out(h < .9 ? 48 : 5);
    if (wood) return out(h < con(y) ? 1 : A > 44 && g < (A > 53 ? .42 : .2) ? (h < .97 ? 5 : 0) : h > .985 ? 6 : 0, h > .985 ? tint(r, 0, .35) : r);
    if (k === C.FARM && oaks) return out(g < .2 ? 44 : h < .62 ? 27 : h < .8 ? 0 : 12); if (wood && oaks && g > .80 && h < .7 && h >= con(y)) return out(27);
    if (tame) { const t = mix(h, [[oaks ? .20 : .36, 0], [oaks ? .16 : 0, 27], [A < 53 && reg !== 'nord' ? .18 : 0, 14], [.11, 5], [.09, 4], [.09, 6], [temper ? .05 : 0, 37], [temper ? .07 : 0, 39], [temper ? .045 : 0, 40], [temper && k === C.PARK ? .04 : 0, 38], [.05, 12], [.08, A > 57 ? 15 : 1]]); return out(t, t === 6 ? tint(r, .35, .4) : r); }
    return out(h < con(y) ? 1 : 0);
  };
}
