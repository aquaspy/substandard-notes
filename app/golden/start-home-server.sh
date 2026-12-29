#!/usr/bin/env bash
# Starts a disposable home-server with a fresh SQLite database for local e2e/golden runs.
# Prints one HOME_SERVER_READY line with the port, database path and temp directory.
set -euo pipefail

PORT="${HOME_SERVER_PORT:-3123}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PNP_PATH="$REPO_ROOT/server/.pnp.cjs"
SERVER_ENTRY="$REPO_ROOT/server/packages/home-server/dist/bin/server.js"

if [[ ! -f "$SERVER_ENTRY" ]]; then
  echo "home-server is not built: $SERVER_ENTRY is missing. Run: cd server && yarn build" >&2
  exit 1
fi
if [[ ! -f "$PNP_PATH" ]]; then
  echo "Yarn PnP file is missing: $PNP_PATH. Run: cd server && yarn install --immutable" >&2
  exit 1
fi
if ! command -v node >/dev/null 2>&1; then
  echo "node is not in PATH" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/sn-home-server-XXXXXX")"
DB_PATH="$TMP_DIR/home_server.sqlite"
LOG_PATH="$TMP_DIR/server.log"
SERVER_PID=""

cleanup() {
  local status=$?
  trap - EXIT INT TERM
  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    for _ in $(seq 1 20); do
      if ! kill -0 "$SERVER_PID" 2>/dev/null; then
        break
      fi
      sleep 0.1
    done
    if kill -0 "$SERVER_PID" 2>/dev/null; then
      kill -9 "$SERVER_PID" 2>/dev/null || true
    fi
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  if [[ "${HOME_SERVER_KEEP_STATE:-0}" != "1" ]]; then
    rm -rf "$TMP_DIR"
  fi
  exit "$status"
}
trap cleanup EXIT INT TERM

cat > "$TMP_DIR/.env" <<EOF
PORT=$PORT
E2E_TESTING=true
DB_SQLITE_DATABASE_PATH=$DB_PATH
FILE_UPLOAD_PATH=$TMP_DIR/uploads
JWT_SECRET=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
AUTH_JWT_SECRET=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
ENCRYPTION_SERVER_KEY=cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc
PSEUDO_KEY_PARAMS_KEY=dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd
VALET_TOKEN_SECRET=eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee
COOKIE_DOMAIN=localhost
COOKIE_SECURE=false
COOKIE_SAME_SITE=Lax
LOG_LEVEL=error
EOF

if [[ -n "${HOME_SERVER_EXTRA_ENV:-}" ]]; then
  printf '%s\n' "$HOME_SERVER_EXTRA_ENV" >> "$TMP_DIR/.env"
fi

(
  cd "$TMP_DIR"
  exec env NODE_ENV=production node --require "$PNP_PATH" "$SERVER_ENTRY" >"$LOG_PATH" 2>&1
) &
SERVER_PID=$!

READY=0
for _ in $(seq 1 80); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "home-server exited before becoming ready" >&2
    cat "$LOG_PATH" >&2 || true
    exit 1
  fi
  if command -v curl >/dev/null 2>&1; then
    if curl -fsS "http://localhost:${PORT}/healthcheck" >/dev/null 2>&1; then
      READY=1
      break
    fi
  elif node -e "fetch('http://localhost:${PORT}/healthcheck').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"; then
    READY=1
    break
  fi
  sleep 0.25
done

if [[ "$READY" != "1" ]]; then
  echo "home-server did not become healthy on port ${PORT}" >&2
  cat "$LOG_PATH" >&2 || true
  exit 1
fi

echo "HOME_SERVER_READY port=$PORT db=$DB_PATH dir=$TMP_DIR pid=$SERVER_PID"
wait "$SERVER_PID"
