#!/usr/bin/env bash
# Start / stop the whole CuraCare stack locally.
#
#   npm run stack:up       start everything in the background
#   npm run stack:down     stop everything
#   npm run stack:status   show what is running
#   npm run stack:logs     follow all logs (Ctrl+C stops following, not the stack)
#
# Services: Firebase Auth emulator :9099, AI service :8001, API :5000 (+ /ws),
# citizen :5180, provider :5181, admin :5182, hospital :5183. PostgreSQL must already be running.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$ROOT/.dev"
mkdir -p "$RUN/logs" "$RUN/pids"

# name|port|working dir|command
SERVICES=(
  "emulator|9099|$ROOT|npx firebase emulators:start --only auth --project demo-curacare --export-on-exit=.dev/emulator-data EMULATOR_IMPORT"
  "ai|8001|$ROOT/apps/ai-service|.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload"
  "api|5000|$ROOT/apps/node-api|node --watch src/server.js"
  "citizen|5180|$ROOT/apps/citizen-web|npx vite"
  "provider|5181|$ROOT/apps/provider-web|npx vite"
  "admin|5182|$ROOT/apps/admin-web|npx vite"
  "hospital|5183|$ROOT/apps/hospital-web|npx vite"
)

green() { printf '\033[32m%s\033[0m\n' "$*"; }
red() { printf '\033[31m%s\033[0m\n' "$*"; }
port_pid() { ss -ltnpH "sport = :$1" 2>/dev/null | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2; }
listening() { [ -n "$(ss -ltnH "sport = :$1" 2>/dev/null)" ]; }

wait_for() { # name port seconds
  for _ in $(seq 1 "$3"); do listening "$2" && return 0; sleep 1; done
  return 1
}

up() {
  if ! pg_isready -q 2>/dev/null; then
    red "PostgreSQL is not running. Start it first (e.g. sudo service postgresql start)."
    exit 1
  fi
  [ -x "$ROOT/apps/ai-service/.venv/bin/python" ] || {
    red "Missing apps/ai-service/.venv. Create it: cd apps/ai-service && python3 -m venv --system-site-packages .venv && .venv/bin/pip install -r requirements.txt"
    exit 1
  }

  for svc in "${SERVICES[@]}"; do
    IFS='|' read -r name port dir cmd <<<"$svc"
    if listening "$port"; then
      echo "• $name already running on :$port"
      continue
    fi
    # Restore emulator accounts saved by the last `down` (exported on exit).
    if [ -f "$RUN/emulator-data/firebase-export-metadata.json" ]; then
      cmd="${cmd/EMULATOR_IMPORT/--import=.dev/emulator-data}"
    else
      cmd="${cmd/EMULATOR_IMPORT/}"
    fi
    # setsid: own process group, so `down` can stop child processes too
    # `setsid` must itself be the background job so $! is the new session/group leader.
    (cd "$dir" || exit 1; setsid bash -c "exec $cmd" </dev/null >"$RUN/logs/$name.log" 2>&1 & echo $! >"$RUN/pids/$name.pid")
    # The API needs the emulator and the AI service; start them first.
    if [ "$name" = "emulator" ] || [ "$name" = "ai" ]; then
      wait_for "$name" "$port" 60 || { red "✗ $name failed to start, see .dev/logs/$name.log"; tail -5 "$RUN/logs/$name.log"; exit 1; }
    fi
    echo "• started $name"
  done

  local ok=1
  for svc in "${SERVICES[@]}"; do
    IFS='|' read -r name port _ _ <<<"$svc"
    if wait_for "$name" "$port" 45; then green "✓ $name  :$port"; else red "✗ $name  :$port (see .dev/logs/$name.log)"; ok=0; fi
  done

  echo
  echo "Citizen portal   http://localhost:5180"
  echo "Provider portal  http://localhost:5181"
  echo "Admin portal     http://localhost:5182"
  echo "Hospital panel   http://localhost:5183"
  echo "API              http://localhost:5000   (WebSocket ws://localhost:5000/ws)"
  echo "Logs: npm run stack:logs    Stop: npm run stack:down"
  [ $ok = 1 ]
}

down() {
  # 1. Signal every service's process group at once (they shut down in parallel;
  #    the emulator saves its accounts to .dev/emulator-data on the way out).
  for svc in "${SERVICES[@]}"; do
    IFS='|' read -r name port _ _ <<<"$svc"
    pidfile="$RUN/pids/$name.pid"
    if [ -f "$pidfile" ]; then
      pid=$(cat "$pidfile")
      kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null
      rm -f "$pidfile"
    fi
  done

  # 2. Wait up to 15s for all ports to free up.
  for _ in $(seq 1 15); do
    local busy=0
    for svc in "${SERVICES[@]}"; do IFS='|' read -r _ port _ _ <<<"$svc"; listening "$port" && busy=1; done
    [ $busy = 0 ] && break
    sleep 1
  done

  # 3. Safety net: dev processes of this repo whose pidfile was lost (e.g. a
  #    `node --watch` parent that would keep respawning the API).
  for pid in $(pgrep -f "node --watch src/server.js|vite|uvicorn app.main:app|firebase emulators:start" 2>/dev/null); do
    case "$(readlink "/proc/$pid/cwd" 2>/dev/null)" in
      "$ROOT"|"$ROOT"/apps/*) kill -TERM "$pid" 2>/dev/null ;;
    esac
  done
  sleep 1

  # 4. Anything still holding a port (e.g. started by hand): stop it directly.
  for svc in "${SERVICES[@]}"; do
    IFS='|' read -r name port _ _ <<<"$svc"
    if listening "$port"; then
      pid=$(port_pid "$port")
      [ -n "$pid" ] && kill -TERM "$pid" 2>/dev/null
      sleep 2
      listening "$port" && [ -n "$pid" ] && kill -KILL "$pid" 2>/dev/null
    fi
    listening "$port" && red "✗ $name still on :$port" || echo "• stopped $name"
  done
}

status() {
  for svc in "${SERVICES[@]}"; do
    IFS='|' read -r name port _ _ <<<"$svc"
    if listening "$port"; then green "✓ $name  :$port"; else red "✗ $name  :$port"; fi
  done
  pg_isready -q 2>/dev/null && green "✓ postgres :5432" || red "✗ postgres :5432"
}

case "${1:-}" in
  up) up ;;
  down) down ;;
  restart) down; up ;;
  status) status ;;
  logs) tail -n 20 -F "$RUN"/logs/*.log ;;
  *) echo "Usage: $0 up|down|restart|status|logs"; exit 1 ;;
esac
