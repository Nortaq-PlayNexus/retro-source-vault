#!/usr/bin/env node
/* Retro Source Vault — headless test suite for the graphics overhaul layer.
 * Usage: node tests/run-tests.js            (from the retro-source-vault folder)
 * Verifies: WAD validation, every map builds, player starts, gameplay data is never modified by any
 * render/bake/material step, WAD bytes stay identical, vanilla movement constants, collision rules,
 * and that every gameplay-critical thing has a visible sprite.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const root = path.join(__dirname, '..');
for (const f of ['wad', 'map', 'assets', 'lightbake', 'explorer', 'zip', 'tour', 'romdetect']) require(path.join(root, 'engine', f + '.js'));
const RSV = globalThis.RSV;

let pass = 0, fail = 0;
const results = [];
function test(name, fn) {
  const t0 = Date.now();
  try { fn(); pass++; results.push(`  ✔ ${name} (${Date.now() - t0} ms)`); }
  catch (e) { fail++; results.push(`  ✘ ${name}\n      ${e.message}`); }
}
function assert(c, msg) { if (!c) throw new Error(msg || 'assertion failed'); }
const near = (a, b, eps) => Math.abs(a - b) <= eps;

function loadWad(file) {
  const b = fs.readFileSync(path.join(root, 'wads', file));
  return { ab: b.buffer.slice(b.byteOffset, b.byteOffset + b.length), sha: crypto.createHash('sha256').update(b).digest('hex') };
}
const wadFiles = ['freedoom1.wad', 'freedoom2.wad'].filter((f) => fs.existsSync(path.join(root, 'wads', f)));
assert(wadFiles.length, 'no WADs found in wads/');

test('rejects non-WAD data with a clear error', () => {
  let err = null;
  try { new RSV.WadFile(new TextEncoder().encode('PK\u0003\u0004 definitely a zip').buffer, 'x.zip'); } catch (e) { err = e; }
  assert(err && /not a Doom WAD/.test(err.message) && /ZIP archive/.test(err.message), 'expected a "not a Doom WAD … ZIP archive" error, got: ' + (err && err.message));
  err = null;
  try { new RSV.WadFile(new ArrayBuffer(4), 'tiny'); } catch (e) { err = e; }
  assert(err && /too small/.test(err.message), 'expected size error');
});

test('identifies common non-Doom files (Wii Virtual Console WAD, ROMs, archives) with actionable messages', () => {
  const mk = (n, f) => { const u = new Uint8Array(n); f(u); return u; };
  const cases = [
    ['Space Invaders - The Original Game (USA) (SNES) (Virtual Console).wad', mk(0x4000, (u) => u.set([0, 0, 0, 0x20, 0x49, 0x73, 0, 0])), 'wii-wad', /Wii channel package.*Dolphin/s],
    ['tex.wad', mk(64, (u) => u.set([...'WAD3'].map((c) => c.charCodeAt(0)))), 'quake-wad', /Half-Life/],
    ['mod.pk3', mk(64, (u) => u.set([0x50, 0x4b, 3, 4])), 'zip', /GZDoom/],
    ['game.nes', mk(64, (u) => u.set([0x4e, 0x45, 0x53, 0x1a])), 'nes-rom', /NES/],
    ['game.z64', mk(64, (u) => u.set([0x80, 0x37, 0x12, 0x40])), 'n64-rom', /Nintendo 64/],
    ['game.sfc', mk(0x10000, (u) => { u.set([...'SPACE INVADERS       '].map((c) => c.charCodeAt(0)), 0x7fc0); u.set([0x34, 0x12, 0xcb, 0xed], 0x7fdc); }), 'snes-rom', /SPACE INVADERS/],
    ['doom.exe', mk(64, (u) => u.set([0x4d, 0x5a])), 'exe', /DOOM2\.WAD/],
    ['mystery.wad', mk(64, (u) => u.set([1, 2, 3, 4])), 'unknown', /01 02 03 04/],
  ];
  for (const [name, u8, kind, re] of cases) {
    let err = null; try { new RSV.WadFile(u8.buffer, name); } catch (e) { err = e; }
    assert(err, `${name}: should be rejected`);
    assert(err.fileKind === kind, `${name}: detected ${err.fileKind}, expected ${kind}`);
    assert(re.test(err.message) && /not a Doom WAD/.test(err.message) && err.title, `${name}: unhelpful message: ${err.message}`);
  }
});

test('rejects corrupt directory', () => {
  const b = new Uint8Array(16); b.set([73, 87, 65, 68]); new DataView(b.buffer).setInt32(4, 1000, true); new DataView(b.buffer).setInt32(8, 12, true);
  let err = null; try { new RSV.WadFile(b.buffer, 'bad.wad'); } catch (e) { err = e; }
  assert(err && /corrupt directory/.test(err.message), 'expected corrupt directory error');
});

for (const file of wadFiles) {
  const { ab, sha } = loadWad(file);
  const res = new RSV.ResourceSet([new RSV.WadFile(ab, file)]);
  const report = RSV.inspectWad(res);
  const assets = new RSV.Assets(res);
  const matCache = new Map();
  const materials = (key) => {
    if (matCache.has(key)) return matCache.get(key);
    const isFlat = key.startsWith('F:'), name = key.slice(2);
    const img = isFlat ? assets.flat(name) : assets.texture(name);
    const m = RSV.classifyMaterial(name, isFlat, img ? assets.averageColor(img) : [0.5, 0.5, 0.5]);
    matCache.set(key, m); return m;
  };

  test(`${file}: inspection report (${report.game}, ${report.mapCount} maps)`, () => {
    assert(report.valid && report.mapCount > 0, 'no maps');
    assert(report.textures > 0 && report.flats > 0 && report.spriteLumps > 0, 'missing graphics');
    assert(report.palettes >= 1 && report.colormaps >= 32, 'missing PLAYPAL/COLORMAP');
    assert(report.engineNotes.some((n) => /data only/.test(n)), 'report must state that a WAD has no engine logic');
  });

  const maps = res.maps();
  for (const entry of maps) {
    test(`${file} ${entry.name}: parse, geometry, start, render data never mutates gameplay data`, () => {
      const map = RSV.parseMap(entry);
      assert(!map.nodeProblem, map.nodeProblem);
      const h0 = RSV.gameplayHash(map);
      assert(Object.isFrozen(map) && Object.isFrozen(map.sectors[0]) && Object.isFrozen(map.lines[0]), 'map data must be frozen');
      const geo = RSV.buildGeometry(map, (n) => assets.texInfo(n));
      // geometry sanity
      for (const part of [geo.solid, geo.masked, geo.sky]) for (let i = 0; i < part.data.length; i++) if (!Number.isFinite(part.data[i])) throw new Error('NaN in vertex data');
      const ok = geo.polys.filter((p) => p && p.length >= 3).length / Math.max(1, geo.polys.length);
      assert(ok > 0.98, `only ${(ok * 100).toFixed(1)}% subsectors produced polygons`);
      // every sector gets floor geometry
      const covered = geo.sectorPolys.filter((p) => p.length).length;
      assert(covered / map.sectors.length > 0.97, `floor coverage ${covered}/${map.sectors.length}`);
      // bake at several qualities + materials + explorer → gameplay data unchanged
      for (const cell of [32, 16]) RSV.bakeLightmap(map, geo, materials, { cell, maxDim: 512 });
      const start = map.things.find((t) => t.type === 1);
      assert(start, 'no player 1 start');
      const ex = new RSV.Explorer(map, geo.query);
      assert(ex.x === start.x && ex.y === start.y && near(ex.yaw, start.angle * Math.PI / 180, 1e-9), 'spawn must equal the original player 1 start');
      const s = map.sectors[geo.query.sectorAt(start.x, start.y)];
      assert(ex.z === s.floor, 'spawn height must be the start sector floor');
      for (let i = 0; i < 70; i++) ex.tic({ forward: 1, strafe: 0.3, run: i > 30, up: 0, turn: 0.01, look: 0 });
      assert(RSV.gameplayHash(map) === h0, 'gameplay data hash changed!');
      let threw = false; try { (function () { 'use strict'; map.sectors[0].floor = 999; })(); } catch (e) { threw = true; }
      assert(threw, 'mutating gameplay data must throw');
    });
  }

  test(`${file}: every gameplay-critical thing (monsters, weapons, ammo, health, armour, keys) has a visible sprite`, () => {
    const missing = new Set();
    for (const entry of maps) {
      const map = RSV.parseMap(entry);
      for (const t of map.things) {
        const def = RSV.THING_SPRITES[t.type];
        if (!def || !(def[2].includes('m') || def[2].includes('k'))) continue;
        const rots = RSV.spriteRotations(assets, def[0], def[1]);
        if (!rots || rots.some((r) => !assets.sprite(r.lump))) missing.add(`${t.type}:${def[0]}${def[1]}`);
      }
    }
    assert(!missing.size, 'missing sprites: ' + [...missing].join(', '));
  });

  test(`${file}: hazard floors stay flagged and doors/switches/exits keep their original texture`, () => {
    const all = [...assets.flatLumps.keys()];
    for (const n of all.filter((n) => /^NUKAGE|^LAVA|^BLOOD/.test(n))) { const m = materials('F:' + n); assert(m.mat === RSV.MAT.LIQUID && m.hazard, n + ' must be a hazard liquid'); }
    for (const n of assets.texOrder.filter((n) => /^SW[12]|^EXIT|^DOOR|^BIGDOOR/.test(n))) { const m = materials('W:' + n); assert(m.mat === RSV.MAT.KEEP && m.keep >= 0.8, n + ' must keep original visuals'); }
  });

  test(`${file}: animated texture tables resolve`, () => {
    const an = RSV.buildAnimations(assets);
    assert(an.size > 0, 'no animations found');
    for (const [k, frames] of an) assert(frames.includes(k) && frames.length >= 2, 'bad animation ' + k);
  });

  test(`${file}: WAD bytes are byte-identical after all processing`, () => {
    const after = crypto.createHash('sha256').update(Buffer.from(ab)).digest('hex');
    assert(after === sha, 'WAD buffer changed!');
    const disk = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'wads', file))).digest('hex');
    assert(disk === sha, 'WAD on disk changed!');
  });
}

/* ---------- synthetic maps for exact movement/collision checks ---------- */
function synthMap(sectors, verts, lines) {
  const sides = [];
  const L = lines.map(([v1, v2, fs, bs, flags]) => {
    const front = sides.push({ xoff: 0, yoff: 0, upper: '-', lower: '-', middle: bs === undefined ? 'X' : '-', sector: fs }) - 1;
    let back = -1;
    if (bs !== undefined) back = sides.push({ xoff: 0, yoff: 0, upper: '-', lower: '-', middle: '-', sector: bs }) - 1;
    return { v1, v2, flags: flags || 0, special: 0, tag: 0, front, back };
  });
  return Object.freeze({
    name: 'TEST', format: 'doom', vx: Float64Array.from(verts.map((v) => v[0])), vy: Float64Array.from(verts.map((v) => v[1])),
    sectors: sectors.map(([floor, ceil]) => ({ floor, ceil, floorPic: 'X', ceilPic: 'X', light: 160, special: 0, tag: 0 })),
    sides, lines: L, things: [{ x: 0, y: 0, z: 0, angle: 0, type: 1, flags: 7 }], segs: [], ssectors: [], nodes: [],
  });
}

