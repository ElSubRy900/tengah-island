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

### 🚧 Current — `v0.4.0`: Open-World Multi-Zone Island Expansion (~600m × 600m), Enterable Buildings & AAA Compass
*In progress on branch `feat/v0.4-open-world-expansion`*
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

### 🗓️ Upcoming Phases

#### `v0.5.0` — Dynamic Equatorial Weather & Survival Mechanics
- Dynamic tropical weather states (coastal sea breeze, passing clouds, rain squalls with wet surface sheen and ripple splashes).
- Core survival loop: stamina management for sprinting/climbing, hydration & foraging coconuts/supplies, lightweight inventory bar, and context-sensitive mobile interaction button.

#### `v0.6.0` — 3D GLB Asset Pipeline, LOD Streaming & Spatial Audio
- Draco/KTX2-compressed modular `.glb` survivor, shophouse, botanical, and clutter assets replacing/augmenting procedural meshes.
- GPU instancing, distance LODs, and frustum culling budgets tuned for sustained 60 FPS on mobile GPUs.
- Web Audio API spatial soundscape: breaking surf along the shoreline, flowing rainforest stream, rustling palm fronds, surface-aware footsteps (sand, wood pier/bridge, asphalt, grass, tile), and distant seabirds.
