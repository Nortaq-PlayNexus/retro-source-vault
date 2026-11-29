/* Retro Source Vault — "Play Any Game" controller (play.html).
 * Detects an uploaded file with RSV.detectGame. Doom-engine WADs go to the Graphics Overhaul;
 * ROMs and discs go to EmulatorJS (emulator-frame.html). A small IndexedDB library lets you relaunch games. */
(function () {
  'use strict';
  const RSV = globalThis.RSV;
  const $ = (s) => document.querySelector(s);
  const CDN = 'https://cdn.emulatorjs.org/stable/data/';
  const LOCAL = 'emulatorjs/data/';
  const PREFS_KEY = 'rsv-play-prefs-v1';
  const MAX_READ = 512 * 1048576; // read files up to 512 MB fully for detection; bigger ones by head only
  const state = { file: null, bios: null, det: null, dataPath: null, mode: null, startedAt: 0, events: [] };
  const RSVPlay = (window.RSVPlay = { pending: null, state, onFrameEvent });

  // ---------- prefs
  const prefs = Object.assign({ look: 'disabled', autostart: true, remember: true, legacy: false }, JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'));
  const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  $('#look').value = prefs.look; $('#autostart').checked = prefs.autostart; $('#remember').checked = prefs.remember; $('#legacy').checked = prefs.legacy;
  for (const id of ['look', 'autostart', 'remember', 'legacy']) $('#' + id).onchange = (e) => { prefs[id] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; savePrefs(); if (id === 'look' && state.mode === 'emu') toast('The new look applies next time you press Play (or pick it in the emulator\'s Settings → Shaders).'); };

  // ---------- system list
  const sysSel = $('#sys');
  sysSel.innerHTML = '<option value="">— choose system —</option><option value="doom">Doom-engine WAD (Graphics Overhaul)</option>' +
    Object.entries(RSV.GAME_SYSTEMS).sort((a, b) => a[1].label.localeCompare(b[1].label)).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
  $('#grid-yes').innerHTML = Object.entries(RSV.GAME_SYSTEMS).filter(([k]) => k !== 'mame').map(([k, v]) =>
    `<div>${v.label}<small>${v.ext.length ? '.' + v.ext.filter((e) => !e.includes('_')).slice(0, 5).join(' .') : k === 'arcade' ? 'ROM-set .zip (MAME/FBNeo name)' : ['pet', 'plus4'].includes(k) ? '.prg / .d64 (pick system)' : 'disc image / zip'}${v.bios && /required/.test(v.bios) ? ' · BIOS needed' : ''}${v.threads ? ' · needs serve.py' : ''}</small></div>`).join('') +
    '<div>Doom-engine IWAD / PWAD<small>Graphics Overhaul renderer</small></div>';
  sysSel.onchange = () => { updatePlayButton(); updateBiosNote(); };

  // ---------- helpers
  function toast(t, ms = 3500) { const el = $('#toast'); el.textContent = t; el.style.display = 'block'; clearTimeout(toast._t); toast._t = setTimeout(() => (el.style.display = 'none'), ms); }
  const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  function status(t) { $('#status').textContent = t; }

  async function resolveDataPath() {
    if (state.dataPath) return state.dataPath;
    try { const r = await fetch(LOCAL + 'loader.js', { method: 'HEAD', cache: 'no-store' }); if (r.ok) return (state.dataPath = LOCAL); } catch (e) {}
    return (state.dataPath = CDN);
  }

  async function readForDetection(file) {
    if (file.size <= MAX_READ) return new Uint8Array(await file.arrayBuffer());
    return new Uint8Array(await file.slice(0, 1048576).arrayBuffer());
  }

  async function inflateEntry(entry) {
    if (entry.method === 0) return entry.data.slice();
    if (entry.method !== 8) throw new Error('Unsupported ZIP compression method ' + entry.method);
    const ds = new DecompressionStream('deflate-raw');
    const buf = await new Response(new Blob([entry.data]).stream().pipeThrough(ds)).arrayBuffer();
    return new Uint8Array(buf);
  }

  // ---------- file intake
  async function takeFile(file, opts = {}) {
    if (!file) return;
    stop(true);
    state.file = file; state.bios = opts.bios || null; state.libId = opts.libId || null;
    $('#bios-name').textContent = state.bios ? state.bios.name : 'none';
    status('Reading ' + file.name + '…');
    let u8;
    try { u8 = await readForDetection(file); } catch (e) { return showDet({ kind: 'unknown', label: 'Unreadable file', message: 'The browser could not read this file: ' + e.message }); }
    const det = RSV.detectGame(u8, file.name);
    if (opts.system) { det.system = opts.system; det.forced = true; }
    state.det = det; state.u8 = file.size <= MAX_READ ? u8 : null;
    showDet(det);
    status('');
    const confident = (det.kind === 'emulator' && !det.guessed && !(det.needsBios && /required/.test(det.needsBios) && !state.bios)) || det.kind === 'doom';
    if ((prefs.autostart && confident) || opts.play) play();
  }

  function showDet(det) {
    $('#det').style.display = 'block';
    const pill = $('#det-pill');
    const cls = { emulator: det.guessed ? 'warn' : 'ok', doom: 'doom', unsupported: 'bad', unknown: 'bad', archive: 'warn' }[det.kind] || 'warn';
    pill.className = 'pill ' + cls;
    pill.textContent = { emulator: det.guessed ? 'GUESSED' : 'PLAYABLE', doom: 'DOOM WAD', unsupported: 'NOT IN BROWSER', unknown: 'UNKNOWN', archive: 'ARCHIVE' }[det.kind] || det.kind;
    $('#det-sys').textContent = det.label;
    $('#det-file').textContent = state.file ? `${state.file.name} · ${fmtSize(state.file.size)}` : '';
    $('#det-msg').textContent = det.kind === 'emulator' && !det.guessed ? det.message + (det.title ? '' : '') : det.message;
    sysSel.value = det.kind === 'doom' ? 'doom' : det.kind === 'emulator' ? det.system : '';
    updateBiosNote(); updatePlayButton();
  }

  function updateBiosNote() {
    const S = RSV.GAME_SYSTEMS[sysSel.value];
    $('#bios-note').textContent = S && S.bios ? 'BIOS: ' + S.bios + '. Use a BIOS dumped from your own console.' : '';
    $('#bios-row').style.display = S ? '' : 'none';
  }
  function updatePlayButton() {
    const v = sysSel.value, b = $('#btn-play');
    b.disabled = !state.file || !v;
    b.textContent = v === 'doom' ? '▶ Open in Graphics Overhaul' : state.det && state.det.kind === 'unsupported' && v ? '▶ Try anyway as ' + (RSV.GAME_SYSTEMS[v] || {}).label : '▶ Play';
  }

  // ---------- launching
  async function play() {
    const sys = sysSel.value;
    if (!state.file || !sys) return;
    if (sys === 'doom') return playDoom();
    const S = RSV.GAME_SYSTEMS[sys];
    if (S.bios && /required/.test(S.bios) && !state.bios) toast(`${S.label} usually needs a BIOS (${S.bios}). Trying without one.`, 5000);
    const dataPath = await resolveDataPath();
    state.gameId = await gameId(state.file);
    RSVPlay.pending = {
      file: state.file, name: state.file.name, system: sys, label: S.label, bios: state.bios, biosName: state.bios && state.bios.name,
      dataPath, shader: prefs.look, threads: !!S.threads, legacy: prefs.legacy, autostart: false, gameId: state.gameId,
    };
    state.mode = 'emu'; state.events = []; state.startedAt = performance.now();
    $('#doom').style.display = 'none'; $('#doom').removeAttribute('src');
    $('#placeholder').style.display = 'none';
    const f = $('#emu'); f.style.display = 'block'; f.src = 'emulator-frame.html?t=' + Date.now();
    $('#now').textContent = `${state.file.name} · ${S.label}`;
    status(dataPath === CDN ? 'Loading emulator core from cdn.emulatorjs.org…' : 'Loading local emulator core…');
    $('#btn-stop').disabled = false; $('#btn-full').disabled = false;
    remember(sys);
  }

  async function playDoom() {
    let name = state.file.name, buf;
    try {
      const u8 = state.u8 || new Uint8Array(await state.file.arrayBuffer());
      if (state.det && state.det.inner) {
        const entry = RSV.readZip(u8).find((e) => e.name === state.det.inner);
        buf = (await inflateEntry(entry)).buffer; name = entry.name.split('/').pop();
      } else buf = u8.slice().buffer;
    } catch (e) { return toast('Could not read the WAD: ' + e.message, 6000); }
    state.mode = 'doom';
    $('#emu').style.display = 'none'; $('#emu').removeAttribute('src');
    $('#placeholder').style.display = 'none';
    const f = $('#doom'); f.style.display = 'block';
    $('#now').textContent = `${name} · Graphics Overhaul`;
    $('#btn-stop').disabled = false; $('#btn-full').disabled = false;
    status('Starting the renderer…');
    const ready = () => new Promise((res, rej) => {
      const t0 = performance.now();
      (function poll() {
        const app = f.contentWindow && f.contentWindow.RSVApp;
        if (app && app.loadWads && f.contentDocument && f.contentDocument.readyState === 'complete') return setTimeout(() => res(app), 50);
        if (performance.now() - t0 > 30000) return rej(new Error('renderer did not start'));
        setTimeout(poll, 150);
      })();
    });
    if (!f.src || !/enhanced-game\.html/.test(f.src)) f.src = 'enhanced-game.html?wad=none';
    try {
      const app = await ready();
      // copy into the overhaul frame's realm: WadFile checks `instanceof ArrayBuffer`, which fails across frames
      const local = new f.contentWindow.Uint8Array(buf.byteLength); local.set(new Uint8Array(buf));
      await app.loadWads([{ name, buffer: local.buffer }]);
      const err = f.contentDocument.querySelector('#error:not([hidden])');
      if (err) { status(''); return; } // the overhaul shows its own clear error (e.g. PWAD without IWAD)
      status('');
      remember('doom');
    } catch (e) { status(''); toast('The Graphics Overhaul could not open it: ' + (e.message || e), 7000); }
  }

  function stop(silent) {
    for (const id of ['emu', 'doom']) { const f = $('#' + id); f.style.display = 'none'; f.removeAttribute('src'); }
    $('#placeholder').style.display = 'block';
    $('#btn-stop').disabled = true; $('#btn-full').disabled = true;
    state.mode = null; RSVPlay.pending = null;
    if (!silent) { $('#now').textContent = 'No game loaded'; status(''); }
  }

  function onFrameEvent(type, detail) {
    state.events.push({ type, detail, t: Math.round(performance.now() - state.startedAt) });
    if (type === 'ready') status('Ready. Press the Start button in the player.');
    if (type === 'start') status('Running');
    if (type === 'error') status(detail && detail.title || 'Error');
    if (type === 'exit') stop();
  }

  async function gameId(file) {
    // stable per-file id so EmulatorJS keeps save data per game
    const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
    let h = 2166136261 >>> 0;
    for (let i = 0; i < head.length; i++) h = Math.imul(h ^ head[i], 16777619) >>> 0;
    return (h ^ file.size) >>> 0;
  }

  // ---------- library (IndexedDB)
  const DB = { db: null };
  function openDb() {
    if (DB.db) return Promise.resolve(DB.db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('rsv-play', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('games', { keyPath: 'id' });
      r.onsuccess = () => res((DB.db = r.result)); r.onerror = () => rej(r.error);
    });
  }
  const tx = async (mode, fn) => { const db = await openDb(); return new Promise((res, rej) => { const t = db.transaction('games', mode); const out = fn(t.objectStore('games')); t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error); }); };
  async function remember(system) {
    if (!prefs.remember || !state.file) return;
    if (state.file.size > 1024 * 1048576) return toast('Too big to keep in the library (over 1 GB). It still plays.');
    try {
      const id = state.libId || `${state.file.name}|${state.file.size}`;
      await tx('readwrite', (s) => s.put({ id, name: state.file.name, size: state.file.size, system, label: system === 'doom' ? 'Doom WAD' : RSV.GAME_SYSTEMS[system].label,
        blob: state.file, bios: state.bios ? { name: state.bios.name, blob: state.bios } : null, played: Date.now() }));
      const all = await listLib();
      for (const g of all.slice(12)) await tx('readwrite', (s) => s.delete(g.id));
      renderLib();
    } catch (e) { console.warn('library save failed', e); }
  }
  async function listLib() { try { const all = await tx('readonly', (s) => s.getAll()); return (all || []).sort((a, b) => b.played - a.played); } catch (e) { return []; } }
  async function renderLib() {
    const ul = $('#lib'), games = await listLib();
    if (!games.length) { ul.innerHTML = '<li class="small">Games you play are kept here, stored only in this browser.</li>'; return; }
    ul.innerHTML = '';
    for (const g of games) {
      const li = document.createElement('li');
      li.innerHTML = `<span title="${g.name.replace(/"/g, '&quot;')}">${g.name.replace(/</g, '&lt;')}<br><small>${g.label} · ${fmtSize(g.size)}</small></span>`;
      const pb = document.createElement('button'); pb.textContent = '▶'; pb.title = 'Play';
      pb.onclick = () => takeFile(new File([g.blob], g.name), { system: g.system, bios: g.bios ? new File([g.bios.blob], g.bios.name) : null, play: true, libId: g.id });
      const db = document.createElement('button'); db.textContent = '✕'; db.title = 'Remove from library';
      db.onclick = async () => { await tx('readwrite', (s) => s.delete(g.id)); renderLib(); };
      li.append(pb, db); ul.appendChild(li);
    }
  }
  $('#btn-clear').onclick = async () => { if (!confirm('Remove all games from the library? (Your save files in the emulator are kept.)')) return; await tx('readwrite', (s) => s.clear()); renderLib(); };

  // ---------- wiring
  const drop = $('#drop');
  drop.onclick = () => $('#file').click();
  drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#file').click(); } };
  $('#file').onchange = (e) => { takeFile(e.target.files[0]); e.target.value = ''; };
  $('#btn-bios').onclick = () => $('#bios').click();
  $('#bios').onchange = (e) => { state.bios = e.target.files[0] || null; $('#bios-name').textContent = state.bios ? state.bios.name : 'none'; e.target.value = ''; };
  for (const ev of ['dragenter', 'dragover']) document.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); });
  for (const ev of ['dragleave', 'drop']) document.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'drop' || e.target === drop) drop.classList.remove('over'); });
  document.addEventListener('drop', (e) => {
    const files = [...(e.dataTransfer && e.dataTransfer.files || [])];
    if (!files.length) return;
    // dropping a game + a BIOS together: the BIOS is recognised by name
    const isBios = (f) => /bios|scph|kick|panafz|lynxboot|disksys|pcfx\.rom|syscard/i.test(f.name);
    const game = files.find((f) => !isBios(f)) || files[0], bios = files.find((f) => f !== game && isBios(f));
    takeFile(game, { bios });
  });
  $('#btn-play').onclick = () => play();
  $('#btn-stop').onclick = () => stop();
  $('#btn-full').onclick = () => { const f = state.mode === 'doom' ? $('#doom') : $('#emu'); (f.requestFullscreen || f.webkitRequestFullscreen || (() => {})).call(f); };

  renderLib();
  Object.assign(RSVPlay, { takeFile, play, stop, resolveDataPath, listLib, prefs });
})();
