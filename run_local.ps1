$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $RootDir "backend"
$FrontendDir = Join-Path $RootDir "frontend"
$StaticIndex = Join-Path $BackendDir "static\index.html"

if (-not (Test-Path $StaticIndex)) {
    Write-Host "Building frontend production bundle..." -ForegroundColor Cyan
    Push-Location $FrontendDir
    if (-not (Test-Path "node_modules")) {
        npm install
    }
    npm run build
    Pop-Location
}

$env:HF_HUB_DISABLE_XET = "1"
$env:HF_HUB_DISABLE_SYMLINKS_WARNING = "1"

Write-Host "Starting PolyGlot Speech Studio at http://localhost:8000 ..." -ForegroundColor Green
Push-Location $BackendDir
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
Pop-Location
