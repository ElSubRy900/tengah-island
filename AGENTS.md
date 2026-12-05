# Tengah Island — Project Constitution (`AGENTS.md`)

This document is the permanent architectural and workflow constitution for **Tengah Island**. Every contributor and AI agent working in this repository must follow these principles without exception.

---

## 1. Project Vision

**Tengah Island** is an atmospheric, AAA-inspired 3D open-world survival island web game set across sun-bleached beaches, lush equatorial hills, and **quiet, overgrown tropical town streets**.

- **Tone & Atmosphere**: Calm "sole survivor" vibe—golden-hour equatorial light, gentle ocean swells, quiet coastal ruins, and tropical vegetation slowly reclaiming empty town lanes and storefronts.
- **Visual Direction**: Cohesive stylized/semi-realistic 3D lighting, warm atmospheric depth, readable silhouettes, and responsive camera feel—prioritizing mood and steady frame pacing over raw polygon bloat.

---

## 2. Target Devices & Performance Budget

Tengah Island is a **mobile-first** 3D web experience engineered specifically around flagship Samsung Galaxy hardware:

- **Samsung Galaxy S25 Ultra**: Tall high-DPI AMOLED display, high refresh rate, edge-to-edge portrait and landscape play.
- **Samsung Galaxy Z Fold 5**: Seamless runtime adaptation between the **narrow folded cover display** and the **wide unfolded main inner display**, plus fold/unfold and orientation transitions without page reloads or stretched aspect ratios.

### Mobile Engineering Standards
- **Touch Controls First**: `touch-action: none`, no scroll bounce (`overscroll-behavior: none`), no accidental text selection or callouts, safe-area inset aware HUD (`env(safe-area-inset-*)`), and full-viewport `100dvh` layout.
- **Pixel Ratio Cap**: Always cap WebGL canvas pixel density to `Math.min(window.devicePixelRatio, 2)` to preserve battery and GPU fill-rate on ultra-high-DPI mobile panels.
- **60 FPS Target**: Maintain a steady 60 FPS budget on mobile GPUs:
  - Avoid per-frame heap allocations (`new THREE.Vector3()`, temporary arrays, etc.) inside `update()` or render loops.
  - Keep draw calls, shader complexity, and shadow map resolutions lean.
  - Properly dispose of `BufferGeometry`, `Material`, textures, observers, and event listeners on teardown/scene swaps.

---

## 3. Tech Stack & Modular Architecture

- **Bundler**: Vite
- **Language**: TypeScript (`"strict": true`, unused locals/parameters disallowed)
- **3D Engine**: Three.js (matching `three` and `@types/three` versions)

### Renderer Baseline
All scenes run on `THREE.WebGLRenderer` configured with:
- `THREE.ACESFilmicToneMapping`
- `THREE.SRGBColorSpace` (`outputColorSpace`)
- Soft shadows enabled (`renderer.shadowMap.enabled = true`)
- `renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))`

### Modular Directory Structure
```text
src/
├── core/   # Engine lifecycle, WebGLRenderer, Camera, Controls, Resize/Fold handling, Frame loop
├── world/  # 3D scenes, sky/fog/lighting, ocean shaders, island terrain, overgrown town & landmarks
├── ui/     # Minimal responsive HUD overlays, touch hints, live FPS telemetry
├── style.css
└── main.ts # Thin entry point wiring core engine, world scene, and HUD
```

Keep rendering/engine plumbing (`src/core/`), 3D world content (`src/world/`), and DOM HUD (`src/ui/`) cleanly decoupled through clear TypeScript interfaces.

---

## 4. Unbreakable Git Workflow Rule

1. **NEVER commit or push directly to `main`.**
2. Every task, feature, or bugfix **MUST** be developed on a descriptive branch (`feat/...` or `fix/...`).
3. Every change **MUST** pass `npm run build` (`tsc --noEmit && vite build`) with **zero TypeScript errors and zero Vite bundler errors** before committing.
4. Push the feature branch to `origin` and submit changes via a **Pull Request targeting `main`**.
