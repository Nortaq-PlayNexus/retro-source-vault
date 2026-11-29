/* Retro Source Vault — graphics asset decoding (palette, patches, composite textures, flats, sprites)
 * and the enhancement material classifier. Original lumps are read-only; all outputs are new buffers.
 */
(function () {
  'use strict';
  const RSV = (globalThis.RSV = globalThis.RSV || {});
  const readName = RSV.readName;
  const dvOf = (u8) => new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

  /** Decode a Doom "picture" (patch/sprite) → palette-index image + alpha. Supports tall patches. */
  function decodePicture(u8) {
    if (!u8 || u8.length < 8) return null;
    const v = dvOf(u8);
    const w = v.getUint16(0, true), h = v.getUint16(2, true);
    if (!w || !h || w > 4096 || h > 4096 || 8 + w * 4 > u8.length) return null;
    const lo = v.getInt16(4, true), to = v.getInt16(6, true);
    const idx = new Uint8Array(w * h), alpha = new Uint8Array(w * h);
    for (let x = 0; x < w; x++) {
      let p = v.getUint32(8 + x * 4, true);
      let top = -1;
      let guard = 0;
      while (p < u8.length && guard++ < 512) {
        let delta = u8[p];
        if (delta === 0xff) break;
        top = delta <= top ? top + delta : delta; // tall patch support
        const len = u8[p + 1];
        p += 3;
        for (let i = 0; i < len && p + i < u8.length; i++) {
          const y = top + i;
          if (y >= 0 && y < h) { idx[y * w + x] = u8[p + i]; alpha[y * w + x] = 255; }
        }
        p += len + 1;
      }
    }
    return { w, h, lo, to, idx, alpha };
  }

  class Assets {
    constructor(res) {
      this.res = res;
      const pp = res.data('PLAYPAL');
      if (!pp || pp.length < 768) throw new Error('This WAD set has no PLAYPAL palette. Load an IWAD first, then your PWAD.');
      this.palette = new Uint8Array(pp.subarray(0, 768));
      const cm = res.data('COLORMAP');
      this.colormap = new Uint8Array(34 * 256);
      if (cm && cm.length >= 256 * 32) this.colormap.set(cm.subarray(0, Math.min(cm.length, 34 * 256)));
      else for (let r = 0; r < 34; r++) for (let i = 0; i < 256; i++) this.colormap[r * 256 + i] = i; // degrade gracefully
      this.flatLumps = res.namespace(['F_START', 'FF_START'], ['F_END', 'FF_END']);
      this.spriteLumps = res.namespace(['S_START', 'SS_START'], ['S_END', 'SS_END']);
      this.patchCache = new Map();
      this.texCache = new Map();
      this.flatCache = new Map();
      this._parseTextureDefs();
    }

    _parseTextureDefs() {
      this.texDefs = new Map();
      this.texOrder = [];
      const pn = this.res.data('PNAMES');
      this.pnames = [];
      if (pn) {
        const v = dvOf(pn);
        const n = v.getInt32(0, true);
        for (let i = 0; i < n && 4 + i * 8 + 8 <= pn.length; i++) this.pnames.push(readName(pn, 4 + i * 8));
      }
      for (const lname of ['TEXTURE1', 'TEXTURE2']) {
        const d = this.res.data(lname);
        if (!d || d.length < 4) continue;
        const v = dvOf(d);
        const n = v.getInt32(0, true);
        // Strife-format detection: patch records are 6 bytes instead of 10
        let strife = false;
        if (n > 1) {
          const o0 = v.getInt32(4, true), o1 = v.getInt32(8, true);
          const pcD = v.getInt16(o0 + 20, true), pcS = v.getInt16(o0 + 16, true);
          if (o1 - o0 !== 22 + pcD * 10 && o1 - o0 === 18 + pcS * 6) strife = true;
        }
        for (let i = 0; i < n; i++) {
          const o = v.getInt32(4 + i * 4, true);
          if (o + 22 > d.length) continue;
          const name = readName(d, o);
          const w = v.getInt16(o + 12, true), h = v.getInt16(o + 14, true);
          const pcOff = strife ? o + 16 : o + 20;
          const pc = v.getInt16(pcOff, true);
          const patches = [];
          let p = pcOff + 2;
          for (let k = 0; k < pc; k++) {
            patches.push({ x: v.getInt16(p, true), y: v.getInt16(p + 2, true), patch: v.getInt16(p + 4, true) });
            p += strife ? 6 : 10;
          }
          if (!this.texDefs.has(name)) this.texOrder.push(name);
          this.texDefs.set(name, { name, w, h, patches });
        }
      }
    }

    patch(name) {
      if (this.patchCache.has(name)) return this.patchCache.get(name);
      const l = this.res.lump(name);
      const pic = l ? decodePicture(l.wad.data(l)) : null;
      this.patchCache.set(name, pic);
      return pic;
    }

    texInfo(name) {
      const t = this.texDefs.get(name);
      return t ? { w: t.w, h: t.h } : null;
    }

    /** Composite wall texture → {w,h,idx,alpha} */
    texture(name) {
      if (this.texCache.has(name)) return this.texCache.get(name);
      const def = this.texDefs.get(name);
      let out = null;
      if (def && def.w > 0 && def.h > 0) {
        const { w, h } = def;
        const idx = new Uint8Array(w * h), alpha = new Uint8Array(w * h);
        for (const pr of def.patches) {
          const pic = this.patch(this.pnames[pr.patch]);
          if (!pic) continue;
          for (let y = 0; y < pic.h; y++) {
            const ty = pr.y + y;
            if (ty < 0 || ty >= h) continue;
            for (let x = 0; x < pic.w; x++) {
              const tx = pr.x + x;
              if (tx < 0 || tx >= w) continue;
              const si = y * pic.w + x;
              if (!pic.alpha[si]) continue;
              idx[ty * w + tx] = pic.idx[si];
              alpha[ty * w + tx] = 255;
            }
          }
        }
        out = { name, w, h, idx, alpha };
      }
      this.texCache.set(name, out);
      return out;
    }

    flat(name) {
      if (this.flatCache.has(name)) return this.flatCache.get(name);
      const l = this.flatLumps.get(name);
      let out = null;
      if (l) {
        const d = l.wad.data(l);
        const side = d.length >= 4096 ? Math.floor(Math.sqrt(d.length)) : 64;
        const w = side >= 64 ? side : 64, h = w;
        const idx = new Uint8Array(w * h);
        idx.set(d.subarray(0, Math.min(d.length, w * h)));
        out = { name, w, h, idx, alpha: new Uint8Array(w * h).fill(255) };
      }
      this.flatCache.set(name, out);
      return out;
    }

    sprite(name) { const l = this.spriteLumps.get(name); return l ? decodePicture(l.wad.data(l)) : null; }

    /** palette-index image → RGBA (sRGB) */
    toRGBA(img) {
      const n = img.w * img.h, out = new Uint8Array(n * 4), pal = this.palette;
      for (let i = 0; i < n; i++) {
        const c = img.idx[i] * 3;
        out[i * 4] = pal[c]; out[i * 4 + 1] = pal[c + 1]; out[i * 4 + 2] = pal[c + 2]; out[i * 4 + 3] = img.alpha[i];
      }
      return out;
    }
    toIndexRG(img) {
      const n = img.w * img.h, out = new Uint8Array(n * 2);
      for (let i = 0; i < n; i++) { out[i * 2] = img.idx[i]; out[i * 2 + 1] = img.alpha[i]; }
      return out;
    }
    averageColor(img) {
      let r = 0, g = 0, b = 0, c = 0;
      const pal = this.palette;
      for (let i = 0; i < img.idx.length; i += 3) {
        if (!img.alpha[i]) continue;
        const k = img.idx[i] * 3;
        // linearise roughly (gamma 2.2) so the average is perceptually sane
        r += Math.pow(pal[k] / 255, 2.2); g += Math.pow(pal[k + 1] / 255, 2.2); b += Math.pow(pal[k + 2] / 255, 2.2); c++;
      }
      if (!c) return [0.5, 0.5, 0.5];
      return [r / c, g / c, b / c];
    }
  }

  /* ---------------- enhancement material classifier ----------------
   * Material ids (must match renderer shader):
   * 0 square tile, 1 running-bond tile, 2 mosaic, 3 concrete/plaster, 4 ceiling panels,
   * 5 liquid, 6 emissive light fixture, 7 keep-original (gameplay-critical), 8 metal, 9 sky
   */
  const MAT = { TILE: 0, BOND: 1, MOSAIC: 2, CONCRETE: 3, PANEL: 4, LIQUID: 5, EMISSIVE: 6, KEEP: 7, METAL: 8, SKY: 9 };
  const POOL_TONES = {
    white: [0.80, 0.82, 0.78], aqua: [0.58, 0.76, 0.75], mint: [0.66, 0.78, 0.68],
    beige: [0.80, 0.74, 0.62], yellow: [0.84, 0.80, 0.60], blue: [0.62, 0.72, 0.82], grey: [0.62, 0.64, 0.62],
  };
  function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; }
  function rgbToHsv([r, g, b]) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d > 1e-6) {
      if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    return [h, mx > 0 ? d / mx : 0, mx];
  }

  function liquidKind(name) {
    if (/^LAVA|^SLIME(09|1[0-2])|^RROCK0[5-8]/.test(name)) return 3; // lava (hazard, emissive)
    if (/^NUKAGE|^SLIME0[1-8]/.test(name)) return 2; // nukage (hazard, toxic glow)
    if (/^BLOOD/.test(name)) return 4; // blood (hazard, murky)
    if (/WATER|^FWATER|^SWATER/.test(name)) return 1; // clear water
    return 0;
  }

  function classify(name, isFlat, avg) {
    const hsv = rgbToHsv(avg);
    const lum = 0.2126 * avg[0] + 0.7152 * avg[1] + 0.0722 * avg[2];
    const hsh = hashStr(name);
    const m = { mat: MAT.TILE, tint: POOL_TONES.white, tile: [8, 8], keep: 0, emissive: 0, liquid: 0, rough: 0.18, avgLum: Math.max(lum, 0.01), avg, hazard: false };

    if (/^F_SKY/.test(name)) { m.mat = MAT.SKY; return m; }
    const lq = isFlat ? liquidKind(name) : 0;
    if (lq) { m.mat = MAT.LIQUID; m.liquid = lq; m.hazard = lq >= 2; m.rough = 0.03; return m; }

    // gameplay-critical visuals: doors, switches, exits, keyed frames, teleporters, signage
    if (/^SW[12]|DOOR|^EXIT|^BIGDOOR|^GATE[0-9]|^PLAT|^STEP|^SUPPORT|^LITE[0-9]?BLU|^MIDGRATE|^MIDBARS|^MIDBRN|^BRNSMAL|^SKULWAL|^MARB.*FACE|^COMPSTA|^COMPUTE|^SPACEW|^PANEL|^TEKWALL|^WFALL|^BFALL|^SFALL/.test(name)) {
      m.mat = MAT.KEEP; m.keep = 0.85; m.rough = 0.35;
      if (/LITE|LIGHT|^EXIT/.test(name)) m.emissive = 1.6;
      if (/^GATE/.test(name)) { m.emissive = 1.35; m.keep = 1; } // teleporters must stay obvious
      return m;
    }
    // light fixtures (become fluorescent diffusers)
    if (/LITE|LIGHT|^TLITE|^CEIL1_2|^CEIL1_3|^CEIL3_4|^CEIL3_6|^FLAT2$|^FLAT17|^FLAT22|^GRNLITE|^FLOOR1_7/.test(name)) {
      m.mat = MAT.EMISSIVE; m.emissive = 3.2; m.keep = 0.25; m.rough = 0.3; return m;
    }
    if (/^METAL|^SILVER|^STEEL|^PIPE|^SHAWN|^TEKLITE|^GRAY[0-9]|^FLAT23|^FLAT8$|^FLOOR4_8|^COMPBLUE|^COMPTILE/.test(name)) {
      m.mat = MAT.METAL; m.tint = POOL_TONES.grey; m.rough = 0.32; m.keep = 0.25; return m;
    }
    // choose a pool tone from the original hue so the overhaul preserves each texture's identity
    let tone;
    if (hsv[1] < 0.18) tone = lum > 0.12 ? POOL_TONES.white : POOL_TONES.grey;
    else if (hsv[0] < 55 || hsv[0] >= 330) tone = POOL_TONES.beige;
    else if (hsv[0] < 75) tone = POOL_TONES.yellow;
    else if (hsv[0] < 165) tone = POOL_TONES.mint;
    else if (hsv[0] < 200) tone = POOL_TONES.aqua;
    else tone = POOL_TONES.blue;
    // keep the relative brightness of the original (dark textures → darker tile glaze)
    const target = Math.min(0.85, Math.max(0.16, 0.36 + (Math.sqrt(lum) - 0.3) * 0.95));
    const tl = 0.2126 * tone[0] + 0.7152 * tone[1] + 0.0722 * tone[2];
    m.tint = tone.map((c) => c * target / tl);

    if (isFlat) {
      if (/^GRASS|^RROCK|^MFLR|^FLAT10|^FLAT5_[1-3]|^ROCK|^DIRT|^GRNROCK|^FLAT1_[23]|^FLOOR6|^SLIME1[3-6]/.test(name)) {
        m.mat = MAT.CONCRETE; m.rough = 0.6; m.tile = [64, 64];
      } else if (/^CEIL|^FLAT18|^FLAT19|^FLAT20|^FLAT3$/.test(name)) {
        m.mat = MAT.PANEL; m.tile = [32, 32]; m.rough = 0.85;
      } else {
        m.mat = hsh < 0.25 ? MAT.MOSAIC : MAT.TILE;
        m.tile = m.mat === MAT.MOSAIC ? [3, 3] : (hsh < 0.6 ? [8, 8] : [16, 16]);
        m.rough = 0.14;
      }
    } else {
      if (/^ROCK|^ASHWALL|^SP_ROCK|^STONE|^GSTONE|^BRICK|^BIGBRIK|^SP_HOT|^WOOD|^ZIMMER|^TANROCK|^CEMENT|^PLASTER/.test(name)) {
        m.mat = hsh < 0.5 ? MAT.BOND : MAT.CONCRETE;
        m.tile = m.mat === MAT.BOND ? [12, 6] : [64, 64];
        m.rough = m.mat === MAT.BOND ? 0.2 : 0.55;
      } else {
        const r = hsh;
        m.mat = r < 0.18 ? MAT.MOSAIC : r < 0.45 ? MAT.BOND : MAT.TILE;
        m.tile = m.mat === MAT.MOSAIC ? [3, 3] : m.mat === MAT.BOND ? [12, 6] : (r < 0.8 ? [8, 8] : [6, 6]);
        m.rough = 0.12;
      }
    }
    return m;
  }

  /* ---------------- animated textures (vanilla ANIMATED defaults; visual only) ---------------- */
  const ANIMS = [
    ['NUKAGE3', 'NUKAGE1', 1], ['FWATER4', 'FWATER1', 1], ['SWATER4', 'SWATER1', 1], ['LAVA4', 'LAVA1', 1], ['BLOOD3', 'BLOOD1', 1],
    ['RROCK08', 'RROCK05', 1], ['SLIME04', 'SLIME01', 1], ['SLIME08', 'SLIME05', 1], ['SLIME12', 'SLIME09', 1],
    ['BLODGR4', 'BLODGR1', 0], ['SLADRIP3', 'SLADRIP1', 0], ['BLODRIP4', 'BLODRIP1', 0], ['FIREWALB', 'FIREWALA', 0], ['GSTFONT3', 'GSTFONT1', 0],
    ['FIRELAVA', 'FIRELAV3', 0], ['FIREMAG3', 'FIREMAG1', 0], ['FIREBLU2', 'FIREBLU1', 0], ['ROCKRED3', 'ROCKRED1', 0], ['BFALL4', 'BFALL1', 0],
    ['SFALL4', 'SFALL1', 0], ['WFALL4', 'WFALL1', 0], ['DBRAIN4', 'DBRAIN1', 0],
  ];
  function buildAnimations(assets) {
    const out = new Map(); // name → {frames:[names]}
    const flatNames = [...assets.flatLumps.keys()];
    for (const [last, first, isFlat] of ANIMS) {
      const list = isFlat ? flatNames : assets.texOrder;
      const a = list.indexOf(first), b = list.indexOf(last);
      if (a < 0 || b < 0 || b <= a) continue;
      const frames = list.slice(a, b + 1);
      for (const f of frames) out.set((isFlat ? 'F:' : 'W:') + f, frames.map((n) => (isFlat ? 'F:' : 'W:') + n));
    }
    return out;
  }

  /* ---------------- thing → sprite table (Doom / Doom II / Freedoom editor numbers) ---------------- */
  // [sprite, frame, flags]  flags: m=monster(rotations) h=hang from ceiling f=fuzz(spectre) b=fullbright k=key/critical
  const THINGS = {
    3004: ['POSS', 'A', 'm'], 9: ['SPOS', 'A', 'm'], 65: ['CPOS', 'A', 'm'], 3001: ['TROO', 'A', 'm'], 3002: ['SARG', 'A', 'm'], 58: ['SARG', 'A', 'mf'],
    3006: ['SKUL', 'A', 'mb'], 3005: ['HEAD', 'A', 'm'], 69: ['BOS2', 'A', 'm'], 3003: ['BOSS', 'A', 'm'], 68: ['BSPI', 'A', 'm'], 71: ['PAIN', 'A', 'm'],
    66: ['SKEL', 'A', 'm'], 67: ['FATT', 'A', 'm'], 64: ['VILE', 'A', 'm'], 7: ['SPID', 'A', 'm'], 16: ['CYBR', 'A', 'm'], 84: ['SSWV', 'A', 'm'],
    72: ['KEEN', 'A', 'mh'], 88: ['BBRN', 'A', ''],
    2001: ['SHOT', 'A', 'k'], 82: ['SGN2', 'A', 'k'], 2002: ['MGUN', 'A', 'k'], 2003: ['LAUN', 'A', 'k'], 2004: ['PLAS', 'A', 'k'], 2005: ['CSAW', 'A', 'k'], 2006: ['BFUG', 'A', 'k'],
    2007: ['CLIP', 'A', 'k'], 2048: ['AMMO', 'A', 'k'], 2008: ['SHEL', 'A', 'k'], 2049: ['SBOX', 'A', 'k'], 2010: ['ROCK', 'A', 'k'], 2046: ['BROK', 'A', 'k'],
    2047: ['CELL', 'A', 'k'], 17: ['CELP', 'A', 'k'], 8: ['BPAK', 'A', 'k'],
    2011: ['STIM', 'A', 'k'], 2012: ['MEDI', 'A', 'k'], 2014: ['BON1', 'A', 'kb'], 2015: ['BON2', 'A', 'kb'], 2018: ['ARM1', 'A', 'kb'], 2019: ['ARM2', 'A', 'kb'],
    83: ['MEGA', 'A', 'kb'], 2013: ['SOUL', 'A', 'kb'], 2022: ['PINV', 'A', 'kb'], 2023: ['PSTR', 'A', 'kb'], 2024: ['PINS', 'A', 'kb'], 2025: ['SUIT', 'A', 'kb'],
    2026: ['PMAP', 'A', 'kb'], 2045: ['PVIS', 'A', 'kb'],
    5: ['BKEY', 'A', 'kb'], 6: ['YKEY', 'A', 'kb'], 13: ['RKEY', 'A', 'kb'], 40: ['BSKU', 'A', 'kb'], 39: ['YSKU', 'A', 'kb'], 38: ['RSKU', 'A', 'kb'],
    2035: ['BAR1', 'A', 'k'], 70: ['FCAN', 'A', 'b'], 43: ['TRE1', 'A', ''], 47: ['SMIT', 'A', ''], 48: ['ELEC', 'A', ''], 54: ['TRE2', 'A', ''],
    30: ['COL1', 'A', ''], 31: ['COL2', 'A', ''], 32: ['COL3', 'A', ''], 33: ['COL4', 'A', ''], 36: ['COL5', 'A', ''], 37: ['COL6', 'A', ''],
    41: ['CEYE', 'A', 'b'], 42: ['FSKU', 'A', 'b'], 44: ['TBLU', 'A', 'b'], 45: ['TGRN', 'A', 'b'], 46: ['TRED', 'A', 'b'],
    55: ['SMBT', 'A', 'b'], 56: ['SMGT', 'A', 'b'], 57: ['SMRT', 'A', 'b'], 2028: ['COLU', 'A', 'b'], 34: ['CAND', 'A', 'b'], 35: ['CBRA', 'A', 'b'],
    85: ['TLMP', 'A', 'b'], 86: ['TLP2', 'A', 'b'], 25: ['POL1', 'A', ''], 26: ['POL6', 'A', ''], 27: ['POL4', 'A', ''], 28: ['POL2', 'A', ''], 29: ['POL3', 'A', 'b'],
    10: ['PLAY', 'W', ''], 12: ['PLAY', 'W', ''], 15: ['PLAY', 'N', ''], 18: ['POSS', 'L', ''], 19: ['SPOS', 'L', ''], 20: ['TROO', 'M', ''], 21: ['SARG', 'N', ''],
    22: ['HEAD', 'L', ''], 23: ['SKUL', 'K', ''], 24: ['POL5', 'A', ''],
    49: ['GOR1', 'A', 'h'], 50: ['GOR2', 'A', 'h'], 51: ['GOR3', 'A', 'h'], 52: ['GOR4', 'A', 'h'], 53: ['GOR5', 'A', 'h'],
    59: ['GOR2', 'A', 'h'], 60: ['GOR4', 'A', 'h'], 61: ['GOR3', 'A', 'h'], 62: ['GOR5', 'A', 'h'], 63: ['GOR1', 'A', 'h'],
    73: ['HDB1', 'A', 'h'], 74: ['HDB2', 'A', 'h'], 75: ['HDB3', 'A', 'h'], 76: ['HDB4', 'A', 'h'], 77: ['HDB5', 'A', 'h'], 78: ['HDB6', 'A', 'h'],
    79: ['POB1', 'A', ''], 80: ['POB2', 'A', ''], 81: ['BRS1', 'A', ''],
  };

  /** Resolve the 8 rotations for a sprite frame → [{lump, flip}] x8 (index 0 = rotation 1 / facing). */
  function spriteRotations(assets, sprite, frame) {
    const rots = new Array(8).fill(null);
    for (const [name] of assets.spriteLumps) {
      if (name.slice(0, 4) !== sprite) continue;
      if (name[4] === frame) {
        const r = +name[5];
        if (r === 0) { for (let i = 0; i < 8; i++) if (!rots[i]) rots[i] = { lump: name, flip: false }; }
        else if (r >= 1 && r <= 8) rots[r - 1] = { lump: name, flip: false };
      }
      if (name.length >= 8 && name[6] === frame) {
        const r = +name[7];
        if (r === 0) { for (let i = 0; i < 8; i++) if (!rots[i]) rots[i] = { lump: name, flip: true }; }
        else if (r >= 1 && r <= 8) rots[r - 1] = { lump: name, flip: true };
      }
    }
    const any = rots.find(Boolean);
    if (!any) return null;
    return rots.map((r) => r || any);
  }

  RSV.decodePicture = decodePicture;
  RSV.Assets = Assets;
  RSV.MAT = MAT;
  RSV.classifyMaterial = classify;
  RSV.buildAnimations = buildAnimations;
  RSV.THING_SPRITES = THINGS;
  RSV.spriteRotations = spriteRotations;
  RSV.liquidKind = liquidKind;
  if (typeof module !== 'undefined') module.exports = RSV;
})();