test('walking/running terminal speed matches vanilla thrust & friction (8.33 / 16.67 units per tic)', () => {
  // clockwise in Doom space so the front (right) side faces inwards
  const m = synthMap([[0, 128]], [[-4000, -4000], [-4000, 4000], [4000, 4000], [4000, -4000]], [[0, 1, 0], [1, 2, 0], [2, 3, 0], [3, 0, 0]]);
  const q = new RSV.MapQuery(m);
  for (const [run, expect] of [[false, 25 * 2048 / 65536 / (1 - RSV.PLAYER.FRICTION)], [true, 50 * 2048 / 65536 / (1 - RSV.PLAYER.FRICTION)]]) {
    const ex = new RSV.Explorer(m, q);
    ex.x = -3000;
    for (let i = 0; i < 150; i++) ex.tic({ forward: 1, strafe: 0, run, up: 0, turn: 0, look: 0 });
    const x0 = ex.x; ex.tic({ forward: 1, strafe: 0, run, up: 0, turn: 0, look: 0 });
    const v = ex.x - x0;
    assert(near(v * RSV.PLAYER.FRICTION, expect * RSV.PLAYER.FRICTION, 0.05) || near(v, expect, 0.6), `speed ${v.toFixed(3)} vs expected ${expect.toFixed(3)}`);
  }
});

