#!/usr/bin/env bash
# E2E LOCAL del pedido contra entrega (COD): widget → API → worker → Shopify/Meta SIMULADOS.
#
#   bash scripts/e2e/run.sh            → arranca todo, corre la prueba y lo para al final
#   E2E_KEEP=1 bash scripts/e2e/run.sh → deja api/worker/postgres/redis encendidos (párelos con stop.sh)
#
# Nada toca producción ni terceros reales: postgres y redis propios en /tmp,
# claves aleatorias, y fetch de la API y del worker interceptado (mocks/preload.cjs).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/env.sh"
cd "$REPO_ROOT"

say() { printf '\n\033[1m▶ %s\033[0m\n' "$*"; }
die() { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

cleanup() {
  local code=$?
  if [ "${E2E_KEEP:-0}" = "1" ]; then
    echo; echo "E2E_KEEP=1: los servicios siguen encendidos (API en http://127.0.0.1:$E2E_API_PORT). Párelos con: bash scripts/e2e/stop.sh"
  else
    echo; bash "$E2E_DIR/stop.sh" || true
  fi
  exit $code
}

# 0 ─ Restos de una corrida anterior fuera.
say "Preparando $E2E_RUN_DIR"
bash "$E2E_DIR/stop.sh" >/dev/null 2>&1 || true
for p in "$E2E_PG_PORT" "$E2E_REDIS_PORT" "$E2E_API_PORT"; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then die "El puerto $p ya está ocupado por otro proceso (cámbialo con E2E_PG_PORT / E2E_REDIS_PORT / E2E_API_PORT)."; fi
done
rm -rf "$E2E_OUT" "$E2E_RUN_DIR/logs"
mkdir -p "$E2E_OUT" "$E2E_RUN_DIR/logs" "$E2E_RUN_DIR/pg" "$PG_SOCK"
trap cleanup EXIT

# Claves nuevas en cada corrida (la base se recrea, así que no hace falta conservarlas).
export MASTER_ENCRYPTION_KEY="$(openssl rand -base64 32)"
export PII_HASH_PEPPER="$(openssl rand -hex 32)"
cat > "$E2E_RUN_DIR/env" <<EOF
export MASTER_ENCRYPTION_KEY='$MASTER_ENCRYPTION_KEY'
export PII_HASH_PEPPER='$PII_HASH_PEPPER'
EOF

# 1 ─ Postgres propio (initdb la primera vez; la base se borra y se crea en cada corrida).
say "Postgres en 127.0.0.1:$E2E_PG_PORT"
chown -R postgres:postgres "$E2E_RUN_DIR/pg" 2>/dev/null || true
if [ ! -f "$PG_DATA/PG_VERSION" ]; then
  as_pg "$PG_BIN/initdb" -D "$PG_DATA" -U postgres --auth=trust -E UTF8 --locale=C.UTF-8 >"$E2E_RUN_DIR/logs/initdb.log" 2>&1 \
    || die "initdb falló (ver $E2E_RUN_DIR/logs/initdb.log)"
fi
touch "$PG_LOG"; chown postgres:postgres "$PG_LOG" 2>/dev/null || true
as_pg "$PG_BIN/pg_ctl" -D "$PG_DATA" -l "$PG_LOG" -w -t 30 \
  -o "-p $E2E_PG_PORT -k $PG_SOCK -c listen_addresses=127.0.0.1 -c fsync=off -c synchronous_commit=off -c full_page_writes=off" start >/dev/null \
  || die "postgres no arrancó (ver $PG_LOG)"
psql -h 127.0.0.1 -p "$E2E_PG_PORT" -U postgres -d postgres -qtAc "DROP DATABASE IF EXISTS $E2E_DB_NAME WITH (FORCE);" >/dev/null
psql -h 127.0.0.1 -p "$E2E_PG_PORT" -U postgres -d postgres -qtAc "CREATE DATABASE $E2E_DB_NAME;" >/dev/null
echo "· base $E2E_DB_NAME recreada"

# 2 ─ Redis propio (sin disco).
say "Redis en 127.0.0.1:$E2E_REDIS_PORT"
redis-server --port "$E2E_REDIS_PORT" --bind 127.0.0.1 --save '' --appendonly no --daemonize yes \
  --pidfile "$REDIS_PID" --logfile "$E2E_RUN_DIR/logs/redis.log" --dir "$E2E_RUN_DIR" >/dev/null
for _ in $(seq 1 50); do redis-cli -p "$E2E_REDIS_PORT" ping 2>/dev/null | grep -q PONG && break; sleep 0.1; done
redis-cli -p "$E2E_REDIS_PORT" ping | grep -q PONG || die "redis no arrancó"

# 3 ─ Migraciones + semilla.
say "Prisma: generate + migrate deploy + semilla"
node_modules/.bin/prisma generate --schema prisma/schema.prisma >"$E2E_RUN_DIR/logs/prisma-generate.log" 2>&1 \
  || die "prisma generate falló (ver $E2E_RUN_DIR/logs/prisma-generate.log)"
node_modules/.bin/prisma migrate deploy --schema prisma/schema.prisma >"$E2E_RUN_DIR/logs/prisma-migrate.log" 2>&1 \
  || { tail -30 "$E2E_RUN_DIR/logs/prisma-migrate.log"; die "prisma migrate deploy falló"; }
grep -E "migrations? (found|applied)|All migrations" "$E2E_RUN_DIR/logs/prisma-migrate.log" | sed 's/^/· /' || true
node "$E2E_DIR/seed.cjs"

# 4 ─ Compilar la API (Nest necesita los metadatos de decoradores de tsc; tsx no los emite).
#     Sale a scripts/e2e/.build (nada se escribe en apps/). widget/dist se enlaza para
#     que /storefront/widget sirva el widget YA COMPILADO de apps/widget/dist.
say "Compilando la API (tsc → scripts/e2e/.build)"
BUILD="$E2E_DIR/.build"
rm -rf "$BUILD/apps/api/dist"
mkdir -p "$BUILD/apps"
ln -sfn "$REPO_ROOT/apps/widget" "$BUILD/apps/widget"
node_modules/.bin/tsc -p apps/api/tsconfig.json --outDir "$BUILD/apps/api/dist" >"$E2E_RUN_DIR/logs/tsc-api.log" 2>&1 \
  || { echo "(tsc avisó de errores de tipos; se usa lo emitido — ver $E2E_RUN_DIR/logs/tsc-api.log)"; }
[ -f "$BUILD/apps/api/dist/main.js" ] || die "tsc no generó la API"
[ -f apps/widget/dist/widget.js ] || die "No hay widget compilado en apps/widget/dist (corre: pnpm --filter @cod/widget build)"
if [ -n "$(find apps/widget/src packages/contracts/src packages/pricing/src packages/geo/src -type f -newer apps/widget/dist/widget.js 2>/dev/null | head -1)" ]; then
  echo "⚠ apps/widget/dist es más viejo que su código fuente: se prueba el widget compilado tal cual está."
fi

# Entorno común de api y worker: sin proxy (todo lo externo está simulado), claves locales.
run_env=(env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy
  NODE_ENV=production LOG_LEVEL=info
  DATABASE_URL="$DATABASE_URL" REDIS_URL="$REDIS_URL"
  MASTER_ENCRYPTION_KEY="$MASTER_ENCRYPTION_KEY" PII_HASH_PEPPER="$PII_HASH_PEPPER"
  E2E_OUT="$E2E_OUT" E2E_SHOP_DOMAIN="$E2E_SHOP_DOMAIN" E2E_SHOPIFY_TOKEN="$E2E_SHOPIFY_TOKEN"
  GOOGLE_MAPS_SERVER_KEY= SENTRY_DSN= STOREFRONT_BASE_OVERRIDE=)

# 5 ─ API.
say "API en 127.0.0.1:$E2E_API_PORT (fetch simulado)"
( cd "$BUILD/apps/api" && exec "${run_env[@]}" E2E_PROC=api API_PORT="$E2E_API_PORT" PUBLIC_API_URL="$E2E_PUBLIC_API" \
    NODE_PATH="$REPO_ROOT/apps/api/node_modules" \
    node --require "$E2E_DIR/mocks/preload.cjs" dist/main.js >"$E2E_RUN_DIR/logs/api.log" 2>&1 ) &
echo $! > "$API_PID"

# 6 ─ Worker (tsx, sin compilar).
say "Worker (fetch simulado)"
( cd "$REPO_ROOT/apps/worker" && exec "${run_env[@]}" E2E_PROC=worker \
    node --require "$E2E_DIR/mocks/preload.cjs" --import tsx src/main.ts >"$E2E_RUN_DIR/logs/worker.log" 2>&1 ) &
echo $! > "$WORKER_PID"

for _ in $(seq 1 150); do
  curl -fsS "http://127.0.0.1:$E2E_API_PORT/health" >/dev/null 2>&1 && break
  kill -0 "$(cat "$API_PID")" 2>/dev/null || { tail -40 "$E2E_RUN_DIR/logs/api.log"; die "la API se cayó al arrancar"; }
  sleep 0.2
done
curl -fsS "http://127.0.0.1:$E2E_API_PORT/health" >/dev/null || { tail -40 "$E2E_RUN_DIR/logs/api.log"; die "la API no responde en /health"; }
echo "· API lista"
for _ in $(seq 1 100); do grep -q "Escuchando avisos" "$E2E_RUN_DIR/logs/worker.log" 2>/dev/null && break; sleep 0.2; done
kill -0 "$(cat "$WORKER_PID")" 2>/dev/null || { tail -40 "$E2E_RUN_DIR/logs/worker.log"; die "el worker se cayó al arrancar"; }
echo "· worker listo"

# 7 ─ Píxel de Meta real (fbevents.js) para el navegador, si hay red. Si no, se usa un stub.
CACHE="$E2E_DIR/.cache"; mkdir -p "$CACHE"
if [ ! -s "$CACHE/fbevents.js" ] || [ -n "$(find "$CACHE/fbevents.js" -mmin +1440 2>/dev/null)" ]; then
  curl -fsS --max-time 20 -o "$CACHE/fbevents.js.tmp" https://connect.facebook.net/en_US/fbevents.js \
    && mv "$CACHE/fbevents.js.tmp" "$CACHE/fbevents.js" || { rm -f "$CACHE/fbevents.js.tmp"; echo "· sin red para fbevents.js: se usará el stub"; }
fi

# 8 ─ La prueba (navegador + comprobaciones).
say "Prueba en el navegador (Playwright) y comprobaciones"
set +e
node "$E2E_DIR/${E2E_TEST:-e2e}.cjs"
code=$?
set -e
echo
echo "Registros: $E2E_OUT  ·  logs: $E2E_RUN_DIR/logs"
exit $code
