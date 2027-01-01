// The journey planner in the train menu: a list of stations in the order to visit them, and the way between them on the map.
import { railRoute, stationsNear } from './railroute.js';

const make = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; }, by = id => document.getElementById(id);
export class Journey {
  // live(): where the player's train is, or null. go(route, all, live): set off. speed(): usual speed in m/s, 0 when this train cannot go
  constructor({ globe, away, took, live, go, speed, metro }) { Object.assign(this, { globe, away, took, live, go, speed, metro }); this.list = []; this.route = null; this.id = 0; this.seek = 0; this.shown = false; this.here = true; by('goRail').onclick = () => { if (this.route) this.go(this.route, by('railAll').checked, this.from); }; by('railHere').onchange = e => { this.here = e.target.checked; this.plan(); }; by('railClear').onclick = () => { this.list = []; this.plan(); }; this.draw(); }
  // The menu shows this planner, or another one
  show(on) { this.shown = on; if (on) this.plan(); else this.globe.stops([]); }
  say(t) { by('railInfo').textContent = t; }
  draw() {
    const me = this.live(), box = by('railHereBox'); box.hidden = !me; const from = this.from = me && this.here ? me : null, n0 = from ? 0 : 1; by('railClear').hidden = !this.list.length;
    by('stops').replaceChildren(...this.list.map((s, i) => { const li = make('li'), b = (t, label, f, off) => { const e = make('button', '', t); e.type = 'button'; e.setAttribute('aria-label', label); e.title = label; e.disabled = !!off; e.onclick = f; return e; }; li.append(make('b', '', String(i + n0 + (from ? 1 : 0))), make('span', '', s.name), b('▲', `Move ${s.name} up`, () => this.shift(i, -1), !i), b('▼', `Move ${s.name} down`, () => this.shift(i, 1), i === this.list.length - 1), b('✕', `Remove ${s.name}`, () => { this.list.splice(i, 1); this.plan(); })); return li; }));
    by('railHint').hidden = this.list.length > (from ? 0 : 1); by('railHint').textContent = this.list.length ? 'Add at least one more station.' : 'Click the map or search for a town, then add its station. Add as many as you like, in the order you want to stop.'; by('goRail').disabled = !this.route;
  }
  shift(i, d) { const [s] = this.list.splice(i, 1); this.list.splice(i + d, 0, s); this.plan(); }
  add(s) { const l = this.list[this.list.length - 1]; if (l && l.name === s.name && Math.abs(l.lat - s.lat) < .003) return; this.list.push({ name: s.name, lat: s.lat, lon: s.lon }); this.plan(); }
  // Stations round the place picked on the map, to choose from
  async near(p) { const id = ++this.seek, box = by('railNear'); if (!p) return; let l; try { l = await stationsNear(p.lat, p.lon, this.metro()); } catch { l = null; } if (id !== this.seek) return; box.replaceChildren(...(l?.length ? l.slice(0, 5).map(s => { const b = make('button', '', '+ ' + s.name); b.type = 'button'; b.append(make('small', '', this.away(s.d))); b.onclick = () => this.add(s); return b; }) : [make('span', '', l ? this.metro() ? 'No metro station within 12 km of this place.' : 'No station within 12 km of this place.' : 'The map server is not answering. Try again.')])); }
  async plan() {
    const id = ++this.id; this.route = null; this.draw(); if (!this.shown) return; const stops = [...(this.from ? [{ ...this.from, name: 'Your train' }] : []), ...this.list]; this.globe.stops(this.list.map((s, i) => ({ ...s, n: i + 1 }))); this.globe.trip(null, null); if (stops.length < 2) return this.say(''); if (!this.speed()) return this.say('Trams have no stations to go between. Choose a train below.'); this.say('Looking for the way along the tracks');
    try { const r = await railRoute(stops, n => { if (id === this.id && n > 12) this.say(`Looking for the way along the tracks, ${n} map tiles so far`); }, this.metro()); if (id !== this.id) return; this.route = r; this.globe.trip(null, null, r.pts, true); this.say(`${this.away(r.length)}, about ${this.took(r.length / this.speed() + 50 * (r.stops.length - 2))}`); }
    catch (e) { if (id !== this.id) return; this.say(e.a ? `No track found from ${e.a.name} to ${e.b.name}.` : 'The map server is not answering. Try again.'); }
    by('goRail').disabled = !this.route;
  }
}
