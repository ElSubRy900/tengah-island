# Tengah Island — 3D `.glb` Model Pipeline (`public/models/`)

Tengah Island renders a high-craft sculpted procedural explorer by default, and includes a drop-in **`.glb` (`glTF 2.0` binary)** pipeline (`src/core/AssetLoader.ts`) so you can swap in a custom rigged 3D character right through GitHub without touching any TypeScript code.

This folder also ships with compact MIT/CC0 animated coastal bird models (`Stork.glb` and `Flamingo.glb` from the official Three.js examples) loaded automatically by `src/world/CoastalBirds.ts` with `THREE.AnimationMixer` morph-target wingbeats.

---

## How to Drop In a Custom Survivor `.glb` via GitHub

1. **Upload your `.glb` file** into this directory (`public/models/`):
   - In GitHub's web UI, open `public/models/` → **Add file → Upload files**, drop your file (for example `survivor.glb`), and commit to a feature branch (or PR).
   - Keep mobile GPU budgets in mind: aim for **< 15,000 triangles**, compressed/resized textures (**512×512** or **1024×1024**), and **no unbaked multi-MB raw PBR sets**.

2. **Configure `public/models/manifest.json`**:
   ```json
   {
     "survivorGlb": "models/survivor.glb",
     "survivorScale": 1.0,
     "survivorYOffset": 0.0,
     "survivorYawOffset": 0.0
   }
   ```
   - `survivorGlb`: Relative path served from `public/` (e.g. `"models/survivor.glb"`), or `null` to use the built-in sculpted procedural explorer with zero extra network requests.
   - `survivorScale` *(optional)*: Uniform scale multiplier if your model wasn't exported at ~1.75m height.
   - `survivorYOffset` *(optional)*: Vertical ground alignment offset in meters.
   - `survivorYawOffset` *(optional)*: Rotation around `+Y` in radians (e.g. `3.14159` if your model faces `-Z` instead of `+Z`).

---

## Recommended Rigging & Export Conventions

- **Orientation & Scale**: `Y-up`, feet grounded cleanly at `y = 0`, facing **`+Z`**, standing approximately **`1.75m`** tall.
- **Embedded Animation Clips** *(case-insensitive substring match)*:
  - `Idle`
  - `Walk`
  - `Sprint` (or `Run`)
  - `Jump` (or `Fall` / `Air`)
- **Flashlight Attachment Bone**:
  - Name the right-hand bone `RightHand`, `mixamorigRightHand`, or `hand_r` (matched via `/right.*hand|hand.*r$/i`) so the 3D flashlight attaches directly to the character's right hand.
- **Safe Fallback**:
  - If `survivorGlb` is `null` or a configured `.glb` fails to load, the engine automatically keeps the sculpted jointed procedural survivor active without crashing or blocking startup.
