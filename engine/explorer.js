/* Retro Source Vault — explorer state provider.
 * This is NOT the game engine. It supplies a camera to the renderer so maps can be inspected
 * with the original and enhanced renderers. It uses vanilla Doom movement constants
 * (35 Hz tics, thrust 25/50 * 2048, friction 0xE800, radius 16, height 56, step 24, view height 41)
 * and the ORIGINAL map lines for collision. It never modifies map data.
 */
(function () {
  'use strict';
  const RSV = (globalThis.RSV = globalThis.RSV || {});
  const FRICTION = 0xe800 / 0x10000;
  const RADIUS = 16, HEIGHT = 56, MAXSTEP = 24, VIEWHEIGHT = 41;

  class Explorer {
    constructor(map, query) {
      this.map = map; this.q = query;
      this.noclip = false;
      this.spawn();
    }
    spawn() {
      const start = this.map.things.find((t) => t.type === 1) || this.map.things[0] || { x: 0, y: 0, angle: 90 };
      this.x = start.x; this.y = start.y;
      this.yaw = (start.angle * Math.PI) / 180; this.pitch = 0;
      const s = this.sector();
      this.z = s ? s.floor : 0; this.floorZ = this.z;
      this.momx = 0; this.momy = 0; this.momz = 0;
      this.viewOffset = VIEWHEIGHT;
      this.prev = this.snapshot();
      this.spawnPoint = { x: this.x, y: this.y, angle: start.angle };
    }
    sector(x = this.x, y = this.y) { const i = this.q.sectorAt(x, y); return this.map.sectors[i] || null; }
    snapshot() { return { x: this.x, y: this.y, z: this.z + this.viewOffset, yaw: this.yaw, pitch: this.pitch }; }

    /** Collision test against ORIGINAL linedefs (same rules as P_CheckPosition for lines). */
    tryMove(nx, ny) {
      const m = this.map, q = this.q;
      const s = this.sector(nx, ny);
      if (!s) return false;
      let floorMax = s.floor, ceilMin = s.ceil, ok = true;
      q.linesNear(nx - RADIUS, ny - RADIUS, nx + RADIUS, ny + RADIUS, (li) => {
        const ln = m.lines[li];
        const x1 = m.vx[ln.v1], y1 = m.vy[ln.v1], x2 = m.vx[ln.v2], y2 = m.vy[ln.v2];
        // Doom uses the bounding box vs line; a box test keeps behaviour close to vanilla
        if (Math.max(x1, x2) < nx - RADIUS || Math.min(x1, x2) > nx + RADIUS || Math.max(y1, y2) < ny - RADIUS || Math.min(y1, y2) > ny + RADIUS) return true;
        const dx = x2 - x1, dy = y2 - y1;
        const c = [[nx - RADIUS, ny - RADIUS], [nx + RADIUS, ny - RADIUS], [nx - RADIUS, ny + RADIUS], [nx + RADIUS, ny + RADIUS]]
          .map(([px, py]) => dx * (py - y1) - dy * (px - x1) > 0);
        if (c.every((v) => v) || c.every((v) => !v)) return true;
        const ls = q.lineSector[li];
        if (ls.front < 0 || ls.back < 0) { ok = false; return false; }
        if (ln.flags & 1) { ok = false; return false; } // ML_BLOCKING
        const f = m.sectors[ls.front], b = m.sectors[ls.back];
        const top = Math.min(f.ceil, b.ceil), bot = Math.max(f.floor, b.floor);
        if (top < ceilMin) ceilMin = top;
        if (bot > floorMax) floorMax = bot;
        return true;
      });
      if (!ok) return false;
      if (ceilMin - floorMax < HEIGHT) return false;
      if (ceilMin - this.z < HEIGHT) return false;
      if (floorMax - this.z > MAXSTEP) return false;
      this.x = nx; this.y = ny; this.floorZ = floorMax;
      return true;
    }

    /** One 35 Hz tic. input: {forward, strafe, run, up, turn, look} */
    tic(inp) {
      this.prev = this.snapshot();
      this.yaw += inp.turn; this.pitch = Math.max(-1.2, Math.min(1.2, this.pitch + inp.look));
      const fm = inp.forward * (inp.run ? 50 : 25), sm = inp.strafe * (inp.run ? 40 : 24);
      const ca = Math.cos(this.yaw), sa = Math.sin(this.yaw);
      if (this.noclip) {
        const sp = inp.run ? 24 : 12;
        this.x += (ca * inp.forward + sa * inp.strafe) * sp;
        this.y += (sa * inp.forward - ca * inp.strafe) * sp;
        this.z += inp.up * sp;
        this.momx = this.momy = this.momz = 0;
        this.viewOffset = VIEWHEIGHT;
        return;
      }
      const onGround = this.z <= this.floorZ + 0.01;
      const thrust = onGround ? 2048 / 65536 : 0;
      this.momx += (ca * fm + sa * sm) * thrust;
      this.momy += (sa * fm - ca * sm) * thrust;
      const sp = Math.hypot(this.momx, this.momy);
      if (sp > 30) { this.momx *= 30 / sp; this.momy *= 30 / sp; }
      // sub-stepped move with axis slide (like P_SlideMove's fallback)
      const steps = Math.max(1, Math.ceil(Math.hypot(this.momx, this.momy) / 8));
      const sx = this.momx / steps, sy = this.momy / steps;
      for (let i = 0; i < steps; i++) {
        if (this.tryMove(this.x + sx, this.y + sy)) continue;
        if (this.tryMove(this.x + sx, this.y)) { this.momy = 0; continue; }
        if (this.tryMove(this.x, this.y + sy)) { this.momx = 0; continue; }
        this.momx = this.momy = 0; break;
      }
      // recompute floor at rest position
      this.tryMove(this.x, this.y);
      if (onGround) {
        this.momx *= FRICTION; this.momy *= FRICTION;
        if (Math.abs(this.momx) < 0.0625 && Math.abs(this.momy) < 0.0625 && !fm && !sm) { this.momx = 0; this.momy = 0; }
      }
      // vertical: step-up snaps (view smoothed), falls use gravity 1 unit/tic²
      if (this.z < this.floorZ) {
        this.viewOffset -= this.floorZ - this.z;
        this.z = this.floorZ;
        this.momz = 0;
      } else if (this.z > this.floorZ) {
        this.momz -= this.momz === 0 ? 2 : 1;
        this.z += this.momz;
        if (this.z <= this.floorZ) { if (this.momz < -8) this.viewOffset -= Math.min(8, -this.momz / 2); this.z = this.floorZ; this.momz = 0; }
      }
      this.viewOffset += (VIEWHEIGHT - this.viewOffset) * 0.25;
      if (Math.abs(VIEWHEIGHT - this.viewOffset) < 0.1) this.viewOffset = VIEWHEIGHT;
      const s = this.sector();
      if (s && this.z + this.viewOffset > s.ceil - 4) this.viewOffset = Math.max(4, s.ceil - 4 - this.z);
    }

    camera(alpha) {
      const a = this.prev, b = this.snapshot();
      const L = (p, q) => p + (q - p) * alpha;
      return { x: L(a.x, b.x), y: L(a.y, b.y), z: L(a.z, b.z), yaw: L(a.yaw, b.yaw), pitch: L(a.pitch, b.pitch) };
    }
  }

  RSV.Explorer = Explorer;
  RSV.PLAYER = { RADIUS, HEIGHT, MAXSTEP, VIEWHEIGHT, FRICTION };
  if (typeof module !== 'undefined') module.exports = RSV;
})();
