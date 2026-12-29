// Test helper, not loaded by the game. In the console: const { pilot } = await import('/dev/autopilot.js'); await pilot({...})
const A = window.anyroad;
// Worker timers are not throttled when the page is in the background
const tw = new Worker(URL.createObjectURL(new Blob(['onmessage=e=>setTimeout(()=>postMessage(e.data[0]),e.data[1])'])), {}), pend = new Map(); let wid = 0; tw.onmessage = e => { pend.get(e.data)(); pend.delete(e.data); };
const wait = ms => new Promise(r => { pend.set(++wid, r); tw.postMessage([wid, ms]); });
// Run a list of drives in the background; read window.results
export function suite(list) { window.results = {}; window.suiteDone = false; (async () => { for (const j of list) { try { const r = await pilot(j); for (const k of ['fps', 'maxDrop', 'cpu', 'roads']) delete r[k]; window.results[j.name] = r; } catch (e) { window.results[j.name] = String(e.stack || e); A.hold = false; A.blind = false; } } window.suiteDone = true; })(); }
export async function hop(p, h = 15.5) { A.hop(p); A.sky.set(h, p.lat < 0); const t = performance.now(); A.hold = true; while (A.mode === 'load' && performance.now() - t < 45000) { A.step(1); await wait(30); } return A.mode === 'drive'; }
// rank: minimum road class, dir: [east, north] preferred heading
export async function pilot({ lat, lon, name, rank = 3, dir = [0, 1], secs = 20, vmax = 25, hour, traffic = false, stay = false, debug = false }) {
  if (!stay && !(await hop({ lat, lon, name }, hour))) return { failed: document.getElementById('pSub').textContent };
  const { car, world: W, traffic: T, inp } = A; T.on = traffic; car.chute = false;
  let best = null, bd = 1e9; const X = stay ? car.pos.x : 0, Z = stay ? car.pos.z : 0;
  for (const t of W.near.values()) if (t.state === 3) t.paths.forEach(p => { if (p.rank < rank || p.kind > 3) return; for (const d of p.ow ? [p.ow] : [1, -1]) for (let i = 0; i < p.n - 1; i++) { const c = { t, p, dir: d, i }; T.seg(c); const e = (c.b[0] - c.a[0]) / c.len, n = -(c.b[1] - c.a[1]) / c.len, s = Math.hypot(c.a[0] - X, c.a[1] - Z) + (e * dir[0] + n * dir[1] < .3 ? 500 : 0); if (s < bd) { bd = s; best = c; } } });
  if (!best) return { failed: 'no road' };
  const L = { ...best, u: 0 }; T.seg(L); car.place(L.a[0], L.a[2] + .1, L.a[1], Math.atan2(L.b[0] - L.a[0], L.b[1] - L.a[1])); A.camS.yaw = Math.atan2(L.b[0] - L.a[0], L.b[1] - L.a[1]);
  const log = { secs: 0, dist: 0, off: 0, air: 0, maxDrop: 0, hits: 0, resets: 0, tunnel: 0, stuck: 0, minY: 1e9, maxY: -1e9, roads: new Set(), fps: [], worstMs: 0, end: 'time' };
  let px = car.pos.x, pz = car.pos.z, done = false, now = 0, best2 = 0, wall = performance.now(); const dt = 1 / 60; A.hold = true; A.blind = true; let ms = 0;
  const pump = () => { // steer towards a rabbit running along the road ahead
    const x = L.a[0] + (L.b[0] - L.a[0]) * L.u / L.len, z = L.a[1] + (L.b[1] - L.a[1]) * L.u / L.len; const want = 7 + car.speed * .55; let d = Math.hypot(x - car.pos.x, z - car.pos.z), g = 0;
    while (d < want && g++ < 60) { L.u += 1; while (L.u > L.len) { L.u -= L.len; if (++L.i >= L.p.n - 1) { L.i = L.p.n - 2; T.seg(L); if (!T.turn(L)) { log.end = 'road ends'; done = true; return; } } else T.seg(L); } d = Math.hypot(L.a[0] + (L.b[0] - L.a[0]) * L.u / L.len - car.pos.x, L.a[1] + (L.b[1] - L.a[1]) * L.u / L.len - car.pos.z); }
    const q = car.quat, yaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)), tx = L.a[0] + (L.b[0] - L.a[0]) * L.u / L.len, tz = L.a[1] + (L.b[1] - L.a[1]) * L.u / L.len, e = Math.atan2(tx - car.pos.x, tz - car.pos.z) - yaw, err = Math.atan2(Math.sin(e), Math.cos(e));
    let bend = 0, run = 0, ux = Math.sin(yaw), uz = Math.cos(yaw); for (let i = Math.max(0, L.i - 1); i < L.p.n - 1 && run < 20 + car.speed * 1.6; i++) { const a = T.pt(L, i), b = T.pt(L, i + 1), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; run += l; bend = Math.max(bend, 1 - ((b[0] - a[0]) * ux + (b[1] - a[1]) * uz) / l); } if (L.p.n - 1 - L.i < 4) bend = Math.max(bend, .35);
    const v = Math.min(vmax, bend > .06 ? 5.5 + 9 * Math.max(0, 1 - bend) : 99, 6 + 24 * Math.max(0, 1 - Math.abs(err) * 2.4)); A.keys.clear(); if (err > .035) A.keys.add('left'); if (err < -.035) A.keys.add('right'); if (Math.abs(err) < .12 && Math.random() > Math.abs(err) * 9) { A.keys.delete('left'); A.keys.delete('right'); } if (car.speed < v) A.keys.add('gas'); else if (car.speed > v + 3) A.keys.add('brake');
  };
  for (let n = 0; !done && n < secs * 60; n++) { // fixed 60 Hz, independent of display rate
    if (n % 30 === 0) { await wait(0); for (let g = 0; g < 200 && [...W.near.values()].some(t => t.state < 3 && (t.d ?? 0) < 700); g++) { W.update(car.pos.x, car.pos.z); await wait(25); } }
    pump(); const s0 = performance.now(); A.step(1, dt); ms = performance.now() - s0; log.cpu = (log.cpu || 0) + ms; if (ms > log.worstMs) log.worstMs = Math.round(ms); now = n * dt;
    const st = Math.hypot(car.pos.x - px, car.pos.z - pz); if (st > 12) log.resets++; else log.dist += st; px = car.pos.x; pz = car.pos.z;
    if (car.grounded && !car.wheels.some(w => w.g.road)) log.off += dt; if (!car.grounded) log.air += dt; if (car.hit > 1.5) { log.hits++; (log.hitAt ||= []).length < 4 && log.hitAt.push([+car.hit.toFixed(1), W.toLL(px, pz).lat.toFixed(5), W.toLL(px, pz).lon.toFixed(5)]); } if (car.wheels.some(w => w.g.tunnel && w.contact)) log.tunnel += dt; if (car.speed < 1 && now > 3) log.stuck += dt;
    log.minY = Math.min(log.minY, car.pos.y); log.maxY = Math.max(log.maxY, car.pos.y); log.roads.add(document.getElementById('road').textContent); log.secs = now; if (debug && n % 30 === 0) (log.trace ||= []).push(`${now.toFixed(1)} ${px.toFixed(1)},${car.pos.y.toFixed(1)},${pz.toFixed(1)} v${car.speed.toFixed(1)} g${car.grounded} ${car.wheels.map(w => w.g.h.toFixed(1) + (w.g.road ? 'r' : 't')).join(' ')} ${[...A.keys]}`);
  }
  A.hold = false; A.blind = false; A.keys.clear(); log.cpu = +(log.cpu / (secs * 60)).toFixed(2); log.roads = [...log.roads].slice(0, 8); log.fps = A.stat.fps | 0; for (const k of ['secs', 'dist', 'off', 'air', 'tunnel', 'stuck', 'minY', 'maxY']) log[k] = +log[k].toFixed(1); return log;
}
// Look at the loaded world from anywhere: shoot([lat, lon, height above sea], [lat, lon, height])
export function shoot(from, to, frames = 40) { const W = A.world, v = p => { const q = W.toXZ(p[0], p[1]); return new A.V3(q.x, p[2], q.z); }; A.eye = { pos: v(from), tgt: v(to) }; for (let i = 0; i < frames; i++) A.step(1, 1 / 60); }

