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

### 🚧 Current — `v0.2.0`: Walkable Island Core & Dual-Thumb 3rd-Person Controls
*In progress on branch `feat/v0.2-playable-survivor`*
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

### 🗓️ Upcoming Phases

#### `v0.3.0` — AAA Lighting, Dynamic Day-Night Cycle & Equatorial Weather
- Smooth equatorial time-of-day progression (dawn, golden afternoon, sunset dusk, moonlit night) with synchronized sky shader, directional sun/moon lighting, and exponential atmospheric fog.
- Dusk-triggered warm streetlamps, lighthouse fog-beam scattering, and lantern light pools.
- Dynamic tropical weather states (coastal sea breeze, passing clouds, rain squalls with wet surface sheen and ripple splashes).

#### `v0.4.0` — Expanded Overgrown Town, Interactive Landmarks & Survival Mechanics
- Multi-block overgrown coastal town lanes, rusted island relics, and enterable sheltered interiors (post station, marine shop, lighthouse stairwell/terrace).
- Core survival loop: stamina management for sprinting/climbing, hydration & foraging coconuts/supplies, lightweight inventory bar, and context-sensitive mobile interaction button.

#### `v0.5.0` — 3D GLB Asset Pipeline, LOD Streaming & Spatial Audio
- Draco/KTX2-compressed modular `.glb` survivor, shophouse, botanical, and clutter assets replacing/augmenting procedural meshes.
- GPU instancing, distance LODs, and frustum culling budgets tuned for sustained 60 FPS on mobile GPUs.
- Web Audio API spatial soundscape: breaking surf along the shoreline, rustling palm fronds, surface-aware footsteps (sand, wood pier, asphalt, grass), and distant seabirds.
