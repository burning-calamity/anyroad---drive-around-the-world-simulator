/* global maplibregl */
export const SPOTS = {
  metro: [['Paris', 'White tiles under the Opéra', 48.8706, 2.3324], ['London', 'The Tube at Oxford Circus', 51.5154, -.1410], ['New York', 'Subway at Grand Central', 40.7527, -73.9772], ['Moscow', 'Marble halls by the Kremlin', 55.7565, 37.6150], ['Tokyo', 'Ginza, the oldest line in Asia', 35.6717, 139.7640], ['Stockholm', 'Stations cut in the rock', 59.3312, 18.0593], ['Washington', 'The great coffered vaults', 38.9033, -77.0280], ['Madrid', 'Three lines meet at Sol', 40.4169, -3.7035], ['Seoul', 'Under City Hall', 37.5657, 126.9770], ['Berlin', 'U-Bahn at Stadtmitte', 52.5115, 13.3900]], car: [
  ['Stelvio Pass', 'Italy, 48 hairpins', 46.5303, 10.4560], ['Golden Gate', 'San Francisco', 37.8106, -122.4775], ['Monaco', 'The Grand Prix streets', 43.7349, 7.4210], ['Midtown', 'New York City', 40.7560, -73.9865],
  ['Nürburgring', 'Germany, the Green Hell', 50.3459, 6.9660], ['Shibuya', 'Tokyo, keep left', 35.6590, 139.7006], ['Trollstigen', 'Norway, wall of bends', 62.4585, 7.6640], ['Bixby Bridge', 'Big Sur, California', 36.3745, -121.9022],
  ['Transfăgărășan', 'Romania, Carpathians', 45.6090, 24.6150], ["Chapman's Peak", 'Cape Town', -34.0850, 18.3590], ['Copacabana', 'Rio de Janeiro', -22.9720, -43.1845], ['Giza', 'Egypt, by the pyramids', 29.9770, 31.1360],
], train: [
  ['Landwasser', 'Swiss Alps, curved viaduct', 46.6830, 9.6720], ['Seto Bridge', 'Japan, across the sea', 34.3700, 133.8230], ['Forth Bridge', 'Scotland, the great cantilever', 55.9930, -3.3860], ['Shinkansen', 'Japan, by Mount Fuji', 35.1500, 138.6560],
  ['Rhine Gorge', 'Germany, under the castles', 50.0600, 7.7660], ['Horseshoe Curve', 'Pennsylvania', 40.4976, -78.4846], ['Yamanote Line', 'Tokyo, a stop every minute', 35.6900, 139.7003], ['Zurich trams', 'Pick the City Tram', 47.3769, 8.5417],
  ['Bernina Pass', 'Switzerland, 2,253 metres up', 46.4080, 10.0210], ['Glenfinnan', 'Scotland, best by steam', 56.8762, -5.4317], ['Cologne', 'Over the Rhine by the cathedral', 50.9414, 6.9655], ['Tehachapi', 'California, the loop', 35.2010, -118.5360],
], plane: [
  ['Innsbruck', 'Austria, between the peaks', 47.2602, 11.3439], ['Queenstown', 'New Zealand, lake and mountains', -45.0211, 168.7392], ['Santos Dumont', 'Rio de Janeiro, by Sugarloaf', -22.9105, -43.1631], ['Heathrow', 'London, long and busy', 51.4700, -.4543],
  ['Madeira', 'Portugal, cliff-edge runway', 32.6979, -16.7745], ['Los Angeles', 'Over the beach at take-off', 33.9416, -118.4085], ['Toronto Island', 'City skyline off the wing', 43.6275, -79.3962], ['Lukla', 'Nepal, short and steep', 27.6869, 86.7297],
  ['Zermatt', 'Matterhorn, start in the air', 46.0207, 7.7491], ['Geneva', 'Lake and Mont Blanc', 46.2381, 6.1089], ['Haneda', 'Tokyo Bay', 35.5494, 139.7798], ['Grand Canyon', 'Arizona, start in the air', 36.1069, -112.1129],
], boat: [
  ['Venice', 'Grand Canal and lagoon', 45.4337, 12.3400], ['Geirangerfjord', 'Norway, under the waterfalls', 62.1120, 7.1550], ['Sydney Harbour', 'Past the Opera House', -33.8540, 151.2170], ['New York Harbor', 'Liberty and the skyline', 40.6930, -74.0330],
  ['Seto Inland Sea', 'Japan, islands and great bridges', 34.3780, 133.8080], ['Ha Long Bay', 'Vietnam, between limestone towers', 20.8900, 107.0700], ['Bosporus', 'Istanbul, between two continents', 41.0470, 29.0290], ['Paris', 'Down the Seine, bridge after bridge', 48.8535, 2.3560],
  ['Lake Como', 'Italy, villas and mountains', 45.9900, 9.2470], ['Santorini', 'Greece, inside the volcano', 36.4000, 25.4100], ['Middle Rhine', 'Germany, castles and barges', 50.1510, 7.7170], ['Hong Kong', 'Victoria Harbour', 22.2900, 114.1660],
] };
const MORE = [[48.8738, 2.2950], [64.1466, -21.9426], [-33.8568, 151.2153], [36.1069, -112.1129], [27.9881, 86.25], [51.5007, -.1246], [41.8902, 12.4922], [-13.1631, -72.545], [1.2834, 103.8607], [36.4618, 25.3753], [25.1972, 55.2744], [46.0207, 7.7491], [-45.0312, 168.6626], [22.2850, 114.158], [19.6, -155.5], [57.27, -5.51], [28.75, -17.9], [44.17, 5.279], [30.33, 35.45], [47.12, 12.84], [59.33, 18.07], [-54.8, -68.3], [61.1, 7.2], [37.75, -119.59], [32.72, -117.16], [55.95, -3.19], [35.36, 138.73], [-8.5, 115.26], [42.65, 18.09], [9.93, -84.08]];

