/**
 * E2E local del pedido COD: un cliente en una página de producto FALSA (servida
 * por Playwright) abre el formulario del widget COMPILADO (modo directo, con el
 * cargador real de la API), lo llena y pide. Después se comprueba la base, el
 * pedido creado en Shopify simulado, el CAPI de Meta (Purchase e
 * InitiateCheckout) y el píxel del navegador.
 *
 * Lo arranca run.sh (que deja api/worker/postgres/redis listos y exporta el entorno).
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const FIX = require('./mocks/fixtures.cjs');

const ROOT = path.resolve(__dirname, '../..');
const OUT = process.env.E2E_OUT;
const API_PORT = Number(process.env.E2E_API_PORT);
const SHOP = process.env.E2E_SHOP_DOMAIN;
const PIXEL = process.env.E2E_PIXEL_ID;
const EXTRA_PIXEL = '1183865280645378';
const PUBLIC_API = process.env.E2E_PUBLIC_API;
const SEED = JSON.parse(fs.readFileSync(path.join(OUT, 'seed.json'), 'utf8'));
const CACHE = path.join(__dirname, '.cache');
const SHOT = process.env.E2E_SCREENSHOT || path.join(OUT, 'e2e-confirmacion.png');

/* ── El cliente ── */
const NAME = 'José Pérez';
// «809 123 4567» NO es un número válido (en el plan de numeración +1 la central no
// puede empezar por 1): el widget y la API lo rechazan. Se prueba que el widget lo
// rechaza y luego se usa uno válido (cámbialo con E2E_PHONE).
const INVALID_PHONE = '809 123 4567';
const PHONE = process.env.E2E_PHONE || '809 223 4567';
const PROVINCE_CODE = 'DO-32';
const PROVINCE_NAME = 'Santo Domingo';
const CITY = 'Santo Domingo Este';
const ADDRESS = 'Calle Las Flores #12, Ensanche Ozama, frente al colmado';
const CLIENT_IP = '200.88.12.34'; // IP pública falsa del cliente (va en X-Forwarded-For)
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const FBP = `fb.1.${Date.now() - 86_400_000}.1234567890`;
const PAGE_URL = `https://${SHOP}/products/${FIX.PRODUCT_HANDLE}?variant=${FIX.VARIANT_ID}`;

/* ── Valores esperados (normalización de Meta hecha aquí, sin usar el código de la app) ── */
const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
const plain = (v) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const PHONE_DIGITS = `1${PHONE.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')}`;
const EXPECTED = {
  ph: sha256(PHONE_DIGITS),
  fn: sha256('jose'),
  ln: sha256('perez'),
  ct: sha256(plain(CITY)),
  st: sha256(plain(PROVINCE_NAME)),
  country: sha256('do'),
  external_id: sha256(PHONE_DIGITS),
};
const TOTAL = ((FIX.PRICE_CENTS + FIX.SHIPPING_CENTS) / 100).toFixed(2);

/* ── Resultado ── */
const results = [];
function check(ok, label, detail) {
  results.push({ ok: !!ok, label, detail });
  const tag = ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m';
  console.log(`${tag}  ${label}${detail ? ` — ${detail}` : ''}`);
}
function info(label, detail) {
  console.log(`\x1b[36mINFO\x1b[0m  ${label}${detail ? ` — ${detail}` : ''}`);
}

const readJsonl = (f) => {
  try { return fs.readFileSync(path.join(OUT, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; }
};
const writeJson = (f, v) => fs.writeFileSync(path.join(OUT, f), JSON.stringify(v, null, 2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, every = 250) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) return null;
    await sleep(every);
  }
}
const short = (s, n = 18) => (s && s.length > n ? `${s.slice(0, n)}…` : s);