test('collision: one-sided walls stop the player at radius 16', () => {
  const m = synthMap([[0, 128]], [[-512, -512], [-512, 512], [512, 512], [512, -512]], [[0, 1, 0], [1, 2, 0], [2, 3, 0], [3, 0, 0]]);
  const ex = new RSV.Explorer(m, new RSV.MapQuery(m));
  for (let i = 0; i < 200; i++) ex.tic({ forward: 1, strafe: 0, run: true, up: 0, turn: 0, look: 0 });
  assert(ex.x <= 512 - 16 + 1e-6 && ex.x > 512 - 16 - 30, `stopped at x=${ex.x}`);
});

function stepMap(stepHeight, ceil = 128) {
  // sector 0: x<0, sector 1: x>=0 raised by stepHeight; shared two-sided line at x=0
  return synthMap([[0, 128], [stepHeight, ceil]],
    [[-512, -256], [-512, 256], [0, 256], [0, -256], [512, 256], [512, -256]],
    [[0, 1, 0], [1, 2, 0], [3, 0, 0], [2, 3, 0, 1], [2, 4, 1], [4, 5, 1], [5, 3, 1]]);
}
test('collision: 24-unit steps are climbable, 25-unit steps block (MAXSTEP)', () => {
  for (const [h, should] of [[24, true], [25, false]]) {
    const m = stepMap(h);
    const ex = new RSV.Explorer(m, new RSV.MapQuery(m));
    ex.x = -200; ex.y = 0; ex.z = 0; ex.floorZ = 0;
    for (let i = 0; i < 120; i++) ex.tic({ forward: 1, strafe: 0, run: false, up: 0, turn: 0, look: 0 });
    assert((ex.x > 16) === should, `step ${h}: x=${ex.x.toFixed(1)} expected ${should ? 'to climb' : 'to block'}`);
    if (should) assert(ex.z === 24, 'player z should be 24 after climbing');
  }
});
test('collision: openings lower than 56 units block (player height)', () => {
  const m = stepMap(0, 55);
  const ex = new RSV.Explorer(m, new RSV.MapQuery(m));
  ex.x = -200; ex.y = 0;
  for (let i = 0; i < 120; i++) ex.tic({ forward: 1, strafe: 0, run: false, up: 0, turn: 0, look: 0 });
  assert(ex.x < 0, 'should not pass a 55-unit opening');
});
test('collision: ML_BLOCKING lines block even when two-sided', () => {
  const base = stepMap(0);
  const lines = base.lines.map((l, i) => (i === 3 ? { ...l, flags: 1 } : l));
  const m = Object.freeze({ ...base, lines });
  const ex = new RSV.Explorer(m, new RSV.MapQuery(m));
  ex.x = -200; ex.y = 0;
  for (let i = 0; i < 120; i++) ex.tic({ forward: 1, strafe: 0, run: true, up: 0, turn: 0, look: 0 });
  assert(ex.x < 0, 'blocking line must stop the player');
});

