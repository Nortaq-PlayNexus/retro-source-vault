/* Retro Source Vault — automatic camera tour (render-only automation).
 * Plans a route through the map's sector portal graph (two-sided, non-blocking lines with a player-sized
 * opening and a climbable step), then flies a smoothed camera along a Catmull-Rom spline at eye height.
 * It only reads the frozen map data; it never changes gameplay data. */
(function () {
  'use strict';
  const RSV = (globalThis.RSV = globalThis.RSV || {});
  const ML_BLOCKING = 1;
  const EYE = 41;
  const DOORS = new Set([1, 26, 27, 28, 31, 32, 33, 34, 117, 118]);

  function sectorInfo(map) {
    const n = map.sectors.length;
    const info = Array.from({ length: n }, () => ({ minx: 1e9, miny: 1e9, maxx: -1e9, maxy: -1e9, sx: 0, sy: 0, k: 0 }));
    for (const ln of map.lines) {
      const mx = (map.vx[ln.v1] + map.vx[ln.v2]) / 2, my = (map.vy[ln.v1] + map.vy[ln.v2]) / 2;
      for (const sd of [ln.front, ln.back]) {
        if (sd < 0) continue;
        const s = map.sides[sd].sector, I = info[s];
        if (!I) continue;
        for (const v of [ln.v1, ln.v2]) {
          I.minx = Math.min(I.minx, map.vx[v]); I.maxx = Math.max(I.maxx, map.vx[v]);
          I.miny = Math.min(I.miny, map.vy[v]); I.maxy = Math.max(I.maxy, map.vy[v]);
        }
        I.sx += mx; I.sy += my; I.k++;
      }
    }
    for (const I of info) { I.cx = I.k ? I.sx / I.k : 0; I.cy = I.k ? I.sy / I.k : 0; I.area = Math.max(0, I.maxx - I.minx) * Math.max(0, I.maxy - I.miny); }
    return info;
  }

  /** Build the walkable portal graph between sectors. */
  function portalGraph(map, opts = {}) {
    const minOpen = opts.minOpening || 56, maxStep = opts.maxStep || 24;
    const adj = Array.from({ length: map.sectors.length }, () => []);
    for (const ln of map.lines) {
      if (ln.front < 0 || ln.back < 0 || (ln.flags & ML_BLOCKING)) continue;
      const a = map.sides[ln.front].sector, b = map.sides[ln.back].sector;
      if (a === b || a == null || b == null) continue;
      const A = map.sectors[a], B = map.sectors[b];
      if (!A || !B) continue;
      let open = Math.min(A.ceil, B.ceil) - Math.max(A.floor, B.floor);
      // manual doors (vanilla specials) would be opened by the player: the camera passes through them
      if (open < minOpen && opts.throughDoors !== false && DOORS.has(ln.special)) open = minOpen;
      if (open < minOpen) continue;
      const len = Math.hypot(map.vx[ln.v2] - map.vx[ln.v1], map.vy[ln.v2] - map.vy[ln.v1]);
      if (len < 33) continue; // narrower than the player's 32-unit diameter
      const p = { x: (map.vx[ln.v1] + map.vx[ln.v2]) / 2, y: (map.vy[ln.v1] + map.vy[ln.v2]) / 2 };
      if (B.floor - A.floor <= maxStep) adj[a].push({ to: b, p });
      if (A.floor - B.floor <= maxStep) adj[b].push({ to: a, p });
    }
    return adj;
  }

  /** Plan a tour: greedy nearest-unvisited interesting sector, connected by shortest portal paths. */
  function planTour(map, query, start, opts = {}) {
    const info = sectorInfo(map);
    const adj = portalGraph(map, opts);
    const minArea = opts.minArea || 96 * 96;
    const maxLen = opts.maxLength || 14000;
    const s0 = query.sectorAt(start.x, start.y);
    const pts = [{ x: start.x, y: start.y }];
    if (s0 < 0 || !adj[s0]) return { points: pts, sectors: [s0], length: 0 };
    const visited = new Set([s0]);
    let cur = s0, curP = { x: start.x, y: start.y }, total = 0;
    const order = [s0];
    const interiorOK = (s) => { const I = info[s]; return query.sectorAt(I.cx, I.cy) === s; };
    for (let guard = 0; guard < 400 && total < maxLen; guard++) {
      // Dijkstra over sectors (cost = euclidean distance between successive portal points)
      const dist = new Map([[cur, 0]]), prev = new Map(), at = new Map([[cur, curP]]);
      const open = [cur];
      let target = -1;
      while (open.length) {
        let bi = 0;
        for (let i = 1; i < open.length; i++) if (dist.get(open[i]) < dist.get(open[bi])) bi = i;
        const u = open.splice(bi, 1)[0];
        if (u !== cur && !visited.has(u) && info[u].area >= minArea) { target = u; break; }
        const pu = at.get(u);
        for (const e of adj[u]) {
          const nd = dist.get(u) + Math.hypot(e.p.x - pu.x, e.p.y - pu.y);
          if (!dist.has(e.to) || nd < dist.get(e.to)) { dist.set(e.to, nd); prev.set(e.to, { from: u, p: e.p }); at.set(e.to, e.p); if (!open.includes(e.to)) open.push(e.to); }
        }
      }
      if (target < 0) break;
      const chain = [];
      for (let v = target; v !== cur; v = prev.get(v).from) chain.push({ s: v, p: prev.get(v).p });
      chain.reverse();
      for (const c of chain) {
        const last = pts[pts.length - 1];
        total += Math.hypot(c.p.x - last.x, c.p.y - last.y);
        pts.push({ x: c.p.x, y: c.p.y });
        visited.add(c.s);
      }
      // step into the room so the camera actually sees it
      if (interiorOK(target)) { const I = info[target], last = pts[pts.length - 1]; total += Math.hypot(I.cx - last.x, I.cy - last.y); pts.push({ x: I.cx, y: I.cy }); }
      order.push(target);
      cur = target; curP = pts[pts.length - 1];
    }
    // drop near-duplicate points (they produce kinks in the spline)
    const clean = [pts[0]];
    for (const p of pts) { const l = clean[clean.length - 1]; if (Math.hypot(p.x - l.x, p.y - l.y) > 24) clean.push(p); }
    return { points: clean, sectors: order, length: total };
  }

  function catmull(p0, p1, p2, p3, t) {
    const t2 = t * t, t3 = t2 * t;
    return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  }

  class Tour {
    constructor(map, query, start, opts = {}) {
      this.map = map; this.q = query;
      this.plan = planTour(map, query, start, opts);
      this.speed = opts.speed || 150; // map units per second (walking pace is ~ 300 u/s running)
      this.loop = opts.loop !== false;
      // pre-sample the spline into an arc-length table
      const P = this.plan.points;
      const samples = [];
      if (P.length >= 2) {
        const ext = [P[0], ...P, P[P.length - 1]];
        for (let i = 1; i < ext.length - 2; i++) {
          for (let k = 0; k < 12; k++) {
            const t = k / 12;
            samples.push({ x: catmull(ext[i - 1].x, ext[i].x, ext[i + 1].x, ext[i + 2].x, t), y: catmull(ext[i - 1].y, ext[i].y, ext[i + 1].y, ext[i + 2].y, t) });
          }
        }
        samples.push({ ...P[P.length - 1] });
      } else samples.push({ ...P[0] }, { x: P[0].x + 1, y: P[0].y });
      let acc = 0;
      samples[0].s = 0;
      for (let i = 1; i < samples.length; i++) { acc += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y); samples[i].s = acc; }
      this.samples = samples; this.length = acc;
      this.s = 0; this.done = false;
      const p0 = this.at(0), p1 = this.at(Math.min(acc, 96));
      this.cam = { x: p0.x, y: p0.y, z: this.floorAt(p0.x, p0.y) + EYE, yaw: Math.atan2(p1.y - p0.y, p1.x - p0.x), pitch: 0 };
    }
    get duration() { return this.length / this.speed; }
    get progress() { return this.length ? this.s / this.length : 1; }
    at(s) {
      const S = this.samples;
      if (s <= 0) return S[0];
      if (s >= this.length) return S[S.length - 1];
      let lo = 0, hi = S.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m].s < s) lo = m; else hi = m; }
      const a = S[lo], b = S[hi], t = (s - a.s) / Math.max(1e-6, b.s - a.s);
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    floorAt(x, y) { const s = this.map.sectors[this.q.sectorAt(x, y)]; return s ? s.floor : this.cam ? this.cam.z - EYE : 0; }
    ceilAt(x, y) { const s = this.map.sectors[this.q.sectorAt(x, y)]; return s ? s.ceil : 1e9; }
    /** Advance by dt seconds; returns a camera {x,y,z,yaw,pitch} in Doom map space. */
    update(dt) {
      if (this.done) return this.cam;
      if (this.length < 300) { // sealed start room (lift / remote door): slow look-around instead
        this.cam.yaw += dt * 0.35; this.s = Math.min(this.length, this.s + dt); return this.cam;
      }
      this.s += this.speed * dt;
      if (this.s >= this.length) { if (this.loop) this.s = 0; else { this.s = this.length; this.done = true; } }
      const p = this.at(this.s), ahead = this.at(Math.min(this.length, this.s + 160));
      const c = this.cam, k = 1 - Math.exp(-dt * 2.2);
      const tz = Math.min(this.floorAt(p.x, p.y) + EYE, this.ceilAt(p.x, p.y) - 6);
      c.x = p.x; c.y = p.y; c.z += (tz - c.z) * (1 - Math.exp(-dt * 4));
      if (Math.hypot(ahead.x - p.x, ahead.y - p.y) > 4) {
        let ty = Math.atan2(ahead.y - p.y, ahead.x - p.x), d = ty - c.yaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        c.yaw += d * k;
        const az = this.floorAt(ahead.x, ahead.y) + EYE;
        const tp = Math.max(-0.35, Math.min(0.35, Math.atan2(az - c.z, 160) * 0.6));
        c.pitch += (tp - c.pitch) * k;
      }
      return c;
    }
    /** Evenly spaced viewpoints along the route (used by the automatic gallery). */
    viewpoints(n) {
      const out = [];
      for (let i = 0; i < n; i++) {
        const s = (this.length * (i + 0.5)) / n, p = this.at(s), a = this.at(Math.min(this.length, s + 160));
        out.push({ x: p.x, y: p.y, z: Math.min(this.floorAt(p.x, p.y) + EYE, this.ceilAt(p.x, p.y) - 6), yaw: Math.atan2(a.y - p.y, a.x - p.x), pitch: 0 });
      }
      return out;
    }
  }

  RSV.planTour = planTour; RSV.portalGraph = portalGraph; RSV.Tour = Tour;
  if (typeof module !== 'undefined') module.exports = RSV;
})();
