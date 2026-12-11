# E2E local del pedido contra entrega

Prueba de punta a punta del formulario COD, **100 % local**: un cliente abre la
página de un producto, llena el formulario del widget y pide; después se comprueba
la base, el pedido en Shopify, el CAPI de Meta y el píxel del navegador.
Nada toca producción ni a Shopify o Meta de verdad.

## Cómo correrla

```bash
bash scripts/e2e/run.sh
```

Requisitos (ya están en esta máquina): `pnpm install` y `pnpm build:packages` hechos,
widget compilado en `apps/widget/dist`, postgres 16 en `/usr/lib/postgresql/16/bin`,
`redis-server`, `psql`, `curl` y Playwright con Chromium. No usa Docker.

Sale con código 0 si todas las comprobaciones pasan y 1 si alguna falla.
Al final lo para todo. Para dejar los servicios encendidos y mirar:

```bash
E2E_KEEP=1 bash scripts/e2e/run.sh   # API en http://127.0.0.1:3901
bash scripts/e2e/stop.sh             # para api, worker, redis y postgres
bash scripts/e2e/stop.sh --clean     # y además borra /tmp/codf-e2e
```

Variables útiles:

| Variable | Para qué | Por defecto |
|---|---|---|
| `E2E_SCREENSHOT` | Dónde guardar la captura de la confirmación | `/tmp/codf-e2e/out/e2e-confirmacion.png` |
| `E2E_PHONE` | WhatsApp que escribe el cliente | `809 223 4567` |
| `E2E_FBEVENTS=stub` | Usar el stub del píxel en vez del `fbevents.js` real | real si hay red |
| `E2E_PG_PORT` / `E2E_REDIS_PORT` / `E2E_API_PORT` | Puertos | 55432 / 56379 / 3901 |
| `E2E_RUN_DIR` | Carpeta de datos, logs y registros | `/tmp/codf-e2e` |

## Prueba de «lo que lleva el pedido» (`items.cjs`)

```bash
E2E_TEST=items bash scripts/e2e/run.sh            # todos los escenarios
E2E_ONLY=S1,S3 E2E_TEST=items bash scripts/e2e/run.sh
```

Misma base, API, worker y mocks; cada escenario siembra sus ofertas por cantidad y
extras (bump, upsell, downsell, con reglas por provincia y mínimo de compra), hace
lo que haría un cliente (quitar la oferta marcada, cambiar de provincia, cerrar y
volver a abrir la ventana…) y comprueba que el `orderCreate` lleva **exactamente**
lo elegido y que el total del botón es el que se cobra. Resultado en
`out/items-report.json`.

## Qué hace

1. **Postgres y Redis propios** en `/tmp/codf-e2e` (puertos no habituales). La base
   `cod_e2e` se borra y se crea en cada corrida, se aplica `prisma migrate deploy` y
   `seed.cjs` siembra la tienda falsa `demo-test.myshopify.com`: app custom con secreto
   cifrado, token de acceso falso cifrado, formulario publicado (nombre, WhatsApp,
   provincia, ciudad, dirección, casilla) asignado al producto falso, y
   `settings.tracking = { metaPixelId: '1005704462252853', metaCapiToken: 'FAKE_TOKEN', metaTestCode: 'TEST_E2E' }`.
   `MASTER_ENCRYPTION_KEY` y `PII_HASH_PEPPER` se generan al azar en cada corrida.
2. **API y worker** con `mocks/preload.cjs` (`node --require`), que reemplaza `fetch`:
   - `*.myshopify.com` → Admin GraphQL simulado (variante, producto, pedido,
     `orderCreate` con validación parecida a la de Shopify) y la página pública del producto.
   - `graph.facebook.com` → se guarda en `out/meta-capi.jsonl` y responde `{"events_received":1}`.
   - Cualquier otro host (y `http`/`https` hacia fuera) → bloqueado y anotado en `out/blocked.jsonl`.
   La API se compila con `tsc` a `scripts/e2e/.build` (Nest necesita los metadatos de
   decoradores); el worker corre con `tsx`. No se escribe nada en `apps/`.
3. **Playwright** sirve una página de producto falsa (con el `webPixelsConfigList` de
   Shopify que lista el mismo píxel) que carga el **cargador real** de la API
   (`/storefront/loader.js`, modo directo) y el **widget compilado**. El navegador ve la
   API como `https://cod-api.e2e.test` y Playwright la reenvía a `127.0.0.1`
   (con `X-Forwarded-For` de una IP de cliente falsa). Se sirve el `fbevents.js` real
   (o un stub si no hay red) y se interceptan `www.facebook.com/tr` y las pasarelas del
   píxel: se anotan, **no se envían**. El cliente «José Pérez» toca «Comprar ahora»,
   prueba primero `809 123 4567` (el widget lo rechaza: en el plan +1 la central no
   puede empezar por 1), escribe un WhatsApp válido, elige Santo Domingo, ciudad y
   dirección, marca la casilla y pide.
4. **Comprobaciones** (líneas `PASS`/`FAIL`): confirmación y captura; sin errores de
   página ni de consola; Submission `CONFIRMED`; outbox `DONE`; `orderCreate` con
   nombre, teléfono, dirección, total y detalles; CAPI `Purchase` con
   `event_id` = submissionId = `eid` del píxel y `user_data` en SHA-256 (ph, fn, ln, ct,
   st, country, external_id) con IP, navegador y `fbp` sin cifrar; CAPI
   `InitiateCheckout` desde `/lead` con el mismo `ic-…` del píxel; `Purchase` del
   navegador **una sola vez por píxel** con `eid` y `ud[…]`; y que la API y el worker
   no salieron a ningún otro host.

## Dónde mirar

- `/tmp/codf-e2e/out/` — `report.json` (resultado), `browser.json` (todo lo del
  navegador: llamadas a la API, píxel, consola), `meta-capi.jsonl`, `shopify.jsonl`,
  `shopify-orders.json`, `blocked.jsonl`.
- `/tmp/codf-e2e/logs/` — `api.log`, `worker.log`, `postgres.log`, migraciones, `tsc`.

## Archivos

| Archivo | Qué es |
|---|---|
| `run.sh` / `stop.sh` | Arranca todo, corre la prueba y para / solo para |
| `lib/env.sh` | Puertos, rutas y datos de la tienda falsa |
| `seed.cjs` | Semilla de la tienda falsa |
| `mocks/preload.cjs` | `fetch` simulado (Shopify y Meta) y bloqueo de lo demás |
| `mocks/fixtures.cjs` | Producto, variante y precios falsos |
| `e2e.cjs` | Navegador (Playwright) y comprobaciones |
| `items.cjs` | Escenarios de ofertas y extras: el pedido lleva solo lo elegido |
| `fbevents-stub.js` | Píxel de Meta simulado para cuando no hay red |
