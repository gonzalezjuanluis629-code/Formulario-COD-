#!/usr/bin/env bash
# Para todo lo que arrancó el E2E local (api, worker, redis y postgres).
# Uso: bash scripts/e2e/stop.sh            → para los procesos (los datos quedan para mirarlos)
#      bash scripts/e2e/stop.sh --clean    → además borra $E2E_RUN_DIR
set -u
source "$(dirname "${BASH_SOURCE[0]}")/lib/env.sh"

kill_pidfile() {
  local f="$1" name="$2"
  [ -f "$f" ] || return 0
  local pid; pid="$(cat "$f" 2>/dev/null)"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    # El proceso y sus hijos (tsx arranca un node hijo).
    pkill -TERM -P "$pid" 2>/dev/null || true
    kill -TERM "$pid" 2>/dev/null || true
    for _ in $(seq 1 30); do kill -0 "$pid" 2>/dev/null || break; sleep 0.2; done
    kill -KILL "$pid" 2>/dev/null || true
    echo "· $name parado (pid $pid)"
  fi
  rm -f "$f"
}

kill_pidfile "$WORKER_PID" "worker"
kill_pidfile "$API_PID" "api"

if [ -f "$REDIS_PID" ]; then
  redis-cli -p "$E2E_REDIS_PORT" shutdown nosave >/dev/null 2>&1 || true
  kill_pidfile "$REDIS_PID" "redis"
fi

if [ -f "$PG_DATA/postmaster.pid" ]; then
  as_pg "$PG_BIN/pg_ctl" -D "$PG_DATA" -m fast -w stop >/dev/null 2>&1 && echo "· postgres parado"
fi

if [ "${1:-}" = "--clean" ]; then
  rm -rf "$E2E_RUN_DIR"
  echo "· $E2E_RUN_DIR borrado"
fi
exit 0
