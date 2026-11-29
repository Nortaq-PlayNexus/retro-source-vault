#!/usr/bin/env node
/* Retro Source Vault — browser integration test (Playwright + Chromium).
 * Usage:
 *   python3 tools/serve.py 8000             (in retro-source-vault/, separate terminal; plain http.server works too)
 *   npm i playwright && npx playwright install chromium
 *   node tests/browser-test.mjs [baseUrl] [--quick]
 * Writes comparison screenshots to tests/output/.
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, 'output');
fs.mkdirSync(outDir, { recursive: true });
const base = process.argv.find((a) => a.startsWith('http')) || 'http://localhost:8000';
const quick = process.argv.includes('--quick');

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
const defaultsSnapshot = { checked: false };
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));

let pass = 0, fail = 0;
const log = [];
async function test(name, fn) {
  const t0 = Date.now();
  try { await fn(); pass++; log.push(`  ✔ ${name} (${Date.now() - t0} ms)`); }
  catch (e) { fail++; log.push(`  ✘ ${name}\n      ${e.message}`); }
  console.log(log[log.length - 1]);
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const waitLoaded = () => page.waitForFunction(() => window.RSVApp && RSVApp.state.map && !RSVApp.state.loading, null, { timeout: 180000 });
const errVisible = () => page.evaluate(() => (document.querySelector('#error').hidden ? null : document.querySelector('#error-detail').textContent));
const frames = (n = 2) => page.evaluate((n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
const coverage = () => page.evaluate(() => RSVApp.state.renderer.sampleCanvas());

await test('page boots, WebGL2 renderer initialises, bundled WAD loads without a backend', async () => {
  await page.goto(`${base}/enhanced-game.html?wad=freedoom2.wad&map=MAP01`);
  await waitLoaded();
  assert(!(await errVisible()), await errVisible());
});

await test('defaults are the ultra-realistic preset with TAA, auto quality and the download button locked until enhanced', async () => {
  const d = await page.evaluate(() => ({ ...RSVApp.DEFAULTS }));
  assert(d.preset === 'ultra' && d.taa && d.autoQuality && d.dynamicRes && d.reflections === 2 && d.ao === 2 && d.fog === 3 && d.shadows === 3, JSON.stringify(d));
  await frames(3);
  const ready = await page.evaluate(() => !document.querySelector('#btn-download').disabled && document.querySelector('#btn-download').classList.contains('ready'));
  assert(ready, 'download button should be unlocked after the first enhanced frame');
  // the long per-map sweep below runs on the high preset without auto quality (software GL is slow)
  await page.evaluate(() => { Object.assign(RSVApp.settings, RSVApp.PRESETS.high, { preset: 'high', autoQuality: false, dynamicRes: false }); });
});

await test('shows a clear error for a missing WAD', async () => {
  await page.evaluate(() => RSVApp.loadBundled('does-not-exist.wad'));
  const e = await errVisible();
  assert(e && /HTTP 404/.test(e), 'expected HTTP 404 message, got: ' + e);
  await page.evaluate(() => (document.querySelector('#error').hidden = true));
});

await test('shows a clear error for a non-WAD file', async () => {
  await page.evaluate(() => RSVApp.loadWads([{ name: 'fake.wad', buffer: new TextEncoder().encode('hello world, not a wad').buffer }]));
  const e = await errVisible();
  assert(e && /not a Doom WAD/.test(e), 'got: ' + e);
  await page.evaluate(() => (document.querySelector('#error').hidden = true));
  // a Wii Virtual Console channel WAD gets a specific explanation and title
  await page.evaluate(() => { const u = new Uint8Array(4096); u.set([0, 0, 0, 0x20, 0x49, 0x73, 0, 0]); return RSVApp.loadWads([{ name: 'Space Invaders - The Original Game (USA) (SNES) (Virtual Console).wad', buffer: u.buffer }]); });
  const t = await page.evaluate(() => document.querySelector('#error-title').textContent);
  const e2 = await errVisible();
  assert(/Wii WAD/.test(t) && /Wii channel package/.test(e2) && !/\?\?\?/.test(e2), `title=${t} detail=${e2}`);
  await page.evaluate(() => (document.querySelector('#error').hidden = true));
});

for (const wad of ['freedoom1.wad', 'freedoom2.wad']) {
  await page.evaluate((w) => RSVApp.loadBundled(w), wad);
  await waitLoaded();
  let maps = await page.evaluate(() => RSVApp.state.res.maps().map((m) => m.name));
  if (quick) maps = maps.slice(0, 2);
  for (const name of maps) {
    await test(`${wad} ${name}: loads; original + enhanced render; gameplay hash identical across renderers`, async () => {
      await page.evaluate((n) => RSVApp.loadMap(n), name);
      await waitLoaded();
      const e = await errVisible(); assert(!e, e);
      const h0 = await page.evaluate(() => RSV.gameplayHash(RSVApp.state.map));
      await page.evaluate(() => { RSVApp.settings.mode = 0; }); await frames(2);
      const c0 = await coverage();
      await page.evaluate(() => { RSVApp.settings.mode = 1; }); await frames(2);
      const c1 = await coverage();
      const h1 = await page.evaluate(() => RSV.gameplayHash(RSVApp.state.map));
      assert(h0 === h1, 'gameplay hash changed between renderers');
      assert(c0.coverage > 0.01, `original renderer produced an empty frame (${c0.coverage})`);
      assert(c1.coverage > 0.01, `enhanced renderer produced an empty frame (${c1.coverage})`);
      // gameplay-critical things are all submitted for drawing in enhanced mode
      const vis = await page.evaluate(() => {
        const R = RSVApp.state.renderer, scn = R.scene;
        const cam = { ...RSVApp.state.explorer.camera(0), skill: 4 };
        const g = R._spriteGeometry(cam, true);
        const expected = scn.things.filter((t) => !(t.rawFlags & 16) && (!(t.rawFlags & 7) || (t.rawFlags & 4)) && scn.atlas.info.get(t.rots[0].lump)).length;
        return { drawn: g.sprites.length / RSV.STRIDE / 6, expected };
      });
      assert(vis.drawn === vis.expected, `sprites drawn ${vis.drawn} != expected ${vis.expected}`);
      if (name === maps[0]) {
        await page.evaluate(() => { RSVApp.settings.mode = 2; RSVApp.settings.split = 0.5; }); await frames(2);
        await page.screenshot({ path: path.join(outDir, `${wad.replace('.wad', '')}-${name}-split.png`) });
        await page.evaluate(() => { RSVApp.settings.mode = 1; });
      }
    });
  }
}

await test('save/load position round-trips through IndexedDB', async () => {
  const before = await page.evaluate(async () => {
    const e = RSVApp.state.explorer; e.x += 32; e.prev = e.snapshot();
    document.querySelector('#btn-save').click(); await new Promise((r) => setTimeout(r, 400));
    return { x: e.x, y: e.y };
  });
  const after = await page.evaluate(async () => {
    const e = RSVApp.state.explorer; e.x += 500; e.y += 500;
    document.querySelector('#btn-load').click(); await new Promise((r) => setTimeout(r, 400));
    return { x: e.x, y: e.y };
  });
  assert(Math.abs(before.x - after.x) < 1e-6 && Math.abs(before.y - after.y) < 1e-6, `restored ${JSON.stringify(after)} vs saved ${JSON.stringify(before)}`);
});

await test('window resizing resizes the canvas and render targets', async () => {
  await page.setViewportSize({ width: 640, height: 360 }); await frames(3);
  const a = await page.evaluate(() => [RSVApp.state.renderer.canvas.width, RSVApp.state.renderer.stats.internal[0]]);
  await page.setViewportSize({ width: 400, height: 300 }); await frames(3);
  const b = await page.evaluate(() => [RSVApp.state.renderer.canvas.width, RSVApp.state.renderer.stats.internal[0]]);
  assert(a[0] !== b[0] && a[1] !== b[1], `canvas did not resize: ${a} → ${b}`);
});

await test('low and ultra presets render without errors (ultra caps at the max internal resolution)', async () => {
  for (const p of ['low', 'ultra']) {
    await page.evaluate((p) => { Object.assign(RSVApp.settings, RSVApp.PRESETS[p], { preset: p, maxRes: '1080' }); }, p);
    await frames(3);
    const e = await errVisible(); assert(!e, e);
  }
  const s = await page.evaluate(() => RSVApp.state.renderer.stats.internal);
  assert(s[0] <= 1920 && s[1] <= 1080, 'internal resolution exceeded cap');
  await page.evaluate(() => Object.assign(RSVApp.settings, RSVApp.PRESETS.high, { preset: 'high' }));
});


await test('ultra, cinematic and low presets render; TAA on/off both work', async () => {
  for (const [p, taa] of [['ultra', true], ['cinematic', true], ['ultra', false], ['low', false]]) {
    await page.evaluate(([p, taa]) => { Object.assign(RSVApp.settings, RSVApp.PRESETS[p], { preset: p, taa, maxRes: '1080', mode: 1 }); }, [p, taa]);
    await frames(3);
    const e = await errVisible(); assert(!e, `${p}/taa=${taa}: ${e}`);
    const c = await coverage(); assert(c.coverage > 0.5, `${p}: blank frame (${c.coverage})`);
  }
  await page.evaluate(() => Object.assign(RSVApp.settings, RSVApp.PRESETS.high, { preset: 'high', taa: true }));
});

const dl = async (selector, prep) => {
  if (prep) await page.evaluate(prep);
  await page.evaluate(() => { document.querySelector('#downloads').hidden = false; });
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 600000 }), page.click(selector)]);
  const file = path.join(outDir, 'dl-' + d.suggestedFilename());
  await d.saveAs(file);
  return { name: d.suggestedFilename(), file, bytes: fs.readFileSync(file) };
};
const pngSize = (b) => [b.readUInt32BE(16), b.readUInt32BE(20)];

await test('Download panel: supersampled photo PNG at the chosen resolution', async () => {
  await page.evaluate(() => { const s = document.querySelector('#dl-photo-res'); s.innerHTML += '<option value="640x360">640x360</option>'; s.value = '640x360'; });
  const r = await dl('#dl-photo');
  assert(r.bytes.slice(1, 4).toString() === 'PNG', 'not a PNG');
  assert(pngSize(r.bytes).join('x') === '640x360', 'size ' + pngSize(r.bytes));
  assert(/enhanced-640x360\.png$/.test(r.name), r.name);
});

await test('Download panel: before/after comparison PNG', async () => {
  const r = await dl('#dl-compare');
  const [w, h] = pngSize(r.bytes);
  assert(w === 1920 * 2 + 8 && h === 1080, `comparison size ${w}x${h}`);
});

await test('Download panel: GZDoom .pk3 is a valid archive with GLDEFS, hires albedo, normal/specular maps (WAD untouched)', async () => {
  const before = await page.evaluate(() => [RSV.gameplayHash(RSVApp.state.map), RSVApp.state.wadHashes[0].sha256]);
  const r = await dl('#dl-pk3', () => { document.querySelector('#dl-pk3-scale').value = '2'; document.querySelector('#dl-pk3-scope').value = 'map'; });
  assert(/\.pk3$/.test(r.name), r.name);
  const info = await page.evaluate((b64) => {
    const u8 = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const f = RSV.readZip(u8);
    const g = new TextDecoder().decode(f.find((x) => x.name === 'GLDEFS.txt').data);
    return { n: f.length, crc: f.every((x) => x.crcOk), hires: f.filter((x) => x.name.startsWith('hires/')).length, nrm: f.filter((x) => x.name.startsWith('materials/normalmaps/')).length,
      spec: f.filter((x) => x.name.startsWith('materials/specular/')).length, mats: (g.match(/^material (texture|flat) "/gm) || []).length, png: f.filter((x) => x.name.endsWith('.png')).every((x) => x.data[1] === 0x50) };
  }, r.bytes.toString('base64'));
  assert(info.crc && info.png, 'corrupt entries');
  assert(info.hires > 10 && info.nrm > 10 && info.spec === info.nrm && info.mats === info.nrm, JSON.stringify(info));
  const after = await page.evaluate(async () => {
    const h = RSVApp.state.wadHashes[0]; const d = await crypto.subtle.digest('SHA-256', h.buffer);
    return [RSV.gameplayHash(RSVApp.state.map), [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')];
  });
  assert(before[0] === after[0] && before[1] === after[1], 'export modified gameplay data or the WAD');
});

await test('Download panel: offline bundle contains the renderer, byte-identical WAD and start scripts', async () => {
  const r = await dl('#dl-bundle');
  const info = await page.evaluate(async (b64) => {
    const u8 = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const f = RSV.readZip(u8);
    const wad = f.find((x) => /^wads\/.*\.wad$/.test(x.name));
    const d = await crypto.subtle.digest('SHA-256', wad.data.slice());
    return { names: f.map((x) => x.name), sha: [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join(''), want: RSVApp.state.wadHashes[0].sha256, inlined: !new TextDecoder().decode(f.find((x) => x.name === 'enhanced-game.html').data).includes('src="engine/') };
  }, r.bytes.toString('base64'));
  for (const n of ['enhanced-game.html', 'start-windows.bat', 'start-mac-linux.sh', 'README.txt']) assert(info.names.includes(n), 'missing ' + n);
  assert(info.sha === info.want, 'bundled WAD differs from the loaded WAD');
  assert(info.inlined, 'bundle HTML still references external engine scripts');
});

await test('automatic gallery ZIP renders before/after pairs along the tour route', async () => {
  const r = await dl('#dl-gallery', () => { RSVApp.state.galleryRes = [320, 180]; document.querySelector('#dl-gal-scope').value = 'map'; });
  const names = await page.evaluate((b64) => RSV.readZip(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))).map((x) => x.name), r.bytes.toString('base64'));
  assert(names.filter((n) => /-enhanced\.png$/.test(n)).length === 8 && names.filter((n) => /-original\.png$/.test(n)).length === 8, names.join(','));
});

await test('flythrough video recording produces a WebM download', async () => {
  const ok = await page.evaluate(() => typeof MediaRecorder !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream);
  if (!ok) { log.push('      (MediaRecorder unavailable in this browser: skipped)'); return; }
  const r = await dl('#dl-video', () => { document.querySelector('#dl-video-len').innerHTML = '<option value="3">3</option>'; document.querySelector('#dl-video-tour').checked = true; });
  assert(/flythrough\.(webm|mp4)$/.test(r.name) && r.bytes.length > 1000, `${r.name} ${r.bytes.length} bytes`);
  await page.evaluate(() => RSVApp.stopTour(true));
});

await test('auto tour plans a route, moves the camera and hands control back on input', async () => {
  await page.evaluate(() => (RSVApp.state.mapName === 'MAP01' ? null : RSVApp.loadMap('MAP01'))); await waitLoaded();
  const a = await page.evaluate(async () => {
    RSVApp.state.explorer.spawn(); RSVApp.state.lastCam = RSVApp.state.explorer.snapshot();
    RSVApp.startTour(); const t = RSVApp.state.tour; const p0 = { x: t.cam.x, y: t.cam.y };
    await new Promise((r) => setTimeout(r, 3000));
    return { rooms: t.plan.sectors.length, moved: Math.hypot(t.cam.x - p0.x, t.cam.y - p0.y), active: !!RSVApp.state.tour };
  });
  assert(a.active && a.rooms >= 3 && a.moved > 1, JSON.stringify(a));
  await page.keyboard.press('KeyW');
  const stopped = await page.evaluate(() => !RSVApp.state.tour);
  assert(stopped, 'movement input should stop the tour');
});

await test('view link round-trips map, mode and camera position', async () => {
  const link = await page.evaluate(() => { const e = RSVApp.state.explorer; e.x += 64; e.tryMove(e.x, e.y); e.prev = e.snapshot(); RSVApp.state.lastCam = e.snapshot(); return RSVApp.viewLink(); });
  const want = await page.evaluate(() => [Math.round(RSVApp.state.explorer.x), Math.round(RSVApp.state.explorer.y), RSVApp.state.mapName]);
  const p2 = await browser.newPage({ viewport: { width: 320, height: 180 } });
  await p2.goto(link);
  await p2.waitForFunction(() => window.RSVApp && RSVApp.state.map && !RSVApp.state.loading, null, { timeout: 180000 });
  const got = await p2.evaluate(() => [Math.round(RSVApp.state.explorer.x), Math.round(RSVApp.state.explorer.y), RSVApp.state.mapName]);
  await p2.close();
  assert(JSON.stringify(got) === JSON.stringify(want), `${got} vs ${want}`);
});

await test('original/enhanced/split toggle via keyboard (Tab)', async () => {
  const m0 = await page.evaluate(() => RSVApp.settings.mode);
  await page.keyboard.press('Tab');
  const m1 = await page.evaluate(() => RSVApp.settings.mode);
  assert(m1 === (m0 + 1) % 3, `mode ${m0} → ${m1}`);
});

await test('fullscreen request works (or fails gracefully)', async () => {
  const r = await page.evaluate(async () => { try { await document.querySelector('#app').requestFullscreen(); const ok = !!document.fullscreenElement; await document.exitFullscreen(); return ok ? 'ok' : 'no-element'; } catch (e) { return 'rejected:' + e.message; } });
  assert(r === 'ok' || r.startsWith('rejected'), r);
});

/* ---------------- Play Any Game (play.html) ---------------- */
const play = await browser.newPage({ viewport: { width: 1100, height: 700 } });
const playErrors = [];
play.on('pageerror', (e) => playErrors.push(e.message));
await test('Play Any Game: page boots and lists the supported systems', async () => {
  await play.goto(base + '/play.html');
  await play.waitForFunction(() => window.RSVPlay && document.querySelectorAll('#grid-yes div').length > 30);
});
await test('Play Any Game: a Wii channel WAD gets an honest "not in browser" explanation and does not start', async () => {
  const u = Buffer.alloc(8192); u.set([0, 0, 0, 0x20, 0x49, 0x73]);
  await play.setInputFiles('#file', { name: 'Space Invaders (Virtual Console).wad', mimeType: 'application/octet-stream', buffer: u });
  await play.waitForFunction(() => RSVPlay.state.det);
  const r = await play.evaluate(() => ({ pill: document.querySelector('#det-pill').textContent, msg: document.querySelector('#det-msg').textContent, mode: RSVPlay.state.mode }));
  assert(r.pill === 'NOT IN BROWSER' && /Dolphin/.test(r.msg) && r.mode === null, JSON.stringify(r));
});
await test('Play Any Game: homebrew NES test ROM boots in EmulatorJS and executes (backdrop colour cycles)', async () => {
  const cdn = await play.evaluate(() => fetch('https://cdn.emulatorjs.org/stable/data/loader.js', { method: 'HEAD' }).then((r) => r.ok, () => false));
  const local = fs.existsSync(path.join(here, '..', 'emulatorjs', 'data', 'loader.js'));
  if (!cdn && !local) { log.push('    (skipped: no network and no local emulatorjs/ folder)'); return; }
  await play.setInputFiles('#file', path.join(here, 'roms', 'rsv-colour-test.nes'));
  await play.waitForFunction(() => RSVPlay.state.events.some((e) => e.type === 'ready' || e.type === 'error'), null, { timeout: 180000 });
  assert(await play.evaluate(() => RSVPlay.state.det.system === 'nes' && RSVPlay.state.mode === 'emu'), 'not routed to nes');
  await play.frameLocator('#emu').locator('.ejs_start_button').click({ timeout: 30000 });
  await play.waitForFunction(() => RSVPlay.state.events.some((e) => e.type === 'start'), null, { timeout: 180000 });
  await play.locator('#emu').scrollIntoViewIfNeeded();
  const seen = new Set();
  for (let i = 0; i < 6; i++) {
    await play.waitForTimeout(1200);
    const png = await play.locator('#emu').screenshot({ timeout: 60000 });
    seen.add(await play.evaluate(async (b64) => {
      const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode();
      const t = document.createElement('canvas'); t.width = im.width; t.height = im.height; const g = t.getContext('2d'); g.drawImage(im, 0, 0);
      const cnt = {}; for (let y = 10; y < im.height; y += 23) for (let x = 10; x < im.width; x += 23) { const d = g.getImageData(x, y, 1, 1).data; if (d[0] + d[1] + d[2] < 30) continue; const k = d[0] + ',' + d[1] + ',' + d[2]; cnt[k] = (cnt[k] || 0) + 1; }
      return Object.entries(cnt).sort((a, b) => b[1] - a[1])[0]?.[0] || 'black';
    }, png.toString('base64')));
  }
  await play.screenshot({ path: path.join(outDir, 'play-nes-running.png') });
  seen.delete('black');
  assert(seen.size >= 3, 'emulator output did not change: ' + [...seen].join(' | '));
});
await test('Play Any Game: a Doom IWAD is handed to the Graphics Overhaul and the game is added to the library', async () => {
  await play.setInputFiles('#file', path.join(here, '..', 'wads', 'freedoom1.wad'));
  await play.waitForFunction(() => document.querySelector('#doom').contentWindow?.RSVApp?.state?.mapName, null, { timeout: 240000 });
  const lib = await play.evaluate(async () => (await RSVPlay.listLib()).map((g) => g.system));
  assert(lib.includes('doom'), 'library: ' + lib.join(','));
  await play.evaluate(() => RSVPlay.stop());
});
await test('Play Any Game: no page errors', async () => {
  const relevant = playErrors.filter((e) => !/Wake Lock/.test(e));
  assert(!relevant.length, relevant.slice(0, 5).join('\n'));
  await play.close();
});

await test('browser console has no errors', async () => {
  const relevant = consoleErrors.filter((e) => !/does-not-exist\.wad|404|fake\.wad|Virtual Console/.test(e));
  assert(!relevant.length, relevant.slice(0, 5).join('\n'));
});

console.log(`\n${pass} passed, ${fail} failed`);
fs.writeFileSync(path.join(outDir, 'browser-test-results.txt'), log.join('\n') + `\n\n${pass} passed, ${fail} failed\n`);
await browser.close();
process.exit(fail ? 1 : 0);
