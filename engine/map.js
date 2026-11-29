/* Retro Source Vault — map parser + render-only geometry builder.
 * The parsed map (vertices/lines/sides/sectors/things/nodes) is the authoritative gameplay data and is frozen.
 * Everything produced by buildGeometry() is render-only and derived from it.
 */
(function () {
  'use strict';
  const RSV = (globalThis.RSV = globalThis.RSV || {});
  const readName = RSV.readName;

  function dvOf(u8) { return new DataView(u8.buffer, u8.byteOffset, u8.byteLength); }

  function deepFreeze(o) {
    Object.freeze(o);
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (v && typeof v === 'object' && !Object.isFrozen(v) && !ArrayBuffer.isView(v)) deepFreeze(v);
    }
    return o;
  }

  function parseMap(mapEntry) {
    if (mapEntry.format === 'udmf') throw new Error(`${mapEntry.name} is a UDMF map, which this renderer build cannot read yet.`);
    const L = mapEntry.lumps;
    const need = ['THINGS', 'LINEDEFS', 'SIDEDEFS', 'VERTEXES', 'SECTORS'];
    for (const n of need) if (!L[n]) throw new Error(`${mapEntry.name}: missing ${n} lump`);
    const get = (n) => (L[n] ? L[n].wad.data(L[n]) : new Uint8Array(0));
    const hexen = mapEntry.format === 'hexen';

    // VERTEXES
    let d = get('VERTEXES'), v = dvOf(d);
    const nv = (d.length / 4) | 0;
    const vx = new Float64Array(nv), vy = new Float64Array(nv);
    for (let i = 0; i < nv; i++) { vx[i] = v.getInt16(i * 4, true); vy[i] = v.getInt16(i * 4 + 2, true); }

    // SECTORS
    d = get('SECTORS'); v = dvOf(d);
    const sectors = [];
    for (let i = 0, n = (d.length / 26) | 0; i < n; i++) {
      const o = i * 26;
      sectors.push({
        floor: v.getInt16(o, true), ceil: v.getInt16(o + 2, true),
        floorPic: readName(d, o + 4), ceilPic: readName(d, o + 12),
        light: v.getInt16(o + 20, true), special: v.getUint16(o + 22, true), tag: v.getUint16(o + 24, true),
      });
    }

    // SIDEDEFS
    d = get('SIDEDEFS'); v = dvOf(d);
    const sides = [];
    for (let i = 0, n = (d.length / 30) | 0; i < n; i++) {
      const o = i * 30;
      sides.push({
        xoff: v.getInt16(o, true), yoff: v.getInt16(o + 2, true),
        upper: readName(d, o + 4), lower: readName(d, o + 12), middle: readName(d, o + 20),
        sector: v.getUint16(o + 28, true),
      });
    }

    // LINEDEFS
    d = get('LINEDEFS'); v = dvOf(d);
    const lines = [];
    const lsz = hexen ? 16 : 14;
    for (let i = 0, n = (d.length / lsz) | 0; i < n; i++) {
      const o = i * lsz;
      const ln = { v1: v.getUint16(o, true), v2: v.getUint16(o + 2, true), flags: v.getUint16(o + 4, true) };
      if (hexen) {
        ln.special = d[o + 6]; ln.tag = d[o + 7];
        ln.front = v.getUint16(o + 12, true); ln.back = v.getUint16(o + 14, true);
      } else {
        ln.special = v.getUint16(o + 6, true); ln.tag = v.getUint16(o + 8, true);
        ln.front = v.getUint16(o + 10, true); ln.back = v.getUint16(o + 12, true);
      }
      if (ln.front === 0xffff || ln.front >= sides.length) ln.front = -1;
      if (ln.back === 0xffff || ln.back >= sides.length) ln.back = -1;
      if (ln.v1 >= nv || ln.v2 >= nv) continue;
      lines.push(ln);
    }

    // THINGS
    d = get('THINGS'); v = dvOf(d);
    const things = [];
    const tsz = hexen ? 20 : 10;
    for (let i = 0, n = (d.length / tsz) | 0; i < n; i++) {
      const o = i * tsz;
      if (hexen) things.push({ x: v.getInt16(o + 2, true), y: v.getInt16(o + 4, true), z: v.getInt16(o + 6, true), angle: v.getInt16(o + 8, true), type: v.getInt16(o + 10, true), flags: v.getInt16(o + 12, true) });
      else things.push({ x: v.getInt16(o, true), y: v.getInt16(o + 2, true), z: 0, angle: v.getInt16(o + 4, true), type: v.getInt16(o + 6, true), flags: v.getInt16(o + 8, true) });
    }

    // SEGS / SSECTORS / NODES (vanilla only)
    let segs = [], ssectors = [], nodes = [], nodeProblem = null;
    const nodesData = get('NODES');
    const sig = nodesData.length >= 4 ? String.fromCharCode(nodesData[0], nodesData[1], nodesData[2], nodesData[3]) : '';
    if (/^(XNOD|ZNOD|XGLN|ZGLN)$/.test(sig)) nodeProblem = `extended ${sig} nodes`;
    else if (!nodesData.length) nodeProblem = 'no BSP nodes';
    else {
      d = get('SEGS'); v = dvOf(d);
      for (let i = 0, n = (d.length / 12) | 0; i < n; i++) {
        const o = i * 12;
        segs.push({ v1: v.getUint16(o, true), v2: v.getUint16(o + 2, true), line: v.getUint16(o + 6, true), dir: v.getInt16(o + 8, true) });
      }
      d = get('SSECTORS'); v = dvOf(d);
      for (let i = 0, n = (d.length / 4) | 0; i < n; i++) ssectors.push({ count: v.getUint16(i * 4, true), first: v.getUint16(i * 4 + 2, true) });
      d = nodesData; v = dvOf(d);
      for (let i = 0, n = (d.length / 28) | 0; i < n; i++) {
        const o = i * 28;
        nodes.push({ x: v.getInt16(o, true), y: v.getInt16(o + 2, true), dx: v.getInt16(o + 4, true), dy: v.getInt16(o + 6, true), right: v.getUint16(o + 24, true), left: v.getUint16(o + 26, true) });
      }
    }

    const map = { name: mapEntry.name, format: mapEntry.format, vx, vy, sectors, sides, lines, things, segs, ssectors, nodes, nodeProblem };
    return deepFreeze(map);
  }

  /* ---------------- spatial helpers ---------------- */
  class MapQuery {
    constructor(map) {
      this.map = map;
      let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
      for (const ln of map.lines) for (const vi of [ln.v1, ln.v2]) {
        const x = map.vx[vi], y = map.vy[vi];
        if (x < minx) minx = x; if (y < miny) miny = y; if (x > maxx) maxx = x; if (y > maxy) maxy = y;
      }
      this.bbox = { minx, miny, maxx, maxy };
      // line grid
      this.cell = 128;
      this.gx0 = Math.floor(minx / 128) - 1; this.gy0 = Math.floor(miny / 128) - 1;
      this.gw = Math.ceil(maxx / 128) - this.gx0 + 2; this.gh = Math.ceil(maxy / 128) - this.gy0 + 2;
      this.grid = Array.from({ length: this.gw * this.gh }, () => []);
      map.lines.forEach((ln, i) => {
        const x1 = map.vx[ln.v1], y1 = map.vy[ln.v1], x2 = map.vx[ln.v2], y2 = map.vy[ln.v2];
        const cx0 = Math.floor(Math.min(x1, x2) / 128) - this.gx0, cx1 = Math.floor(Math.max(x1, x2) / 128) - this.gx0;
        const cy0 = Math.floor(Math.min(y1, y2) / 128) - this.gy0, cy1 = Math.floor(Math.max(y1, y2) / 128) - this.gy0;
        for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
          if (segBoxOverlap(x1, y1, x2, y2, (cx + this.gx0) * 128, (cy + this.gy0) * 128, 128)) this.grid[cy * this.gw + cx].push(i);
        }
      });
      this.stamp = new Uint32Array(map.lines.length); this.stampId = 1;
      this.lineSector = map.lines.map((ln) => ({
        front: ln.front >= 0 ? map.sides[ln.front].sector : -1,
        back: ln.back >= 0 ? map.sides[ln.back].sector : -1,
      }));
    }
    /** BSP walk → subsector index (vanilla nodes). */
    subsectorAt(x, y) {
      const m = this.map;
      if (!m.nodes.length) return m.ssectors.length ? 0 : -1;
      let n = m.nodes.length - 1;
      for (;;) {
        const nd = m.nodes[n];
        const side = nd.dx * (y - nd.y) - nd.dy * (x - nd.x) < 0 ? 0 : 1; // 0 = right/front
        const child = side === 0 ? nd.right : nd.left;
        if (child & 0x8000) return child & 0x7fff;
        n = child;
        if (n >= m.nodes.length) return -1;
      }
    }
    sectorAt(x, y) {
      const ss = this.subsectorAt(x, y);
      if (ss >= 0 && this.ssSector) return this.ssSector[ss];
      return this.sectorAtSlow(x, y);
    }
    /** Fallback when there are no nodes: nearest-line side test. */
    sectorAtSlow(x, y) {
      const m = this.map; let best = -1, bd = Infinity;
      m.lines.forEach((ln, i) => {
        const x1 = m.vx[ln.v1], y1 = m.vy[ln.v1], x2 = m.vx[ln.v2], y2 = m.vy[ln.v2];
        const dd = distPointSeg2(x, y, x1, y1, x2, y2);
        if (dd < bd) { bd = dd; best = i; }
      });
      if (best < 0) return 0;
      const ln = m.lines[best];
      const x1 = m.vx[ln.v1], y1 = m.vy[ln.v1], x2 = m.vx[ln.v2], y2 = m.vy[ln.v2];
      const right = (x2 - x1) * (y - y1) - (y2 - y1) * (x - x1) < 0;
      const ls = this.lineSector[best];
      return right ? Math.max(ls.front, 0) : (ls.back >= 0 ? ls.back : Math.max(ls.front, 0));
    }
    linesNear(x0, y0, x1, y1, cb) {
      const id = ++this.stampId;
      const cx0 = Math.max(0, Math.floor(x0 / 128) - this.gx0), cx1 = Math.min(this.gw - 1, Math.floor(x1 / 128) - this.gx0);
      const cy0 = Math.max(0, Math.floor(y0 / 128) - this.gy0), cy1 = Math.min(this.gh - 1, Math.floor(y1 / 128) - this.gy0);
      for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
        for (const li of this.grid[cy * this.gw + cx]) {
          if (this.stamp[li] === id) continue;
          this.stamp[li] = id;
          if (cb(li) === false) return;
        }
      }
    }
  }

  function segBoxOverlap(x1, y1, x2, y2, bx, by, s) {
    if (Math.max(x1, x2) < bx || Math.min(x1, x2) > bx + s || Math.max(y1, y2) < by || Math.min(y1, y2) > by + s) return false;
    const dx = x2 - x1, dy = y2 - y1;
    const c = [[bx, by], [bx + s, by], [bx, by + s], [bx + s, by + s]].map(([px, py]) => Math.sign(dx * (py - y1) - dy * (px - x1)));
    return !(c.every((k) => k > 0) || c.every((k) => k < 0));
  }
  function distPointSeg2(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = x1 + t * dx - px, qy = y1 + t * dy - py;
    return qx * qx + qy * qy;
  }

  /* ---------------- convex clipping for subsector polygons ---------------- */
  function clipPoly(poly, ax, ay, dx, dy, keepRight) {
    // side = cross(d, p - a); right side is side < 0
    const out = [];
    const n = poly.length;
    if (!n) return out;
    const len = Math.hypot(dx, dy) || 1;
    const eps = 0.01;
    const sideOf = (p) => {
      const s = (dx * (p[1] - ay) - dy * (p[0] - ax)) / len;
      return keepRight ? -s : s; // positive = keep
    };
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n];
      const sa = sideOf(a), sb = sideOf(b);
      if (sa >= -eps) out.push(a);
      if ((sa >= -eps) !== (sb >= -eps)) {
        const t = sa / (sa - sb);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    // remove near-duplicates
    const res = [];
    for (const p of out) {
      const q = res[res.length - 1];
      if (!q || Math.abs(q[0] - p[0]) > 0.001 || Math.abs(q[1] - p[1]) > 0.001) res.push(p);
    }
    if (res.length > 1) {
      const a = res[0], b = res[res.length - 1];
      if (Math.abs(a[0] - b[0]) < 0.001 && Math.abs(a[1] - b[1]) < 0.001) res.pop();
    }
    return res;
  }
  function polyArea(p) {
    let a = 0;
    for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; }
    return a / 2;
  }

  function buildSubsectorPolys(map, q) {
    const polys = new Array(map.ssectors.length).fill(null);
    const ssSector = new Int32Array(map.ssectors.length).fill(-1);
    const { minx, miny, maxx, maxy } = q.bbox;
    const pad = 64;
    const start = [[minx - pad, miny - pad], [maxx + pad, miny - pad], [maxx + pad, maxy + pad], [minx - pad, maxy + pad]];
    // sector of each subsector
    map.ssectors.forEach((ss, i) => {
      for (let k = 0; k < ss.count; k++) {
        const sg = map.segs[ss.first + k];
        if (!sg) continue;
        const ln = map.lines[sg.line] || null;
        if (!ln) continue;
        const sd = sg.dir === 0 ? ln.front : ln.back;
        if (sd >= 0) { ssSector[i] = map.sides[sd].sector; break; }
      }
    });
    if (!map.nodes.length) {
      if (map.ssectors.length === 1) polys[0] = start;
    } else {
      const stack = [[map.nodes.length - 1, start]];
      while (stack.length) {
        const [ni, poly] = stack.pop();
        const nd = map.nodes[ni];
        if (!nd) continue;
        const r = clipPoly(poly, nd.x, nd.y, nd.dx, nd.dy, true);
        const l = clipPoly(poly, nd.x, nd.y, nd.dx, nd.dy, false);
        for (const [child, p] of [[nd.right, r], [nd.left, l]]) {
          if (child & 0x8000) polys[child & 0x7fff] = p;
          else stack.push([child, p]);
        }
      }
    }
    // tighten by segs
    map.ssectors.forEach((ss, i) => {
      let p = polys[i];
      if (!p || p.length < 3) return;
      for (let k = 0; k < ss.count; k++) {
        const sg = map.segs[ss.first + k];
        if (!sg || sg.v1 >= map.vx.length || sg.v2 >= map.vx.length) continue;
        const x1 = map.vx[sg.v1], y1 = map.vy[sg.v1], x2 = map.vx[sg.v2], y2 = map.vy[sg.v2];
        const np = clipPoly(p, x1, y1, x2 - x1, y2 - y1, true);
        if (np.length >= 3 && Math.abs(polyArea(np)) > 0.5) p = np;
      }
      polys[i] = p;
    });
    return { polys, ssSector };
  }

  /* ---------------- render geometry ---------------- */
  // Vertex layout (10 floats): pos.xyz (GL: x, height, -y), tex.uv (texels), normal.xyz, sector, kind
  const KIND = { WALL: 0, FLOOR: 1, CEIL: 2, MASKED: 3, SKY: 4, SPRITE: 5, PANEL: 6, SHADOW: 7 };
  const STRIDE = 10;

  class Batcher {
    constructor() { this.groups = new Map(); }
    push(key, arr) {
      let g = this.groups.get(key);
      if (!g) { g = []; this.groups.set(key, g); }
      for (let i = 0; i < arr.length; i++) g.push(arr[i]);
    }
    finish() {
      let total = 0;
      for (const g of this.groups.values()) total += g.length;
      const data = new Float32Array(total);
      const ranges = [];
      let off = 0;
      for (const [key, g] of this.groups) {
        data.set(g, off);
        ranges.push({ key, first: off / STRIDE, count: g.length / STRIDE });
        off += g.length;
      }
      return { data, ranges };
    }
  }

  function isSky(pic) { return /^F_SKY/.test(pic); }

  /**
   * Builds render-only geometry. texInfo(name) → {w,h} | null is supplied by the asset layer.
   */
  function buildGeometry(map, texInfo) {
    const q = new MapQuery(map);
    const { polys, ssSector } = buildSubsectorPolys(map, q);
    q.ssSector = ssSector;
    const solid = new Batcher(), masked = new Batcher(), sky = new Batcher();
    const vtx = (out, x, y, z, u, v, nx, ny, nz, sec, kind) => out.push(x, z, -y, u, v, nx, nz, -ny, sec, kind);
    const sectorPolys = map.sectors.map(() => []);

    // floors & ceilings
    polys.forEach((p, i) => {
      const s = ssSector[i];
      if (!p || p.length < 3 || s < 0 || s >= map.sectors.length) return;
      const sec = map.sectors[s];
      sectorPolys[s].push(p);
      const fl = [], ce = [];
      for (let k = 1; k < p.length - 1; k++) {
        const tri = [p[0], p[k], p[k + 1]];
        // Doom polygons from the BSP are clockwise in Doom space when viewed from above (right side kept);
        // emit floor with CCW in GL (viewed from above), ceiling reversed.
        for (const t of [tri[0], tri[2], tri[1]]) vtx(fl, t[0], t[1], sec.floor, t[0], -t[1], 0, 0, 1, s, KIND.FLOOR);
        for (const t of tri) vtx(ce, t[0], t[1], sec.ceil, t[0], -t[1], 0, 0, -1, s, isSky(sec.ceilPic) ? KIND.SKY : KIND.CEIL);
      }
      solid.push('F:' + sec.floorPic, fl);
      if (isSky(sec.ceilPic)) sky.push('SKY', ce);
      else solid.push('F:' + sec.ceilPic, ce);
    });

    // walls
    const quad = (batch, key, x1, y1, x2, y2, zb, zt, u1, u2, vtop, s, kind) => {
      if (zt <= zb) return;
      const len = Math.hypot(x2 - x1, y2 - y1) || 1;
      const nx = (y2 - y1) / len, ny = -(x2 - x1) / len; // right-hand normal (front side)
      const vb = vtop + (zt - zb);
      const a = [];
      vtx(a, x1, y1, zt, u1, vtop, nx, ny, 0, s, kind);
      vtx(a, x1, y1, zb, u1, vb, nx, ny, 0, s, kind);
      vtx(a, x2, y2, zb, u2, vb, nx, ny, 0, s, kind);
      vtx(a, x1, y1, zt, u1, vtop, nx, ny, 0, s, kind);
      vtx(a, x2, y2, zb, u2, vb, nx, ny, 0, s, kind);
      vtx(a, x2, y2, zt, u2, vtop, nx, ny, 0, s, kind);
      batch.push(key, a);
    };
    const texH = (name) => { const t = name && name !== '-' ? texInfo(name) : null; return t ? t.h : 128; };

    map.lines.forEach((ln) => {
      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const sdi = sideIdx === 0 ? ln.front : ln.back;
        if (sdi < 0) continue;
        const sd = map.sides[sdi];
        const fs = sd.sector;
        if (fs >= map.sectors.length) continue;
        const osdi = sideIdx === 0 ? ln.back : ln.front;
        const front = map.sectors[fs];
        const back = osdi >= 0 && map.sides[osdi].sector < map.sectors.length ? map.sectors[map.sides[osdi].sector] : null;
        const va = sideIdx === 0 ? ln.v1 : ln.v2, vb = sideIdx === 0 ? ln.v2 : ln.v1;
        const x1 = map.vx[va], y1 = map.vy[va], x2 = map.vx[vb], y2 = map.vy[vb];
        const len = Math.hypot(x2 - x1, y2 - y1);
        const u1 = sd.xoff, u2 = sd.xoff + len;
        const lowerUnpegged = (ln.flags & 16) !== 0, upperUnpegged = (ln.flags & 8) !== 0;
        if (!back) {
          if (sd.middle === '-' || !sd.middle) continue;
          const th = texH(sd.middle);
          const top = lowerUnpegged ? front.floor + th : front.ceil;
          quad(solid, 'W:' + sd.middle, x1, y1, x2, y2, front.floor, front.ceil, u1, u2, top - front.ceil + sd.yoff, fs, KIND.WALL);
          continue;
        }
        // upper
        if (back.ceil < front.ceil && !(isSky(front.ceilPic) && isSky(back.ceilPic))) {
          if (sd.upper && sd.upper !== '-') {
            const th = texH(sd.upper);
            const top = upperUnpegged ? front.ceil : back.ceil + th;
            quad(solid, 'W:' + sd.upper, x1, y1, x2, y2, back.ceil, front.ceil, u1, u2, top - front.ceil + sd.yoff, fs, KIND.WALL);
          }
        }
        // lower
        if (back.floor > front.floor && sd.lower && sd.lower !== '-') {
          const top = lowerUnpegged ? front.ceil : back.floor;
          quad(solid, 'W:' + sd.lower, x1, y1, x2, y2, front.floor, back.floor, u1, u2, top - back.floor + sd.yoff, fs, KIND.WALL);
        }
        // masked middle
        if (sd.middle && sd.middle !== '-') {
          const th = texH(sd.middle);
          const ot = Math.min(front.ceil, back.ceil), ob = Math.max(front.floor, back.floor);
          let top = lowerUnpegged ? ob + th + sd.yoff : ot + sd.yoff;
          let bot = top - th;
          const ct = Math.min(top, ot), cb = Math.max(bot, ob);
          if (ct > cb) quad(masked, 'W:' + sd.middle, x1, y1, x2, y2, cb, ct, u1, u2, top - ct, fs, KIND.MASKED);
        }
      }
    });

    return { query: q, polys, ssSector, sectorPolys, solid: solid.finish(), masked: masked.finish(), sky: sky.finish() };
  }

  /** Stable hash of authoritative gameplay data (used by tests to prove render settings never touch it). */
  function gameplayHash(map) {
    let h = 2166136261 >>> 0;
    const mix = (n) => { h ^= n & 0xffff; h = Math.imul(h, 16777619) >>> 0; h ^= (n >>> 16) & 0xffff; h = Math.imul(h, 16777619) >>> 0; };
    const str = (s) => { for (let i = 0; i < s.length; i++) mix(s.charCodeAt(i)); };
    for (let i = 0; i < map.vx.length; i++) { mix(map.vx[i] | 0); mix(map.vy[i] | 0); }
    for (const l of map.lines) { mix(l.v1); mix(l.v2); mix(l.flags); mix(l.special); mix(l.tag); mix(l.front); mix(l.back); }
    for (const s of map.sides) { mix(s.xoff); mix(s.yoff); str(s.upper); str(s.lower); str(s.middle); mix(s.sector); }
    for (const s of map.sectors) { mix(s.floor); mix(s.ceil); str(s.floorPic); str(s.ceilPic); mix(s.light); mix(s.special); mix(s.tag); }
    for (const t of map.things) { mix(t.x); mix(t.y); mix(t.z); mix(t.angle); mix(t.type); mix(t.flags); }
    return h.toString(16).padStart(8, '0');
  }

  RSV.parseMap = parseMap;
  RSV.buildGeometry = buildGeometry;
  RSV.MapQuery = MapQuery;
  RSV.gameplayHash = gameplayHash;
  RSV.KIND = KIND;
  RSV.STRIDE = STRIDE;
  RSV.isSkyPic = isSky;
  RSV.distPointSeg2 = distPointSeg2;
  if (typeof module !== 'undefined') module.exports = RSV;
})();
