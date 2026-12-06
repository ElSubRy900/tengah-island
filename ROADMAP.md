# Tengah Island — Development Roadmap

**Tengah Island** is an atmospheric, AAA-inspired 3D open-world survival island web game set across sun-bleached beaches, lush equatorial hills, and quiet, overgrown tropical town streets.

---

## Target Devices & Core Engineering Guardrails

- **Samsung Galaxy S25 Ultra**: High-DPI AMOLED display, edge-to-edge portrait and landscape play, `100dvh`, safe-area inset aware HUD.
- **Samsung Galaxy Z Fold 5**: Live runtime adaptation across the narrow folded cover display and wide unfolded inner display, including fold/unfold and orientation changes without page reloads.
- **Performance & Rendering Baseline**:
  - Three.js `WebGLRenderer` with `ACESFilmicToneMapping`, `SRGBColorSpace`, and `PCFShadowMap`.
  - Pixel density capped at `Math.min(window.devicePixelRatio, 2)`.
  - Steady **60 FPS** target with zero per-frame heap allocations inside `update()` loops and full GPU/DOM disposal.
  - Strict TypeScript (`strict`, `noUnusedLocals`, `noUnusedParameters`) and branch-protected PR workflow.

---

## Phase History & Milestones

### ✅ Completed — `v0.1.0`: Engine Bootstrap & CI/CD Pipeline
*Merged via [PR #1](https://github.com/ElSubRy900/tengah-island/pull/1)*
- Established `AGENTS.md` project constitution and branch-protected PR workflow.
- Configured Vite + strict TypeScript + Three.js modular scaffold (`src/core/`, `src/world/`, `src/ui/`).
- Built responsive `Engine` lifecycle with `ResizeObserver`, fold/orientation listeners, pixel ratio cap, and live FPS sampling.
- Delivered golden-hour equatorial sunset sky shader, initial island terrain, rotating lighthouse beacon, animated ocean shader, and glassmorphism mobile HUD badge.

---

### ✅ Completed — `v0.2.0`: Walkable Island Core & Dual-Thumb 3rd-Person Controls
*Merged via [PR #2](https://github.com/ElSubRy900/tengah-island/pull/2)*
- **Expanded ~240m × 240m Deterministic Island (`src/world/Terrain.ts`)**:
  - Smooth heightmap (`getTerrainHeight(x, z)`) with sandy coves and beaches, grassy hills, a winding dirt trail up to Lighthouse Hill, and a flat coastal town corridor.
  - Named geographic zones: `Harbor Pier`, `Quiet Town Street`, `Lighthouse Hill`, and `Coastal Beach`.
- **Organic Gerstner/FBM Ocean (`src/world/Ocean.ts`)**:
  - Multi-directional non-orthogonal layered Gerstner swells, domain-warped FBM surface ripples (eliminating grid/checkerboard artifacts), and heightmap-driven shoreline foam.
- **Empty Overgrown Town Street & Obstacles (`src/world/TownProps.ts`, `src/world/CollisionWorld.ts`, `src/world/IslandWorld.ts`)**:
  - Harbor pier leading onto a weathered asphalt street with faded lane markings, raised sidewalks, 8 warm glowing streetlamps, an empty tropical bus-stop shelter, 5 stylized coastal shophouses, creeping instanced grass tufts, shoreline boulders, and swaying tropical trees.
  - Circle and oriented-box (`OBB`) collision resolution with smooth wall sliding and knee-high shoreline wading clamp.
- **Playable 3rd-Person Survivor & Damped Camera (`src/player/`)**:
  - Procedural articulated 3D survivor (head, torso, survival backpack, arms, legs, shadow-casting) with smooth Idle, Walk, Sprint, and Jump/Airborne procedural animations.
  - Camera-relative movement, smooth yaw turn interpolation, gravity + jump physics grounded to walkable terrain/pier surfaces.
  - Dedicated `ThirdPersonCamera` with exponential follow damping, yaw/pitch look, and terrain-clearance clamping so the camera never clips underground.
- **True Multi-Touch Mobile Controls & HUD (`src/input/`, `src/ui/`)**:
  - Independent `PointerEvent` (`pointerId`) tracking for simultaneous left-thumb analog stick, right-side camera orbit drag, and bottom-right `JUMP` / `SPRINT` glassmorphism action arc, plus `WASD`/Arrows + `Space` + `Shift` + Mouse drag fallback.
  - Updated HUD (`TENGAH ISLAND • v0.2.0 WALKABLE CORE`, live FPS, active zone indicator, auto-fading startup hint).

---

### ✅ Completed — `v0.3.0`: AAA Atmosphere, PBR Materials, Day/Night Cycle & Survivor Flashlight
*Merged via [PR #3](https://github.com/ElSubRy900/tengah-island/pull/3)*
- **Procedural PBR Surface Textures (`src/world/ProceduralTextures.ts`)**:
  - Tileable offscreen `<canvas>` texture sets (`map` + `bumpMap` + `roughnessMap` with anisotropic filtering and proper `SRGBColorSpace` for albedo maps) generated at startup with zero external downloads: weathered cracked asphalt & concrete sidewalk grain, aged tropical stucco walls with subtle damp moss weathering near foundations, weathered timber planks for the harbor pier, and dual-biome sand ripples + multi-tone turf/soil detail on terrain.
- **Dynamic Day / Sunset / Misty Dusk / Starry Night Cycle (`src/world/AtmosphereSystem.ts`)**:
  - Smooth time-of-day presets (`Tropical Day`, `Golden Sunset` default, `Misty Dusk`, `Starry Night`, and continuous `Auto` progression) driving synchronized sky dome gradients, twinkling spherical-cell stars, sun/moon directional lighting, hemisphere fill, exponential fog, ocean water & specular reflections, streetlamp halos, lighthouse beam intensity, and warm lit shophouse windows.
- **Survivor Flashlight / Torch (`src/player/SurvivorTorch.ts`, `src/ui/`, `src/input/`)**:
  - Shoulder-mounted flashlight barrel with forward-offset `THREE.SpotLight` beam aligned smoothly with survivor/camera aim, zero shader-recompile hitches on toggle, mobile `TORCH` toggle button in the bottom-right thumb arc, `F` key shortcut, and auto-activation on entering `Starry Night`.
- **GPU-Instanced Overgrown Foliage & Ambient Particles (`src/world/FoliageSystem.ts`, `src/world/AmbientParticles.ts`)**:
  - `THREE.InstancedMesh` grass tufts and arching tropical ferns with GPU vertex wind-sway scattered across road shoulders, sidewalks, building foundations, and hillsides in 2 draw calls.
  - Floating golden dust motes by day/sunset transitioning into softly pulsing green-gold fireflies at night (`THREE.Points`).
- **Mobile-Optimized Rendering & Post-Processing (`src/core/PostProcessing.ts`, `src/ui/HudOverlay.ts`)**:
  - Single-pass `FX: FAST` default rendering with smart tablet DPR capping for 80–120 FPS performance, optional half-resolution `FX: BLOOM` (`EffectComposer` + `RenderPass` + `UnrealBloomPass` + `OutputPass`), Galaxy Z Fold 5 fold/unfold resize handling, and top-right HUD pill for time cycling and graphics toggle.
- **Spring-Arm Camera Collision & Thin-Prop Occlusion Fade (`src/player/ThirdPersonCamera.ts`, `src/world/CollisionWorld.ts`)**:
  - Fast analytical 3D spring-arm collision with asymmetric pull-in / ease-out damping against solid structures (shophouses, roofs/verandas, lighthouse, boulders) plus smooth sightline opacity fading for thin streetlamps, bus shelter, and trees without camera whiplash.

---

### ✅ Completed — `v0.4.0`: Open-World Multi-Zone Island Expansion (~600m × 600m), Enterable Buildings & AAA Compass
*Merged via [PR #4](https://github.com/ElSubRy900/tengah-island/pull/4)*
- **600m × 600m Open-World Island & 2400m Ocean Horizon (`src/world/Terrain.ts`, `src/world/Ocean.ts`, `src/world/AtmosphereSystem.ts`)**:
  - Deterministic `getTerrainHeight(x, z)` expanded to a 600m × 600m multi-zone island (`240 × 240` terrain mesh) surrounded by a 2400m vertex-warped ocean horizon, flat graded road/plaza/building corridors, carved freshwater stream riverbed, and zero Z-fighting.
  - Player-centered `95m × 95m` directional sun shadow frustum with world-space shadow-texel snapping across all elevations (`y = 0..26m+`).
- **6 Interconnected Named Open-World Zones (`src/world/TownProps.ts`, `src/world/ZoneLandmarks.ts`, `src/world/IslandWorld.ts`)**:
  - **Harbor Pier**: Southern wooden arrival pier & coastal entry road.
  - **Town Crossroads & Plaza**: Central 4-way asphalt intersection with `polygonOffset` faded crosswalks, 4 corner blinking amber traffic lights (zero-cost emissive bulbs/halos), empty bus interchange shelter, Singapore Tengah-inspired open-ground Void-Deck covered pillar plaza, 6 closed coastal shophouses, plus **two enterable open-doorway buildings** (Abandoned Convenience Store & Coastal Café) softly lit with zero-cost emissive ceiling fixtures and floor glow.
  - **Rainforest Valley & Bridge**: Lush eastern trail featuring an animated translucent freshwater stream cutting to the sea, spanned by a walkable arched wooden footbridge with railings, mossy boulders, and dense instanced ferns.
  - **Radio Watchtower Ridge**: High northern hill peak reached by a winding dirt trail, topped with an instanced steel lattice communications tower with a pulsing red aviation warning beacon and concrete equipment bunker.
  - **Lighthouse Headland**: Western coastal cliff with the rotating-beam octagonal lighthouse.
  - **Shipwreck Cove**: Secluded sandy cove with a tilted, stranded coastal vessel hull half-resting in shallow surf, wooden crates, and driftwood.
- **Seamless Multi-Level Physics, Indoor Camera & Mobile Instancing (`src/world/CollisionWorld.ts`, `src/player/`, `src/world/FoliageSystem.ts`)**:
  - `getSupportHeight(x, z, currentY)` walkable elevated surface system for the wooden footbridge, Harbor Pier, plaza/patio decks, and enterable building floors.
  - Individual segmented wall/pillar `Box3` colliders leaving doorways open, paired with wall and roof-slab `Box3` camera occluders so `ThirdPersonCamera` smoothly tucks indoors under ceilings.
  - GPU-instanced trees (4 draw calls with vertex wind-sway), shoreline/stream boulders, and ~3,000 grass tufts & tropical ferns with zero new real-time `PointLight`s.
- **AAA Top-Center Compass Bar & Zone Discovery (`src/ui/CompassOverlay.ts`, `src/ui/HudOverlay.ts`)**:
  - Compact glassmorphism horizontal compass ribbon centered at the top of the viewport (responsive on narrow Fold 5 cover & S25 Ultra screens), scrolling with camera yaw (`N..NW`) and rendering POI icons + live meter distances for all 6 zones.
  - Subtle 2-second zone discovery title banner on first entry into each zone, plus updated `TENGAH ISLAND • v0.4.0 OPEN WORLD` badge.

---

### ✅ Completed — `v0.5.0`: Sculpted Jointed Survivor, Tropical Flora, Urban Detail & GLB Asset Pipeline
*Merged via [PR #5](https://github.com/ElSubRy900/tengah-island/pull/5)*
- **Anatomical Multi-Joint Survivor Rig (`src/player/SurvivorMesh.ts`, `src/player/SurvivorTorch.ts`)**:
  - Sculpted stylized-realistic 3D explorer built from smooth `CapsuleGeometry`, `SphereGeometry`, and tapered `CylinderGeometry` (head with explorer cap/hair, neck, layered field vest with collar & pockets, tactical backpack with top bedroll cylinder & side canteen, cargo trousers, and rugged boots).
  - True 2-bone hierarchical limb rig (`Upper Arm -> Elbow Pivot -> Forearm + Hand` and `Thigh -> Knee Pivot -> Shin + Boot`) with enhanced procedural `Idle`, `Walk`, `Sprint`, and `Jump` animations featuring natural knee/elbow flexion and subtle torso lean/bob.
  - 3D handheld flashlight attached to the right hand that raises smoothly forward to aim the `SpotLight` whenever `TORCH: ON` is active.
- **GLTF/GLB Asset Loader Pipeline (`src/core/AssetLoader.ts`, `public/models/manifest.json`, `public/models/README.md`)**:
  - Clean `GLTFLoader` + `AnimationMixer` pipeline driven by `public/models/manifest.json` (defaulting to `{ "survivorGlb": null }` for zero 404 requests today, automatically swapping in a rigged `.glb` survivor and embedded animations when configured).
- **Instanced Coconut Palms, Tropical Rain Trees & Broadleaf Bushes (`src/world/TropicalFlora.ts`, `src/world/GeometryUtils.ts`, `src/world/IslandWorld.ts`)**:
  - Per-material `mergeGeometries` botanical archetypes rendered via `THREE.InstancedMesh` with GPU vertex wind-sway and smooth GPU camera-sightline / lens-proximity dither fade so foliage never blocks the player:
    - **Coastal Coconut Palms** (curved ringed trunk + arching multi-segment palm fronds + coconuts) along beaches, Harbor Pier, and Shipwreck Cove.
    - **Tropical Rain Trees** (flared buttressed trunk + branching limbs + multi-cluster organic canopy) along Town Crossroads, streets, hills, and Rainforest Valley, plus lush tropical broadleaf bushes along building edges and stream banks.
- **Weathered Southeast Asian Architectural & Prop Details (`src/world/TownProps.ts`, `src/world/ZoneLandmarks.ts`, `src/world/ProceduralTextures.ts`)**:
  - Merged architectural trim (recessed window frames, louvered tropical shutters, exterior wall-mounted AC condenser boxes, awning valances/corbels), weathered canvas-textured signboards (`TENGAH MART`, `KOPI CAFE`, and shophouse fascia signs), instanced park benches, enriched streetlights, and framed coastal wooden crates & ribbed steel drums with clean colliders and zero Z-fighting.
- **120Hz Mobile Performance & Interior Polish (`src/world/Terrain.ts`, `src/world/TropicalFlora.ts`, `src/world/TownProps.ts`, `src/core/Engine.ts`)**:
  - 6×6 chunked terrain, quadrant-partitioned `InstancedMesh` flora and shoreline boulders, locked DPR & shadow budgets (`FX: 120Hz` default), warm café/mart interior ceilings, and clean charcoal town asphalt.

---

### ✅ Completed — `v0.6.0`: Survival Mechanics, Scavenging, Island Lore Notes & 3D Procedural Audio
*Merged via [PR #6](https://github.com/ElSubRy900/tengah-island/pull/6)*
- **Scavenging & Contextual Interact System (`src/gameplay/ScavengeSystem.ts`, `src/gameplay/SurvivalTypes.ts`)**:
  - 24 distinct 3D pickups across all 6 island zones (`Harbor Pier` crates & bench, `TENGAH MART` shelves/cooler/counter, `KOPI CAFE` counter/tables, `Void-Deck Plaza` noticeboard & bench, `Bus Shelter`, `Rainforest Bridge` & valley trail, `Lighthouse Headland`, `Shipwreck Cove` cargo, and `Radio Watchtower` bunker) with a zero-light-cost emissive highlight ring when nearby.
  - 4 consumable types (`Mineral Water`, `Canned Ration / Kaya Tin`, `Battery Cell`, `First-Aid Kit`) plus **6 Story Lore Notes** (`Harbor Log`, `Plaza Evacuation Notice`, `Tengah Mart Note`, `Valley Ranger Memo`, `Shipwreck Log`, `Watchtower Signal`) revealing the atmospheric mystery of the Tengah Island evacuation.
  - `pointerId`-isolated contextual right-side mobile button (`✋ PICK UP: ...` / `📖 READ: ...`) and `E` keyboard shortcut shown strictly within `2.4m` of the nearest uncollected pickup.
- **Stamina, Hydration, Energy & Torch Battery Survival Loop (`src/gameplay/SurvivalState.ts`, `src/player/SurvivorTorch.ts`)**:
  - Gentle sprint stamina drain with smooth walk/idle recovery (sprint temporarily paused at `0%` until `>= 20%`), relaxed open-world hydration and energy drain, and slow flashlight battery drain that dims gracefully to an emergency low beam at `0%` rather than breaking night visibility.
  - GPU-composited (`transform: scaleX`) survival micro-bars rendered neatly beneath the top-left HUD badge with throttled, quantized DOM updates to preserve locked 110–120 FPS performance.
- **Backpack & Lore Journal Modal with LocalStorage Save (`src/ui/SurvivalModalOverlay.ts`, `src/gameplay/SaveSystem.ts`)**:
  - Compact `🎒 BAG` button (item count & `📄 X/6`) opening a glassmorphism **Supplies** (`USE`) and **Island Notes** (re-read discovered lore) modal that pauses camera drag underneath, paired with a two-step `Reset Progress` control.
  - Safe versioned `localStorage` auto-save (`tengah_save_v06`, wrapped in `try/catch`) persisting collected pickup IDs, read lore notes, discovered zones, audio mute state, and survival stats.
- **Zero-Download Web Audio 3D Island Soundscape (`src/audio/SoundSystem.ts`)**:
  - Synthesized Web Audio soundscape unlocked cleanly on first user gesture with a `🔊 / 🔇` toggle in the top-right HUD pill: distance-modulated ocean surf, babbling rainforest stream, tropical ridge breeze, `Dusk`/`Night` cricket chirps, stride-synced surface-aware footsteps (`wood`, `asphalt`, `sand`, `grass`, `water`), and tactile chimes for Torch click, item pickup, and note discovery.

---

### ✅ Completed — `v0.7.0`: Living Tropical Island — Dynamic Rainstorms, Wet Street Reflections, Roof Shelter & Ambient Wildlife
*Merged via [PR #7](https://github.com/ElSubRy900/tengah-island/pull/7)*
- **Dynamic Tropical Weather System (`src/world/WeatherSystem.ts`, `src/world/AtmosphereSystem.ts`, `src/ui/HudOverlay.ts`)**:
  - Smooth weather states (`Clear`, `Overcast`, `Rain`, `Storm`, plus `Auto` ~150s equatorial weather cycle) toggled via a compact weather button in the top-right HUD pill and persisted across reloads in `localStorage`.
  - 450-drop camera-following `LineSegments` rain streak pool active strictly during `Rain` and `Storm`, with zero new `PointLight` or `SpotLight` allocations (zero shader recompiles).
  - Distant storm sheet-lightning flashes modulate existing sky/fog uniforms and hemisphere fill intensity, followed ~1.2s later by a deep procedural rolling thunderclap.
- **PBR Wetness Road Reflections (`src/world/WeatherSystem.ts`, `src/world/TownProps.ts`, `src/world/ZoneLandmarks.ts`)**:
  - Smooth `wetness` interpolation (`0 -> 1` in Rain/Storm, drying gently back to `0` in Clear) lowers surface `roughness` (`~0.85 -> ~0.16`) and deepens diffuse tone across town asphalt, crosswalks, sidewalks, pier planks, footbridge timber, and roofs while boosting wet streetlight pools and window spills so streetlights, sky, and the survivor's flashlight gleam off wet streets with `polygonOffset` anti-Z-fighting preserved.
- **Indoor Roof Shelter Detection & Muffled Audio (`src/world/WeatherSystem.ts`, `src/audio/SoundSystem.ts`, `src/ui/HudOverlay.ts`)**:
  - 3D roof shelter footprints covering `TENGAH MART`, `KOPI CAFE` (+ awning & patio umbrella), `Void-Deck Plaza`, `Bus Shelter`, shophouse verandas, and a cantilevered `Watchtower Bunker` storm porch prevent raindrops from rendering indoors and display a subtle `🏠 Sheltered` HUD tag during active rain.
  - Procedural rainfall noise and rooftop drip texture pass through a `BiquadFilterNode` low-pass filter that smoothly muffles to `~650 Hz` indoors and opens back to crisp downpour (`~5500 Hz`) the moment you step outside.
- **Instanced Coastal & Forest Wildlife (`src/world/WildlifeSystem.ts`, `src/world/Ocean.ts`)**:
  - 4 batched `InstancedMesh` pools (~46 instances, zero per-frame allocations) keeping the survivor as the sole human on the island: 14 **Coastal Crabs** along sandy coves that scuttle sideways and flee within `3.5m`; 16 **Tropical Butterflies** fluttering through town greenery and Rainforest Valley in dry weather and hiding automatically during `Rain`/`Storm`; and 16 **Shallow-Water Fish** darting beneath translucent `Harbor Pier` surf and the `Rainforest Valley` brook.

---

### ✅ Completed — `v0.8.0`: Installable Fullscreen Game PWA, Cinematic 3D Title Menu & Interactive Island Map with Waypoints
*Merged via [PR #8](https://github.com/ElSubRy900/tengah-island/pull/8)*
- **Installable Fullscreen Mobile Game PWA & Fullscreen Toggle (`public/`, `index.html`, `src/ui/HudOverlay.ts`)**:
  - `public/manifest.webmanifest` configured with `display: "fullscreen"`, `orientation: "any"`, dark sunset colors (`#17131d`), and custom multi-size island-lighthouse PNG & SVG icons (`192×192` and `512×512`) plus Apple touch icon meta tags.
  - Lightweight **Network-First** `public/sw.js` (`skipWaiting` + `clients.claim`, `no-cache` navigation fetches with offline cache fallback only when network fails so Vercel/GitHub deployments never serve stale builds).
  - Compact `⛶` Fullscreen API toggle button in the top-right HUD pill (`requestFullscreen` / `exitFullscreen` wrapped safely in `try/catch`).
- **Cinematic 3D Aerial Flyover Title Screen & Settings (`src/ui/TitleScreen.ts`, `src/player/ThirdPersonCamera.ts`, `src/gameplay/SaveSystem.ts`)**:
  - Elevated cinematic 3D aerial orbit over Tengah Island on launch behind a glassmorphism Title Screen (`TENGAH ISLAND` — `SOLE SURVIVOR • OPEN WORLD`) while gameplay HUD & touch controls stay hidden (`display: none; pointer-events: none;`).
  - Save-aware entry flow showing `▶ CONTINUE SURVIVAL` (saved zone name & `Notes X/6`) + 2-tap confirmed `↻ NEW VOYAGE` when progress exists, or `▶ BEGIN SURVIVAL` on fresh launch, smoothly unlocking Web Audio and easing directly into `ThirdPersonCamera`.
  - Unified **Settings** panel accessible from both the Title Screen and in-game `⚙️` button featuring a **Touch Look Sensitivity slider (`0.5x – 2.0x`, persisted in `localStorage` and wired directly into `ThirdPersonCamera`)**, Audio Mute toggle, Graphics Mode selector (`120Hz / Ultra / Bloom`), and `Return to Title`.
- **Interactive Topographical Island Map & Compass Waypoints (`src/ui/WorldMapModal.ts`, `src/ui/CompassOverlay.ts`)**:
  - Compact `🗺️ MAP` button next to `🎒 BAG` (`M` keyboard shortcut) opening an on-demand 2D HTML5 `<canvas>` island map rendered accurately from `getTerrainHeight`, coastline contours, roads, dirt trails, rainforest stream/bridge, and building footprints (zero runtime cost during 3D gameplay).
  - Displays all 6 Zone POIs (brightened when discovered vs. fogged outline when undiscovered, plus per-zone Lore Note completion badges `📄 ✓` / `📄 ?`) and a live directional **Player Arrow (`▲`)** synced to `playerYaw`.
  - Tap-to-pin persistent gold **Custom Waypoint (`📍`)** rendered on both the World Map and Top-Center Compass Bar (`📍 Xm`), with a `Clear Pin` button and automatic `5m` arrival clear + chime.

---

### ✅ Completed — `v0.9.0`: Island Power Restoration & MV Merlion Rescue Mission
*Merged via [PR #9](https://github.com/ElSubRy900/tengah-island/pull/9)*
- **4-Stage Guided Survival Mission (`src/gameplay/MissionSystem.ts`, `src/gameplay/SaveSystem.ts`, `src/gameplay/SurvivalState.ts`)**:
  - Persistent mission stage (`1..5`), collected fuse IDs, and rescue completion state saved cleanly in `localStorage` (resetting on `New Voyage` / `Reset Progress`), paired with a compact non-blocking **Active Objective** HUD bar (`pointer-events: none`) and live `⚡` / `🎯` quest markers on `WorldMapModal` and `CompassOverlay`.
  - **Stage 1 (`Collect 3 Relay Fuses — 0/3`)**: 3 glowing cyan-amber 3D `Relay Fuse` pickups placed at `Shipwreck Cove`, `Rainforest Valley & Bridge`, and `Town Crossroads` (`East Avenue Hardware` utility porch).
  - **Stage 2 (`Restore Power at Town Substation`)**: Interactive 3D electrical Transformer/Breaker Kiosk near `Town Crossroads & Plaza` (red blinking status LED while offline) switching to emerald green with a synthesized power-up hum and surging warm emissive window, signboard, and Void-Deck lighting across town with zero new `PointLight` shaders.
  - **Stage 3 (`Calibrate Lighthouse Optical Relay`)**: Interactive coastal relay console at `Lighthouse Headland` playing a harmonic optical lock tone and upgrading the lighthouse beacon sweep & corona glow.
  - **Stage 4 (`Transmit All-Clear at Radio Watchtower`)**: Interactive transmitter console at the `Radio Watchtower Ridge` bunker playing radio telemetry followed by a distant echoing **deep ship horn** and triggering the arrival of **`MV Merlion`**.
- **Animated 3D `MV Merlion` Rescue Ferry & Free-Roam Post-Game (`src/world/RescueFerry.ts`, `src/ui/RescueModal.ts`)**:
  - Stylized-realistic 3D coastal ferry vessel (`MV Merlion` — navy/white hull, upper bridge deck, warm glowing cabin windows, port/starboard navigation lights & halos, `MV MERLION` nameplate, deployed gangway, and `polygonOffset` water wake decal) sailing smoothly from offshore to dock alongside `Harbor Pier` (persisting docked across reloads once Stage 4+ is reached).
  - Walking to the end of `Harbor Pier` beside the docked ferry reveals `✋ BOARD MV MERLION`, opening a glassmorphism **Rescue Complete Summary Modal** (Zones Discovered, Lore Notes `X/6`, Supplies Scavenged) with `▶ CONTINUE FREE-ROAM` and `↻ NEW VOYAGE` for indefinite post-game exploration across the powered-up island.

---

### ✅ Completed — `v1.0.0`: Official Gold Release — Real HDRI Reflections, Animated GLB Coastal Birds, Ambient Island Soundtrack & Photo Mode
*Merged via [PR #10](https://github.com/ElSubRy900/tengah-island/pull/10)*
- **Real Open-Source `.HDR` Environment Reflections (`src/world/EnvironmentHdri.ts`, `public/hdr/island_env_1k.hdr`, `src/world/AtmosphereSystem.ts`, `src/world/WeatherSystem.ts`)**:
  - Loads official MIT/CC0 `venice_sunset_1k.hdr` once asynchronously via `HDRLoader` + `PMREMGenerator` into `scene.environment` (0ms per-frame cost, with a procedural PMREM fallback if offline).
  - Smoothly modulates `scene.environmentIntensity` across `Day / Golden Sunset / Misty Dusk / Starry Night`, overcast clouds, rain wetness, and lightning flashes while tuning PBR reflections on wet rain-soaked asphalt, ocean horizon sheen, storefront glass, and `MV Merlion`.
- **Real Animated `.GLB` Coastal Birds (`src/world/CoastalBirds.ts`, `public/models/Stork.glb`, `public/models/Flamingo.glb`)**:
  - Loads compact MIT/CC0 animated Three.js `Stork.glb` and `Flamingo.glb` models via `GLTFLoader` and drives staggered morph-target wingbeats with `THREE.AnimationMixer` along sweeping harbor, headland, valley, and shipwreck cove flight paths, falling back seamlessly to procedural seabirds if unavailable.
- **Adaptive Ambient Felt-Piano Soundtrack & Custom `.MP3` Pipeline (`src/audio/MusicSystem.ts`, `src/audio/SoundSystem.ts`, `public/audio/manifest.json`)**:
  - Non-repetitive, breathing felt-piano and warm ambient pad progressions routed through a lush stereo `ConvolverNode` reverb impulse with natural quiet pauses and mood shifts between `Day / Sunset` and `Night / Storm`.
  - Supports streaming custom `.mp3`/`.ogg` tracks via `public/audio/manifest.json` (defaulting to `"tracks": []` with zero 404 requests, documented in `public/audio/README.md`).
  - Separate **Music Volume (`0–100%`)** and **SFX Volume (`0–100%`)** sliders inside `⚙️ Settings` persisted in `localStorage`.
- **`📷 Photo Mode` & `v1.0.0` HUD Polish (`src/ui/HudOverlay.ts`, `src/input/InputManager.ts`, `src/ui/TitleScreen.ts`, `src/gameplay/MissionSystem.ts`)**:
  - Fixed top-left `🏝️ Island Restored • Free-Roam` mission pill width (`width: fit-content`) across wide and compact Samsung Galaxy viewports.
  - Compact `📷` Photo Mode button (`P` shortcut) cleanly hides HUD & touch controls while keeping instant camera orbit & zoom active, showing a faint `Tap anywhere to exit Photo Mode` hint that fades after 1.5s and restoring HUD cleanly on tap.
  - Updated Title Screen, top-left badge, page title, and PWA service worker cache to `TENGAH ISLAND • v1.0.0`.

---

### ✅ Completed — `v1.1.0`: Seamless PWA Auto-Updater, 3D Ocean Swimming & Driveable Coastal Motorboat
*Merged via [PR #11](https://github.com/ElSubRy900/tengah-island/pull/11)*
- **Single-Identity Auto-Updating PWA (`public/manifest.webmanifest`, `public/sw.js`, `src/main.ts`)**:
  - Explicit `"id": "/"`, `"start_url": "/"`, and `"scope": "/"` with root-relative icons so Android Chrome WebAPK keeps a single installed launcher identity without duplicate icons.
  - Network-first (`{ cache: 'no-store' }`) HTML navigation and JS/CSS asset fetches in `public/sw.js` (`tengah-v1.1` cache key purging older caches on `activate`), paired with startup and background-resume `registration.update()` checks and automatic `controllerchange` reload.
- **Seamless 3D Ocean Swimming (`src/player/`, `src/world/`, `src/audio/`)**:
  - Removed the knee-deep shoreline invisible blocker; entering deep coastal water (`depth > 0.95m` outside Harbor Pier/Footbridge decks) transitions the survivor seamlessly into buoyant wave-following 3D swimming with horizontal pitch, alternating freestyle arm strokes, fluttering leg kicks, expanding zero-light-cost water ripple rings, and layered swim-stroke splash audio.
  - Calm swimming consumes zero stamina while `Sprint` triggers faster freestyle strokes with gentle stamina drain, and an outer offshore current (`radius > 330m`) guides swimmers smoothly back toward Tengah Island.
- **Driveable 3D Coastal Motorboat with Bow Searchlight & Wake Foam (`src/vehicles/CoastalBoat.ts`, `src/ui/`, `src/gameplay/`)**:
  - Sculpted 3D **Coastal Outboard Skiff** moored alongside `Harbor Pier` featuring hull banking into turns, buoyant wave pitch/roll, rotating outboard motor & propeller, shallow-water hull slide collision, and safe pier/shore/offshore disembarking via the contextual `✋` button.
  - Reuses the floating dual-thumb touch controls, `»` Boost for high-speed planing + animated V-shaped `polygonOffset` wake foam decals, and smoothly transfers the existing single player `SpotLight` (`🔦`) onto the bow searchlight with zero new WebGL lights, tracked via `🚤` markers on `CompassOverlay` and `WorldMapModal` and persisted in `localStorage`.

---

### ✅ Completed — `v1.2.0`: Survival Crafting, Crackling Campfires & Sleeping Till Sunrise
*Merged via [PR #12](https://github.com/ElSubRy900/tengah-island/pull/12)*
- **Abundant Driftwood & Flint Gathering with 18m Highlight Rings & Map Dots (`src/gameplay/CampfireSystem.ts`, `src/ui/WorldMapModal.ts`, `src/gameplay/SaveSystem.ts`)**:
  - Scattered ~70 gatherable materials (**40 `Driftwood` bundles + 30 `Flint Stone` clusters**) across `Harbor Pier` shoreline, `Town Crossroads` trees/planters, `Void-Deck` park edges, `Rainforest Stream` banks, `Lighthouse` trail, and `Shipwreck Cove` / `Watchtower` trails—featuring enlarged 3D meshes, per-pickup color-coded `polygonOffset` ground rings visible within 18m (amber for Driftwood, cyan-silver for Flint), subtle map resource dots on `WorldMapModal`, `localStorage` persistence, and automatic replenishment on morning sleep.
- **Dedicated `🔨 Craft` Tab, 3D Ghost Placement Preview & Pack Up Fire (`src/gameplay/CampfireSystem.ts`, `src/ui/SurvivalModalOverlay.ts`, `src/ui/TouchControlsOverlay.ts`)**:
  - Added a dedicated **`🔨 Craft`** tab inside the `🎒` Survivor Pack modal showing live `Driftwood` & `Flint Stone` counts alongside **`🔥 Crackling Campfire & Log` (`1 Driftwood + 1 Flint`, up to 10 placed)** and **`🎋 Coastal Trail Torch` (`1 Driftwood`, up to 24 placed)**.
  - Selecting a recipe enters **3D Ghost Placement Preview Mode** instead of auto-placing: projects a pulsing translucent 3D ghost (`emerald green` on clear dry terrain/plaza/pier `>= 1.6m` from walls/furniture/trees, `soft red` when blocked/underwater/indoors) while walking/aiming freely with a clean bottom-center **`✓ PLACE HERE`** / **`✕ CANCEL`** bar. Placed campfires can also be dismantled anytime via **`🪵 Pack Up Fire`** (+1 `Driftwood` refund).
  - Kept the pre-built stone firepit ring at `Shipwreck Cove` (`1 Driftwood + 1 Flint` to ignite) and sheltered **Sleeping Cot** under the `Radio Watchtower` bunker porch.
  - **120 FPS Zero-Light Visuals**: Pre-allocated stone rings, crossed logs, rustic sitting logs, trail torch stakes, layered emissive/additive 3D flame cones, rising ember `Points`, and flickering `polygonOffset` ground glow decals with zero new `PointLight` shaders, tracked via `🔥` markers on `WorldMapModal` and `CompassOverlay`.
- **Interactive Seating with Holstered Torch & Natural Symmetric Poses (`src/gameplay/SeatSystem.ts`, `src/player/`, `src/world/TownProps.ts`)**:
  - Registered interactive seat anchors across all `Harbor Pier` & `Town Crossroads` benches, `Bus-Stop` shelter benches, `Void-Deck Plaza` benches & chess stools, `KOPI CAFE` indoor & outdoor patio stools, the `Watchtower` cot, and the rustic sitting logs beside every campfire.
  - Smooth procedural **Seated Pose** with bent thighs/knees, cleanly holstered handheld flashlight mesh, symmetric relaxed lap arms (resting both hands on thighs/knees on benches/stools/cot, or warming palms slightly forward beside campfires), full 360° right-thumb camera orbit, boosted Stamina recovery while resting, and instant stand-up via left thumbstick push (`> 0.22`), `Jump`, or `✋ Stand Up`.
- **Campfire Interaction Card, Hot Cooking, Crackling Audio & Sleep-Until-Sunrise (`src/ui/CampfireModal.ts`, `src/audio/SoundSystem.ts`)**:
  - Added proximity-modulated Web Audio wood-fire crackling, ignition sparks, and cooking sizzle chimes in `SoundSystem`.
  - Pressing `✋` near an active campfire or the Watchtower Sleeping Cot opens a glassmorphism **Campfire / Rest Modal** (closable explicitly via `CLOSE` / `✕` / `Escape`) with **`🍲 Warm & Cook Ration`** (+65% Energy, +50% Hydration, Full Stamina when consuming ration/water, or free warming), **`🪑 Sit by Fire` / `🪑 Sit on Cot`**, **`🪵 Pack Up Fire`**, and **`🌅 Sleep Until Morning`** (1.4s cinematic fade-to-black advancing `AtmosphereSystem` to crisp Golden Morning rising into Tropical Day, clearing `Rain`/`Storm` to `Clear`, restoring 100% Stamina + 40% Energy, respawning wild crafting materials, and auto-saving).

---

### ✅ Completed — `v1.3.0`: Driveable Island Rover, Void-Deck Rooftop Overlook & Custom MP3 Music Loader
*Merged via [PR #13](https://github.com/ElSubRy900/tengah-island/pull/13)*
- **Driveable 3D 4×4 Coastal Utility Rover (`src/vehicles/IslandRover.ts`, `src/audio/SoundSystem.ts`, `src/ui/WorldMapModal.ts`, `src/ui/CompassOverlay.ts`, `src/gameplay/SaveSystem.ts`)**:
  - Open-top 4×4 Coastal Utility Rover / Mini-Truck parked near `Town Crossroads & Plaza` (`ROVER_HOME_POSE`) featuring sculpted body, roll-bar cage, windshield frame, driver & passenger seats, rotating steering wheel, 4 spinning off-road wheels with steering pivots on front wheels, twin emissive headlamps, and red emissive brake/night tail-lights.
  - Clean `✋` boarding within `3.2m` (`Drive Rover`) and driver-side exit when stopped/slow (`Exit Rover`), reusing the floating left joystick (smooth acceleration, reverse, speed-sensitive steering, terrain slope pitch/roll), right-half 360° camera follow, `»` Boost, and transferring the single existing `SurvivorTorch` `SpotLight` forward to the Rover headlamps with zero new WebGL lights.
  - Respects building/tree/boulder obstacle collisions, stops gently at shallow coastal water (`waterDepth > 0.5m`), adds a soft electric utility motor hum in `SoundSystem`, renders a `🚙` marker on `WorldMapModal` and `CompassOverlay`, and persists `roverX, roverZ, roverYaw` in `localStorage` (resetting on `New Voyage`).
- **Walkable 2nd-Floor `Void-Deck Rooftop Terrace` (`src/world/TownProps.ts`, `src/world/CollisionWorld.ts`, `src/gameplay/SurvivalTypes.ts`)**:
  - Replaced the solid upper Void-Deck block with an accessible exterior west staircase ramp and top landing leading up onto an open-air **2nd-Floor Rooftop Garden Overlook** (`y = 6.42m`), registered cleanly in `getSupportHeight(x, z, currentY)` with height-bounded `Circle` / `Box3` colliders and unobstructed rooftop camera clearance.
  - Furnished with perimeter safety railings (`Box3` colliders), 4 tropical rooftop planter boxes, minimalist shade pergola & warm solar bollards, a scenic **Rooftop Bench** registered for `✋ Sit`, and 2 bonus supply pickups (`Mineral Water` + `First-Aid Kit`).
- **In-Game IndexedDB Custom `.MP3` / Audio Soundtrack Loader (`src/audio/MusicSystem.ts`, `src/ui/TitleScreen.ts`)**:
  - Added **`🎵 Import Custom Music (.MP3 / Audio)`** (`<input type="file" accept="audio/*">`) and **`🎹 Reset to Island Piano`** inside `⚙️ Settings` under Audio.
  - Stores imported audio Blobs in browser `IndexedDB` (`tengah_custom_bgm_v1`) for cross-session persistence, pauses the procedural piano synth, and plays the custom track on seamless `loop = true` controlled by the existing **Music Volume** slider.

---

### ✅ Completed — `v1.4.0`: True 1st-Person View Mode, Scenic Binoculars Zoom & Sea Turtles / Forest Deer
*Merged via [PR #14](https://github.com/ElSubRy900/tengah-island/pull/14)*
- **Seamless `1st-Person` ↔ `3rd-Person` Camera System (`src/player/ThirdPersonCamera.ts`, `src/player/PlayerController.ts`, `src/player/SurvivorMesh.ts`, `src/player/SurvivorTorch.ts`, `src/vehicles/`)**:
  - Sleek `👁️` top-right camera toggle beside `⚙️`, `Camera Perspective` toggle inside `⚙️ Quick Settings`, `V` keyboard shortcut, and persistent `cameraMode` setting in `SaveSystem`.
  - Prevents self-clipping in 1st-person by hiding the survivor's 3D body/head/pack meshes while rendering a gentle lower-right **1st-person handheld flashlight mesh** whenever `🔦 Torch` is ON on foot, and aiming the single `SurvivorTorch` `SpotLight` directly along camera gaze (`yaw + pitch`).
  - True 1st-person strafe/forward movement aligned to camera yaw, natural eye height (`+1.62m` walking with comfort-friendly stride bob, surface-level swimming, `+1.18m`/`+0.72m` seated look-around, wide `-75°` to `+78°` pitch range), and dedicated 1st-person driver/helm eye anchors for `IslandRover` and `CoastalBoat`.
- **Clean 1st-Person `🔭` Binoculars Zoom (`src/player/ThirdPersonCamera.ts`, `src/ui/HudOverlay.ts`, `src/input/InputManager.ts`)**:
  - Zero-conflict `🔭` circular toggle icon shown strictly while in `1st-Person` mode (`Z` keyboard shortcut), smoothly lerping camera FOV (`~2.8x` optical zoom) with a subtle binocular vignette ring and slowed precision look sensitivity for scouting wildlife and distant landmarks from `Watchtower Ridge` or the `Void-Deck Rooftop`.
- **Batched `InstancedMesh` Coastal Sea Turtles & Shy Forest Deer (`src/world/WildlifeSystem.ts`)**:
  - **Coastal Sea Turtles (~7)**: Sculpted vertex-colored carapace and animated paddling flippers gliding through shallow clear water near `Harbor Pier`, `Coastal Shoreline`, and `Shipwreck Cove`.
  - **Shy Forest Deer (~7)**: Stylized tropical deer across `Rainforest Valley` & inland hillside clearings that peacefully idle/graze and trot gently away when approached within `7m`—preserving locked 110–120 FPS performance.

---

### ✅ Completed — `v1.5.0`: 2-Storey Personal Guesthouse Safehouse & Secret Hillside Signal Bunker
*Merged via [PR #15](https://github.com/ElSubRy900/tengah-island/pull/15)*
- **Enterable 2-Storey `WEST GUESTHOUSE` Personal Safehouse (`src/world/WestGuesthouseSafehouse.ts`, `src/world/TownProps.ts`, `src/world/WeatherSystem.ts`)**:
  - Converted the closed `WEST GUESTHOUSE` at `Town Crossroads` into a full 2-storey enterable survivor safehouse with clean segmented wall/railing `Box3` colliders, `ThirdPersonCamera` occluders, multi-floor `getSupportHeight(x, z, currentY)`, `🏠 Sheltered` roof coverage, and a separate `THREE.FrontSide` matte 1st-floor ceiling (`envMapIntensity = 0.03`) so 2nd-floor glow never bleeds downstairs.
  - **1st Floor**: Open front doorway, reception counter holding a collectible **`🔑 Bunker Keycard`**, cozy lounge chair (`✋ Sit`), starter supply shelf (`Mineral Water` + `Canned Ration`), and walkable interior wooden stairs leading upstairs.
  - **2nd Floor & Street-View Balcony**: Cozy **Survivor Bed** (`✋ Sleep Until Morning`), wall-mounted **`💡 Safehouse Light Switch`** (`✋ Toggle Lights`—toggles warm interior ceiling/lamp emissive fixtures + soft floor glow decals with zero new `PointLight`s, persisted in `SaveSystem`), and an open doorway onto a **2nd-Floor Street-View Balcony** with safety railings and a balcony chair (`✋ Sit`).
- **Fortified Earth-Bermed Hillside `Signal Bunker` & Keycard Access (`src/world/SignalBunker.ts`, `src/gameplay/SafehouseBunkerSystem.ts`, `src/audio/SoundSystem.ts`)**:
  - Heavy earth-bermed reinforced concrete **Civil-Defense Signal Bunker** recessed into the lower slope of `Radio Watchtower Ridge`, with terrain cleanly graded beneath its concrete floor slab inside thick enclosed walls & roof so terrain grass never clips indoors.
  - **Sliding Steel Blast Door**: Displays `🔒 Locked — Requires Bunker Keycard` until the player collects the `🔑 Bunker Keycard` from `WEST GUESTHOUSE`; pressing `✋ Unlock Blast Door` triggers a synthesized hydraulic unseal sound in `SoundSystem`, slides the heavy steel door open (persisted in `SaveSystem`), and grants `🏠 Sheltered` indoors.
  - **Bunker Interior**: Atmospheric dark concrete chamber lit by glowing cyan/amber server racks & oscilloscope terminals (zero new `PointLight`s), emergency supplies (`Emergency Ration` + `Emergency Battery Cell`), a metal bench (`✋ Sit`), and a **Classified Archive Terminal (`✋ Read Classified Report`)** presenting a special bonus lore dossier.
- **Map & Compass Waypoint Integration (`src/ui/WorldMapModal.ts`, `src/ui/CompassOverlay.ts`)**:
  - Added `🏠 Safehouse` and `🔐 Signal Bunker` (shown once discovered or hinted) markers across both `WorldMapModal` and `CompassOverlay`.

---

### ✅ Completed — `v1.6.0`: 3D Coastal & Boat Fishing + Campfire Fish Grilling
*Merged via [PR #16](https://github.com/ElSubRy900/tengah-island/pull/16)*
- **Craftable `🎣 Bamboo Fishing Rod` (`src/gameplay/SaveSystem.ts`, `src/gameplay/SurvivalState.ts`, `src/ui/SurvivalModalOverlay.ts`)**:
  - Added a permanent 1-time tool recipe inside `🎒 -> 🔨 Craft`: **`🎣 Bamboo Fishing Rod` (`1 Driftwood`)**, persisted as `hasFishingRod` in `SaveSystem` (`✓ Crafted` once owned).
- **3D Shore, Pier, Bridge & `CoastalBoat` (`🚤`) Fishing Loop (`src/gameplay/FishingSystem.ts`, `src/player/`, `src/audio/SoundSystem.ts`)**:
  - Clean contextual `✋` trigger (`🎣 Cast Line`) near fishable water (`Harbor Pier` edges, `Rainforest Wooden Bridge`, shallow ocean/stream shorelines facing water) or while idling (`speed < 0.8 m/s`) aboard the `CoastalBoat` (`🚤`).
  - Arched 3D bamboo fishing rod attached to the survivor's right hand in 3rd-person and visible cleanly in the lower-right view in 1st-person (temporarily holstering the handheld flashlight mesh), curved `THREE.Line`, wave/stream-tracking 3D red-and-white **Floating Bobber**, and zero-light `polygonOffset` water-ripple rings (`depthWrite: false`).
  - Synthesized cast whoosh + water plop, subtle nibble dips, crisp splash + bite alert chime pulsing `✋` gold (`🐟 Reel In!`) for a `2.8s` window, and environment-appropriate catches (*Coral Snapper* / *Silver Trevally* at sea/pier/boat, *Stream Tilapia* at the brook). Moving the joystick or pressing `Jump` cancels/reels in cleanly anytime.
- **Campfire Fish Grilling & Grilled Supplies (`src/ui/CampfireModal.ts`, `src/gameplay/SurvivalTypes.ts`, `src/ui/SurvivalModalOverlay.ts`)**:
  - Displays `Raw Island Fish` count in `🎒` Pack, adds **`🍳 Grill Fresh Fish (1 Raw Fish -> 1 Grilled Island Fish)`** with warm cooking chime inside the **Campfire & Rest Modal**, and adds **`🍖 Grilled Island Fish`** to `Supplies` (`USE` restores `+80% Energy`, `+25% Hydration`, and `100% Stamina`).

---

### ✅ Completed — `v1.7.0`: Real Motion-Captured GLB 3D Survivor & Skeletal Animation System
*Merged via [PR #17](https://github.com/ElSubRy900/tengah-island/pull/17)*
- **Motion-Captured 3D Human Survivor (`public/models/survivor.glb`, `src/core/AssetLoader.ts`)**:
  - Ships official Three.js `Soldier.glb` (`public/models/survivor.glb`, `~2.1 MB`) via `manifest.json` (`"survivorGlb": "./models/survivor.glb"`), preserving its crisp native PBR materials (`envMapIntensity = 0.2`), `SkinnedMesh` `castShadow = true`, and `frustumCulled = false`.
  - Detached meter-space normalization using `new THREE.Box3().setFromObject(scene, true)` (`precise = true` with Mixamo `0.01` cm-ancestor guard), `+Z` forward alignment (`yawOffset = Math.PI`), `~1.75m` human standing height, and `y = 0` foot grounding.
- **Skeletal `AnimationMixer` & Meter-Space Post-Mixer Poses (`src/player/SurvivorMesh.ts`, `src/player/PlayerController.ts`)**:
  - Smoothly cross-fades native `Idle`, `Walk`, and `Run` `AnimationClip`s (`~0.2s`) with speed-proportional `timeScale`.
  - Applies world-relative post-mixer Mixamo bone overrides strictly **after `mixer.update(dt)`** for natural **Seated** (`glbRootGroup.position.y` meter offset, ~90° bent knees, hands on thighs), **Boat/Rover Seated**, **Swimming**, **Jump**, **Interact**, **Fishing**, and **Cooking** poses, while syncing `torchMount` props (`Flashlight`, `Fishing Rod`, `Roasting Skewer`) in meter-space `glbRootGroup` from `RightHand` world transforms (`worldToLocal`).
- **2-Way `Character Model` Toggle (`src/ui/TitleScreen.ts`, `src/gameplay/SaveSystem.ts`, `src/main.ts`)**:
  - Added **`Character Model`** toggle (`🧍 Tactical Survivor (.GLB)` default vs `🧑 Classic Stylized`) inside `⚙️ Quick Settings` persisted in `SaveSystem`, alongside updated `v1.7.0` Title Screen, Settings badge, and PWA cache (`tengah-v1.7`).

---

### 🚧 Current — `v1.8.0`: AAA Sculpted Mossy Boulders, Botanical Tropical Flora & Dynamic GPU Wind Animations
*In progress on branch `feat/v1.8-sculpted-flora-wind`*
- **Subdivided Mossy Granite Boulders & `CC0` Poly Haven PBR Textures (`public/textures/`, `src/world/GeometryUtils.ts`, `src/world/ProceduralTextures.ts`, `src/world/IslandWorld.ts`, `src/world/ZoneLandmarks.ts`)**:
  - Replaced flat low-poly `DodecahedronGeometry` rocks with welded `IcosahedronGeometry(1, 3)` boulders (320 tris per instance) displaced deterministically with multi-octave 3D rock noise & terraced strata, paired with compact `1k` `CC0` Poly Haven rock & bark PBR maps (`public/textures/`, with clean procedural fallbacks), seamless object-space triplanar rock shading (`applyBoulderTriplanarShader`) + normal mapping, and vertex colors blending dark wet shoreline mineral base, warm weathered granite mid-tones, and lush green moss on upward-facing surfaces (`normal.y > 0.55`)—batched in 4-quadrant `InstancedMesh` groups with rain-wetness sheen.
- **Botanical Coconut Palms, `alphaTest` Rain Trees, Arching Ferns & Coastal Shrubs (`src/world/TropicalFlora.ts`, `src/world/FoliageSystem.ts`, `src/world/ProceduralTextures.ts`)**:
  - Smooth continuous curved ringed-bark coconut palm trunks textured with `bark_brown_02` PBR maps, coconut clusters, and 3-tier arching pinnate feathery palm fronds (rich green-to-golden-tip vertex colors); organic flared-buttress bark-textured rain trees crowned with 44 curved `512×512` `alphaTest` botanical leaf-branch cards (`alphaTest: 0.46`, outward-bent dome normals for soft sunlight filtering); and natural arching multi-frond tropical ferns & layered coastal shrubs using `alphaTest` leaf-spray textures (zero solid polygon balls), all batched in 4-quadrant `InstancedMesh` pools.
- **Weather-Reactive GPU Vertex Wind Shader (`src/world/WeatherSystem.ts`, `src/world/IslandWorld.ts`, `src/world/TropicalFlora.ts`, `src/world/FoliageSystem.ts`)**:
  - Shared `uTime` (phase-integrated for zero transition jitter) and `uWindStrength` uniforms synced once per frame from `WeatherSystem` (`Clear ~0.35`, `Overcast ~0.6`, `Rain ~1.1`, `Storm ~1.75`) across every compiled shader variant in `material.userData.windShaders`, reading `instanceMatrix[3].xyz` under `#ifdef USE_INSTANCING` with real-meter organic sway (~0.16m gentle breeze in Clear, ~0.42m in Rain, ~0.85m gusts + rapid leaf-tip flutter in Storm) and strict `0.0` grounding at trunk/root bases so foliage never slides or detaches.
- **Architectural Seam Seal (`src/world/WestGuesthouseSafehouse.ts`)**:
  - Sealed the horizontal inter-floor wall gap on the two-storey `WEST GUESTHOUSE` by overlapping wall spandrels, deepening the balcony slab embed into the North wall, and wrapping continuous exterior belt-course fascia trim with zero sky/foliage bleed-through.

---

### 🗓️ Upcoming Phases

#### `v1.9.0` — Expanded Draco/KTX2 GLB Asset Pack & Distance LOD Streaming
- Draco/KTX2-compressed modular `.glb` shophouse, botanical, and clutter assets replacing/augmenting procedural meshes with distance LOD streaming.
