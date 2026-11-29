/* Retro Source Vault — Graphics Overhaul app controller (UI, loading, input, loop, saves). */
(function () {
  'use strict';
  const RSV = globalThis.RSV;
  const $ = (s) => document.querySelector(s);
  const LS_KEY = 'rsv-overhaul-settings-v2'; // v2: ultra-realistic defaults (v1 settings are not carried over)

  /* ---------------- settings ---------------- */
  const DEFAULTS = {
    mode: 1, split: 0.5, preset: 'ultra',
    resScale: 1.5, maxRes: '2160', dynamicRes: true, autoQuality: true,
    textureQuality: 2, shadows: 3, fog: 3, fogDensity: 1, reflections: 2, ao: 2,
    taa: true, sharpen: 0.45, specular: 1, tonemap: 0, saturation: 1,
    idleTour: false, tourSpeed: 150,
    strength: 0.85, wetness: 0.6, caustics: true, exposure: 1, autoExposure: true,
    post: true, bloom: 1, grain: 0.018, vignette: 0.12, ca: 0, fxaa: true,
    fov: 90, mouseSens: 1, invertY: false,
    brightness: 0, contrast: 1, gamma: 1, colorblind: 0, spriteBoost: true,
    skill: 4,
  };
  const PRESETS = {
    low: { resScale: 0.67, textureQuality: 0, shadows: 1, fog: 0, reflections: 0, ao: 0, post: false, fxaa: true, caustics: false, taa: false },
    medium: { resScale: 0.85, textureQuality: 1, shadows: 2, fog: 1, reflections: 1, ao: 1, post: true, fxaa: true, caustics: true, taa: true },
    high: { resScale: 1, textureQuality: 2, shadows: 2, fog: 2, reflections: 1, ao: 1, post: true, fxaa: true, caustics: true, taa: true },
    ultra: { resScale: 1.5, textureQuality: 2, shadows: 3, fog: 3, reflections: 2, ao: 2, post: true, fxaa: true, caustics: true, taa: true },
    cinematic: { resScale: 2, textureQuality: 2, shadows: 3, fog: 3, reflections: 2, ao: 2, post: true, fxaa: true, caustics: true, taa: true, maxRes: '2160' },
  };
  const SCHEMA = [
    { group: 'Renderer' },
    { id: 'mode', label: 'Renderer', type: 'select', options: [[0, 'Original'], [1, 'Enhanced'], [2, 'Split compare']] },
    { id: 'split', label: 'Split position', type: 'range', min: 0.05, max: 0.95, step: 0.01, when: (s) => s.mode === 2 },
    { id: 'preset', label: 'Quality preset', type: 'select', options: [['low', 'Low (integrated GPU)'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra realistic (default)'], ['cinematic', 'Cinematic (2× supersampling)'], ['custom', 'Custom']] },
    { group: 'Resolution' },
    { id: 'resScale', label: 'Resolution scale', type: 'range', min: 0.25, max: 2, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
    { id: 'maxRes', label: 'Max internal resolution', type: 'select', options: [['1080', '1920×1080'], ['1440', '2560×1440'], ['2160', '3840×2160 (4K)']] },
    { id: 'dynamicRes', label: 'Dynamic resolution (render-only)', type: 'check' },
    { id: 'taa', label: 'Temporal anti-aliasing (TAA)', type: 'check' },
    { id: 'sharpen', label: 'TAA sharpening (CAS)', type: 'range', min: 0, max: 1, step: 0.05, when: (s) => s.taa },
    { group: 'Graphics quality' },
    { id: 'textureQuality', label: 'Texture quality', type: 'select', options: [[0, 'Low'], [1, 'Medium (4× aniso)'], [2, 'High (16× aniso)']] },
    { id: 'shadows', label: 'Shadow / lighting detail', type: 'select', options: [[0, 'Off'], [1, 'Low (32u lightmap)'], [2, 'Medium (16u)'], [3, 'High (8u)']], rebake: true },
    { id: 'fog', label: 'Volumetric fog', type: 'select', options: [[0, 'Off / cheap'], [1, 'Low (8 steps)'], [2, 'Medium (16)'], [3, 'High (32)']] },
    { id: 'fogDensity', label: 'Haze density', type: 'range', min: 0, max: 3, step: 0.05 },
    { id: 'reflections', label: 'Screen-space reflections', type: 'select', options: [[0, 'Off'], [1, 'Half resolution'], [2, 'Full resolution']] },
    { id: 'ao', label: 'Ambient occlusion', type: 'select', options: [[0, 'Off'], [1, 'SSAO'], [2, 'SSAO strong']] },
    { group: 'Look' },
    { id: 'strength', label: 'Overhaul strength', type: 'range', min: 0, max: 1, step: 0.01 },
    { id: 'wetness', label: 'Wet floors', type: 'range', min: 0, max: 1, step: 0.01 },
    { id: 'caustics', label: 'Water caustics', type: 'check' },
    { id: 'specular', label: 'Specular highlights (GGX)', type: 'range', min: 0, max: 2, step: 0.05 },
    { id: 'tonemap', label: 'Tone mapping', type: 'select', options: [[0, 'Filmic (ACES)'], [1, 'AgX (soft highlights)'], [2, 'Neutral (Khronos PBR)']] },
    { id: 'saturation', label: 'Colour saturation', type: 'range', min: 0.5, max: 1.4, step: 0.01 },
    { id: 'autoExposure', label: 'Auto exposure', type: 'check' },
    { id: 'exposure', label: 'Exposure bias', type: 'range', min: 0.4, max: 2.5, step: 0.05 },
    { id: 'post', label: 'Post-processing', type: 'check' },
    { id: 'bloom', label: 'Bloom (subtle)', type: 'range', min: 0, max: 2, step: 0.05, when: (s) => s.post },
    { id: 'grain', label: 'Film grain', type: 'range', min: 0, max: 0.06, step: 0.002, when: (s) => s.post },
    { id: 'vignette', label: 'Vignette', type: 'range', min: 0, max: 0.4, step: 0.01, when: (s) => s.post },
    { id: 'ca', label: 'Chromatic aberration', type: 'range', min: 0, max: 1, step: 0.05, when: (s) => s.post },
    { id: 'fxaa', label: 'FXAA anti-aliasing', type: 'check' },
    { group: 'Automation' },
    { id: 'autoQuality', label: 'Auto quality (lower preset if too slow)', type: 'check' },
    { id: 'idleTour', label: 'Start the tour after 90 s idle', type: 'check' },
    { id: 'tourSpeed', label: 'Tour speed', type: 'range', min: 60, max: 400, step: 10, fmt: (v) => `${v} u/s` },
    { group: 'View & input' },
    { id: 'fov', label: 'Field of view (4:3 equiv.)', type: 'range', min: 60, max: 120, step: 1, fmt: (v) => `${v}°` },
    { id: 'mouseSens', label: 'Mouse sensitivity', type: 'range', min: 0.2, max: 3, step: 0.05 },
    { id: 'invertY', label: 'Invert mouse Y', type: 'check' },
    { id: 'skill', label: 'Show things for skill', type: 'select', options: [[1, 'I\'m too young to die'], [2, 'Hey, not too rough'], [3, 'Hurt me plenty'], [4, 'Ultra-Violence'], [5, 'Nightmare!']] },
    { group: 'Accessibility' },
    { id: 'brightness', label: 'Brightness', type: 'range', min: -0.2, max: 0.25, step: 0.01 },
    { id: 'contrast', label: 'Contrast', type: 'range', min: 0.7, max: 1.4, step: 0.01 },
    { id: 'gamma', label: 'Gamma', type: 'range', min: 0.6, max: 1.8, step: 0.01 },
    { id: 'colorblind', label: 'Colour-blind correction', type: 'select', options: [[0, 'Off'], [1, 'Protanopia'], [2, 'Deuteranopia'], [3, 'Tritanopia']] },
    { id: 'spriteBoost', label: 'Keep enemies/items extra visible', type: 'check' },
  ];
  let settings = { ...DEFAULTS };
  try { Object.assign(settings, JSON.parse(localStorage.getItem(LS_KEY) || '{}')); } catch (e) { /* ignore */ }
  const saveSettings = () => { try { localStorage.setItem(LS_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ } };

  /* ---------------- state ---------------- */
  const state = { res: null, assets: null, report: null, mapName: null, map: null, geo: null, bake: null, explorer: null, wadLabel: '', wadHashes: [], renderer: null, matCache: new Map(), animations: null, loading: false,
    tour: null, capturing: false, recorder: null, lastCam: null, enhancedReady: false, busy: null, idleT: 0, wantPos: null };
  const keys = new Set();
  let mouseDX = 0, mouseDY = 0;

  /* ---------------- UI helpers ---------------- */
  function status(msg, sub) {
    $('#loading').hidden = !msg;
    if (msg) { $('#loading-msg').textContent = msg; $('#loading-sub').textContent = sub || ''; }
  }
  function showError(title, detail) {
    status(null);
    $('#error').hidden = false;
    $('#error-title').textContent = title;
    $('#error-detail').textContent = detail || '';
    console.error(title, detail);
  }
  function toast(msg, ms = 2600) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));

  function buildSettingsPanel() {
    const root = $('#settings-body');
    root.innerHTML = '';
    for (const item of SCHEMA) {
      if (item.group) { const h = document.createElement('h4'); h.textContent = item.group; root.appendChild(h); continue; }
      if (item.when && !item.when(settings)) continue;
      const row = document.createElement('label'); row.className = 'row';
      const name = document.createElement('span'); name.textContent = item.label; row.appendChild(name);
      let input;
      if (item.type === 'select') {
        input = document.createElement('select');
        for (const [v, l] of item.options) { const o = document.createElement('option'); o.value = v; o.textContent = l; input.appendChild(o); }
        input.value = settings[item.id];
        input.onchange = () => { const raw = input.value; set(item, typeof DEFAULTS[item.id] === 'number' ? +raw : raw); };
      } else if (item.type === 'range') {
        const wrap = document.createElement('span'); wrap.className = 'rangewrap';
        input = document.createElement('input'); input.type = 'range'; input.min = item.min; input.max = item.max; input.step = item.step; input.value = settings[item.id];
        const val = document.createElement('em'); const fmt = item.fmt || ((v) => (+v).toFixed(2)); val.textContent = fmt(settings[item.id]);
        input.oninput = () => { val.textContent = fmt(+input.value); set(item, +input.value, true); };
        wrap.appendChild(input); wrap.appendChild(val); row.appendChild(wrap); root.appendChild(row); continue;
      } else {
        input = document.createElement('input'); input.type = 'checkbox'; input.checked = !!settings[item.id];
        input.onchange = () => set(item, input.checked);
      }
      row.appendChild(input); root.appendChild(row);
    }
    $('#mode-buttons').querySelectorAll('button').forEach((b) => b.classList.toggle('active', +b.dataset.mode === settings.mode));
  }
  let rebakeTimer = null;
  function set(item, v, noRebuild) {
    settings[item.id] = v;
    if (item.id === 'preset' && PRESETS[v]) Object.assign(settings, PRESETS[v]);
    else if (['resScale', 'textureQuality', 'shadows', 'fog', 'reflections', 'ao', 'post', 'fxaa', 'caustics', 'taa'].includes(item.id)) settings.preset = 'custom';
    if (item.id === 'tourSpeed' && state.tour) state.tour.speed = v;
    saveSettings();
    if (item.rebake || item.id === 'preset') { clearTimeout(rebakeTimer); rebakeTimer = setTimeout(() => state.map && rebake(), 350); }
    if (item.id === 'textureQuality' && state.map) { clearTimeout(rebakeTimer); rebakeTimer = setTimeout(() => rebake(), 350); }
    if (!noRebuild) buildSettingsPanel();
  }
  function setMode(m) { settings.mode = m; saveSettings(); buildSettingsPanel(); toast(['Original renderer', 'Enhanced renderer', 'Split compare: original on the left, enhanced on the right'][m]); }

  /* ---------------- WAD loading ---------------- */
  async function sha256(buf) {
    if (!(globalThis.crypto && crypto.subtle)) return 'unavailable (needs a secure context)';
    const h = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  async function loadWads(files) {
    if (state.loading) return;
    state.loading = true;
    $('#error').hidden = true;
    try {
      status('Reading WAD…');
      await tick();
      const wads = [];
      for (const f of files) {
        const w = new RSV.WadFile(f.buffer, f.name);
        wads.push(w);
      }
      wads.sort((a, b) => (a.ident === 'IWAD' ? -1 : 0) - (b.ident === 'IWAD' ? -1 : 0));
      const res = new RSV.ResourceSet(wads);
      status('Inspecting WAD…', wads.map((w) => w.name).join(' + '));
      await tick();
      const report = RSV.inspectWad(res);
      state.wadHashes = [];
      for (const f of files) state.wadHashes.push({ name: f.name, sha256: await sha256(f.buffer), buffer: f.buffer });
      if (!report.mapCount) throw new Error('This WAD has no Doom-format maps to render. If it is a PWAD, load it together with its IWAD by selecting both files.');
      state.res = res; state.report = report;
      state.assets = new RSV.Assets(res);
      state.animations = RSV.buildAnimations(state.assets);
      state.matCache = new Map();
      state.wadLabel = wads.map((w) => w.name.split('/').pop()).join(' + ');
      renderReport();
      const sel = $('#map-select');
      sel.innerHTML = '';
      for (const m of res.maps()) { const o = document.createElement('option'); o.value = m.name; o.textContent = m.name + (m.format !== 'doom' ? ` (${m.format})` : ''); sel.appendChild(o); }
      const first = (state.wantMap && res.map(state.wantMap)) || res.maps().find((m) => m.format !== 'udmf');
      state.wantMap = null;
      state.loading = false;
      await loadMap(first.name);
    } catch (e) {
      state.loading = false;
      showError(e.title || 'Could not load WAD', e.message || String(e));
    }
  }
  async function loadBundled(name) {
    try {
      status(`Downloading ${name}…`, 'Freedoom is BSD-licensed and free to redistribute');
      const r = await fetch(`wads/${name}`);
      if (!r.ok) throw new Error(`HTTP ${r.status} while fetching wads/${name}`);
      const buf = await r.arrayBuffer();
      await loadWads([{ name, buffer: buf }]);
    } catch (e) {
      showError('Could not fetch the bundled WAD', `${e.message}\n\nServe this folder over HTTP (for example: python3 -m http.server 8000). Browsers block fetch() from file:// pages.`);
    }
  }
  async function loadFiles(fileList) {
    const files = [];
    for (const f of fileList) files.push({ name: f.name, buffer: await f.arrayBuffer() });
    if (files.length) await loadWads(files);
  }

  function materials(key) {
    let m = state.matCache.get(key);
    if (m) return m;
    const isFlat = key.startsWith('F:');
    const name = key.slice(2);
    const img = isFlat ? state.assets.flat(name) : state.assets.texture(name);
    m = RSV.classifyMaterial(name, isFlat, img ? state.assets.averageColor(img) : [0.5, 0.5, 0.5]);
    state.matCache.set(key, m);
    return m;
  }
  function skyFor(mapName) {
    let m = /^E(\d)M/.exec(mapName);
    if (m) return 'SKY' + Math.min(4, +m[1]);
    m = /^MAP(\d\d)/.exec(mapName);
    if (m) { const n = +m[1]; return n < 12 ? 'SKY1' : n < 21 ? 'SKY2' : 'SKY3'; }
    return 'SKY1';
  }

  async function loadMap(name, keepCamera) {
    if (state.loading) return;
    state.loading = true;
    $('#error').hidden = true;
    try {
      const entry = state.res.map(name);
      if (!entry) throw new Error(`Map ${name} not found`);
      status(`Loading ${name}…`, 'Parsing original map data');
      await tick();
      const map = RSV.parseMap(entry);
      if (map.nodeProblem) throw new Error(`${name} uses ${map.nodeProblem}. This renderer build reads vanilla BSP nodes only. Rebuild the nodes with ZenNode/BSP in vanilla format, or try another map.`);
      status(`Loading ${name}…`, 'Building render-only geometry');
      await tick();
      const geo = RSV.buildGeometry(map, (n) => state.assets.texInfo(n));
      status(`Loading ${name}…`, 'Baking lighting (fixtures, sky light, hazard glow, 2D shadows)');
      await tick();
      const cell = [32, 32, 16, 8][settings.shadows] || 16;
      const bake = RSV.bakeLightmap(map, geo, materials, { cell, maxDim: settings.shadows >= 3 ? 1024 : 768 });
      if (settings.shadows === 0) for (let i = 0; i < bake.data.length; i += 4) { bake.data[i] = bake.data[i + 1] = bake.data[i + 2] = 0; }
      status(`Loading ${name}…`, 'Uploading textures and shaders to the GPU');
      await tick();
      state.renderer.setScene({ assets: state.assets, map, geo, bake, materials, animations: state.animations, skyName: skyFor(name), textureQuality: settings.textureQuality, things: map.things });
      const prevCam = keepCamera && state.explorer ? state.explorer.snapshot() : null;
      const noclip = state.explorer ? state.explorer.noclip : false;
      state.explorer = new RSV.Explorer(map, geo.query);
      state.explorer.noclip = noclip;
      if (prevCam) { const e = state.explorer; e.x = prevCam.x; e.y = prevCam.y; e.yaw = prevCam.yaw; e.pitch = prevCam.pitch; e.tryMove(e.x, e.y); e.z = e.floorZ; e.prev = e.snapshot(); }
      state.map = map; state.geo = geo; state.bake = bake; state.mapName = name;
      $('#map-select').value = name;
      $('#hud-map').textContent = `${state.wadLabel} · ${name}`;
      renderReport();
      status(null);
      state.loading = false;
      if (!keepCamera) { stopTour(true); setEnhancedReady(false); }
      if (state.wantPos) { const e = state.explorer, w = state.wantPos; state.wantPos = null; e.x = w.x; e.y = w.y; e.yaw = w.yaw; e.pitch = w.pitch || 0; e.noclip = !!w.noclip; e.tryMove(e.x, e.y); e.z = e.floorZ; e.prev = e.snapshot(); }
      if (!keepCamera) toast(`${name}: ${map.sectors.length} sectors · ${map.lines.length} lines · ${bake.lights.length} light fixtures · lightmap ${bake.W}×${bake.H} (${Math.round(bake.ms)} ms)`, 4200);
      window.dispatchEvent(new CustomEvent('rsv-map-loaded', { detail: { name } }));
    } catch (e) {
      state.loading = false;
      showError(`Could not load map ${name}`, e.stack || e.message || String(e));
    }
  }
  function rebake() { if (state.mapName) loadMap(state.mapName, true); }

  function renderReport() {
    const r = state.report;
    if (!r) return;
    const map = state.map;
    const list = (a) => a.map((x) => `<li>${x}</li>`).join('');
    $('#report-body').innerHTML = `
      <p><b>Detected:</b> ${r.game}</p>
      <table>
        ${r.files.map((f) => `<tr><td>${f.name}</td><td>${f.type} · ${f.lumps} lumps · ${(f.bytes / 1048576).toFixed(1)} MB</td></tr>`).join('')}
        <tr><td>Maps</td><td>${r.mapCount} (${r.mapFormats.join(', ')})</td></tr>
        <tr><td>Wall textures</td><td>${r.textures} (from ${r.patchNames} patches)</td></tr>
        <tr><td>Flats</td><td>${r.flats}</td></tr>
        <tr><td>Sprite lumps</td><td>${r.spriteLumps}</td></tr>
        <tr><td>Sounds / music</td><td>${r.sounds} / ${r.music}</td></tr>
        <tr><td>Palettes / colormaps</td><td>${r.palettes} / ${r.colormaps}</td></tr>
        <tr><td>Demos</td><td>${r.demos}</td></tr>
      </table>
      <h4>Engine requirement</h4><ul>${list(r.engineNotes)}</ul>
      ${r.unsupported.length ? `<h4>Not supported by this renderer</h4><ul>${list(r.unsupported)}</ul>` : ''}
      ${r.problems.length ? `<h4>Problems</h4><ul>${list(r.problems)}</ul>` : ''}
      ${map ? `<h4>Current map: ${map.name}</h4>
      <table><tr><td>Gameplay data hash</td><td><code>${RSV.gameplayHash(map)}</code></td></tr>
      <tr><td>Things / sectors / lines</td><td>${map.things.length} / ${map.sectors.length} / ${map.lines.length}</td></tr>
      <tr><td>Render triangles</td><td>${Math.round(state.renderer.scene ? state.renderer.scene.triCount : 0).toLocaleString()}</td></tr>
      <tr><td>Baked light fixtures</td><td>${state.bake ? state.bake.lights.length : 0}</td></tr></table>` : ''}
      <h4>Integrity</h4>
      <table>${state.wadHashes.map((h) => `<tr><td>${h.name}</td><td><code style="word-break:break-all">${h.sha256}</code></td></tr>`).join('')}</table>
      <button id="verify-btn" class="btn">Verify WAD is still byte-identical</button> <span id="verify-out"></span>`;
    $('#verify-btn').onclick = async () => {
      const out = [];
      for (const h of state.wadHashes) out.push((await sha256(h.buffer)) === h.sha256);
      $('#verify-out').textContent = out.every(Boolean) ? '✔ unchanged' : '✘ modified!';
    };
  }

  /* ---------------- saves (IndexedDB) ---------------- */
  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('rsv-overhaul', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('saves');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  async function savePos() {
    if (!state.explorer) return;
    try {
      const db = await idb(); const e = state.explorer;
      const tx = db.transaction('saves', 'readwrite');
      tx.objectStore('saves').put({ x: e.x, y: e.y, z: e.z, yaw: e.yaw, pitch: e.pitch, noclip: e.noclip, t: Date.now() }, `${state.wadLabel}:${state.mapName}`);
      await new Promise((r, j) => { tx.oncomplete = r; tx.onerror = () => j(tx.error); });
      toast('Position saved (IndexedDB)');
    } catch (err) { toast('Save failed: ' + err.message); }
  }
  async function loadPos() {
    if (!state.explorer) return;
    try {
      const db = await idb();
      const tx = db.transaction('saves', 'readonly');
      const req = tx.objectStore('saves').get(`${state.wadLabel}:${state.mapName}`);
      const v = await new Promise((r, j) => { req.onsuccess = () => r(req.result); req.onerror = () => j(req.error); });
      if (!v) { toast('No saved position for this map'); return; }
      const e = state.explorer; Object.assign(e, { x: v.x, y: v.y, z: v.z, yaw: v.yaw, pitch: v.pitch, noclip: v.noclip, momx: 0, momy: 0, momz: 0 });
      e.tryMove(e.x, e.y); e.prev = e.snapshot();
      toast('Position loaded');
    } catch (err) { toast('Load failed: ' + err.message); }
  }

  /* ---------------- input ---------------- */
  function gatherInput() {
    const k = (c) => keys.has(c);
    const run = k('ShiftLeft') || k('ShiftRight');
    const alt = k('AltLeft') || k('AltRight');
    let forward = (k('KeyW') || k('ArrowUp') ? 1 : 0) - (k('KeyS') || k('ArrowDown') ? 1 : 0);
    let strafe = (k('KeyD') || (alt && k('ArrowRight')) ? 1 : 0) - (k('KeyA') || (alt && k('ArrowLeft')) ? 1 : 0);
    let turnK = alt ? 0 : (k('ArrowLeft') ? 1 : 0) - (k('ArrowRight') ? 1 : 0);
    let up = (k('Space') || k('KeyE') ? 1 : 0) - (k('KeyC') || k('ControlLeft') || k('KeyQ') ? 1 : 0);
    let turn = turnK * (run ? 1280 : 640) / 65536 * Math.PI * 2, look = 0;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp) continue;
      const dz = (v) => (Math.abs(v) < 0.15 ? 0 : v);
      forward -= dz(gp.axes[1] || 0); strafe += dz(gp.axes[0] || 0);
      turn -= dz(gp.axes[2] || 0) * 0.07; look -= dz(gp.axes[3] || 0) * 0.05;
      if (gp.buttons[0] && gp.buttons[0].pressed) up += 1;
      if (gp.buttons[1] && gp.buttons[1].pressed) up -= 1;
    }
    return { forward: Math.max(-1, Math.min(1, forward)), strafe: Math.max(-1, Math.min(1, strafe)), run, up, turn, look };
  }
  function bindInput(canvas) {
    window.addEventListener('keydown', (e) => {
      if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      keys.add(e.code);
      switch (e.code) {
        case 'Tab': e.preventDefault(); setMode((settings.mode + 1) % 3); break;
        case 'KeyN': if (state.explorer) { state.explorer.noclip = !state.explorer.noclip; toast(state.explorer.noclip ? 'Noclip ON: fly with Space/C' : 'Noclip OFF: walking with original collision'); } break;
        case 'KeyF': toggleFullscreen(); break;
        case 'KeyG': togglePanel('#settings'); break;
        case 'KeyI': togglePanel('#report'); break;
        case 'KeyH': togglePanel('#help'); break;
        case 'F5': e.preventDefault(); savePos(); break;
        case 'F9': e.preventDefault(); loadPos(); break;
        case 'KeyR': if (state.explorer) { state.explorer.spawn(); toast('Back to player 1 start'); } break;
        case 'BracketRight': stepMap(1); break;
        case 'BracketLeft': stepMap(-1); break;
        case 'Comma': settings.split = Math.max(0.05, settings.split - 0.05); break;
        case 'Period': settings.split = Math.min(0.95, settings.split + 0.05); break;
        case 'KeyP': screenshot(); break;
        case 'KeyT': toggleTour(); break;
        case 'KeyU': $('#app').classList.toggle('cinematic'); break;
        case 'KeyJ': togglePanel('#downloads'); break;
        case 'KeyV': if (state.recorder) stopRecording(); else startRecording({ seconds: 0, tour: false }); break;
        default: break;
      }
      state.idleT = 0;
      if (state.tour && /^(Key[WASDCEQ]|Arrow|Space|Shift)/.test(e.code)) stopTour();
      if (/Arrow|Space/.test(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => keys.delete(e.code));
    window.addEventListener('blur', () => keys.clear());
    canvas.addEventListener('click', () => { if (document.pointerLockElement !== canvas && canvas.requestPointerLock) { try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (err) { /* ignore */ } } });
    document.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === canvas) { mouseDX += e.movementX; mouseDY += e.movementY; state.idleT = 0; if (state.tour && Math.abs(e.movementX) + Math.abs(e.movementY) > 3) stopTour(); }
      else if (e.buttons === 1 && e.target === canvas && settings.mode === 2) {
        const r = canvas.getBoundingClientRect(); settings.split = Math.max(0.05, Math.min(0.95, (e.clientX - r.left) / r.width));
      }
    });
    document.addEventListener('pointerlockchange', () => { $('#hint').hidden = document.pointerLockElement === canvas; });
    window.addEventListener('gamepadconnected', (e) => toast(`Gamepad connected: ${e.gamepad.id}`));
  }
  function togglePanel(sel) { const el = $(sel); el.hidden = !el.hidden; }
  function toggleFullscreen() {
    const el = $('#app');
    if (!document.fullscreenElement) { if (el.requestFullscreen) el.requestFullscreen().catch((e) => toast('Fullscreen blocked: ' + e.message)); }
    else document.exitFullscreen();
  }
  function stepMap(d) {
    if (!state.res || state.loading) return;
    const maps = state.res.maps().filter((m) => m.format !== 'udmf');
    const i = maps.findIndex((m) => m.name === state.mapName);
    const n = maps[(i + d + maps.length) % maps.length];
    loadMap(n.name);
  }
  function screenshot() {
    const c = $('#view');
    c.toBlob((b) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `${state.mapName || 'shot'}-${['original', 'enhanced', 'split'][settings.mode]}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); });
  }


  /* ---------------- automation: tour ---------------- */
  function startTour(fromIdle) {
    if (!state.map || state.loading) return;
    const c = state.lastCam || state.explorer.snapshot();
    try {
      state.tour = new RSV.Tour(state.map, state.geo.query, { x: c.x, y: c.y }, { speed: settings.tourSpeed });
      if (state.tour.length < 300) { // boxed in here (lift / remote door): plan from the player start instead
        const sp = state.explorer.spawnPoint, alt = sp && new RSV.Tour(state.map, state.geo.query, { x: sp.x, y: sp.y }, { speed: settings.tourSpeed });
        if (alt && alt.length > state.tour.length) state.tour = alt;
      }
    } catch (e) { toast('Could not plan a tour: ' + e.message); return; }
    state.renderer.resetHistory();
    $('#btn-tour').classList.add('active');
    const t = state.tour;
    toast(`${fromIdle ? 'Idle: ' : ''}Auto tour: ${t.plan.sectors.length} rooms · ${Math.round(t.duration)} s loop · press T or move to take over`, 4000);
  }
  function stopTour(silent) {
    if (!state.tour) return;
    const c = state.tour.cam, e = state.explorer;
    state.tour = null;
    $('#btn-tour').classList.remove('active');
    if (e && c) { // hand the camera back to the player where the tour stopped
      e.x = c.x; e.y = c.y; e.yaw = c.yaw; e.pitch = c.pitch; e.momx = e.momy = e.momz = 0;
      const s = e.sector();
      if (s && s.ceil - s.floor < 56) e.noclip = true;
      e.tryMove(e.x, e.y); e.z = e.floorZ; e.prev = e.snapshot();
    }
    if (!silent) toast('Tour stopped: you have control');
  }
  function toggleTour() { if (state.tour) stopTour(); else startTour(); }

  /* ---------------- downloads ---------------- */
  function setEnhancedReady(v) {
    state.enhancedReady = v;
    const b = $('#btn-download');
    b.disabled = !v; b.classList.toggle('ready', v);
    if (v) { b.textContent = 'Download'; toast('Enhanced view ready: Download unlocked (J)', 2600); }
  }
  const fileBase = () => `${(state.wadLabel || 'wad').replace(/\.wad/gi, '').replace(/[^\w-]+/g, '_')}-${state.mapName || 'map'}`;
  function progress(msg, frac) {
    $('#dl-progress').hidden = msg == null;
    if (msg != null) { $('#dl-msg').textContent = msg; $('#dl-bar').style.width = `${Math.round((frac || 0) * 100)}%`; }
  }
  async function runJob(name, fn) {
    if (state.busy) { toast('Another export is running'); return null; }
    const ctl = new AbortController();
    state.busy = { name, ctl };
    document.querySelectorAll('#downloads button.go').forEach((b) => (b.disabled = true));
    progress(`${name}…`, 0);
    try { return await fn(ctl.signal); }
    catch (e) { if (!/cancel/i.test(e.message)) showError(`${name} failed`, e.stack || e.message); else toast(`${name} cancelled`); return null; }
    finally {
      state.busy = null; progress(null);
      document.querySelectorAll('#downloads button.go').forEach((b) => (b.disabled = false));
    }
  }
  /** Render the given camera into an offscreen-sized canvas, accumulating TAA frames for a clean still. */
  async function capturePhoto(W, H, opts = {}) {
    const R = state.renderer, c = $('#view');
    if (!R || !R.scene) throw new Error('No map loaded');
    const lim = Math.min(R.maxTex, R.gl.getParameter(R.gl.MAX_RENDERBUFFER_SIZE), R.gl.getParameter(R.gl.MAX_VIEWPORT_DIMS)[0]);
    if (W > lim || H > lim) { const k = lim / Math.max(W, H); W = Math.floor(W * k); H = Math.floor(H * k); }
    const mode = opts.mode == null ? (settings.mode === 0 ? 0 : 1) : opts.mode;
    const cam = { ...(opts.cam || state.lastCam || state.explorer.snapshot()), skill: settings.skill };
    const frames = mode === 0 ? 1 : opts.frames || (settings.taa ? 24 : 1);
    const ow = c.width, oh = c.height;
    state.capturing = true;
    try {
      c.width = W; c.height = H;
      R.resetHistory();
      const st = { ...settings, mode, resScale: 1, maxRes: [W, H], taa: settings.taa && mode !== 0 };
      const t0 = performance.now() / 1000;
      for (let i = 0; i < frames; i++) {
        if (opts.signal && opts.signal.aborted) throw new Error('cancelled');
        R.render(cam, t0 + i / 60, 1 / 30, st);
        if (opts.onFrame) opts.onFrame(i + 1, frames);
        if (i % 3 === 2) await tick();
      }
      return await RSV.Export.canvasPng(c);
    } finally {
      c.width = ow; c.height = oh; R.resetHistory(); state.capturing = false;
    }
  }
  async function dlPhoto() {
    const [W, H] = $('#dl-photo-res').value.split('x').map(Number);
    await runJob('Rendering photo', async (signal) => {
      const blob = await capturePhoto(W, H, { signal, onFrame: (i, n) => progress(`Rendering ${W}×${H} photo: frame ${i}/${n}`, i / n) });
      RSV.Export.download(blob, `${fileBase()}-enhanced-${W}x${H}.png`);
      toast(`Saved ${W}×${H} photo (${(blob.size / 1048576).toFixed(1)} MB)`);
    });
  }
  async function compareImage(cam, W, H, signal) {
    const a = await capturePhoto(W, H, { mode: 0, cam, signal });
    const b = await capturePhoto(W, H, { mode: 1, cam, signal });
    const [ia, ib] = await Promise.all([createImageBitmap(a), createImageBitmap(b)]);
    const cv = document.createElement('canvas'); cv.width = W * 2 + 8; cv.height = H;
    const g = cv.getContext('2d');
    g.fillStyle = '#ff4f8b'; g.fillRect(0, 0, cv.width, H);
    g.drawImage(ia, 0, 0); g.drawImage(ib, W + 8, 0);
    g.font = `600 ${Math.round(H / 30)}px system-ui, sans-serif`; g.fillStyle = 'rgba(0,0,0,.55)';
    const lab = (t, x) => { const m = g.measureText(t).width; g.fillRect(x + 16, 16, m + 24, H / 30 + 18); g.fillStyle = '#fff'; g.fillText(t, x + 28, 16 + H / 30 + 2); g.fillStyle = 'rgba(0,0,0,.55)'; };
    lab('ORIGINAL', 0); lab('ENHANCED', W + 8);
    return RSV.Export.canvasPng(cv);
  }
  async function dlCompare() {
    await runJob('Rendering comparison', async (signal) => {
      progress('Rendering original + enhanced…', 0.3);
      const blob = await compareImage(null, 1920, 1080, signal);
      RSV.Export.download(blob, `${fileBase()}-before-after.png`);
      toast('Saved before/after comparison');
    });
  }
  function startRecording({ seconds, tour }) {
    if (state.recorder) return;
    const c = $('#view');
    if (!c.captureStream || typeof MediaRecorder === 'undefined') { toast('Video recording is not supported in this browser'); return; }
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
    if (!mime) { toast('No supported video format for recording'); return; }
    const stream = c.captureStream(60);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 16e6 });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: mime.split(';')[0] });
      if (blob.size) { RSV.Export.download(blob, `${fileBase()}-flythrough.${mime.includes('mp4') ? 'mp4' : 'webm'}`); toast(`Saved video (${(blob.size / 1048576).toFixed(1)} MB)`); }
      else toast('Recording produced no data');
    };
    if (tour && !state.tour) startTour();
    const dur = seconds || (state.tour ? state.tour.duration : 0);
    rec.start(1000);
    state.recorder = { rec, t0: performance.now(), timer: dur ? setTimeout(stopRecording, dur * 1000) : null };
    $('#rec').hidden = false; $('#dl-video').textContent = 'Stop recording';
    toast(dur ? `Recording ${Math.round(dur)} s…` : 'Recording… press V to stop');
  }
  function stopRecording() {
    const r = state.recorder; if (!r) return;
    clearTimeout(r.timer); state.recorder = null;
    if (r.rec.state !== 'inactive') r.rec.stop();
    $('#rec').hidden = true; $('#dl-video').textContent = 'Record';
  }
  async function dlPk3() {
    const scope = $('#dl-pk3-scope').value, scale = +$('#dl-pk3-scale').value, dx = $('#dl-pk3-normals').value === 'dx';
    await runJob('Baking GZDoom material pack', async (signal) => {
      const t0 = performance.now();
      const r = await RSV.Export.buildMaterialPack(api, { scope, scale, dxNormals: dx, signal, onProgress: (i, n, name) => progress(`Baking ${name} (${i + 1}/${n})`, (i + 1) / n) });
      progress('Packing .pk3…', 1);
      RSV.Export.download(r.bytes, `${fileBase().replace(/-[^-]+$/, '')}-overhaul-${scope === 'all' ? 'full' : state.mapName}-${scale}x.pk3`, 'application/zip');
      toast(`Built .pk3: ${r.stats.textures} textures, ${r.stats.flats} flats, ${r.stats.brightmaps} brightmaps · ${(r.bytes.length / 1048576).toFixed(1)} MB in ${((performance.now() - t0) / 1000).toFixed(1)} s`, 6000);
      state.lastPk3 = r;
    });
  }
  async function dlGallery(scopeArg) {
    const scope = typeof scopeArg === 'string' ? scopeArg : $('#dl-gal-scope').value;
    await runJob('Building gallery', async (signal) => {
      const zip = new RSV.ZipWriter();
      const maps = scope === 'all' ? state.res.maps().filter((m) => m.format !== 'udmf').map((m) => m.name) : [state.mapName];
      const per = scope === 'all' ? 2 : 8;
      const back = state.mapName, backCam = state.lastCam;
      const index = ['# Automatic gallery', '', `WAD: ${state.wadLabel}`, `Preset: ${settings.preset}`, ''];
      for (let mi = 0; mi < maps.length; mi++) {
        if (signal.aborted) throw new Error('cancelled');
        if (maps[mi] !== state.mapName) { await loadMap(maps[mi]); if (state.mapName !== maps[mi]) continue; }
        const st0 = state.explorer.snapshot();
        const tour = new RSV.Tour(state.map, state.geo.query, { x: st0.x, y: st0.y });
        const views = [{ ...st0 }, ...tour.viewpoints(per - 1)];
        for (let vi = 0; vi < views.length; vi++) {
          progress(`${maps[mi]}: viewpoint ${vi + 1}/${views.length}`, (mi + vi / views.length) / maps.length);
          const n = String(vi + 1).padStart(2, '0');
          const [GW, GH] = state.galleryRes || [1920, 1080];
          const enh = await capturePhoto(GW, GH, { mode: 1, cam: views[vi], signal, frames: settings.taa ? 12 : 1 });
          const org = await capturePhoto(GW, GH, { mode: 0, cam: views[vi], signal });
          zip.add(`${maps[mi]}/${n}-enhanced.png`, new Uint8Array(await enh.arrayBuffer()));
          zip.add(`${maps[mi]}/${n}-original.png`, new Uint8Array(await org.arrayBuffer()));
          index.push(`- ${maps[mi]} #${n}: x=${Math.round(views[vi].x)} y=${Math.round(views[vi].y)}`);
        }
      }
      zip.add('index.md', index.join('\n'));
      progress('Packing ZIP…', 1);
      const bytes = zip.build();
      RSV.Export.download(bytes, `${fileBase()}-gallery${scope === 'all' ? '-all-maps' : ''}.zip`, 'application/zip');
      toast(`Gallery saved (${zip.entries.length - 1} images, ${(bytes.length / 1048576).toFixed(1)} MB)`);
      if (state.mapName !== back) { await loadMap(back); }
      if (backCam && state.explorer) { const e = state.explorer; e.x = backCam.x; e.y = backCam.y; e.yaw = backCam.yaw; e.tryMove(e.x, e.y); e.z = e.floorZ; e.prev = e.snapshot(); }
    });
  }
  async function dlBundle() {
    await runJob('Building offline bundle', async () => {
      progress('Packing renderer + WAD…', 0.5);
      const bytes = await RSV.Export.buildOfflineBundle(api);
      RSV.Export.download(bytes, `${fileBase().replace(/-[^-]+$/, '')}-graphics-overhaul-offline.zip`, 'application/zip');
      toast(`Offline bundle saved (${(bytes.length / 1048576).toFixed(1)} MB)`);
    });
  }
  function viewLink() {
    const c = state.lastCam || state.explorer.snapshot();
    const u = new URL(location.href);
    u.search = '';
    const bundled = state.wadHashes.length === 1 && /^freedoom[12]\.wad$/.test(state.wadHashes[0].name) ? state.wadHashes[0].name : null;
    if (bundled) u.searchParams.set('wad', bundled);
    u.searchParams.set('map', state.mapName); u.searchParams.set('mode', settings.mode);
    u.searchParams.set('pos', [Math.round(c.x), Math.round(c.y), c.yaw.toFixed(3), (c.pitch || 0).toFixed(3), state.explorer.noclip ? 1 : 0].join(','));
    return u.toString();
  }

  /* ---------------- main loop ---------------- */
  const TIC = 1 / 35;
  let acc = 0, last = performance.now(), fpsT = 0, fpsN = 0, fps = 0, dynScale = 1, frameAvg = 16;
  function resize() {
    const c = $('#view');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  }
  let slowT = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    if (state.capturing) return; // offscreen photo/gallery capture owns the canvas
    resize();
    const R = state.renderer;
    if (!R || !R.scene || !state.explorer || state.loading) return;
    const ex = state.explorer;
    // mouse look is applied immediately (not interpolated) for responsiveness; it does not affect simulation timing
    if (mouseDX || mouseDY) {
      const k = 0.0022 * settings.mouseSens;
      ex.yaw -= mouseDX * k; ex.prev.yaw -= mouseDX * k;
      const dy = (settings.invertY ? 1 : -1) * mouseDY * k;
      ex.pitch = Math.max(-1.2, Math.min(1.2, ex.pitch + dy)); ex.prev.pitch = ex.pitch;
      mouseDX = mouseDY = 0;
    }
    acc += dt;
    let cam;
    if (state.tour) {
      acc = 0;
      const c = state.tour.update(dt);
      cam = { ...c };
      if (state.tour.done) stopTour();
    } else {
      while (acc >= TIC) { ex.tic(gatherInput()); acc -= TIC; }
      cam = ex.camera(acc / TIC);
      state.idleT += dt;
      if (settings.idleTour && state.idleT > 90 && !state.busy) startTour(true);
    }
    cam.skill = settings.skill;
    state.lastCam = cam;
    // dynamic resolution only changes render scale, never the simulation
    frameAvg = frameAvg * 0.95 + dt * 1000 * 0.05;
    if (settings.dynamicRes) {
      if (frameAvg > 18.5) dynScale = Math.max(0.5, dynScale - 0.01);
      else if (frameAvg < 15) dynScale = Math.min(1, dynScale + 0.005);
    } else dynScale = 1;
    // auto quality: when even the minimum dynamic resolution is too slow for a while, step the preset down
    if (settings.autoQuality && settings.mode !== 0 && !state.recorder && !state.busy) {
      if ((!settings.dynamicRes || dynScale <= 0.501) && frameAvg > 26) slowT += dt; else slowT = Math.max(0, slowT - dt * 0.5);
      if (slowT > 4) {
        slowT = 0;
        const order = ['cinematic', 'ultra', 'high', 'medium', 'low'];
        const i = Math.max(0, order.indexOf(settings.preset === 'custom' ? 'ultra' : settings.preset));
        if (i < order.length - 1) {
          const next = order[i + 1];
          Object.assign(settings, PRESETS[next]); settings.preset = next; saveSettings(); buildSettingsPanel(); dynScale = 1;
          toast(`Auto quality: switched to the ${next} preset for a smoother frame rate (Settings → Automation)`, 4500);
          if (state.map) rebake();
          return;
        }
      }
    }
    const maxRes = { 1080: [1920, 1080], 1440: [2560, 1440], 2160: [3840, 2160] }[settings.maxRes] || [3840, 2160];
    const st = { ...settings, resScale: settings.resScale * dynScale, maxRes };
    try { R.render(cam, now / 1000, dt, st); } catch (e) { showError('Render error', e.stack || e.message); state.renderer.scene = null; return; }
    if (!state.enhancedReady && settings.mode !== 0) setEnhancedReady(true);
    fpsN++; fpsT += dt;
    if (fpsT >= 0.5) {
      fps = fpsN / fpsT; fpsN = 0; fpsT = 0;
      const [iw, ih] = R.stats.internal || [0, 0];
      $('#hud-stats').textContent = `${fps.toFixed(0)} fps · ${iw}×${ih}${settings.dynamicRes ? ` (dyn ${Math.round(dynScale * 100)}%)` : ''} · ${R.stats.draws} draws · ${['Original', 'Enhanced', 'Split'][settings.mode]}${ex.noclip ? ' · noclip' : ''}${R.hdr ? '' : ' · LDR fallback'}`;
    }
  }

  /* ---------------- boot ---------------- */
  function boot() {
    window.addEventListener('error', (e) => showError('Unexpected error', (e.error && e.error.stack) || e.message));
    window.addEventListener('unhandledrejection', (e) => showError('Unexpected error', (e.reason && (e.reason.stack || e.reason.message)) || String(e.reason)));
    const canvas = $('#view');
    try { state.renderer = new RSV.Renderer(canvas); }
    catch (e) { showError('Graphics initialisation failed', e.message); return; }
    if (!state.renderer.hdr) toast('This GPU/browser lacks float render targets: using the LDR fallback path', 5000);
    buildSettingsPanel();
    bindInput(canvas);
    $('#mode-buttons').querySelectorAll('button').forEach((b) => (b.onclick = () => setMode(+b.dataset.mode)));
    $('#btn-settings').onclick = () => togglePanel('#settings');
    $('#btn-report').onclick = () => togglePanel('#report');
    $('#btn-help').onclick = () => togglePanel('#help');
    $('#btn-full').onclick = toggleFullscreen;
    $('#btn-save').onclick = savePos; $('#btn-load').onclick = loadPos;
    $('#btn-shot').onclick = screenshot;
    $('#btn-tour').onclick = toggleTour;
    $('#btn-download').onclick = () => togglePanel('#downloads');
    $('#dl-photo').onclick = dlPhoto; $('#dl-shot').onclick = screenshot; $('#dl-compare').onclick = dlCompare;
    $('#dl-video').onclick = () => (state.recorder ? stopRecording() : startRecording({ seconds: +$('#dl-video-len').value, tour: $('#dl-video-tour').checked }));
    $('#dl-pk3').onclick = dlPk3; $('#dl-gallery').onclick = dlGallery; $('#dl-bundle').onclick = dlBundle;
    $('#dl-cancel').onclick = () => state.busy && state.busy.ctl.abort();
    $('#dl-settings').onclick = () => RSV.Export.download(JSON.stringify(settings, null, 2), 'graphics-overhaul-settings.json', 'application/json');
    $('#dl-settings-in').onchange = async (e) => {
      try {
        const f = e.target.files[0]; if (!f) return;
        const v = JSON.parse(await f.text());
        for (const k of Object.keys(v)) if (k in DEFAULTS && typeof v[k] === typeof DEFAULTS[k]) settings[k] = v[k];
        saveSettings(); buildSettingsPanel(); if (state.map) rebake(); toast('Settings imported');
      } catch (err) { showError('Could not import settings', err.message); }
      e.target.value = '';
    };
    $('#dl-link').onclick = async () => {
      const link = viewLink();
      try { await navigator.clipboard.writeText(link); toast('Link to this view copied'); } catch (err) { prompt('Copy this link:', link); }
    };
    document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => ($(b.dataset.close).hidden = true)));
    $('#map-select').onchange = (e) => loadMap(e.target.value);
    $('#bundled').onchange = (e) => { if (e.target.value) loadBundled(e.target.value); };
    $('#file').onchange = (e) => loadFiles(e.target.files);
    $('#error-close').onclick = () => ($('#error').hidden = true);
    const app = $('#app');
    app.addEventListener('dragover', (e) => { e.preventDefault(); app.classList.add('drag'); });
    app.addEventListener('dragleave', () => app.classList.remove('drag'));
    app.addEventListener('drop', (e) => { e.preventDefault(); app.classList.remove('drag'); loadFiles(e.dataTransfer.files); });
    requestAnimationFrame(frame);
    const params = new URLSearchParams(location.search);
    const wad = params.get('wad');
    if (params.get('mode')) settings.mode = +params.get('mode');
    if (params.get('pos')) { const [x, y, yaw, pitch, nc] = params.get('pos').split(',').map(Number); if (isFinite(x) && isFinite(y)) state.wantPos = { x, y, yaw: yaw || 0, pitch: pitch || 0, noclip: !!nc }; }
    if (wad !== 'none') {
      state.wantMap = params.get('map');
      loadBundled(wad || 'freedoom2.wad');
    } else status(null);
  }

  // expose a small API for automated tests
  const api = { state, settings, loadMap, loadBundled, loadWads, setMode, PRESETS, DEFAULTS, materials, startTour, stopTour, capturePhoto, compareImage, startRecording, stopRecording, viewLink, saveSettings, buildSettingsPanel };
  globalThis.RSVApp = api;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
