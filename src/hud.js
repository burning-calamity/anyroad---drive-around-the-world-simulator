const $ = id => document.getElementById(id);
const STY = { 8: ['#e8912d', 5], 7: ['#f0b04a', 4.5], 6: ['#f6c945', 4.2], 5: ['#fff', 3.6], 4: ['#fff', 3.2], 3: ['#fff', 2.6], 2: ['#fff', 1.6], 1: ['#cdb98f', 1.2], 0: ['#8c8c8c', 1] };
export class Hud {
  constructor(world) { this.w = world; this.c = $('mini'); this.g = this.c.getContext('2d'); this.t = 0; this.last = {}; }
  addTile(t) {
    const m = t.mini = []; for (let r = 0; r <= 8; r++) { const p = new Path2D(); let any = false; for (const q of t.paths) if (q.rank === r && q.br !== 2) { any = true; for (let i = 0; i < q.n; i++) { const o = (q.o + i) * 3; i ? p.lineTo(t.pathPts[o], t.pathPts[o + 1]) : p.moveTo(t.pathPts[o], t.pathPts[o + 1]); } } if (any) m.push([r, p]); }
    this.back(t);
  }
  addFar(t) { this.back(t); }
  back(t) { const m = t;
    const n = 256, k = t.waterN / n, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'), d = g.createImageData(n, n); const col = [[233, 228, 216], [214, 226, 190], [190, 212, 170], [232, 226, 200], [240, 228, 192], [220, 214, 206], [245, 248, 250], [224, 220, 212], [206, 200, 192], [158, 200, 222], [204, 220, 200], [208, 218, 180], [158, 200, 222], [204, 224, 180], [206, 200, 192]], cn = t.clsN / n, land = [212, 220, 192];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const v = t.water[(y * k | 0) * t.waterN + (x * k | 0)] > 128 ? col[9] : t.cls ? col[t.cls[(y * cn | 0) * t.clsN + (x * cn | 0)]] || col[0] : land; d.data.set([v[0], v[1], v[2], 255], (y * n + x) * 4); } g.putImageData(d, 0, 0); t.miniBg = c;
  }
  instruments(p, unit) { // artificial horizon, height, climb, heading
    const g = this.adi ||= $('adi').getContext('2d'), W = 200, q = p.quat, fy = 2 * (q.y * q.z - q.w * q.x), pit = Math.asin(Math.max(-1, Math.min(1, fy))), ly = 2 * (q.x * q.y + q.w * q.z), uy = 1 - 2 * (q.x * q.x + q.z * q.z), roll = Math.atan2(ly, uy), mi = unit === 'mph'; g.setTransform(1, 0, 0, 1, W / 2, W / 2); g.save(); g.beginPath(); g.arc(0, 0, 92, 0, 7); g.clip(); g.rotate(roll); g.translate(0, pit * 150); g.fillStyle = '#3d8fe0'; g.fillRect(-300, -400, 600, 400); g.fillStyle = '#8a5a2c'; g.fillRect(-300, 0, 600, 400); g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.moveTo(-300, 0); g.lineTo(300, 0); for (let d = -3; d <= 3; d++) if (d) { g.moveTo(-18, d * 26); g.lineTo(18, d * 26); } g.stroke(); g.restore();
    g.strokeStyle = '#ffcc00'; g.lineWidth = 6; g.beginPath(); g.moveTo(-48, 0); g.lineTo(-18, 0); g.moveTo(18, 0); g.lineTo(48, 0); g.moveTo(-3, 0); g.lineTo(3, 0); g.stroke(); g.strokeStyle = '#fff'; g.lineWidth = 7; g.beginPath(); g.arc(0, 0, 94, 0, 7); g.stroke();
    const f = x => Math.round(x).toLocaleString(); this.set('iAlt', mi ? f(p.pos.y * 3.2808 / 10) * 1 === 0 ? '0 ft' : (Math.round(p.pos.y * .32808) * 10).toLocaleString() + ' ft' : f(p.pos.y) + ' m'); this.set('iAgl', p.agl > 5000 ? '' : (mi ? (Math.max(0, Math.round(p.agl * .32808)) * 10).toLocaleString() + ' ft' : f(Math.max(0, p.agl)) + ' m') + ' above ground'); const vs = p.vel.y; this.set('iVs', (vs > .3 ? '▲ ' : vs < -.3 ? '▼ ' : '') + (mi ? f(Math.abs(vs) * 197 / 50) * 1 === 0 ? '0 ft/min' : (Math.round(Math.abs(vs) * 3.94) * 50).toLocaleString() + ' ft/min' : Math.abs(vs).toFixed(1) + ' m/s')); const h = (Math.round(180 - p.yaw * 57.2958) + 360) % 360; this.set('iHdg', String(h).padStart(3, '0') + '° ' + ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(h / 45) % 8]); this.set('iThr', Math.round(p.throttle * 100) + '% power');
  }
  set(id, v) { if (this.last[id] !== v) { this.last[id] = v; $(id).textContent = v; } }
  toast(s, ms = 2200) { const t = $('toast'); t.textContent = s; t.classList.add('on'); clearTimeout(this.tt); this.tt = setTimeout(() => t.classList.remove('on'), ms); }
  update(dt, car, yaw, st) {
    const mph = st.unit === 'mph', sp = car.speed * (mph ? 2.23694 : 3.6); this.set('speed', String(Math.round(sp))); this.set('unit', mph ? 'mph' : 'km/h'); this.set('gear', st.gear);
    $('rev').firstChild.style.transform = `scaleX(${st.rpm})`; $('rev').className = st.rpm > .9 ? 'hot' : ''; $('boost').firstChild.style.transform = `scaleX(${Math.max(0, car.boost)})`;
    this.t += dt; if (this.t < .06) return; this.t = 0; this.draw(car, yaw, st);
    if ((this.tick = (this.tick || 0) + 1) % 4 === 0) { const n = st.ride === 'car' ? this.w.roadName(car.pos.x, car.pos.z) : null, p = this.w.place(car.pos.x, car.pos.z), name = st.ride === 'plane' ? st.agl < 2 ? 'On the ground' : 'In flight' : st.ride === 'boat' ? 'On the water' : 'On the rails', on = car.wheels.some(w => w.g.road); this.set('road', st.ride !== 'car' ? p ? p.n : name : car.chute ? 'Coming in to land' : n?.[0] || (n?.[1] ? n[1] : on ? 'Unnamed road' : 'Off road')); this.set('ref', n?.[0] && n[1] ? n[1].split(';')[0] : ''); this.set('place', st.ride !== 'car' ? p ? name : '' : p ? p.n : ''); }
  }
  draw(car, yaw, st) {
    const g = this.g, W = this.c.width, zoom = W / (st.ride === 'plane' ? 1700 + Math.min(9000, Math.max(0, st.agl || 0) * 3.4 + car.speed * 16) : st.ride === 'boat' ? 620 + Math.min(2600, car.L * 7 + car.speed * 26) : st.ride === 'train' ? 700 + Math.min(1500, car.speed * 22) : 420 + Math.min(500, car.speed * 9)), px = car.pos.x, pz = car.pos.z; g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#e9e4d8'; g.fillRect(0, 0, W, W); g.lineCap = g.lineJoin = 'round'; const R = W / zoom;
    const T = [...this.w.near.values()].filter(t => t.mini && t.X < px + R && t.X + t.S > px - R && t.Zz < pz + R && t.Zz + t.S > pz - R);
    // heading up: +z forward maps to screen up
    const set = t => { g.setTransform(1, 0, 0, 1, W / 2, W * .62); g.rotate(yaw + Math.PI); g.scale(zoom, zoom); g.translate(t.X - px, t.Zz - pz); };
    if (st.ride === 'plane' || st.ride === 'boat') for (const t of this.w.far.values()) if (t.miniBg && t.X < px + R && t.X + t.S > px - R && t.Zz < pz + R && t.Zz + t.S > pz - R) { set(t); g.drawImage(t.miniBg, 0, 0, t.S, t.S); }
    for (const t of T) { set(t); g.drawImage(t.miniBg, 0, 0, t.S, t.S); }
    for (const pass of [0, 1]) for (const t of T) { set(t); for (const [r, p] of t.mini) { let [c, w] = STY[r]; if (!pass && r < 3) continue; if (zoom < .1 && r < 4) continue; if (st.ride === 'train' && r === 0) { c = '#20262c'; w = 2; } g.strokeStyle = pass ? c : '#8d8574'; g.lineWidth = (w * 2.1 + (pass ? 0 : 2.6)) / zoom; g.stroke(p); } }
    const dot = (x, z, c, s) => { const a = yaw + Math.PI, dx = (x - px) * zoom, dz = (z - pz) * zoom; let u = dx * Math.cos(a) - dz * Math.sin(a), v = dx * Math.sin(a) + dz * Math.cos(a); const cx = 0, cy = -W * .12, l = Math.hypot(u - cx, v - cy), m = W * .46; if (l > m) { if (s < 6) return; u = cx + (u - cx) / l * m; v = cy + (v - cy) / l * m; } g.beginPath(); g.arc(W / 2 + u, W * .62 + v, s, 0, 7); g.fillStyle = c; g.fill(); if (s > 6) { g.strokeStyle = '#101418'; g.lineWidth = 4; g.stroke(); } };
    g.setTransform(1, 0, 0, 1, 0, 0); const A = st.auto; if (A?.on && A.route && A.xz) { // the way ahead
      const r = A.route, X = A.xz; g.beginPath(); g.setTransform(1, 0, 0, 1, W / 2, W * .62); g.rotate(yaw + Math.PI); g.scale(zoom, zoom); let on = false; for (let i = Math.max(0, A.k - 2); i < r.n && r.s[Math.max(0, i - 1)] < A.s + R * 2.2; i++) { on ? g.lineTo(X[2 * i] - px, X[2 * i + 1] - pz) : g.moveTo(X[2 * i] - px, X[2 * i + 1] - pz); on = true; } g.strokeStyle = '#0a4da2'; g.lineWidth = 15 / zoom; g.stroke(); g.strokeStyle = '#2f8bff'; g.lineWidth = 9 / zoom; g.stroke(); g.setTransform(1, 0, 0, 1, 0, 0); }
    if (st.runs) for (const r of st.runs) { g.setTransform(1, 0, 0, 1, W / 2, W * .62); g.rotate(yaw + Math.PI); g.scale(zoom, zoom); g.beginPath(); g.moveTo(r.a.x - px, r.a.z - pz); g.lineTo(r.b.x - px, r.b.z - pz); g.strokeStyle = '#fff'; g.lineWidth = Math.max(70, 11 / zoom); g.stroke(); g.strokeStyle = '#20262c'; g.lineWidth = Math.max(45, 7 / zoom); g.stroke(); } g.setTransform(1, 0, 0, 1, 0, 0);
    for (const T of st.trains || []) for (const e of T.trail) if (((e.s / 9) | 0) % 2 === 0) dot(e.x, e.z, T.me ? '#0a4da2' : '#c21f2e', 4);
    for (const b of st.boats || []) dot(b.x, b.z, b.L > 30 ? '#c21f2e' : '#7a4a10', b.L > 30 ? 5.8 : 4); for (const c of st.cars) dot(c.x, c.z, '#5b6570', 4.5); if (st.goal) dot(st.goal.x, st.goal.z, '#ffcc00', 13);
    g.setTransform(1, 0, 0, 1, W / 2, W * .62); g.beginPath(); g.moveTo(0, -20); g.lineTo(14, 16); g.lineTo(0, 9); g.lineTo(-14, 16); g.closePath(); g.fillStyle = '#0a4da2'; g.strokeStyle = '#fff'; g.lineWidth = 5; g.stroke(); g.fill();
  }
}
