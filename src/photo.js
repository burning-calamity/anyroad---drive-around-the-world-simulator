// Sharp satellite photos close to the car. The ground tiles carry a photo at about two metres per dot, which is mush from
// the driver's seat; this keeps the half kilometre around the car at half a metre, in one texture that wraps
// round on itself, so only the strip you are driving into ever has to be fetched.
import * as THREE from 'three';
export const CELLS = 10; const Z = 18, N = CELLS, PX = 256, wrap = (v, n) => ((v % n) + n) % n;
export const photo = { uPh: { value: null }, uPv: { value: null }, uPg: { value: new THREE.Vector4(0, 0, 1, 0) }, uPc: { value: new THREE.Vector3(0, 0, 1) }, uPw: { value: new THREE.Vector4(1, 1, 1, 0) } }; // and the colour cast to take out // photo, what is loaded, world to tiles (offset, scale, on), centre and reach

export class Photo {
  constructor(renderer, world) {
    this.r = renderer; this.w = world; this.cells = Array.from({ length: N * N }, () => ({ key: '', v: 0, to: 0 })); this.busy = 0; this.ready = []; this.fresh = []; this.gen = 0; this.none = new Set(); this.on = false;
    this.val = new Uint8Array(N * N); const v = new THREE.DataTexture(this.val, N, N, THREE.RedFormat); v.unpackAlignment = 1; v.needsUpdate = true; photo.uPv.value = v; const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1); blank.needsUpdate = true; photo.uPh.value = blank;
  }
  make() { const t = this.t = new THREE.DataTexture(new Uint8Array(N * N * PX * PX * 4), N * PX, N * PX); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; this.r.initTexture(t); photo.uPh.value = t; }
  put(bmp, x, y) { // three.js would do it too, but asks the graphics card five questions each time and waits for the answers
    const r = this.r, g = r.getContext(); r.state.bindTexture(g.TEXTURE_2D, r.properties.get(this.t).__webglTexture); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false); g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); g.pixelStorei(g.UNPACK_ALIGNMENT, 4); g.texSubImage2D(g.TEXTURE_2D, 0, x, y, g.RGBA, g.UNSIGNED_BYTE, bmp); r.state.unbindTexture();
  }
  reset() { this.fresh = []; this.gen++; this.sh = null; for (const c of this.cells) { c.key = ''; c.v = c.to = 0; } this.val.fill(0); photo.uPv.value.needsUpdate = true; this.ready = []; }
  async fetch(z, x, y) { try { const r = await fetch(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false`); return r.ok ? r.blob() : null; } catch { return null; } } // where no photo exists the server's refusal looks like a network error
  async load(c, x, y, key, gen) {
    this.busy++; try {
      let bmp = null; const q = `${x >> 5}/${y >> 5}`; if (!this.none.has(q)) { const b = await this.fetch(Z, x, y); if (b) bmp = await createImageBitmap(b, { colorSpaceConversion: 'none' }); else this.none.add(q); }
      if (!bmp) { const b = await this.fetch(Z - 1, x >> 1, y >> 1); if (b) bmp = await createImageBitmap(b, (x & 1) * 128, (y & 1) * 128, 128, 128, { resizeWidth: PX, resizeHeight: PX, resizeQuality: 'high', colorSpaceConversion: 'none' }); }
      if (bmp && c.key === key && gen === this.gen) this.ready.push([c, key, bmp]); else bmp?.close();
    } catch { if (c.key === key) { c.key = ''; c.retry = performance.now() + 4000; } } finally { this.busy--; }
  }
  update(x, z, speed, high, dt) {
    const w = this.w, on = w.sat && w.M && high < 160; photo.uPg.value.w = on ? 1 : 0; if (!on) { if (this.on) this.reset(); this.on = false; return; } if (!this.t) this.make(); this.on = true;
    const n = 2 ** Z, k = n / w.M, gx = w.ox * n, gz = w.oy * n, cx = gx + x * k, cz = gz + z * k; { const s = w.tileAt?.(x, z)?.shift || this.sh || [0, 0], q = this.sh ||= [...s], f = Math.min(1, dt * .8); q[0] += (s[0] - q[0]) * f; q[1] += (s[1] - q[1]) * f; const b = w.tileAt?.(x, z)?.wb; if (b) { const u = photo.uPw.value; u.x += (b[0] ** 2.2 - u.x) * f; u.y += (b[1] ** 2.2 - u.y) * f; u.z += (b[2] ** 2.2 - u.z) * f; u.w += (b[3] * .0018 - u.w) * f; } } // how far the photo lies off the map here
    photo.uPg.value.set(wrap(gx + this.sh[0] * k, N), wrap(gz + this.sh[1] * k, N), k, 1); photo.uPc.value.set(x, z, 1 / k);
    // the wanted window, nearest first; when going fast only what lies close
    const bx = Math.round(cx) - N / 2, bz = Math.round(cz) - N / 2, now = performance.now(); let want = null, wd = speed > 60 ? 2.6 : 5;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const tx = bx + i, tz = bz + j, c = this.cells[wrap(tz, N) * N + wrap(tx, N)], key = tx + '/' + tz; if (c.key !== key) { if (c.key) { c.key = ''; c.v = c.to = 0; } const d = Math.hypot(tx + .5 - cx, tz + .5 - cz); if (d < wd && !(c.retry > now)) { wd = d; want = [c, tx, tz, key]; } } }
    if (want && this.busy < 6) { const [c, tx, tz, key] = want; c.key = key; this.load(c, wrap(tx, n), tz, key, this.gen); }
    const up = this.ready.shift(); if (up) { const [c, key, bmp] = up, i = this.cells.indexOf(c); if (c.key === key) { this.put(bmp, i % N * PX, Math.floor(i / N) * PX); this.fresh.push(c); } bmp.close(); }
    if (this.fresh.length && (this.fresh.length > 7 || !this.ready.length)) { const g = this.r.getContext(); this.r.state.bindTexture(g.TEXTURE_2D, this.r.properties.get(this.t).__webglTexture); g.generateMipmap(g.TEXTURE_2D); this.r.state.unbindTexture(); for (const c of this.fresh) if (c.key) c.to = 1; this.fresh = []; } // the smaller copies once for several photos, not for each
    let ch = false; for (let i = 0; i < N * N; i++) { const c = this.cells[i]; if (c.v < c.to) c.v = Math.min(c.to, c.v + dt * 2.5); const v = Math.round(c.v * 255); if (v !== this.val[i]) { this.val[i] = v; ch = true; } } if (ch) photo.uPv.value.needsUpdate = true;
  }
}
