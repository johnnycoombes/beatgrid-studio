# Launch Beatgrid Studio in development mode on Windows
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "==> Checking Beatgrid Studio Windows dev environment..." -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Node.js 20+ is required. Install from https://nodejs.org/"
}
if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
    throw "Python 3.11+ is required. Install from https://python.org/"
}

$VenvDir = Join-Path $Root "backend\.venv"
$VenvPython = Join-Path $VenvDir "Scripts\python.exe"
$VenvPip = Join-Path $VenvDir "Scripts\pip.exe"

if (-not (Test-Path $VenvPython)) {
    Write-Host "==> Creating Python virtual environment in backend\.venv..." -ForegroundColor Yellow
    python -m venv $VenvDir
    & $VenvPip install --upgrade pip
    & $VenvPip install -r (Join-Path $Root "backend\requirements.txt")
}

if (-not (Test-Path (Join-Path $Root "node_modules"))) {
    Write-Host "==> Installing Node.js dependencies..." -ForegroundColor Yellow
    npm install
}

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
    Write-Host "WARNING: ffmpeg not found on PATH. WAV files work natively; run 'winget install Gyan.FFmpeg' for MP3/FLAC/M4A support." -ForegroundColor Yellow
}

Write-Host "==> Starting Beatgrid Studio (Vite + Electron + Python Engine)..." -ForegroundColor Green
npm run dev
