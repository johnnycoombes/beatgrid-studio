# Architecture & Local API

## System Overview

```text
┌────────────────────────────────────────────────────────────────┐
│                  Electron Desktop Shell (Windows)              │
│  electron/main.ts  ·  electron/preload.ts  ·  pythonBridge.ts  │
│  (Native dialogs, Windows 11 titlebar, sidecar lifecycle)      │
└───────────────────┬──────────────────────────┬─────────────────┘
                    │ IPC (contextBridge)      │ HTTP (127.0.0.1)
                    ▼                          ▼
┌─────────────────────────────────┐  ┌───────────────────────────┐
│   React + TypeScript Renderer   │  │ Python FastAPI Sidecar    │
│  - Dual-tier RGB Canvas 2D      │  │ backend/server.py         │
│  - Draggable Bar Warp Pins      │  │  - features.py (STFT/FB)  │
│  - Web Audio Metronome Engine   │  │  - network.py (BLSTM)     │
│  - BigInt Sample-Lattice Math   │  │  - hmm.py (Viterbi DBN)   │
└─────────────────────────────────┘  │  - detect.py (Bar-Warp)   │
                                     │  - waveform.py (RGB FFT)  │
                                     │  - exporters.py (XML/ANLZ)│
                                     └───────────────────────────┘
```

## Local FastAPI Endpoints (`127.0.0.1:18421`)

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Returns engine status, Python version, detected `ffmpeg` path, `numpy` availability, and loaded models (`model8`, `model7`) |
| `POST` | `/api/analyze` | Queues async single-track analysis and returns `{ job_id }` |
| `POST` | `/api/analyze/sync` | Runs synchronous single-track analysis and returns full result |
| `GET` | `/api/jobs/{job_id}` | Polls job progress (`0.0..1.0`), active stage message, and final analysis payload |
| `POST` | `/api/batch` | Queues a multi-file batch analysis job and returns `{ batch_id, total }` |
| `GET` | `/api/batch/{batch_id}` | Returns overall batch status and per-track progress/results |
| `POST` | `/api/batch/{batch_id}/cancel` | Cancels remaining queued tracks in a running batch |
| `POST` | `/api/grid/recalculate` | Rebuilds a `warp` or `constant` beatgrid on the integer sample lattice |
| `POST` | `/api/scan-folder` | Recursively scans a folder for supported audio formats |
| `GET` | `/api/audio?path=...` | Streams local audio files with HTTP `206 Partial Content` Range support for instant scrubbing |
| `POST` | `/api/export` | Exports one or more tracks to `rekordbox_xml`, `anlz`, `json`, or `csv` (writing to disk or returning payload) |

## Web Audio Metronome Scheduler

`src/audio/audioEngine.ts` pairs an `HTMLAudioElement` (routed through a Web Audio `MediaElementAudioSourceNode` + `GainNode` for zero-wait streaming of large FLAC/WAV files) with a 20 ms interval / 100 ms lookahead Web Audio synthesizer:
- **Downbeat (`bar === 1`)**: Triangle wave pitched `1760 Hz → 1180 Hz` over 48 ms.
- **Beats `2..4`**: Sine wave pitched `1046 Hz → 740 Hz` over 32 ms.
- Reads the active `BeatGrid` via a live callback ref, so nudging phase or dragging bar warp markers updates the click immediately during playback.
