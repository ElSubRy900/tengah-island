# Tengah Island — Ambient Soundtrack & Custom Audio Pipeline (`public/audio/`)

Tengah Island includes a built-in, zero-download Web Audio **Island Soundtrack Engine** (`src/audio/MusicSystem.ts`) featuring felt-piano progressions and warm ambient pads routed through a stereo convolution reverb, adapting automatically to `Day / Sunset` vs `Night / Storm`.

If you want to stream your own `.mp3` or `.ogg` tracks instead, you can drop audio files directly into this folder without touching any TypeScript code.

---

## How to Add Custom `.mp3` / `.ogg` Tracks

1. **Place your audio files** in `public/audio/` (for example, `day_breeze.mp3` and `night_tide.mp3`).
2. **Register them in `public/audio/manifest.json`**:

```json
{
  "tracks": [
    { "src": "audio/day_breeze.mp3", "mood": "day" },
    { "src": "audio/night_tide.mp3", "mood": "night" },
    "audio/island_theme.ogg"
  ]
}
```

- Each entry in `"tracks"` can be either:
  - A simple string path relative to `public/` (defaults to `"mood": "any"`), or
  - An object `{ "src": "audio/your_track.mp3", "mood": "day" | "night" | "any" }`.
- Leave `"tracks": []` (the default) to use the synthesized felt-piano & ambient pad engine with **zero extra network requests**.
- If a listed audio file fails to load or play, `MusicSystem` gracefully falls back to the built-in procedural soundtrack.
