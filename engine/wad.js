/* Retro Source Vault — WAD container parser + inspection report.
 * Pure data parsing: never modifies the source buffer. Works in browser and Node.
 */
(function () {
  'use strict';
  const RSV = (globalThis.RSV = globalThis.RSV || {});

  const MAP_LUMPS_DOOM = ['THINGS', 'LINEDEFS', 'SIDEDEFS', 'VERTEXES', 'SEGS', 'SSECTORS', 'NODES', 'SECTORS', 'REJECT', 'BLOCKMAP'];
  const MAP_NAME_RE = /^(E\dM\d|MAP\d\d)$/;

  function readName(u8, off) {
    let s = '';
    for (let i = 0; i < 8; i++) {
      const c = u8[off + i];
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s.toUpperCase();
  }

  /* ---------- identify files that are not Doom WADs (clear, actionable errors) ---------- */
  const hex = (u8, n = 8) => [...u8.subarray(0, n)].map((b) => b.toString(16).padStart(2, '0')).join(' ');
  const ascii = (u8, o, n) => String.fromCharCode(...u8.subarray(o, o + n));
  const printable = (t) => t.replace(/[^\x20-\x7e]/g, '').trim();
  const DOOM_ONLY = 'The Graphics Overhaul renders Doom-engine WADs only (Doom, Doom II, Final Doom, Freedoom, Heretic, Hexen, Chex Quest and PWADs for them).';
  function snesHeader(u8) {
    const off = u8.length % 1024 === 512 ? 512 : 0; // copier header
    for (const base of [0x7fc0, 0xffc0, 0x40ffc0]) {
      const o = off + base;
      if (o + 0x20 > u8.length) continue;
      const cpl = u8[o + 0x1c] | (u8[o + 0x1d] << 8), sum = u8[o + 0x1e] | (u8[o + 0x1f] << 8);
      if (((cpl ^ sum) & 0xffff) === 0xffff) { const title = printable(ascii(u8, o, 21)); if (title.length >= 2) return title; }
    }
    return null;
  }
  /** Returns { kind, title, message } describing what a non-WAD file most likely is. */
  function identifyFile(u8, name = '') {
    const n = u8.length, be32 = n >= 4 ? ((u8[0] << 24) | (u8[1] << 16) | (u8[2] << 8) | u8[3]) >>> 0 : 0;
    const ext = (/\.([a-z0-9]+)$/i.exec(name) || [])[1] || '';
    const r = (kind, title, what, advice) => ({ kind, title, message: `${what} ${DOOM_ONLY} ${advice}`.trim() });
    if (n < 12) return r('tiny', 'File too small', `This file is only ${n} bytes, too small to be a WAD.`, 'Check the download is complete.');
    // Nintendo Wii channel installer (Virtual Console / WiiWare): big-endian header size 0x20 + type "Is"/"ib"/"Bk"
    if (be32 === 0x20 && ['Is', 'ib', 'Bk'].includes(ascii(u8, 4, 2)))
      return r('wii-wad', 'This is a Nintendo Wii WAD, not a Doom WAD',
        'This is a Nintendo Wii channel package, the ".wad" format Virtual Console and WiiWare titles are sold in. It holds an encrypted Wii title (the game plus Nintendo\'s emulator) and has nothing in common with Doom WADs except the file extension.',
        'It can\'t be rendered here, and this app does not decrypt or extract Nintendo-encrypted content. If you own it, play it on a Wii or Wii U, or install it into the Dolphin emulator\'s virtual NAND (Tools → Install WAD to NAND). For Doom-style maps, pick Freedoom from the "Bundled WAD" menu.');
    const id4 = ascii(u8, 0, 4);
    if (id4 === 'WAD2' || id4 === 'WAD3')
      return r('quake-wad', `This is a ${id4 === 'WAD2' ? 'Quake' : 'Half-Life'} texture WAD`, `This is a ${id4} file: a ${id4 === 'WAD2' ? 'Quake' : 'Half-Life (GoldSrc)'} texture archive with no Doom maps.`, 'Load a Doom-format IWAD or PWAD instead.');
    if (id4 === 'PK\x03\x04' || id4 === 'PK\x05\x06') {
      const pk3 = /^(pk3|pk7|ipk3)$/i.test(ext);
      return r('zip', pk3 ? 'This is a GZDoom PK3 package' : 'This is a ZIP archive', `This is a ZIP archive${pk3 ? ' (a GZDoom PK3 package)' : ''}.`, pk3 ? 'PK3 mods need GZDoom. If the archive contains a .wad, extract it and load that file.' : 'Extract it first, then load the .wad file inside.');
    }
    if (id4 === '7z\xbc\xaf' || id4 === 'Rar!') return r('archive', 'This is a compressed archive', `This is a ${id4 === 'Rar!' ? 'RAR' : '7-Zip'} archive.`, 'Extract it first, then load the .wad file inside.');
    if (id4 === 'NES\x1a') return r('nes-rom', 'This is an NES ROM, not a Doom WAD', 'This is a Nintendo Entertainment System ROM (iNES format).', 'It needs an NES emulator.');
    if ([0x80371240, 0x37804012, 0x40123780].includes(be32)) return r('n64-rom', 'This is a Nintendo 64 ROM, not a Doom WAD', `This is a Nintendo 64 ROM image${be32 === 0x80371240 ? ` ("${printable(ascii(u8, 0x20, 20))}")` : ''}.`, 'It needs an N64 emulator or a PC port. The Source Catalog tab lists N64 decompilations; they need your own ROM.');
    if (n > 0x150 && u8[0x104] === 0xce && u8[0x105] === 0xed && u8[0x106] === 0x66 && u8[0x107] === 0x66) return r('gb-rom', 'This is a Game Boy ROM, not a Doom WAD', `This is a Game Boy${u8[0x143] & 0x80 ? ' Color' : ''} ROM ("${printable(ascii(u8, 0x134, 15))}").`, 'It needs a Game Boy emulator. The Source Catalog tab lists Game Boy disassemblies.');
    if (n > 0xc0 && u8[0xb2] === 0x96 && u8[4] === 0x24 && u8[5] === 0xff) return r('gba-rom', 'This is a Game Boy Advance ROM, not a Doom WAD', `This is a Game Boy Advance ROM ("${printable(ascii(u8, 0xa0, 12))}").`, 'It needs a GBA emulator. The Source Catalog tab lists GBA decompilations.');
    if (n > 0x110 && /^SEGA/.test(ascii(u8, 0x100, 4))) return r('md-rom', 'This is a Sega Mega Drive / Genesis ROM', 'This is a Sega Mega Drive / Genesis ROM.', 'It needs a Mega Drive emulator. The Source Catalog tab lists Sonic disassemblies.');
    if ((n > 0x8006 && ascii(u8, 0x8001, 5) === 'CD001') || (n > 0x9320 && ascii(u8, 0x9319, 5) === 'CD001')) return r('iso', 'This is a CD/DVD disc image', 'This is a CD/DVD disc image (ISO 9660).', 'If it is a Doom disc, open it and copy the .wad file (for example DOOM2.WAD) out of it.');
    if (id4.slice(0, 2) === 'MZ') return r('exe', 'This is a program, not a WAD', 'This is a DOS/Windows executable.', 'Load the game\'s .wad data file instead; it usually sits next to the .exe (for example DOOM.WAD or DOOM2.WAD).');
    const snes = snesHeader(u8);
    if (snes || /^(sfc|smc|swc|fig)$/i.test(ext)) return r('snes-rom', 'This is a SNES ROM, not a Doom WAD', `This is a Super Nintendo ROM${snes ? ` ("${snes}")` : ''}.`, 'It needs a SNES emulator. The Source Catalog tab lists SNES decompilations.');
    return r('unknown', 'Not a Doom WAD', `This file isn't a Doom WAD: a WAD starts with "IWAD" or "PWAD", but this one starts with the bytes ${hex(u8)}.`, 'Check that you picked the right file and that the download isn\'t corrupted.');
  }

  class WadFile {
    constructor(buffer, name = 'unnamed.wad') {
      if (!(buffer instanceof ArrayBuffer)) throw new Error('WadFile expects an ArrayBuffer');
      this.name = name;
      this.buffer = buffer;
      this.u8 = new Uint8Array(buffer);
      this.dv = new DataView(buffer);
      if (buffer.byteLength < 12) throw new Error(`${name}: file is too small to be a WAD (${buffer.byteLength} bytes)`);
      this.ident = String.fromCharCode(this.u8[0], this.u8[1], this.u8[2], this.u8[3]);
      if (this.ident !== 'IWAD' && this.ident !== 'PWAD') {
        const id = identifyFile(new Uint8Array(buffer), name);
        const err = new Error(`${name}: not a Doom WAD. ${id.message}`);
        err.fileKind = id.kind; err.title = id.title;
        throw err;
      }
      const numLumps = this.dv.getInt32(4, true);
      const dirOfs = this.dv.getInt32(8, true);
      if (numLumps < 0 || dirOfs < 12 || dirOfs + numLumps * 16 > buffer.byteLength) {
        throw new Error(`${name}: corrupt directory (lumps=${numLumps}, offset=${dirOfs}, size=${buffer.byteLength})`);
      }
      this.lumps = new Array(numLumps);
      this.problems = [];
      for (let i = 0; i < numLumps; i++) {
        const o = dirOfs + i * 16;
        const pos = this.dv.getInt32(o, true);
        const size = this.dv.getInt32(o + 4, true);
        const lname = readName(this.u8, o + 8);
        let ok = true;
        if (size < 0 || (size > 0 && (pos < 0 || pos + size > buffer.byteLength))) {
          ok = false;
          this.problems.push(`Lump #${i} "${lname}" points outside the file`);
        }
        this.lumps[i] = { index: i, name: lname, pos, size: ok ? size : 0, wad: this };
      }
      this.byName = new Map();
      this.lumps.forEach((l) => this.byName.set(l.name, l)); // last one wins (vanilla behaviour)
    }
    data(lump) {
      return new Uint8Array(this.buffer, lump.pos, lump.size);
    }
    has(name) { return this.byName.has(name); }
    get(name) { return this.byName.get(name) || null; }
    indexOf(name, from = 0) {
      for (let i = from; i < this.lumps.length; i++) if (this.lumps[i].name === name) return i;
      return -1;
    }
    /** All lumps between any of the start markers and any of the end markers (namespace). */
    namespace(starts, ends) {
      const out = [];
      let inside = false;
      for (const l of this.lumps) {
        if (starts.includes(l.name)) { inside = true; continue; }
        if (ends.includes(l.name)) { inside = false; continue; }
        if (inside && l.size > 0) out.push(l);
      }
      return out;
    }
    maps() {
      const out = [];
      for (let i = 0; i < this.lumps.length; i++) {
        const l = this.lumps[i];
        if (!MAP_NAME_RE.test(l.name)) continue;
        const next = this.lumps[i + 1];
        if (!next) continue;
        if (next.name === 'TEXTMAP') {
          out.push({ name: l.name, markerIndex: i, format: 'udmf', wad: this });
          continue;
        }
        if (next.name !== 'THINGS') continue;
        const set = {};
        for (let j = i + 1; j < Math.min(i + 13, this.lumps.length); j++) {
          const n = this.lumps[j].name;
          if (MAP_LUMPS_DOOM.includes(n) || n === 'BEHAVIOR' || n === 'SCRIPTS') set[n] = this.lumps[j];
          else break;
        }
        out.push({ name: l.name, markerIndex: i, format: set.BEHAVIOR ? 'hexen' : 'doom', lumps: set, wad: this });
      }
      return out;
    }
  }

  /** A stack of WADs (IWAD first, PWADs after) resolved like a source port does. */
  class ResourceSet {
    constructor(wads) {
      if (!wads.length) throw new Error('No WAD loaded');
      this.wads = wads;
    }
    get iwad() { return this.wads[0]; }
    lump(name) {
      for (let i = this.wads.length - 1; i >= 0; i--) {
        const l = this.wads[i].get(name);
        if (l) return l;
      }
      return null;
    }
    data(name) {
      const l = this.lump(name);
      return l ? l.wad.data(l) : null;
    }
    namespace(starts, ends) {
      const m = new Map();
      for (const w of this.wads) for (const l of w.namespace(starts, ends)) m.set(l.name, l);
      return m;
    }
    maps() {
      const m = new Map();
      for (const w of this.wads) for (const mp of w.maps()) m.set(mp.name, mp);
      return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
    }
    map(name) { return this.maps().find((m) => m.name === name) || null; }
  }

  function detectGame(res) {
    const has = (n) => !!res.lump(n);
    if (has('FREEDOOM')) return has('E1M1') ? 'Freedoom: Phase 1' : has('MAP01') ? 'Freedoom: Phase 2' : 'Freedoom';
    if (has('BEHAVIOR') || (has('MAPINFO') && has('MAP01') && has('ADVISOR'))) return 'Hexen (Raven) / Hexen-format WAD';
    if (has('ADVISOR') || has('M_HTIC')) return 'Heretic (Raven)';
    if (has('ENDSTRF') || has('INVCURS')) return 'Strife (Rogue)';
    if (has('MAP01') && has('DMENUPIC')) return 'Doom II (BFG Edition data)';
    if (has('MAP01')) return 'Doom II / Final Doom (or compatible)';
    if (has('E4M1')) return 'The Ultimate Doom (or compatible)';
    if (has('E2M1')) return 'Doom (registered, or compatible)';
    if (has('E1M1')) return 'Doom (shareware, or compatible)';
    return 'Unknown / resource-only PWAD';
  }

  /** Builds the phase-1 inspection report. */
  function inspect(res) {
    const iw = res.iwad;
    const maps = res.maps();
    const flats = res.namespace(['F_START', 'FF_START'], ['F_END', 'FF_END']);
    const sprites = res.namespace(['S_START', 'SS_START'], ['S_END', 'SS_END']);
    const patchesNs = res.namespace(['P_START', 'PP_START'], ['P_END', 'PP_END']);
    let textures = 0;
    for (const t of ['TEXTURE1', 'TEXTURE2']) {
      const d = res.data(t);
      if (d && d.length >= 4) textures += new DataView(d.buffer, d.byteOffset, d.length).getInt32(0, true);
    }
    const pn = res.data('PNAMES');
    const pnames = pn && pn.length >= 4 ? new DataView(pn.buffer, pn.byteOffset, pn.length).getInt32(0, true) : 0;
    let sounds = 0, music = 0, demos = 0;
    const seen = new Set();
    for (let w = res.wads.length - 1; w >= 0; w--) {
      for (const l of res.wads[w].lumps) {
        if (seen.has(l.name)) continue;
        seen.add(l.name);
        if (/^DS/.test(l.name) && l.size > 8) sounds++;
        else if (/^D_/.test(l.name) && l.size > 4) music++;
        else if (/^DEMO\d$/.test(l.name)) demos++;
      }
    }
    const playpal = res.lump('PLAYPAL');
    const colormap = res.lump('COLORMAP');
    const formats = [...new Set(maps.map((m) => m.format))];
    const problems = res.wads.flatMap((w) => w.problems.map((p) => `${w.name}: ${p}`));
    const extNodes = [];
    for (const m of maps) {
      if (m.format === 'udmf') continue;
      const nl = m.lumps.NODES;
      if (!nl || nl.size === 0) { extNodes.push(`${m.name}: no NODES lump`); continue; }
      const d = nl.wad.data(nl);
      const sig = String.fromCharCode(d[0], d[1], d[2], d[3]);
      if (sig === 'XNOD' || sig === 'ZNOD' || sig === 'XGLN' || sig === 'ZGLN') extNodes.push(`${m.name}: extended nodes (${sig})`);
    }
    const game = detectGame(res);
    const engineNotes = [];
    if (/Hexen/.test(game)) engineNotes.push('Hexen-format maps need an ACS-capable engine (e.g. the GPL Hexen source or GZDoom).');
    else if (/Heretic/.test(game)) engineNotes.push('Heretic data needs the Heretic engine (GPL source release) or a port such as Chocolate Heretic / GZDoom.');
    else if (/Strife/.test(game)) engineNotes.push('Strife data needs Chocolate Strife or another Strife-capable port.');
    else engineNotes.push('Doom-format data: runs on the GPL Doom engine (linuxdoom 1.10) or any compatible source port such as Chocolate Doom, PrBoom+ or GZDoom.');
    engineNotes.push('A WAD contains data only: maps, graphics, sounds and music. Monster AI, weapons, physics and triggers are compiled into the engine executable, so playing the game requires that engine.');
    if (res.lump('DEHACKED')) engineNotes.push('There is an embedded DEHACKED lump, which patches the engine\'s internal tables. The engine has to apply it.');
    return {
      files: res.wads.map((w) => ({ name: w.name, type: w.ident, lumps: w.lumps.length, bytes: w.buffer.byteLength })),
      game,
      valid: true,
      mapCount: maps.length,
      maps: maps.map((m) => `${m.name}${m.format !== 'doom' ? ` (${m.format})` : ''}`),
      mapFormats: formats,
      textures, patchNames: pnames, patchLumps: patchesNs.size,
      flats: flats.size, spriteLumps: sprites.size, sounds, music, demos,
      palettes: playpal ? Math.floor(playpal.size / 768) : 0,
      colormaps: colormap ? Math.floor(colormap.size / 256) : 0,
      hasEndoom: !!res.lump('ENDOOM'),
      problems,
      unsupported: extNodes.concat(maps.filter((m) => m.format === 'udmf').map((m) => `${m.name}: UDMF map (not supported by this renderer build)`)),
      engineNotes,
    };
  }

  RSV.WadFile = WadFile; RSV.identifyFile = identifyFile;
  RSV.ResourceSet = ResourceSet;
  RSV.inspectWad = inspect;
  RSV.readName = readName;
  if (typeof module !== 'undefined') module.exports = RSV;
})();
