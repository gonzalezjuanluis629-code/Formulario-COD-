# Variables comunes del E2E local (las usan run.sh y stop.sh).
# Todo vive en $E2E_RUN_DIR (fuera del repo) y en puertos que no son los de siempre.

E2E_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "$E2E_DIR/../.." && pwd)"

export E2E_RUN_DIR="${E2E_RUN_DIR:-/tmp/codf-e2e}"
export E2E_OUT="$E2E_RUN_DIR/out"
export E2E_PG_PORT="${E2E_PG_PORT:-55432}"
export E2E_REDIS_PORT="${E2E_REDIS_PORT:-56379}"
export E2E_API_PORT="${E2E_API_PORT:-3901}"
export E2E_DB_NAME="cod_e2e"

PG_BIN="${PG_BIN:-/usr/lib/postgresql/16/bin}"
PG_DATA="$E2E_RUN_DIR/pg/data"
PG_SOCK="$E2E_RUN_DIR/pg/sock"
PG_LOG="$E2E_RUN_DIR/logs/postgres.log"
REDIS_PID="$E2E_RUN_DIR/redis.pid"
API_PID="$E2E_RUN_DIR/api.pid"
WORKER_PID="$E2E_RUN_DIR/worker.pid"

# Datos de la tienda falsa.
export E2E_SHOP_DOMAIN="demo-test.myshopify.com"
export E2E_SHOPIFY_TOKEN="shpat_e2e_fake_0000000000000000"
export E2E_APP_SECRET="e2e_fake_client_secret"
export E2E_PIXEL_ID="1005704462252853"
# Host público (falso) de la API: el navegador lo pide y Playwright lo reenvía a 127.0.0.1.
export E2E_PUBLIC_API="https://cod-api.e2e.test"

export DATABASE_URL="postgresql://postgres@127.0.0.1:${E2E_PG_PORT}/${E2E_DB_NAME}?schema=public"
export REDIS_URL="redis://127.0.0.1:${E2E_REDIS_PORT}"

# Sin telemetría ni avisos de actualización de Prisma (nada sale a internet).
export CHECKPOINT_DISABLE=1
export PRISMA_HIDE_UPDATE_MESSAGE=1

# Corre un comando como el usuario «postgres» (initdb/postgres no arrancan como root).
as_pg() {
  if [ "$(id -u)" = "0" ]; then runuser -u postgres -- "$@"; else "$@"; fi
}
