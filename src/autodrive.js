// Autodrive: finds a route from A to B on public OpenStreetMap routing servers, then drives it, keeping to its lane,
// slowing for bends and traffic. Without a destination it simply follows the road.
import { SPEED, light } from './lanes.js';
import { clamp, lonX, latY } from './geo.js';
import { race } from './wild.js';
import { Across, homeOf } from './across.js';

const SERVERS = ['https://router.project-osrm.org', 'https://routing.openstreetmap.de/routed-car'];
const G0 = { h: 0 }, wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const yawOf = q => Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
export const dist = (a, b) => { const k = Math.PI / 180, x = (b.lon - a.lon) * k * Math.cos((a.lat + b.lat) * k / 2), y = (b.lat - a.lat) * k; return Math.hypot(x, y) * 6371000; };

async function ask(path) {
  let err; for (const s of SERVERS) { const c = new AbortController(), t = setTimeout(() => c.abort(), 9000); try { const r = await fetch(s + path, { signal: c.signal }), j = await r.json(); if (j.code === 'Ok') return j; err = new Error(j.code || r.status); if (j.code === 'NoRoute' || j.code === 'NoSegment') break; } catch (e) { err = e; } finally { clearTimeout(t); } } throw err;
}
const ll = p => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`;
// Nearest drivable road anywhere in the world, for spots with none in sight
export async function nearestOnEarth(p) { const w = (await ask(`/nearest/v1/driving/${ll(p)}?number=1`)).waypoints[0]; return { lat: w.location[1], lon: w.location[0], d: dist(p, { lat: w.location[1], lon: w.location[0] }), name: w.name }; }

function unpack(s) { const out = []; let i = 0, a = 0, b = 0; const next = () => { let r = 0, k = 0, c; do { c = s.charCodeAt(i++) - 63; r |= (c & 31) << k; k += 5; } while (c >= 32); return r & 1 ? ~(r >> 1) : r >> 1; }; while (i < s.length) { a += next(); b += next(); out.push([a / 1e6, b / 1e6]); } return out; }
const WORD = { left: 'left', right: 'right', 'slight left': 'slightly left', 'slight right': 'slightly right', 'sharp left': 'sharp left', 'sharp right': 'sharp right', straight: 'straight on', uturn: 'back round' };
export async function findRoute(from, to, heading) {
  const long = dist(from, to) > 400000, hint = heading === undefined ? '' : `&bearings=${Math.round(((heading % 360) + 360) % 360)},70;&radiuses=60;unlimited`;
  const get = h => ask(`/route/v1/driving/${ll(from)};${ll(to)}?overview=full&geometries=polyline6&steps=${!long}${h}`);
  let j; try { j = await get(hint); } catch (e) { if (!hint) throw e; j = await get(''); } // the way the car faces is a preference, not a rule
  const r = j.routes[0], pts = unpack(r.geometry), n = pts.length, s = new Float64Array(n); for (let i = 1; i < n; i++) s[i] = s[i - 1] + dist({ lat: pts[i - 1][0], lon: pts[i - 1][1] }, { lat: pts[i][0], lon: pts[i][1] });
  let at = 0; const turns = []; for (const leg of r.legs) for (const st of leg.steps || []) { const m = st.maneuver, road = (st.name || st.ref || '').split(/[;,]/)[0].trim(); if (m.type === 'arrive') break; if (at > 0 && !((m.type === 'new name' || m.type === 'continue') && m.modifier === 'straight')) turns.push({ s: at, back: m.modifier === 'uturn' && !/roundabout|rotary/.test(m.type), text: (/roundabout|rotary/.test(m.type) ? `Roundabout${m.exit ? ', exit ' + m.exit : ''}` : m.type === 'merge' ? 'Merge' : m.type === 'on ramp' ? 'Take the ramp' : m.type === 'off ramp' ? 'Take the exit' : m.type === 'fork' ? `Keep ${/left/.test(m.modifier) ? 'left' : 'right'}` : `Turn ${WORD[m.modifier] || 'here'}`.replace('Turn straight', 'Straight')) + (road ? ` for ${road}` : '') }); at += st.distance; }
  const k = s[n - 1] / (r.distance || 1); for (const t of turns) t.s *= k; return { pts, s, n, length: s[n - 1], time: r.duration, turns, from, to };
}

export class AutoDrive {
  constructor(world, lanes) { this.w = world; this.l = lanes; this.on = false; this.route = null; this.pace = 1; this.wild = false; }
  setRoute(r) { this.route = r; this.k = 0; this.s = 0; this.left = r ? r.length : 0; this.origin(); }
  clear() { this.on = false; this.setRoute(null); }
  origin() { this.xz = null; const r = this.route, w = this.w; if (!r || !w.M) return; this.xz = new Float64Array(r.n * 2); for (let i = 0; i < r.n; i++) { let dx = lonX(r.pts[i][1]) - w.ox; dx -= Math.round(dx); this.xz[2 * i] = dx * w.M; this.xz[2 * i + 1] = (latY(r.pts[i][0]) - w.oy) * w.M; } }
  start(car) { this.pts = null; this.acc = 0; this.say = ''; this.blink = 0; this.on = true; this.cur = null; this.stuck = 0; this.lost = 0; this.fast = false; this.off = null; this.uturn = null; this.pass = null; this.gave = 0; this.rush = null; this.odo = 0; this.wheel = undefined; this.across = null; this.calm = 0; this.over = false; this.gentle = false; this.contra = null; this.otherSide = null; this.going = (car.vf || 0) > 3 ? yawOf(car.quat) : undefined; if (this.route) this.track(car, true); this.takeOver(car, yawOf(car.quat)); }
  stop() { this.on = false; this.patient = 0; }
  // Where along the route is the car? Looks a little either side of last time, or everywhere.
  track(car, wide) {
    const P = this.xz, r = this.route, px = car.pos.x, pz = car.pos.z; if (!P) return 1e9; let bd = 1e18, bk = this.k, bu = 0; const s0 = this.s, a = wide ? 0 : this.k; for (let i = Math.max(0, wide ? 0 : a - 40); i < r.n - 1; i++) { if (!wide) { if (r.s[i + 1] < s0 - 25) continue; if (r.s[i] > s0 + 32 + car.speed || (this.back2 && !this.back2.done && r.s[i] >= this.back2.s - .5)) break; } const ex = P[2 * i + 2] - P[2 * i], ez = P[2 * i + 3] - P[2 * i + 1], L2 = ex * ex + ez * ez || 1e-9, u = clamp(((px - P[2 * i]) * ex + (pz - P[2 * i + 1]) * ez) / L2, 0, 1), d = (P[2 * i] + ex * u - px) ** 2 + (P[2 * i + 1] + ez * u - pz) ** 2; if (d < bd) { bd = d; bk = i; bu = u; } }
    this.k = bk; this.s = r.s[bk] + (r.s[bk + 1] - r.s[bk]) * bu; this.left = r.length - this.s; return Math.sqrt(bd);
  }
  point(s) { const r = this.route, P = this.xz; s = clamp(s, 0, r.length); let i = this.k; while (i > 0 && r.s[i] > s) i--; while (i < r.n - 2 && r.s[i + 1] < s) i++; const u = clamp((s - r.s[i]) / (r.s[i + 1] - r.s[i] || 1), 0, 1), dx = P[2 * i + 2] - P[2 * i], dz = P[2 * i + 3] - P[2 * i + 1], d = Math.hypot(dx, dz) || 1; return { x: P[2 * i] + dx * u, z: P[2 * i + 1] + dz * u, dx: dx / d, dz: dz / d }; }
  // A point d metres on, in our lane of the road as the game draws it. h is the height expected there.
  ahead(d, h, yaw) {
    const L = this.l, off = this.off ?? 0;
    if (this.route && this.xz) {
      const q = this.point(this.s + d), y = Math.atan2(q.dx, q.dz), c = L.locate(q.x, q.z, h, y, 7, true); if (!c) return { x: q.x - q.dz * off, z: q.z + q.dx * off, dx: q.dx, dz: q.dz, h, rank: 0 };
      const m = L.at(c), al = m.dx * q.dx + m.dz * q.dz, o = al > 0 ? L.offset(c, q.x, q.z) : 0; if (Math.abs(o) > c.p.hw + 6) return { ...q, h, rank: 0 }; const p = L.at(c, al > 0 ? this.within(c.p) : 0); return { ...p, dx: q.dx, dz: q.dz, rank: c.p.rank, p: c.p, c: al > 0 ? c : null, ramp: c.p.hw < 4 && c.p.rank > 4 };
    }
    if (!this.cur) return null; const c = { ...this.cur }; if (!L.advance(c, d, 'main', 2)) return { ...L.at(c), end: true, rank: c.p.rank, p: c.p }; return { ...L.at(c, this.within(c.p)), rank: c.p.rank, p: c.p, c, ramp: c.p.hw < 4 && c.p.rank > 4 };
  }
  // our sideways position on road p: the lane we hold, scaled to roads wider or narrower than the one we are on
  within(p) { const want = this.l.lane(p, this.fast), here = this.here ? this.l.lane(this.here, this.fast) : want; return want + ((this.off ?? want) - here); }
  // Look along the road: sample the lane, then find every reason to slow down and take the strictest
  look(car, yaw, world) {
    const sp = Math.max(0, car.vf || 0), D = Math.min(190, 26 + sp * 5), step = 5, pts = []; let h = this.h, end = Infinity;
    for (let d = 0; d <= D; d += step) { const q = this.ahead(d, h, yaw); if (!q) break; if (q.end) { end = d; break; } q.d = d; h = q.h ?? h; pts.push(q); } if (pts.length < 2) return null;
    const why = [[1e9, '']], cap = [], push = this.push, slow = 1 - .2 * Math.min(2.6, car.slick || 0), A = 3.4 * Math.max(.8, Math.min(1.35, this.pace)) * slow, n = pts.length; /* gentler in the wet, and more so on snow */
    const bend = i => { const q = pts[i], a = pts[i - 1], b = pts[i + 1]; if (!a || !b) return 0; const a0 = Math.atan2(q.x - a.x, q.z - a.z), a1 = Math.atan2(b.x - q.x, b.z - q.z); q.turn = wrap(a1 - a0); return Math.abs(q.turn) / Math.max(2.5, Math.hypot(b.x - a.x, b.z - a.z) / 2 || 1); }, K = pts.map((_, i) => bend(i));
    for (let i = 0; i < n; i++) { // speed the road itself allows at each point
      const q = pts[i]; let v = (q.ramp ? 18 : SPEED[q.rank] || (this.rankv ??= 12)) * this.pace * push * (.55 + .45 * slow), w = ''; if (q.rank) this.rankv = SPEED[q.rank];
      if (i > 1 && i < n - 1) { const a = pts[i - 1], b = pts[i + 1], L = Math.hypot(b.x - a.x, b.z - a.z) / 2 || 1, k = Math.max(K[i] * .75, (K[i - 1] + 2 * K[i] + K[i + 1]) / 4); q.k = k; if (k > .003) { const u = Math.max(3.6, Math.sqrt(A / k)); if (u < v) { v = u; w = k > .02 ? 'Slowing for a bend' : ''; } }
        const g0 = (q.h - a.h) / (Math.hypot(q.x - a.x, q.z - a.z) || 1), g1 = (b.h - q.h) / (Math.hypot(b.x - q.x, b.z - q.z) || 1), c = (g0 - g1) / L; if (c > .004) v = Math.min(v, Math.sqrt(4.5 / c)); }
      cap.push([v, w]);
    }
    const stop = (at, text, v = 0) => { if (at > D + 5) return; why.push([Math.sqrt(v * v + 2 * 2.7 * Math.max(0, at)), text, at]); };
    if (this.route) { const l = this.left; why.push([Math.sqrt(2 * 2.2 * Math.max(.3, l - 5)), l < 220 ? 'Arriving' : '']); const b = this.back2; if (b && b.s - this.s < D) why.push([Math.sqrt(9 + 2 * 2.4 * Math.max(0, b.s - this.s - 6)), 'About to turn round', b.s - this.s]); } if (end < Infinity) stop(end - 6, 'Road ends');
    // red lights
    for (const q of pts) { const c = q.c; if (!c?.t.pathSig) continue; const j = c.i + 1, node = c.p.o + (c.dir > 0 ? j : c.p.n - 1 - j), sg = c.t.pathSig[node], to = q.d + c.len - c.u; if (!sg || c.len - c.u > step + .5) continue; const line = to - 12.4, st = light(sg, world.time); if (line < -2.5) { this.past = 26; continue; } if (this.past > 0 && to < this.past + 14) continue; if (st === 0 || (st === 1 && line > sp * sp / 7)) { stop(line, st ? 'Amber light' : 'Red light'); break; } }
    // anything on our line: people, trains, other cars
    const on = (x, z, y, w) => { let b = null, bd = w; for (const q of pts) { const dx = x - q.x, dz = z - q.z; if (Math.abs(dx) > 7 || Math.abs(dz) > 7 || Math.abs(y - q.h) > 3) continue; const f = dx * q.dx + dz * q.dz; if (Math.abs(f) > step * .6) continue; const s = Math.abs(-dx * q.dz + dz * q.dx); if (s < bd) { bd = s; b = [q.d + f, s, q]; } } return b; };
    for (const [x, z, y] of world.cross) { const b = on(x, z, y, 3); if (b && b[0] > 1) stop(b[0] - 6, 'Giving way to people crossing'); }
    for (const [x, z, y, v] of world.haz) { const b = on(x, z, y, 3.1); if (b && b[0] > 3) v ? stop(b[0] - 9, 'Following a tram', v) : stop(b[0] - 10, 'Waiting for a train'); }
    const swing = Math.abs(pts.slice(0, 10).reduce((a, q) => a + (q.turn || 0), 0)) > .6; // about to turn off: across whatever comes the other way
    let lead = 1e9, block = null; const mine = car.s.L, W = (car.s.W || .93) - .93, rank0 = pts[0].rank || 0; this.gave = Math.max(0, this.gave - .008); for (const c of world.cars) { if (Math.abs(c.x - car.pos.x) > D + 8 || Math.abs(c.z - car.pos.z) > D + 8) continue; const cl = c.L || 2.2, fx = Math.sin(c.yaw), fz = Math.cos(c.yaw); let b = null; for (const s of cl > 3 ? [-1, -.5, 0, .5, 1] : [-1, 0, 1]) { const e = on(c.x + fx * s * (cl - .9), c.z + fz * s * (cl - .9), c.h, 1.2 + (c.W || .9) * .62 + W); if (e && (!b || e[0] < b[0])) b = e; }
      if (!b && !c.loose && c.v > 1.5) { // drifting into our lane? act on where it will be, not where it is
        let q = null, bd = 90; for (const p of pts) { const d2 = (p.x - c.x) ** 2 + (p.z - c.z) ** 2; if (d2 < bd) { bd = d2; q = p; } } if (q && Math.abs(c.h - q.h) < 2.5 && fx * q.dx + fz * q.dz > .8) { const sx = -q.dz, sz = q.dx, side = (c.x - q.x) * sx + (c.z - q.z) * sz, drift = c.v * (fx * sx + fz * sz); if (Math.abs(drift) > .35 && side * drift < 0) { const t = Math.min(2.2, Math.abs(side) / Math.abs(drift)); b = on(c.x + sx * drift * t, c.z + sz * drift * t, c.h, 1.2 + (c.W || .9) * .62 + W); if (b) b[3] = 1; } } }
      if (!b && !c.loose && c.v > 1.2) { const bold = this.gave < 4 ? 1 : .42; // its road crosses ours: who gets there first? After a long wait a smaller gap will do, but never none
        const tr = c.p && c.seg !== 0 ? this.trail(c) : null; if (tr) { let hit = null; for (const q of pts) { if (q.d < mine + (sp < 2.5 ? .2 : 2) || q.d > 70) continue; /* from a standstill the metre before the bumper counts as well */ for (const p of tr) { const dx = q.x - p[0], dz = q.z - p[1]; if (dx > 2.6 || dx < -2.6 || dz > 2.6 || dz < -2.6 || Math.abs(p[2] - q.h) > 2.5) continue; const cs = p[3] * q.dx + p[4] * q.dz, join = cs > .82 && rank0 <= c.p.rank && fx * pts[0].dx + fz * pts[0].dz < .7; /* we turn into the road it is on */ if (cs > .82 && !join || (cs < -.9 && !(swing && fx * pts[0].dx + fz * pts[0].dz < -.8))) continue; hit = [q, p, join]; break; } if (hit) break; }
          if (hit) { const [q, p, join] = hit, theirs = Math.max(0, p[5] - cl) / c.v, ours = q.d / Math.max(3.5, sp), prior = rank0 > c.p.rank && !swing; if (theirs < ours + (prior ? -.6 : (join ? 2.6 : 1.5) * bold) && theirs > (sp < 2.5 && !prior ? Math.min(ours, Math.max(0, q.d - mine - 2) / 3) : ours) - Math.max((prior ? 1.4 : join ? 1.5 : 3) * bold, prior ? 0 : .35 + (cl * 2 + 2) / c.v) /* the time it takes to clear the spot with its whole length */ && !(c.goal < -1.5 && prior)) { stop(q.d - mine - 4.5, 'Giving way'); if (sp < .6) this.gave += .035; } } continue; }
        if (bold < 1) continue; for (const q of pts) { if (q.d < mine + 2 || q.d > 62) continue; const dx = q.x - c.x, dz = q.z - c.z, al = dx * fx + dz * fz; if (al < 0 || al > 64 || Math.abs(-dx * fz + dz * fx) > 2 || Math.abs(c.h - q.h) > 2.5) continue; const cs = fx * q.dx + fz * q.dz; if (cs > .82 || (cs < -.9 && !(swing && fx * pts[0].dx + fz * pts[0].dz < -.8))) continue; const theirs = (al - cl) / c.v, ours = q.d / Math.max(3.5, sp), prior = rank0 > c.p?.rank && !swing; if (theirs < ours + (prior ? -.6 : 1.5) && theirs > ours - (prior ? 1.4 : 2.6) && !(c.goal < -1.5 && prior)) { stop(q.d - mine - 4.5, 'Giving way'); if (sp < .6) this.gave += .035; } break; }
        continue;
      }
      if (!b || b[0] < 1.5) continue; const vc = c.loose ? 0 : c.v * (fx * b[2].dx + fz * b[2].dz); if (vc < -1 && b[1] > 1) continue; const gap = b[0] - (b[3] ? cl : 1) - mine - .8; if (b[0] < lead) { lead = b[0]; block = c; } why.push([Math.max(0, Math.max(0, vc) + (gap - 2.5 - sp * .9) * .55), gap < 12 + sp * 1.6 ? 'Following the car ahead' : '', gap]); }
    // work back from each point: how fast can we be now and still brake gently for it?
    for (let i = 0; i < n; i++) why.push([Math.sqrt(cap[i][0] ** 2 + 2 * 2.6 * Math.max(0, pts[i].d - 2)), cap[i][1]]); const best = why.reduce((a, b) => b[0] < a[0] ? b : a);
    return { pts, v: best[0], say: best[0] < sp + 3 || best[0] < 2 ? best[1] : '', lead, block, end, turn: pts.slice(2, 12).reduce((a, q) => a + (q.turn || 0), 0), k: pts[2]?.k || 0 };
  }
  // world: { cars, cross (people on crossings), haz (trains), time }
  update(dt, car, inp, world) {
    world.beg = null; if (!this.on || car.chute) return null; const yaw = yawOf(car.quat), sp = Math.max(0, car.vf || 0); this.h = car.pos.y - car.s.com; let away = 0; this.push = inp.gas > .3 ? 1.3 : 1; this.past = Math.max(0, (this.past || 0) - sp * dt); if (this.uturn) return this.turnRound(dt, car, inp, yaw);
    this.odo += sp * dt; { const w = this.lastYaw === undefined ? 0 : wrap(yaw - this.lastYaw) / Math.max(dt, .001); this.lastYaw = yaw; if (sp > 4 && Math.abs(w) < 1.5 && (this.going === undefined || Math.abs(wrap(yaw - this.going)) < 1.2)) this.going = yaw; } // the way we have been travelling: a spin does not change it
    if (this.route) {
      { const b = this.back2 = this.route.turns.find(t => t.back && !t.done && t.s > this.s - 8); if (b && this.s > b.s - 5 && sp < 7) { b.done = true; this.uturn = { to: yaw + Math.PI, go: 1, t: 0, all: 0, s: b.s + 6 }; this.rush = null; return this.turnRound(dt, car, inp, yaw); } } // the route itself turns back here
      away = this.track(car); if (away > 45) away = this.track(car, true); this.lost = away > 60 ? this.lost + dt : 0; if (this.lost > 2.5) { this.lost = 0; return 'lost'; }
      if (this.left < 9 || (this.left < 26 && sp < 1 && !this.say)) { this.on = false; inp.throttle = 0; inp.brake = 1; inp.wheel = null; return 'arrived'; }
    } else { this.beat = (this.beat || 0) + 1; if (this.cur && this.beat % 6 === 0 && this.keeps(car, yaw)) { } else if (!this.cur || this.beat % 6 === 0) { this.cx = car.pos.x; this.cz = car.pos.z; const road = this.cur && (this.l.nameOf(this.cur) || this.cur.road), c = this.onward(this.l.locate(car.pos.x, car.pos.z, this.h, this.facing(yaw), 4, false, road), yaw); if (c) { c.road = this.l.nameOf(c) || road; this.cur = c; } else if (!this.cur) return 'noroad'; } else this.l.advance(this.cur, sp * dt, 'main', 2); }
    // On the wrong half of the road? Keep going the same way, dodge what comes, and cross back at the first gap
    this.across ||= new Across(this, false); if ((this.look2 = (this.look2 || 0) + 1) % 6 === 0) this.astern(car, yaw); else if (this.contra) this.l.advance(this.contra, sp * dt, 'main', 2); this.over = !!this.contra; this.calm = this.over ? 0 : this.calm + dt;
    if (this.wild) { this.gentle = false; return race(this, dt, car, inp, world, yaw, sp); }
    if (this.over) this.gentle = true; else if (this.gentle && this.calm > .5) { this.gentle = false; this.rush = this.pts = null; this.takeOver(car, yaw); }
    if (this.gentle) return race(this, dt, car, inp, world, yaw, sp);
    if (!this.pts || (this.tick = (this.tick || 0) + 1) % 2 === 0) { const r = this.look(car, yaw, world); if (!r) return this.pts ? null : this.cur || this.route ? 'roadend' : 'noroad'; Object.assign(this, { pts: r.pts, vt: r.v, end: r.end, bend: r.turn, curve: r.k }); this.lead = r.lead; this.block = r.block; this.why = r; if (r.say !== this.say && (r.say || (this.quiet = (this.quiet || 0) + 1) > 20)) { this.say = r.say; this.quiet = 0; } }
    const pts = this.pts, near = pts[0], fx = Math.sin(yaw), fz = Math.cos(yaw);
    // no gap in the traffic for some time? Then somebody will let us in: these are the places they should leave free
    if (sp < 1.2 && /^(Giving way|Following the car)/.test(this.say)) this.patient = (this.patient || 0) + dt; else if (sp > 3.5 || !this.say) this.patient = Math.max(0, (this.patient || 0) - dt * 2); world.beg = this.patient > 3 ? pts.filter(q => q.d > 3 && q.d < 19) : null;
    // lane choice: keep to the slow lane, pass slower cars where there is a second one
    if (near.p) { let clear = true; for (const c of world.cars) { const dx = c.x - car.pos.x, dz = c.z - car.pos.z, f = dx * fx + dz * fz, s = Math.abs(-dx * fz + dz * fx); if (Math.abs(c.h - this.h) < 3 && s > 1.5 && s < 5.5 && f > -22 - Math.max(0, c.v - sp) * 3 && f < 26) clear = false; }
      const soon = this.route && this.next(), side = soon && soon.d < 90 + sp * 13 ? /left/i.test(soon.text) ? -1 : /right|exit|ramp/i.test(soon.text) ? 1 : 0 : 0;
      if (near.p.ow && near.p.hw > 4.6) { if (side) { const to = side < 0 !== this.l.left; if (to !== this.fast && clear) this.fast = to; } else if (!this.fast && this.lead < 24 + sp * 1.3 && this.block && this.block.v < sp + 2 && this.block.v > 2 && clear && this.end > 150) this.fast = true; else if (this.fast && clear && this.lead > 70) { if ((this.back = (this.back || 0) + dt) > 3) { this.fast = false; this.back = 0; } } else this.back = 0; } else this.fast = false;
      let want = this.l.lane(near.p, this.fast);
      // something has stopped dead in our lane on a two-way street: go round it when nothing is coming
      if (!near.p.ow && !this.pass && this.block && this.lead < 24 && sp < 5 && (this.block.loose || (this.block.v < .3 && !this.block.light && (this.dead = (this.dead || 0) + dt) > 3.2))) { const o = -want, free = !world.cars.some(c => { if (c === this.block) return false; const dx = c.x - car.pos.x, dz = c.z - car.pos.z, f = dx * fx + dz * fz, s = -dx * fz + dz * fx, me = this.l.offset(near.c || this.cur, car.pos.x, car.pos.z); return f > -8 && f < 85 && Math.abs(me + s - o) < 2.6 && Math.abs(c.h - this.h) < 3; }) && this.end > 60; if (free) this.pass = { c: this.block, t: 0 }; } else if (!this.block || this.block.v > .5) this.dead = 0;
      if (this.pass) { const c = this.pass.c, f = (c.x - car.pos.x) * fx + (c.z - car.pos.z) * fz; this.pass.t += dt; if (f < -(c.L || 2.2) - car.s.L - 2 || this.pass.t > 16 || near.p.ow) { this.pass = null; this.dead = 0; } else want = -want * .92; }
      if (this.route && this.left < 48 && near.p.rank < 7 && !this.pass) want = Math.sign(want || (this.l.left ? -1 : 1)) * Math.max(Math.abs(want), near.p.hw - (car.s.W || .93) - .35); // draw in to the kerb
      if (this.off === null || this.here !== near.p && Math.abs(want - (this.off ?? want)) < .2) this.off = want; if (this.here !== near.p && this.here) this.off = want + Math.max(-3, Math.min(3, this.l.offset(this.l.locate(car.pos.x, car.pos.z, this.h, yaw) || near.c || this.cur, car.pos.x, car.pos.z) - want)) * (near.p.ow ? 1 : 0); this.here = near.p; { const mv = want - this.off, sd = Math.sign(mv); let free = Math.abs(mv) < .25; if (!free && this.shy > 0) this.shy -= dt; else if (!free) { free = true; for (const c of world.cars) { const dx = c.x - car.pos.x, dz = c.z - car.pos.z, f = dx * fx + dz * fz, s = (-dx * fz + dz * fx) * sd, cv = c.loose ? 0 : c.v * (Math.sin(c.yaw) * fx + Math.cos(c.yaw) * fz), L = (c.L || 2.2) + car.s.L; if (Math.abs(c.h - this.h) < 3 && cv > -1 && s > .4 && s < Math.abs(mv) + (c.W || .9) + (car.s.W || .93) + .2 && f > -L - 2 - Math.max(0, cv - sp) * 2 && f < L + 3 + Math.max(0, sp - cv) * 2.2) { free = false; break; } } if (!free) this.shy = .3; } if (free) this.off += clamp(mv, -1.5 * dt, 1.5 * dt); } /* sideways only into empty road */ const mv = want - this.off; this.blink = Math.abs(mv) > .5 ? Math.sign(mv) : Math.abs(this.bend) > .55 ? -Math.sign(this.bend) : 0; }
    let v = this.vt; if (inp.stop > .3) v = Math.min(v, sp * .5);
    // steering: aim along the lane, corrected by how far off its line we are
    const look = clamp(3.6 + sp * .5, 5, 24) * (this.curve > .04 ? .8 : 1); let t = pts[pts.length - 1], run = 0; for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], L = Math.hypot(b.x - a.x, b.z - a.z), rel = (a.x - car.pos.x) * fx + (a.z - car.pos.z) * fz; if (i === 1) run = Math.max(-L, Math.min(L, rel)); if (run + L >= look) { const u = clamp((look - run) / (L || 1), 0, 1); t = { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u }; break; } run += L; }
    const tx = t.x - car.pos.x, tz = t.z - car.pos.z, e = wrap(Math.atan2(tx, tz) - yaw), D = Math.max(3.5, Math.hypot(tx, tz)), want = clamp(Math.atan(4 * car.s.base * Math.sin(e) / D), -.58, .58); this.wheel = (this.wheel ?? want) + clamp(want - (this.wheel ?? want), -2.6 * dt, 2.6 * dt); inp.wheel = this.wheel; if (Math.abs(e) > .3) v = Math.min(v, Math.max(3.8, 13 - 12 * Math.abs(e)));
    // pedals: ease on and off, like a careful driver
    const a = clamp((v - sp) * (v < sp ? 1.1 : .75), -6.5, 3), jerk = a < this.acc ? 14 : 5; this.acc += clamp(a - this.acc, -jerk * dt, jerk * dt); inp.throttle = this.acc > .05 ? clamp(this.acc / 3.4 + (sp > 5 ? .04 : .1), 0, 1) : 0; inp.brake = this.acc < -.35 && sp > .5 ? clamp(-this.acc / 9, 0, 1) : 0; inp.boost = false; inp.hand = false; if (v < .6 && sp < 1.2) { inp.throttle = 0; inp.hand = true; }
    this.v = v; const waiting = this.say && this.say !== 'Road ends' && v < 1; this.stuck = v > 2.5 && sp < .6 ? this.stuck + dt : 0; this.astray = car.grounded && car.offroad > 2 ? (this.astray || 0) + dt : 0; if (this.stuck > 3.5 || this.astray > 3) { this.stuck = this.astray = 0; return 'stuck'; }
    this.held = this.block && sp < .5 && this.lead < 14 && this.block.v < .5 && !this.block.light ? (this.held || 0) + dt : 0; if (this.held > 5) { this.block.gone = true; this.held = 0; } if (sp < 1.5 && (this.end < 9 || (this.end < 14 && !waiting))) { if (car.s.L > 3.2 || !near.p || near.p.ow) return 'roadend'; this.uturn = { to: yaw + Math.PI, go: 1, t: 0, all: 0 }; } return null;
  }
  // Turn round in the road: full lock forwards, then back, until we face the other way
  turnRound(dt, car, inp, yaw) {
    const u = this.uturn, s = this.l.left ? -1 : 1, err = wrap(u.to - yaw), v = car.vf || 0, fx = Math.sin(yaw), fz = Math.cos(yaw), L = car.s.L; u.t += dt; u.all += dt; this.say = 'Turning round'; this.blink = -s; inp.boost = inp.hand = false; inp.throttle = inp.brake = 0; this.pts = null;
    if (Math.abs(err) < .5) { if (u.s && this.route) { this.s = u.s; this.k = Math.max(0, this.route.s.findIndex(s => s > u.s) - 1); } this.uturn = null; this.cur = null; this.off = null; this.here = null; this.end = 1e9; this.acc = 0; this.going = undefined; this.contra = this.across = this.otherSide = null; return null; } if (u.all > 26) { this.uturn = null; return 'roadend'; }
    const edge = d => { for (const q of [-.7, .7]) { const g = this.w.ground(car.pos.x + fx * d + fz * q, car.pos.z + fz * d - fx * q, car.pos.y + .4, G0); if (!g.road && g.ok) return true; } return false; }; inp.wheel = s * u.go * .56;
    if (u.t > .7 && (u.t > 5.5 || car.hit > .4 || edge(u.go * (L + 1.2)))) { if (Math.abs(v) > .4) { v > 0 ? inp.brake = 1 : inp.throttle = .8; if (u.go > 0 && v < 1.2) { inp.brake = 0; inp.hand = true; } return null; } u.go = -u.go; u.t = 0; return null; }
    if (u.go > 0) inp.throttle = v < 2.2 ? .3 : 0; else inp.brake = v > -1.9 ? .55 : 0; return null;
  }
  // Pick up from wherever the car is in the road, at the speed it has; any change of lane then follows the usual rules
  takeOver(car, yaw) { this.off = this.here = null; this.acc = 0; const c = (car.vf || 0) > 4 && this.l.locate(car.pos.x, car.pos.z, car.pos.y - car.s.com, yaw); if (!c) return; const p = c.p, o = this.l.offset(c, car.pos.x, car.pos.z), lim = Math.max(.3, p.hw - (car.s.W || .93) - .3); if (Math.abs(o) > p.hw + 1) return; this.off = clamp(o, -lim, lim); this.here = p; this.fast = !!p.ow && p.hw > 4.6 && Math.abs(o - this.l.lane(p, true)) < Math.abs(o - this.l.lane(p, false)); }
  // Where another car is going: its lane, followed round the bends and through its next turn. [x, z, height, dx, dz, metres on]
  trail(c) {
    const L = this.l, D = Math.min(80, 10 + c.v * 3.8), P = []; if (Math.abs(c.x - this.w.px) > 170 || Math.abs(c.z - this.w.pz) > 170) return P; let p = c.p, dir = c.dir, t = c.t, i = c.i, u = c.u, s = 0; for (let g = 0; g < 60 && s < D; g++) { const k = (p.o + (dir > 0 ? i : p.n - 1 - i)) * 3, m = (p.o + (dir > 0 ? i + 1 : p.n - 2 - i)) * 3, a = t.pathPts, ex = a[m] - a[k], ez = a[m + 1] - a[k + 1], l = Math.hypot(ex, ez) || .01, dx = ex / l, dz = ez / l, o = c.off || 0;
      for (; u < l && s < D; u += 3.5, s += 3.5) P.push([a[k] + t.X + dx * u - dz * o, a[k + 1] + t.Zz + dz * u + dx * o, a[k + 2] + (a[m + 2] - a[k + 2]) * u / l, dx, dz, s]); u -= l; if (++i >= p.n - 1) { const n = c.nx; if (!n || p === n.p) break; p = n.p; dir = n.dir; t = n.t; i = n.i; } } return P;
  }
  // Still on the road we were following? Then stay with it, also where another one starts out right beside it
  keeps(car, yaw) { const c = this.cur, L = this.l; if (c.anti || c.t.dead) return false; const m = L.at(c), d = (car.pos.x - m.x) * m.dx + (car.pos.z - m.z) * m.dz; if (Math.abs(d) > 40) return false; if (d >= 0) { if (!L.advance(c, d, 'main', 2)) return false; } else { c.u += d; while (c.u < 0 && c.i > 0) { c.i--; L.seg(c); c.u += c.len; } c.u = Math.max(0, c.u); } const e = L.at(c); return Math.abs(L.offset(c, car.pos.x, car.pos.z)) < c.p.hw + .5 && Math.abs(e.h - this.h) < 2.5 && Math.hypot(e.x - car.pos.x, e.z - car.pos.z) < c.p.hw + 3 && e.dx * Math.sin(yaw) + e.dz * Math.cos(yaw) > .75; }
  get road() { const c = this.route ? null : this.cur, n = c && (this.l.nameOf(c) || c.road); return n ? n[0] || n[1] : ''; } // what the road we are following is called
  facing(yaw) { return this.going !== undefined && Math.abs(wrap(yaw - this.going)) > 1.9 ? this.going : yaw; }
  // Is the road under the wheels one-way, against us?
  astern(car, yaw) { const y = this.facing(yaw), own = this.route ? (q => this.l.locate(q.x, q.z, this.h, Math.atan2(q.dx, q.dz), 7, true))(this.point(this.s)) : this.cur; if (own && !own.anti) { const e = this.l.at(own); if (e.dx * Math.sin(y) + e.dz * Math.cos(y) > .3 && Math.abs(this.l.offset(own, car.pos.x, car.pos.z)) < own.p.hw + .4) { if (this.contra) { this.contra = this.otherSide = null; if (this.rush) this.rush.at = null; } return; } } const c = this.l.locate(car.pos.x, car.pos.z, this.h, y); if (!c || this.going === undefined) return; const m = this.l.at(c), off = Math.abs(this.l.offset(c, car.pos.x, car.pos.z)); if (off > c.p.hw + .6) return; if (c.p.ow && m.dx * Math.sin(y) + m.dz * Math.cos(y) < (this.contra ? -.5 : -.88) && Math.abs(Math.sin(yaw - y)) < .5) { if (!this.contra && (this.doubt = (this.doubt || 0) + 1) < 5) return; this.doubt = 0; if (this.route) { const q = this.point(this.s); if (q.dx * Math.sin(y) + q.dz * Math.cos(y) < .8) return; } if (!this.contra) { this.otherSide = null; if (this.rush) this.rush.at = null; } this.l.about(c); c.anti = true; this.contra = c; } else { this.doubt = 0; if (this.contra) { this.contra = this.otherSide = null; if (this.rush) this.rush.at = null; } } }
  // A one-way road that runs against us is not one to follow: stay with our own half beside it, or carry on along it regardless
  onward(c, yaw) { if (!c || !c.p.ow || this.going === undefined) return c; const m = this.l.at(c), y = this.facing(yaw); if (m.dx * Math.sin(y) + m.dz * Math.cos(y) > -.3) return c; const h = homeOf(this.l, c, y); if (h) return h; const k = this.cur; if (k && !k.anti) { const e = this.l.at(k), o = this.l.offset(k, this.cx, this.cz); if (e.dx * Math.sin(y) + e.dz * Math.cos(y) > .3 && Math.abs(o) < k.p.hw + 7) return null; } this.l.about(c); c.anti = true; return c; }
  next() { const t = this.route?.turns.find(t => t.s > this.s + 4); return t && { d: t.s - this.s, text: t.text }; }
  eta() { const r = this.route; return r ? r.time * this.left / r.length / (this.wild ? 2.1 : this.pace) : 0; }
}

// Gentle lane keeping for a human driver who has let go of the wheel: follows the bend, keeps whatever line they chose
export function assist(lanes, car, st) {
  const yaw = yawOf(car.quat), sp = car.speed; if (sp < 5 || car.vf < 4 || car.grounded < 3) { st.off = null; return 0; } const c = lanes.locate(car.pos.x, car.pos.z, car.pos.y - .5, yaw, .6); if (!c) { st.off = null; return 0; }
  const h = lanes.at(c), e0 = wrap(Math.atan2(h.dx, h.dz) - yaw); if (Math.abs(e0) > .55) { st.off = null; return 0; } const off = lanes.offset(c, car.pos.x, car.pos.z), lim = Math.max(.4, c.p.hw - 1.3); if (st.off === null || st.p !== c.p && Math.abs(st.off - off) > 1.5) st.off = off; st.p = c.p; st.off = clamp(st.off, -lim, lim);
  const d = clamp(4 + sp * .55, 7, 26); if (!lanes.advance(c, d, 'main', 1)) return 0; const t = lanes.at(c, st.off), e = wrap(Math.atan2(t.x - car.pos.x, t.z - car.pos.z) - yaw); return clamp(Math.atan(4 * car.s.base * Math.sin(e) / d), -.3, .3);
}
