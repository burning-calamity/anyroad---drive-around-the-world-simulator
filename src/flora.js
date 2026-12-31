// Which tree grows where. The types are those of trees.js: 0 broadleaf, 1 conifer, 2 palm, 3 cushion pine, 4 slim column, 5 birch,
// 6 coloured crown, 7 bamboo, 8 willow, 9 umbrella thorn, 10 gum tree, 11 cedar, 12 bush, 13 saguaro, 14 plane tree,
// 15 northern spruce, 16 olive, 17 banana, 18 jacaranda, 19 zelkova, 20 baobab, 21 maritime pine. In woods the same kind stands
// together, as it does where people planted it or one seeded the next; along streets and in parks they are mixed.
import { C } from './paint.js';

const hash = n => { n = Math.sin(n * 127.1 + 311.7) * 43758.5453; return n - Math.floor(n); };
export function flora({ lat, lon, reg, tx, ty, S }) {
  const A = Math.abs(lat), jp = reg === 'jp', dry = lon < -102 && lon > -118.5 && lat > 24 && lat < 35.5, savanna = lon > -18 && lon < 52 && lat < 16 && lat > -30 && (A > 3 || lon > 33.5), oz = reg === 'au' && lon < 155 && lat < -10, sea = reg === 'sea' || reg === 'cn' && lat < 31, coast = y => y < 45, violet = reg !== 'jp' && (reg === 'la' || reg === 'au' || reg === 'af' || lon < -115 && lat > 32 && lat < 35) && A > 14 && A < 36, warm = reg === 'med' || reg === 'fr' && lat < 44.6 || reg === 'us' && lat < 39 && lon < -117;
  const mix = (h, list) => { for (const [p, t] of list) if ((h -= p) < 0) return t; return 0; };
  // coloured crowns: the first third of the numbers is pink, then red, then gold
  const tint = (r, pink, red) => { const a = hash(r * 77.7); return ((a < pink ? 0 : a < pink + red ? 1 : 2) + Math.min(.98, Math.max(.02, r))) / 3; };
  const con = y => A > 57 ? .85 : Math.max(.12, Math.min(.95, (y - (1500 - A * 18)) / 500));
  // x, z: place in the tile; y: height above the sea; k: kind of ground; wet: water close by; r, h: two numbers of this tree
  return (x, z, y, k, wet, r, h) => {
    const X = tx * S + x, Z = ty * S + z, g = hash(Math.floor((X + 40 * Math.sin(Z / 90)) / 85) * 3.7 + Math.floor((Z + 40 * Math.sin(X / 110)) / 85) * 9.1), wood = k === C.WOOD, tame = k === C.URBAN || k === C.PARK || k === C.BARE || k === C.GRASS;
    const out = (t, q = r) => [t, q];
    if (dry && !wood) return out(k !== C.PARK && k !== C.URBAN ? h < .34 ? 13 : 12 : mix(h, [[.30, 2], [.16, 13], [.24, 12], [.08, 4], [.22, 0]]));
    if (k === C.SCRUB && h > .22 && !savanna) return out(12);
    if (savanna && !wood) return out(A < 20 || lat > 0 ? (h < .62 ? 9 : h < .8 ? 12 : k === C.URBAN && h < .9 ? 2 : h > .965 && y < 1100 ? 20 : 0) : h < .4 ? 9 : 0);
    if (violet && tame && h > .42 && h < .60) return out(18);
    if (wet && A > 26 && !wood && h < .5) return out(8);
    if (oz) return out(wood ? (g < .8 || h < .5 ? 10 : 0) : h < .55 ? 10 : h < .66 && A < 30 ? 2 : h < .76 ? 12 : 0);
    if (jp) {
      if (wood) return out(lat > 41.5 ? (h < con(y) + .2 ? 1 : g < .3 ? 5 : 0) : y > 1500 ? (g < .3 ? 5 : 1) : g < .33 ? (h < .9 ? 11 : 0) : g < .44 && y < 280 ? (h < .92 ? 7 : 0) : g < .55 && y < 350 ? (h < .6 ? coast(y) ? 21 : 3 : 0) : h < .08 ? 11 : h < .13 ? 6 : 0, h >= .08 && h < .13 ? tint(r, .4, .45) : r);
      if (tame) { const t = mix(h, [[.24, 0], [.20, 19], [.20, 6], [.13, 3], [.05, coast(y) ? 21 : 3], [.06, 4], [.06, 12], [.06, 1]]); return out(lat < 28 && h < .5 ? 2 : t, t === 6 ? tint(r, k === C.PARK ? .62 : .45, .2) : r); }
      return out(h < .12 ? 3 : h < .2 ? 19 : 0);
    }
    if (A < 27) { if (wood) return out(sea && g < .22 ? (h < .85 ? 7 : 0) : A < 23 ? (h < .1 ? 2 : 0) : h < con(y) ? 1 : 0); return out(h < .46 ? 2 : h < .60 ? 17 : h < .66 ? 12 : sea && h < .73 ? 7 : 0); }
    if (sea && wood && g < .25 && y < 900) return out(h < .85 ? 7 : 0);
    if (warm) { if (wood) return out(h < con(y) ? 1 : g < .38 ? coast(y) && h < .7 ? 21 : 3 : g < .5 && h < .4 ? 4 : 0); if (k === C.FARM && lon > -10) return out(h < .74 ? 16 : h < .84 ? 4 : h < .92 ? 3 : 0); if (tame || k === C.FARM) return out(mix(h, [[.20, 3], [.18, 4], [.10, 12], [.06, 6], [.16, lon > -10 ? 16 : 0], [.16, 14], [.14, 0]]), h >= .48 && h < .54 ? tint(r, .5, .1) : r); }
    if (wood && (A > 57 || reg === 'nord' && A > 55) && h < con(y)) return out(g < .72 ? 15 : 1);
    if (wood) return out(h < con(y) ? 1 : A > 44 && g < (A > 53 ? .42 : .2) ? (h < .97 ? 5 : 0) : h > .985 ? 6 : 0, h > .985 ? tint(r, 0, .35) : r);
    if (tame) { const t = mix(h, [[.36, 0], [A < 53 && reg !== 'nord' ? .18 : 0, 14], [.11, 5], [.09, 4], [.09, 6], [.07, 12], [.10, A > 57 ? 15 : 1]]); return out(t, t === 6 ? tint(r, .35, .4) : r); }
    return out(h < con(y) ? 1 : 0);
  };
}
