# Per-Bar Downbeat Warping

Beatgrid Studio enforces three strict beatgrid invariants across analysis, interactive editing, and export:

1. **Grid markers always warp** — tracks with live drums, vinyl rips, or subtle analog tempo drift stay phase-locked from start to finish.
2. **Every warp marker always falls on a downbeat** (`bar = 1` in internal data and ANLZ, `Battito="1"` in Rekordbox XML).
3. **Tempo is measured every bar** — each bar `k` derives its BPM directly from the span between downbeat `k` and downbeat `k + 1`:

```text
bar_duration = downbeat[k + 1] - downbeat[k]
bar_bpm      = 60.0 * beats_per_bar / bar_duration
```

## How Interior Beats Are Placed

Inside each bar `[downbeat[k], downbeat[k + 1]]`:
- Beat 1 is the **downbeat warp marker** (`is_warp_marker = true`, `bar = 1`).
- Beats `2 .. beats_per_bar` (e.g. beats 2, 3, and 4 in 4/4 time) are evenly interpolated across `bar_duration` and quantized onto rekordbox's integer sample lattice:

```text
pos = floor(time_sec * unit + 0.5)          # unit = 44100 or 11025
us  = (pos * 1_000_000) // unit             # exact floor truncation
```

Both the Python engine (`backend/beatgrid_engine/detect.py`) and the browser/Electron math module (`src/utils/gridMath.ts`, using `BigInt`) execute this exact integer formula so live edits match exported files to the microsecond.

## Interactive Warping in the UI

### Dragging Individual Bar Downbeats
Every bar downbeat displays an **amber diamond Warp Marker pin** and a red/amber bar pill (`19 · 127.9`) in the top waveform ruler:
- **Grab and drag any bar's Warp Pin horizontally** to move that downbeat onto a kick/transient.
- Adjacent bars (`bar k - 1` and `bar k`) immediately recalculate their measured BPMs while all other bar downbeats remain anchored.
- The live **Web Audio metronome click** updates immediately as you drag.

### Quick Warp & Alignment Controls
- **`W` / Warp Bar 1 Here**: Snaps the nearest bar downbeat warp marker directly to the current playhead position.
- **Set Beat 1**: Aligns the entire grid phase to the playhead and sets Bar 1 there while rebuilding per-bar downbeat warp markers.
- **Bar +1**: Rotates downbeat numbering by +1 beat and re-anchors warp markers onto the new downbeats.
- **`½×` (Halve) / `2×` (Double)**:
  - `½×` merges every 2 bars into 1 half-tempo bar (keeping every 2nd downbeat).
  - `2×` splits every bar into 2 double-tempo bars (inserting a downbeat warp marker at each bar midpoint).
- **Bar-Warp (1/bar) vs Constant**:
  - **Bar-Warp (1/bar)** (default) preserves individual bar-to-bar tempo variations detected by the BLSTM + HMM pipeline or edited manually.
  - **Constant** flattens the tempo to a single constant BPM while still aligning Beat 0 to a downbeat (`bar = 1`) and emitting downbeat warp markers every bar.
