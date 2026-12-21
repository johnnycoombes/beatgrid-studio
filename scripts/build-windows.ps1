# Build standalone Windows NSIS Installer & Portable .exe for Beatgrid Studio
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "==> Building Beatgrid Studio for Windows (x64)..." -ForegroundColor Cyan

$VenvDir = Join-Path $Root "backend\.venv"
$VenvPython = Join-Path $VenvDir "Scripts\python.exe"
$VenvPip = Join-Path $VenvDir "Scripts\pip.exe"

if (-not (Test-Path $VenvPython)) {
    Write-Host "==> Creating backend Python venv..." -ForegroundColor Yellow
    python -m venv $VenvDir
}

Write-Host "==> Installing Python backend dependencies + PyInstaller..." -ForegroundColor Yellow
& $VenvPip install --upgrade pip
& $VenvPip install -r (Join-Path $Root "backend\requirements.txt") pyinstaller

# Ensure backend/bin exists (optional drop-in folder for ffmpeg.exe / ffprobe.exe)
$BinDir = Join-Path $Root "backend\bin"
if (-not (Test-Path $BinDir)) {
    New-Item -ItemType Directory -Path $BinDir | Out-Null
}

Write-Host "==> Running backend unit tests..." -ForegroundColor Yellow
& $VenvPython -m unittest discover -s (Join-Path $Root "backend\tests") -v

Write-Host "==> Bundling Python engine via PyInstaller..." -ForegroundColor Yellow
& (Join-Path $VenvDir "Scripts\pyinstaller.exe") `
    --clean `
    --noconfirm `
    --distpath (Join-Path $Root "backend\dist") `
    --workpath (Join-Path $Root "backend\build") `
    (Join-Path $Root "backend\build_windows.spec")

Write-Host "==> Installing Node dependencies & building frontend + Electron..." -ForegroundColor Yellow
npm install
npm run typecheck
npm run build

Write-Host "==> Packaging Windows installer (NSIS) & portable .exe..." -ForegroundColor Yellow
npx electron-builder --win

Write-Host "==> Done! Find Windows installers in: $(Join-Path $Root 'release')" -ForegroundColor Green
