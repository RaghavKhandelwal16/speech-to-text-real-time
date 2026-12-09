#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"

if [ ! -f "$BACKEND_DIR/static/index.html" ]; then
  echo "Building frontend production bundle..."
  cd "$FRONTEND_DIR"
  [ -d node_modules ] || npm install
  npm run build
fi

export HF_HUB_DISABLE_XET=1
export HF_HUB_DISABLE_SYMLINKS_WARNING=1

echo "Starting PolyGlot Speech Studio at http://127.0.0.1:8000 ..."
cd "$BACKEND_DIR"
python3 -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
