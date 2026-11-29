/* Retro Source Vault — 2.5D lightmap baker (render-only).
 * Places institutional light fixtures, sky light and hazard glow derived from the ORIGINAL sector lighting,
 * then bakes a 2D lightmap with line-of-sight shadows against solid walls / closed doors.
 * RGB = direct light (linear HDR), A = smoothed original sector light (0..1).
 */
(function () {
  'use strict';
  const RSV = (globalThis.RSV = globalThis.RSV || {});

  function segIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
    const rX = bx - ax, rY = by - ay, sX = dx - cx, sY = dy - cy;
    const den = rX * sY - rY * sX;
    if (Math.abs(den) < 1e-9) return false;
    const t = ((cx - ax) * sY - (cy - ay) * sX) / den;
    const u = ((cx - ax) * rY - (cy - ay) * rX) / den;
    return t > 0.001 && t < 0.999 && u >= 0 && u <= 1;
  }

  function placeLights(map, geo, materials) {
    const q = geo.query;
    const lights = [];
    const panels = [];
    const isEmissiveFlat = (pic) => { const m = materials('F:' + pic); return m && m.mat === RSV.MAT.EMISSIVE; };
    map.sectors.forEach((sec, si) => {
      const polys = geo.sectorPolys[si];
      if (!polys.length) return;
      let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity, area = 0, cx = 0, cy = 0;
      for (const p of polys) for (const v of p) { minx = Math.min(minx, v[0]); miny = Math.min(miny, v[1]); maxx = Math.max(maxx, v[0]); maxy = Math.max(maxy, v[1]); }
      for (const p of polys) {
        let a = 0, x = 0, y = 0;
        for (let i = 0; i < p.length; i++) { const u = p[i], w = p[(i + 1) % p.length]; const c = u[0] * w[1] - w[0] * u[1]; a += c; x += (u[0] + w[0]) * c; y += (u[1] + w[1]) * c; }
        if (Math.abs(a) > 1e-6) { area += a / 2; cx += x / 6; cy += y / 6; }
      }
      if (Math.abs(area) < 1) return;
      cx /= area; cy /= area; area = Math.abs(area);
      const height = sec.ceil - sec.floor;
      if (height <= 0) return; // closed door/lift: no fixtures
      const sky = RSV.isSkyPic(sec.ceilPic);
      const fm = materials('F:' + sec.floorPic);
      const L = sec.light;
      const grid = (spacing, fn) => {
        const nx = Math.max(1, Math.round((maxx - minx) / spacing)), ny = Math.max(1, Math.round((maxy - miny) / spacing));
        let placed = 0;
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
          const x = minx + (i + 0.5) * (maxx - minx) / nx, y = miny + (j + 0.5) * (maxy - miny) / ny;
          if (q.sectorAt(x, y) === si) { fn(x, y); placed++; }
        }
        if (!placed && q.sectorAt(cx, cy) === si) fn(cx, cy);
      };
      if (fm && fm.mat === RSV.MAT.LIQUID && fm.hazard) {
        const col = fm.liquid === 3 ? [1.0, 0.42, 0.12] : fm.liquid === 2 ? [0.35, 0.9, 0.3] : [0.6, 0.08, 0.06];
        const k = fm.liquid === 3 ? 1.4 : 0.7;
        grid(128, (x, y) => lights.push({ x, y, z: sec.floor + 8, r: 200, c: col.map((v) => v * k), sector: si, kind: 'hazard' }));
      }
      if (sky) {
        const k = 0.14 * Math.pow(Math.max(L, 64) / 255, 1.4);
        grid(112, (x, y) => lights.push({ x, y, z: sec.ceil, r: 240, c: [0.86 * k, 0.92 * k, 1.0 * k], sector: si, kind: 'sky' }));
        return;
      }
      const emissiveCeil = isEmissiveFlat(sec.ceilPic);
      if (L < 144 && !emissiveCeil) return;
      const k = Math.pow(Math.max(0, (L - 96) / 159), 1.6) * (emissiveCeil ? 1.25 : 1.0) * 1.1;
      if (k <= 0.02) return;
      const spacing = area > 512 * 512 ? 192 : 144;
      const longX = (maxx - minx) >= (maxy - miny);
      grid(spacing, (x, y) => {
        const tint = 0.96 + ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) * 0.04;
        lights.push({ x, y, z: sec.ceil - 2, r: Math.min(360, 180 + height * 0.9), c: [0.93 * k * tint, 1.0 * k, 0.95 * k], sector: si, kind: 'fixture' });
        if (!emissiveCeil && height >= 40) panels.push({ x, y, z: sec.ceil - 0.6, sector: si, longX, intensity: k });
      });
    });
    // keep the bake bounded
    if (lights.length > 2400) { lights.sort((a, b) => (b.c[0] + b.c[1]) - (a.c[0] + a.c[1])); lights.length = 2400; }
    return { lights, panels };
  }

  function bake(map, geo, materials, opts = {}) {
    const t0 = (typeof performance !== 'undefined' ? performance : Date).now();
    const q = geo.query;
    const { lights, panels } = placeLights(map, geo, materials);
    let cell = opts.cell || 16;
    const { minx, miny, maxx, maxy } = q.bbox;
    const maxDim = opts.maxDim || 1024;
    while ((maxx - minx) / cell > maxDim || (maxy - miny) / cell > maxDim) cell *= 2;
    const ox = Math.floor(minx / cell) * cell - cell * 4, oy = Math.floor(miny / cell) * cell - cell * 4;
    const W = Math.ceil((maxx - ox) / cell) + 5, H = Math.ceil((maxy - oy) / cell) + 5;
    const rgb = new Float32Array(W * H * 3), amb = new Float32Array(W * H);
    const secAt = new Int32Array(W * H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const x = ox + (i + 0.5) * cell, y = oy + (j + 0.5) * cell;
      const s = q.sectorAt(x, y);
      secAt[j * W + i] = s;
      amb[j * W + i] = s >= 0 && s < map.sectors.length ? Math.max(0, Math.min(255, map.sectors[s].light)) / 255 : 0;
    }
    // blocking lines for light
    const blocks = new Uint8Array(map.lines.length);
    map.lines.forEach((ln, i) => {
      const ls = q.lineSector[i];
      if (ls.front < 0 || ls.back < 0) { blocks[i] = 1; return; }
      const f = map.sectors[ls.front], b = map.sectors[ls.back];
      if (Math.min(f.ceil, b.ceil) - Math.max(f.floor, b.floor) <= 0) blocks[i] = 1;
    });
    const vx = map.vx, vy = map.vy, L = map.lines;
    const occluded = (ax, ay, bx, by) => {
      let hit = false;
      q.linesNear(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), (li) => {
        if (!blocks[li]) return true;
        const ln = L[li];
        if (segIntersect(ax, ay, bx, by, vx[ln.v1], vy[ln.v1], vx[ln.v2], vy[ln.v2])) { hit = true; return false; }
        return true;
      });
      return hit;
    };
    for (const lt of lights) {
      const ci = Math.floor((lt.x - ox) / cell), cj = Math.floor((lt.y - oy) / cell);
      const rr = Math.ceil(lt.r / cell);
      const sec = map.sectors[lt.sector];
      const hdiff = lt.kind === 'hazard' ? 24 : Math.max(24, (sec.ceil - sec.floor) * 0.55);
      for (let j = Math.max(0, cj - rr); j <= Math.min(H - 1, cj + rr); j++) {
        for (let i = Math.max(0, ci - rr); i <= Math.min(W - 1, ci + rr); i++) {
          const x = ox + (i + 0.5) * cell, y = oy + (j + 0.5) * cell;
          const d2 = (x - lt.x) * (x - lt.x) + (y - lt.y) * (y - lt.y);
          if (d2 > lt.r * lt.r) continue;
          const fall = Math.pow(1 - d2 / (lt.r * lt.r), 2);
          const d3 = d2 + hdiff * hdiff;
          let a = fall * (hdiff * hdiff * 1.4) / d3; // inverse-square-ish with a soft core
          if (a < 0.002) continue;
          if (occluded(lt.x, lt.y, x, y)) continue;
          const o = (j * W + i) * 3;
          rgb[o] += lt.c[0] * a; rgb[o + 1] += lt.c[1] * a; rgb[o + 2] += lt.c[2] * a;
        }
      }
    }
    // soft blur (separable 5-tap) on both channels → soft shadows / indirect feel
    const blur = (src, ch) => {
      const tmp = new Float32Array(src.length);
      const k = [0.06, 0.24, 0.4, 0.24, 0.06];
      for (let pass = 0; pass < 2; pass++) {
        const from = pass === 0 ? src : tmp, to = pass === 0 ? tmp : src;
        for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
          for (let c = 0; c < ch; c++) {
            let s = 0;
            for (let t = -2; t <= 2; t++) {
              const ii = pass === 0 ? Math.min(W - 1, Math.max(0, i + t)) : i;
              const jj = pass === 0 ? j : Math.min(H - 1, Math.max(0, j + t));
              s += from[(jj * W + ii) * ch + c] * k[t + 2];
            }
            to[(j * W + i) * ch + c] = s;
          }
        }
      }
    };
    // soft-clip accumulated light so overlapping fixtures never blow out
    for (let i = 0; i < rgb.length; i++) { const v = rgb[i]; rgb[i] = v / (1 + v / 2.2); }
    blur(rgb, 3);
    blur(amb, 1);
    const data = new Float32Array(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      data[i * 4] = rgb[i * 3]; data[i * 4 + 1] = rgb[i * 3 + 1]; data[i * 4 + 2] = rgb[i * 3 + 2]; data[i * 4 + 3] = amb[i];
    }
    const ms = (typeof performance !== 'undefined' ? performance : Date).now() - t0;
    return { W, H, ox, oy, cell, data, lights, panels, ms };
  }

  RSV.bakeLightmap = bake;
  RSV.placeLights = placeLights;
  if (typeof module !== 'undefined') module.exports = RSV;
})();
