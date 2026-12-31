import * as THREE from 'three';
import { EARTH, Z, FAR_Z, lonX, latY, xLon, yLat, clamp } from './geo.js';
import { env } from './sky.js';
import { buildingMaterial } from './facade.js';
import { roadMaterial, structureMaterial } from './stuff.js';
import { treeGeometry, treeMaterial, treeDepth } from './trees.js';
import { groundMaterial, bakeRock, ground, MASK } from './rock.js';
import { edgePins, worstStep } from './seam.js';

const N14 = 2 ** Z, CAND = Array.from({ length: 24 }, () => ({ h: 0, w: 0, i: 0, in: false, on: false }));

// Small tiling noise texture for ground grain
function noiseTexture() {
  const n = 256, d = new Uint8Array(n * n * 4), r = (x, y, p, s) => { const v = Math.sin((x % p) * 127.1 + (y % p) * 311.7 + s) * 43758.5453; return v - Math.floor(v); };
  for (let c = 0; c < 4; c++) { const p0 = [64, 16, 128, 32][c]; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let v = 0, a = .55, p = p0; for (let o = 0; o < 3 && p <= 256; o++, p *= 2, a *= .5) { const f = n / p, X = Math.floor(x / f), Y = Math.floor(y / f), u = x / f - X, w = y / f - Y, s = t => t * t * (3 - 2 * t), A = r(X, Y, p, c), B = r(X + 1, Y, p, c), C = r(X, Y + 1, p, c), D = r(X + 1, Y + 1, p, c); v += a * (A + (B - A) * s(u) + (C - A) * s(w) + (A - B - C + D) * s(u) * s(w)); } d[(y * n + x) * 4 + c] = clamp(v / .96, 0, 1) * 255; } }
  const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}
const { uNoise, uSat, uMask, uMaskO } = ground;
// The triangles of a tile's ground are the same for every tile: one list for each size of grid, and coarser ones for a distance
const lists = new Map(); function triangles(n, st) {
  const key = n + '/' + st; let a = lists.get(key); if (a) return a; const m = n / st, w = n + 1, V = w * w, rim = [], ix = new Uint32Array(m * m * 6 + m * 24); let q = 0; for (let y = 0; y < n; y += 4 * st) for (let x = 0; x < n; x += 4 * st) for (let j = y; j < y + 4 * st; j += st) for (let i = x; i < x + 4 * st; i += st) { const a = j * w + i, // in blocks of four by four, as graphics cards like it best
    b = a + st, d = a + w * st, e = d + st; ix[q++] = a; ix[q++] = d; ix[q++] = b; ix[q++] = b; ix[q++] = d; ix[q++] = e; }
  for (let i = 0; i < n; i++) rim.push(n - i); for (let j = 0; j < n; j++) rim.push(j * w); for (let i = 0; i < n; i++) rim.push(n * w + i); for (let j = 0; j < n; j++) rim.push((n - j) * w + n); const k = rim.length; for (let i = 0; i < k; i += st) { const a = rim[i], b = rim[(i + st) % k], s = V + i, t = V + (i + st) % k; ix[q++] = a; ix[q++] = s; ix[q++] = b; ix[q++] = b; ix[q++] = s; ix[q++] = t; }
  lists.set(key, a = new THREE.BufferAttribute(ix, 1)); return a;
}
const SPENT = new Float32Array(0), spend = function () { this.array = SPENT; }; // once a tile is on the graphics card, let go of the copy in memory
const seen = function () { this.frustumCulled = true; this.onAfterRender = still; }, still = () => {}; // draw each piece once wherever the camera points, so it uploads on arrival and not on the first glance
const geom = (o, extra = {}) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(o.position, 3)); g.setAttribute('normal', new THREE.BufferAttribute(o.normal, 3)); if (o.index) g.setIndex(new THREE.BufferAttribute(o.index, 1)); for (const k in o.extra || {}) g.setAttribute(k, new THREE.BufferAttribute(o.extra[k].a, o.extra[k].n)); for (const k in extra) g.setAttribute(k, extra[k]); if (o.sphere) g.boundingSphere = o.sphere; else g.computeBoundingSphere(); for (const k in g.attributes) g.attributes[k].onUpload(spend); g.index?.onUpload(spend); return g; };

