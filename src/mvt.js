// Minimal Mapbox Vector Tile decoder. Returns { layerName: [{type, props, geom}] }
// geom is an array of flat Int32-ish arrays [x0,y0,x1,y1,...], one per line/ring.
const utf8 = new TextDecoder();

class Reader {
  constructor(buf, pos = 0, end = buf.length) { this.b = buf; this.p = pos; this.end = end; }
  varint() {
    let r = 0, m = 1, x;
    do { x = this.b[this.p++]; r += (x & 127) * m; m *= 128; } while (x & 128);
    return r;
  }
  sub() { const n = this.varint(), r = new Reader(this.b, this.p, this.p + n); this.p += n; return r; }
  str() { const n = this.varint(), s = utf8.decode(this.b.subarray(this.p, this.p + n)); this.p += n; return s; }
  skip(wire) {
    if (wire === 0) this.varint();
    else if (wire === 1) this.p += 8;
    else if (wire === 2) { const n = this.varint(); this.p += n; }
    else if (wire === 5) this.p += 4;
    else throw new Error('bad wire type ' + wire);
  }
}

const zig = n => (n % 2 ? -(n + 1) / 2 : n / 2);

function readValue(r) {
  const dv = new DataView(r.b.buffer, r.b.byteOffset);
  let v = null;
  while (r.p < r.end) {
    const t = r.varint(), f = t >> 3;
    if (f === 1) v = r.str();
    else if (f === 2) { v = dv.getFloat32(r.p, true); r.p += 4; }
    else if (f === 3) { v = dv.getFloat64(r.p, true); r.p += 8; }
    else if (f === 4 || f === 5) v = r.varint();
    else if (f === 6) v = zig(r.varint());
    else if (f === 7) v = !!r.varint();
    else r.skip(t & 7);
  }
  return v;
}

function readGeom(r) {
  const parts = [];
  let x = 0, y = 0, cur = null;
  while (r.p < r.end) {
    const c = r.varint(), op = c & 7, n = c >> 3;
    if (op === 7) continue;
    for (let i = 0; i < n; i++) {
      x += zig(r.varint()); y += zig(r.varint());
      if (op === 1) parts.push(cur = [x, y]); else cur.push(x, y);
    }
  }
  for (let i = 0; i < parts.length; i++) parts[i] = parts[i].slice(); // a list that has grown keeps half as much again in reserve: with the outlines of a hundred thousand houses that adds up
  return parts;
}

export function decodeTile(bytes, wanted) {
  const out = {}, r = new Reader(bytes);
  while (r.p < r.end) {
    const t = r.varint();
    if (t >> 3 !== 3) { r.skip(t & 7); continue; }
    const l = r.sub(), feats = [], keys = [], vals = [];
    let name = '', extent = 4096;
    while (l.p < l.end) {
      const lt = l.varint(), f = lt >> 3;
      if (f === 1) name = l.str();
      else if (f === 2) feats.push(l.sub());
      else if (f === 3) keys.push(l.str());
      else if (f === 4) vals.push(readValue(l.sub()));
      else if (f === 5) extent = l.varint();
      else l.skip(lt & 7);
    }
    if (wanted && !wanted.has(name)) continue;
    out[name] = feats.map(fr => {
      const o = { type: 0, props: {}, geom: null };
      while (fr.p < fr.end) {
        const ft = fr.varint(), f = ft >> 3;
        if (f === 2) { const s = fr.sub(); while (s.p < s.end) { const k = keys[s.varint()]; o.props[k] = vals[s.varint()]; } }
        else if (f === 3) o.type = fr.varint();
        else if (f === 4) o.geom = readGeom(fr.sub());
        else fr.skip(ft & 7);
      }
      if (extent !== 4096) o.geom = o.geom.map(g => g.map(v => v * 4096 / extent));
      return o;
    });
  }
  return out;
}

// Group polygon rings into [outer, hole, hole...] sets using winding.
export function polygons(geom) {
  const polys = [];
  for (const g of geom) {
    if (g.length < 6) continue;
    const a = ringArea(g);
    if (a === 0) continue;
    if (a > 0 || !polys.length) polys.push([g]); else polys[polys.length - 1].push(g);
  }
  return polys;
}
export function ringArea(g) {
  let a = 0;
  for (let i = 0, n = g.length, j = n - 2; i < n; j = i, i += 2) a += g[j] * g[i + 1] - g[i] * g[j + 1];
  return a / 2;
}