export class Globe {
  constructor(onPick) {
    this.onPick = onPick; this.idle = true;
    const m = this.m = new maplibregl.Map({ container: 'globe', style: 'https://tiles.openfreemap.org/styles/liberty', center: [8, 32], zoom: 1.9, attributionControl: { compact: true }, maxPitch: 0, dragRotate: false });
    const pad = () => m.setPadding(innerWidth > 760 ? { left: 430, bottom: 0, top: 0, right: 0 } : { left: 0, bottom: innerHeight * .56, top: 0, right: 0 }); pad(); addEventListener('resize', pad);
    m.on('style.load', () => { m.setProjection({ type: 'globe' }); for (const l of m.getStyle().layers) if (l.type === 'fill-extrusion') m.setLayoutProperty(l.id, 'visibility', 'none'); });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    m.on('click', e => { this.idle = false; const s = this.snap(e); this.pick(s.lat, s.lon, null, false, 0, undefined, s); });
    m.on('load', () => { m.addSource('trip', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }); const line = (id, color, width) => m.addLayer({ id, type: 'line', source: 'trip', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width } }); line('trip-edge', '#04142c', 9); line('trip-line', '#ffcc00', 5); this.ready = true; if (this.todo) this.trip(...this.todo); });
    m.on('mousemove', e => { if (m.getZoom() > 6) m.getCanvas().style.cursor = this.under(e.point) ? 'pointer' : ''; });
    this.ends = ['A', 'B'].map(t => { const d = document.createElement('div'); d.className = 'flag'; d.textContent = t; return new maplibregl.Marker({ element: d }); });
    for (const e of ['mousedown', 'touchstart', 'wheel']) m.on(e, () => { this.idle = false; });
    const el = document.createElement('div'); el.innerHTML = '<div class="pin"></div>'; this.pin = new maplibregl.Marker({ element: el, anchor: 'bottom' });
    const spin = () => { if (this.idle && document.body.classList.contains('menu') && m.getZoom() < 3.5 && !matchMedia('(prefers-reduced-motion: reduce)').matches) { const c = m.getCenter(); c.lng += .035; m.setCenter(c); } requestAnimationFrame(spin); }; spin();
  }
  // Roads drawn within a few pixels of the pointer
  under(pt, r = 9) { try { const f = this.m.queryRenderedFeatures([[pt.x - r, pt.y - r], [pt.x + r, pt.y + r]]).filter(f => f.sourceLayer === 'transportation' && RANK[f.properties.class] && /LineString/.test(f.geometry.type)); return f.length ? f : null; } catch { return null; } }
  // Name of the road at a point, from the map's own labels
  roadName(lat, lon) {
    const m = this.m, p = m.project([lon, lat]); let best = null, bd = 10; try { for (const f of m.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation_name' })) { const q = f.properties, n = q['name:en'] || q['name:latin'] || q.name || q.ref; if (!n || !/LineString/.test(f.geometry.type) || q.class === 'path') continue; for (const l of f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates) { let a = null; for (const c of l) { const b = m.project(c); if (a) { const ex = b.x - a.x, ey = b.y - a.y, u = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / (ex * ex + ey * ey || 1))), d = Math.hypot(a.x + ex * u - p.x, a.y + ey * u - p.y); if (d < bd) { bd = d; best = n; } } a = b; } } } } catch { /* style still loading */ } return best;
  }
  // A click lands on the road the person was pointing at, not on the exact pixel
  snap(e) {
    const m = this.m, c = e.lngLat.wrap(), mpp = 40075016 * Math.cos(c.lat * Math.PI / 180) / 512 / 2 ** m.getZoom(); let best = null, bs = 1e9;
    for (const f of this.under(e.point) || []) for (const l of f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates) { let a = m.project(l[0]); for (let i = 1; i < l.length; i++) { const b = m.project(l[i]), ex = b.x - a.x, ey = b.y - a.y, u = Math.max(0, Math.min(1, ((e.point.x - a.x) * ex + (e.point.y - a.y) * ey) / (ex * ex + ey * ey || 1))), d = Math.hypot(a.x + ex * u - e.point.x, a.y + ey * u - e.point.y) - RANK[f.properties.class] * .35 + (f.properties.brunnel === 'tunnel' ? 2 : 0); if (d < bs) { bs = d; best = { lat: l[i - 1][1] + (l[i][1] - l[i - 1][1]) * u, lon: l[i - 1][0] + (l[i][0] - l[i - 1][0]) * u, rank: RANK[f.properties.class], br: { bridge: 1, tunnel: 2 }[f.properties.brunnel] || 0, acc: Math.max(10, mpp * 3), road: true }; } a = b; } }
    return best && Math.hypot(best.lat, best.lon) ? { ...best, lon: ((best.lon + 540) % 360) - 180 } : { lat: c.lat, lon: c.lng, acc: Math.max(18, Math.min(400, mpp * 7)) };
  }
  trip(a, b, pts, fit) { // draw a planned drive
    this.todo = [a, b, pts, fit]; if (!this.ready) return; [a, b].forEach((p, i) => p ? this.ends[i].setLngLat([p.lon, p.lat]).addTo(this.m) : this.ends[i].remove());
    this.m.getSource('trip').setData({ type: 'FeatureCollection', features: pts ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts.map(p => [p[1], p[0]]) } }] : [] });
    if (pts && fit) { this.idle = false; const x = pts.map(p => p[1]), y = pts.map(p => p[0]), lo = [Math.min(...few(x)), Math.min(...few(y))], hi = [Math.max(...few(x)), Math.max(...few(y))]; this.m.fitBounds([lo, hi], { padding: 60, duration: 1600, maxZoom: 14 }); }
  }
  stops(list) { // numbered flags for the stations of a train journey
    for (const m of this.flags || []) m.remove(); this.flags = list.map(s => { const d = document.createElement('div'); d.className = 'flag'; d.textContent = s.n; return new maplibregl.Marker({ element: d }).setLngLat([s.lon, s.lat]).addTo(this.m); });
  }
  async pick(lat, lon, name, fly = true, zoom = 12.5, sub, extra = {}) {
    this.idle = false; this.pin.setLngLat([lon, lat]).addTo(this.m); const p = { acc: 30, ...extra, lat, lon, name, sub }, road = extra.road && this.roadName(lat, lon); if (road) p.name = road; this.onPick(p); if (fly) this.m.flyTo({ center: [lon, lat], zoom, duration: 2600, essential: false }); if (name) return;
    try { const r = await fetch(`https://photon.komoot.io/reverse?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&lang=en`), f = (await r.json()).features[0]; if (f && this.pin.getLngLat().lat === lat) { const [a, b] = label(f.properties); this.onPick(extra.road ? { ...p, name: road || f.properties.street || 'This road', sub: [f.properties.city || f.properties.district || f.properties.county, f.properties.state, f.properties.country].filter((v, i, l) => v && l.indexOf(v) === i).slice(0, 2).join(', ') || b } : { ...p, name: a, sub: b }); } } catch { /* naming is a nicety */ }
  }
  show(lat, lon) { this.idle = false; this.m.resize(); this.m.jumpTo({ center: [lon, lat], zoom: 13 }); this.pin.setLngLat([lon, lat]).addTo(this.m); }
  random() { const all = [...MORE, ...SPOTS.car.map(s => [s[2], s[3]])], [a, b] = all[Math.random() * all.length | 0]; this.pick(a + (Math.random() - .5) * .04, b + (Math.random() - .5) * .04, null, true, 11, undefined, { any: true }); }
}
const RANK = { motorway: 8, trunk: 7, primary: 6, secondary: 5, tertiary: 4, minor: 3, busway: 3, raceway: 6, service: 2, track: 1 };
const few = a => a.length > 5000 ? a.filter((_, i) => i % Math.ceil(a.length / 5000) === 0) : a;
export function label(p) { const a = p.name || [p.street, p.housenumber].filter(Boolean).join(' ') || p.city || p.county || 'Somewhere', b = [...new Set([p.name && p.street, p.city || p.district || p.county, p.state, p.country].filter(v => v && v !== a))].slice(0, 3).join(', '); return [a, b]; }
export async function search(q) { const m = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/); if (m && Math.abs(m[1]) <= 85 && Math.abs(m[2]) <= 180) return [{ name: `${m[1]}, ${m[2]}`, sub: 'Coordinates', lat: +m[1], lon: +m[2] }]; const r = await fetch('https://photon.komoot.io/api/?limit=5&lang=en&q=' + encodeURIComponent(q)); if (!r.ok) throw new Error(r.status); return (await r.json()).features.map(f => { const [name, sub] = label(f.properties); return { name, sub, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }; }); }
