// Which road surfaces are one and the same, and which pass over each other?
//
// Map lines are drawn from the middle of each road, so where a slip road leaves a motorway the two overlap for a
// hundred metres or more. Here every such overlap is found and settled for good: the lesser road takes the height of the
// greater one for as long as they overlap, roads that cross keep their headroom, level crossings meet the rails, and
// whatever is left of each road eases from one fixed height to the next.
import { clamp, lerp } from './geo.js';

const EASE = 130; // metres over which a correction fades away along a road

function survey({ lines: given, nx, nz, E, covered, slung, N, gx = 0, gz = 0 }) {
  // two tiles that share a junction must work through it in the same order, or they settle on slightly different answers
  const X0 = i => Math.round((nx[i] + gx) * 2), Z0 = i => Math.round((nz[i] + gz) * 2), lines = [...given].sort((p, q) => { const a = p.n[0], b = q.n[0], c = p.n[p.n.length - 1], d = q.n[q.n.length - 1], a1 = Math.min(X0(a) + Z0(a) * 1.7, X0(c) + Z0(c) * 1.7), b1 = Math.min(X0(b) + Z0(b) * 1.7, X0(d) + Z0(d) * 1.7); return a1 - b1 || p.rank - q.rank || p.hw - q.hw || p.n.length - q.n.length; });
  const turn = new Float64Array(N); for (let i = 0; i < N; i++) turn[i] = X0(i) * 3.1 + Z0(i);
  // the greater road wins: main roads by class, then slip roads, then drives and tracks; trams ride on anything
  const prec = l => l.tram ? 0 : l.kind === 4 ? 90 : l.aero ? 80 : l.rank < 3 ? 1 + l.rank : (l.ramp ? 10 : 30) + l.rank;
  const top = new Int16Array(N).fill(-1), on = Array.from({ length: N }, () => []); // lines through each point
  lines.forEach((l, k) => { l.ix = k; l.pr = prec(l); for (const i of l.n) { if (on[i][on[i].length - 1] !== k) on[i].push(k); if (l.pr > top[i]) top[i] = l.pr; } });
  const C = 24, cells = new Map();
  for (const l of lines) for (let j = 1; j < l.n.length; j++) { const a = l.n[j - 1], b = l.n[j], m = l.hw + 6; for (let u = Math.floor((Math.min(nx[a], nx[b]) - m) / C); u <= Math.floor((Math.max(nx[a], nx[b]) + m) / C); u++) for (let v = Math.floor((Math.min(nz[a], nz[b]) - m) / C); v <= Math.floor((Math.max(nz[a], nz[b]) + m) / C); v++) { const k = u * 99991 + v; (cells.get(k) || cells.set(k, []).get(k)).push(l.ix, a, b); } }

  // Crossings: who passes over whom, and level crossings
  const cuts = [], level = [], done = new Set(), met = new Map(), meet = (A, B, x, z) => { for (const k of [A.ix * 1e5 + B.ix, B.ix * 1e5 + A.ix]) (met.get(k) || met.set(k, []).get(k)).push(x, z); }, linked = (i, j) => { const e = E[i]; if (i === j) return true; for (let k = 0; k < e.length; k += 4) { if (e[k] === j) return true; const f = E[e[k]]; for (let q = 0; q < f.length; q += 4) if (f[q] === j) return true; } return false; };
  const special = l => l.br || (l.kind === 4 && !l.tram);
  for (const c of cells.values()) for (let p = 0; p < c.length; p += 3) if (special(lines[c[p]])) for (let q = 0; q < c.length; q += 3) {
    if (q <= p && special(lines[c[q]])) continue;
    let A = lines[c[p]], B = lines[c[q]], a = c[p + 1], b = c[p + 2], e = c[q + 1], f = c[q + 2]; if (A === B || a === e || a === f || b === e || b === f || (A.br === 2 && B.br === 2) || A.tram || B.tram) continue; // trams go where their street goes
    const rx = nx[b] - nx[a], rz = nz[b] - nz[a], sx = nx[f] - nx[e], sz = nz[f] - nz[e], D = rx * sz - rz * sx, rl = Math.hypot(rx, rz), sl = Math.hypot(sx, sz); if (Math.abs(D) < 1e-6) continue;
    const px = nx[e] - nx[a], pz = nz[e] - nz[a], t = (px * sz - pz * sx) / D, u = (px * rz - pz * rx) / D; if (t < 0 || t > 1 || u < 0 || u > 1) continue; const key = Math.min(a, e) * 4e5 + Math.max(a, e) + ':' + (a < e ? b + f / 4e5 : f + b / 4e5); if (done.has(key)) continue; done.add(key);
    const railA = A.kind === 4 && !A.tram, railB = B.kind === 4 && !B.tram;
    if (A.br === 2 || B.br === 2) { if (A.br === 2) [A, B, a, b, e, f] = [B, A, e, f, a, b]; const [p1, p2] = A === lines[c[p]] ? [t, u] : [u, t], rail = B.kind === 4 && !B.tram; if (on[e].some(k => on[a].includes(k)) || on[f].some(k => on[b].includes(k))) continue; meet(A, B, nx[a] + rx * p1, nz[a] + rz * p1); cuts.push([a, b, p1, e, f, p2, rail ? 6.7 : 5.6, A.br ? 0 : rail ? .08 : A.rank < 3 ? .6 : .4, 1]); continue; } // a street lies where it lies: the railway below it has to dive
    if (!A.br && !B.br) { if (railA !== railB && Math.abs(D) > .25 * rl * sl) railA ? level.push([e, f, u, a, b, t]) : level.push([a, b, t, e, f, u]); continue; }
    if (linked(a, e) || linked(b, f) || linked(a, f) || linked(b, e)) continue; const over = A.br && B.br ? A.layer - B.layer : A.br ? 1 : -1; if (!over && Math.abs(D) < .35 * rl * sl) continue;
    if (over < 0) { if (!slung[a] && !slung[b]) { meet(A, B, nx[a] + rx * t, nz[a] + rz * t); cuts.push([e, f, u, a, b, t, railA ? 7 : 6.2, slung[e] || slung[f] ? 0 : 1, 1]); } } else { if (over && (slung[e] || slung[f])) continue; meet(A, B, nx[a] + rx * t, nz[a] + rz * t); cuts.push([a, b, t, e, f, u, railB ? 7 : 6.2, slung[a] || slung[b] ? 0 : 1, over]); } // a hung railway stays where its bridge puts it
  }
  // Every point that lies on (or half on) another road's surface
  const geo = [];
  for (const l of lines) for (let j = 0; j < l.n.length; j++) {
    const i = l.n[j], c = cells.get(Math.floor(nx[i] / C) * 99991 + Math.floor(nz[i] / C)); if (!c) continue;
    const p = l.n[Math.max(0, j - 1)], q = l.n[Math.min(l.n.length - 1, j + 1)], ux = nx[q] - nx[p], uz = nz[q] - nz[p], ul = Math.hypot(ux, uz) || 1, rail = l.kind === 4 && !l.tram;
    for (let k = 0; k < c.length; k += 3) {
      const m = lines[c[k]], a = c[k + 1], b = c[k + 2]; if (m === l || a === i || b === i || m.pr < top[i] || (m.kind === 4 && !m.tram) !== rail || l.br + m.br === 3 || (l.br === 2) !== (m.br === 2) && (covered[i] || covered[a] || covered[b]) || on[i].includes(m.ix)) continue;
      const ex = nx[b] - nx[a], ez = nz[b] - nz[a], L2 = ex * ex + ez * ez; if (L2 < .01) continue; const t = ((nx[i] - nx[a]) * ex + (nz[i] - nz[a]) * ez) / L2; if (t < -.03 || t > 1.03) continue;
      const u = clamp(t, 0, 1), d = Math.hypot(nx[i] - nx[a] - ex * u, nz[i] - nz[a] - ez * u), par = Math.abs(ux * ex + uz * ez) / ul / Math.sqrt(L2) > .9, R = par ? l.hw + m.hw + (rail ? 1.7 : -.6) : m.hw + .6; if (d > R) continue; let hit = false; for (const s of on[i]) for (const o of [m.ix, ...on[a], ...on[b]]) { const w = met.get(s * 1e5 + o); if (w) for (let q = 0; q < w.length; q += 2) if (Math.hypot(w[q] - nx[i], w[q + 1] - nz[i]) < 70) hit = true; } if (hit) continue; // roads that cross at two levels are never one surface
      geo.push({ i, a, b, t: u, d, par, l, m, R });
    }
  }
  // who pulls on whom: along its own road a point feels both neighbours, but a main road hardly feels the side streets
  const from = new Int32Array(N + 1); for (const l of lines) for (let j = 1; j < l.n.length; j++) { from[l.n[j - 1] + 1]++; from[l.n[j] + 1]++; } for (let i = 0; i < N; i++) from[i + 1] += from[i];
  const to = new Int32Array(from[N]), pull = new Float64Array(from[N]), fillAt = from.slice(), eps = new Float64Array(N);
  for (const l of lines) for (let j = 1; j < l.n.length; j++) { const a = l.n[j - 1], b = l.n[j], L = Math.max(1.5, Math.hypot(nx[a] - nx[b], nz[a] - nz[b])); if (a === b) continue; const put = (i, o) => { const k = fillAt[i]++; to[k] = o; pull[k] = (l.pr < top[i] ? .02 : 1) / L; eps[i] += (l.pr < top[i] ? .02 : 1) * L / 2 / EASE / EASE; }; put(a, b); put(b, a); }
  for (let i = 0; i < N; i++) eps[i] = Math.max(eps[i], 1e-5);
  return { lines, turn, top, on, met, cuts, geo, level, from, to, pull, eps };
}