test('zip writer: stored entries round-trip with valid CRC-32 (PK3/gallery/bundle container)', () => {
  const z = new RSV.ZipWriter();
  const big = new Uint8Array(70000).map((_, i) => (i * 31) & 255);
  z.add('GLDEFS.txt', 'material texture "X" {}'); z.add('hires/X.png', big); z.add('materials/normalmaps/X.png', new Uint8Array(0));
  const f = RSV.readZip(z.build());
  assert(f.length === 3 && f.every((x) => x.crcOk), 'bad zip');
  assert(f[1].data.length === 70000 && f[1].data[69999] === big[69999], 'data mismatch');
  assert(RSV.crc32(new TextEncoder().encode('123456789')) === 0xcbf43926, 'CRC-32 check value');
  let dup = false; try { z.add('hires/X.png', 'a'); } catch (e) { dup = true; } assert(dup, 'duplicate names must be rejected');
});

for (const file of wadFiles) {
  test(`${file}: auto tour plans a valid route on every map and never touches gameplay data`, () => {
    const res = new RSV.ResourceSet([new RSV.WadFile(loadWad(file).ab, file)]);
    let total = 0, rich = 0;
    for (const m of res.maps()) {
      const map = RSV.parseMap(m), q = new RSV.MapQuery(map);
      const h0 = RSV.gameplayHash(map);
      const start = map.things.find((t) => t.type === 1);
      const tour = new RSV.Tour(map, q, start);
      assert(tour.samples.length >= 2 && isFinite(tour.length), `${m.name}: no route`);
      let c; for (let i = 0; i < 200; i++) c = tour.update(1 / 30);
      assert([c.x, c.y, c.z, c.yaw, c.pitch].every(Number.isFinite), `${m.name}: non-finite camera`);
      const inside = tour.samples.filter((s) => q.sectorAt(s.x, s.y) >= 0).length / tour.samples.length;
      assert(inside > 0.97, `${m.name}: route leaves the map (${inside})`);
      assert(tour.viewpoints(6).length === 6, 'viewpoints');
      assert(RSV.gameplayHash(map) === h0, `${m.name}: gameplay hash changed`);
      total++; if (tour.plan.sectors.length >= 5) rich++;
    }
    assert(rich / total > 0.7, `only ${rich}/${total} maps got a multi-room tour`);
  });
}

