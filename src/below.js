// What the page needs below ground: when to leave the city above out of the picture, the light down there, and the names of the
// stations on their walls. The tunnels themselves come from metro.js, by way of world.js.
import * as THREE from 'three';
import { lit } from './shade.js';
import { env } from './sky.js';

const WEATHER = ['uWet', 'uPud', 'uRainy', 'uSnowy'].filter(k => env[k]);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
// A board with the name of a station: dark with a stripe in the colour of the line, as wide as the name needs
const boards = new Map();
function board(name, col) {
  const key = name + col; let m = boards.get(key); if (m) { m.used = performance.now(); return m; } if (boards.size > 90) { const old = [...boards].sort((a, b) => a[1].used - b[1].used)[0]; old[1].map.dispose(); old[1].dispose(); boards.delete(old[0]); }
  const c = document.createElement('canvas'); c.width = 768; c.height = 128; const g = c.getContext('2d'), css = col.slice(0, 3).map(v => Math.round(255 * Math.min(1, v) ** (1 / 2.2))).join(); g.fillStyle = '#f3f2ec'; g.fillRect(0, 0, 768, 128); g.fillStyle = `rgb(${css})`; g.fillRect(0, 104, 768, 24); g.fillStyle = '#14161c'; g.textAlign = 'center'; g.textBaseline = 'middle'; const t = name.replace(/ (tube|metro|subway|underground) station$/i, '').replace(/ station$/i, '') || 'Station'; let s = 72; do g.font = `600 ${s}px "Segoe UI", system-ui, sans-serif`; while (g.measureText(t).width > 720 && (s -= 4) > 22); g.fillText(t, 384, 54);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8; m = new THREE.MeshBasicMaterial({ map, side: THREE.FrontSide }); m.used = performance.now(); boards.set(key, m); return m;
}

export class Below {
  constructor(scene, world) { this.scene = scene; this.w = world; this.k = 0; this.on = false; this.hid = []; this.signs = new Map(); this.beat = 0; }
  // how much earth there is over a point
  over(x, z, y) { const t = this.w.tileAt(x, z); return t?.H ? this.w.terrainH(t, x - t.X, z - t.Zz) - y : 0; }
  // Is the city above out of sight? Only when the train, the camera and the line some way ahead all lie well covered
  update(dt, driver, cam, fresh, exposure) {
    const T = driver?.T, p = driver?.pos, need = this.on ? 5.6 : 8.6; /* not to and fro where the cover is thin */ let on = !!T && T.c.p.sub === 2 && (T.over?.c?.p || T.c.p).br === 2 && this.over(p.x, p.z, p.y) > need && this.over(cam.position.x, cam.position.z, cam.position.y) > 3.2; if (on) { const P = driver.look?.pts; if (P) for (const i of [3, 7, 11]) if (P[i] && this.over(P[i].x, P[i].z, P[i].h) < need) on = false; }
    this.on = on; this.k = fresh ? +on : clamp(this.k + (on ? dt : -dt) * 1.6, 0, 1); const e = .62 / Math.max(.05, exposure || 1); lit.uCave.value.set(e, e * .965, e * .9, this.k); if (T && (this.beat++ % 30 === 0 || fresh)) this.names(p);
  }
  // Just before the picture is taken, and just after
  hide() { if (!this.on) return; this.was = WEATHER.map(k => env[k].value); for (const k of WEATHER) env[k].value = 0; /* no rain down here */ for (const c of this.scene.children) if (c.visible && !c.userData.cave) { c.visible = false; this.hid.push(c); } }
  show() { if (this.was) WEATHER.forEach((k, i) => { env[k].value = this.was[i]; }); this.was = null; for (const c of this.hid) c.visible = true; this.hid.length = 0; }
  names(p) {
    for (const t of this.w.near.values()) { const c = t.cave; if (!c?.group || !c.signs) continue; const S = c.signs; for (let i = 0; i < c.names.length; i++) { let n = 1e9; for (let k = 0; k < S.length; k += 9) if (S[k + 7] === i) { n = Math.hypot(S[k] + t.X - p.x, S[k + 2] + t.Zz - p.z); break; } const key = t.x + '/' + t.y + '/' + i, had = this.signs.get(key); if (n < 420 && !had) this.signs.set(key, this.make(t, c, i)); else if (n > 600 && had) { had.removeFromParent(); had.geometry.dispose(); this.signs.delete(key); } } }
    for (const [k, m] of this.signs) if (!m.parent?.parent) { m.geometry.dispose(); this.signs.delete(k); }
  }
  make(t, c, i) {
    const S = c.signs, pos = [], uv = [], ix = []; for (let k = 0; k < S.length; k += 9) { if (S[k + 7] !== i) continue; const [x, y, z, nx, nz, w, h, , two] = S.subarray(k, k + 9); for (const s of two ? [1, -1] : [1]) { const a = nx * s, b = nz * s, o = pos.length / 3, X = x + a * .03, Z = z + b * .03; for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(X + b * u * w / 2, y + v * h / 2, Z - a * u * w / 2); uv.push((u + 1) / 2, (v + 1) / 2); } ix.push(o, o + 1, o + 2, o, o + 2, o + 3); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); const m = new THREE.Mesh(g, board(c.names[i], c.cols[i])); m.matrixAutoUpdate = false; m.layers.set(1); c.group.add(m); m.updateMatrixWorld(true); return m;
  }
  clear() { for (const m of this.signs.values()) m.geometry.dispose(); this.signs.clear(); this.k = 0; this.on = false; lit.uCave.value.w = 0; }
}