export function settle(net, rounds = 3) {
  const { nx, nz, nh, n0, E, deck, covered, slung, N } = net, { lines, turn, top, on, met, cuts, geo, level, from, to, pull, eps } = net.geo ||= survey(net), X = [];
  for (const x of cuts) { const [a, b, t, e, f, u] = x; if (x[8]) X.push(x); else if (lerp(nh[a], nh[b], t) >= lerp(nh[e], nh[f], u)) X.push(x); else X.push([e, f, u, a, b, t, 6.2, x[7]]); }
  const cand = geo.map(c => ({ ...c, join: false, ok: false }));
  // An overlap that starts at a junction with that very road is one surface, however far apart the map's heights are
  const by = new Map(); for (const c of cand) (by.get(c.i) || by.set(c.i, []).get(c.i)).push(c);
  const queue = []; for (const c of cand) { const e = E[c.i]; for (let j = 0; j < e.length; j += 4) if (on[e[j]].some(k => k === c.m.ix || (lines[k] !== c.l && lines[k].pr === c.m.pr && (e[j] === c.a || e[j] === c.b || on[c.a].includes(k) || on[c.b].includes(k))))) { c.join = true; queue.push(c); break; } }
  // (a slip road that has already come down from a viaduct is no longer part of its deck)
  for (let h = 0; h < queue.length; h++) { const c = queue[h], e = E[c.i]; for (let j = 0; j < e.length; j += 4) for (const o of by.get(e[j]) || []) if (!o.join && o.par && !(o.l.br === 1 && o.m.br === 1 && o.l.layer !== o.m.layer && Math.abs(lerp(nh[o.a], nh[o.b], o.t) - nh[o.i]) > 3.2) && o.m.pr === c.m.pr && (o.m === c.m || on[o.a].includes(c.m.ix) || on[o.b].includes(c.m.ix) || on[c.a].includes(o.m.ix) || on[c.b].includes(o.m.ix))) { o.join = true; queue.push(o); } }
  const lead = new Int32Array(N).fill(-1), F = [], even = [], plate = new Map(); // F: point, a, b, share. even: pairs of equals
  for (const c of cand) {
    const { i, a, b, t, l, m } = c, gap = Math.abs(lerp(nh[a], nh[b], t) - nh[i]), cov = covered[i], covM = covered[a] && covered[b]; if (slung[i] !== slung[a] && !c.join) continue;
    const alike = l.br === m.br && l.layer === m.layer; if (!c.join && cov !== covM && (cov || covM)) continue;
    c.ok = c.join || (l.br || m.br ? c.par && (alike ? gap < 3.4 : m.pr === l.pr && l.br !== 2 && m.br !== 2 && gap < 3) : gap < (c.par ? 3.4 : 2.6)); if (!c.ok) continue;
    if (!c.par) { const o = plate.get(i); if (!o || m.pr > o.m.pr || (m.pr === o.m.pr && c.d < o.d)) plate.set(i, c); continue; } // junctions are levelled at the end, each on its own
    if (m.pr > top[i]) { const o = lead[i]; if (o < 0) { lead[i] = F.length; F.push(c); } else { const w = F[o]; if (m.pr > w.m.pr || (m.pr === w.m.pr && c.d - m.hw < w.d - w.m.hw)) F[o] = c; } } else even.push(c);
  }
  // Where a road passes over a slip road that is joined to its own neighbour, those two neighbours are not level there
  { const near2 = [], tie = new Map(); for (const c of [...F, ...even]) (tie.get(c.i) || tie.set(c.i, []).get(c.i)).push(c);
    for (const [a, b, t, e, f] of X) { const P = (i, j) => { const s = new Map(); for (const k of [i, j]) for (const c of tie.get(k) || []) if (!s.has(c.m.ix) || c.join > s.get(c.m.ix).join) s.set(c.m.ix, c); return s; }, A = P(a, b), B = P(e, f); if (!A.size || !B.size) continue; for (const [m, c] of A) { const o = B.get(m); if (!o) continue; const drop = c.join && !o.join ? o : c; near2.push([drop.l.ix, m, nx[a] + (nx[b] - nx[a]) * t, nz[a] + (nz[b] - nz[a]) * t]); } }
    if (near2.length) { const off = c => near2.some(([p, q, x, z]) => ((c.l.ix === p && c.m.ix === q) || (c.l.ix === q && c.m.ix === p)) && Math.hypot(nx[c.i] - x, nz[c.i] - z) < 150); for (let i = 0; i < N; i++) if (lead[i] >= 0 && off(F[lead[i]])) lead[i] = -1; for (let k = even.length - 1; k >= 0; k--) if (off(even[k])) { even[k].ok = false; even.splice(k, 1); } } }
  // a point cannot follow one road while its neighbour follows another several metres higher: let go of the looser of the two
  for (let pass = 0; pass < 4; pass++) { let cut = 0; const at = i => { const c = F[lead[i]]; return lerp(nh[c.a], nh[c.b], c.t); }, weak = c => (c.join ? 0 : 10) + c.d / c.R; for (let i = 0; i < N; i++) if (lead[i] >= 0) { const e = E[i]; for (let j = 0; j < e.length; j += 4) { const o = e[j]; if (o < i || lead[o] < 0 || lead[i] < 0) continue; if (Math.abs(at(i) - at(o)) > .13 * e[j + 1] + .4) { if (weak(F[lead[i]]) >= weak(F[lead[o]])) lead[i] = -1; else lead[o] = -1; cut++; } } } if (!cut) break; }
  const mate = Array.from({ length: N }, () => null); for (const c of even) if (lead[c.i] < 0) (mate[c.i] ||= []).push(c);

  // decks one above the other along the same line
  for (const c of cand) if (!c.ok && c.par && !c.join && !c.l.tram && !c.m.tram && (c.l.br === 1 || c.m.br === 1) && c.l.br !== 2 && c.m.br !== 2 && !slung[c.i] && !slung[c.a] && c.d < .55 * (c.l.hw + c.m.hw)) { const lay = (c.m.br ? c.m.layer || 1 : 0) - (c.l.br ? c.l.layer || 1 : 0), hi = lay ? lay > 0 : lerp(nh[c.a], nh[c.b], c.t) > nh[c.i]; X.push(hi ? [c.a, c.b, c.t, c.i, c.i, 0, 5.4, 1] : [c.i, c.i, 0, c.a, c.b, c.t, 5.4, 1]); }
  { const up = new Set(), dn = new Set(); for (const x of X) if (x[6] === 5.4) { if (x[0] === x[1]) up.add(x[0]); else dn.add(x[3]); } // caught in between two halves of one road: the half on the ground does not count
    for (let k = X.length - 1; k >= 0; k--) { const x = X[k]; if (x[6] !== 5.4) continue; const i = x[0] === x[1] ? x[0] : x[3], o = x[0] === x[1] ? x[4] : x[0]; if (up.has(i) && dn.has(i) && !deck[o]) X.splice(k, 1); } }
  // a tunnel following a street: once it has dipped under, it stays clear of the street
  for (const c of cand) if (!c.ok && c.par && !c.join && (c.l.br === 2) !== (c.m.br === 2) && !c.l.tram && c.d < c.R - 1.5) { const g = nh[c.i] - lerp(nh[c.a], nh[c.b], c.t); if (c.m.br === 2 && g > 2.4) X.push([c.i, c.i, 0, c.a, c.b, c.t, 5.6, 0]); else if (c.l.br === 2 && g < -2.4) X.push([c.a, c.b, c.t, c.i, c.i, 0, 5.6, 0]); }

  const stat = { cand: cand.length, lead: F.length, even: even.length, cross: X.length, level: level.length };
  // the same facts as flat arrays, which is what makes going over them hundreds of times affordable
  const la = new Int32Array(N).fill(-1), lb = new Int32Array(N), lt = new Float64Array(N); for (let i = 0; i < N; i++) if (lead[i] >= 0) { const c = F[lead[i]]; la[i] = c.a; lb[i] = c.b; lt[i] = c.t; }
  const mf = new Int32Array(N + 1); for (let i = 0; i < N; i++) mf[i + 1] = mf[i] + (mate[i] ? mate[i].length : 0); const ma = new Int32Array(mf[N]), mb = new Int32Array(mf[N]), mt = new Float64Array(mf[N]); for (let i = 0; i < N; i++) if (mate[i]) mate[i].forEach((c, k) => { ma[mf[i] + k] = c.a; mb[mf[i] + k] = c.b; mt[mf[i] + k] = c.t; });
  const total = new Float64Array(N); // a crossing that still does not fit after this much lifting never will
  for (let r = 0; r < rounds; r++) {
    const need = new Float64Array(N), sink = new Float64Array(N), hold = new Uint8Array(N), pin = new Float64Array(N), pins = new Uint8Array(N);
    const low = (i, v, depth = 0) => { if (la[i] >= 0 && depth < 3) { low(la[i], v, depth + 1); low(lb[i], v, depth + 1); } else if (v > sink[i]) sink[i] = v; }, ask = (i, v, depth = 0) => { if (la[i] >= 0 && depth < 3) { ask(la[i], v, depth + 1); ask(lb[i], v, depth + 1); } else if (v > need[i]) need[i] = v; };
    for (const [a, b, t, e, f, u, room, up] of X) { hold[e] = hold[f] = 1; if (up < 1) hold[a] = hold[b] = 2; const v = lerp(nh[e], nh[f], u) + room - lerp(nh[a], nh[b], t); if (v > .05 && Math.max(total[a], total[e]) < 13) { const V = Math.min(v, 11), spare = up === 1 && n0 && deck[e] !== 2 ? Math.max(0, Math.min(V, Math.min(nh[e] - n0[e], nh[f] - n0[f]) - .4)) : 0, w = (V - spare) * up, z = spare + V * (1 - up); // a road carried above its own ground comes down before the bridge goes any higher
      if (w) { ask(a, w); if (b !== a) ask(b, w); } if (z) { low(e, z); if (f !== e) low(f, z); } } }
    for (const [a, b, t, e, f, u] of level) { const v = lerp(nh[e], nh[f], u) + .04 - lerp(nh[a], nh[b], t); if (Math.abs(v) < 6) for (const i of [a, b]) if (la[i] < 0 && !deck[i]) { pin[i] += v; pins[i]++; } }
    for (let i = 0; i < N; i++) if (pins[i]) pin[i] /= pins[i];
    // only points within reach of a correction take part
    const d = new Float64Array(N), act = new Uint8Array(N), list = [], add = (i, s) => { if (act[i] < s) { if (!act[i]) list.push(i); act[i] = s; } }, spread = () => { for (let h = 0; h < list.length; h++) { const i = list[h], s = act[i] - 1; if (s > 0) for (let j = from[i]; j < from[i + 1]; j++) add(to[j], s); } };
    for (let i = 0; i < N; i++) { let on = need[i] > 0 || sink[i] > 0 || (pins[i] && Math.abs(pin[i]) > .02) || (la[i] >= 0 && Math.abs(nh[la[i]] + (nh[lb[i]] - nh[la[i]]) * lt[i] - nh[i]) > .03); for (let k = mf[i]; !on && k < mf[i + 1]; k++) on = Math.abs(nh[ma[k]] + (nh[mb[k]] - nh[ma[k]]) * mt[k] - nh[i]) > .05; if (on) add(i, 34); }
    spread(); for (let i = 0; i < N; i++) if (la[i] >= 0 && (act[la[i]] || act[lb[i]])) add(i, 20); spread(); // those who follow a road that moves
    if (!list.length) break; const L = Int32Array.from(list.sort((a, b) => turn[a] - turn[b])), n = L.length;
    for (let it = 0; it < 90; it++) {
      const om = it < 70 ? 1.6 : 1; let most = 0;
      for (let h = 0; h < n; h++) {
        const i = it & 1 ? L[n - 1 - h] : L[h], a = la[i], was = d[i]; let v;
        if (a >= 0) { const b = lb[i]; v = nh[a] + d[a]; v += (nh[b] + d[b] - v) * lt[i]; v -= nh[i]; }
        else if (slung[i]) continue; else if (pins[i]) v = pin[i];
        else {
          let s = 0, w = eps[i]; for (let j = from[i], q = from[i + 1]; j < q; j++) { s += d[to[j]] * pull[j]; w += pull[j]; }
          const m0 = mf[i], m1 = mf[i + 1]; if (m1 > m0) { const k = 1.2 / (m1 - m0); for (let q = m0; q < m1; q++) { const a = ma[q], b = mb[q]; let y = nh[a] + d[a]; y += (nh[b] + d[b] - y) * mt[q]; s += k * (y - nh[i] + was) / 2; w += k; } }
          v = was + (m1 > m0 ? 1 : om) * (s / w - was); if (need[i]) { if (v < need[i]) v = need[i]; } else if (hold[i] === 1) { if (v > 0) v = 0; else if (sink[i] && v > -sink[i]) v = -sink[i]; } else if (hold[i] === 2) { if (v < 0) v = 0; } else if (sink[i] && v > -sink[i]) v = -sink[i];
        }
        const e = v > was ? v - was : was - v; if (e > most) most = e; d[i] = v;
      }
      if (most < .006) break;
    }
    for (let h = 0; h < n; h++) { const i = L[h]; nh[i] += d[i]; total[i] += Math.abs(d[i]); } stat.need = need; stat.sink = sink; stat.hold = hold;
  }
  // the last word: equals agree, followers follow, junctions lie flat. Called again after the slopes have been checked
  const finish = () => {
  const follow = () => { for (let i = 0; i < N; i++) if (lead[i] >= 0) { const f = F[lead[i]]; nh[i] = lerp(nh[f.a], nh[f.b], f.t); } };
  for (let k = 0; k < 6; k++) { const v = Float64Array.from(nh); for (let i = 0; i < N; i++) if (mate[i]) { let s = 0; for (const f of mate[i]) s += lerp(v[f.a], v[f.b], f.t); nh[i] = (v[i] + s / mate[i].length) / 2; } }
  for (let k = 0; k < 3; k++) follow();
  // Junctions: a side street arrives level with the road it meets, and makes up the difference over the next few metres
  const d = new Float64Array(N), fixed = new Uint8Array(N); for (const [i, c] of plate) if (lead[i] < 0) { d[i] = lerp(nh[c.a], nh[c.b], c.t) - nh[i]; if (Math.abs(d[i]) > 3) d[i] = 0; else fixed[i] = 1; }
  const ease = new Float64Array(N); for (const l of lines) for (let j = 0; j < l.n.length; j++) if (fixed[l.n[j]] && d[l.n[j]]) for (const s of [-1, 1]) for (let k = j + s; k >= 0 && k < l.n.length; k += s) { const o = l.n[k], r = Math.abs(l.s[k] - l.s[j]); if (r > 24 || fixed[o] || lead[o] >= 0 || top[o] > l.pr) break; const v = d[l.n[j]] * (1 - r / 24); if (Math.abs(v) > Math.abs(ease[o])) ease[o] = v; }
  for (let i = 0; i < N; i++) nh[i] += fixed[i] ? d[i] : ease[i];
  }; finish(); stat.finish = finish;
  stat.dbg = { lead, F, X, mate, cand };
  return stat;
}

