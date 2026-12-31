// The sun, the moon and the weather: where the light comes from, how strong it is and what colour, all day round. The air
// itself is worked out in atmo.js; this turns it into the lamps, the shadows and the environment map everything is lit by.
import * as THREE from 'three';
import { clamp, damp, sstep } from './geo.js';
import { Atmo, air, SKY } from './atmo.js';
import { lit } from './shade.js';
import { Weather } from './weather.js';

// Everything the sky lights up reads these shared uniforms.
export const env = {
  uTime: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() },
  uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uNight: { value: 0 }, uCover: { value: 0 }, uWet: { value: 0 }, uShade: { value: 0 }, // cloud cover, wet roads; uShade: spare
  uPud: { value: 0 }, uRainy: { value: 0 }, uSnowy: { value: 0 }, uGale: { value: .4 }, uBlow: { value: new THREE.Vector2(1, .3) }, // puddles, rain falling now, snow lying about, how hard the wind blows and where to
  uClip: { value: 3 }, // leaves closer to the camera than this are not drawn
};

const WIDE = 460, MOON = [.36, .45, .66], NIGHT = [.0085, .0145, .030];
const SAND = [1, .70, .42]; // what sand in the air does to the light
export class Sky {
  constructor(renderer, scenes) {
    this.renderer = renderer; this.hour = 15.5; this.south = false; this.wx = new Weather(); this.atmo = new Atmo(renderer); this.alt = 100; this.floor = null;
    const dome = disc => new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.BackSide, depthTest: false, depthWrite: false, fog: false, uniforms: { ...air, uDisc: this.uDisc }, vertexShader: 'out vec3 v; void main(){ v = position; gl_Position = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.); }',
      fragmentShader: `in vec3 v; layout(location = 0) out vec4 o; ${SKY} uniform vec3 uDisc; void main(){ vec3 d = normalize(v), c = sky(d)${disc ? ' + uDisc * smoothstep(.99995, .99997, dot(d, uSunD))' : ''}; o = vec4(c, 1.);\n#ifdef TONE_MAPPING\no.rgb = toneMapping(o.rgb);\n#endif\no = linearToOutputTexel(o); }` }));
    this.uDisc = { value: new THREE.Color() }; this.mesh = dome(true); this.mesh.frustumCulled = false; this.mesh.renderOrder = -10; scenes.far.add(this.mesh); // only seen when the picture is drawn without its finishing passes
    this.lights = [scenes.near, scenes.far].map((sc, i) => {
      const sun = new THREE.DirectionalLight(0xffffff, 1), probe = new THREE.LightProbe(); sun.layers.enable(2); probe.layers.enable(2); sc.add(sun, sun.target, probe); sc.fog = new THREE.FogExp2(0xffffff, 1 / 26000);
      if (!i) { sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0003; sun.shadow.normalBias = .07; }
      return { sun, probe, sc };
    });
    const w = this.wide = new THREE.DirectionalLight(0x000000, 0); w.layers.enable(2); w.castShadow = true; w.shadow.mapSize.set(2048, 2048); w.shadow.bias = -.0012; w.shadow.normalBias = .5; w.shadow.autoUpdate = false; Object.assign(w.shadow.camera, { left: -WIDE, right: WIDE, bottom: -WIDE, top: WIDE, near: 1, far: 2600 }); w.shadow.camera.updateProjectionMatrix(); scenes.near.add(w, w.target); this.tick = 0;
    this.pm = new THREE.PMREMGenerator(renderer); this.envScene = new THREE.Scene(); this.envScene.add(dome(false));
    const g = new THREE.Mesh(new THREE.CircleGeometry(900, 32).rotateX(-Math.PI / 2).translate(0, -30, 0), this.groundMat = new THREE.MeshBasicMaterial({ color: 0x555550, fog: false })); g.renderOrder = 1; this.envScene.add(g);
    this.fog = new THREE.Vector4(0, 0, 260, 0); this.moon = new THREE.Color(); this.amb = new THREE.Color(); this.disc = this.uDisc.value; this.lightDir = new THREE.Vector3(0, 1, 0); this.set(this.hour);
  }
  get weather() { return this.wx.kind; } set weather(k) { this.wx.set(k); }
  set(hour, south = this.south) {
    this.hour = (hour + 24) % 24; this.south = south; const W = this.wx.now, G = clamp(W.grey / .75, 0, 1), sand = SAND.map(v => 1 + (v - 1) * W.dust), a = (this.hour - 6) / 12 * Math.PI, el = Math.sin(a) * 1.02, dir = env.uSun.value;
    dir.set(Math.cos(a), el, (south ? -1 : 1) * (.42 + .2 * Math.max(0, el))).normalize(); const y = dir.y, night = 1 - sstep(-.21, -.03, y); this.day = 1 - night; env.uNight.value = 1 - sstep(-.12, .06, y); env.uCover.value = G; env.uWet.value = W.wet; env.uPud.value = W.pud; env.uSnowy.value = W.lie; this.strength = W.shade;
    this.dusk = 1 + 8 * sstep(.03, -.10, y); const moon = y < -.12, L = this.lightDir.copy(dir); if (moon) L.set(-dir.x * .6, .75, dir.z).normalize(); else if (L.y < .05) { L.y = .05; L.normalize(); }
    // the sky, and what of the sunlight comes through it
    air.uMie.value = W.haze; air.uGloom.value = W.grey; air.uSunD.value.copy(dir); air.uGlow.value.set(...NIGHT.map(v => v * night * (1 - W.grey * .35)), this.day); this.moonlit = moon; this.view();
    const s = this.atmo.sunlight(y).map((v, i) => v * W.sun * sand[i]), up = clamp((y + .02) / .06, 0, 1), sun = moon ? MOON.map(v => v * sstep(-.11, -.2, y) * (1 - W.grey * .6)) : s.map(v => v * up), E = sun.reduce((p, c) => p + c, 0) / 3;
    const day = this.day * clamp(y * 5, 0, 1), cl = [...[.97, 1, 1.05].map((v, i) => (v * E * 2 + sun[i]) / 3 * (.085 - .035 * G)), (.34 - .19 * G) * day]; let A = this.atmo.ambient([0, 0, 0], cl); const B = [.20, .19, .145].map((v, i) => v + ([.70, .73, .78][i] - v) * W.lie * .8).map((v, i) => v / Math.PI * (sun[i] * L.y + A.up[i])); A = this.atmo.ambient(B, cl); const lift = 1.15 + night * 1.1; // eyes make more of a moonlit night than a camera would
    this.tick = 0; for (const { sun: l, probe, sc } of this.lights) { l.color.setRGB(...sun); probe.sh.copy(A.sh); probe.intensity = lift; sc.fog.color.setRGB(...A.horizon.map((v, i) => v * sand[i])); sc.fog.density = lit.uHazeK.value = 1 / W.far; } this.sh0 = A.sh.coefficients[0].clone();
    env.uSunCol.value.setRGB(...sun.map(v => v / 4.2)); env.uHorizon.value.setRGB(...A.horizon.map((v, i) => v * sand[i])); env.uZenith.value.setRGB(...A.zenith); this.groundMat.color.setRGB(...B); this.moon.setRGB(...(moon ? sun : [0, 0, 0])); this.amb.setRGB(...A.up.map(v => v / Math.PI)); { const g = (s[0] + s[1] + s[2]) / 3 / Math.max(1e-3, (s[0] + s[1] + s[2]) / 3 / W.sun), k = W.grey * .7, l = Math.max(...s, 1e-3); this.tint = s.map(v => W.sun * (1 + (Math.min(1.6, l / Math.max(v, l * .35)) * .86 - 1) * k)); } this.stars = night * (1 - G); this.disc.setRGB(...(moon ? [0, 0, 0] : s.map(v => v * 26 * (1 - G) ** 2)));
    // exposure: like an eye, it opens in the dark, but not all the way
    const light = E * Math.max(.12, L.y) + (A.up[0] + A.up[1] + A.up[2]) / 3 * lift; this.exposure = clamp(.98 * (4.6 / Math.max(.02, light)) ** .62, .7, 3.4 - 1.6 * night); { const c = 1 - clamp(W.grey * 3 + W.dust * 3, 0, 1); this.mist = W.mist * (1 + c * 9 * sstep(10, 7.5, this.hour) * sstep(4, 5.5, this.hour) + c * 2.5 * sstep(16, 18, this.hour) * sstep(20, 18.5, this.hour)); this.fog.x = this.mist; this.fog.z = c > .5 && this.hour < 10 && this.hour > 4 ? 210 : W.mistH; } this.sand = sand;
    this.onSet?.(this); this.envRT?.dispose(); this.envRT = this.pm.fromScene(this.envScene, 0, 1, 3000); this.onEnv?.(this.envRT.texture);
  }
  // lightning lights up everything at once
  flash(k) { if (!k && !this.lit) return; this.lit = k; for (const { probe } of this.lights) { probe.sh.coefficients[0].copy(this.sh0); const v = k * (4 + 5 * this.day); probe.sh.coefficients[0].x += v * .82; probe.sh.coefficients[0].y += v * .88; probe.sh.coefficients[0].z += v; } }
  view() { air.uE0.value = 5.4 * this.dusk; this.atmo.view(this.alt); if (this.moonlit) air.uE0.value = 0; this.seen = this.alt; } // by night the clouds and the haze are lit by the moon instead
  // focus: the player; up: height above the ground, for aircraft
  update(dt, focus, camPos, speed, up = 0) {
    this.alt = Math.max(2, camPos.y); if (Math.abs(this.alt - this.seen) > 12 + this.seen * .03) this.view(); const foot = Math.min(this.floor ?? 1e9, focus.y - up); if (this.foot === undefined || Math.abs(foot - this.foot) > 900) this.foot = foot; else this.foot = damp(this.foot, foot, .35, dt); this.fog.y = this.foot; this.onFog?.(this.fog);
    const { sun } = this.lights[0], R = 70 + Math.min(90, speed * 1.4), c = sun.shadow.camera, snap = 2 * R / 2048 * 4;
    if (Math.abs((c.right || 0) - R) > 12) { c.left = c.bottom = -R; c.right = c.top = R; c.near = 1; c.far = 900; c.updateProjectionMatrix(); }
    const x = Math.round(focus.x / snap) * snap, z = Math.round(focus.z / snap) * snap; sun.target.position.set(x, focus.y, z); sun.position.copy(sun.target.position).addScaledVector(this.lightDir, 420);
    if (this.wide.castShadow && this.tick-- <= 0) { this.tick = 10; const w = this.wide, W = up < 60 ? WIDE : WIDE + Math.min(1700, up * 1.7), sc = w.shadow.camera, q = 2 * W / 2048 * 4; if (Math.abs(sc.right - W) > sc.right * .15) { sc.left = sc.bottom = -W; sc.right = sc.top = W; sc.updateProjectionMatrix(); } w.target.position.set(Math.round(focus.x / q) * q, focus.y - up, Math.round(focus.z / q) * q); w.position.copy(w.target.position).addScaledVector(this.lightDir, 1300); w.shadow.needsUpdate = true; } // the wide map is redrawn only now and then
    lit.uShK.value.set(899 * .022 / (2 * c.right), 2599 * .022 / (2 * this.wide.shadow.camera.right), 0, 0); const f = this.lights[1].sun; f.position.copy(this.lightDir).multiplyScalar(1000); f.target.position.set(0, 0, 0);
  }
}
