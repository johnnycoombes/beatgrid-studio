# Getting Started on Windows

## Prerequisites

- **Windows 10 or Windows 11 (x64)**
- **Node.js 20+** — [nodejs.org](https://nodejs.org/)
- **Python 3.11+** — [python.org](https://www.python.org/downloads/) (check **"Add python.exe to PATH"** during installation)
- **ffmpeg** (recommended for MP3, FLAC, M4A, AAC, OGG, AIFF decoding):
  ```powershell
  winget install Gyan.FFmpeg
  ```
  > **Note:** Uncompressed `.wav` files decode natively in pure Python even if `ffmpeg` is not installed.

## One-Command Development Launch

Clone the repository and run the Windows PowerShell launcher:

```powershell
git clone https://github.com/johnnycoombes/beatgrid-studio.git
cd beatgrid-studio
.\scripts\dev-windows.ps1
```

The script automatically:
1. Creates `backend\.venv` and installs `numpy`, `fastapi`, `uvicorn`, and `python-multipart`.
2. Installs Node.js / Electron / React dependencies via `npm install`.
3. Starts Vite (`http://127.0.0.1:5173`), compiles Electron TypeScript, spawns the local Python FastAPI engine, and opens the Beatgrid Studio desktop window.

## Manual Setup

```powershell
# 1. Create Python virtual environment
python -m venv backend\.venv
.\backend\.venv\Scripts\pip install -r backend\requirements.txt

# 2. Install frontend & Electron packages
npm install

# 3. Launch in development mode
npm run dev
```

## Building Standalone Windows Installers (`.exe`)

To package Beatgrid Studio into a self-contained **NSIS Installer** and **Portable `.exe`** (with Python + NumPy + models bundled via PyInstaller):

```powershell
.\scripts\build-windows.ps1
```

### Optional: Bundle `ffmpeg.exe` Inside the Installer

If you want a 100% zero-prerequisite Windows installer that decodes MP3/FLAC/M4A on machines without `ffmpeg` installed:

1. Copy `ffmpeg.exe` and `ffprobe.exe` into `backend\bin\`.
2. Run `.\scripts\build-windows.ps1`.

`electron-builder.yml` automatically bundles `backend/bin/` into `resources/bin/`, and `backend/beatgrid_engine/paths.py` detects it before checking `PATH`.

### Build Outputs

Finished installers appear in `release\`:
- `Beatgrid Studio-1.0.0-x64-nsis.exe` — Standard Windows installer with Start Menu & Desktop shortcuts
- `Beatgrid Studio-1.0.0-x64-portable.exe` — Standalone portable executable