/* ---------------- Play Any Game: file detection ---------------- */
{
  const buf = (n) => new Uint8Array(n);
  const put = (u8, o, bytes) => { for (let i = 0; i < bytes.length; i++) u8[o + i] = typeof bytes === 'string' ? bytes.charCodeAt(i) : bytes[i]; return u8; };
  const det = (u8, name) => RSV.detectGame(u8, name);
  test('detectGame: cartridge ROMs are routed to the right EmulatorJS core', () => {
    const rom = fs.readFileSync(path.join(root, 'tests', 'roms', 'rsv-colour-test.nes'));
    const cases = [
      [new Uint8Array(rom), 'rsv-colour-test.nes', 'nes'],
      [put(buf(64), 0, [0x80, 0x37, 0x12, 0x40]), 'x.bin', 'n64'],
      [put(put(buf(0x200), 0x104, [0xce, 0xed, 0x66, 0x66]), 0x134, 'TESTGAME'), 'x.dat', 'gb'],
      [put(put(buf(0x200), 4, [0x24, 0xff, 0xae, 0x51]), 0xb2, [0x96]), 'x.rom', 'gba'],
      [put(buf(0x400), 0x100, 'SEGA MEGA DRIVE '), 'x.dat', 'segaMD'],
      [put(buf(0x400), 0x100, 'SEGA 32X        '), 'x.32x', 'sega32x'],
      [put(buf(0x8000), 0x7ff0, 'TMR SEGA'), 'x.sms', 'segaMS'],
      [put(buf(0x8000), 0x7ff0, 'TMR SEGA'), 'x.gg', 'segaGG'],
      [buf(32768), 'game.pce', 'pce'], [buf(4096), 'x.a26', 'atari2600'], [buf(4096), 'x.ws', 'ws'], [buf(4096), 'x.d64', 'c64'], [buf(4096), 'x.adf', 'amiga'],
    ];
    // SNES with a valid internal header (checksum ^ complement == 0xFFFF)
    const snes = put(buf(0x10000), 0x7fc0, 'SUPER TEST GAME      '); put(snes, 0x7fdc, [0x34, 0x12, 0xcb, 0xed]);
    cases.push([snes, 'whatever.bin', 'snes']);
    for (const [u8, name, sys] of cases) { const d = det(u8, name); assert(d.kind === 'emulator' && d.system === sys, `${name}: expected ${sys}, got ${d.kind}/${d.system}`); }
    assert(det(snes, 'whatever.bin').title === 'SUPER TEST GAME', 'SNES internal title');
  });
  test('detectGame: Doom WADs go to the overhaul, other platforms get an honest explanation', () => {
    const iwad = loadWad(wadFiles[0]).ab;
    assert(det(new Uint8Array(iwad), 'freedoom.wad').kind === 'doom', 'IWAD → doom');
    const wii = put(buf(64), 0, [0, 0, 0, 0x20, 0x49, 0x73]);
    const d = det(wii, 'Space Invaders (Virtual Console).wad');
    assert(d.kind === 'unsupported' && /Dolphin/.test(d.message) && /does not decrypt/.test(d.message), 'Wii WAD explanation');
    assert(det(buf(64), 'game.nsp').kind === 'unsupported', 'Switch');
    assert(det(buf(64), 'game.rvz').kind === 'unsupported', 'Wii disc');
    const gc = put(buf(0x9400), 0x1c, [0xc2, 0x33, 0x9f, 0x3d]);
    assert(det(gc, 'game.iso').system === 'gamecube', 'GameCube ISO magic');
    const ps1 = put(put(buf(0x9400), 0x8001, 'CD001'), 0x8008, 'PLAYSTATION');
    assert(det(ps1, 'game.iso').system === 'psx', 'PS1 ISO');
    const sat = put(buf(0x9400), 0, 'SEGA SEGASATURN ');
    assert(det(sat, 'game.iso').system === 'segaSaturn', 'Saturn');
    assert(det(put(buf(64), 0, 'WAD3'), 'halflife.wad').kind === 'unknown', 'WAD3');
    assert(det(buf(64), 'mystery.xyz').kind === 'unknown', 'unknown');
  });
  test('detectGame: ZIP archives are classified by their contents', () => {
    const mk = (files) => { const z = new RSV.ZipWriter(); for (const [n, d] of files) z.add(n, d); const b = z.build(); return b instanceof Uint8Array ? b : new Uint8Array(b instanceof Blob ? [] : b); };
    const zipNes = mk([['roms/Game.nes', new Uint8Array(32)]]);
    const zu8 = zipNes instanceof Uint8Array ? zipNes : new Uint8Array(zipNes);
    assert(det(zu8, 'Game.zip').system === 'nes', 'zip with .nes → nes');
    const zWad = mk([['maps/MYMOD.WAD', new Uint8Array(32)]]);
    const d = det(zWad instanceof Uint8Array ? zWad : new Uint8Array(zWad), 'mod.zip');
    assert(d.kind === 'doom' && d.inner === 'maps/MYMOD.WAD', 'zip with wad → doom + inner');
    const zArc = mk([['pacman.6e', new Uint8Array(32)], ['pacman.6f', new Uint8Array(32)], ['82s123.7f', new Uint8Array(32)]]);
    assert(det(zArc instanceof Uint8Array ? zArc : new Uint8Array(zArc), 'pacman.zip').system === 'arcade', 'arcade set');
    const zDos = mk([['GAME/GAME.EXE', new Uint8Array(32)], ['GAME/DATA.DAT', new Uint8Array(32)]]);
    assert(det(zDos instanceof Uint8Array ? zDos : new Uint8Array(zDos), 'game.zip').system === 'dos', 'dos zip');
  });
}

console.log(results.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
