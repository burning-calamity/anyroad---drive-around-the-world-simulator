export const EARTH = 40075016.686, Z = 14, FAR_Z = 11;
export const lonX = lon => (lon + 180) / 360;
export const latY = lat => { const s = Math.sin(Math.max(-85.05, Math.min(85.05, lat)) * Math.PI / 180); return .5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
export const xLon = x => (((x % 1) + 1) % 1) * 360 - 180;
export const yLat = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI;
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const sstep = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };
export const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