// Drop on a list of [name, lat, lon, extra] and report how far from the chosen point the car ends up. Read window.drops
export function landings(list) {
  window.drops = {}; window.dropsDone = false; const C = A.car, W = A.world; (async () => { for (const [n, lat, lon, extra] of list) { try {
    const t0 = performance.now(); if (!(await hop({ lat, lon, name: n, ...extra }))) { window.drops[n] = 'REFUSED ' + document.getElementById('pSub').textContent; continue; } A.traffic.on = false;
    const g = C.goal || C.pos, tgt = W.toXZ(lat, lon), chute = C.chute; let t = 0; A.blind = true; while (C.chute && t < 25) { A.step(1, 1 / 60); t += 1 / 60; } let wet = 0; for (let i = 0; i < 90; i++) { A.step(1, 1 / 60); if (C.wheels.some(w => w.g.water)) wet = 1; } A.blind = false;
    const on = C.wheels.filter(w => w.g.road && w.contact).length; window.drops[n] = `${(on === 4 ? 'ok' : 'OFF(' + on + ')')} ${Math.hypot(C.pos.x - tgt.x, C.pos.z - tgt.z).toFixed(0)}m from pin, ${Math.hypot(C.pos.x - g.x, C.pos.z - g.z).toFixed(1)}m from goal, ${chute ? 'chute ' + t.toFixed(1) + 's' : 'direct'}${wet ? ' WET' : ''}, up ${(1 - 2 * (C.quat.x ** 2 + C.quat.z ** 2)).toFixed(2)}, load ${((performance.now() - t0) / 1000).toFixed(1)}s, ${W.roadName(C.pos.x, C.pos.z)?.join(' ') || '?'}`;
  } catch (e) { window.drops[n] = String(e.stack || e); } } window.dropsDone = true; A.hold = false; })();
}

