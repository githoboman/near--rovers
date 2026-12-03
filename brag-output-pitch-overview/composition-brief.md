# Composition Brief — Perpetua Pitch Overview

- **Output Directory:** `brag-output-pitch-overview/composition/`
- **Canvas:** `1920x1080`, `30fps`, `20.5s` (`data-duration="20.5"`)
- **Color Palette (strict sRGB hex/rgba from `web/src/app/globals.css`):**
  - `--bg`: `#080b10`
  - `--surface`: `#111720`
  - `--surface-muted`: `#161e2a`
  - `--border`: `#1f2833`
  - `--border-strong`: `#2d3848`
  - `--ink`: `#f4f5f7`
  - `--muted`: `#929daa`
  - `--accent`: `#00c08b`
  - `--accent-strong`: `#19d3a0`
  - `--contested`: `#e0a23a`
  - `--no`: `#d4596c`
- **Typography:** `Plus Jakarta Sans` (UI/headings), `Newsreader` (editorial serif emphasis), `JetBrains Mono` (tabular metrics, probabilities, NEAR amounts). Include system fallbacks (`sans-serif`, `serif`, `monospace`) so offline/headless Chromium renders cleanly even if webfont requests time out.
- **Audio Assets (relative paths inside `composition/`):**
  - `assets/music/happy-beats-business-moves-vol-1-by-ende-dot-app.mp3` (bed, volume ~0.22, fade out 19.0–20.5s)
  - `assets/sfx/impactSoft_medium_001.ogg` (at 3.5s, 8.0s, 13.5s)
  - `assets/sfx/bong_001.ogg` (at 9.0s, 10.5s, 12.0s)
  - `assets/sfx/impactBell_heavy_000.ogg` (at 17.02s)
- **Compliance:** Zero `oklch()` colors; all text contrast >= 4.5:1 (`#f4f5f7` and `#929daa` on `#080b10` / `#111720`); zero viewport overflow (`1920x1080`).

