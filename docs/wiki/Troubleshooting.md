# Troubleshooting

## "ffmpeg not found on PATH" Warning

- **WAV files** work natively without `ffmpeg`.
- For **MP3, FLAC, M4A, AAC, OGG, AIFF, Opus, and WMA**, install `ffmpeg` on Windows:
  ```powershell
  winget install Gyan.FFmpeg
  ```
- Restart your terminal (or Beatgrid Studio) after installing so Windows picks up the updated `PATH`.
- Alternatively, drop `ffmpeg.exe` and `ffprobe.exe` into `backend\bin\` and click **Retry** in the top banner.

## "NumPy not installed in Python backend" or Engine Fails to Start

1. Confirm Python 3.11+ is installed:
   ```powershell
   python --version
   ```
2. Recreate the backend virtual environment:
   ```powershell
   Remove-Item -Recurse -Force backend\.venv
   python -m venv backend\.venv
   .\backend\.venv\Scripts\pip install -r backend\requirements.txt
   ```
3. Click **Retry** in Beatgrid Studio (or relaunch with `.\scripts\dev-windows.ps1`).

## Running Tests Locally

### Python Backend & Exporter Tests
```powershell
.\backend\.venv\Scripts\python -m unittest discover -s backend\tests -v
```

### TypeScript Bar-Warp Math Tests
```powershell
npm run test:grid
```

## Rekordbox XML Doesn't Match My Files

- Rekordbox matches tracks by exact `Location` URI (`file://localhost/C:/...`).
- Avoid moving or renaming audio files after exporting the XML.
- If a track was already in your Rekordbox collection with an old grid, right-click the track inside the **rekordbox xml** sidebar node and choose **Import To Collection** (confirm replacing existing beatgrid info if prompted).
