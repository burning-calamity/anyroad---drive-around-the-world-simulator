import * as THREE from 'three';
import { World } from './world.js';
import { Sky, env } from './sky.js';
import { CarBody, SPECS } from './physics.js';
import { CarModel } from './carmesh.js';
import { TrainDriver, TRAINS } from './rail.js';
import { RailNav } from './railnav.js';
import { railRoute } from './railroute.js';
import { Journey } from './journey.js';
import { Plane, PLANES } from './flight.js';
import { PlaneModel, cockpit } from './planemesh.js';
import { nearestRail, nearestRunway } from './places.js';
import { Effects } from './effects.js';
import { Traffic } from './traffic.js';
import { Lanes } from './lanes.js';
import { Film, Body, Swarm } from './film.js';
import { Volume } from './volume.js';
import { Relief } from './relief.js';
import { Sea, Spray } from './sea.js';
import { Probe } from './probe.js';
import { Meter } from './gpu.js';
import { lit } from './shade.js';
import { Recorder, FPS, SHOTS, SHUTTER } from './record.js';
import { Grass } from './grass.js';
import { Photo } from './photo.js';
import { Models } from './models.js';
import { Trains } from './trains.js';
import { People, Parked } from './people.js';
import { Planes } from './planes.js';
import { Boats } from './boats.js';
import { boatMaterial, BoatModel } from './boatmesh.js';
import { Ship, SHIPS } from './ship.js';
import { seaRoute, nearestWater, SeaNav } from './searoute.js';
import { barred } from './across.js';
import { Ribbon } from './ribbon.js';
import { Rain } from './rain.js';
import { ground } from './rock.js';
import { Vapour } from './vapour.js';
import { Fronts } from './fronts.js';
import { AutoDrive, findRoute, nearestOnEarth, assist, dist } from './autodrive.js';
import { Sound } from './audio.js';
import { Sprint, GATES } from './sprint.js';
import { Hud } from './hud.js';
import { Globe, SPOTS, search } from './map.js';
import { clamp, damp, lerp } from './geo.js';