// Where is a tunnel really under cover? Wherever the ground, or a road across the top, is high enough above it.
export function roof({ lines, nx, nz, nh, n0, deck, covered, N }) {
  const C = 24, cells = new Map(), tun = lines.filter(l => l.br === 2), high = new Float64Array(N).fill(-1e9); covered.fill(0); if (!tun.length) return;
  for (const l of lines) if (l.br === 0 && !l.tram) for (let j = 1; j < l.n.length; j++) { const a = l.n[j - 1], b = l.n[j], m = l.hw + 9; for (let u = Math.floor((Math.min(nx[a], nx[b]) - m) / C); u <= Math.floor((Math.max(nx[a], nx[b]) + m) / C); u++) for (let v = Math.floor((Math.min(nz[a], nz[b]) - m) / C); v <= Math.floor((Math.max(nz[a], nz[b]) + m) / C); v++) { const k = u * 99991 + v; (cells.get(k) || cells.set(k, []).get(k)).push(a, b, l.hw); } }
  for (const l of tun) { const need = l.kind === 4 ? 4.8 : 3.6, rail = l.kind === 4;
    for (const i of l.n) { if (deck[i] !== 2) continue; let t = n0[i], tight = false, street = false; for (const c = cells.get(Math.floor(nx[i] / C) * 99991 + Math.floor(nz[i] / C)) || [], k = [0]; k[0] < c.length; k[0] += 3) { const a = c[k[0]], b = c[k[0] + 1], ex = nx[b] - nx[a], ez = nz[b] - nz[a], L2 = ex * ex + ez * ez || 1, u = clamp(((nx[i] - nx[a]) * ex + (nz[i] - nz[a]) * ez) / L2, 0, 1); const d = Math.hypot(nx[i] - nx[a] - ex * u, nz[i] - nz[a] - ez * u), h = lerp(nh[a], nh[b], u); if (d < c[k[0] + 2] + 3.2) { if (h > nh[i] + 4) { t = Math.max(t, h); street = true; } } else if (d < c[k[0] + 2] + l.hw + 7 && h > nh[i] + 2) tight = true; } high[i] = t; if (t - nh[i] > (tight && !street ? need + 2.1 : need)) covered[i] = 1; } // beside other tracks no earth can be heaped over a roof that stands out of the ground: there the cutting stays open until the tunnel is deep enough
    // no daylight through short gaps, no roof over less than a road's width
    const fill = (v, L) => { let from = -1; for (let j = 0; j <= l.n.length; j++) { const c = j < l.n.length ? covered[l.n[j]] : -1; if (c === v) { if (from < 0) from = j; continue; } if (from > 0 && c >= 0 && l.s[j] - l.s[from] < L) for (let k = from; k < j; k++) covered[l.n[k]] = 1 - v; from = -1; } };
    fill(0, 26); if (rail) fill(1, 12);
  }
}