// Autodrive whole trips from A to B at a fixed 60 Hz: trips([[name, from, to, seconds, options]]). Read window.trip
export function trips(list) {
  window.trip = {}; window.tripsDone = false; const C = A.car, W = A.world; (async () => { for (const [n, a, b, secs = 120, o = {}] of list) { try {
    const from = { lat: a[0], lon: a[1], name: n }, to = { lat: b[0], lon: b[1], name: 'B' }, r = o.free ? null : await A.findRoute(from, to), i0 = r ? Math.max(0, r.pts.findIndex((q, i) => r.s[i] >= (o.skip || 0))) : 0, p = r?.pts[i0] || a, q = r ? r.pts.find((q, i) => r.s[i] > r.s[i0] + 15) || r.pts[r.n - 1] : null;
    if (!(await hop({ lat: p[0], lon: p[1], name: n, acc: 12, ...(q ? { yaw: Math.atan2((q[1] - p[1]) * Math.cos(p[0] * Math.PI / 180), p[0] - q[0]) } : {}) }))) { window.trip[n] = 'no landing'; continue; }
    A.traffic.on = o.traffic !== false; A.blind = true; C.chute = false; const g = C.goal; if (g) { C.place(g.x, g.h, g.z, g.a); } A.auto.pace = o.pace || 1; A.auto.wild = !!o.wild; A.auto.setRoute(r); A.auto.start(C); A.traffic.setOrigin(p[0], p[1]);
    const L = { km: 0, hits: 0, big: 0, off: 0, air: 0, jumps: 0, stop: 0, top: 0, own: 0, ownMin: 99, cars: 0, k: 0, zero: 0, at: [], end: 'time' }; let px = C.pos.x, pz = C.pos.z, t = 0, ev = 0; const note = s => { if (L.at.length < 6) { const p = W.toLL(C.pos.x, C.pos.z); L.at.push(`${s}@${t.toFixed(0)}s ${p.lat.toFixed(5)},${p.lon.toFixed(5)}`); } };
    for (let i = 0; i < secs * 60; i++) {
      if (A.mode === 'load') { const t0 = performance.now(); while (A.mode === 'load' && performance.now() - t0 < 30000) { A.step(1); await wait(25); } px = C.pos.x; pz = C.pos.z; }
      if (i % 30 === 0) { await wait(0); for (let g = 0; g < 200 && [...W.near.values()].some(t => t.state < 3 && (t.d ?? 0) < 700); g++) { W.update(C.pos.x, C.pos.z); await wait(20); } }
      A.step(1, 1 / 60); t += 1 / 60; if (o.fine && t > o.fine[0] && t < o.fine[1]) (window.fine ||= []).push(`${t.toFixed(2)} y${C.pos.y.toFixed(2)} vy${C.vel.y.toFixed(1)} v${C.speed.toFixed(1)} ${C.wheels.map(w => (w.g.road ? 'r' : 't') + w.g.h.toFixed(2) + (w.contact ? '+' : '-')).join(' ')} hit${C.hit.toFixed(1)}`); const st = Math.hypot(C.pos.x - px, C.pos.z - pz); if (st > 6) { L.jumps++; note('jump'); } else L.km += st / 1000; px = C.pos.x; pz = C.pos.z; L.top = Math.max(L.top, C.speed * 3.6);
      if (C.hit > 1.5) { L.hits++; if (C.hit > 5) L.big++; note('hit' + C.hit.toFixed(1)); } if (C.grounded && C.offroad > 1) L.off += 1 / 60; if (!C.grounded) L.air += 1 / 60; if (C.speed < .5) L.stop += 1 / 60;
      if (o.trace && i % (o.trace * 60) === 0) { const y = A.auto.why || {}, p = W.toLL(C.pos.x, C.pos.z); (window.trace ||= []).push(`${t.toFixed(0)}s ${p.lat.toFixed(5)},${p.lon.toFixed(5)} y${C.pos.y.toFixed(1)} v${C.speed.toFixed(1)}/${(A.auto.v || 0).toFixed(1)} say[${y.say || ""}] lead${(y.lead || 0) > 1e3 ? '-' : y.lead?.toFixed(0)} end${y.end} e${(y.e || 0).toFixed(2)} away${(y.away || 0).toFixed(1)} s${A.auto.s?.toFixed(0)} hit${C.hit.toFixed(1)} g${C.grounded}`); }
      if (i % 60 === 0 && i > 300) { const y = Math.atan2(C.vel.x, C.vel.z), own = A.traffic.cars.filter(c => { const dx = c.x - px, dz = c.z - pz; return Math.hypot(dx, dz) < 420 && Math.abs(-dx * Math.cos(y) + dz * Math.sin(y)) < 45 && Math.abs(c.h - C.pos.y) < 12; }).length; L.k++; L.own += own; L.ownMin = Math.min(L.ownMin, own); if (!own) L.zero++; L.cars += A.traffic.cars.length; }
      if (o.halt && i > (o.after || 0) * 60 && (C.hit > 1.5 || L.off > (o.off ?? 1.2))) { A.blind = false; A.eye = null; for (let q = 0; q < 3; q++) A.step(1, 1 / 600); L.end = 'HALT'; C.goal = null; A.car.chute = false; A.eye = null; for (let q = 0; q < 1; q++) document.getElementById('toast').classList.remove('on'); const p = W.toLL(C.pos.x, C.pos.z); window.halted = { at: [p.lat.toFixed(5), p.lon.toFixed(5)], t: t.toFixed(1), y: C.pos.y, hit: C.hit, wheels: C.wheels.map(w => (w.g.road ? 'r' : 't' + w.g.cls) + w.g.h.toFixed(2)), why: { say: A.auto.say, lead: A.auto.lead, v: A.auto.v }, near: A.auto.ahead(C, 2, 0) && 'ok' }; break; }
      if (!A.auto.on) { L.end = r && !A.auto.route ? 'ARRIVED' : 'stopped'; break; }
    }
    if (r) L.left = Math.round(A.auto.route ? A.auto.left : 0); window.trip[n] = `${L.end} ${r ? 'route ' + (r.length / 1000).toFixed(1) + 'km ' : ''}drove ${L.km.toFixed(2)}km in ${t.toFixed(0)}s left ${L.left ?? '-'} top ${L.top.toFixed(0)}km/h | hits ${L.hits} big ${L.big} jumps ${L.jumps} off ${L.off.toFixed(1)}s air ${L.air.toFixed(1)}s stopped ${L.stop.toFixed(1)}s | cars on my road avg ${(L.own / (L.k || 1)).toFixed(1)} min ${L.ownMin} none ${L.zero}/${L.k}, all ${(L.cars / (L.k || 1)).toFixed(0)} | ${L.at.join(' ; ')}`;
  } catch (e) { window.trip[n] = String(e.stack || e); } if (o.halt) break; A.auto.clear(); A.blind = false; } window.tripsDone = true; if (!window.halted) A.hold = false; })();
}