// overhead wires are lines, thinning out with distance instead of turning into a black web
const WIRE = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, vertexShader: 'varying float vD; void main(){ vec4 p = modelViewMatrix * vec4(position, 1.); vD = -p.z; gl_Position = projectionMatrix * p; }', fragmentShader: 'varying float vD; void main(){ float a = .9 * exp(-max(vD - 14., 0.) / 75.); if (a < .03) discard; gl_FragColor = vec4(vec3(.018), a); }' });
export class World {
  constructor(renderer, scenes) {
    this.r = renderer; this.scenes = scenes; this.near = new Map(); this.far = new Map(); this.lite = new Map(); this.liteR = 9000; this.steps = []; this.sat = false; this.gen = 0; this.tex = 2048; this.radius = 1500; this.farRadius = 19000;
    uNoise.value = noiseTexture(); bakeRock(renderer);
    this.maskData = new Uint8Array(MASK * MASK); this.mask = new THREE.DataTexture(this.maskData, MASK, MASK, THREE.RedFormat); this.mask.unpackAlignment = 1; uMask.value = this.mask;
    this.mRoad = roadMaterial(); this.mBuild = buildingMaterial(uNoise); this.mMisc = structureMaterial(); this.mTree = treeMaterial(env); this.mTreeD = treeDepth(this.mTree);
    this.trees = treeGeometry(); this.onTile = this.onDrop = null; { const g = new THREE.BufferGeometry(); for (const [k, n] of [['position', 3], ['normal', 3], ['aR', 4], ['aJ', 4], ['color', 4]]) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(3 * n), n)); g.shared = true; for (const m of [this.mRoad, this.mMisc]) { const d = new THREE.Mesh(g, m); d.frustumCulled = false; scenes.far.add(d); } } // two empty triangles, so that these materials are ready for the far country before anybody is under way
    this.workers = Array.from({ length: clamp(((navigator.hardwareConcurrency || 4) - 2) / 2 | 0, 2, 6) }, () => { const w = new Worker(new URL('./tile-worker.js', import.meta.url), { type: 'module' }); w.load = 0; w.onmessage = e => this.receive(w, e.data); w.onerror = e => console.error('tile worker', e.message); return w; });
    this.jobs = new Map(); this.jid = 0; this.errors = 0;
    this.ready = this.findMap().then(url => { for (const w of this.workers) w.postMessage({ init: url }); });
  }
  // Where today's map tiles are. A request that hangs or fails is asked again, and until there is an answer yesterday's will do
  async findMap() {
    let old = null; try { old = localStorage.getItem('anyroad.map'); } catch { /* no storage */ } for (let i = 0; ; i++) { const c = new AbortController(), late = setTimeout(() => c.abort(), i ? 9000 : 5000); try { const j = await (await fetch('https://tiles.openfreemap.org/planet', { signal: c.signal, cache: i ? 'reload' : 'default' })).json(); const url = j.tiles[0]; try { localStorage.setItem('anyroad.map', url); } catch { /* no storage */ } return url; } catch (e) { if (old && i) return old; console.warn('looking for the map again', e.message); } finally { clearTimeout(late); } await new Promise(f => setTimeout(f, Math.min(8000, 600 * 2 ** i))); }
  }
  setOrigin(lat, lon) {
    this.clear(); const ox = lonX(lon), oy = latY(lat); if (this.M && Math.hypot(ox - this.ox, oy - this.oy) * this.M > 15000) for (const w of this.workers) w.postMessage({ forget: 1 }); // somewhere new: drop the last place's map data
    this.lat0 = lat; this.ox = ox; this.oy = oy; this.M = EARTH * Math.cos(lat * Math.PI / 180); this.S = this.M / N14;
    this.mx = Math.floor(this.ox * N14) - MASK / 2; this.my = Math.floor(this.oy * N14) - MASK / 2;
  }
  toLL(x, z) { return { lat: yLat(this.oy + z / this.M), lon: xLon(this.ox + x / this.M) }; }
  toXZ(lat, lon) { let dx = lonX(lon) - this.ox; dx -= Math.round(dx); return { x: dx * this.M, z: (latY(lat) - this.oy) * this.M }; }
  tilePos(z, x, y) { const n = 2 ** z; return [(x / n - this.ox) * this.M, (y / n - this.oy) * this.M]; }
  clear() { this.gen++; for (const m of [this.near, this.far, this.lite]) { for (const t of m.values()) this.dispose(t); m.clear(); } this.steps = []; this.maskData.fill(0); this.mask.needsUpdate = true; }
  setSat(on) { this.sat = on; uSat.value = on ? 1 : 0; }
  dispose(t) {
    t.dead = true; this.onDrop?.(t); if (!t.group) return;
    if (t.ground) t.ground.geometry.index = null; t.cap?.material.dispose(); t.sea?.material.dispose(); t.group.removeFromParent(); this.onLand?.(t); t.group.traverse(o => { if (o.isInstancedMesh) o.dispose(); else if (o.geometry && !o.geometry.shared) o.geometry.dispose(); });
    for (const x of t.res || []) x.dispose();
  }
  update(px, pz) {
    { const n = performance.now(), dt = (n - (this.at || 0)) / 1000; if (dt > .25) { const k = dt < 2 && Math.hypot(px - this.px, pz - this.pz) < 1500 ? 3.5 / dt : 0; this.lx = (px - this.px0 || 0) * k; this.lz = (pz - this.pz0 || 0) * k; this.at = n; this.px0 = px; this.pz0 = pz; } } // where we will be in a few seconds
    this.px = px; this.pz = pz;
    const want = (map, z, R, far) => {
      const n = 2 ** z, S = this.M / n, cx = this.ox * n + px / S, cy = this.oy * n + pz / S, r = Math.ceil(R / S), list = [];
      for (let y = Math.floor(cy) - r; y <= Math.floor(cy) + r; y++) for (let x = Math.floor(cx) - r; x <= Math.floor(cx) + r; x++) {
        if (y < 0 || y >= n) continue;
        const dx = Math.max(x - cx, 0, cx - x - 1) * S, dy = Math.max(y - cy, 0, cy - y - 1) * S, d = Math.hypot(dx, dy); if (d < R) list.push([d, x, y]);
      }
      for (const [k, t] of map) { const dx = Math.max(t.x - cx, 0, cx - t.x - 1) * S, dy = Math.max(t.y - cy, 0, cy - t.y - 1) * S; t.d = Math.hypot(dx, dy); if (t.d > R * 1.35 + 150 && !t.busy) { this.dispose(t); map.delete(k); if (!far) this.setMask(t, 0); } }
      list.sort((a, b) => a[0] - b[0]);
      for (const [d, x, y] of list) { const k = x + '/' + y; if (!map.has(k)) map.set(k, { z, x, y, far, d, state: 0, retry: 0 }); }
    };
    if (!this.M) return;
    want(this.near, Z, this.radius, false); want(this.far, FAR_Z, this.farRadius, true);
    // Start the closest waiting jobs
    const now = performance.now(), wait = [];
    for (const m of [this.near, this.far]) for (const t of m.values()) if (t.state === 0 && now > t.retry) wait.push(t);
    { const lead = Math.min(1400, Math.hypot(this.lx || 0, this.lz || 0)); if (lead > 60) for (const t of wait) { const [X, Z0] = this.tilePos(t.z, t.x, t.y), S = this.M / 2 ** t.z, f = lead / Math.hypot(this.lx, this.lz), qx = px + this.lx * f, qz = pz + this.lz * f; t.due = t.d < 1 ? 0 : t.d * .35 + Math.hypot(Math.max(X - qx, 0, qx - X - S), Math.max(Z0 - qz, 0, qz - Z0 - S)); } else for (const t of wait) t.due = t.d; }
    if ((this.liteT = (this.liteT || 0) + 1) % 25 === 0) this.spans(px, pz); for (const t of this.lite.values()) if (t.state === 0 && now > t.retry) { t.due = 6000 + t.d; wait.push(t); }
    wait.sort((a, b) => (a.due + (a.far ? 700 : 0)) - (b.due + (b.far ? 700 : 0))); // nearest first, and at speed those ahead before those behind
    for (const t of wait) {
      const w = this.workers.reduce((a, b) => b.load < a.load ? b : a); if (w.load >= 2) break;
      t.state = 1; t.busy = true; w.load++; const id = ++this.jid; this.jobs.set(id, { t, gen: this.gen });
      const pins = t.far || t.lite ? null : edgePins(this.near.values(), ...this.tilePos(t.z, t.x, t.y), this.S);
      this.ready.then(() => w.postMessage({ lite: t.lite, pins, id, z: t.z, x: t.x, y: t.y, M: this.M, far: t.far, tex: t.far ? this.farTex || 1024 : this.tex, grid: this.grid, sat: this.sat }));
    }
    // Upload finished work a piece at a time so frames stay smooth
    const t0 = performance.now(); while (this.steps.length && performance.now() - t0 < 5) this.steps.shift()();
    this.treeLOD(px, pz); if ((this.beat = (this.beat || 0) + 1) % 20 === 0) for (const m of [this.near, this.far]) for (const t of m.values()) if (t.ground) this.coarse(t);
  }
  // Big bridges beyond the detailed ground: the far map says where they are, and their tiles are built without ground or houses,
  // so that a long crossing never ends in mid-air
  spans(px, pz) {
    const S = this.S, R = this.liteR, list = []; if (R) for (const f of this.far.values()) if (f.big?.length && f.state >= 2) for (let i = 0; i < f.big.length; i += 2) { const x = f.x * 8 + f.big[i], y = f.y * 8 + f.big[i + 1], [X, Z0] = this.tilePos(Z, x, y), d = Math.hypot(Math.max(X - px, 0, px - X - S), Math.max(Z0 - pz, 0, pz - Z0 - S)); if (d < R) list.push([d, x, y]); }
    list.sort((a, b) => a[0] - b[0]); const want = new Set(); for (const [d, x, y] of list.slice(0, 22)) { const k = x + '/' + y, n = this.near.get(k); if (n?.state === 3) continue; want.add(k); const t = this.lite.get(k); if (t) t.d = d; else this.lite.set(k, { z: Z, x, y, lite: true, d, state: 0, retry: 0 }); }
    for (const [k, t] of this.lite) if (!want.has(k) && !t.busy) { this.dispose(t); this.lite.delete(k); }
  }
  tri(n, s) { return triangles(n, s); }
  coarse(t) { const d = Math.hypot(t.d, this.high || 0), st = t.far ? d < 4500 ? 1 : d < 12000 ? 2 : 4 : d < 700 ? 1 : 2; if (t.st !== st && t.ground.geometry.index) { t.st = st; t.ground.geometry.index = triangles(t.n, st); } } // fewer triangles further off
  receive(w, m) {
    this.lastNews = performance.now(); w.load--; const j = this.jobs.get(m.id); this.jobs.delete(m.id); if (!j) return; const t = j.t; t.busy = false;
    if (j.gen !== this.gen || t.dead) { m.tile?.bitmap?.close(); return; }
    if (!m.ok) { this.errors++; console.warn('tile failed', t.z, t.x, t.y, m.error); t.state = 0; t.tries = (t.tries || 0) + 1; t.retry = performance.now() + 2500 * t.tries; return; }
    if (t.lite) { if (this.near.get(t.x + '/' + t.y)?.state === 3) { this.lite.delete(t.x + '/' + t.y); return; } const [X, Zz] = this.tilePos(t.z, t.x, t.y), g = t.group = new THREE.Group(); Object.assign(t, m.tile, { X, Zz, state: 3 }); g.position.set(X, 0, Zz); g.updateMatrixWorld(); const put = (geo, mat, mask) => this.steps.push(() => { if (t.dead) return; const me = new THREE.Mesh(geom(geo), mat); me.matrixAutoUpdate = false; me.frustumCulled = false; me.onAfterRender = seen; me.layers.mask = mask; g.add(me); me.updateMatrixWorld(true); }); if (m.tile.road) put(m.tile.road, this.mRoad, 6); if (m.tile.misc) put(m.tile.misc, this.mMisc, 1); t.road = t.misc = null; this.scenes.far.add(g); return; }
    if (!t.far && !t.redo && worstStep(m.tile, edgePins(this.near.values(), ...this.tilePos(t.z, t.x, t.y), this.S)) > .3) { t.redo = true; t.state = 0; t.retry = 0; m.tile.bitmap?.close(); return; } // built at the same time as a neighbour and does not meet it: once more, knowing its heights
    Object.assign(t, m.tile); const [X, Zz] = this.tilePos(t.z, t.x, t.y); t.X = X; t.Zz = Zz; t.green = Math.max(150, 5200 - Math.max(0, Math.abs(m.tile.lat) - 18) * 78) - 260;
    const g = t.group = new THREE.Group(); g.position.set(X, 0, Zz); g.updateMatrixWorld(); t.res = [];
    const add = (geo, mat, o = {}) => { const me = new THREE.Mesh(geo, mat); Object.assign(me, o); me.matrixAutoUpdate = false; me.frustumCulled = false; me.onAfterRender = seen; g.add(me); me.updateMatrixWorld(true); return me; };
    const push = f => this.steps.push(() => { if (!t.dead) f(); });
    t.terrain.sphere = new THREE.Sphere(new THREE.Vector3(t.S / 2, (t.hmin + t.hmax) / 2, t.S / 2), Math.hypot(t.S * .7072, (t.hmax - t.hmin) / 2 + 20)); let map;
    push(() => {
      map = new THREE.Texture(t.bitmap); map.flipY = false; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8; map.generateMipmaps = true; map.minFilter = THREE.LinearMipmapLinearFilter; map.needsUpdate = true; this.r.initTexture(map); t.bitmap.close(); t.bitmap = null; t.res.push(map); }); // each of these on a frame of its own
    push(() => {
      const wat = new THREE.DataTexture(t.water, t.waterN, t.waterN, THREE.RedFormat); wat.unpackAlignment = 1; wat.magFilter = THREE.LinearFilter; wat.minFilter = THREE.LinearMipmapLinearFilter; wat.generateMipmaps = true; wat.needsUpdate = true;
      let rel = null; if (t.relief) { rel = new THREE.DataTexture(t.relief, t.reliefN, t.reliefN); rel.magFilter = THREE.LinearFilter; rel.minFilter = THREE.LinearMipmapLinearFilter; rel.generateMipmaps = true; rel.anisotropy = 8; rel.needsUpdate = true; t.res.push(rel); t.relief = null; }
      const mat = groundMaterial(t, map, wat, t.far, rel); t.res.push(wat, mat); const geo = geom(t.terrain, { normal: new THREE.BufferAttribute(t.terrain.normal, 4, true), uv: new THREE.BufferAttribute(t.terrain.uv, 2, true), aRib: new THREE.BufferAttribute(t.rib, 4, true) }); geo.setIndex(triangles(t.n, t.st = t.far ? 2 : 1)); t.rib = null;
      t.ground = add(geo, mat, { receiveShadow: !t.far }); t.ground.layers.enable(2); t.terrain = null; if (t.wet !== null && this.sea) { t.sea = this.sea.mesh(t, geo, wat, t.far); t.sea.matrixAutoUpdate = false; g.add(t.sea); t.sea.updateMatrixWorld(true); }
      if (this.capMat) { t.cap = new THREE.Mesh(geo, this.capMat(wat)); t.cap.matrixAutoUpdate = false; t.cap.frustumCulled = false; t.cap.matrixWorld.makeTranslation(X, 0, Zz); }
      this.scenes[t.far ? 'far' : 'near'].add(g); if (!t.far) this.setMask(t, 1);
      t.state = 2; this.onLand?.(t); if (t.far) this.onTile?.(t);
    });
    if (t.far) return;
    if (t.road) push(() => { add(geom(t.road), this.mRoad, { receiveShadow: true, renderOrder: 1 }).layers.mask = 6; t.road = null; }); // the water never sees a road from above
    if (t.building) push(() => { if (this.keep?.(t)) t.bIdx = t.building.index; else t.homes = null; (t.house = add(geom(t.building), this.mBuild, { castShadow: true, receiveShadow: true })).layers.enable(2); t.building = null; });
    push(() => {
      if (t.misc) add(geom(t.misc), this.mMisc, { castShadow: true, receiveShadow: true }).layers.enable(2); t.misc = null; if (t.wires) { const w = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(t.wires, 3)), WIRE); w.frustumCulled = false; w.matrixAutoUpdate = false; w.layers.set(1); w.renderOrder = 4; g.add(w); w.updateMatrixWorld(true); t.wires = null; }
      t.chunks = t.trees.map((a, i) => ({ a, x: X + ((i % 4) + .5) * t.S / 4, z: Zz + ((i >> 2) + .5) * t.S / 4, m: null, lod: -1 })); t.trees = null;
      t.state = 3; this.onTile?.(t);
    });
  }
  setMask(t, v) { const x = t.x - this.mx, y = t.y - this.my; if (x >= 0 && y >= 0 && x < MASK && y < MASK) this.maskData[y * MASK + x] = v ? 255 : 0; else if (v) return this.recenterMask(); this.mask.needsUpdate = true; const [ax, az] = this.tilePos(Z, this.mx, this.my); uMaskO.value.set(ax, az, this.S); }
  recenterMask() { const S = this.S; this.mx = Math.floor(this.ox * N14 + this.px / S) - MASK / 2; this.my = Math.floor(this.oy * N14 + this.pz / S) - MASK / 2; this.maskData.fill(0); for (const t of this.near.values()) if (t.state >= 2) { const x = t.x - this.mx, y = t.y - this.my; if (x >= 0 && y >= 0 && x < MASK && y < MASK) this.maskData[y * MASK + x] = 255; } this.mask.needsUpdate = true; const [ax, az] = this.tilePos(Z, this.mx, this.my); uMaskO.value.set(ax, az, S); }
  treeLOD(px, pz) {
    let made = 0; const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), s = new THREE.Vector3(), p = new THREE.Vector3(), col = new THREE.Color();
    for (const t of this.near.values()) if (t.chunks) for (const c of t.chunks) {
      if (!c.a.length) continue;
      const half = t.S / 8, d = Math.hypot(Math.max(0, Math.abs(px - c.x) - half), Math.max(0, Math.abs(pz - c.z) - half)), lod = d < 130 ? 0 : d < 430 ? 1 : d < 1150 ? 2 : 3;
      if (lod < 3 && !c.m) {
        if (made > 0) continue; made++;
        c.m = []; const by = this.trees.map(() => []); for (let i = 0; i < c.a.length; i += 6) by[c.a[i + 4]].push(i);
        by.forEach((ix, ty) => {
          if (!ix.length) return; const im = new THREE.InstancedMesh(this.trees[ty][1], this.mTree, ix.length); im.ty = ty; im.customDepthMaterial = this.mTreeD;
          ix.forEach((o, k) => { const r = c.a[o + 5], sc = c.a[o + 3] * (ty === 1 ? 1.1 : 1); m4.compose(p.set(c.a[o], c.a[o + 1], c.a[o + 2]), q.setFromAxisAngle(up, r * 40), s.set(sc, sc * (.85 + ((r * 77) % 1) * .4), sc)); im.setMatrixAt(k, m4); const v = .74 + ((r * 191) % 1) * .46, u = (r * 57) % 1; if (ty === 6) { const w = .86 + u * .24, h = (r * 31) % 1; r < .3334 ? col.setRGB(1.02 * w, (.66 + h * .2) * w, (.74 + h * .17) * w) : r < .6667 ? col.setRGB((.62 + h * .3) * w, (.13 + h * .13) * w, .07 * w) : col.setRGB(.98 * w, (.62 + h * .16) * w, .10 * w); im.setColorAt(k, col); return; } /* blossom, red leaves, golden leaves */ im.setColorAt(k, col.setRGB(v * (.86 + u * u * .42), v * (.96 + u * .06), v * (.8 + ((r * 31) % 1) * .2))); });
          im.matrixAutoUpdate = false; im.computeBoundingSphere(); im.receiveShadow = true; t.group.add(im); im.updateMatrixWorld(true); c.m.push(im);
        });
        c.lod = -1;
      }
      if (c.m && c.lod !== lod) { c.lod = lod; for (const im of c.m) { im.visible = lod < 3; if (lod < 3) im.geometry = this.trees[im.ty][Math.min(1, lod)]; im.castShadow = lod < (im.ty === 12 ? 1 : 2); } }
    }
  }
  tileAt(x, z) { const S = this.S; return this.near.get(Math.floor(this.ox * N14 + x / S) + '/' + Math.floor(this.oy * N14 + z / S)); }
  terrainH(t, lx, lz) { const n = t.n, c = t.S / n, u = clamp(lx / c, 0, n - 1e-4), v = clamp(lz / c, 0, n - 1e-4), i = u | 0, j = v | 0, fu = u - i, fv = v - j, H = t.H, o = j * (n + 1) + i, a = H[o], b = H[o + 1], d = H[o + n + 1], e = H[o + n + 2]; return fu + fv < 1 ? a + (b - a) * fu + (d - a) * fv : e + (d - e) * (1 - fu) + (b - e) * (1 - fv); }
  // Highest drivable surface that is not above a car at height y. Fills and returns `o`. mid: the height of the middle of the
  // car, if known: whatever lies under that lies under the car, however deep a wheel or a corner has been pushed into it
  ground(x, z, y, o, mid = -1e9) {
    const t = this.tileAt(x, z); o.road = false; o.kind = -1; o.tunnel = false; o.water = false; o.cls = 0; o.ok = o.up = false;
    if (!t || !t.H || t.state < 2) { o.h = o.h ?? y; return o; }
    o.ok = true; const lx = x - t.X, lz = z - t.Zz, ht = this.terrainH(t, lx, lz), lim = Math.max(y + 1, mid + .1); y = Math.max(y, mid - .5);
    // Gather road surfaces under this point. Where several overlap at one level they are blended by how central
    // the point is to each, which keeps the surface continuous; a segment's rounded end only counts if nothing else does.
    const g = t.segGrid, G = t.segs, ci = clamp(lz / t.cell | 0, 0, g.N - 1) * g.N + clamp(lx / t.cell | 0, 0, g.N - 1); let n = 0, up = ht > lim ? ht : 1e9, useg = -1;
    for (let k = g.start[ci]; k < g.start[ci + 1]; k++) {
      const i = g.list[k] * 10, ex = G[i + 3] - G[i], ez = G[i + 4] - G[i + 1], L2 = ex * ex + ez * ez; if (!L2) continue;
      const u0 = ((lx - G[i]) * ex + (lz - G[i + 1]) * ez) / L2, u = clamp(u0, 0, 1), dx = lx - G[i] - ex * u, dz = lz - G[i + 1] - ez * u, d = Math.sqrt(dx * dx + dz * dz), hw = G[i + 6], fl = G[i + 8], kb = G[i + 7] % 1, tube = fl === 2 && Math.abs(u0 - .5) * Math.sqrt(L2) < Math.sqrt(L2) / 2 + 3, R = hw + (tube ? 3.4 : fl ? .25 : kb === .5 ? 2.8 : 1.6); // in a tunnel there is floor right up to the walls, and a little behind them
      if (d > R) continue;
      const h = G[i + 2] + (G[i + 5] - G[i + 2]) * u + .07 + (kb && !fl ? d > hw ? .1 : 0 : -(fl ? 0 : Math.max(0, d - hw) * .22));
      if (h <= lim) { if (n < 24) { const c = CAND[n++]; c.h = h; c.i = i; c.in = u0 >= 0 && u0 <= 1; c.on = d <= hw || tube; c.w = (R - d) * (R - d) + 1e-4; } } else if (h < up) { up = h; useg = d <= hw ? i : -1; }
    }
    let best = ht <= lim ? ht : -1e9, seg = -1;
    if (n) {
      let score = -1; for (let k = 0; k < n; k++) { const c = CAND[k]; score = Math.max(score, (c.on ? 2 : 0) + (c.in ? 1 : 0)); }
      let top = -1e9, over = 1e9; for (let k = 0; k < n; k++) { const c = CAND[k]; if ((c.on ? 2 : 0) + (c.in ? 1 : 0) !== score) continue; if (c.h <= y + .4) { if (c.h > top) top = c.h; } else if (c.h < over) over = c.h; } if (top < -1e8) top = over; // the surface underfoot, not one a step up
      let sw = 0, sh = 0, bw = 0, bi = -1; for (let k = 0; k < n; k++) { const c = CAND[k]; if ((c.on ? 2 : 0) + (c.in ? 1 : 0) !== score || c.h < top - 1.2 || c.h > top + .4) continue; sw += c.w; sh += c.w * c.h; if (c.w > bw) { bw = c.w; bi = c.i; } }
      const h = sh / sw; if (h > best - .5 || (score >= 2 && h > y - 1.7)) { // on a road, stay on it, even where the ground laps over (tunnel mouths)
        best = h; seg = score >= 2 ? bi : -1; }
    }
    if (best < -1e8) { best = up; seg = useg; o.up = true; } // nothing below: the car is inside the ground, or under it
    o.h = best;
    if (seg >= 0) { o.road = true; o.kind = Math.floor(G[seg + 7]); o.tunnel = G[seg + 8] === 2; o.hw = G[seg + 6]; }
    else {
      o.cls = t.cls[clamp(lz / t.S * t.clsN | 0, 0, t.clsN - 1) * t.clsN + clamp(lx / t.S * t.clsN | 0, 0, t.clsN - 1)];
      o.water = t.water[clamp(lz / t.S * t.waterN | 0, 0, t.waterN - 1) * t.waterN + clamp(lx / t.S * t.waterN | 0, 0, t.waterN - 1)] > 140 && best === ht;
    }
    return o;
  }
  onAnyRoad(t, lx, lz) { const [a, b] = this.nearCells(t, t.segGrid, lx, lz), G = t.segs; for (let k = a; k < b; k++) { const i = t.segGrid.list[k] * 10; if (G[i + 8]) continue; const ex = G[i + 3] - G[i], ez = G[i + 4] - G[i + 1], u = clamp(((lx - G[i]) * ex + (lz - G[i + 1]) * ez) / (ex * ex + ez * ez || 1), 0, 1), dx = lx - G[i] - ex * u, dz = lz - G[i + 1] - ez * u, r = G[i + 6] + 1.5; if (dx * dx + dz * dz < r * r) return true; } return false; }
  nearCells(t, grid, lx, lz) { const ci = clamp(lz / t.cell | 0, 0, grid.N - 1) * grid.N + clamp(lx / t.cell | 0, 0, grid.N - 1); return [grid.start[ci], grid.start[ci + 1]]; }
  roadName(x, z) {
    const t = this.tileAt(x, z); if (!t || t.state < 3) return null; const lx = x - t.X, lz = z - t.Zz, [a, b] = this.nearCells(t, t.nameGrid, lx, lz), G = t.nameSegs; let bd = 14, r = null;
    for (let k = a; k < b; k++) { const i = t.nameGrid.list[k] * 5, ex = G[i + 2] - G[i], ez = G[i + 3] - G[i + 1], L2 = ex * ex + ez * ez || 1, u = clamp(((lx - G[i]) * ex + (lz - G[i + 1]) * ez) / L2, 0, 1), d = Math.hypot(lx - G[i] - ex * u, lz - G[i + 1] - ez * u); if (d < bd) { bd = d; r = t.names[G[i + 4]]; } }
    return r;
  }
  // The road someone meant by pointing at a spot: whatever is under the pointer, bridges, tunnels and tracks included;
  // failing that, the most sensible road nearby.
  roadAt(x, z, exact = 25, hint) {
    let best = null, bs = 1e18;
    for (const t of this.near.values()) if (t.state >= 2 && t.segs) { const G = t.segs, lx = x - t.X, lz = z - t.Zz;
      for (let i = 0; i < G.length; i += 10) {
        if (G[i + 7] > 3 || G[i + 9] < 1) continue; const ex = G[i + 3] - G[i], ez = G[i + 4] - G[i + 1], L2 = ex * ex + ez * ez; if (L2 < 1) continue;
        const u = clamp(((lx - G[i]) * ex + (lz - G[i + 1]) * ez) / L2, 0, 1), qx = G[i] + ex * u, qz = G[i + 1] + ez * u, d = Math.hypot(lx - qx, lz - qz); if (d > exact + G[i + 6]) continue;
        const s = d - G[i + 9] * exact * .07 + (G[i + 8] === 2 ? exact * .3 : 0) - (G[i + 8] === 1 ? exact * .1 : 0) + (hint?.rank !== undefined && hint.rank !== G[i + 9] ? exact * .35 : 0) + (hint?.br !== undefined && hint.br !== G[i + 8] ? exact * .25 : 0); // roads that look bigger on the map win a near tie; tunnels lose one
        if (s < bs) { bs = s; const L = Math.sqrt(L2); best = { x: qx + t.X, z: qz + t.Zz, h: G[i + 2] + (G[i + 5] - G[i + 2]) * u + .07, tx: ex / L, tz: ez / L, hw: G[i + 6], d, tunnel: G[i + 8] === 2, bridge: G[i + 8] === 1, rank: G[i + 9], t, j: i / 10 }; }
      } }
    return best || this.nearestRoad(x, z, null, true);
  }
  // Closest point on a proper road, with heading. pred can veto candidates; h keeps to roads at about that height.
  nearestRoad(x, z, pred, bias, h) {
    let bd = 1e18, r = null;
    for (const t of this.near.values()) if (t.state >= 2) { const G = t.segs, lx = x - t.X, lz = z - t.Zz;
      for (let i = 0; i < G.length; i += 10) {
        if (G[i + 9] < 2 || G[i + 7] > 3 || (G[i + 8] === 2 && h === undefined)) continue;
        const ex = G[i + 3] - G[i], ez = G[i + 4] - G[i + 1], L2 = ex * ex + ez * ez; if (L2 < 4) continue;
        const u = clamp(((lx - G[i]) * ex + (lz - G[i + 1]) * ez) / L2, .1, .9), qx = G[i] + ex * u, qz = G[i + 1] + ez * u; let d = (lx - qx) ** 2 + (lz - qz) ** 2; if (G[i + 9] === 2) d = d * 2 + 900; // driveways are a last resort
        if (h !== undefined) d += 60 * Math.max(0, Math.abs(G[i + 2] + (G[i + 5] - G[i + 2]) * u - h) - 1.5) ** 2; // stay on this deck, not the one above or below
        if (d > 700 && bias) d = 700 + (d - 700) * (9.5 - G[i + 9]) / 6; if (d < bd && (!pred || pred(qx + t.X, qz + t.Zz, G[i + 9]))) { bd = d; const L = Math.sqrt(L2); r = { x: qx + t.X, z: qz + t.Zz, h: G[i + 2] + (G[i + 5] - G[i + 2]) * u + .07, tx: ex / L, tz: ez / L, hw: G[i + 6], d: Math.sqrt((lx - qx) ** 2 + (lz - qz) ** 2), rank: G[i + 9], t, j: i / 10 }; }
      } }
    return r;
  }
  place(x, z) { // nearest named settlement
    let b = null, bs = 1e18; const W = { city: 7000, town: 3000, suburb: 1500, village: 1200, island: 2500, hamlet: 500 };
    for (const m of [this.near, this.far]) for (const t of m.values()) if (t.places && t.group) for (const p of t.places) { const d = Math.hypot(p.x + t.X - x, p.z + t.Zz - z) - W[p.c]; if (d < bs) { bs = d; b = p; } }
    return bs < 9000 ? b : null;
  }
  progress(x, z, R = 500) { let a = 0, b = 0; for (const t of this.near.values()) if ((t.d ?? 0) < R) { b += 3; a += t.state; } return b ? a / b : 0; }
  setTunnel(on) { this.tun = on; }
}
