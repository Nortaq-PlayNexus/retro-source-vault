/* Retro Source Vault — WebGL2 renderer: ORIGINAL pipeline + ENHANCED (pool-style) pipeline.
 * Strictly a presentation layer: it consumes read-only map data + a camera/thing state and never writes back.
 */
(function () {
  'use strict';
  const RSV = (globalThis.RSV = globalThis.RSV || {});
  const S = () => RSV.SHADERS;

  /* ---------------- tiny mat4 helpers (column-major) ---------------- */
  const M4 = {
    perspective(fovy, aspect, near, far) {
      const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
      return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
    },
    lookAt(e, c, up) {
      let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2];
      let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
      let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
      l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
      const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
      return new Float32Array([xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
        -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1]);
    },
    mul(a, b) {
      const o = new Float32Array(16);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
        let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k];
        o[i * 4 + j] = s;
      }
      return o;
    },
    invert(m) {
      const inv = new Float32Array(16);
      const a = m;
      inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
      inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
      inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
      inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
      inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
      inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
      inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
      inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
      inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
      inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
      inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
      inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
      inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
      inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
      inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
      inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
      let det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
      det = det ? 1 / det : 0;
      for (let i = 0; i < 16; i++) inv[i] *= det;
      return inv;
    },
  };
  RSV.M4 = M4;

  /* ---------------- sector light effects (visual reproduction of vanilla light specials) ---------------- */
  class LightAnimator {
    constructor(map) {
      this.map = map;
      const n = map.sectors.length;
      this.min = new Float32Array(n); this.base = new Float32Array(n); this.now = new Float32Array(n);
      const neigh = map.sectors.map(() => []);
      for (const ln of map.lines) {
        if (ln.front < 0 || ln.back < 0) continue;
        const a = map.sides[ln.front].sector, b = map.sides[ln.back].sector;
        if (a < n && b < n) { neigh[a].push(b); neigh[b].push(a); }
      }
      map.sectors.forEach((s, i) => {
        this.base[i] = s.light; this.now[i] = s.light;
        let mn = s.light;
        for (const j of neigh[i]) mn = Math.min(mn, map.sectors[j].light);
        this.min[i] = mn === s.light ? 0 : mn;
      });
      this.seed = map.sectors.map((_, i) => (i * 7919) % 64);
    }
    update(tic) {
      const m = this.map;
      for (let i = 0; i < m.sectors.length; i++) {
        const s = m.sectors[i], sp = s.special & 0x1f, mx = s.light, mn = this.min[i];
        let L = mx;
        const t = tic + this.seed[i];
        switch (sp) {
          case 1: L = ((t * 2654435761) >>> 0) % 64 < 8 ? mn : mx; break; // random blink
          case 2: case 4: L = (tic % 20) < 5 ? mx : mn; break; // fast strobe
          case 3: L = (tic % 40) < 5 ? mx : mn; break; // slow strobe
          case 12: L = (tic % 40) < 5 ? mx : mn; break;
          case 13: L = (tic % 20) < 5 ? mx : mn; break;
          case 8: { const ph = (tic * 8) % (2 * Math.max(1, mx - mn)); L = mn + (ph < mx - mn ? ph : 2 * (mx - mn) - ph); break; } // glow
          case 17: L = ((Math.floor(t / 4) * 2246822519) >>> 0) % 4 === 0 ? Math.max(mn, mx - 16) : mx; break; // flicker
          default: L = mx;
        }
        this.now[i] = L;
      }
    }
  }

  /* ---------------- renderer ---------------- */
  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: true, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
      if (!gl) throw new Error('WebGL2 is not available in this browser or on this GPU. Try a recent Chrome, Edge or Firefox with hardware acceleration enabled.');
      this.gl = gl;
      this.hdr = !!gl.getExtension('EXT_color_buffer_float');
      this.aniso = gl.getExtension('EXT_texture_filter_anisotropic');
      this.maxAniso = this.aniso ? gl.getParameter(this.aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1;
      this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      const sh = S();
      this.progOrig = this._program(sh.WORLD_VS, sh.ORIG_FS, 'original');
      this.progEnh = this._program(sh.WORLD_VS, sh.ENH_FS, 'enhanced');
      this.progShadow = this._program(sh.WORLD_VS, sh.SHADOW_FS, 'shadow');
      const fs = (src, n) => this._program(sh.FS_VS, src, n);
      this.pSSAO = fs(sh.SSAO_FS, 'ssao'); this.pBlur = fs(sh.BLUR4_FS, 'blur'); this.pSSR = fs(sh.SSR_FS, 'ssr');
      this.pComp = fs(sh.COMPOSITE_FS, 'composite'); this.pLum = fs(sh.LUM_FS, 'lum'); this.pAdapt = fs(sh.ADAPT_FS, 'adapt');
      this.pDown = fs(sh.DOWN_FS, 'down'); this.pUp = fs(sh.UP_FS, 'up'); this.pTone = fs(sh.TONEMAP_FS, 'tonemap'); this.pTAA = fs(sh.TAA_FS, 'taa'); this.pFinal = fs(sh.FINAL_FS, 'final');
      this.emptyVAO = gl.createVertexArray();
      this.targets = null;
      this.scene = null;
      this.stats = { draws: 0, tris: 0 };
      this.expReset = true;
      this.taaReset = true; this.frameNo = 0; this.prevVP = null; this.lastEye = null;
    }
    /** Discard temporal history (after teleports, map loads, captures). */
    resetHistory() { this.taaReset = true; this.expReset = true; }

    _program(vs, fs, name) {
      const gl = this.gl;
      const mk = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
          const log = gl.getShaderInfoLog(s);
          throw new Error(`Shader compile failed (${name}, ${type === gl.VERTEX_SHADER ? 'vertex' : 'fragment'}):\n${log}`);
        }
        return s;
      };
      const p = gl.createProgram();
      gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Program link failed (${name}): ${gl.getProgramInfoLog(p)}`);
      const u = {};
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name); }
      return { p, u, name };
    }

    _tex(w, h, internal, format, type, data, opts = {}) {
      const gl = this.gl;
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data || null);
      const wrap = opts.wrap || gl.CLAMP_TO_EDGE;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, opts.wrapT || wrap);
      const mag = opts.mag || gl.LINEAR, min = opts.min || mag;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mag);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
      if (opts.mips) gl.generateMipmap(gl.TEXTURE_2D);
      if (opts.aniso && this.aniso) gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(opts.aniso, this.maxAniso));
      t.w = w; t.h = h;
      return t;
    }

    _target(w, h, colors, depth) {
      const gl = this.gl;
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      const texs = colors.map((c, i) => {
        const t = this._tex(w, h, c.internal, c.format, c.type, null, { mag: c.filter || gl.LINEAR });
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
        return t;
      });
      let depthTex = null;
      if (depth === 'tex') {
        depthTex = this._tex(w, h, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null, { mag: gl.NEAREST });
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depthTex, 0);
      } else if (depth === 'rb') {
        const rb = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
      }
      gl.drawBuffers(colors.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
      const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if (st !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Framebuffer incomplete: 0x' + st.toString(16));
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { fb, texs, depthTex, w, h };
    }

    _freeTargets() {
      const gl = this.gl;
      if (!this.targets) return;
      for (const t of Object.values(this.targets)) {
        if (Array.isArray(t)) { t.forEach((x) => { if (x && x.fb) { x.texs.forEach((y) => gl.deleteTexture(y)); gl.deleteFramebuffer(x.fb); } }); continue; }
        if (!t || !t.fb) continue;
        t.texs.forEach((x) => gl.deleteTexture(x));
        if (t.depthTex) gl.deleteTexture(t.depthTex);
        gl.deleteFramebuffer(t.fb);
      }
      this.targets = null;
    }

    ensureTargets(w, h, ssrScale) {
      const key = `${w}x${h}x${ssrScale}`;
      if (this.targets && this.targets.key === key) return;
      this._freeTargets();
      const gl = this.gl;
      const F = this.hdr ? { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT } : { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
      const B = { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
      const h2 = (v, d) => Math.max(1, Math.floor(v / d));
      const T = {};
      T.key = key;
      T.scene = this._target(w, h, [F, F, B], 'tex');
      T.ao = this._target(h2(w, 2), h2(h, 2), [B]);
      T.aoBlur = this._target(h2(w, 2), h2(h, 2), [B]);
      T.ssr = this._target(h2(w, ssrScale), h2(h, ssrScale), [F]);
      T.ssrBlur = this._target(h2(w, ssrScale), h2(h, ssrScale), [F]);
      T.comp = this._target(w, h, [F]);
      T.ldr = this._target(w, h, [B]);
      T.orig = this._target(w, h, [B], 'rb');
      T.bloom = [2, 4, 8, 16].map((d) => this._target(h2(w, d), h2(h, d), [F]));
      if (this.hdr) {
        T.lum = this._target(64, 64, [{ internal: gl.R16F, format: gl.RED, type: gl.HALF_FLOAT }]);
        gl.bindTexture(gl.TEXTURE_2D, T.lum.texs[0]);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        T.exp = [this._target(1, 1, [F], null), this._target(1, 1, [F], null)];
      }
      T.expIdx = 0;
      T.hist = [this._target(w, h, [F]), this._target(w, h, [F])];
      T.histIdx = 0;
      this.targets = T;
      this.expReset = true; this.taaReset = true;
    }

    /* ---------------- scene upload ---------------- */
    setScene(sc) {
      this.disposeScene();
      const gl = this.gl;
      const { assets, map, geo, bake, materials, animations, skyName, textureQuality } = sc;
      this.scene = { map, geo, bake, materials, animations, assets, tex: new Map(), keys: [] };
      const scn = this.scene;
      // world buffer: solid + masked + sky + panels
      const panels = this._panelGeometry(bake.panels, map);
      const parts = [geo.solid, geo.masked, geo.sky, panels];
      let total = 0; parts.forEach((p) => (total += p.data.length));
      const all = new Float32Array(total);
      let off = 0;
      const ranges = parts.map((p) => {
        all.set(p.data, off);
        const base = off / RSV.STRIDE;
        off += p.data.length;
        return p.ranges.map((r) => ({ key: r.key, first: r.first + base, count: r.count }));
      });
      [scn.solidRanges, scn.maskedRanges, scn.skyRanges, scn.panelRanges] = ranges;
      scn.triCount = total / RSV.STRIDE / 3;
      scn.vao = this._vao(all, gl.STATIC_DRAW);
      scn.vbo = scn.vao.vbo;
      // dynamic sprite buffer
      scn.spriteVao = this._vao(new Float32Array(RSV.STRIDE * 6 * 64), gl.DYNAMIC_DRAW);
      // textures for every referenced material key (+animation frames)
      const keys = new Set();
      for (const r of [...scn.solidRanges, ...scn.maskedRanges]) {
        keys.add(r.key);
        const an = animations.get(r.key);
        if (an) an.forEach((k) => keys.add(k));
      }
      const aniso = textureQuality >= 2 ? 16 : textureQuality === 1 ? 4 : 1;
      for (const key of keys) this._uploadMaterialTexture(key, aniso);
      // sky
      const skyImg = assets.texture(skyName) || assets.texture('SKY1');
      if (skyImg) {
        scn.skyIdx = this._tex(skyImg.w, skyImg.h, gl.RG8, gl.RG, gl.UNSIGNED_BYTE, assets.toIndexRG(skyImg), { mag: gl.NEAREST, wrap: gl.REPEAT, wrapT: gl.CLAMP_TO_EDGE });
        scn.skyRGB = this._tex(skyImg.w, skyImg.h, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, assets.toRGBA(skyImg), { wrap: gl.REPEAT, wrapT: gl.CLAMP_TO_EDGE });
        scn.skySize = [skyImg.w, skyImg.h];
      } else {
        scn.skyIdx = this._tex(1, 1, gl.RG8, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array([0, 255]), { mag: gl.NEAREST });
        scn.skyRGB = this._tex(1, 1, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 140, 150, 255]));
        scn.skySize = [1, 1];
      }
      // palette ⨯ colormap
      const cm = new Uint8Array(256 * 34 * 4);
      for (let r = 0; r < 34; r++) for (let i = 0; i < 256; i++) {
        const pi = assets.colormap[r * 256 + i] * 3, o = (r * 256 + i) * 4;
        cm[o] = assets.palette[pi]; cm[o + 1] = assets.palette[pi + 1]; cm[o + 2] = assets.palette[pi + 2]; cm[o + 3] = 255;
      }
      scn.cmap = this._tex(256, 34, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, cm, { mag: gl.NEAREST });
      // lightmap
      scn.lm = this._tex(bake.W, bake.H, gl.RGBA16F, gl.RGBA, gl.FLOAT, bake.data, { mag: gl.LINEAR });
      scn.lmParams = [bake.ox, bake.oy, 1 / (bake.W * bake.cell), 1 / (bake.H * bake.cell)];
      // sector data
      const ns = map.sectors.length, rows = Math.ceil(ns / 1024) * 2;
      scn.secData = new Float32Array(1024 * rows * 4);
      scn.secRows = rows;
      map.sectors.forEach((s, i) => {
        const x = i % 1024, y = Math.floor(i / 1024) * 2;
        const o0 = (y * 1024 + x) * 4, o1 = ((y + 1) * 1024 + x) * 4;
        const fm = materials('F:' + s.floorPic);
        scn.secData[o0] = s.floor; scn.secData[o0 + 1] = s.ceil; scn.secData[o0 + 2] = s.light; scn.secData[o0 + 3] = 0;
        scn.secData[o1] = Math.max(1, s.light); scn.secData[o1 + 1] = fm && fm.mat === RSV.MAT.LIQUID ? fm.liquid : 0;
      });
      scn.secTex = this._tex(1024, rows, gl.RGBA32F, gl.RGBA, gl.FLOAT, scn.secData, { mag: gl.NEAREST });
      scn.lights = new LightAnimator(map);
      // sprites
      this._buildSpriteAtlas(sc.things || []);
      this.expReset = true; this.taaReset = true;
    }

    _vao(data, usage) {
      const gl = this.gl;
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, data, usage);
      const st = RSV.STRIDE * 4;
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, st, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, st, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, st, 20);
      gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, st, 32);
      gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 1, gl.FLOAT, false, st, 36);
      gl.bindVertexArray(null);
      vao.vbo = vbo; vao.capacity = data.length;
      return vao;
    }

    _panelGeometry(panels) {
      const d = [];
      for (const p of panels) {
        const hw = p.longX ? 28 : 7, hh = p.longX ? 7 : 28;
        const x0 = p.x - hw, x1 = p.x + hw, y0 = p.y - hh, y1 = p.y + hh, z = p.z;
        const v = (x, y, u, w) => d.push(x, z, -y, u, w, 0, -1, 0, p.sector, RSV.KIND.PANEL);
        v(x0, y0, 0, 0); v(x1, y0, 1, 0); v(x1, y1, 1, 1); v(x0, y0, 0, 0); v(x1, y1, 1, 1); v(x0, y1, 0, 1);
      }
      return { data: new Float32Array(d), ranges: d.length ? [{ key: 'PANEL', first: 0, count: d.length / RSV.STRIDE }] : [] };
    }

    _uploadMaterialTexture(key, aniso) {
      const gl = this.gl, scn = this.scene, A = scn.assets;
      const isFlat = key.startsWith('F:');
      const name = key.slice(2);
      let img = isFlat ? A.flat(name) : A.texture(name);
      let missing = false;
      if (!img) { // checker for missing textures (as source ports do)
        missing = true;
        const w = 64, h = 64, idx = new Uint8Array(w * h), alpha = new Uint8Array(w * h).fill(255);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) idx[y * w + x] = ((x >> 3) ^ (y >> 3)) & 1 ? 251 : 0;
        img = { w, h, idx, alpha };
      }
      const rgba = A.toRGBA(img);
      const t = {
        idx: this._tex(img.w, img.h, gl.RG8, gl.RG, gl.UNSIGNED_BYTE, A.toIndexRG(img), { mag: gl.NEAREST, wrap: gl.REPEAT }),
        rgb: this._tex(img.w, img.h, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, rgba, { wrap: gl.REPEAT, mag: gl.LINEAR, min: aniso > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR_MIPMAP_NEAREST, mips: true, aniso }),
        w: img.w, h: img.h, missing,
      };
      scn.tex.set(key, t);
    }

    _buildSpriteAtlas(things) {
      const gl = this.gl, scn = this.scene, A = scn.assets;
      const lumps = new Map();
      scn.things = [];
      const rotCache = new Map();
      for (const th of things) {
        const def = RSV.THING_SPRITES[th.type];
        if (!def) continue;
        const ck = def[0] + def[1];
        if (!rotCache.has(ck)) rotCache.set(ck, RSV.spriteRotations(A, def[0], def[1]));
        const rots = rotCache.get(ck);
        if (!rots) continue;
        for (const r of rots) if (!lumps.has(r.lump)) lumps.set(r.lump, null);
        scn.things.push({ ...th, rawFlags: th.flags, def, rots, flags: def[2] });
      }
      // decode + shelf pack
      const items = [];
      for (const name of lumps.keys()) { const p = A.sprite(name); if (p) { items.push({ name, p }); } }
      items.sort((a, b) => b.p.h - a.p.h);
      const W = 2048, pad = 3;
      let x = pad, y = pad, rowH = 0;
      for (const it of items) {
        if (x + it.p.w + pad > W) { x = pad; y += rowH + pad; rowH = 0; }
        it.x = x; it.y = y; x += it.p.w + pad; rowH = Math.max(rowH, it.p.h);
      }
      let H = 64; while (H < y + rowH + pad) H *= 2;
      H = Math.min(H, this.maxTex);
      const rgba = new Uint8Array(W * H * 4), rg = new Uint8Array(W * H * 2);
      const pal = A.palette;
      const info = new Map();
      for (const it of items) {
        const { p } = it;
        if (it.y + p.h > H) continue;
        for (let yy = 0; yy < p.h; yy++) for (let xx = 0; xx < p.w; xx++) {
          const si = yy * p.w + xx; if (!p.alpha[si]) continue;
          const di = (it.y + yy) * W + it.x + xx, ci = p.idx[si] * 3;
          rgba[di * 4] = pal[ci]; rgba[di * 4 + 1] = pal[ci + 1]; rgba[di * 4 + 2] = pal[ci + 2]; rgba[di * 4 + 3] = 255;
          rg[di * 2] = p.idx[si]; rg[di * 2 + 1] = 255;
        }
        info.set(it.name, { u0: it.x / W, v0: it.y / H, u1: (it.x + p.w) / W, v1: (it.y + p.h) / H, w: p.w, h: p.h, lo: p.lo, to: p.to });
      }
      // edge-extend colour into transparent texels so linear filtering does not produce dark halos
      for (let pass = 0; pass < 2; pass++) {
        for (let yy = 1; yy < H - 1; yy++) for (let xx = 1; xx < W - 1; xx++) {
          const i = yy * W + xx; if (rgba[i * 4 + 3]) continue;
          for (const o of [1, -1, W, -W]) { const j = i + o; if (rgba[j * 4 + 3] || rgba[j * 4] || rgba[j * 4 + 1]) { rgba[i * 4] = rgba[j * 4]; rgba[i * 4 + 1] = rgba[j * 4 + 1]; rgba[i * 4 + 2] = rgba[j * 4 + 2]; break; } }
        }
      }
      scn.atlas = {
        rgb: this._tex(W, H, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, rgba, { mag: gl.LINEAR, min: gl.LINEAR_MIPMAP_LINEAR, mips: true }),
        idx: this._tex(W, H, gl.RG8, gl.RG, gl.UNSIGNED_BYTE, rg, { mag: gl.NEAREST }),
        W, H, info,
      };
      const q = scn.geo.query;
      for (const t of scn.things) {
        const s = q.sectorAt(t.x, t.y);
        t.sector = s;
        const sec = scn.map.sectors[s] || { floor: 0, ceil: 128 };
        const r0 = info.get(t.rots[0].lump);
        if (t.flags.includes('h') && r0) t.z0 = sec.ceil - r0.h; else t.z0 = sec.floor + (t.z || 0);
      }
    }

    disposeScene() {
      const gl = this.gl, scn = this.scene;
      if (!scn) return;
      for (const t of scn.tex.values()) { gl.deleteTexture(t.idx); gl.deleteTexture(t.rgb); }
      for (const t of [scn.skyIdx, scn.skyRGB, scn.cmap, scn.lm, scn.secTex, scn.atlas && scn.atlas.rgb, scn.atlas && scn.atlas.idx]) if (t) gl.deleteTexture(t);
      for (const v of [scn.vao, scn.spriteVao]) if (v) { gl.deleteBuffer(v.vbo); gl.deleteVertexArray(v); }
      this.scene = null;
    }

    /* ---------------- per-frame sprite geometry ---------------- */
    _spriteGeometry(cam, enhanced) {
      const scn = this.scene, info = scn.atlas.info;
      const d = [], sh = [];
      const rx = Math.sin(cam.yaw), ry = -Math.cos(cam.yaw); // view-right in doom space
      const nx = -Math.cos(cam.yaw), ny = -Math.sin(cam.yaw); // facing the camera
      const skillBit = cam.skill <= 2 ? 1 : cam.skill === 3 ? 2 : 4;
      for (const t of scn.things) {
        if ((t.rawFlags & 16) && !cam.showMulti) continue;
        if (!(t.rawFlags & skillBit) && (t.rawFlags & 7)) continue;
        let rot = 0;
        if (t.flags.includes('m')) {
          const ang = Math.atan2(t.y - cam.y, t.x - cam.x) * 180 / Math.PI;
          rot = Math.floor((((ang - t.angle + 202.5) % 360) + 360) % 360 / 45) & 7;
        }
        const r = t.rots[rot];
        const s = info.get(r.lump);
        if (!s) continue;
        const left = -s.lo, right = s.w - s.lo;
        const top = t.z0 + s.to, bot = top - s.h;
        const ax = t.x + rx * left, ay = t.y + ry * left, bx = t.x + rx * right, by = t.y + ry * right;
        const u0 = r.flip ? s.u1 : s.u0, u1 = r.flip ? s.u0 : s.u1;
        const kind = t.flags.includes('f') ? 9 : t.flags.includes('b') ? 8 : 5;
        const v = (x, y, z, u, w) => d.push(x, z, -y, u, w, nx, 0, -ny, t.sector, kind);
        v(ax, ay, top, u0, s.v0); v(ax, ay, bot, u0, s.v1); v(bx, by, bot, u1, s.v1);
        v(ax, ay, top, u0, s.v0); v(bx, by, bot, u1, s.v1); v(bx, by, top, u1, s.v0);
        if (enhanced && !t.flags.includes('h') && s.h > 8) {
          const rr = Math.max(10, Math.min(48, s.w * 0.45));
          const z = (scn.map.sectors[t.sector] || { floor: 0 }).floor + 0.4;
          const w = (x, y, u, q) => sh.push(x, z, -y, u, q, 0, 1, 0, t.sector, RSV.KIND.SHADOW);
          w(t.x - rr, t.y - rr, -1, -1); w(t.x + rr, t.y - rr, 1, -1); w(t.x + rr, t.y + rr, 1, 1);
          w(t.x - rr, t.y - rr, -1, -1); w(t.x + rr, t.y + rr, 1, 1); w(t.x - rr, t.y + rr, -1, 1);
        }
      }
      return { sprites: new Float32Array(d), shadows: new Float32Array(sh) };
    }

    _uploadDynamic(data) {
      const gl = this.gl, vao = this.scene.spriteVao;
      gl.bindBuffer(gl.ARRAY_BUFFER, vao.vbo);
      if (data.length > vao.capacity) { vao.capacity = data.length * 2; gl.bufferData(gl.ARRAY_BUFFER, vao.capacity * 4, gl.DYNAMIC_DRAW); }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    }

    /* ---------------- frame ---------------- */
    render(cam, time, dt, st) {
      const gl = this.gl, scn = this.scene;
      if (!scn) return;
      const cw = this.canvas.width, ch = this.canvas.height;
      let w = Math.max(16, Math.round(cw * st.resScale)), h = Math.max(16, Math.round(ch * st.resScale));
      const cap = st.maxRes;
      if (w > cap[0] || h > cap[1]) { const k = Math.min(cap[0] / w, cap[1] / h); w = Math.round(w * k); h = Math.round(h * k); }
      const ssrScale = st.reflections >= 2 ? 1 : 2;
      this.ensureTargets(w, h, ssrScale);
      const T = this.targets;
      this.stats.draws = 0; this.stats.tris = 0; this.stats.internal = [w, h];

      // light specials + sector texture
      const tic = Math.floor(time * 35);
      scn.lights.update(tic);
      for (let i = 0; i < scn.map.sectors.length; i++) {
        const x = i % 1024, y = Math.floor(i / 1024) * 2;
        scn.secData[(y * 1024 + x) * 4 + 2] = scn.lights.now[i];
      }
      gl.bindTexture(gl.TEXTURE_2D, scn.secTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, scn.secRows, gl.RGBA, gl.FLOAT, scn.secData);

      // camera
      const aspect = w / h;
      const vfov = 2 * Math.atan(Math.tan((st.fov * Math.PI / 180) / 2) * 0.75); // FOV defined at 4:3 like Doom (Hor+)
      const proj = M4.perspective(vfov, aspect, 2, 20000);
      const eye = [cam.x, cam.z, -cam.y];
      const cp = Math.cos(cam.pitch);
      const fwd = [Math.cos(cam.yaw) * cp, Math.sin(cam.pitch), -Math.sin(cam.yaw) * cp];
      const view = M4.lookAt(eye, [eye[0] + fwd[0], eye[1] + fwd[1], eye[2] + fwd[2]], [0, 1, 0]);
      const vp = M4.mul(proj, view);
      const fr = { proj, view, vp, eye, invProj: M4.invert(proj), invView: M4.invert(view), w, h, time, dt, st, tic };
      const spr = this._spriteGeometry(cam, st.mode !== 0);
      fr.sprites = spr;
      this.frameNo++;
      // temporal AA: sub-pixel Halton jitter on the enhanced projection only (the original stays pixel-exact)
      const taa = !!st.taa && st.mode !== 0;
      const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
      const ji = (this.frameNo % 16) + 1;
      const jx = taa ? (halton(ji, 2) - 0.5) : 0, jy = taa ? (halton(ji, 3) - 0.5) : 0;
      const projJ = proj.slice(); projJ[8] += (jx * 2) / w; projJ[9] += (jy * 2) / h;
      const vpJ = M4.mul(projJ, view);
      if (this.lastEye && Math.hypot(eye[0] - this.lastEye[0], eye[1] - this.lastEye[1], eye[2] - this.lastEye[2]) > 96) this.taaReset = true;
      this.lastEye = eye;
      const frE = { ...fr, proj: projJ, vp: vpJ, invProj: M4.invert(projJ), taa, jitterUV: [jx / w, jy / h], invVPJ: M4.invert(vpJ) };

      if (st.mode === 0 || st.mode === 2) this._renderOriginal(fr);
      if (st.mode === 1 || st.mode === 2) this._renderEnhanced(frE);
      let enhTex = T.ldr.texs[0];
      if ((st.mode === 1 || st.mode === 2) && taa) {
        const cur = T.hist[T.histIdx], prv = T.hist[1 - T.histIdx];
        gl.bindFramebuffer(gl.FRAMEBUFFER, cur.fb); gl.viewport(0, 0, w, h);
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
        const pt = this.pTAA; gl.useProgram(pt.p);
        this._bind(pt, 'uCur', 0, T.ldr.texs[0]); this._bind(pt, 'uHist', 1, prv.texs[0]); this._bind(pt, 'uDepth', 2, T.scene.depthTex);
        gl.uniformMatrix4fv(pt.u.uInvViewProj, false, frE.invVPJ); gl.uniformMatrix4fv(pt.u.uPrevViewProj, false, this.prevVP || vp);
        gl.uniform2fv(pt.u.uJitterUV, [0, 0]); gl.uniform1i(pt.u.uReset, this.taaReset || !this.prevVP ? 1 : 0);
        gl.uniform1f(pt.u.uFeedback, st.taaFeedback || 0.9);
        this._fs();
        enhTex = cur.texs[0];
        T.histIdx = 1 - T.histIdx;
        this.taaReset = false;
      } else this.taaReset = true;
      this.prevVP = vp;

      // final to canvas
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, cw, ch);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      const p = this.pFinal; gl.useProgram(p.p);
      this._bind(p, 'uEnh', 0, enhTex);
      this._bind(p, 'uOrig', 1, T.orig.texs[0]);
      gl.uniform1i(p.u.uMode, st.mode); gl.uniform1f(p.u.uSplit, st.split); gl.uniform2f(p.u.uRes, w, h);
      gl.uniform1i(p.u.uFXAA, st.fxaa ? 1 : 0); gl.uniform1f(p.u.uGrain, st.post ? st.grain : 0); gl.uniform1f(p.u.uCA, st.post ? st.ca : 0);
      gl.uniform1f(p.u.uTime, time); gl.uniform1f(p.u.uBrightness, st.brightness); gl.uniform1f(p.u.uContrast, st.contrast);
      gl.uniform1f(p.u.uGamma, st.gamma); gl.uniform1i(p.u.uCB, st.colorblind);
      gl.uniform1f(p.u.uSharpen, taa ? (st.sharpen == null ? 0.5 : st.sharpen) : 0);
      gl.bindTexture(gl.TEXTURE_2D, T.orig.texs[0]);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, st.mode === 0 ? gl.NEAREST : gl.LINEAR);
      this._fs();
    }

    _bind(p, name, unit, tex) {
      const gl = this.gl;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (p.u[name] !== undefined) gl.uniform1i(p.u[name], unit);
    }
    _fs() { const gl = this.gl; gl.bindVertexArray(this.emptyVAO); gl.drawArrays(gl.TRIANGLES, 0, 3); this.stats.draws++; }

    _texFor(key, tic) {
      const scn = this.scene;
      const an = scn.animations.get(key);
      if (an) { const k = an[(Math.floor(tic / 8) + an.indexOf(key)) % an.length]; const t = scn.tex.get(k); if (t) return t; }
      return scn.tex.get(key);
    }

    _drawRanges(p, ranges, fr, enhanced) {
      const gl = this.gl, scn = this.scene;
      for (const r of ranges) {
        const t = this._texFor(r.key, fr.tic);
        if (!t) continue;
        this._bind(p, enhanced ? 'uTex' : 'uIdx', 0, enhanced ? t.rgb : t.idx);
        gl.uniform2f(p.u.uTexSize, t.w, t.h);
        if (enhanced) this._matUniforms(p, scn.materials(r.key), fr.st);
        gl.drawArrays(gl.TRIANGLES, r.first, r.count);
        this.stats.draws++; this.stats.tris += r.count / 3;
      }
    }

    _matUniforms(p, m, st) {
      const gl = this.gl;
      m = m || { mat: 0, tint: [0.8, 0.8, 0.8], tile: [8, 8], keep: 0, emissive: 0, liquid: 0, rough: 0.2, avgLum: 0.2 };
      gl.uniform1i(p.u.uMatKind, m.mat);
      gl.uniform3fv(p.u.uTint, m.tint);
      gl.uniform2fv(p.u.uTile, m.tile);
      gl.uniform1f(p.u.uKeep, m.keep);
      gl.uniform1f(p.u.uEmissive, m.emissive);
      gl.uniform1i(p.u.uLiquid, m.liquid);
      gl.uniform1f(p.u.uRough, m.rough);
      gl.uniform1f(p.u.uAvgLum, m.avgLum);
    }

    _renderOriginal(fr) {
      const gl = this.gl, scn = this.scene, T = this.targets;
      gl.bindFramebuffer(gl.FRAMEBUFFER, T.orig.fb);
      gl.viewport(0, 0, fr.w, fr.h);
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.depthMask(true);
      const p = this.progOrig; gl.useProgram(p.p);
      gl.uniformMatrix4fv(p.u.uViewProj, false, fr.vp); gl.uniformMatrix4fv(p.u.uView, false, fr.view);
      gl.uniform3fv(p.u.uCamPos, fr.eye); gl.uniform1f(p.u.uTime, fr.time);
      this._bind(p, 'uCmap', 3, scn.cmap); this._bind(p, 'uSectors', 2, scn.secTex); this._bind(p, 'uSkyIdx', 4, scn.skyIdx);
      gl.uniform2fv(p.u.uSkySize, scn.skySize);
      gl.bindVertexArray(scn.vao);
      this._drawRanges(p, scn.solidRanges, fr, false);
      for (const r of scn.skyRanges) { gl.uniform2f(p.u.uTexSize, 1, 1); gl.drawArrays(gl.TRIANGLES, r.first, r.count); this.stats.draws++; }
      this._drawRanges(p, scn.maskedRanges, fr, false);
      if (fr.sprites.sprites.length) {
        this._uploadDynamic(fr.sprites.sprites);
        gl.bindVertexArray(scn.spriteVao);
        this._bind(p, 'uIdx', 0, scn.atlas.idx); gl.uniform2f(p.u.uTexSize, 1, 1);
        gl.drawArrays(gl.TRIANGLES, 0, fr.sprites.sprites.length / RSV.STRIDE); this.stats.draws++;
      }
    }

    _renderEnhanced(fr) {
      const gl = this.gl, scn = this.scene, T = this.targets, st = fr.st;
      const colorScale = this.hdr ? 1 : 0.25;
      // ---- scene MRT
      gl.bindFramebuffer(gl.FRAMEBUFFER, T.scene.fb);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
      gl.viewport(0, 0, fr.w, fr.h);
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.depthMask(true);
      let p = this.progEnh; gl.useProgram(p.p);
      gl.uniformMatrix4fv(p.u.uViewProj, false, fr.vp); gl.uniformMatrix4fv(p.u.uView, false, fr.view);
      gl.uniform3fv(p.u.uCamPos, fr.eye); gl.uniform1f(p.u.uTime, fr.time);
      gl.uniform1f(p.u.uStrength, st.strength); gl.uniform1f(p.u.uDetail, st.textureQuality === 0 ? 0.5 : 1.0);
      gl.uniform1f(p.u.uColorScale, colorScale); gl.uniform1f(p.u.uWet, st.wetness); gl.uniform1f(p.u.uCaustics, st.caustics ? 1 : 0);
      gl.uniform1f(p.u.uSpriteMinLight, st.spriteBoost ? 0.32 : 0.16);
      gl.uniform1i(p.u.uBake, 0); gl.uniform1f(p.u.uSpecAmt, st.specular == null ? 1 : st.specular);
      this._bind(p, 'uLM', 1, scn.lm); gl.uniform4fv(p.u.uLMParams, scn.lmParams);
      this._bind(p, 'uSectors', 2, scn.secTex);
      this._bind(p, 'uSkyTex', 4, scn.skyRGB); gl.uniform2fv(p.u.uSkySize, scn.skySize);
      gl.bindVertexArray(scn.vao);
      this._drawRanges(p, scn.solidRanges, fr, true);
      // fixture panels + sky (material uniforms reused)
      if (scn.panelRanges.length) {
        this._matUniforms(p, { mat: 6, tint: [1, 1, 1], tile: [1, 1], keep: 0, emissive: 3.4, liquid: 0, rough: 0.3, avgLum: 0.5 }, st);
        for (const r of scn.panelRanges) { gl.drawArrays(gl.TRIANGLES, r.first, r.count); this.stats.draws++; }
      }
      for (const r of scn.skyRanges) { gl.drawArrays(gl.TRIANGLES, r.first, r.count); this.stats.draws++; }
      this._drawRanges(p, scn.maskedRanges, fr, true);
      // blob contact shadows (colour attachment only, multiplicative)
      if (fr.sprites.shadows.length && st.shadows > 0) {
        gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.NONE, gl.NONE]);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ZERO, gl.SRC_COLOR); gl.depthMask(false);
        gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -2);
        const ps = this.progShadow; gl.useProgram(ps.p);
        gl.uniformMatrix4fv(ps.u.uViewProj, false, fr.vp); gl.uniformMatrix4fv(ps.u.uView, false, fr.view);
        gl.uniform1f(ps.u.uShadowStrength, st.shadows >= 2 ? 0.55 : 0.4);
        this._uploadDynamic(fr.sprites.shadows);
        gl.bindVertexArray(scn.spriteVao);
        gl.drawArrays(gl.TRIANGLES, 0, fr.sprites.shadows.length / RSV.STRIDE); this.stats.draws++;
        gl.disable(gl.POLYGON_OFFSET_FILL); gl.disable(gl.BLEND); gl.depthMask(true);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
        gl.useProgram(p.p);
      }
      if (fr.sprites.sprites.length) {
        this._uploadDynamic(fr.sprites.sprites);
        gl.bindVertexArray(scn.spriteVao);
        this._bind(p, 'uTex', 0, scn.atlas.rgb); gl.uniform2f(p.u.uTexSize, 1, 1); gl.uniform2f(p.u.uAtlasSize, scn.atlas.W, scn.atlas.H);
        gl.drawArrays(gl.TRIANGLES, 0, fr.sprites.sprites.length / RSV.STRIDE); this.stats.draws++;
      }
      gl.disable(gl.DEPTH_TEST);

      const color = T.scene.texs[0], normal = T.scene.texs[1], mat = T.scene.texs[2], depth = T.scene.depthTex;
      // ---- SSAO
      const aoOn = st.ao > 0;
      if (aoOn) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, T.ao.fb); gl.viewport(0, 0, T.ao.w, T.ao.h);
        p = this.pSSAO; gl.useProgram(p.p);
        this._bind(p, 'uDepth', 0, depth); this._bind(p, 'uNormal', 1, normal);
        gl.uniformMatrix4fv(p.u.uInvProj, false, fr.invProj); gl.uniformMatrix4fv(p.u.uProj, false, fr.proj);
        gl.uniform1f(p.u.uRadius, 22); gl.uniform1f(p.u.uAOStrength, st.ao >= 2 ? 1.25 : 0.9);
        gl.uniform1f(p.u.uNoise, fr.taa ? (this.frameNo % 16) * 7.77 : 0); gl.uniform1i(p.u.uAOSamples, st.ao >= 2 ? 20 : 12);
        this._fs();
        gl.bindFramebuffer(gl.FRAMEBUFFER, T.aoBlur.fb);
        p = this.pBlur; gl.useProgram(p.p);
        this._bind(p, 'uSrc', 0, T.ao.texs[0]); gl.uniform2f(p.u.uTexel, 1 / T.ao.w, 1 / T.ao.h);
        this._fs();
      }
      // ---- SSR
      const ssrOn = st.reflections > 0;
      if (ssrOn) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, T.ssr.fb); gl.viewport(0, 0, T.ssr.w, T.ssr.h);
        p = this.pSSR; gl.useProgram(p.p);
        this._bind(p, 'uDepth', 0, depth); this._bind(p, 'uNormal', 1, normal); this._bind(p, 'uMat', 2, mat); this._bind(p, 'uColor', 3, color);
        gl.uniformMatrix4fv(p.u.uInvProj, false, fr.invProj); gl.uniformMatrix4fv(p.u.uProj, false, fr.proj);
        gl.uniform1i(p.u.uSteps, st.reflections >= 2 ? 56 : 28); gl.uniform1f(p.u.uMaxDist, st.reflections >= 2 ? 2600 : 1400);
        gl.uniform1f(p.u.uNoise, fr.taa ? (this.frameNo % 16) * 3.31 : 0);
        this._fs();
        gl.bindFramebuffer(gl.FRAMEBUFFER, T.ssrBlur.fb);
        p = this.pBlur; gl.useProgram(p.p);
        this._bind(p, 'uSrc', 0, T.ssr.texs[0]); gl.uniform2f(p.u.uTexel, 1 / T.ssr.w, 1 / T.ssr.h);
        this._fs();
      }
      // ---- composite (AO, reflections, volumetric fog)
      gl.bindFramebuffer(gl.FRAMEBUFFER, T.comp.fb); gl.viewport(0, 0, fr.w, fr.h);
      p = this.pComp; gl.useProgram(p.p);
      this._bind(p, 'uColor', 0, color); this._bind(p, 'uNormal', 1, normal); this._bind(p, 'uMat', 2, mat); this._bind(p, 'uDepth', 3, depth);
      this._bind(p, 'uAO', 4, T.aoBlur.texs[0]); this._bind(p, 'uSSR', 5, T.ssrBlur.texs[0]); this._bind(p, 'uLM', 6, scn.lm);
      gl.uniformMatrix4fv(p.u.uInvProj, false, fr.invProj); gl.uniformMatrix4fv(p.u.uInvView, false, fr.invView);
      gl.uniform4fv(p.u.uLMParams, scn.lmParams); gl.uniform3fv(p.u.uCamPos, fr.eye);
      gl.uniform1i(p.u.uAOOn, aoOn ? 1 : 0); gl.uniform1i(p.u.uSSROn, ssrOn ? 1 : 0);
      const steps = [0, 8, 16, 32][st.fog] || 0;
      gl.uniform1i(p.u.uFogSteps, steps); gl.uniform1f(p.u.uFogDensity, st.fog ? 0.0003 * st.fogDensity : 0); gl.uniform1f(p.u.uFogMax, 2000);
      gl.uniform1f(p.u.uTime, fr.time); gl.uniform1f(p.u.uColorScale, colorScale);
      this._fs();
      // ---- auto exposure
      let expTex = null;
      if (this.hdr && T.lum) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, T.lum.fb); gl.viewport(0, 0, 64, 64);
        p = this.pLum; gl.useProgram(p.p); this._bind(p, 'uSrc', 0, T.comp.texs[0]); this._fs();
        gl.bindTexture(gl.TEXTURE_2D, T.lum.texs[0]); gl.generateMipmap(gl.TEXTURE_2D);
        const src = T.exp[T.expIdx], dst = T.exp[1 - T.expIdx];
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb); gl.viewport(0, 0, 1, 1);
        p = this.pAdapt; gl.useProgram(p.p);
        this._bind(p, 'uLum', 0, T.lum.texs[0]); this._bind(p, 'uPrev', 1, src.texs[0]);
        gl.uniform1f(p.u.uDt, Math.min(fr.dt, 0.1)); gl.uniform1f(p.u.uLumLod, 6.0);
        gl.uniform1f(p.u.uExpMin, 0.4); gl.uniform1f(p.u.uExpMax, 1.45); gl.uniform1f(p.u.uKey, 0.11);
        gl.uniform1i(p.u.uReset, this.expReset ? 1 : 0); this.expReset = false;
        this._fs();
        T.expIdx = 1 - T.expIdx;
        expTex = dst.texs[0];
      }
      // ---- bloom (subtle)
      const bloomOn = st.post && st.bloom > 0;
      if (bloomOn) {
        p = this.pDown; gl.useProgram(p.p);
        let src = T.comp.texs[0], sw = fr.w, shh = fr.h;
        T.bloom.forEach((b, i) => {
          gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb); gl.viewport(0, 0, b.w, b.h);
          this._bind(p, 'uSrc', 0, src); this._bind(p, 'uExposure', 1, expTex || T.ldr.texs[0]);
          gl.uniform2f(p.u.uTexel, 0.5 / sw, 0.5 / shh); gl.uniform1i(p.u.uPrefilter, i === 0 ? 1 : 0); gl.uniform1f(p.u.uThreshold, 1.4);
          this._fs();
          src = b.texs[0]; sw = b.w; shh = b.h;
        });
        p = this.pUp; gl.useProgram(p.p);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
        for (let i = T.bloom.length - 1; i > 0; i--) {
          const from = T.bloom[i], to = T.bloom[i - 1];
          gl.bindFramebuffer(gl.FRAMEBUFFER, to.fb); gl.viewport(0, 0, to.w, to.h);
          this._bind(p, 'uSrc', 0, from.texs[0]); gl.uniform2f(p.u.uTexel, 1 / from.w, 1 / from.h);
          this._fs();
        }
        gl.disable(gl.BLEND);
      }
      // ---- tonemap + grade → LDR
      gl.bindFramebuffer(gl.FRAMEBUFFER, T.ldr.fb); gl.viewport(0, 0, fr.w, fr.h);
      p = this.pTone; gl.useProgram(p.p);
      this._bind(p, 'uHDR', 0, T.comp.texs[0]); this._bind(p, 'uBloom', 1, T.bloom[0].texs[0]); this._bind(p, 'uExposure', 2, expTex || T.bloom[0].texs[0]);
      gl.uniform1f(p.u.uBloomAmt, st.bloom * 0.06); gl.uniform1i(p.u.uBloomOn, bloomOn ? 1 : 0);
      gl.uniform1f(p.u.uVignette, st.post ? st.vignette : 0); gl.uniform1f(p.u.uExpBias, st.exposure);
      gl.uniform1i(p.u.uAutoExp, expTex && st.autoExposure ? 1 : 0);
      gl.uniform1i(p.u.uTonemap, st.tonemap | 0); gl.uniform1f(p.u.uSat, st.saturation == null ? 1 : st.saturation);
      this._fs();
    }

    /**
     * Bake one material into texture space for export (albedo sRGB, tangent-space normal (OpenGL +Y),
     * spec/roughness/emissive mask). Renders the enhanced material shader on an orthographic quad whose
     * world coordinates equal texel coordinates, so procedural tiles line up with the texture.
     * shift = procedural offset in texels (used to build seamless tiles). Returns RGBA8 rows top-down.
     */
    bakeMaterial(key, scale, shift, st) {
      const gl = this.gl, scn = this.scene;
      if (!scn) throw new Error('No scene loaded');
      if (!scn.tex.get(key)) this._uploadMaterialTexture(key, 16);
      const t = scn.tex.get(key);
      const m = scn.materials(key);
      const isFlat = key.startsWith('F:');
      const W = t.w, Hh = t.h, w = Math.max(1, Math.round(W * scale)), h = Math.max(1, Math.round(Hh * scale));
      if (w > this.maxTex || h > this.maxTex) throw new Error(`bake size ${w}x${h} exceeds GPU limit`);
      const sx = shift ? shift[0] : 0, sy = shift ? shift[1] : 0;
      // quad: walls use world (x=u, y=-v), flats use world (x=u, z=v); vUV carries texel coords
      const S = RSV.STRIDE, d = new Float32Array(S * 6);
      const corners = [[0, 0], [W, 0], [W, Hh], [0, 0], [W, Hh], [0, Hh]];
      corners.forEach(([u, v], i) => {
        const o = i * S, pu = u + sx, pv = v + sy;
        if (isFlat) { d[o] = pu; d[o + 1] = 0; d[o + 2] = pv; d[o + 5] = 0; d[o + 6] = 1; d[o + 7] = 0; d[o + 9] = 1; }
        else { d[o] = pu; d[o + 1] = -pv; d[o + 2] = 0; d[o + 5] = 0; d[o + 6] = 0; d[o + 7] = 1; d[o + 9] = 0; }
        d[o + 3] = u; d[o + 4] = v; d[o + 8] = 0;
      });
      // clip.x = 2(x - sx)/W - 1 ; clip.y = 1 - 2(v - sy)/H  (v = -y for walls, z for flats)
      const vp = new Float32Array(16);
      vp[0] = 2 / W; vp[12] = -1 - (2 * sx) / W; vp[15] = 1;
      if (isFlat) { vp[9] = -2 / Hh; vp[13] = 1 + (2 * sy) / Hh; } else { vp[5] = 2 / Hh; vp[13] = 1 + (2 * sy) / Hh; }
      if (!this._bakeVao) this._bakeVao = this._vao(new Float32Array(S * 6), gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._bakeVao.vbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, d);
      const B = { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.NEAREST };
      const tgt = this._target(w, h, [B, B, B], null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, tgt.fb);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
      gl.viewport(0, 0, w, h); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      const p = this.progEnh; gl.useProgram(p.p);
      gl.uniformMatrix4fv(p.u.uViewProj, false, vp); gl.uniformMatrix4fv(p.u.uView, false, M4.lookAt([0, 0, 0], [0, 0, -1], [0, 1, 0]));
      gl.uniform3fv(p.u.uCamPos, isFlat ? [W / 2, 400, Hh / 2] : [W / 2, -Hh / 2, 400]); gl.uniform1f(p.u.uTime, 0);
      gl.uniform1f(p.u.uStrength, st.strength); gl.uniform1f(p.u.uDetail, 1); gl.uniform1f(p.u.uColorScale, 1);
      gl.uniform1f(p.u.uWet, 0); gl.uniform1f(p.u.uCaustics, 0); gl.uniform1i(p.u.uBake, 1); gl.uniform1f(p.u.uSpecAmt, 1);
      this._bind(p, 'uLM', 1, scn.lm); gl.uniform4fv(p.u.uLMParams, scn.lmParams);
      this._bind(p, 'uSectors', 2, scn.secTex);
      this._bind(p, 'uSkyTex', 4, scn.skyRGB); gl.uniform2fv(p.u.uSkySize, scn.skySize);
      this._bind(p, 'uTex', 0, t.rgb); gl.uniform2f(p.u.uTexSize, W, Hh);
      this._matUniforms(p, m, st);
      gl.bindVertexArray(this._bakeVao); gl.drawArrays(gl.TRIANGLES, 0, 6);
      const read = (i) => {
        gl.readBuffer(gl.COLOR_ATTACHMENT0 + i);
        const px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const out = new Uint8Array(w * h * 4); // flip to top-down rows
        for (let y = 0; y < h; y++) out.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
        return out;
      };
      const res = { w, h, srcW: W, srcH: Hh, albedo: read(0), normal: read(1), mat: read(2), material: m, missing: t.missing };
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      tgt.texs.forEach((x) => gl.deleteTexture(x)); gl.deleteFramebuffer(tgt.fb);
      gl.bindVertexArray(null);
      return res;
    }

    /** Debug/test helper: read back the average colour of the canvas */
    sampleCanvas() {
      const gl = this.gl, w = this.canvas.width, h = this.canvas.height;
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let r = 0, g = 0, b = 0, nonBlack = 0;
      for (let i = 0; i < px.length; i += 4) { r += px[i]; g += px[i + 1]; b += px[i + 2]; if (px[i] + px[i + 1] + px[i + 2] > 24) nonBlack++; }
      const n = px.length / 4;
      return { r: r / n, g: g / n, b: b / n, coverage: nonBlack / n };
    }
  }

  RSV.Renderer = Renderer;
  RSV.LightAnimator = LightAnimator;
  if (typeof module !== 'undefined') module.exports = RSV;
})();
