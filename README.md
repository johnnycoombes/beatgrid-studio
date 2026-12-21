# Beatgrid Studio

[![Support on Ko-fi](https://img.shields.io/badge/Ko--fi-Support%20on%20Ko--fi-FF5E5B?style=flat-square&logo=ko-fi&logoColor=white)](https://ko-fi.com/johnnycoombes)
[![Documentation Wiki](https://img.shields.io/badge/Docs-GitHub%20Wiki-0ea5e9?style=flat-square&logo=github&logoColor=white)](https://github.com/johnnycoombes/beatgrid-studio/wiki)
[![Platform Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?style=flat-square&logo=windows&logoColor=white)](#requirements-windows)

A **Windows desktop application** built with **Electron + React + TypeScript** and a local **Python FastAPI sidecar** powered by the exact rekordbox 7 / madmom BLSTM + DBN/HMM beat & downbeat detector from [`rekordbox-beatgrid-reconstruction`](https://github.com/johnnycoombes/rekordbox-beatgrid-reconstruction).

## Screenshots

### Main Beatgrid Analyzer, RGB Waveform & Per-Bar Downbeat Warp Editor
![Beatgrid Studio Main Editor](docs/screenshots/main-editor.png)

### Multi-Format Export (Rekordbox XML, ANLZ Binary `.DAT`/`.EXT`, JSON & CSV)
![Beatgrid Studio Export Modal](docs/screenshots/export-modal.png)

### Studio Launch & Drag-and-Drop Batch Workspace
![Beatgrid Studio Welcome Screen](docs/screenshots/welcome-screen.png)

## Features

- **Exact Rekordbox 7 BLSTM + HMM Beat & Downbeat Detection**:
  - Uses the 314-dim multi-resolution STFT + log filterbank feature chain, 3-layer bidirectional peephole LSTM (`model8` / `model7`), and DBN/HMM Viterbi decoder.
  - Encodes beat positions on rekordbox's integer sample lattice (`44100 Hz` or `11025 Hz`) using exact floor-truncated microseconds (`us = pos * 1_000_000 // unit`).
- **Per-Bar Downbeat Warp Markers (Guaranteed Every Bar)**:
  - Grid markers **always warp**, **always fall on a downbeat (`bar = 1` / `Battito="1"`)**, and are **measured every bar** from consecutive downbeats (`bar_bpm = 60 * beats_per_bar / bar_duration`).
  - Interior beats (`2..4`) interpolate smoothly across each bar on the sample lattice.
  - Grab and drag **any individual bar's amber Warp Marker diamond pin** directly in the waveform ruler to warp adjacent bars in real time, or press **`W`** to warp the nearest bar downbeat to the playhead.
- **Rekordbox-Style 3-Band RGB Waveform & Playback**:
  - Dual-tier high-DPI HTML5 Canvas: full-track RGB overview strip + zoomed center-playhead detail waveform (Low = crimson/red, Mid = amber/green, High = cyan/blue).
  - Optional overlays for **BLSTM beat/downbeat probability activations** and **raw HMM detections**.
  - Sample-accurate **Web Audio API lookahead metronome click** (accented high woodblock on Bar 1 downbeats, crisp tick on beats 2–4) with live click/track mixer and 4-bar audition loop.
- **Interactive Beatgrid Editing**:
  - Nudge global phase (`-10ms`, `-1ms`, `+1ms`, `+10ms` or `Shift + Drag` on waveform), adjust BPM (`±0.01`, `±0.1`, `±1.0`, direct numeric input, or Tap Tempo), halve (`½×`) / double (`2×`) tempo, set Beat 1 at playhead, shift bar numbering, switch between **Bar-Warp (1/bar)** and **Constant (1/bar)** modes, with full Undo/Redo (`Ctrl+Z` / `Ctrl+Y`).
- **Batch Folder Analysis & Multi-Format Export**:
  - Drag-and-drop audio files or entire folders for queued batch analysis with live per-track progress and cancellation.
  - Export single tracks or full batches to:
    - **Rekordbox XML (`DJ_PLAYLISTS`)** — Windows `file://localhost/C:/...` encoded URIs and per-bar downbeat `<TEMPO ... Battito="1"/>` warp markers.
    - **Rekordbox ANLZ Binary (`ANLZ0000.DAT` + `ANLZ0000.EXT`)** — big-endian `PMAI` containers with `PQTZ` (ms) and `PQT2` (sub-millisecond µs fraction) matching rekordbox's byte layout.
    - **JSON** (full analysis + `warp_markers` + lattice beats) and **CSV**.

## Requirements (Windows)

- **Windows 10 / 11 (x64)**
- **Node.js 20+**
- **Python 3.11+**
- **ffmpeg** on `PATH` for MP3/FLAC/M4A/AAC/OGG decoding (`winget install Gyan.FFmpeg`) — WAV files work natively even without ffmpeg. (You can also place `ffmpeg.exe` and `ffprobe.exe` in `backend/bin/` to bundle them inside the Windows installer.)

## Quick Start (Windows Development)

Run the PowerShell launcher from PowerShell:

```powershell
.\scripts\dev-windows.ps1
```

Or manually:

```powershell
# 1. Set up Python backend
python -m venv backend\.venv
.\backend\.venv\Scripts\pip install -r backend\requirements.txt

# 2. Install frontend & Electron dependencies
npm install

# 3. Launch Vite + Electron + local Python engine
npm run dev
```

## Building the Windows Installer & Portable `.exe`

```powershell
.\scripts\build-windows.ps1
```

This bundles the Python backend + models via PyInstaller into `backend/dist/beatgrid-engine/`, compiles the React UI and Electron main/preload processes, and builds both:
- `release/Beatgrid Studio-1.0.0-x64-nsis.exe` (NSIS installer)
- `release/Beatgrid Studio-1.0.0-x64-portable.exe` (Portable standalone executable)

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Space` | Play / Pause |
| `M` | Toggle Metronome Click |
| `L` | Toggle 4-Bar Audition Loop |
| `W` | Warp Nearest Bar Downbeat to Playhead |
| `←` / `→` | Jump Previous / Next Beat |
| `Shift + ←` / `→` | Jump Previous / Next Bar (Downbeat) |
| `Alt + ←` / `→` | Slip Grid Phase -10ms / +10ms |
| `Home` | Jump to Bar 1.1 |
| `Shift + Drag` (waveform) | Slip Entire Beatgrid Live |
| `Drag Bar Pin` (top ruler) | Warp Individual Bar Downbeat Live |
| `Ctrl + Z` / `Ctrl + Y` | Undo / Redo Grid Edit |
| `Ctrl + O` | Add Audio Track(s) |
| `Ctrl + E` | Open Export Dialog |

## Documentation & Wiki

Full guides are available in the **[Beatgrid Studio Wiki](https://github.com/johnnycoombes/beatgrid-studio/wiki)** (source Markdown in [`docs/wiki/`](docs/wiki/)):

- [Getting Started on Windows](docs/wiki/Getting-Started-on-Windows.md)
- [Per-Bar Downbeat Warping](docs/wiki/Per-Bar-Downbeat-Warping.md)
- [Rekordbox XML & ANLZ Export](docs/wiki/Rekordbox-XML-and-ANLZ-Export.md)
- [Architecture & Local API Reference](docs/wiki/Architecture-and-API.md)
- [Keyboard Shortcuts](docs/wiki/Keyboard-Shortcuts.md)
- [Troubleshooting](docs/wiki/Troubleshooting.md)

## Support

If you find Beatgrid Studio useful for your DJ library or research, consider supporting development on Ko-fi:

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/johnnycoombes)

<https://ko-fi.com/johnnycoombes>

## Licensing

- Application source code is **MIT-licensed**.
- The bundled neural network weights and filterbanks in `backend/models/` are **CC BY-NC-SA 4.0** (madmom public downbeat models, folds 7 & 8; see `backend/models/LICENSE-CC-BY-NC-SA-4.0.txt`).