// Slip roads that climb or dive beside a bigger road are mapped so close that, at full width, one would be drawn half
// under the other. Where two roads run side by side at different heights, the lesser one is moved clear.
export function part({ nx, nz, nh, N, covered, geo, rim }) {
  const { lines, top } = geo, C = 24, cells = new Map(), car = l => l.kind < 4 && !l.tram && !l.aero && l.rank > 1;
  for (const l of lines) if (car(l)) for (let j = 1; j < l.n.length; j++) { const a = l.n[j - 1], b = l.n[j], m = l.hw + 7.5; for (let u = Math.floor((Math.min(nx[a], nx[b]) - m) / C); u <= Math.floor((Math.max(nx[a], nx[b]) + m) / C); u++) for (let v = Math.floor((Math.min(nz[a], nz[b]) - m) / C); v <= Math.floor((Math.max(nz[a], nz[b]) + m) / C); v++) { const k = u * 99991 + v; (cells.get(k) || cells.set(k, []).get(k)).push(l, a, b); } }
  const vx = new Float64Array(N), vz = new Float64Array(N), stay = new Uint8Array(N); let any = 0; for (let i = 0; i < N; i++) if (rim[i]) stay[i] = 1;
  for (const l of lines) if (car(l)) for (let j = 0; j < l.n.length; j++) { const i = l.n[j]; if (stay[i] === 1) continue; if (top[i] > l.pr) { stay[i] = 1; vx[i] = vz[i] = 0; continue; }
    const p = l.n[Math.max(0, j - 1)], q = l.n[Math.min(l.n.length - 1, j + 1)], ux = nx[q] - nx[p], uz = nz[q] - nz[p], ul = Math.hypot(ux, uz) || 1, c = cells.get(Math.floor(nx[i] / C) * 99991 + Math.floor(nz[i] / C)); if (c) for (let k = 0; k < c.length; k += 3) { const m = c[k], a = c[k + 1], b = c[k + 2]; if (m === l || m.pr < l.pr || a === i || b === i || (covered[i] && !(covered[a] && covered[b])) || (!covered[i] && covered[a] && covered[b])) continue; const ex = nx[b] - nx[a], ez = nz[b] - nz[a], L2 = ex * ex + ez * ez; if (L2 < .01) continue; const t = ((nx[i] - nx[a]) * ex + (nz[i] - nz[a]) * ez) / L2; if (t < -.05 || t > 1.05 || Math.abs(ux * ex + uz * ez) / ul / Math.sqrt(L2) < .86) continue;
      const u = clamp(t, 0, 1), dx = nx[i] - nx[a] - ex * u, dz = nz[i] - nz[a] - ez * u, d = Math.hypot(dx, dz), gap = Math.abs(lerp(nh[a], nh[b], u) - nh[i]), sum = l.hw + m.hw; if (gap < .4 || gap > 6.2 || d < .4 * sum) continue; const w = Math.min(3.6, sum + (l.br === 1 || m.br === 1 ? 1.15 : .5) - d) * (m.pr > l.pr ? 1 : .5) * clamp((gap - .4) / .8, 0, 1); if (w <= 0 || w < Math.hypot(vx[i], vz[i])) continue; vx[i] = dx / d * w; vz[i] = dz / d * w; any = 1; } }
  if (!any) return 0;
  // ease in and out along the road, holding still at junctions and tile edges
  for (let r = 0; r < 3; r++) for (const l of lines) if (car(l)) for (const s of [1, -1]) for (let j = s > 0 ? 1 : l.n.length - 2; j >= 0 && j < l.n.length; j += s) { const i = l.n[j], o = l.n[j - s]; if (stay[i]) { vx[i] = vz[i] = 0; continue; } const L = Math.abs(l.s[j] - l.s[j - s]), w = Math.hypot(vx[o], vz[o]), v = Math.hypot(vx[i], vz[i]), k = w - L * .13; if (k > v) { vx[i] = vx[o] / w * k; vz[i] = vz[o] / w * k; } }
  for (let r = 0; r < 3; r++) for (const l of lines) if (car(l)) for (const s of [1, -1]) for (let j = s > 0 ? 1 : l.n.length - 2; j >= 0 && j < l.n.length; j += s) { const i = l.n[j], o = l.n[j - s], L = Math.abs(l.s[j] - l.s[j - s]), w = Math.hypot(vx[o], vz[o]), v = Math.hypot(vx[i], vz[i]), k = w + L * .22; if (v > k) { vx[i] *= k / v; vz[i] *= k / v; } }
  for (let r = 0; r < 2; r++) for (const l of lines) if (car(l)) for (let j = 1; j < l.n.length - 1; j++) { const i = l.n[j], a = l.n[j - 1], b = l.n[j + 1]; if (stay[i]) continue; vx[i] += ((vx[a] + vx[b]) / 2 - vx[i]) * .3; vz[i] += ((vz[a] + vz[b]) / 2 - vz[i]) * .3; }
  let n = 0; for (let i = 0; i < N; i++) if (vx[i] || vz[i]) { nx[i] += vx[i]; nz[i] += vz[i]; n++; } return n;
}
