/* Retro Source Vault — universal game-file detection.
 * Decides what an uploaded file is (Doom-engine WAD, console/computer ROM, disc image, archive, unsupported
 * platform) and which player handles it: the Graphics Overhaul (Doom WADs) or EmulatorJS (libretro cores).
 * Pure function of the bytes + file name, so it is unit-tested in Node. */
(function () {
  'use strict';
  const RSV = (globalThis.RSV = globalThis.RSV || {});

  /** EmulatorJS system ids → label, extensions, notes. */
  const SYSTEMS = {
    nes: { label: 'NES / Famicom', ext: ['nes', 'fds', 'unf', 'unif'], bios: 'optional (disksys.rom for Famicom Disk System)' },
    snes: { label: 'Super Nintendo / Super Famicom', ext: ['sfc', 'smc', 'swc', 'fig', 'bs', 'st'] },
    n64: { label: 'Nintendo 64', ext: ['n64', 'z64', 'v64'] },
    gb: { label: 'Game Boy / Game Boy Color', ext: ['gb', 'gbc', 'dmg', 'sgb'] },
    gba: { label: 'Game Boy Advance', ext: ['gba', 'agb'] },
    nds: { label: 'Nintendo DS', ext: ['nds'] },
    vb: { label: 'Virtual Boy', ext: ['vb', 'vboy'] },
    segaMD: { label: 'Sega Mega Drive / Genesis', ext: ['md', 'gen', 'smd', 'bin_md'] },
    segaMS: { label: 'Sega Master System', ext: ['sms'] },
    segaGG: { label: 'Sega Game Gear', ext: ['gg'] },
    segaCD: { label: 'Sega CD / Mega-CD', ext: [], bios: 'required (bios_CD_U.bin / _E / _J)' },
    sega32x: { label: 'Sega 32X', ext: ['32x'] },
    segaSaturn: { label: 'Sega Saturn', ext: [], bios: 'recommended (saturn_bios.bin)' },
    psx: { label: 'PlayStation', ext: ['pbp'], bios: 'optional (scph5501.bin improves compatibility)' },
    psp: { label: 'PlayStation Portable', ext: ['cso'], threads: true },
    '3do': { label: '3DO', ext: [], bios: 'required (panafz10.bin)' },
    atari2600: { label: 'Atari 2600', ext: ['a26'] },
    atari5200: { label: 'Atari 5200', ext: ['a52'] },
    atari7800: { label: 'Atari 7800', ext: ['a78'] },
    lynx: { label: 'Atari Lynx', ext: ['lnx'], bios: 'required (lynxboot.img)' },
    jaguar: { label: 'Atari Jaguar', ext: ['j64', 'jag'] },
    coleco: { label: 'ColecoVision', ext: ['col'] },
    pce: { label: 'PC Engine / TurboGrafx-16', ext: ['pce', 'sgx'] },
    pcfx: { label: 'PC-FX', ext: [], bios: 'required (pcfx.rom)' },
    ngp: { label: 'Neo Geo Pocket (Color)', ext: ['ngp', 'ngc'] },
    ws: { label: 'WonderSwan (Color)', ext: ['ws', 'wsc'] },
    c64: { label: 'Commodore 64', ext: ['d64', 't64', 'prg', 'crt', 'tap', 'g64', 'x64'] },
    c128: { label: 'Commodore 128', ext: ['d71', 'd81'] },
    vic20: { label: 'Commodore VIC-20', ext: ['20', '40', '60', 'a0', 'b0'] },
    plus4: { label: 'Commodore Plus/4', ext: [] },
    pet: { label: 'Commodore PET', ext: [] },
    amiga: { label: 'Commodore Amiga', ext: ['adf', 'adz', 'dms', 'ipf', 'hdf', 'lha'], bios: 'optional (kick34005.A500 etc.; AROS is built in)' },
    arcade: { label: 'Arcade (FinalBurn Neo)', ext: [] },
    mame: { label: 'Arcade (MAME 2003-Plus)', ext: [] },
    dos: { label: 'MS-DOS (DOSBox Pure)', ext: ['exe', 'com', 'bat', 'dosz'], threads: true },
  };

  /** Platforms people commonly try that cannot run in a browser (reason shown to the user). */
  const UNSUPPORTED = {
    'wii-wad': ['Nintendo Wii channel (Virtual Console / WiiWare .wad)', 'Wii and GameCube need Dolphin, which has no usable browser build (EmulatorJS measured about one frame per five seconds on the fastest PCs). Wii channel WADs are also Nintendo-encrypted, and this app does not decrypt or extract them. If you own it, play it on a Wii or Wii U, or install it into Dolphin on a PC (Tools → Install WAD to NAND). If you own the original cartridge, a dump of it (.sfc, .nes, .z64…) plays here.'],
    gamecube: ['Nintendo GameCube disc', 'GameCube needs Dolphin, which has no usable browser build. Use Dolphin on a PC.'],
    wii: ['Nintendo Wii disc', 'Wii needs Dolphin, which has no usable browser build. Use Dolphin on a PC.'],
    wiiu: ['Nintendo Wii U title', 'Wii U needs Cemu on a PC.'],
    switch: ['Nintendo Switch title', 'Switch emulation cannot run in a browser, and Switch titles are encrypted.'],
    ps2: ['PlayStation 2 disc', 'PS2 needs PCSX2 on a PC; there is no browser build.'],
    ps3: ['PlayStation 3 title', 'PS3 needs RPCS3 on a PC.'],
    xbox: ['Xbox disc', 'Original Xbox needs xemu on a PC.'],
    '3ds-enc': ['Nintendo 3DS (encrypted)', 'Encrypted 3DS files (.cia / retail .3ds) cannot be used. This app does not decrypt Nintendo content.'],
  };

  const asc = (u8, o, n) => (o + n <= u8.length ? String.fromCharCode(...u8.subarray(o, o + n)) : '');
  const printable = (t) => t.replace(/[^\x20-\x7e]/g, '').trim();
  const extOf = (name) => ((/\.([a-z0-9_]+)$/i.exec(name || '') || [])[1] || '').toLowerCase();
  const extMap = (() => { const m = {}; for (const [k, v] of Object.entries(SYSTEMS)) for (const e of v.ext) m[e] = m[e] || k; return m; })();

  function snesTitle(u8) {
    const off = u8.length % 1024 === 512 ? 512 : 0;
    for (const base of [0x7fc0, 0xffc0, 0x40ffc0]) {
      const o = off + base;
      if (o + 0x20 > u8.length) continue;
      const cpl = u8[o + 0x1c] | (u8[o + 0x1d] << 8), sum = u8[o + 0x1e] | (u8[o + 0x1f] << 8);
      if (((cpl ^ sum) & 0xffff) === 0xffff) { const t = printable(asc(u8, o, 21)); if (t.length >= 2) return t; }
    }
    return null;
  }
  /** Look for a string in the first `limit` bytes. */
  function has(u8, str, limit) {
    const n = Math.min(u8.length, limit || 0x10000) - str.length;
    outer: for (let i = 0; i <= n; i++) { for (let k = 0; k < str.length; k++) if (u8[i + k] !== str.charCodeAt(k)) continue outer; return i; }
    return -1;
  }

  /** Disc images: figure out the console from the volume/system area. */
  function discSystem(u8, ext) {
    const head = (o) => asc(u8, o, 16);
    if (/^SEGA ?SEGASATURN/.test(head(0)) || /^SEGA ?SEGASATURN/.test(head(16))) return 'segaSaturn';
    if (/^SEGADISCSYSTEM/.test(head(0)) || /^SEGADISCSYSTEM/.test(head(16)) || /^SEGA ?SEGAKATANA/.test(head(0))) return /KATANA/.test(head(0)) ? 'dreamcast' : 'segaCD';
    if (u8[0] === 0x01 && u8[1] === 0x5a && u8[2] === 0x5a && u8[3] === 0x5a && u8[4] === 0x5a && u8[5] === 0x5a && u8[6] === 0x01) return '3do';
    if (u8.length > 0x20 && ((u8[0x18] << 24) | (u8[0x19] << 16) | (u8[0x1a] << 8) | u8[0x1b]) >>> 0 === 0x5d1c9ea3) return 'wii';
    if (u8.length > 0x20 && ((u8[0x1c] << 24) | (u8[0x1d] << 16) | (u8[0x1e] << 8) | u8[0x1f]) >>> 0 === 0xc2339f3d) return 'gamecube';
    if (has(u8, 'PSP GAME', 0x10000) >= 0 || has(u8, 'UMD_DATA', 0x60000) >= 0) return 'psp';
    if (has(u8, 'PLAYSTATION', 0xa000) >= 0 && has(u8, 'PlayStation2', 0x60000) < 0 && has(u8, 'BOOT2', 0x60000) < 0) return 'psx';
    if (has(u8, 'BOOT2', 0x60000) >= 0) return 'ps2';
    if (has(u8, 'PC Engine CD-ROM SYSTEM', 0x10000) >= 0) return 'pce';
    if (ext === 'cso') return 'psp';
    return null;
  }

  /** List names inside a ZIP (central directory only; works for deflated archives). */
  function zipNames(u8) {
    try { return RSV.readZip ? RSV.readZip(u8).map((f) => f.name) : []; } catch (e) { return []; }
  }

  /**
   * @returns {{ kind: 'doom'|'emulator'|'unsupported'|'archive'|'unknown', system?: string, label: string,
   *            title?: string, needsBios?: string, threads?: boolean, message: string, inner?: string }}
   */
  function detectGame(u8, name = '') {
    const ext = extOf(name), id4 = asc(u8, 0, 4);
    const be32 = u8.length >= 4 ? ((u8[0] << 24) | (u8[1] << 16) | (u8[2] << 8) | u8[3]) >>> 0 : 0;
    const emu = (system, extra = {}) => {
      const S = SYSTEMS[system];
      return { kind: 'emulator', system, label: S.label, needsBios: S.bios, threads: !!S.threads, message: `${S.label}${extra.title ? ` · "${extra.title}"` : ''}`, ...extra };
    };
    const unsup = (k) => ({ kind: 'unsupported', system: k, label: UNSUPPORTED[k][0], message: UNSUPPORTED[k][1] });
    if (u8.length < 4) return { kind: 'unknown', label: 'Empty file', message: 'The file is empty or truncated.' };

    // ---- Doom-engine WADs (Graphics Overhaul)
    if ((id4 === 'IWAD' || id4 === 'PWAD') && u8.length >= 12) return { kind: 'doom', label: `Doom-engine ${id4}`, message: `${id4}: opens in the Graphics Overhaul renderer.` };
    // ---- other ".wad" formats
    if (be32 === 0x20 && ['Is', 'ib', 'Bk'].includes(asc(u8, 4, 2))) return unsup('wii-wad');
    if (id4 === 'WAD2' || id4 === 'WAD3') return { kind: 'unknown', label: id4 === 'WAD2' ? 'Quake texture WAD' : 'Half-Life texture WAD', message: `This ${id4} file holds textures for ${id4 === 'WAD2' ? 'Quake' : 'Half-Life'} maps. It is not a game you can start on its own.` };

    // ---- cartridge ROMs by magic
    if (id4 === 'NES\x1a') return emu('nes');
    if (id4 === 'FDS\x1a') return emu('nes', { title: 'Famicom Disk System', needsBios: 'required (disksys.rom)' });
    if ([0x80371240, 0x37804012, 0x40123780].includes(be32)) return emu('n64', be32 === 0x80371240 ? { title: printable(asc(u8, 0x20, 20)) } : {});
    if (u8.length > 0x150 && u8[0x104] === 0xce && u8[0x105] === 0xed && u8[0x106] === 0x66 && u8[0x107] === 0x66) return emu('gb', { title: printable(asc(u8, 0x134, 15)) });
    if (u8.length > 0xc0 && u8[0xb2] === 0x96 && u8[4] === 0x24 && u8[5] === 0xff && u8[6] === 0xae && u8[7] === 0x51) return emu('gba', { title: printable(asc(u8, 0xa0, 12)) });
    if (u8.length > 0x200 && u8[0x15c] === 0x56 && u8[0x15d] === 0xcf && ext !== 'gba') return emu('nds', { title: printable(asc(u8, 0, 12)) });
    if (id4 === 'LYNX') return emu('lynx');
    if (asc(u8, 1, 9) === 'ATARI7800') return emu('atari7800');
    if (asc(u8, 0, 4) === 'VBOY' || ext === 'vb') return emu('vb');
    if (u8.length > 0x110 && /^SEGA/.test(asc(u8, 0x100, 4))) return emu(/32X/.test(asc(u8, 0x100, 16)) || ext === '32x' ? 'sega32x' : 'segaMD', { title: printable(asc(u8, 0x150, 48)) });
    if (has(u8, 'TMR SEGA', 0x8000) >= 0) return emu(ext === 'gg' ? 'segaGG' : 'segaMS');
    if (id4 === '3DSX' || (ext === '3ds' && asc(u8, 0x100, 4) === 'NCSD')) return unsup('3ds-enc');
    if (ext === 'cia') return unsup('3ds-enc');
    if (id4 === 'NCA3' || ext === 'nsp' || ext === 'xci' || ext === 'nsz') return unsup('switch');
    if (ext === 'wbfs' || ext === 'rvz' || ext === 'wia') return unsup('wii');
    if (ext === 'gcm' || ext === 'gcz') return unsup('gamecube');
    if (ext === 'wud' || ext === 'wux' || ext === 'rpx') return unsup('wiiu');
    if (ext === 'xiso') return unsup('xbox');

    // ---- archives: decide by what is inside
    if (id4 === 'PK\x03\x04' || id4 === 'PK\x05\x06') {
      const names = zipNames(u8);
      const exts = names.map(extOf);
      const wad = names.find((n) => /\.wad$/i.test(n));
      if (/^(pk3|pk7|ipk3)$/.test(ext)) return { kind: 'unknown', label: 'GZDoom PK3 mod', message: 'PK3 packages are GZDoom mods. Load the Doom IWAD in the Graphics Overhaul and play PK3 mods in GZDoom.' };
      if (wad) return { kind: 'doom', label: 'ZIP containing a WAD', inner: wad, message: `Contains ${wad}: it will be extracted and opened in the Graphics Overhaul.` };
      for (const e of exts) if (extMap[e] && !['exe', 'com', 'bat', 'dosz'].includes(e)) return emu(extMap[e], { title: names[exts.indexOf(e)].split('/').pop() + ' (zipped)' });
      if (exts.some((e) => ['exe', 'com', 'bat'].includes(e)) || ext === 'dosz') return emu('dos', { title: (names.find((n) => /\.(exe|com|bat)$/i.test(n)) || '').split('/').pop() });
      if (exts.some((e) => ['cue', 'iso', 'chd', 'bin', 'img'].includes(e))) return { kind: 'emulator', system: 'psx', label: 'Disc image (zipped)', message: 'Zipped disc image: the system could not be read from inside the ZIP, so PlayStation is assumed. Pick the right system if it is wrong.', guessed: true };
      if (names.length && exts.every((e) => !e || /^[0-9a-z]{1,3}$/.test(e))) return { kind: 'emulator', system: 'arcade', label: SYSTEMS.arcade.label, message: `Arcade ROM set (${names.length} files). The ZIP file name must match the game's MAME/FBNeo short name (for example pacman.zip).`, guessed: true };
      return { kind: 'archive', label: 'ZIP archive', message: 'ZIP archive: nothing recognisable inside. Extract it and load the game file.' };
    }
    if (id4 === '7z\xbc\xaf' || id4 === 'Rar!') {
      if (id4 === '7z\xbc\xaf' && ext === '7z') return { kind: 'emulator', system: extMap[extOf(name.replace(/\.7z$/i, ''))] || 'arcade', label: '7-Zip archive', message: 'EmulatorJS extracts 7z archives itself. The system is guessed from the file name; pick it if wrong.', guessed: true };
      return { kind: 'archive', label: id4 === 'Rar!' ? 'RAR archive' : '7-Zip archive', message: 'Extract the archive first, then load the game file inside.' };
    }

    // ---- SNES by internal header (raw .bin/.sfc dumps have no magic number)
    const isIso = u8.length > 0x9320 && (asc(u8, 0x8001, 5) === 'CD001' || asc(u8, 0x9319, 5) === 'CD001');
    const st = !isIso && u8.length <= 12 * 1048576 ? snesTitle(u8) : null;
    if (st) return emu('snes', { title: st });

    // ---- disc images
    if (['iso', 'bin', 'img', 'cue', 'chd', 'cso', 'pbp', 'mdf', 'ccd', 'toc', 'm3u'].includes(ext) || (u8.length > 0x9320 && (asc(u8, 0x8001, 5) === 'CD001' || asc(u8, 0x9319, 5) === 'CD001'))) {
      const sys = discSystem(u8, ext);
      if (sys && UNSUPPORTED[sys]) return unsup(sys);
      if (sys === 'dreamcast') return { kind: 'unsupported', system: 'dreamcast', label: 'Sega Dreamcast disc', message: 'Dreamcast emulation is not available in EmulatorJS. Use Flycast on a PC.' };
      if (sys) return emu(sys);
      if (ext === 'pbp') return emu('psx', { title: 'PS1 EBOOT' });
      if (ext === 'cue' || ext === 'm3u' || ext === 'toc' || ext === 'ccd') return { kind: 'emulator', system: 'psx', label: 'Disc sheet (.cue)', message: 'A .cue sheet only lists tracks. Zip the .cue together with its .bin files and load the ZIP, or load a single .chd/.pbp. PlayStation is assumed.', guessed: true };
      if (ext === 'chd') return { kind: 'emulator', system: 'psx', label: 'CHD disc image', message: 'CHD hides the system ID inside compressed data. PlayStation is assumed; pick another system if needed.', guessed: true };
      if (ext === 'bin' && u8.length <= 8 * 1048576) return emu('segaMD', { guessed: true, message: 'Raw .bin cartridge: assumed Mega Drive / Genesis. Pick another system if wrong.' });
      return { kind: 'emulator', system: 'psx', label: 'Disc image', message: 'Unknown disc image: PlayStation is assumed. Pick another system if wrong.', guessed: true };
    }

    // ---- by extension
    if (ext === 'sfc' || ext === 'smc') return emu('snes');
    if (ext === 'exe' || ext === 'com') return id4.slice(0, 2) === 'MZ' && ext === 'exe' ? { kind: 'unknown', label: 'DOS/Windows program', message: 'A single .exe is usually not enough. Zip the whole game folder (exe and data files) and load the ZIP to run it in DOSBox Pure. For Doom, load DOOM.WAD/DOOM2.WAD in the Graphics Overhaul instead.' } : emu('dos');
    if (extMap[ext]) return emu(extMap[ext]);
    return { kind: 'unknown', label: 'Unrecognised file', message: `The file type couldn't be recognised from its contents or its .${ext || '?'} extension. If you know the system, pick it from the System menu and press Play.` };
  }

  RSV.GAME_SYSTEMS = SYSTEMS; RSV.UNSUPPORTED_PLATFORMS = UNSUPPORTED; RSV.detectGame = detectGame;
  if (typeof module !== 'undefined') module.exports = RSV;
})();