/* ── Página de producto falsa ── */
function productPage() {
  // Así escribe Shopify el píxel de la app «Facebook e Instagram» (configuración como texto JSON).
  const webPixels = {
    shopId: 90000001, storefrontBaseUrl: `https://${SHOP}`,
    webPixelsConfigList: [
      { id: 'shopify-app-pixel', configuration: '{}', eventPayloadVersion: 'v1', runtimeContext: 'STRICT', type: 'APP' },
      {
        id: '201326592',
        configuration: JSON.stringify({ pixel_id: PIXEL, pixel_type: 'facebook_pixel', metaapp_system_user_token: '-' }),
        eventPayloadVersion: 'v1', runtimeContext: 'OPEN', scriptVersion: 'ca16bc87fe92b6042fbaa3acc2fbdaa6', type: 'APP', apiClientId: 2329312,
      },
    ],
  };
  const loader = `${PUBLIC_API}/storefront/loader.js?shop=${encodeURIComponent(SHOP)}&k=${encodeURIComponent(SEED.storefrontKey)}`;
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${FIX.PRODUCT_TITLE} – Demo Test</title>
<script>var Shopify = Shopify || {}; Shopify.shop = "${SHOP}"; Shopify.locale = "es"; Shopify.currency = {"active":"DOP","rate":"1.0"}; Shopify.country = "DO"; Shopify.routes = Shopify.routes || {}; Shopify.routes.root = "/";</script>
<script id="web-pixels-manager-setup">(function(){ window.__webPixelsSetup = ${JSON.stringify(webPixels)}; })();</script>
<style>
  body{margin:0;font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1a1a1a;background:#fff}
  header{padding:14px 16px;border-bottom:1px solid #eee;font-weight:700}
  main{padding:16px;max-width:560px;margin:0 auto}
  .media{aspect-ratio:1/1;border-radius:12px;background:linear-gradient(135deg,#dbe7ff,#f4f7ff);display:grid;place-items:center;color:#5a6b8c;font-weight:600}
  h1{font-size:22px;margin:16px 0 6px}
  .price{font-size:20px;font-weight:700;margin-bottom:14px}
  .qty{display:flex;gap:8px;align-items:center;margin-bottom:10px}
  .qty input{width:64px;padding:8px}
  button[name=add]{width:100%;padding:14px;border-radius:10px;border:1px solid #111;background:#fff;font-weight:600}
</style>
</head>
<body>
<header>Demo Test</header>
<main id="MainContent">
  <section id="product-information">
    <div class="media">${FIX.PRODUCT_TITLE}</div>
    <h1>${FIX.PRODUCT_TITLE}</h1>
    <div class="price">RD$1,450.00</div>
    <form method="post" action="/cart/add" id="product-form-main">
      <input type="hidden" name="id" value="${FIX.VARIANT_ID}">
      <div class="qty"><label for="Quantity">Cantidad</label><input id="Quantity" type="number" name="quantity" value="1" min="1"></div>
      <button type="submit" name="add">Agregar al carrito</button>
    </form>
    <div data-cod-product data-product-id="${FIX.PRODUCT_GID}" data-variant-id="${FIX.VARIANT_GID}" hidden></div>
  </section>
</main>
<script src="${loader}" defer></script>
</body>
</html>`;
}

const statusPage = (url) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Estado del pedido</title></head>
<body><h1>Estado del pedido (simulado)</h1><p>${url}</p></body></html>`;

/* ── Peticiones del píxel (facebook.com/tr): GET con query o POST (urlencoded / multipart) ── */
function parsePixel(req) {
  const u = new URL(req.url());
  const params = {};
  u.searchParams.forEach((v, k) => { params[k] = v; });
  const buf = req.postDataBuffer();
  if (buf && buf.length) {
    const ct = req.headers()['content-type'] || '';
    const text = buf.toString('utf8');
    const boundary = ct.match(/boundary=([^;]+)/)?.[1];
    if (boundary) {
      for (const part of text.split(`--${boundary}`)) {
        const m = part.match(/name="([^"]+)"\r?\n(?:[^\r\n]*\r?\n)*?\r?\n([\s\S]*?)\r?\n?$/);
        if (m) params[m[1]] = m[2].replace(/\r?\n$/, '');
      }
    } else {
      new URLSearchParams(text).forEach((v, k) => { params[k] = v; });
    }
  }
  return { method: req.method(), path: u.pathname, params };
}

/** Archivos de connect.facebook.net: fbevents.js (lo baja run.sh) y su configuración (se baja aquí con curl). */
function fbAsset(url) {
  const u = new URL(url);
  if (u.pathname === '/en_US/fbevents.js') {
    const real = path.join(CACHE, 'fbevents.js');
    if (process.env.E2E_FBEVENTS !== 'stub' && fs.existsSync(real) && fs.statSync(real).size > 1000) return { body: fs.readFileSync(real), real: true };
    return { body: fs.readFileSync(path.join(__dirname, 'fbevents-stub.js')), real: false };
  }
  // signals/config/<pixel>, signals/plugins/…: archivo público del CDN de Meta, sin datos del cliente.
  if (/^\/signals\//.test(u.pathname)) {
    const clean = new URL(`https://connect.facebook.net${u.pathname}`);
    if (u.searchParams.get('v')) clean.searchParams.set('v', u.searchParams.get('v'));
    if (u.searchParams.get('r')) clean.searchParams.set('r', u.searchParams.get('r'));
    const file = path.join(CACHE, `fb-${crypto.createHash('md5').update(clean.href).digest('hex')}.js`);
    if (!fs.existsSync(file)) {
      try {
        execFileSync('curl', ['-fsS', '--max-time', '20', '-o', `${file}.tmp`, clean.href], { stdio: 'pipe' });
        fs.renameSync(`${file}.tmp`, file);
      } catch { try { fs.unlinkSync(`${file}.tmp`); } catch { /* nada */ } return null; }
    }
    return { body: fs.readFileSync(file), real: true };
  }
  return null;
}

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');

async function runBrowser() {
  const rec = {
    pixel: [], api: [], blocked: [], consoleErrors: [], consoleWarnings: [], pageErrors: [], fbAssets: [],
    fbeventsReal: null, invalidPhoneError: null, submitResponse: null, confirmation: null, redirectedTo: null, fbqCalls: null,
  };
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 412, height: 860 }, deviceScaleFactor: 1, isMobile: true, hasTouch: false,
    userAgent: UA, locale: 'es-DO', timezoneId: 'America/Santo_Domingo',
  });
  await context.addCookies([{ name: '_fbp', value: FBP, domain: `.${SHOP}`, path: '/', expires: Math.floor(Date.now() / 1000) + 86400 * 90, secure: true, sameSite: 'Lax' }]);

  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = req.url();
    let u;
    try { u = new URL(url); } catch { return route.abort(); }

    // La tienda falsa.
    if (u.hostname === SHOP) {
      if (u.pathname === `/products/${FIX.PRODUCT_HANDLE}`) return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: productPage() });
      if (u.pathname === `/products/${FIX.PRODUCT_HANDLE}.js`) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: Number(FIX.PRODUCT_ID), handle: FIX.PRODUCT_HANDLE, variants: [{ id: Number(FIX.VARIANT_ID), available: true, price: FIX.PRICE_CENTS }] }) });
      }
      if (u.pathname === '/cart.js') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token: 'e2e-cart', total_price: 0, items: [] }) });
      if (/\/orders\/.+\/authenticate$/.test(u.pathname) || u.pathname === '/pages/gracias') {
        return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: statusPage(url) });
      }
      rec.blocked.push({ url, reason: 'ruta de la tienda no simulada' });
      return route.fulfill({ status: 404, body: 'Not found' });
    }

    // La API local (el navegador la ve como https://cod-api.e2e.test).
    if (url.startsWith(PUBLIC_API)) {
      const target = `http://127.0.0.1:${API_PORT}${u.pathname}${u.search}`;
      const entry = { ts: Date.now(), method: req.method(), path: u.pathname, query: Object.fromEntries(u.searchParams), body: null, status: null, response: null };
      try { entry.body = req.postData() ? JSON.parse(req.postData()) : null; } catch { entry.body = req.postData(); }
      rec.api.push(entry);
      try {
        const resp = await route.fetch({ url: target, headers: { ...req.headers(), 'x-forwarded-for': CLIENT_IP } });
        const body = await resp.body();
        entry.status = resp.status();
        if (/json/.test(resp.headers()['content-type'] || '')) { try { entry.response = JSON.parse(body.toString('utf8')); } catch { /* nada */ } }
        return route.fulfill({ response: resp, body });
      } catch (e) {
        entry.status = 0; entry.response = String(e);
        return route.abort();
      }
    }

    // Píxel de Meta: se anota y NO se manda.
    if (/(^|\.)facebook\.com$/.test(u.hostname)) {
      rec.pixel.push({ ts: Date.now(), ...parsePixel(req) });
      return route.fulfill({ status: 200, contentType: 'image/gif', body: GIF });
    }
    if (u.hostname === 'connect.facebook.net') {
      const a = fbAsset(url);
      rec.fbAssets.push({ path: u.pathname, ok: !!a, real: a?.real ?? null });
      if (u.pathname === '/en_US/fbevents.js') rec.fbeventsReal = a?.real ?? false;
      if (!a) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body: a.body });
    }
    // Imágenes del CDN de Shopify (producto): un píxel local.
    if (u.hostname === 'cdn.shopify.com') return route.fulfill({ status: 200, contentType: 'image/png', body: PNG });

    const pd = req.postDataBuffer();
    rec.blocked.push({ url, reason: 'host externo bloqueado', method: req.method(), bytes: pd?.length ?? 0, sample: pd ? pd.toString('utf8').slice(0, 1500) : null });
    return route.abort('blockedbyclient');
  });

  const page = await context.newPage();
  page.on('pageerror', (e) => rec.pageErrors.push(String(e && e.stack || e)));
  page.on('console', (m) => {
    const loc = m.location() || {};
    const item = { text: m.text(), url: loc.url || '', line: loc.lineNumber };
    if (m.type() === 'error') rec.consoleErrors.push(item);
    else if (m.type() === 'warning') rec.consoleWarnings.push(item);
  });

  const cod = (sel) => page.locator(`[data-cod-modal] ${sel}`);
  try {
    await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded' });

    // El cargador pone el botón «Comprar ahora» debajo de «Agregar al carrito».
    const trigger = page.locator('[data-cod-auto] .cod-trigger');
    await trigger.waitFor({ state: 'visible', timeout: 20000 });
    rec.shopifyPixelListed = await page.evaluate((id) => [...document.scripts].some((s) => !s.src && s.textContent.includes(`\\"pixel_id\\":\\"${id}\\",\\"pixel_type\\":\\"facebook_pixel`)), PIXEL);
    // El botón late (animación «pulse»): nunca queda «quieto» para Playwright; se toca igual que un cliente.
    await trigger.click({ force: true });
    await cod('.cod-form').waitFor({ state: 'visible', timeout: 15000 });

    // Nombre.
    await cod('#cod-fullName').click();
    await cod('#cod-fullName').pressSequentially(NAME, { delay: 35 });

    // WhatsApp inválido primero (debe rechazarse), luego el bueno.
    await cod('#cod-phone').click();
    await cod('#cod-phone').pressSequentially(INVALID_PHONE, { delay: 30 });
    await cod('#cod-fullName').click(); // blur → validación
    await sleep(150);
    rec.invalidPhoneError = (await cod('.cod-field[data-key="phone"] .cod-err').textContent())?.trim() || '';
    await cod('#cod-phone').fill('');
    await cod('#cod-phone').pressSequentially(PHONE, { delay: 30 });

    // Dirección escrita (sin GPS): provincia, ciudad y dirección.
    await cod('#cod-province').waitFor({ state: 'visible', timeout: 5000 });
    await cod('#cod-province').selectOption(PROVINCE_CODE);
    await cod('#cod-city').click();
    await cod('#cod-city').pressSequentially(CITY, { delay: 25 });
    await cod('#cod-address').click();
    await cod('#cod-address').pressSequentially(ADDRESS, { delay: 10 });
    await cod('.cod-field[data-key="confirm"] .cod-check').click();
    await sleep(1300); // deja salir el último aviso de «contacto» (espera 1 s sin escribir)

    await cod('.cod-submit').click({ force: true }); // también puede ir animado
    await cod('.cod-done').waitFor({ state: 'visible', timeout: 25000 });
    rec.confirmation = {
      title: (await cod('.cod-done h3').textContent())?.trim(),
      message: (await cod('.cod-done p').textContent().catch(() => ''))?.trim(),
    };
    await sleep(700); // termina la animación del tick
    fs.mkdirSync(path.dirname(SHOT), { recursive: true });
    await page.screenshot({ path: SHOT });
    rec.screenshot = SHOT;
    rec.fbqCalls = await page.evaluate(() => window.__e2eFbq || null).catch(() => null);

    // El píxel de compra sale al mostrar la confirmación.
    await waitFor(() => rec.pixel.some((p) => p.params.ev === 'Purchase'), 10000);
    // Luego el widget lleva a «Estado del pedido» de Shopify (o a la página de gracias).
    await page.waitForURL((url) => /\/orders\/.+\/authenticate|\/pages\/gracias/.test(String(url)), { timeout: 15000 }).catch(() => undefined);
    rec.redirectedTo = page.url();
    await sleep(1500); // por si el píxel mandara algo repetido tarde
  } catch (e) {
    rec.flowError = String(e && e.stack || e);
    try { await page.screenshot({ path: path.join(OUT, 'e2e-error.png') }); } catch { /* nada */ }
  } finally {
    rec.submitResponse = rec.api.find((a) => a.path === '/apps/cod/submit' && (a.status === 200 || a.status === 201))?.response ?? null;
    await browser.close();
  }
  writeJson('browser.json', rec);
  return rec;
}

