# Publish docs/wiki/*.md to the GitHub Wiki (https://github.com/johnnycoombes/beatgrid-studio/wiki)
# Prerequisite: Click "Create the first page" -> "Save page" once at:
#   https://github.com/johnnycoombes/beatgrid-studio/wiki/_new

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$WikiSource = Join-Path $Root "docs\wiki"
$WikiUrl = "https://github.com/johnnycoombes/beatgrid-studio.wiki.git"
$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("beatgrid-studio-wiki-" + [System.Guid]::NewGuid().ToString("N"))

Write-Host "==> Cloning GitHub Wiki repository..." -ForegroundColor Cyan
git clone $WikiUrl $TempDir

Write-Host "==> Syncing Markdown pages from docs\wiki..." -ForegroundColor Cyan
Get-ChildItem -Path $WikiSource -Filter "*.md" | ForEach-Object {
    Copy-Item $_.FullName -Destination (Join-Path $TempDir $_.Name) -Force
}

Set-Location $TempDir
git add -A
$status = git status --porcelain
if (-not $status) {
    Write-Host "==> Wiki is already up to date." -ForegroundColor Green
} else {
    git commit -m "Publish Beatgrid Studio Wiki pages"
    git push origin HEAD
    Write-Host "==> Wiki published to https://github.com/johnnycoombes/beatgrid-studio/wiki" -ForegroundColor Green
}

Set-Location $Root
Remove-Item -Recurse -Force $TempDir
