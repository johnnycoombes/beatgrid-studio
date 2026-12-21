# Welcome to the Beatgrid Studio Wiki

**Beatgrid Studio** is a Windows desktop application (Electron + React + TypeScript + local Python FastAPI engine) for high-precision DJ beatgrid analysis, RGB waveform scrubbing, metronome auditioning, interactive per-bar downbeat warping, batch folder processing, and Rekordbox XML / ANLZ export.

It wraps the exact rekordbox 7 / madmom BLSTM + DBN/HMM detector from [`rekordbox-beatgrid-reconstruction`](https://github.com/johnnycoombes/rekordbox-beatgrid-reconstruction).

![Beatgrid Studio Main Editor](https://raw.githubusercontent.com/johnnycoombes/beatgrid-studio/initial-release/docs/screenshots/main-editor.png)

## Quick Navigation

| Page | What You'll Learn |
|---|---|
| **[Getting Started on Windows](Getting-Started-on-Windows)** | Prerequisites, 1-command dev setup, and building Windows NSIS / Portable `.exe` installers |
| **[Per-Bar Downbeat Warping](Per-Bar-Downbeat-Warping)** | How warp markers always fall on Bar 1 downbeats measured every bar, plus live dragging & editing |
| **[Rekordbox XML & ANLZ Export](Rekordbox-XML-and-ANLZ-Export)** | Importing into Rekordbox XML, ANLZ `.DAT`/`.EXT` binary structure, JSON, and CSV formats |
| **[Architecture & API](Architecture-and-API)** | Electron IPC, FastAPI sidecar REST endpoints, Web Audio lookahead metronome, and sample-lattice math |
| **[Keyboard Shortcuts](Keyboard-Shortcuts)** | Complete keyboard and waveform mouse gesture reference |
| **[Troubleshooting](Troubleshooting)** | Fixing common Windows `ffmpeg`, Python venv, and Rekordbox import issues |

## Core Guarantees

1. **Exact Detector Pipeline**: 314-dim multi-resolution STFT (`1024/2048/4096`) + log filterbanks → 3× bidirectional peephole LSTM (`model8`/`model7`) → DBN/HMM Viterbi decoding.
2. **Per-Bar Downbeat Warp Markers**: Every grid warp marker strictly falls on a **downbeat (`bar = 1` / `Battito="1"`)** and is **measured every bar** from consecutive downbeats.
3. **Exact Sample-Lattice Encoding**: Beat timestamps use rekordbox's truncated integer sample-lattice formula (`us = pos * 1_000_000 // unit`) with `44100 Hz` or `11025 Hz` resolution.

## Support

Enjoying Beatgrid Studio? You can support ongoing development on Ko-fi: **[ko-fi.com/johnnycoombes](https://ko-fi.com/johnnycoombes)**.