async function main() {
  console.log(`Cliente: ${NAME} · WhatsApp ${PHONE} · ${PROVINCE_NAME} / ${CITY}`);
  const b = await runBrowser();
  const { PrismaClient } = require(path.join(ROOT, 'node_modules/@prisma/client'));
  const prisma = new PrismaClient();

  console.log('\n── Navegador ──');
  if (b.flowError) check(false, 'El cliente completó el formulario sin tropiezos', b.flowError.split('\n')[0]);
  check(b.confirmation && /pedido/i.test(b.confirmation.title || ''), 'Se muestra la confirmación del pedido', b.confirmation ? `«${b.confirmation.title}» ${b.confirmation.message ? `/ «${b.confirmation.message}»` : ''}` : 'no apareció .cod-done');
  check(b.screenshot && fs.existsSync(b.screenshot), 'Captura de la confirmación guardada', b.screenshot || '');
  check(/Revisa tu número/i.test(b.invalidPhoneError || ''), `El widget rechaza «${INVALID_PHONE}» (la central no puede empezar por 1) y dice qué escribir`, b.invalidPhoneError || 'sin aviso');
  check(b.pageErrors.length === 0, 'Sin errores de JavaScript en la página', b.pageErrors.length ? b.pageErrors.map((e) => e.split('\n')[0]).join(' | ') : '0 errores');
  // Errores que provoca el propio E2E al bloquear hosts externos (p. ej. las pasarelas del
  // píxel de Meta) o al no servir el registro de errores de fbevents: no son del widget.
  const blockedUrls = new Set(b.blocked.map((x) => x.url));
  const e2eConsole = b.consoleErrors.filter((c) => /ERR_BLOCKED_BY_CLIENT/.test(c.text) && blockedUrls.has(c.url));
  const pixelConsole = b.consoleErrors.filter((c) => !e2eConsole.includes(c) && (/connect\.facebook\.net/.test(c.url) || /\[Meta Pixel\]|fbq|facebook/i.test(c.text)));
  const otherConsole = b.consoleErrors.filter((c) => !pixelConsole.includes(c) && !e2eConsole.includes(c));
  check(otherConsole.length === 0, 'Sin errores en la consola del navegador (widget y tienda)', otherConsole.length ? otherConsole.map((c) => `${c.text} @ ${c.url}`).join(' | ') : '0 errores');
  if (e2eConsole.length) info('Errores de consola causados por el bloqueo del E2E (no del widget)', `${e2eConsole.length} × ERR_BLOCKED_BY_CLIENT`);
  if (pixelConsole.length) info('Errores del píxel de Meta en la consola', pixelConsole.map((c) => `${c.text.slice(0, 90)} @ ${c.url.slice(0, 70)}`).join(' | '));
  const pixWarn = b.consoleWarnings.filter((c) => (/Meta Pixel|facebook/i.test(c.text) || /connect\.facebook\.net/.test(c.url)) && !/currency' is invalid/.test(c.text));
  if (pixWarn.length) info('Avisos del píxel de Meta en la consola', pixWarn.map((c) => c.text.slice(0, 200)).join(' | '));
  const apiErrors = b.api.filter((a) => a.status !== 200 && a.status !== 201 && a.status !== 204);
  check(apiErrors.length === 0, 'Todas las llamadas del widget a la API respondieron bien', apiErrors.length ? apiErrors.map((a) => `${a.method} ${a.path} → ${a.status} ${JSON.stringify(a.response)}`).join(' | ') : `${b.api.length} llamadas (${[...new Set(b.api.map((a) => a.path.replace('/apps/cod', '')))].join(', ')})`);
  if (b.blocked.length) {
    const byHost = b.blocked.reduce((m, x) => { const h = new URL(x.url).host; m[h] = (m[h] || 0) + 1; return m; }, {});
    info('Peticiones del navegador bloqueadas por el E2E (nunca salieron)', Object.entries(byHost).map(([h, n]) => `${h} ×${n}`).join(' · '));
  }
  if (b.consoleWarnings.some((w) => /currency' is invalid for event 'Purchase'/.test(w.text))) {
    info('AVISO del píxel real de Meta', "«Parameter 'currency' is invalid for event 'Purchase'»: fbevents.js no tiene DOP en su lista de monedas (el evento sale igual)");
  }
  info('fbevents.js usado en el navegador', b.fbeventsReal === null ? 'no se llegó a pedir' : b.fbeventsReal ? 'el REAL de connect.facebook.net (eventos interceptados, no se envían)' : 'STUB local (sin red o E2E_FBEVENTS=stub)');
  if (b.shopifyPixelListed) info('La página lista el píxel en webPixelsConfigList de Shopify', `"pixel_id":"${PIXEL}","pixel_type":"facebook_pixel"`);

  /* ── Base de datos y worker ── */
  console.log('\n── Pedido (API → base → worker → Shopify simulado) ──');
  const submissionId = b.submitResponse?.submissionId;
  check(!!submissionId, 'La API aceptó el pedido (/submit)', submissionId ? `submissionId ${submissionId}` : 'sin respuesta de /submit');
  let sub = null;
  if (submissionId) {
    sub = await waitFor(async () => {
      const s = await prisma.submission.findUnique({ where: { id: submissionId } });
      return s && ['CONFIRMED', 'FAILED', 'HELD', 'REJECTED'].includes(s.status) ? s : null;
    }, 30000, 400) || await prisma.submission.findUnique({ where: { id: submissionId } });
  }
  check(!!sub, 'Existe la fila Submission en la base', sub ? `estado ${sub.status}, riesgo ${sub.riskScore}${sub.riskFlags.length ? ` (${sub.riskFlags.join(', ')})` : ''}` : 'no está');
  check(sub?.status === 'CONFIRMED' && !!sub?.shopifyOrderId, 'La Submission llega a CONFIRMED con su pedido de Shopify', sub ? `${sub.status} · ${sub.shopifyOrderName ?? '-'} (${sub.shopifyOrderId ?? 'sin id'})${sub.lastError ? ` · error: ${sub.lastError}` : ''}` : '');
  check(sub && (sub.totals?.totalCents === FIX.PRICE_CENTS + FIX.SHIPPING_CENTS), 'El total lo calculó el servidor (producto + envío)', sub ? `RD$${(sub.totals.totalCents / 100).toFixed(2)} (esperado RD$${TOTAL})` : '');

  // El CAPI de compra sale por el outbox después del pedido (~1,5 s).
  await waitFor(() => readJsonl('meta-capi.jsonl').some((r) => r.body?.data?.[0]?.event_name === 'Purchase'), 20000, 300);
  await sleep(2500); // por si llegara un segundo Purchase
  const outbox = submissionId ? await prisma.outboxEvent.findMany({ where: { shopId: SEED.shopId }, orderBy: { createdAt: 'asc' } }) : [];
  const ob = (t) => outbox.filter((e) => e.type === t && e.payload?.submissionId === submissionId);
  check(ob('ORDER_CREATE').length === 1 && ob('ORDER_CREATE')[0].status === 'DONE', 'Outbox ORDER_CREATE procesado (DONE)', ob('ORDER_CREATE').map((e) => `${e.status} intentos=${e.attempts}${e.lastError ? ` error=${e.lastError}` : ''}`).join(', ') || 'no hay evento');
  check(ob('CAPI').length === 1 && ob('CAPI')[0].status === 'DONE', 'Outbox CAPI procesado (DONE)', ob('CAPI').map((e) => `${e.status} intentos=${e.attempts}${e.lastError ? ` error=${e.lastError}` : ''}`).join(', ') || 'no hay evento');

  const shopify = readJsonl('shopify.jsonl');
  const creates = shopify.filter((r) => r.op === 'orderCreate');
  const okCreates = creates.filter((r) => r.response?.orderCreate?.order);
  check(okCreates.length === 1 && okCreates[0].proc === 'worker', 'El worker creó UN pedido en Shopify simulado (orderCreate)', `${okCreates.length} creado(s) · ${creates.length} llamada(s)${creates.some((c) => c.response?.orderCreate?.userErrors?.length) ? ` · userErrors: ${JSON.stringify(creates.flatMap((c) => c.response.orderCreate.userErrors))}` : ''}`);
  const order = okCreates[0]?.variables?.order;
  if (order) {
    const a = order.shippingAddress || {};
    const phoneE164 = `+${PHONE_DIGITS}`;
    check(a.firstName === 'José' && a.lastName === 'Pérez', 'Pedido: nombre y apellido del cliente', `${a.firstName} / ${a.lastName}`);
    check(order.phone === phoneE164 && a.phone === phoneE164, 'Pedido: teléfono en E.164', `order.phone=${order.phone} · shippingAddress.phone=${a.phone}`);
    // El pedido lleva su cliente (si no, sale «Sin cliente» en Shopify). Si ese teléfono
    // ya es de otro cliente (simulado con 829 555 0199), se crea igual, sin cliente.
    // Sin correo, Shopify no acepta el cliente (rechaza TODO el pedido): va sin cliente y se crea en el primer intento.
    check(!order.customer && order.phone === phoneE164 && creates.length === 1, 'Pedido sin correo: se crea al primer intento, sin cliente', `${creates.length} llamada(s) · ${JSON.stringify(order.customer ?? null)}`);
    check(a.address1 === ADDRESS && a.city === CITY && a.provinceCode === PROVINCE_NAME && a.countryCode === 'DO',
      'Pedido: dirección, ciudad, provincia y país', `${a.address1} · ${a.city} · ${a.provinceCode} · ${a.countryCode}`);
    const li = order.lineItems || [];
    check(li.length === 1 && li[0].variantId === FIX.VARIANT_GID && li[0].quantity === 1 && li[0].requiresShipping === true, 'Pedido: la variante y la cantidad', JSON.stringify(li));
    const tx = order.transactions?.[0];
    check(order.currency === 'DOP' && tx?.status === 'PENDING' && tx?.amountSet?.shopMoney?.amount === TOTAL && order.shippingLines?.[0]?.priceSet?.shopMoney?.amount === (FIX.SHIPPING_CENTS / 100).toFixed(2),
      'Pedido: contra entrega pendiente por el total, con envío', `${order.currency} · ${tx?.gateway} ${tx?.status} ${tx?.amountSet?.shopMoney?.amount} · envío ${order.shippingLines?.[0]?.priceSet?.shopMoney?.amount}`);
    const attrs = Object.fromEntries((order.customAttributes || []).map((x) => [x.key, x.value]));
    check(attrs['Nombre completo'] === NAME && attrs.WhatsApp === PHONE && attrs.Provincia === PROVINCE_NAME && attrs['Ciudad / municipio'] === CITY,
      'Pedido: «Detalles adicionales» con lo que llenó el cliente', Object.entries(attrs).map(([k, v]) => `${k}=${v}`).join(' · '));
    check((order.tags || []).includes('COD') && okCreates[0].variables?.options?.sendReceipt === false, 'Pedido: etiqueta COD y sin correo de recibo', `tags=${JSON.stringify(order.tags)} sendReceipt=${okCreates[0].variables?.options?.sendReceipt}`);
  }
  const unmocked = shopify.filter((r) => /UNMOCKED|auth|unknown-shop/.test(r.op));
  check(unmocked.length === 0, 'Todas las llamadas a Shopify estaban simuladas y con el token correcto', unmocked.length ? JSON.stringify(unmocked) : Object.entries(shopify.reduce((m, r) => ({ ...m, [`${r.proc}:${r.op}`]: (m[`${r.proc}:${r.op}`] || 0) + 1 }), {})).map(([k, v]) => `${k}×${v}`).join(', '));
  check(b.redirectedTo && /\/orders\/.+\/authenticate/.test(b.redirectedTo), 'El cliente termina en «Estado del pedido» de Shopify (/order-status)', b.redirectedTo || 'no redirigió');
  const lead = submissionId ? await prisma.lead.findFirst({ where: { shopId: SEED.shopId } }) : null;
  check(lead && lead.submittedAt, 'El contacto (pedido abandonado) quedó guardado y marcado como enviado', lead ? `submittedAt=${lead.submittedAt?.toISOString() ?? 'null'}` : 'sin Lead');

  /* ── Meta: CAPI del servidor ── */
  console.log('\n── Meta Conversions API (servidor) ──');
  const capi = readJsonl('meta-capi.jsonl');
  const events = capi.flatMap((r) => (r.body?.data || []).map((d) => ({ ...d, _r: r })));
  const purchases = events.filter((e) => e.event_name === 'Purchase');
  const ics = events.filter((e) => e.event_name === 'InitiateCheckout');
  const browserPurchases = b.pixel.filter((p) => p.params.ev === 'Purchase');
  const browserIcs = b.pixel.filter((p) => p.params.ev === 'InitiateCheckout');
  const hashOk = (ud, keys) => keys.filter((k) => !(Array.isArray(ud?.[k]) && ud[k].length === 1 && ud[k][0] === EXPECTED[k]));

  const capiPer = purchases.reduce((m, e) => ({ ...m, [e._r.pixelId]: (m[e._r.pixelId] || 0) + 1 }), {});
  check(purchases.length === 2 && capiPer[PIXEL] === 1 && capiPer[EXTRA_PIXEL] === 1, 'CAPI Purchase enviado UNA vez a cada píxel (el principal y el otro)', JSON.stringify(capiPer));
  const PX = purchases.find((e) => e._r.pixelId === EXTRA_PIXEL);
  check(!!PX && PX._r.accessToken === 'FAKE_TOKEN_2' && PX.event_id === submissionId, 'CAPI Purchase al otro píxel: con su token y el mismo event_id', PX ? `token=${PX._r.accessToken} event_id=${PX.event_id}` : 'no salió');
  if (PX) {
    const ux = PX.user_data || {};
    check(['ph', 'fn', 'ln', 'ct'].every((k) => Array.isArray(ux[k]) && ux[k][0] === EXPECTED[k]) && ux.fbp === FBP, 'CAPI Purchase al otro píxel: teléfono, nombre, ciudad y fbp', `ph=${!!ux.ph} fn=${!!ux.fn} ct=${!!ux.ct} fbp=${ux.fbp}`);
  }
  const leaked = JSON.stringify(b.api.map((a) => a.response)).includes('FAKE_TOKEN_2');
  check(!leaked, 'El token del otro píxel nunca llega al navegador', leaked ? 'APARECIÓ en una respuesta de la API' : 'no aparece');
  const P = purchases.find((e) => e._r.pixelId === PIXEL);
  if (P) {
    const r = P._r;
    check(r.proc === 'worker' && r.pixelId === PIXEL && r.accessToken === 'FAKE_TOKEN' && r.apiVersion === 'v21.0', 'CAPI Purchase: píxel, token y versión', `${r.proc} → /${r.apiVersion}/${r.pixelId}/events token=${r.accessToken}`);
    check(P.event_id === submissionId && browserPurchases[0]?.params.eid === submissionId, 'CAPI Purchase: event_id = eventID del píxel del navegador = submissionId', `servidor=${P.event_id} · navegador=${browserPurchases[0]?.params.eid ?? '—'}`);
    check(browserPurchases.length >= 1 && browserPurchases.every((bp) => bp.params.eid === P.event_id), 'Píxel del navegador: la compra lleva el mismo eventID en cada píxel', `${browserPurchases.length} compra(s) del navegador`);
    check(Math.abs(P.event_time - Math.floor(Date.now() / 1000)) < 600, 'CAPI Purchase: event_time = hora del pedido', `event_time=${P.event_time}`);
    const bad = hashOk(P.user_data, ['ph', 'fn', 'ln', 'ct', 'st', 'country', 'external_id']);
    check(bad.length === 0, 'CAPI Purchase: user_data ph, fn, ln, ct, st, country, external_id en SHA-256',
      bad.length ? `no coinciden: ${bad.map((k) => `${k}=${JSON.stringify(P.user_data?.[k])} (esperado sha256 de ${({ ph: PHONE_DIGITS, external_id: PHONE_DIGITS, fn: 'jose', ln: 'perez', ct: plain(CITY), st: plain(PROVINCE_NAME), country: 'do' })[k]})`).join(' · ')}`
        : `ph=sha256('${PHONE_DIGITS}') fn=sha256('jose') ln=sha256('perez') ct=sha256('${plain(CITY)}') st=sha256('${plain(PROVINCE_NAME)}') country=sha256('do')`);
    const u = P.user_data || {};
    check(u.client_ip_address === CLIENT_IP && u.client_user_agent === UA && u.fbp === FBP, 'CAPI Purchase: client_ip_address, client_user_agent y fbp sin cifrar',
      `ip=${u.client_ip_address} · ua=${short(u.client_user_agent, 30)} · fbp=${u.fbp}`);
    check(P.action_source === 'website' && P.custom_data?.currency === 'DOP' && P.custom_data?.value === TOTAL && r.body?.test_event_code === 'TEST_E2E' && P.event_source_url === PAGE_URL,
      'CAPI Purchase: valor, moneda, página y test_event_code', `${P.custom_data?.value} ${P.custom_data?.currency} · ${P.action_source} · test=${r.body?.test_event_code} · ${P.event_source_url}`);
  }

  check(ics.length === 1, 'CAPI InitiateCheckout (desde /lead) enviado UNA vez', `${ics.length} evento(s)`);
  const I = ics[0];
  if (I) {
    check(I._r.proc === 'api' && I._r.pixelId === PIXEL && I._r.accessToken === 'FAKE_TOKEN', 'CAPI InitiateCheckout: lo manda la API al píxel con el token', `${I._r.proc} → ${I._r.pixelId}`);
    check(/^ic-/.test(I.event_id || '') && browserIcs.length > 0 && browserIcs[0].params.eid === I.event_id, 'CAPI InitiateCheckout: event_id = eventID del InitiateCheckout del navegador (ic-…)', `servidor=${I.event_id} · navegador=${browserIcs[0]?.params.eid ?? '—'}`);
    const bad = hashOk(I.user_data, ['ph', 'fn', 'ln', 'external_id']);
    check(bad.length === 0, 'CAPI InitiateCheckout: user_data ph, fn, ln, external_id en SHA-256', bad.length ? `no coinciden: ${bad.map((k) => `${k}=${JSON.stringify(I.user_data?.[k])}`).join(' · ')}` : 'ph, fn, ln, external_id correctos');
    const u = I.user_data || {};
    check(u.client_ip_address === CLIENT_IP && u.client_user_agent === UA && u.fbp === FBP, 'CAPI InitiateCheckout: IP, navegador y fbp sin cifrar', `ip=${u.client_ip_address} · fbp=${u.fbp}`);
  }

  /* ── Meta: píxel del navegador ── */
  console.log('\n── Píxel de Meta (navegador, facebook.com/tr interceptado) ──');
  const perPixel = browserPurchases.reduce((m, p) => ({ ...m, [p.params.id]: (m[p.params.id] || 0) + 1 }), {});
  check(browserPurchases.length >= 1 && Object.values(perPixel).every((n) => n === 1) && perPixel[PIXEL] === 1 && perPixel[EXTRA_PIXEL] === 1,
    'Purchase del navegador enviado UNA vez por píxel (aunque Shopify también liste el píxel)', JSON.stringify(perPixel));
  const BP = browserPurchases[0];
  if (BP) {
    check(BP.params.eid === submissionId, 'Purchase del navegador lleva eid = submissionId', BP.params.eid);
    const keys = ['ph', 'fn', 'ln', 'ct', 'st', 'country', 'external_id'];
    const missing = keys.filter((k) => !BP.params[`ud[${k}]`]);
    const wrong = keys.filter((k) => BP.params[`ud[${k}]`] && BP.params[`ud[${k}]`] !== EXPECTED[k]);
    check(missing.length === 0 && wrong.length === 0, 'Purchase del navegador lleva ud[ph], ud[fn], ud[ln], ud[ct], ud[st], ud[country], ud[external_id] (correctos)',
      missing.length || wrong.length ? `faltan: ${missing.join(', ') || '—'} · distintos: ${wrong.join(', ') || '—'} · ud enviados: ${Object.keys(BP.params).filter((k) => k.startsWith('ud[')).join(', ') || 'ninguno'}` : 'los 7 coinciden con el servidor');
    check(BP.params['cd[value]'] && Number(BP.params['cd[value]']) === Number(TOTAL) && BP.params['cd[currency]'] === 'DOP', 'Purchase del navegador: valor y moneda', `${BP.params['cd[value]']} ${BP.params['cd[currency]']}`);
  }
  const icPer = browserIcs.reduce((m, p) => ({ ...m, [p.params.id]: (m[p.params.id] || 0) + 1 }), {});
  check(browserIcs.length >= 1 && icPer[PIXEL] === 1 && /^ic-/.test(browserIcs[0].params.eid || ''), 'InitiateCheckout del navegador UNA vez, con eid ic-…', `${JSON.stringify(icPer)} eid=${browserIcs[0]?.params.eid ?? '—'}`);
  const subPixel = b.submitResponse?.purchasePixel;
  const respBad = subPixel ? ['ph', 'fn', 'ln', 'ct', 'st', 'country', 'external_id'].filter((k) => subPixel.userData?.[k] !== EXPECTED[k]) : ['(sin purchasePixel)'];
  check(respBad.length === 0 && subPixel?.eventId === submissionId, 'Respuesta de /submit: purchasePixel con eventId y userData iguales a los del servidor', respBad.length ? `distintos: ${respBad.join(', ')}` : `eventId=${subPixel.eventId}`);
  const otherPixelEvents = b.pixel.filter((p) => !['Purchase', 'InitiateCheckout'].includes(p.params.ev));
  if (otherPixelEvents.length) info('Otros envíos del píxel interceptados', otherPixelEvents.map((p) => `${p.params.ev || p.path}(${p.params.id || ''})`).join(', '));

  /* ── Aislamiento ── */
  console.log('\n── Aislamiento ──');
  const blocked = readJsonl('blocked.jsonl');
  check(blocked.length === 0, 'La API y el worker no intentaron salir a ningún otro host', blocked.length ? blocked.map((x) => `${x.proc}: ${x.url || x.host}`).join(' | ') : 'solo Shopify y Meta (simulados)');
  const preloads = readJsonl('preload.jsonl').map((r) => r.proc);
  check(preloads.includes('api') && preloads.includes('worker'), 'El fetch simulado estaba activo en la API y en el worker', preloads.join(', '));

  await prisma.$disconnect();
  writeJson('report.json', { results, expected: EXPECTED, submissionId });
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${failed.length ? '\x1b[31m' : '\x1b[32m'}${results.length - failed.length}/${results.length} comprobaciones OK${failed.length ? ` · ${failed.length} FALLARON` : ''}\x1b[0m`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
