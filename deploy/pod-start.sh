#!/usr/bin/env bash
# Start the app behind an HTTPS proxy on a Linux GPU pod.
# Use persistent, backed-up storage for the database, uploads and outputs.
set -euo pipefail
umask 077

REPO="${WOUND_SPLAT_DIR:-/workspace/wound-splat}"
BACKEND_PID="/workspace/wound-splat-backend.pid"
FRONTEND_PID="/workspace/wound-splat-frontend.pid"
PYTHON="$REPO/backend/venv/bin/python"

: "${AUTH_CODE_SECRET:?Set AUTH_CODE_SECRET in the protected host configuration}"
: "${GMAIL_ADDRESS:?Set GMAIL_ADDRESS in the protected host configuration}"
: "${GMAIL_APP_PASSWORD:?Set GMAIL_APP_PASSWORD in the protected host configuration}"
"$PYTHON" -c 'import os,sys; sys.exit(0 if len(os.environ["AUTH_CODE_SECRET"].encode()) >= 32 else "AUTH_CODE_SECRET must be at least 32 bytes")'
command -v ffprobe >/dev/null || { echo 'ffprobe is required for upload validation.' >&2; exit 1; }

# The HTTPS proxy is responsible for public TLS termination.
export APP_ENV=production COOKIE_SECURE=true
export COLMAP_SIFT_MATCH_GPU=0 QT_QPA_PLATFORM=offscreen
export TRAIN_RESOLUTION="${TRAIN_RESOLUTION:-2}"
export NEXT_TELEMETRY_DISABLED=1

stop_managed() {
  local pidfile="$1" marker="$2" pid command_line
  [[ -f "$pidfile" ]] || return 0
  read -r pid < "$pidfile"
  [[ "$pid" =~ ^[0-9]+$ ]] || { echo "Invalid PID file: $pidfile" >&2; exit 1; }
  if kill -0 "$pid" 2>/dev/null; then
    command_line="$(ps -p "$pid" -o args=)"
    [[ "$command_line" == *"$marker"* ]] || { echo "Refusing to stop an unrelated process in $pidfile" >&2; exit 1; }
    kill "$pid"
    for _ in {1..20}; do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
    if kill -0 "$pid" 2>/dev/null; then echo "Process $pid did not stop." >&2; exit 1; fi
  fi
  rm -f -- "$pidfile"
}

port_free() {
  "$PYTHON" - "$1" <<'PY'
import socket, sys
with socket.socket() as s:
    s.settimeout(1)
    sys.exit(0 if s.connect_ex(("127.0.0.1", int(sys.argv[1]))) != 0 else 1)
PY
}

stop_managed "$FRONTEND_PID" "$REPO/frontend/node_modules/next/dist/bin/next"
stop_managed "$BACKEND_PID" 'uvicorn main:app'
port_free 8000 || { echo 'Port 8000 is already in use; stop its owner manually.' >&2; exit 1; }
port_free 8888 || { echo 'Port 8888 is already in use; stop its owner manually.' >&2; exit 1; }

cd "$REPO/frontend"
npm run build

cd "$REPO/backend"
"$PYTHON" -m alembic upgrade head
nohup "$PYTHON" -m uvicorn main:app --host 127.0.0.1 --port 8000 > /workspace/backend.log 2>&1 &
echo $! > "$BACKEND_PID"

cd "$REPO/frontend"
nohup node "$REPO/frontend/node_modules/next/dist/bin/next" start -H 0.0.0.0 -p 8888 > /workspace/frontend.log 2>&1 &
echo $! > "$FRONTEND_PID"

for _ in {1..30}; do
  if curl -fsS http://127.0.0.1:8000/health >/dev/null && curl -fsS http://127.0.0.1:8888/ >/dev/null; then
    echo 'Ready. Open the HTTPS pod proxy for port 8888.'
    exit 0
  fi
  sleep 1
done
echo 'Startup failed; inspect /workspace/backend.log and /workspace/frontend.log.' >&2
exit 1
