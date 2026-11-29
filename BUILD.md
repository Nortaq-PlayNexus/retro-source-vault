# BUILD

## 1. The renderer (this package)

There's no compile step: the renderer is plain ES2017 JavaScript plus GLSL ES 3.00.

```bash
cd retro-source-vault
python3 tools/serve.py 8000                 # run (adds COOP/COEP for threaded emulator cores; plain http.server also works)
python3 tools/build_standalone.py           # optional: inline JS → enhanced-game.standalone.html
node tests/run-tests.js                     # headless tests (Node 18+)
npm i playwright && npx playwright install chromium
node tests/browser-test.mjs                 # browser tests (server must be running)
```

**Asset processing** happens at load time in the browser, so there's no offline step and nothing is written back:
1. `wad.js` validates the header and directory and builds the inspection report.
2. `assets.js` decodes PLAYPAL, COLORMAP, PNAMES, TEXTURE1/2 composites, patches (including tall patches), flats and sprites into new buffers.
3. `map.js` parses the map lumps into frozen objects, then builds render-only geometry: subsector polygons by clipping through the BSP, and walls with vanilla pegging.
4. `lightbake.js` bakes the lightmap from the original sector light levels.
5. `renderer.js` uploads two texture sets per texture: RG8 palette indices for the original renderer, and sRGB RGBA with mipmaps and anisotropy for the enhanced renderer.

6. `tour.js` plans the automatic camera route from the frozen map (portal graph plus Dijkstra) without modifying anything.
7. `export.js` and `zip.js` build downloads in the browser. `Renderer.bakeMaterial()` renders the enhanced material shader (`uBake = 1`) onto an orthographic quad whose world coordinates equal texel coordinates. It writes three RGBA8 targets: sRGB albedo with original alpha, a tangent-space normal, and spec/roughness/emissive. Four period-offset bakes are blended so procedural noise tiles seamlessly. The result is packed into a stored ZIP (.pk3) with `hires/`, `materials/*` and `GLDEFS.txt`.

**Render pipeline (enhanced)**: G-buffer MRT (colour, view normal, material) → SSAO (12–20 samples, temporally rotated) → SSR (half or full resolution) + blur → composite (AO, reflections, crack fill, volumetric haze) → luminance mip → auto-exposure → bloom chain → tonemap and grade (ACES, AgX or PBR Neutral) → TAA (reprojection plus variance clipping, history in RGBA16F) → final (CAS sharpening or FXAA, grain, accessibility). With TAA on, the enhanced projection is jittered with Halton(2,3). The original renderer uses the unjittered matrix.

To ship your own Freedoom version, replace the files in `wads/` (BSD-licensed). Don't redistribute commercial IWADs.

## 2. Turning it into the full game (engine in WebAssembly)

This is the part that isn't built in this package. Here's the recommended route.

**Engine:** [Chocolate Doom](https://github.com/chocolate-doom/chocolate-doom) (GPLv2, vanilla-accurate) or `doomgeneric` (a minimal port of linuxdoom). The original `id-Software/DOOM` source also works with a small platform layer.

**SDKs:** Emscripten 3.1+ (emsdk), CMake 3.20+, Python 3, and SDL2 (Emscripten port, `-sUSE_SDL=2 -sUSE_SDL_MIXER=2`) for audio and input.

```bash
git clone https://github.com/emscripten-core/emsdk && cd emsdk && ./emsdk install latest && ./emsdk activate latest && source ./emsdk_env.sh
git clone https://github.com/chocolate-doom/chocolate-doom && cd chocolate-doom
emcmake cmake -B build-wasm -DCMAKE_BUILD_TYPE=Release
cmake --build build-wasm -j
# link flags (add to the chocolate-doom target):
#   -sUSE_SDL=2 -sUSE_SDL_MIXER=2 -sALLOW_MEMORY_GROWTH=1 -sASYNCIFY -sFORCE_FILESYSTEM=1
#   -sEXPORTED_FUNCTIONS=_main,_rsv_get_state -sEXPORTED_RUNTIME_METHODS=FS,HEAPU8,HEAP32,cwrap
#   -lidbfs.js   (persist savegames in IndexedDB)
```

**The bridge.** This keeps gameplay untouched: the engine keeps running its own 35 Hz `TryRunTics` loop. Add one read-only C function that copies state into a shared buffer each frame. It never writes to engine state:

```c
// rsv_bridge.c: read-only state export
int rsv_get_state(int *out) {
  // [0..3] viewx, viewy, viewz (fixed_t), viewangle
  // per sector: floorheight, ceilingheight, lightlevel   (doors/lifts/light specials come from the engine)
  // per mobj:   x, y, z, angle, sprite, frame (incl. FF_FULLBRIGHT), flags (MF_SHADOW for fuzz)
  // HUD/menus:  render the engine's own 320x200 status bar + menu layer into a texture (unchanged)
}
```

JavaScript then feeds that to the renderer instead of `Explorer`:
- **Camera**: `{x: viewx/65536, y: viewy/65536, z: viewz/65536, yaw: viewangle * 2π / 2^32, pitch: 0}`.
- **Sectors**: write floor, ceiling and light into `renderer.scene.secData` and set `scene.lights` to engine values. Moving floors and ceilings need the vertex shader to read heights from the sector texture. The data layout already exists (`sectorRow(s, 0)`); wall and flat vertices would store a `(sector, floor|ceiling)` reference instead of a baked Z.
- **Things**: replace `scene.things` with the engine's mobj list (sprite, frame and rotation exactly as the engine selects them).
- **Original renderer toggle**: blit the engine's own software framebuffer (`I_FinishUpdate`) for 100% vanilla output. The WebGL "Original" mode here is a close reproduction for comparison.

The engine owns physics, collision, AI, damage, doors and RNG, so the overhaul can't change any of them. Demo playback (`-timedemo demo1`) produces identical results in both modes, which makes it the best determinism test.

## 3. Packaging

```bash
python3 tools/build_standalone.py
zip -r retro-source-vault.zip index.html enhanced-game.html enhanced-game.standalone.html engine wads tests tools README.md BUILD.md
```

The ZIP runs from any static file server; no backend is required.

## 4. Play Any Game (play.html)
- Detection: `engine/romdetect.js`, a pure function of bytes and file name with unit tests in `tests/run-tests.js`. To add a system, add an entry to `SYSTEMS` (EmulatorJS system id → label/extensions/BIOS) and, if possible, a header signature in `detectGame`.
- Controller: `engine/play.js`. It stores the job in `window.RSVPlay.pending` and reloads `emulator-frame.html`, which rebuilds the `File` in its own realm (EmulatorJS uses `instanceof File`) and sets the `EJS_*` globals.
- Doom WADs are copied into the overhaul iframe's realm and passed to `RSVApp.loadWads`.
- Vendoring EmulatorJS for offline use: extract the release into `emulatorjs/` (≈ 50–400 MB depending on how many cores you keep). Remove unneeded `data/cores/*.data` files to save space.
- Regenerate the test ROM: `python3 tools/make_test_rom.py`.