const $ = id => document.getElementById(id), body = document.body;
const PAINT = ['#c8161d', '#f2a900', '#0c5f4a', '#1d57b8', '#e8e8e4', '#17191c', '#d9541e'];
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('anyroad.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('anyroad.' + k, JSON.stringify(v)); } catch { /* private mode */ } } };
const kept = store.get('opt', {}); if (!kept.fly && kept.drive === 'real') kept.fly = 'real'; // one setting for both, before there were two
const opt = Object.assign({ fly: 'easy', wind: 'auto', drift: 1, car: 'coupe', color: PAINT[0], unit: /^en-(US|GB)/.test(navigator.language) ? 'mph' : 'kmh', sat: 0, q: matchMedia('(pointer: coarse)').matches ? 0 : 1, traffic: 1, sound: 1, hour: 15.5, drive: 'easy', pace: 1, life: 1, real: 1, ride: 'car', train: 'local', plane: 'prop', boat: 'speed', from: 'runway', stick: 0, sky: 'fair', times: 0 }, kept);
if (!SPECS[opt.car]) opt.car = 'coupe'; if (!TRAINS[opt.train]) opt.train = 'local'; if (!PLANES[opt.plane]) opt.plane = 'prop'; if (!SHIPS[opt.boat]) opt.boat = 'speed'; if (!/^(car|train|plane|boat)$/.test(opt.ride)) opt.ride = 'car';
const save = () => store.set('opt', opt);

// ---------------------------------------------------------------- renderer
const renderer = new THREE.WebGLRenderer({ canvas: $('gl'), antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.03; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.autoClear = false;
const rec = new Recorder(renderer.domElement); // films of the drive
const scenes = { near: new THREE.Scene(), far: new THREE.Scene() };
const cam = new THREE.PerspectiveCamera(60, 1, .25, 6500), farCam = new THREE.PerspectiveCamera(60, 1, 60, 90000);
cam.layers.enable(1); farCam.layers.enable(1); // layer 1: whatever has no mirror image in the water
const meter = new Meter(renderer), sky = new Sky(renderer, scenes), volume = new Volume(renderer), post = new Film(renderer, meter, volume), probe = new Probe(renderer, scenes, volume), world = new World(renderer, scenes), relief = new Relief(renderer, world), sea = world.sea = new Sea(renderer), spray = new Spray(scenes.near), fx = new Effects(scenes.near), grass = new Grass(scenes.near, world), photos = new Photo(renderer, world), models = new Models(scenes.near, world), boats = new Boats(scenes.near, world, sea), lanes = new Lanes(world), traffic = new Traffic(scenes.near, world, lanes), auto = new AutoDrive(world, lanes), trains = new Trains(scenes.near, world), people = new People(scenes.near, world, lanes), parked = new Parked(scenes.near, world), planes = new Planes(scenes, world), ribbon = new Ribbon(scenes.near), fronts = new Fronts(scenes.near, world), rain = new Rain(scenes, world), vapour = post.air = new Vapour(renderer, volume, scenes.near), sound = new Sound(), hud = new Hud(world);
let model; const car = new CarBody(SPECS[opt.car]);
// What the player is in: `ride` names it and `me` is the thing itself. All four answer to pos, vel, quat, speed and vf
const driver = new TrainDriver(trains), plane = new Plane(world, planes); const ship = new Ship(world, boats, sea); let ride = 'car', me = car, craft = null, hull = null; const cab = cockpit(); cam.add(cab); scenes.near.add(cam); trains.puff = (...a) => fx.puff(...a);
function buildCraft() { craft?.dispose(); plane.set(opt.plane); craft = new PlaneModel(opt.plane, opt.color); scenes.near.add(craft.group); }
function buildHull() { hull?.dispose(); ship.set(opt.boat); hull = new BoatModel(opt.boat, opt.color, boats.mat ||= boatMaterial()); scenes.near.add(hull.group); }
function setRide(r) { if (r !== 'train') driver.leave(); if (r !== 'plane') { craft?.dispose(); craft = null; } if (r !== 'boat') { hull?.dispose(); hull = null; ship.nav = null; ship.auto = false; } ride = r; me = { car, train: driver, plane, boat: ship }[r]; boats.me = r === 'boat' ? ship : null; if (r === 'plane' && !craft) buildCraft(); if (r === 'boat' && (!hull || ship.id !== opt.boat)) buildHull(); model.group.visible = r === 'car'; body.dataset.ride = r; if (r !== 'car') { auto.stop(); autoUI(); goal.visible = false; ribbon.m.visible = false; } $('resetLabel').textContent = { car: 'Back to road', train: 'Change ends', plane: 'Level out', boat: 'Open water' }[r]; $('autoLabel').textContent = r === 'car' ? 'Autodrive' : 'Autopilot'; document.querySelectorAll('#modes button').forEach(b => b.classList.toggle('on', b.dataset.act === r)); range(); }
// planes see further, but from high up the streets no longer matter
function range() { const b = [900, 1700, 2600][opt.q], h = ride === 'plane' ? plane.agl || 0 : 0; world.high = h; world.radius = ride !== 'plane' ? b : h > 5000 || me.speed > 420 ? 1 : h > 2400 ? 650 : h > 120 ? Math.min(3000, b * 1.35) : b; const top = h > 5000; world.farTex = ride === 'plane' && opt.q > 0 && !top ? 2048 : 1024; world.farRadius = [13000, 19000, 26000][opt.q] * (top ? 1.75 : 1); volume.fog.uReach.value = world.farRadius; world.liteR = [0, 9000, 13000][opt.q]; } // from high up one sees further
function buildCar() { model?.dispose(); car.setSpec(SPECS[opt.car]); model = new CarModel(opt.car, SPECS[opt.car], opt.color); model.group.visible = ride === 'car'; scenes.near.add(model.group); }
world.capMat = w => relief.mat(w); world.onLand = t => relief.touch(t.far); for (const o of [...[...Object.values(traffic.f.k), ...Object.values(parked.f.k)].map(k => k.m), people.m, grass.m, fx.pts, ...scenes.near.children.filter(o => o.renderOrder >= 4)]) o.layers.set(1);
post.movers.push(new Body(() => ride === 'car' ? model?.group : ride === 'plane' ? craft?.group : ride === 'boat' ? hull?.group : null), new Swarm(() => [...Object.values(traffic.f.k).map(k => k.m), ...Object.values(trains.im), ...Object.entries(planes.im).filter(([k]) => k.endsWith('near')).map(e => e[1])]));
{ const s = renderer.shadowMap, f = s.render; s.render = function (l, ...a) { if (l.length && meter.on && meter.cur) { const n = meter.cur.name; meter.start('Soft shadows'); f.call(this, l, ...a); meter.start(n); } else f.call(this, l, ...a); }; }
sky.onSet = s => { volume.sun(s.moonlit ? s.lightDir : env.uSun.value, s.moon, s.amb, s.strength, s.tint); volume.fog.uFog.value = s.fog; sea.light(s); sea.blow(blowing()); relief.light(s.lightDir); renderer.toneMappingExposure = s.exposure; };
sky.onEnv = t => { scenes.far.environment = t; scenes.far.environmentIntensity = 1; probe.reset(); }; sky.wx.gust = opt.wind; sky.wx.pace = opt.drift; sky.weather = opt.sky; sky.set(opt.hour); buildCar();
models.changed = () => { fronts.at = null; $('modCredit').hidden = !models.got.size; };
world.onTile = t => { if (t.far) return hud.addFar(t); lanes.addTile(t); traffic.addTile(t); trains.addTile(t); hud.addTile(t); };
world.onDrop = t => { if (!t.far && t.endKeys) { lanes.dropTile(t); traffic.dropTile(t); trains.dropTile(t); people.dropTile(t); } };
const life = on => { trains.on = people.on = planes.on = boats.on = on; };
function quality() { const q = opt.q; range(); fronts.scale = [.5, 1, 1.3][q]; fronts.at = null; world.grid = [192, 288, 320][q]; world.tex = [1024, 2048, 2048][q]; renderer.setPixelRatio(Math.min(devicePixelRatio, [1, 1.5, 2][q])); size(); }
let fixed = null;
function size() { if (rec?.on) record(); if (fixed) { renderer.setPixelRatio(1); renderer.setSize(...fixed, false); } else renderer.setSize(innerWidth, innerHeight, false); post.on = opt.q > 0; grass.on = opt.q > 0; sky.wide.castShadow = opt.q > 0; if (post.on) post.size(renderer.domElement.width, renderer.domElement.height, 4); else post.free(); sky.mesh.visible = !post.on; lit.uMir.value = post.on ? 0 : 1; cam.aspect = farCam.aspect = renderer.domElement.width / renderer.domElement.height; }
addEventListener('resize', size); quality(); traffic.on = !!opt.traffic; life(!!opt.life); sound.on = !!opt.sound; world.setSat(!!opt.sat); $('satCredit').hidden = !opt.sat; car.handle(opt.drive); plane.easy = opt.fly !== 'real'; pacing();

const sprint = new Sprint(scenes.near, world, {
  tick: n => { hud.toast(n ? String(n) : 'Go!', 900); sound.tone(n ? 520 : 1040, n ? .15 : .4, .25); },
  gate: n => { sound.chime(n); hud.toast(n === GATES - 1 ? 'Last beacon' : `${GATES - n} to go`, 1100); },
  done: (t, par, medal) => { sound.chime(4); const r = t / par, best = store.get('best', 9), rec = r < best; if (rec) store.set('best', r); hud.toast(`${medal ? medal + ' medal' : 'Finished'} in ${t.toFixed(1)} s\nTarget was ${par.toFixed(1)} s${rec && best < 9 ? '. Your best run yet' : ''}`, 6000); raceUI(); },
  lost: () => { hud.toast('No more roads to send you to. Sprint ended.'); raceUI(); },
});
const raceUI = () => { $('race').hidden = !sprint.on; $('sprintLabel').textContent = sprint.on ? 'End sprint' : 'Sprint'; };
const goal = sprint.b.clone(); scenes.near.add(goal); goal.visible = false; // light column over an autodrive destination

// ---------------------------------------------------------------- state
let mode = 'menu', paused = false, view = 0, here = null, loadT0 = 0, landing = null, lastGood = null, swim = 0, wedged = 0;
const look = { yaw: 0, pitch: 0, idle: 9, drag: false }, camS = { yaw: 0, y: 0, pos: new THREE.Vector3(), tgt: new THREE.Vector3(), shake: 0, dist: 6.5 };
const yawOf = q => Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
const headingOf = r => Math.atan2(r.tx, r.tz);
// Turn "this road" into an exact place to put a car: the proper lane, facing the way that lane runs
function slot(r, yaw) {
  if (!r.t?.paths) { const a = headingOf(r); return { x: r.x, z: r.z, h: r.h, a: yaw !== undefined && Math.cos(a - yaw) < 0 ? a + Math.PI : a }; }
  let c = lanes.cursor(r.t, r.j, r.x, r.z, yaw ?? headingOf(r)); if (yaw === undefined && !c.p.ow) { const o = lanes.cursor(r.t, r.j, r.x, r.z, headingOf(r) + Math.PI), run = c => { const k = { ...c }; let d = 0; while (d < 400 && lanes.advance(k, 40, 'main', 1)) d += 40; return d; }; if (run(o) > run(c)) c = o; } // two-way road: face the way that goes further
  const p = lanes.at(c, lanes.lane(c.p)); return { x: p.x, z: p.z, h: p.h + .07, a: Math.atan2(p.dx, p.dz), c };
}
// Is a spot open to the sky and level across the whole car? Another road's edge or a deck overhead would tip it over.
function flat(s) {
  const dx = Math.sin(s.a), dz = Math.cos(s.a), at = (f, r) => world.ground(s.x + dx * f - dz * r, s.z + dz * f + dx * r, 1e5, { h: 0 }).h;
  if (Math.abs(at(0, 0) - s.h) > .6) return false;
  for (const f of [-3.5, -1.4, 1.4, 3.5]) { const l = at(f, -1.5), r = at(f, 1.5); if (Math.abs(l - r) > .4 || Math.abs((l + r) / 2 - s.h) > .5 + Math.abs(f) * .32) return false; } return true;
}
// The nearest good touchdown along the lane, or the spot itself, to be set down on directly
function touchdown(s) {
  if (!s.c || flat(s)) return s; const c = { ...s.c };
  for (let d = 0; d < 90 && lanes.advance(c, 9, 'main', 1); d += 9) { const p = lanes.at(c, lanes.lane(c.p)), q = { x: p.x, z: p.z, h: p.h + .07, a: Math.atan2(p.dx, p.dz), c }; if (flat(q)) return q; }
  return { ...s, direct: true };
}

let cont = null, seek = 0, primed = 0;
// Have every shader translated while the map loads, not at the moment its first car, train or airliner turns up
function warm() { const was = renderer.getRenderTarget(); for (const [s, c, t] of [[scenes.near, cam, post.near], [scenes.far, farCam, post.far]]) { renderer.setRenderTarget(post.on ? t : null); renderer.compile(s, c); } renderer.setRenderTarget(was); }
function hop(p, carry = null) { // carry: arrive already driving, instead of by parachute
  sound.start(); mode = 'load'; body.classList.remove('menu'); body.classList.add('loading'); $('load').hidden = false; $('loadT').textContent = p.name || 'Unfolding the map'; $('loadS').textContent = carry ? ride === 'plane' ? 'Loading the next stretch of country' : ride === 'train' ? 'Loading the next stretch of line' : ride === 'boat' ? 'Loading the next stretch of water' : 'Loading the next stretch of road' : 'Laying roads and raising hills'; bar(0);
  sprint.stop(); raceUI(); fx.clear(); grass.clear(); fronts.clear(); photos.reset(); models.clear(); setRide(p.ride || 'car'); here = p; cont = carry; seek++; landing = null; lastGood = null; hold.off = null; world.setTunnel(false); world.setOrigin(p.lat, p.lon); lanes.setOrigin(p.lat, p.lon); traffic.setOrigin(p.lat, p.lon); trains.setOrigin(p.lat, p.lon); people.setOrigin(); planes.setOrigin(); boats.setOrigin(); auto.origin(); peakT = 0; volume.reset(); relief.reset(); post.resetMotion(); sea.trail = []; sea.place(p.lat); sky.set(opt.hour, p.lat < 0); warm(); loadT0 = performance.now(); car.pos.set(0, 0, 0); car.vel.set(0, 0, 0); car.goal = null; if (ride === 'plane') { plane.pos.set(0, 0, 0); plane.agl = 0; range(); } if (ride === 'boat') ship.start(0, 0, 0, 0);
  history.replaceState(null, '', `#${p.lat.toFixed(5)},${p.lon.toFixed(5)}`);
}
const bar = v => { $('load').querySelector('.bar i').style.transform = `scaleX(${v})`; };
function loading() {
  world.update(0, 0); const t = (performance.now() - loadT0) / 1000, v = world.progress(0, 0, 700); bar(.05 + v * .95);
  if (t > 9) $('loadS').textContent = world.errors ? 'The map server is slow to answer. Still trying.' : 'Dense area, nearly there';
  const all = [...world.near.values()], home = world.tileAt(0, 0);
  if (primed < 1 && v > .3) { primed = 1; warm(); } else if (primed < 2 && v > .75 && home?.state === 3 && home.H) { primed = 2; cam.position.set(0, home.H[home.H.length >> 1] + 90, 0); cam.lookAt(400, cam.position.y - 60, 300); cam.updateMatrixWorld(); farCam.position.copy(cam.position); farCam.quaternion.copy(cam.quaternion); farCam.updateMatrixWorld(); sky.update(0, cam.position, cam.position, 0, 90); volume.look(cam); draw(0); post.resetMotion(); } // a first picture nobody sees, so that everything is ready when the curtain goes up
  if (t > 45 && !(home?.state === 3) && (t > 150 || performance.now() - (world.lastNews || 0) > 40000)) return fail( // slow is fine as long as something keeps arriving
    'That area would not load. Check your connection and try again.');
  if (!(v >= .999 || (t > 25 && home?.state === 3)) || !home?.H) return;
  if (ride !== 'car') return board(t);
  const r = cont?.y !== undefined ? world.nearestRoad(0, 0, null, false, cont.y) : here.any ? world.nearestRoad(0, 0, null, true) : world.roadAt(0, 0, clamp(here.acc ?? 25, 10, 400), here), g = world.ground(0, 0, 1e5, { h: 0 });
  if (!r && all.some(t => t.state < 3) && t < 25) return;
  if ((!r || r.d > 1500) && !here.sought) { // nothing in sight: ask a routing server where the nearest road is, then go there
    const p = here, me = seek; p.sought = true; loadT0 = performance.now(); $('loadS').textContent = 'No road in sight. Looking for the nearest one';
    nearestOnEarth(p).then(n => { if (me !== seek || mode !== 'load') return; if (n.d > 4e5) return fail(`The nearest road is ${away(n.d)} away. Pick a spot on land.`); if (n.d > 900) hop({ ...p, lat: n.lat, lon: n.lon, acc: 20, any: false, rank: undefined, br: undefined, sub: `Nearest road, ${away(n.d)} from your pin` }); else p.sure = true; }, () => { p.sure = true; }); return;
  }
  if (here.sought && !here.sure && (!r || r.d > 1500) && t < 12) return;
  if (!r && g.water) return fail('That is open water with no road nearby. Pick a spot on land.');
  landing = r && r.d < 2600 ? { ...(cont || r.tunnel ? slot(r, cont?.yaw ?? here.yaw) : touchdown(slot(r, here.yaw))), tunnel: r.tunnel } : { x: 0, z: 0, h: g.h, a: 0 }; const a = landing.a, dx = Math.sin(a), dz = Math.cos(a); car.boost = 1; lastGood = { ...landing };
  if (cont || landing.tunnel || landing.direct) { car.chute = false; car.place(landing.x, landing.h, landing.z, a); if (cont?.v) car.vel.set(dx * cont.v, 0, dz * cont.v); }
  else { car.place(landing.x - dx * 45, landing.h + 95, landing.z - dz * 45, a); car.vel.set(dx * 6, -10, dz * 6); car.chute = true; car.goal = landing; }
  camS.yaw = a; camS.pos.copy(car.pos).add(new THREE.Vector3(-dx * 30, 22, -dz * 30)); camS.tgt.copy(car.pos); off(); if (auto.on) auto.start(car); showGoal(); if (cont) return;
  hud.toast(p2t(here), 3800); if (!car.chute) return; setTimeout(() => mode === 'drive' && car.chute && hud.toast('You are gliding to your spot. A and D steer elsewhere, Space cuts the parachute.', 3600), 3000);
}
const off = () => { look.yaw = look.pitch = 0; mode = 'drive'; if (!cont) store.set('last', { lat: here.lat, lon: here.lon, name: here.name, sub: here.sub }); body.classList.remove('loading'); $('load').hidden = true; clock.getDelta(); };
// The tiles are in: put the train on its track or the plane on its runway
function board(t) {
  const wait = [...world.near.values()].some(q => q.state < 3) && t < 25; trains.list = trains.list.filter(T => !T.me);
  if (ride === 'train') { if (!driver.place(opt.train, 0, 0, cont?.yaw ?? here.yaw, opt.color, cont ? 200 : 1400, cont?.y)) { if (wait) return; return fail(TRAINS[opt.train].tram ? 'No tram line here. Try a city with trams, or choose another train.' : 'No railway here. Pick a spot closer to a line.'); } if (cont?.v) driver.v = driver.T.v = cont.v; driver.auto = !!cont?.auto || !!driver.nav; driver.check = !!driver.nav && !cont; if (driver.nav) driver.nav.move(driver.pos.x, driver.pos.z, 0); }
  else if (ride === 'boat') { const yaw = cont?.yaw ?? here.yaw; ship.set(opt.boat); if (cont && ship.wet(0, 0) && ship.fits(0, 0, yaw, 1)) ship.start(0, 0, yaw, 0); else if (!ship.place(opt.boat, 0, 0, yaw)) { if (wait) return; return fail(`No water here with room for the ${SHIPS[opt.boat].name}. Pick a bigger lake, a river or the sea.`); } if (cont) { ship.u = cont.v || 0; ship.boost = Math.max(ship.boost, 0); } else ship.boost = 1; ship.auto = !!cont?.auto || !!ship.nav; ship.sync(); }
  else { const s = PLANES[opt.plane], strip = !cont && here.strip && planes.runways().filter(r => Math.min(Math.hypot(r.a.x, r.a.z), Math.hypot(r.b.x, r.b.z)) < 700).sort((a, b) => b.L - a.L)[0];
    if (strip) { const [a, b] = Math.hypot(strip.a.x, strip.a.z) < Math.hypot(strip.b.x, strip.b.z) ? [strip.a, strip.b] : [strip.b, strip.a], dx = (b.x - a.x) / strip.L, dz = (b.z - a.z) / strip.L, d = Math.min(strip.L * .12, s.len + 25), x = a.x + dx * d, z = a.z + dz * d; plane.start(x, world.ground(x, z, 1e5, { h: 0 }).h + s.gear, z, Math.atan2(dx, dz), 0, true); }
    else { const g = Math.max(planes.height(0, 0, 0) ?? 0, planes.height(400, 0, 0) ?? 0, planes.height(-400, 0, 0) ?? 0, planes.height(0, 400, 0) ?? 0, planes.height(0, -400, 0) ?? 0); plane.start(0, cont?.y ?? g + 420, 0, cont?.yaw ?? here.yaw ?? 0, cont?.v ?? s.vs * 2.1, false); if (cont) { plane.throttle = cont.thr; plane.gt = cont.gt; } } plane.easy = opt.fly !== 'real'; const to = cont?.ap || here.ap; if (to) { if (to.mode === 'goto') Object.assign(to, world.toXZ(to.lat, to.lon)); plane.pilot(to); } craft.k = undefined; }
  const a = yawOf(me.quat); camS.yaw = a; camS.y = me.pos.y; camS.pos.copy(me.pos); camS.fresh = true; off(); if (cont) return; hud.toast(p2t(here), 3600); const now = seek;
  setTimeout(() => mode === 'drive' && now === seek && hud.toast(ride === 'train' ? 'W to go, S to brake. A and D set the points at junctions.' : ride === 'boat' ? HELM() : plane.onGround ? `Hold W for power. Past ${kmh(PLANES[opt.plane].vs * 1.1)} pull up with ${opt.stick ? 'the down arrow' : 'the up arrow'}.` : 'Arrow keys fly the plane, W and S set the power. L lands it for you.', 5200), 3800);
}
const HELM = () => SHIPS[opt.boat].sail ? 'A and D steer, W hoists the sails. The wind pushes best from the side.' : `W ahead, S astern, A and D steer${ship.L > 60 ? '. A ship this size takes its time' : ', Shift for a boost'}.`;
driver.unit = v => kmh(v);
const kmh = v => opt.unit === 'mph' ? Math.round(v * 2.23694) + ' mph' : Math.round(v * 3.6) + ' km/h';
// From the menu: cars go straight there, trains and planes first look for a line or a runway
async function travel(p) {
  auto.clear(); driver.nav = null; ship.nav = null; ship.auto = false; const r = opt.ride, me0 = ++seek; if (r === 'car') return hop({ ...p, ride: 'car' }); if (r === 'train' && TRAINS[opt.train].tram) return hop({ ...p, ride: 'train' }); if (r === 'plane' && (opt.from === 'air' || p.air)) return hop({ ...p, ride: 'plane' });
  sound.start(); mode = 'seek'; body.classList.remove('menu'); body.classList.add('loading'); $('load').hidden = false; $('loadT').textContent = p.name || 'Unfolding the map'; $('loadS').textContent = `Looking for the nearest ${{ train: 'railway', plane: 'runway', boat: 'open water' }[r]}`; bar(.03); here = p;
  try { if (r === 'boat') { const n = await nearestWater(p.lat, p.lon, ...berth()); if (seek !== me0) return; if (!n) return fail(`No water with room for the ${SHIPS[opt.boat].name} anywhere near. Pick a coast, a lake or a wide river.`); return hop({ ...p, lat: n.lat, lon: n.lon, sub: n.d > 500 ? `Nearest water, ${away(n.d)} from your pin` : p.sub, ride: 'boat' }); }
    const n = r === 'train' ? await nearestRail(p.lat, p.lon) : await nearestRunway(p.lat, p.lon, PLANES[opt.plane].need); if (seek !== me0) return; const far = n && n.d > 500 ? `Nearest ${r === 'train' ? 'railway' : 'runway'}, ${away(n.d)} from your pin` : p.sub; if (r === 'train') { if (!n || n.d > 2e5) return fail('No railway anywhere near. Pick a spot closer to a line.'); return hop({ ...p, lat: n.lat, lon: n.lon, sub: far, ride: 'train' }); } if (n && n.d < 9e4) return hop({ ...p, lat: n.lat, lon: n.lon, sub: far, ride: 'plane', strip: true }); hop({ ...p, sub: 'No runway near, so you start in the air', ride: 'plane' }); }
  catch { if (seek === me0) fail('The map server is not answering. Try again in a moment.'); }
}
// How much water the chosen boat needs: to every side, and from end to end
const berth = () => { const k = SHIPS[opt.boat], L = ship.id === opt.boat ? ship.L : 40; return [Math.min(k.room, 30 + k.room * .4), Math.max(500, L * 14)]; };
// Change vehicle where you are: keys 1 to 4
function change(to) {
  if (mode !== 'drive' || paused || to === ride) return; const x = me.pos.x, z = me.pos.z, y = me.pos.y, yaw = yawOf(me.quat), v = me.speed, from = ride, p = { ...world.toLL(x, z), name: here.name, sub: here.sub }, high = from === 'plane' && plane.agl > 25; if (sprint.on) { sprint.stop(); raceUI(); } auto.clear();
  if (to === 'boat') { ship.nav = null; ship.auto = false; const T = driver.T; if (!high && ship.place(opt.boat, x, z, yaw, 900)) { setRide('boat'); opt.ride = to; ship.boost = 1; hud.toast(HELM(), 4200); } else { driver.T = T; opt.ride = to; save(); garage(); return travel(p); } }
  else if (to === 'plane') { const land = from !== 'train' && from !== 'boat' && !car.chute && car.wheels.some(w => w.g.kind === 5); setRide('plane'); opt.ride = to; const s = PLANES[opt.plane]; plane.easy = opt.fly !== 'real'; if (land) plane.start(x, world.ground(x, z, 1e5, { h: 0 }).h + s.gear, z, yaw, 0, true); else plane.start(x, Math.max(y, world.ground(x, z, 1e5, { h: 0 }).h) + 320, z, yaw, s.vs * 2.1, false); hud.toast('Arrow keys fly the plane, W and S set the power. L lands it for you.', 4200); }
  else if (to === 'train') { const h = from === 'plane' ? undefined : y - 1; if (world.tileAt(x, z)?.state === 3 && driver.place(opt.train, x, z, yaw, opt.color, 900, h)) { const T = driver.T; setRide('train'); driver.T = trains.me = T; opt.ride = to; hud.toast('W to go, S to brake. A and D set the points at junctions.', 3600); } else { opt.ride = to; save(); garage(); return travel(p); } }
  else { setRide('car'); opt.ride = to; if (high) { car.place(x, y, z, yaw); car.vel.set(Math.sin(yaw) * 9, -8, Math.cos(yaw) * 9); car.chute = true; car.goal = null; hud.toast('Out you go. A and D steer the parachute.', 3000); } else { const r = world.nearestRoad(x, z); if (r && r.d < 1500) { const q = slot(r, yaw); car.place(q.x, q.h, q.z, q.a); lastGood = { ...q }; } else { opt.ride = to; save(); garage(); return hop({ ...p, ride: 'car' }); } } }
  lastGood ||= { x, z, h: y, a: yaw }; camS.yaw = yawOf(me.quat); camS.y = me.pos.y; camS.fresh = true; post.resetMotion(); save(); garage();
}
const away = m => opt.unit === 'mph' ? (m < 160 ? Math.round(m * 3.281 / 10) * 10 + ' ft' : m < 16000 ? (m / 1609).toFixed(1) + ' miles' : Math.round(m / 1609).toLocaleString() + ' miles') : m < 1000 ? Math.round(m / 10) * 10 + ' m' : m < 1e4 ? (m / 1000).toFixed(1) + ' km' : Math.round(m / 1000).toLocaleString() + ' km', took = t => t < 3600 ? Math.max(1, Math.round(t / 60)) + ' min' : Math.floor(t / 3600) + ' h ' + Math.round(t % 3600 / 60) + ' min';
const p2t = p => p.name ? p.name + (p.sub ? '\n' + p.sub : '') : 'Welcome';
function fail(msg) { mode = 'menu'; auto.clear(); body.classList.remove('loading'); body.classList.add('menu'); $('load').hidden = true; $('pName').textContent = 'Could not drop in there'; $('pSub').textContent = msg; $('resume').hidden = true; here = null; }
// What R does: back on the road, change ends, or level out
function restart() { if (ride === 'train') { const e = driver.reverse(); hud.toast(e || 'Now driving from the other end', 2200); camS.yaw = yawOf(me.quat); camS.fresh = true; } else if (ride === 'plane') { const g = plane.under(plane.pos.x, plane.pos.z, 1e5), y = Math.max(plane.pos.y, g + 300); plane.start(plane.pos.x, y, plane.pos.z, plane.yaw, plane.s.vs * 2.1, false); camS.fresh = true; hud.toast('Straight and level', 1500); } else if (ride === 'boat') { const q = ship.open(); hud.toast(q ? 'Back in open water' : 'This is the widest water near here', 1800); camS.yaw = yawOf(me.quat); camS.fresh = true; post.resetMotion(); } else car.chute ? hud.toast('Land first') : reset(); }
// Back on the road: the one the car was last on, at that height, in the right lane
function reset(msg) {
  const from = lastGood && Math.hypot(lastGood.x - car.pos.x, lastGood.z - car.pos.z) < 260 ? lastGood : { x: car.pos.x, z: car.pos.z, h: undefined }; const r = world.nearestRoad(from.x, from.z, null, false, from.h) || world.nearestRoad(car.pos.x, car.pos.z), p = r ? slot(r, lastGood && from === lastGood ? lastGood.a : yawOf(car.quat)) : lastGood; if (!p) return;
  car.chute = false; car.place(p.x, p.h, p.z, p.a); camS.yaw = p.a; hold.off = null; fx.last = [null, null, null, null]; if (msg) hud.toast(msg);
}
$('gl').addEventListener('webglcontextrestored', () => { if (here && mode !== 'load') again(); }); // the graphics card was reset: lay the roads again
// Load the same place again and carry on from there
function again() { hop({ ...world.toLL(me.pos.x, me.pos.z), name: here.name, sub: here.sub, ride }, { yaw: yawOf(me.quat), v: ride === 'car' ? car.vf : ride === 'boat' ? ship.u : me.speed, y: ride === 'car' ? car.pos.y - car.s.com : me.pos.y, auto: ride === 'boat' ? ship.auto : driver.auto, thr: plane.throttle, gt: plane.gt, ap: plane.ap?.mode === 'land' ? null : plane.ap }); }
function openMap() { if (mode !== 'drive') return; const p = world.toLL(me.pos.x, me.pos.z); mode = 'menu'; body.classList.add('menu'); $('resume').hidden = false; globe.show(p.lat, p.lon); setPick({ ...p, name: 'You are here', sub: { car: 'Click a road to hop there, or have the car drive you', train: 'Click anywhere to go to the nearest line', plane: 'Click anywhere to fly there', boat: 'Click any sea, lake or river to go there, or have the boat take you' }[ride] }); $('go').disabled = $('setA').disabled = $('setB').disabled = true; planUI(); journey.show(opt.ride === 'train'); }
function resume() { if (!here) return; mode = 'drive'; body.classList.remove('menu'); clock.getDelta(); }
function setPause(v) { if (mode !== 'drive') return; paused = v; $('pause').hidden = !v; $('oH').value = sky.hour; if (!v) clock.getDelta(); else $('pResume').focus(); }
function act(a) {
  if (a === 'pause') return setPause(!paused); if (paused || mode !== 'drive') return;
  if (a === 'auto') toggleAuto(); else if (a === 'extreme') extreme(); else if (a === 'skip') skipAhead(); else if (a === 'map') openMap(); else if (a === 'reset') restart(); else if (a === 'car' || a === 'train' || a === 'plane' || a === 'boat') change(a); else if (a === 'land') autoland(); else if (a === 'left' || a === 'right') { if (ride === 'train') { const f = driver.choose(a === 'left' ? -1 : 1), to = a === 'left' ? 'left' : 'right'; hud.toast({ switch: `Points set ${to}, ${away(f.d || 0)} ahead`, cross: f.d > 25 ? `Crossing to the ${to} track in ${away(f.d)}` : `Crossing to the ${to} track`, stay: 'Staying on this track', busy: `There is a train on the ${to} track` }[f.how] || `No way to the ${to} in the next 3 km`, 2000); } } else if (a === 'cam') { view = (view + 1) % 4; camS.fresh = true; hud.toast([['Chase camera', 'Far camera', 'Bonnet camera', 'Side camera'], ['Chase camera', 'Far camera', ride === 'train' ? 'Driver’s cab' : ride === 'boat' ? 'At the helm' : 'Cockpit', 'Side camera']][ride === 'car' ? 0 : 1][view], 900); }
  else if (a === 'time') { const s = [7, 12, 15.5, 17.6, 22], i = s.findIndex(h => h > sky.hour + .1); opt.hour = s[i < 0 ? 0 : i]; sky.set(opt.hour); save(); hud.toast({ 7: 'Morning', 12: 'Midday', 15.5: 'Afternoon', 17.6: 'Sunset', 22: 'Night' }[opt.hour], 900); }
  else if (a === 'rec') record(); else if (a === 'times') showTimes(); else if (a === 'horn') sound.horn(ride === 'train' ? driver.spec.kind === 'steam' ? 'whistle' : 'train' : ride === 'boat' ? ship.L > 30 ? 'ship' : 'boat' : 'car'); else if (a === 'sprint') { if (ride !== 'car') return; if (sprint.on) sprint.stop(); else if (car.chute) hud.toast('Land first'); else if (auto.stop(), autoUI(), !sprint.start(car)) hud.toast('Not enough roads here for a sprint'); raceUI(); }
}

// ---------------------------------------------------------------- input
const keys = new Set(), touch = {}, MAPK = { KeyW: 'gas', ArrowUp: 'gas', KeyS: 'brake', ArrowDown: 'brake', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'hand', ShiftLeft: 'boost', ShiftRight: 'boost' }, ACT = { KeyM: 'map', KeyR: 'reset', KeyC: 'cam', KeyN: 'time', KeyT: 'sprint', KeyG: 'auto', KeyX: 'extreme', KeyJ: 'skip', KeyH: 'horn', KeyL: 'land', KeyV: 'rec', KeyF: 'times', Digit1: 'car', Digit2: 'train', Digit3: 'plane', Digit4: 'boat', Escape: 'pause', KeyP: 'pause' }; const down = new Set();
addEventListener('keydown', e => { if (e.target.matches?.('input,select')) return; if (mode === 'menu') { if (e.code === 'Escape' && !$('resume').hidden) resume(); return; } if (e.ctrlKey || e.metaKey) return; down.add(e.code); if (ride === 'train' && !e.repeat && !paused && (MAPK[e.code] === 'left' || MAPK[e.code] === 'right')) act(MAPK[e.code]); if (MAPK[e.code]) { if (!paused) { keys.add(MAPK[e.code]); e.preventDefault(); } } else if (ACT[e.code] && !e.repeat) act(ACT[e.code]); });
addEventListener('keyup', e => { down.delete(e.code); const k = MAPK[e.code]; if (k && !Object.keys(MAPK).some(c => MAPK[c] === k && down.has(c))) keys.delete(k); }); addEventListener('blur', () => { keys.clear(); down.clear(); });
document.querySelectorAll('#keys button, #modes button').forEach(b => b.addEventListener('click', () => { b.blur(); act(b.dataset.act); }));
document.querySelectorAll('#touch button').forEach(b => { const s = v => e => { e.preventDefault(); if (v && ride === 'train' && !paused && /left|right/.test(b.dataset.k)) act(b.dataset.k); touch[b.dataset.k] = v; }; b.addEventListener('pointerdown', s(true)); for (const n of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(n, s(false)); });
$('gl').addEventListener('pointerdown', e => { look.drag = true; $('gl').setPointerCapture(e.pointerId); }); $('gl').addEventListener('pointerup', () => { look.drag = false; }); $('gl').addEventListener('pointercancel', () => { look.drag = false; });
$('gl').addEventListener('pointermove', e => { if (!look.drag) return; look.yaw -= e.movementX * .005; look.pitch = clamp(look.pitch + e.movementY * .004, -.35, 1.1); look.idle = 0; });
$('gl').addEventListener('wheel', e => { camS.zoom = clamp((camS.zoom || 1) * (1 + e.deltaY * .001), .6, 4); }, { passive: true });
const inp = { throttle: 0, brake: 0, steer: 0, hand: false, boost: false, pitch: 0, power: 0 }, padWas = [];
const hold = { off: null, p: null, t: 0 }; let hands = false;
function readInput(dt) {
  const k = n => keys.has(n) || touch[n]; let gas = k('gas') ? 1 : 0, br = k('brake') ? 1 : 0, st = (k('left') ? 1 : 0) - (k('right') ? 1 : 0), hand = !!k('hand'), boost = !!k('boost'), analog = false;
  const pad = [...(navigator.getGamepads?.() || [])].find(p => p?.connected && p.mapping === 'standard');
  if (pad) { const ax = pad.axes[0]; if (Math.abs(ax) > .1) { st = -Math.sign(ax) * ((Math.abs(ax) - .1) / .9) ** 1.4; analog = true; } gas = Math.max(gas, pad.buttons[7].value); br = Math.max(br, pad.buttons[6].value); hand ||= pad.buttons[0].pressed; boost ||= pad.buttons[1].pressed; const rx = pad.axes[2], ry = pad.axes[3]; if (Math.hypot(rx, ry) > .2) { look.yaw -= rx * dt * 2.6; look.pitch = clamp(look.pitch + ry * dt * 1.6, -.35, 1.1); look.idle = 0; } for (const [b, a] of [[3, 'cam'], [2, 'reset'], [8, 'map'], [9, 'pause'], [12, 'sprint']]) { if (pad.buttons[b]?.pressed && !padWas[b]) act(a); padWas[b] = pad.buttons[b]?.pressed; } }
  hands = Math.abs(st) > .2 || hand; inp.gas = gas; inp.stop = br; const soft = 1 + car.speed / 38 * Math.min(1, car.H.help / 3), rate = analog ? 14 : st === 0 ? 7 : Math.sign(st) !== Math.sign(inp.steer) ? 9 : 4.2 / soft; inp.steer += clamp(st - inp.steer, -rate * dt, rate * dt); inp.throttle = damp(inp.throttle, gas, 14, dt); inp.brake = damp(inp.brake, br, 16, dt); if (inp.throttle < .01) inp.throttle = 0; if (inp.brake < .01) inp.brake = 0; inp.hand = hand; inp.boost = boost;
  if (ride === 'plane') { const d = c => down.has(c) ? 1 : 0, py = pad && Math.abs(pad.axes[1]) > .12 ? pad.axes[1] : 0, want = clamp((d('ArrowUp') - d('ArrowDown')) * (opt.stick ? -1 : 1) + (touch.up ? 1 : 0) - (touch.down ? 1 : 0) + py, -1, 1); inp.pitch += clamp(want - inp.pitch, -dt * 5, dt * 5); inp.power = clamp(d('KeyW') - d('KeyS') + (touch.gas ? 1 : 0) - (touch.brake ? 1 : 0) + (pad ? pad.buttons[7].value - pad.buttons[6].value : 0), -1, 1); }
  if (ride === 'car' && car.chute && hand) { car.chute = false; model.fly = 1.6; inp.hand = false; }
}

// ---------------------------------------------------------------- camera
const tmp = new THREE.Vector3(), G = { h: 0 }, qy = new THREE.Quaternion();
function cameraBoat(dt) { // following a boat, or from its wheelhouse
  look.idle += dt; if (!look.drag && look.idle > 1.8 && me.speed > 2) { look.yaw = damp(look.yaw, 0, 2, dt); look.pitch = damp(look.pitch, 0, 2, dt); }
  const s = ship, p = s.spec, yaw = s.yaw, zoom = camS.zoom || 1, fresh = camS.fresh, big = clamp((s.L - 12) / 90, 0, 1), inside = view === 2; camS.fresh = false; const e = Math.atan2(Math.sin(yaw - camS.yaw), Math.cos(yaw - camS.yaw)); camS.yaw += fresh ? e : e * (1 - Math.exp(-dt * lerp(3.4, 1.1, big))); camS.shake = damp(camS.shake, 0, 5, dt); let fov = 58 + Math.min(13, s.speed * .42) + (s.boosting ? 5 : 0); camS.y = fresh || Math.abs(camS.y - s.pos.y) > 6 ? s.pos.y : damp(camS.y, s.pos.y, 4.5, dt);
  if (inside) { tmp.set(p.eye[2] || 0, p.eye[0], p.eye[1]).applyQuaternion(s.quat); cam.position.copy(s.pos).add(tmp); qy.setFromAxisAngle(tmp.set(0, 1, 0), Math.PI + look.yaw); cam.quaternion.setFromAxisAngle(tmp.set(0, 1, 0), s.yaw).slerp(s.quat, .6).multiply(qy); qy.setFromAxisAngle(tmp.set(1, 0, 0), -.06 - look.pitch); cam.quaternion.multiply(qy); fov += 4; }
  else {
    const size = s.L * lerp(1.45, .95, big) + 5.5, a = camS.yaw + look.yaw + (view === 3 ? 1.4 : 0), pit = clamp((view === 1 ? .42 : view === 3 ? .12 : lerp(.24, .2, big)) + look.pitch, -.12, 1.45), ty = camS.y + Math.min(s.H * .42, 3 + s.L * .06); let base = (view === 1 ? 2.2 : view === 3 ? 1.15 : 1) * size * zoom + Math.min(5, s.speed * .1); fwd.set(-Math.sin(a) * Math.cos(pit), Math.sin(pit), -Math.cos(a) * Math.cos(pit));
    if ((camS.beat = (camS.beat || 0) + 1) % 6 === 0 || fresh) { camS.free = 1; for (const k of [1, .8, .62, .46, .34]) { camS.free = k; if (!barred(world, s.pos.x, s.pos.z, s.pos.x + fwd.x * base * k, s.pos.z + fwd.z * base * k, ty + fwd.y * base * k * .7 - 1)) break; } } base *= camS.free ?? 1; // in a canal it stays between the houses
    camS.dist = fresh ? base : damp(camS.dist, base, 2.6, dt); cam.position.set(s.pos.x + fwd.x * camS.dist, ty + fwd.y * camS.dist, s.pos.z + fwd.z * camS.dist); const g = world.ground(cam.position.x, cam.position.z, s.pos.y + 4, G), low = Math.max(g.ok ? g.h : -1e9, s.base + (s.base < 1 ? sea.height(cam.position.x, cam.position.z) : 0)) + .9; if (cam.position.y < low) cam.position.y = low; const f = view === 3 ? 0 : s.L * .12 + 1.5; cam.lookAt(tmp.set(s.pos.x + Math.sin(a) * f, ty + camS.dist * .05, s.pos.z + Math.cos(a) * f));
  }
  env.uClip.value = inside ? 1 : 3; cab.visible = trains.inside = false; if (camS.shake > .01) { cam.position.x += (Math.random() - .5) * camS.shake; cam.position.y += (Math.random() - .5) * camS.shake; }
  const eye = window.anyroad.eye; if (eye) { cam.position.copy(eye.pos); cam.lookAt(eye.tgt); fov = 55; } cam.fov = camS.fov = damp(camS.fov || fov, fov, 5, dt); cam.updateProjectionMatrix(); farCam.fov = cam.fov; farCam.position.copy(cam.position); farCam.quaternion.copy(cam.quaternion); farCam.updateProjectionMatrix(); world.setTunnel(false);
}
function cameraRide(dt) { // following a train or a plane
  look.idle += dt; if (!look.drag && look.idle > 1.6 && me.speed > 3) { look.yaw = damp(look.yaw, 0, 2.5, dt); look.pitch = damp(look.pitch, 0, 2.5, dt); }
  const tr = ride === 'train', yaw = yawOf(me.quat), sp = me.speed, zoom = camS.zoom || 1, s = me.s, fresh = camS.fresh; camS.fresh = false; const e = Math.atan2(Math.sin(yaw - camS.yaw), Math.cos(yaw - camS.yaw)); camS.yaw += fresh ? e : e * (1 - Math.exp(-dt * (tr ? 2.2 : 3.4))); camS.shake = damp(camS.shake, 0, 5, dt); let fov = 58 + Math.min(16, sp * (tr ? .12 : .06)) + (tr ? driver.kick * 9 : plane.burner ? 7 : 0); const tun = tr && !!world.ground(me.pos.x, me.pos.z, me.pos.y + 1.5, G).tunnel, inside = view === 2;
  if (inside) { const [h, z] = tr ? driver.spec.kind === 'steam' ? driver.spec.cab : [driver.spec.cab[0], -1.2] : [s.gear * 0 + .75 + s.len * .012, s.len * .62]; tmp.set(0, h, tr ? me.s.L + z : z).applyQuaternion(me.quat); cam.position.copy(me.pos).add(tmp); qy.setFromAxisAngle(tmp.set(0, 1, 0), Math.PI + look.yaw); cam.quaternion.copy(me.quat).multiply(qy); qy.setFromAxisAngle(tmp.set(1, 0, 0), -.05 - look.pitch); cam.quaternion.multiply(qy); fov += 6; }
  else {
    const size = tr ? 13 : s.len * 1.5 + s.span * .55 + 4, base = (view === 1 ? 2.4 : view === 3 ? 1.35 : 1) * size * (tr ? 1.7 : 1.15) * zoom + (tr ? 0 : Math.min(6, sp * .03)); camS.dist = fresh ? base : damp(camS.dist, tun ? Math.min(base, 12) : base, 3, dt); const a = camS.yaw + look.yaw + (view === 3 ? 1.4 : 0), pit = clamp((tr ? view === 1 ? .42 : tun ? .1 : view === 3 ? .12 : .32 : view === 1 ? .3 : .16) + look.pitch, -.6, 1.45); fwd.set(0, 0, 1).applyQuaternion(me.quat); camS.climb = fresh ? fwd.y : damp(camS.climb || 0, tr ? 0 : fwd.y * .8, 3, dt);
    const el = pit - Math.asin(clamp(camS.climb, -1, 1)), cp = Math.cos(el) * camS.dist, ty = me.pos.y + (tr ? 2.6 : s.gear * .2 + .4), f = tr && view !== 3 ? 9 : 0; cam.position.set(me.pos.x - Math.sin(a) * cp, ty + Math.sin(el) * camS.dist, me.pos.z - Math.cos(a) * cp); const g = tr ? world.ground(cam.position.x, cam.position.z, me.pos.y + (tun ? 1 : 1e4), G).h : plane.under(cam.position.x, cam.position.z, me.pos.y + 40); if (g > -9e3 && cam.position.y < g + 1.2) cam.position.y = g + 1.2; cam.lookAt(tmp.set(me.pos.x + Math.sin(a) * f, ty + (tr ? 0 : camS.dist * .06), me.pos.z + Math.cos(a) * f)); if (!tr) { up1.set(1, 0, 0).applyQuaternion(me.quat); camS.roll = fresh ? 0 : damp(camS.roll || 0, clamp(up1.y, -1, 1) * .28, 3, dt); cam.rotateZ(-camS.roll * Math.cos(look.yaw) * (view === 3 ? 0 : 1)); }
  }
  env.uClip.value = inside ? 2.5 : camS.dist * (tr ? .8 : .7); cab.visible = inside && !window.anyroad?.eye; trains.inside = cab.visible && tr; if (cab.visible) cab.set(tr ? 'train' : 'plane', tr ? me.v / me.spec.top : sp / s.vmax, tr ? 0 : plane.throttle, env.uNight.value); if (craft) craft.group.visible = !inside; if (camS.shake > .01) { cam.position.x += (Math.random() - .5) * camS.shake; cam.position.y += (Math.random() - .5) * camS.shake; }
  const eye = window.anyroad.eye; if (eye) { cam.position.copy(eye.pos); cam.lookAt(eye.tgt); fov = 55; } cam.fov = camS.fov = damp(camS.fov || fov, fov, 5, dt); cam.updateProjectionMatrix(); farCam.fov = cam.fov; farCam.position.copy(cam.position); farCam.quaternion.copy(cam.quaternion); farCam.updateProjectionMatrix(); world.setTunnel(tun);
}
const fwd = new THREE.Vector3(), up1 = new THREE.Vector3();
function camera(dt) {
  if (ride === 'boat') return cameraBoat(dt); if (ride !== 'car') return cameraRide(dt); cab.visible = trains.inside = false; env.uClip.value = view === 2 ? 1 : 3.2;
  const yaw = yawOf(car.quat), sp = car.speed; look.idle += dt; if (!look.drag && look.idle > 1.4 && sp > 3) { look.yaw = damp(look.yaw, 0, 3, dt); look.pitch = damp(look.pitch, 0, 3, dt); }
  let want = yaw; if (sp > 7 && car.vf > 0) { const va = Math.atan2(car.vel.x, car.vel.z); want = yaw + Math.atan2(Math.sin(va - yaw), Math.cos(va - yaw)) * .55; } const d = Math.atan2(Math.sin(want - camS.yaw), Math.cos(want - camS.yaw)); camS.yaw += d * (1 - Math.exp(-dt * (view === 3 ? 20 : 4.8)));
  camS.shake = damp(camS.shake, 0, 6, dt); const tun = car.wheels.some(w => w.g.tunnel && w.contact), H = car.s.H; let fov = 58 + Math.min(20, sp * .22) + (car.boosting ? 6 : 0);
  if (view === 2 && !car.chute) { tmp.set(0, H - car.s.com - (H > 1.6 ? .5 : .28), .62).applyQuaternion(car.quat); cam.position.copy(car.pos).add(tmp); qy.setFromAxisAngle(tmp.set(0, 1, 0), Math.PI + look.yaw); cam.quaternion.copy(car.quat).multiply(qy); fov += 8; }
  else {
    const far = view === 1, zoom = camS.zoom || 1, base = (car.chute ? 17 : far ? 11 : 5.7 + (car.s.L - 2)) * zoom + (car.chute ? 0 : Math.min(2.2, sp * .03)); camS.dist = damp(camS.dist, tun ? Math.min(base, 6.5) : base, 3, dt);
    const a = camS.yaw + look.yaw + (view === 3 ? 1.35 : 0), pit = clamp((far ? .32 : tun ? .14 : .2) + look.pitch, -.12, 1.4); camS.y = Math.abs(camS.y - car.pos.y) > 12 ? car.pos.y : damp(camS.y, car.pos.y, 11, dt);
    const ty = camS.y + H * .52, cp = Math.cos(pit) * camS.dist; cam.position.set(car.pos.x - Math.sin(a) * cp, ty + Math.sin(pit) * camS.dist + .25, car.pos.z - Math.cos(a) * cp);
    if (tun) for (let k = 0; k < 6 && !world.ground(cam.position.x, cam.position.z, car.pos.y + 1, G).tunnel; k++) cam.position.lerp(tmp.set(car.pos.x, ty + .6, car.pos.z), .3);
    const g = world.ground(cam.position.x, cam.position.z, car.pos.y + (car.chute ? 1e4 : tun ? .5 : 3), G); if (g.ok && cam.position.y < g.h + .7) cam.position.y = g.h + .7; cam.lookAt(tmp.set(car.pos.x + Math.sin(a) * 1.5, ty + .25, car.pos.z + Math.cos(a) * 1.5));
  }
  if (camS.shake > .01) { cam.position.x += (Math.random() - .5) * camS.shake; cam.position.y += (Math.random() - .5) * camS.shake; }
  const eye = window.anyroad.eye; if (eye) { cam.position.copy(eye.pos); cam.lookAt(eye.tgt); fov = 55; } // free camera for testing
  cam.fov = camS.fov = damp(camS.fov || fov, fov, 5, dt); cam.updateProjectionMatrix(); farCam.fov = cam.fov; farCam.position.copy(cam.position); farCam.quaternion.copy(cam.quaternion); farCam.updateProjectionMatrix(); world.setTunnel(tun);
}

// ---------------------------------------------------------------- loop
const clock = new THREE.Clock(), TOP = [0, 14, 25, 38, 53, 70, 98], stat = { t: 0, n: 0, fps: 0 };
let gear = 1, rpm = 0, acc = 0, good = 0;
const crash = v => { if (v < 1.2) return; sound.crash(v); camS.shake = Math.min(.5, v * .03); };
// what traffic and autodrive must watch out for, besides each other
const scene = { cars: [], cross: people.cross, haz: trains.haz, time: 0 };
let snags = 0, asking = false;
function autopilot(ev) {
  if (!ev) return; const r = auto.route;
  if (ev === 'arrived') { hud.toast(`You have arrived\n${r?.to.name || ''}`, 4500); sound.chime(4); auto.clear(); plan.b = null; showGoal(); }
  else if (ev === 'stuck') { snags = snags > 0 && auto.t0 && performance.now() - auto.t0 < 15000 ? snags + 1 : 1; auto.t0 = performance.now(); if (r) { const q = auto.point(auto.s + snags * 12), n = world.nearestRoad(q.x, q.z, null, false, car.pos.y); if (n) { const p = slot(n, Math.atan2(q.dx, q.dz)); car.place(p.x, p.h, p.z, p.a); auto.start(car); auto.track(car, true); } } else reset(); }
  else if (ev === 'roadend') { const a = yawOf(car.quat) + Math.PI, c = lanes.locate(car.pos.x, car.pos.z, car.pos.y - .5, a); if (c) { const p = lanes.at(c, lanes.lane(c.p)); car.place(p.x, p.h + .07, p.z, Math.atan2(p.dx, p.dz)); camS.yaw = Math.atan2(p.dx, p.dz); } auto.start(car); hud.toast('Road ends here. Turning round.', 1800); }
  else if (ev === 'noroad') { auto.stop(); hud.toast('Autodrive needs a road. Press R to get back to one.', 2600); }
  else if (ev === 'lost' && r && !asking) { asking = true; const p = world.toLL(car.pos.x, car.pos.z), to = r.to; hud.toast('Off the route. Finding another way.', 2000); findRoute(p, to, compass()).then(n => { if (auto.on && auto.route === r) { auto.setRoute(n); auto.start(car); } }, () => hud.toast('No route from here. Still following the old one.', 2500)).finally(() => { asking = false; }); }
  autoUI();
}
const compass = () => 180 - yawOf(car.quat) * 180 / Math.PI; // our yaw 0 points south
function autoUI() { const on = auto.on, r = auto.route; $('auto').hidden = !on; $('auto').classList.toggle('wild', on && auto.wild); $('kWild').hidden = ride !== 'car'; $('wildLabel').textContent = on && auto.wild ? 'Calm down' : 'Extreme'; $('autoLabel').textContent = on ? 'Take the wheel' : r ? 'Resume autodrive' : 'Autodrive'; $('kSkip').hidden = !(on && r && auto.left > 3000); }
function showGoal() { const r = auto.route; goal.visible = !!r; if (r) { const q = world.toXZ(r.to.lat, r.to.lon); goal.position.set(q.x, world.ground(q.x, q.z, 1e4, { h: car.pos.y }).h, q.z); } autoUI(); }
// Extreme is a pace like the others, but another driver altogether
function pacing() { auto.wild = +opt.pace > 4; auto.pace = auto.wild ? 1 : +opt.pace || 1; auto.rush = null; }
function extreme() {
  if (ride !== 'car') return hud.toast('Extreme autodrive is for cars', 1600); if (car.chute) return hud.toast('Land first'); const on = !(auto.wild && auto.on); if (on) { if (!auto.wild) calm = opt.pace; opt.pace = 9; } else opt.pace = +calm > 4 ? 1 : calm; store.set('opt', opt); pacing(); $('oP').value = String(opt.pace); if (on && !auto.on) { if (sprint.on) { sprint.stop(); raceUI(); } auto.start(car); } autoUI();
  hud.toast(on ? auto.route ? `Extreme autodrive to ${auto.route.to.name || 'your pin'}\nNo lights, no lanes, no lifting` : 'Extreme autodrive\nNo lights, no lanes, no lifting' : 'Back to careful driving', 2600);
}
let calm = 1;
function toggleAuto() {
  if (ride === 'train') { driver.auto = !driver.auto; return hud.toast(driver.auto && driver.nav ? `Autopilot is taking you to ${driver.nav.stop?.name || 'the end of the line'}` : driver.auto ? 'Autopilot is driving. It keeps to the limits and stops at stations.' : 'You have the controls.', 2600); }
  if (ride === 'plane') { if (plane.ap) { plane.pilot(null); plane.gt = 0; if (plane.onGround) plane.throttle = 0; return hud.toast('You have the controls.', 1600); } const b = plan.b, to = b ? bound({ mode: 'goto', lat: b.lat, lon: b.lon, name: b.name, ...world.toXZ(b.lat, b.lon) }) : null; if (plane.onGround) return depart(to); plane.pilot(to || { mode: 'hold' }); return hud.toast(b ? `Flying you to ${b.name || 'your pin'}` : 'Autopilot is holding course and height.', 2600); }
  if (ride === 'boat') { ship.auto = !ship.auto; ship.way = null; if (!ship.auto) return hud.toast('You have the helm.', 1500); return hud.toast(ship.nav ? `Taking you to ${ship.nav.route.to.name || 'your pin'}` : 'Autopilot follows the water. Open the map to choose a destination.', 2800); }
  if (auto.on) { auto.stop(); autoUI(); return hud.toast('You have the wheel.', 1500); } if (sprint.on) { sprint.stop(); raceUI(); }
  auto.start(car); autoUI(); hud.toast(auto.route ? `Driving you to ${auto.route.to.name || 'your pin'}. Steer any time to take over.` : 'Following the road. Open the map to choose a destination.', 3200);
}
// Far along a sea route, still a little way off from where it ends
function skipSea() { const n = ship.nav, r = n?.route; if (!n || !ship.auto || n.left < 5000) return; const s = Math.min(r.length - 1800, n.s + Math.max(5000, r.length * .2)); let i = 0; while (i < r.n - 2 && r.s[i + 1] < s) i++; const u = (s - r.s[i]) / (r.s[i + 1] - r.s[i] || 1), A = r.pts[i], B = r.pts[i + 1], lat = A[0] + (B[0] - A[0]) * u, lon = A[1] + (B[1] - A[1]) * u; n.s = s; n.k = i; hop({ lat, lon, name: `On to ${r.to.name || 'your destination'}`, ride: 'boat' }, { yaw: Math.atan2((B[1] - A[1]) * Math.cos(lat * Math.PI / 180), A[0] - B[0]), v: ship.spec.top * .6, auto: true }); }
function skipAhead() { if (ride === 'boat') return skipSea(); if (ride === 'train') return skipStop(); const r = auto.route; if (!auto.on || !r || auto.left < 3000) return; const s = Math.min(r.length - 900, auto.s + Math.max(4000, r.length * .15)); let i = 0; while (i < r.n - 2 && r.s[i + 1] < s) i++; const u = (s - r.s[i]) / (r.s[i + 1] - r.s[i] || 1), A = r.pts[i], B = r.pts[i + 1], lat = A[0] + (B[0] - A[0]) * u, lon = A[1] + (B[1] - A[1]) * u; hop({ lat, lon, acc: 12, name: `On to ${r.to.name || 'your destination'}` }, { yaw: Math.atan2((B[1] - A[1]) * Math.cos(lat * Math.PI / 180), A[0] - B[0]), v: 12 }); }
// On a train journey: on to the last stretch before the next stop
function skipStop() { const n = driver.nav, r = n?.route; if (!n?.stop || n.stop.s - n.s < 6000 || driver.doors > 0) return; const s = n.stop.s - 2600; let i = 0; while (i < r.n - 2 && r.s[i + 1] < s) i++; const u = (s - r.s[i]) / (r.s[i + 1] - r.s[i] || 1), A = r.pts[i], B = r.pts[i + 1], lat = A[0] + (B[0] - A[0]) * u, lon = A[1] + (B[1] - A[1]) * u; n.s = s; n.k = i; hop({ lat, lon, name: `On to ${n.stop.name}`, ride: 'train' }, { yaw: Math.atan2((B[1] - A[1]) * Math.cos(lat * Math.PI / 180), A[0] - B[0]), v: Math.min(30, driver.spec.top * .6), auto: true }); }
// The train has left the planned way: plan again from here
let replan = 0; function rejoin() { const n = driver.nav, p = world.toLL(me.pos.x, me.pos.z), id = ++replan; if (!n) return; hud.toast('Off the planned way. Looking for a way back.', 2400); railRoute([{ ...p, name: 'Your train' }, ...n.route.stops.slice(n.i)]).then(r => { if (id === replan && driver.nav === n) driver.follow(new RailNav(r, n.all)); }, () => { if (id === replan && driver.nav === n) { driver.follow(null); hud.toast('There is no way from here to the next stop. The journey ends.', 3200); } }); }
// The autopilot takes off by itself, from the beginning of the runway if need be
function depart(next) { const r = plane.depart(planes.runways()), s = PLANES[opt.plane]; if (!r) { hud.toast('No runway close by. Press R to start in the air, then G.', 3000); return false; } if (r.back) { const d = Math.min(r.L * .06, s.len + 25), x = r.a.x + r.dx * d, z = r.a.z + r.dz * d; plane.start(x, world.ground(x, z, 1e5, { h: 0 }).h + s.gear, z, Math.atan2(r.dx, r.dz), 0, true); camS.yaw = yawOf(me.quat); camS.fresh = true; post.resetMotion(); } plane.pilot({ mode: 'takeoff', r, yaw: Math.atan2(r.dx, r.dz), next: next || { mode: 'hold', alt: plane.pos.y + 700, yaw: Math.atan2(r.dx, r.dz), v: Math.min(s.vmax * .7, s.vs * 3) } }); hud.toast(`${r.back ? 'Lined up on the runway. ' : ''}Taking off${next?.name ? `\nfor ${next.name}` : ''}`, 2800); return true; }
// Is there a runway near where we are going? Then the flight ends on it
function bound(ap) { nearestRunway(ap.lat, ap.lon, PLANES[opt.plane].need).then(n => { if (!n || n.d > 30000) return; Object.assign(ap, { lat: n.lat, lon: n.lon, land: true }, world.toXZ(n.lat, n.lon)); }, () => {}); return ap; }
function autoland() {
  if (ride !== 'plane') return; if (plane.ap?.mode === 'land') { plane.pilot(null); return hud.toast('Landing called off. You have the controls.', 2000); } if (plane.onGround) return hud.toast('Already on the ground'); const r = plane.runway(planes.runways()); if (r) { plane.pilot({ mode: 'land', r }); return hud.toast('Landing for you. Touch the arrows to take over.', 2800); }
  hud.toast('Looking for a runway', 1500); const p = world.toLL(plane.pos.x, plane.pos.z); nearestRunway(p.lat, p.lon, PLANES[opt.plane].need).then(n => { if (ride !== 'plane' || plane.onGround) return; if (!n) return hud.toast('No runway within reach', 2400); plan.b = { lat: n.lat, lon: n.lon, name: 'the nearest runway' }; plane.pilot({ mode: 'goto', ...plan.b, ...world.toXZ(n.lat, n.lon), alt: Math.max(plane.pos.y, 400), land: true }); hud.toast(`Nearest runway is ${away(n.d)} away. Flying there first.`, 3200); }, () => hud.toast('The map server is not answering'));
}
// Everything else that moves
function bustle(dt) { if (!auto.on) scene.beg = null; env.uTime.value += dt; scene.time = env.uTime.value; scene.cross = people.cross; scene.haz = trains.haz; scene.cars = traffic.on ? traffic.cars : []; traffic.update(dt, me, crash, scene); trains.update(dt, me, crash); people.update(dt, me, scene.cars, scene.time); planes.update(dt, me); boats.update(dt, me, cam); }
function driveRide(dt) {
  readInput(dt); if (ride === 'train') {
    if (driver.auto && (inp.gas > .3 || inp.stop > .3)) { driver.auto = false; hud.toast('You have the controls.', 1500); } const ev = driver.update(dt, inp); if (ev?.type === 'stop') { hud.toast(`${ev.name || 'Station'}\n${ev.off < 6 ? 'Perfect stop' : `Stopped ${opt.unit === 'mph' ? Math.round(ev.off * 1.094) + ' yd' : Math.round(ev.off) + ' m'} from the mark`}, ${ev.pts} points`, 3600); sound.chime(1); } else if (ev?.type === 'depart') { hud.toast('Doors closed. Off you go.', 1500); sound.tone(880, .12, .2); sound.tone(660, .2, .2, 'triangle', .14); } else if (ev?.type === 'journey') { hud.toast(`You have arrived\n${ev.name}`, 4800); sound.chime(4); } else if (ev?.type === 'turn') { hud.toast(ev.end ? 'End of the line: changing ends' : 'Changing ends: the way leads back out of here', 2600); camS.yaw = yawOf(me.quat); camS.fresh = true; } else if (ev?.type === 'lost') rejoin(); else if (ev?.type === 'missed') hud.toast(`You ran past ${ev.name || 'the station'}`, 2000);
    if (driver.over > .1) camS.shake = Math.max(camS.shake, .12);
  } else if (ride === 'boat') {
    ship.wind = wx; if (ship.auto && (inp.gas > .3 || inp.stop > .3 || Math.abs(inp.steer) > .3 || inp.hand)) { ship.auto = false; hud.toast('You have the helm. Press G to hand it back.', 1900); } const ev = ship.update(dt, inp); if (ship.hit) crash(ship.hit);
    if (ev?.type === 'arrived') { hud.toast(ev.short ? `As near as this boat gets\nto ${ev.name || 'your pin'}` : `You have arrived\n${ev.name || ''}`, 4500); sound.chime(4); plan.b = null; } else if (ev?.type === 'blocked') hud.toast('No way through here for this boat. A low bridge or the shore is in the way.', 3600); else if (ev?.type === 'slap') { spray.burst(ship, ev.v); camS.shake = Math.max(camS.shake, Math.min(.3, ev.v * .035)); } else if (ev?.type === 'bridge' && ev.v > 2) hud.toast('That bridge is too low', 1600); else if (ev?.type === 'freed') { hud.toast('Towed back into open water', 1900); camS.yaw = ship.yaw; camS.fresh = true; post.resetMotion(); }
  } else {
    const ev = plane.update(dt, inp); if (plane.hit) crash(plane.hit); if (ev?.type === 'touch') { const soft = ev.vs < 1.4 ? 'Butter-smooth' : ev.vs < 2.8 ? 'Good landing' : 'Firm landing'; sound.crash(Math.min(4, ev.vs)); camS.shake = Math.min(.4, ev.vs * .06); hud.toast(`${soft}${onStrip(14) ? '' : ', off the runway'}\n${opt.unit === 'mph' ? Math.round(ev.vs * 197) + ' ft/min' : ev.vs.toFixed(1) + ' m/s'} at ${kmh(ev.v)}`, 3200); } else if (ev?.type === 'landed') { hud.toast(ev.name ? `You have arrived\n${ev.name}` : 'Landed and stopped', 3600); if (ev.name) sound.chime(4); } else if (ev?.type === 'hands') hud.toast('You have the controls.', 1600);
    else if (ev?.type === 'crash') { hud.toast(ev.what === 'water' ? 'Down in the water' : ev.what === 'building' ? 'You hit a building' : 'Hard impact', 2200); for (let i = 0; i < 46; i++) { const a = Math.random() * 6.28, k = Math.random(), w = ev.what === 'water'; fx.puff(me.pos.x, me.pos.y, me.pos.z, Math.sin(a) * k * 13, 4 + Math.random() * 10, Math.cos(a) * k * 13, w ? [.8, .88, .92] : k > .7 ? [2.4, 1.1, .3] : [.16, .15, .15], .7, 2.2 + k * 3, 1.4 + Math.random() * 1.6); } }
    else if (ev?.type === 'again') restart(); const a = plane.ap; if (a?.land && a.d < 14000) { const r = plane.runway(planes.runways()); if (r) { plane.pilot({ mode: 'land', r, name: a.name }); plan.b = null; } } if ((planTick = (planTick + 1) % 20) === 0) plane.runwayNear = plane.agl < 300 && onStrip(260, 1800);
  }
  bustle(dt); if (!lastGood) lastGood = { x: me.pos.x, z: me.pos.z, h: me.pos.y, a: yawOf(me.quat) }; const lead = Math.min(ride === 'plane' ? 5 : 6, 1300 / Math.max(1, me.speed)); if ((rangeT = (rangeT + 1) % 30) === 0) range(); world.update(me.pos.x + me.vel.x * lead, me.pos.z + me.vel.z * lead); if (Math.hypot(me.pos.x, me.pos.z) > (ride === 'plane' ? 160000 : 70000) && !(plane.ap?.mode === 'land') && !me.dead) again();
}
let planTick = 0, rangeT = 0;
const onStrip = (wide, long = 60) => planes.runways().some(r => { const dx = (r.b.x - r.a.x) / r.L, dz = (r.b.z - r.a.z) / r.L, s = (me.pos.x - r.a.x) * dx + (me.pos.z - r.a.z) * dz; return s > -long && s < r.L + long && Math.abs(-(me.pos.x - r.a.x) * dz + (me.pos.z - r.a.z) * dx) < wide + (long > 100 ? 0 : 12); });
function drive(dt) {
  if (ride !== 'car') return driveRide(dt);
  readInput(dt); inp.wheel = null; if (car.aid !== auto.on || car.mode !== opt.drive) car.handle(opt.drive, auto.on); // steadier hands while it drives itself
  if (auto.on && !car.chute) { if (hands) { auto.stop(); autoUI(); hud.toast('You have the wheel. Press G to hand it back.', 2200); } else autopilot(auto.update(dt, car, inp, scene)); }
  else if (car.easy && !car.chute && !hands && Math.abs(inp.steer) < .04) { hold.t += dt; if (hold.t > .12) { const w = assist(lanes, car, hold); if (w) inp.wheel = w; } } else { hold.off = null; hold.t = 0; }
  if (sprint.on && sprint.time < 0) { inp.throttle = inp.brake = 0; inp.hand = car.speed > .5; }
  car.update(dt, inp, world); if (car.landed) { car.landed = false; sound.crash(4); camS.shake = .25; } if (car.hit) crash(car.hit);
  if (!Number.isFinite(car.pos.x + car.quat.w)) { car.quat.identity(); car.pos.set(lastGood.x, lastGood.h + 1, lastGood.z); reset(); }
  bustle(dt); sprint.update(dt, car);
  swim = car.wet > 0 ? swim + dt : 0; if (swim > 1.6) { swim = 0; reset('Fished out of the water'); } if (car.over > 2.2) reset('Back on your wheels'); if (car.lost > .5) { car.lost = 0; reset('Back in the tunnel'); } wedged = inp.throttle + inp.brake > .5 && car.speed < 1.2 && car.grounded < 3 && !car.chute ? wedged + dt : 0; if (wedged > 2.5) { wedged = 0; reset('Pulled you free'); }
  const g = world.ground(car.pos.x, car.pos.z, car.pos.y + 60, G); if (g.ok && car.pos.y < g.h - 60 && !car.wheels.some(w => w.g.tunnel)) reset();
  const v = Math.abs(car.vf || 0); if (v > TOP[gear] * .97 && gear < 6) gear++; else if (gear > 1 && v < TOP[gear - 1] * .72) gear--; const r = clamp(.14 + .86 * v / TOP[gear], .14, 1) ; rpm = damp(rpm, car.grounded ? r : clamp(.3 + inp.throttle * .7, 0, 1), 9, dt);
  if (car.grounded === 4 && car.offroad === 0 && (good += dt) > .4) { good = 0; lastGood = { x: car.pos.x, z: car.pos.z, h: car.pos.y - car.s.com, a: yawOf(car.quat) }; }
  world.update(car.pos.x, car.pos.z);
  if (Math.hypot(car.pos.x, car.pos.z) > 60000 && car.grounded > 2) again(); // start a fresh patch of map before the numbers get too big
}
function frame() {
  requestAnimationFrame(frame); if (window.anyroad.hold) { clock.getDelta(); return; } if (mode === 'menu' || mode === 'seek') { sound.update(false, { rpm: 0, load: 0, slip: 0, speed: 0 }); return; } const dt = Math.min(clock.getDelta(), .06); if (mode === 'load') { loading(); return; }
  if (rec.on && !paused) return film(); const c0 = performance.now(); if (!paused) drive(dt); else world.update(me.pos.x, me.pos.z);
  render(paused ? 0 : dt); if (meter.on) times(performance.now() - c0, dt);
}
// One frame of a recording: several moments while the shutter is open, then the time until it opens again
function film() {
  if (rec.busy) return; const h = SHUTTER / FPS / SHOTS, rest = (1 - SHUTTER) / FPS; for (let i = 0; i < SHOTS; i++) { drive(h); if (mode !== 'drive') return record(); render(h, [i, SHOTS]); } rec.frame(); drive(rest); if (mode !== 'drive') return record(); render(rest, null, true);
  const s = rec.n / FPS; $('rec').textContent = `Recording ${s.toFixed(1)} s`; if (rec.n >= rec.max) record();
}
let saving = false;
async function record() {
  if (saving) return; if (rec.on) { saving = true; $('rec').textContent = 'Saving the film'; const b = await rec.stop(); saving = false; $('rec').hidden = true; $('recLabel').textContent = 'Record'; clock.getDelta(); post.resetMotion(); if (!b) return hud.toast('The film could not be saved.', 2600); const a = document.createElement('a'), d = new Date(); a.href = URL.createObjectURL(b); a.download = `anyroad-${d.toISOString().slice(0, 16).replace(/[:T]/g, '-')}.webm`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); window.anyroad.film = b; return hud.toast(`Film saved\n${(rec.n / FPS).toFixed(1)} s, ${(b.size / 1e6).toFixed(1)} MB`, 3600); }
  if (!post.on) return hud.toast('Recording needs Detail set to Medium or High.', 2600); if (!Recorder.able) return hud.toast('This browser cannot encode video. Try Chrome or Edge.', 3000); saving = true; const ok = await rec.start().catch(() => false); saving = false; if (!ok) return hud.toast('This browser cannot encode video at this size.', 3000); post.resetMotion(); $('rec').hidden = false; $('recLabel').textContent = 'Stop'; hud.toast('Recording. The game runs in slow motion meanwhile;\nthe film will not. V stops it.', 3600);
}
// The list of what each part of the picture costs
let cpu = 0, timeT = 0, pace = 0;
function times(ms, dt) {
  cpu += (ms - cpu) * .06; if (dt) pace += (dt * 1000 - pace) * .06; if ((timeT += dt) < .4) return; timeT = 0; const L = [...meter.ms].filter(([, v]) => v > .004).sort((a, b) => b[1] - a[1]), top = Math.max(1, ...L.map(e => e[1])), row = (n, v, k) => { const r = document.createElement('tr'); r.innerHTML = '<td></td><td><i></i></td><td></td>'; r.children[0].textContent = n; r.children[1].firstChild.style.width = Math.min(100, v / top * 100) + '%'; r.children[2].textContent = v.toFixed(2); if (k) r.className = k; return r; };
  $('times').querySelector('tbody').replaceChildren(...L.map(([n, v]) => row(n, v)), row('Graphics card, all together', meter.total, 'sum'), row('Processor', cpu, 'sum')); $('times').querySelector('caption').textContent = `${Math.round(1000 / Math.max(1, pace))} frames a second. Milliseconds per frame:`;
}
function showTimes() { opt.times = opt.times ? 0 : 1; save(); timing(); }
function timing() { meter.on = !!opt.times; if (!opt.times) meter.stop(); meter.reset(); $('times').hidden = !opt.times; $('oM').value = String(opt.times || 0); if (opt.times && !meter.x) hud.toast('This browser does not say how long the graphics card takes.', 2600); }
function render(dt, part, blind) {
  const drv = ride === 'car'; if (drv) model.sync(car, dt, Math.max(env.uNight.value, dim), inp.brake > .1, auto.on ? auto.blink : 0); else if (ride === 'boat') hull?.sync(ship); else craft?.sync(plane, dt); const slip = drv ? Math.max(...car.wheels.map(w => w.contact && w.g.road ? w.slip : 0)) : 0; fx.update(dt, me, renderer.domElement.height / (2 * Math.tan(cam.fov * Math.PI / 360)));
  skies(dt); camera(dt || .0001); sky.update(dt, me.pos, cam.position, me.speed, ride === 'plane' ? Math.max(0, plane.agl) : 0); sky.mesh.position.copy(farCam.position); falling(dt); fronts.update(me.pos, ride === 'plane' ? plane.agl : ride === 'car' && car.chute ? 60 : 0); weather(dt); models.update(me.pos, ride === 'plane' ? plane.agl : 0, me.speed, dt); photos.update(me.pos.x, me.pos.z, me.speed, ride === 'plane' ? plane.agl : car.chute && ride === 'car' ? 0 : 0, dt); if (ride !== 'plane' || plane.agl < 90) { grass.update(me.pos.x, me.pos.z); parked.update(me.pos.x, me.pos.z); } if (drv) ribbon.update(auto, car, dt);
  sound.weather({ rain: wx.now.rain, hit: ride === 'plane' && plane.agl > 1 ? me.speed * .5 : me.speed, cloud: vapour.in, wind: wx.speed, roofed: roofed || !!world.tun, speed: me.speed }); sound.update(!paused, drv ? { kind: car.s.ev ? 'ev' : 'car', rpm: car.chute ? 0 : rpm, load: car.chute ? 0 : inp.throttle, slip, speed: car.speed, dirt: car.offroad > 1 && car.grounded } : ride === 'train' ? { kind: driver.spec.kind === 'steam' ? 'steam' : 'train', rpm: driver.v / driver.spec.top, load: driver.gas, slip: driver.over > .1 ? .6 : 0, speed: driver.v, dt } : ride === 'boat' ? { kind: 'boat', low: clamp(1 - ship.L / 60, 0, 1), rpm: clamp(Math.abs(ship.gas) * .55 + ship.speed / ship.spec.top * .4 + (ship.up > .3 ? .15 : 0), 0, 1.2), load: Math.abs(ship.gas), sail: ship.spec.sail && ship.eff > .3, speed: ship.speed, dt } : { kind: plane.s.prop ? 'prop' : 'jet', rpm: plane.throttle, load: plane.burner ? 1.6 : plane.throttle, slip: 0, speed: me.speed, stall: plane.stall, dt }); if (!drv) rideUI();
  const y = yawOf(me.quat); hud.update(dt || .1, me, y, { ride, agl: plane.agl, runs: ride === 'plane' ? (runT = (runT + 1) % 40) === 1 || !runs ? runs = planes.runways() : runs : null, unit: opt.unit, gear: ride === 'train' ? String(Math.min(999, Math.round((driver.limit || 0) * (opt.unit === 'mph' ? 2.23694 : 3.6) / 5) * 5)) : ride === 'boat' ? '' : car.vf < -.5 ? 'R' : String(gear), rpm: ride === 'train' ? driver.gas || 0 : ride === 'plane' ? plane.throttle : ride === 'boat' ? Math.abs(ship.gas) : rpm, boats: ride === 'boat' ? boats.list : null, cars: traffic.cars, goal: plane.ap?.mode === 'goto' && ride === 'plane' ? plane.ap : ride === 'boat' && ship.nav?.xz ? { x: ship.nav.xz.at(-2), z: ship.nav.xz.at(-1) } : sprint.on ? sprint.g : goal.visible ? { x: goal.position.x, z: goal.position.z } : null, auto: ride === 'train' ? driver.nav || auto : ride === 'boat' ? ship.nav || auto : auto, trains: trains.list });
  if (auto.on && drv) { const r = auto.route, n = auto.next(); hud.set('aTurn', r ? n && n.d < 2500 ? `${n.text} in ${away(n.d)}` : `To ${r.to.name || 'your pin'}` : `${auto.wild ? 'Extreme' : 'Autodrive'}: ${auto.road ? 'staying on ' + auto.road : 'following the road'}`); hud.set('aInfo', auto.wild && auto.rush ? `${auto.say ? auto.say + '. ' : ''}${auto.rush.miss} near miss${auto.rush.miss === 1 ? '' : 'es'}${r ? `, ${away(auto.left)} to go` : ''}` : auto.say || (r ? `${away(auto.left)} to go, about ${took(auto.eta())}` : 'Open the map to choose a destination')); $('auto').classList.toggle('busy', !!auto.say); }
  if (sprint.on) { $('rtime').textContent = Math.max(0, sprint.time).toFixed(1) + ' s'; $('rinfo').textContent = `Beacon ${sprint.n + 1} of ${GATES}, ${opt.unit === 'mph' ? Math.round(sprint.dist * 1.094) + ' yd' : Math.round(sprint.dist) + ' m'}`; const a = Math.atan2(sprint.g.x - car.pos.x, sprint.g.z - car.pos.z) - camS.yaw - look.yaw; $('arrow').style.transform = `rotate(${-a}rad)`; }
  if (blind) return; const done = draw(dt, part);
  meter.end(); if (!done) return;
  stat.n++; const now = performance.now(); if (now - stat.t > 1000) { stat.fps = stat.n * 1000 / (now - stat.t); stat.t = now; stat.n = 0; }
}

// The picture itself. part: [i, n] when several moments make up one frame of a recording
const lookOf = dt => ({ ground: sky.groundMat.color, alt: cam.position.y - Math.min(0, sky.floor ?? 0), exposure: sky.exposure, day: sky.day, disc: sky.disc, sun: sky.lightDir, stars: sky.stars, time: env.uTime.value, dt }), sh = renderer.shadowMap;
function draw(dt, part) {
  meter.start('Land seen from above'); relief.update(me.pos.x, me.pos.z); if (sea.look(ride === 'plane' && plane.agl > 150) || (sea.farT > 0 && post.frame % 3 === 0)) { meter.start('Waves'); sea.waves(env.uTime.value); } meter.stop();
  post.keepLast = env.uWet.value > .01; probe.on = post.on; probe.update(PP.set(me.pos.x, me.pos.y + (ride === 'plane' ? .5 : 1.1), me.pos.z), sky.groundMat.color, meter);
  if (!post.on) { parked.cull(cam); renderer.setRenderTarget(null); renderer.setClearColor(0, 1); renderer.clear(); sh.autoUpdate = false; renderer.render(scenes.far, farCam); renderer.clearDepth(); sh.autoUpdate = true; renderer.render(scenes.near, cam); return true; }
  scenes.near.updateMatrixWorld(); parked.cull(cam); sea.reflect(scenes, cam, farCam, post.w, post.h, meter);
  renderer.setClearColor(0, 0); meter.start('Far country'); renderer.setRenderTarget(post.far); renderer.clear(); sh.autoUpdate = false; renderer.render(scenes.far, farCam);
  meter.start('Near world'); renderer.setRenderTarget(post.near); renderer.clear(); sh.autoUpdate = true; renderer.render(scenes.near, cam); const done = post.finish(cam, farCam, lookOf(dt), part); renderer.setRenderTarget(null); return done;
}
// The weather goes its way: sky and light are worked out again whenever it has moved on, lightning flashes, the wind blows
const wx = sky.wx, WG = { h: 0 }, LP = new THREE.Vector3(), LD = new THREE.Vector3(), lamp = [LP, LD, 0]; let dim = 0, roofT = 0, roofed = false;
function skies(dt) {
  if (dt > 0) { const w = wx.speed; if (wx.update(dt)) sky.set(sky.hour); else if (w !== wx.speed) sea.blow(blowing()); } const N = wx.now; car.slick = N.slick; dim = N.rain > .1 || N.snow > .1 || N.mist > 8e-4 || N.dust > .5 ? .3 : 0; env.uRainy.value = N.rain; env.uGale.value = clamp(wx.speed / 16, .1, 1.9); env.uBlow.value.set(wx.vx, wx.vz); grass.buried = N.lie > .45; volume.quick = wx.pace > 2;
  const s = wx.strike; if (s) { volume.bolt.value.set(cam.position.x + s.x, (volume.base ?? 1000) + N.thick * .3, cam.position.z + s.z, 0); sound.thunder(s.d); } volume.bolt.value.w = wx.flash; sky.flash(wx.flash);
  if (roofT-- <= 0) { roofT = 6; const { lat, lon } = world.toLL(me.pos.x, me.pos.z); wx.cold = Math.abs(lat) * .75 + me.pos.y / 140 > 50; roofed = false; if (ride !== 'plane' && !world.tun) { const y = me.pos.y; WG.h = y; world.ground(me.pos.x, me.pos.z, y + 45, WG); roofed = WG.ok && WG.road && WG.h > y + 3.4; } }
}
function blowing() { return Math.round(clamp(sky.wx.speed * .62 + 2.4, 2.4, 16)); }
function falling(dt) {
  lamp[2] = 0; if (ride === 'car' && model.beam) { model.beam.getWorldPosition(LP); model.beam.target.getWorldPosition(LD).sub(LP).normalize(); lamp[2] = Math.max(env.uNight.value * 3.2, dim * .5); } const air = ride === 'plane', agl = air ? Math.max(0, plane.agl) : 0;
  rain.update(dt, { wx, cam, vel: me.vel, pos: me.pos, height: renderer.domElement.height, roofed, tunnel: !!world.tun, flying: air, agl, above: cam.position.y > (volume.base ?? 1e5) + wx.now.thick * .8, base: volume.base ?? 1000, low: me.pos.y - agl, lamp, q: opt.q });
  vapour.update(dt, me, air, cam, wx, roofed || !!world.tun, view === 2, plane); volume.self.value = air && agl > 150 ? cam.position.distanceTo(me.pos) + plane.s.len + plane.s.span * .3 : 0; plane.bumps = air ? vapour.air : null;
}
let peak = 0, peakT = 0; const flyers = [], PP = new THREE.Vector3();
function weather(dt) { // clouds, the holes flown into them, and what a low pass does to the water
  const agl = ride === 'plane' ? Math.max(0, plane.agl) : 0, low = me.pos.y - agl; if (peakT-- <= 0) { peakT = 40; peak = low; let dale = low; for (const m of [world.near, world.far]) for (const t of m.values()) if (t.group && (t.d ?? 0) < 6500) { peak = Math.max(peak, t.hmax); if (t.d < 3000 && t.hmin > -500) dale = Math.min(dale, Math.max(t.hmin, -20)); } sky.floor = Number.isFinite(dale) ? dale : null; }
  volume.weather(dt, wx, cam, me, low, peak, ride === 'plane' && agl > 120); flyers.length = 0; if (ride === 'plane' && agl > 200) flyers.push({ id: 'me', x: me.pos.x, y: me.pos.y, z: me.pos.z, r: plane.s.span, v: me.speed }); for (const p of planes.list) if (p.y - low > 250 && Math.hypot(p.x - cam.position.x, p.z - cam.position.z) < 9000) flyers.push({ id: p.uid ||= 'a' + Math.random(), x: p.x, y: p.y, z: p.z, r: 16, v: p.v }); volume.carve(dt, flyers); volume.look(cam); volume.shade(cam.position.x, cam.position.z);
  const wet = ride === 'plane' && plane.surf?.water, push = wet && !(plane.dead > 0) ? clamp(1.15 * Math.exp(-agl / 13) - .06, 0, 1) * clamp(plane.speed / 60, 0, 1) : 0; sea.wake(dt, me, push, low, ride === 'boat' ? [ship, ...boats.list] : boats.list, cam); if (push) spray.low(dt, me, push, low); if (ride === 'boat') spray.bow(dt, ship); spray.update(dt);
}
let runT = 0, runs = null;
function rideUI() { // the plate at the top and, for planes, the instruments
  if (ride === 'train' && driver.nav) { const d = driver, n = d.nav, r = n.route, t = n.stop, last = r.stops.length - 1; $('kSkip').hidden = !(t && t.s - n.s > 6000); hud.set('rTitle', d.say && !/^(Slowing|Stopping)/.test(d.say) || !t ? d.say || 'Last stop' : `Next stop ${t.name} in ${away(Math.max(0, d.stop?.nav ? d.stop.d : t.s - n.s))}`); hud.set('rSub', d.T.over || d.T.c.want ? d.route(away) : !d.auto ? 'You have the controls. G hands back to the autopilot' : !t ? '' : n.i === last ? `Last stop, ${n.i} of ${last}` : `Stop ${n.i} of ${last}, ${away(n.left)} to ${r.stops[last].name}`); $('ride').className = d.red ? 'red' : d.auto ? 'auto' : ''; }
  else if (ride === 'train') { $('kSkip').hidden = true; const d = driver, s = d.stop; hud.set('rTitle', d.say || (s ? `${s.name || 'Station'} in ${away(Math.max(0, s.d))}` : 'Clear line ahead')); hud.set('rSub', (d.T.over || d.T.c.want) && d.route(away) || (d.say && s ? `${s.name || 'Station'} in ${away(Math.max(0, s.d))}` : d.route(away) ? d.route(away) : d.auto ? 'Autopilot is driving' : `${d.spec.name}, ${d.score} points`)); $('ride').className = d.red ? 'red' : d.auto ? 'auto' : ''; }
  else if (ride === 'boat') { const s = ship, n = s.nav, to = n?.route.to.name || 'your pin'; $('kSkip').hidden = !(n && s.auto && n.left > 5000); hud.set('rTitle', s.say || (n ? `To ${to}` : s.auto ? 'Autopilot: following the water' : s.spec.sail && s.speed < 1.5 && s.gas > .2 && s.eff < .15 ? 'Into the wind: turn to the side' : s.spec.name)); hud.set('rSub', n ? `${away(n.left)} to go, about ${took(n.left / (s.spec.top * .8))}${s.auto ? '' : '. G hands back to the autopilot'}` : s.spec.sail ? `Wind ${kmh(Math.max(3.5, wx.speed))}, ${s.eff > .8 ? 'fair' : s.eff > .3 ? 'close' : 'from ahead'}` : s.auto ? 'Open the map to choose a destination' : 'G autopilot, C camera'); $('ride').className = s.auto ? 'auto' : ''; }
  else { const p = plane, a = p.ap; hud.set('rTitle', p.dead > 0 ? 'Back in the air in a moment' : p.stall ? 'Stall! Nose down, add power' : a?.say || (a ? a.mode === 'goto' ? `Flying to ${a.name || 'your pin'}` : 'Autopilot: holding course' : p.onGround ? p.speed > p.s.vs * 1.02 ? 'Pull up now' : p.throttle > .3 ? 'Taking off' : 'On the ground' : p.agl < 120 && p.vel.y < -1 ? 'Close to the ground' : p.s.name)); hud.set('rSub', a?.mode === 'goto' ? `${away(a.d || 0)} to go` : a?.mode === 'land' ? `${away(a.d || 0)} to the runway` : p.onGround ? `Fly at ${kmh(p.s.vs * 1.1)}` : 'G autopilot, L land for me'); $('ride').className = p.stall || p.dead > 0 ? 'red' : a ? 'auto' : ''; hud.instruments(p, opt.unit); }
}

// ---------------------------------------------------------------- menu
let picked = null, journey = null; const esc = (tag, txt) => { const e = document.createElement(tag); e.textContent = txt; return e; };
function setPick(p) { picked = p; $('pName').textContent = p.name || (p.road ? 'This road' : 'Dropped pin'); $('pSub').textContent = p.sub || `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`; $('go').disabled = $('setA').disabled = $('setB').disabled = false; if (opt.ride === 'train') journey?.near(p); document.querySelectorAll('#spots button').forEach(b => b.classList.toggle('on', b.dataset.n === p.name)); }
// The A to B planner. A defaults to the car when a drive is under way.
const plan = { a: null, b: null, route: null, id: 0 };
function planUI(msg) { const A = plan.a || (here && lastGood ? { name: `${{ plane: 'Your plane', boat: 'Your boat' }[opt.ride] || 'Your car'}, where it is now` } : null); $('aName').textContent = A ? A.name || 'Dropped pin' : 'Pick a place, then “Start from here”'; $('bName').textContent = plan.b ? plan.b.name || 'Dropped pin' : `Pick a place, then “${$('setB').textContent}”`; $('aName').parentNode.classList.toggle('on', !!A); $('bName').parentNode.classList.toggle('on', !!plan.b); $('goAuto').disabled = !plan.route; $('tripInfo').textContent = msg ?? (plan.route ? `${away(plan.route.length)}, about ${took(plan.route.time)}` : ''); return A; }
async function planRoute() {
  journey?.show(opt.ride === 'train'); if (opt.ride === 'train') { plan.id++; return; } plan.route = null; const A = planUI(), id = ++plan.id, live = !plan.a; if (!A || !plan.b) { globe.trip(plan.a, plan.b); return; } const from = live ? world.toLL(me.pos.x, me.pos.z) : plan.a; if (opt.ride === 'plane') { const d = dist(from, plan.b), s = PLANES[opt.plane]; plan.route = { air: true, live: live && ride === 'plane', from, to: plan.b, length: d, time: d / (s.vmax * .8), pts: [[from.lat, from.lon], [plan.b.lat, plan.b.lon]] }; globe.trip(from, plan.b, plan.route.pts, true); return planUI(); } if (opt.ride === 'boat') { planUI('Looking for a way over the water'); globe.trip(from, plan.b); const k = SHIPS[opt.boat]; try { const r = await seaRoute(from, plan.b, k.room, k.top); if (id !== plan.id) return; r.live = live && ride === 'boat'; plan.route = r; globe.trip(from, plan.b, r.pts, true); return planUI(r.short > Math.max(1500, r.cell * 3) ? `${away(r.length)}, about ${took(r.time)}. Ends ${away(r.short)} from your pin, where the water does` : undefined); } catch (e) { if (id === plan.id) planUI({ far: 'That is too far for one trip. Pick somewhere nearer.', near: 'You are already there', dry: 'No way over water between these two places' }[e.message] || 'The map server is not answering. Try again.'); return; } } planUI('Finding a route'); globe.trip(from, plan.b);
  try { const r = await findRoute(from, plan.b, live && !car.chute ? compass() : undefined); if (id !== plan.id) return; r.live = live; plan.route = r; globe.trip(from, plan.b, r.pts, true); planUI(); } catch (e) { if (id === plan.id) planUI(/NoRoute|NoSegment/.test(e.message) ? 'No road connects these two places' : 'The routing service is not answering. Try again.'); }
}
function setEnd(k) { if (!picked) return; plan[k] = { lat: picked.lat, lon: picked.lon, name: picked.name || 'Dropped pin' }; planRoute(); }
function goAuto() { const r = plan.route; if (!r) return; if (r.sea) { const nav = new SeaNav(r), p = r.pts[0], q = r.pts.find((q, i) => r.s[i] > 80) || r.pts[1]; plan.a = null; auto.clear(); if (r.live) { resume(); ship.follow(nav); return hud.toast(`Taking you to ${r.to.name || 'your pin'}. Steer any time to take over.`, 3200); } ship.nav = nav; ship.auto = true; return hop({ lat: p[0], lon: p[1], name: r.from.name, sub: `Autopilot to ${r.to.name}`, yaw: Math.atan2((q[1] - p[1]) * Math.cos(p[0] * Math.PI / 180), p[0] - q[0]), ride: 'boat' }); } if (r.air) { const ap = bound({ mode: 'goto', lat: r.to.lat, lon: r.to.lon, name: r.to.name, v: PLANES[opt.plane].vmax * .8 }); plan.a = null; if (r.live) { resume(); Object.assign(ap, world.toXZ(ap.lat, ap.lon)); if (plane.onGround) return depart(ap); plane.pilot(ap); return hud.toast(`Flying you to ${ap.name || 'your pin'}`, 2600); } const yaw = Math.atan2((r.to.lon - r.from.lon) * Math.cos(r.from.lat * Math.PI / 180), r.from.lat - r.to.lat); return hop({ lat: r.from.lat, lon: r.from.lon, name: r.from.name, sub: `Autopilot to ${r.to.name}`, yaw, ap, ride: 'plane' }); } auto.setRoute(r); auto.on = true; if (r.live) { resume(); if (!car.chute) auto.start(car); showGoal(); hud.toast(`Driving you to ${r.to.name}. Steer any time to take over.`, 3200); } else { const p = r.pts[0], q = r.pts.find((q, i) => r.s[i] > 15) || r.pts[1]; hop({ lat: p[0], lon: p[1], acc: 12, name: r.from.name, sub: `Autodrive to ${r.to.name}`, yaw: Math.atan2((q[1] - p[1]) * Math.cos(p[0] * Math.PI / 180), p[0] - q[0]) }); } plan.a = null; }
const globe = new Globe(setPick);
journey = new Journey({ globe, away, took, live: () => here && ride === 'train' && driver.T ? { ...world.toLL(me.pos.x, me.pos.z) } : null, speed: () => TRAINS[opt.train].tram ? 0 : TRAINS[opt.train].top * .6, go: (r, all, live) => { const nav = new RailNav(r, all), to = r.stops.at(-1).name; auto.clear(); if (live) { resume(); driver.follow(nav); return hud.toast(`Next stop ${nav.stop.name}\nHold Shift for a boost`, 3400); } const p = r.pts[0], q = r.pts.find((q, i) => r.s[i] > 60) || r.pts[1]; driver.nav = nav; hop({ lat: p[0], lon: p[1], name: r.stops[0].name, sub: `Train to ${to}`, yaw: Math.atan2((q[1] - p[1]) * Math.cos(p[0] * Math.PI / 180), p[0] - q[0]), ride: 'train' }); } });
$('go').onclick = () => { if (picked) travel({ ...picked }); }; $('setA').onclick = () => setEnd('a'); $('setB').onclick = () => setEnd('b'); $('goAuto').onclick = goAuto; $('random').onclick = () => globe.random(); $('resume').onclick = resume;
const spots = () => { $('spots').replaceChildren(); for (const [n, s, la, lo] of SPOTS[opt.ride]) { const b = esc('button', n); b.type = 'button'; b.dataset.n = n; b.append(esc('small', s)); b.onclick = () => globe.pick(la, lo, n, true, 13, s, { air: /in the air/.test(s) }); $('spots').append(b); } };
$('search').onsubmit = async e => {
  e.preventDefault(); const q = $('q').value.trim(), ul = $('results'); if (!q) return; ul.hidden = false; ul.replaceChildren(esc('li', 'Searching')); let r;
  try { r = await search(q); } catch { ul.replaceChildren(esc('li', 'Search is not answering. Click the map instead.')); return; } if (!r.length) { ul.replaceChildren(esc('li', `Nothing found for "${q}". Try a city or street name.`)); return; }
  ul.replaceChildren(...r.map(p => { const li = esc('li', ''), b = esc('button', p.name); b.type = 'button'; b.append(esc('small', p.sub)); b.onclick = () => { ul.hidden = true; globe.pick(p.lat, p.lon, p.name, true, 14, p.sub); }; li.append(b); return li; }));
};
function pickRide(r) { opt.ride = r; save(); garage(); planRoute(); if (r === 'train') journey.near(picked); }
document.querySelectorAll('#tabs button').forEach(b => { b.onclick = () => pickRide(b.dataset.ride); });
function garage() {
  const r = opt.ride, set = { car: SPECS, train: TRAINS, plane: PLANES, boat: SHIPS }[r], self = r === 'plane' || r === 'boat'; body.dataset.menu = r; document.querySelectorAll('#tabs button').forEach(b => { b.classList.toggle('on', b.dataset.ride === r); b.setAttribute('aria-pressed', b.dataset.ride === r); }); $('go').textContent = { car: 'Drive here', train: 'Take the train', plane: 'Fly here', boat: 'Sail here' }[r]; $('setB').textContent = r === 'plane' ? 'Fly me here' : r === 'boat' ? 'Take me here' : 'Drive me here'; $('goAuto').textContent = self ? 'Start autopilot' : 'Start autodrive'; $('hGarage').textContent = { car: 'Your car', train: 'Your train', plane: 'Your plane', boat: 'Your boat' }[r]; $('hTrip').textContent = self ? 'Autopilot from A to B' : 'Autodrive from A to B'; $('hSpots').textContent = { car: 'Roads worth the trip', train: 'Lines worth the trip', plane: 'Runways worth the trip', boat: 'Waters worth the trip' }[r]; $('q').placeholder = { car: 'Street, city or pass', train: 'Station or city', plane: 'Airport or city', boat: 'Harbour, lake or river' }[r]; planUI(); $('tag').textContent = { car: 'Drive anywhere on Earth, on its real roads.', train: 'Drive a train on the world’s real railways.', plane: 'Fly from real runways, over the real world.', boat: 'Sail the real seas, lakes and rivers of the world.' }[r]; spots();
  $('cars').replaceChildren(...Object.entries(set).map(([id, s]) => { const b = esc('button', ''); b.type = 'button'; b.append(esc('b', s.name), esc('small', s.note)); b.classList.toggle('on', id === opt[r]); b.onclick = () => { opt[r] = id; save(); if (r === 'car') buildCar(); else if (r === ride && mode === 'menu' && here) swap(); garage(); if (r === 'train') journey.plan(); }; return b; }));
  $('colors').replaceChildren(...PAINT.map((c, i) => { const b = esc('button', ''); b.type = 'button'; b.style.background = c; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', c === opt.color); b.setAttribute('aria-label', ['Red', 'Amber', 'Green', 'Blue', 'White', 'Black', 'Orange'][i]); b.classList.toggle('on', c === opt.color); b.onclick = () => { opt.color = c; save(); buildCar(); if (r !== 'car' && r === ride && here) swap(); garage(); }; return b; }));
}
function swap() { if (ride === 'plane') { const { pos, vel, quat, throttle, onGround, gt } = plane, y = yawOf(quat); buildCraft(); plane.start(pos.x, pos.y + (onGround ? plane.s.gear : 0), pos.z, y, Math.max(vel.length(), onGround ? 0 : plane.s.vs * 1.8), onGround); plane.throttle = throttle; plane.gt = gt; } else if (ride === 'train') { const v = driver.v; driver.place(opt.train, me.pos.x, me.pos.z, yawOf(me.quat), opt.color, 900, me.pos.y - 1); driver.v = Math.min(v, driver.spec.top); } else if (ride === 'boat') { const { x, z } = ship.pos, y = ship.yaw; buildHull(); if (ship.fits(x, z, y, 1.05)) ship.start(x, z, y, 0); else if (!ship.place(opt.boat, x, z, y)) ship.start(x, z, y, 0); } camS.fresh = true; } // new model, same place
garage();
const bind = (id, k, f) => { $(id).value = String(k === 'hour' ? opt.hour : +opt[k] === +opt[k] ? +opt[k] : opt[k]); $(id).addEventListener(k === 'hour' ? 'input' : 'change', e => { opt[k] = /^(unit|drive|fly|from|sky|wind)$/.test(k) ? e.target.value : +e.target.value; save(); f?.(); }); };
const reload = () => { const a = [...world.near.values(), ...world.far.values()]; world.gen++; for (const t of a) world.dispose(t); world.near.clear(); world.far.clear(); world.maskData.fill(0); world.mask.needsUpdate = true; if (mode === 'drive') { setPause(false); again(); } };
bind('oM', 'times', timing); timing(); bind('oU', 'unit'); bind('oP', 'pace', () => { pacing(); autoUI(); }); bind('oD', 'drive', () => car.handle(opt.drive, auto.on)); bind('oJ', 'fly', () => { plane.easy = opt.fly !== 'real'; }); bind('oF', 'from'); bind('oK', 'stick'); bind('oT', 'traffic', () => { traffic.on = !!opt.traffic; }); bind('oL', 'life', () => life(!!opt.life)); models.on = !!opt.real; bind('oR', 'real', () => models.set(!!opt.real)); bind('oS', 'sound', () => { sound.on = !!opt.sound; }); bind('oH', 'hour', () => { sky.set(opt.hour); }); bind('oW', 'sky', () => { sky.weather = opt.sky; sky.set(opt.hour); vapour.wet = 0; }); bind('oWi', 'wind', () => { wx.gust = opt.wind; }); bind('oC', 'drift', () => { wx.pace = opt.drift; }); bind('oQ', 'q', () => { quality(); reload(); }); bind('oSat', 'sat', () => { world.setSat(!!opt.sat); $('satCredit').hidden = !opt.sat; reload(); });
$('pResume').onclick = () => setPause(false); $('pMap').onclick = () => { setPause(false); openMap(); };
$('pLink').onclick = async () => { const p = world.toLL(me.pos.x, me.pos.z), u = `${location.origin}${location.pathname}#${p.lat.toFixed(5)},${p.lon.toFixed(5)}`; try { await navigator.clipboard.writeText(u); $('pLink').textContent = 'Link copied'; } catch { $('pLink').textContent = u; } setTimeout(() => { $('pLink').textContent = 'Copy link to this spot'; }, 2500); };
const h = location.hash.slice(1).split(',').map(Number); if (h.length === 2 && h.every(Number.isFinite) && Math.abs(h[0]) <= 85 && Math.abs(h[1]) <= 180) globe.m.once('load', () => globe.pick(h[0], h[1], null, true, 13)); else { const l = store.get('last'); if (l?.lat) setPick(l); }
planUI(); if (opt.ride === 'train') { journey.show(true); journey.near(picked); }
window.anyroad = { ship, seaRoute, SeaNav, nearestWater, get hull() { return hull; }, models, V3: THREE.Vector3, tick: dt => { env.uTime.value += dt; }, draw: dt => render(dt), resize(w, h) { fixed = w ? [w, h] : null; size(); }, driver, journey, plane, travel, change, swap, fx, get me() { return me; }, get ride() { return ride; }, world, car, lanes, auto, plan, opt, globe, findRoute, scenes, post, trains, people, planes, boats, probe, parked, scene, sky, meter, volume, wx, vapour, rain, fronts, relief, sea, spray, rec, record, traffic, sprint, stat, hop, inp, keys, cam, renderer, act, camS, look, step: (n = 1, dt = 1 / 60) => { for (let i = 0; i < n; i++) if (mode === 'load') loading(); else drive(dt); if (mode === 'drive' && !window.anyroad.blind) render(dt); }, get mode() { return mode; } };
frame();
