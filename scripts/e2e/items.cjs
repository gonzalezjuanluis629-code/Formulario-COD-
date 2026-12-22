/**
 * E2E «lo que lleva el pedido»: el pedido que llega a Shopify debe tener
 * EXACTAMENTE lo que el cliente eligió en el formulario (cantidad de la oferta
 * y extras), ni más ni menos, aunque cambie la provincia, cierre y vuelva a
 * abrir la ventana o cambie de oferta.
 *
 * Cada escenario siembra sus ofertas y extras, abre la página falsa del
 * producto en un navegador limpio, hace lo que haría un cliente y pide.
 * Después se compara el `orderCreate` (Shopify simulado) con lo esperado.
 *
 * Lo arranca run.sh:  E2E_TEST=items bash scripts/e2e/run.sh
 * Solo algunos:       E2E_ONLY=S1,S3 E2E_TEST=items bash scripts/e2e/run.sh
 */
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const FIX = require('./mocks/fixtures.cjs');

const ROOT = path.resolve(__dirname, '../..');
const OUT = process.env.E2E_OUT;
const API_PORT = Number(process.env.E2E_API_PORT);
const SHOP = process.env.E2E_SHOP_DOMAIN;
const PUBLIC_API = process.env.E2E_PUBLIC_API;
const SEED = JSON.parse(fs.readFileSync(path.join(OUT, 'seed.json'), 'utf8'));
const ONLY = (process.env.E2E_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
const { PrismaClient } = require(path.join(ROOT, 'node_modules/@prisma/client'));
const prisma = new PrismaClient();

const V = Object.keys(FIX.EXTRA_VARIANTS);
const BUMP_VARIANT = V[0];   // Garantía extendida RD$300
const UP_VARIANT = V[1];     // Pack premium RD$900
const DOWN_VARIANT = V[2];   // Pack básico RD$500
const C_VARIANT = V[3];      // Funda RD$200 (no se ofrece en Santo Domingo)
const B2_VARIANT = V[4];     // Llavero RD$150

const SD = 'DO-32';   // Santo Domingo
const STI = 'DO-25';  // Santiago

/* ── Resultado ── */
const results = [];
function check(ok, label, detail) {
  results.push({ ok: !!ok, label, detail });
  console.log(`${ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m'}  ${label}${detail ? ` — ${detail}` : ''}`);
}
function info(label, detail) { console.log(`\x1b[36mINFO\x1b[0m  ${label}${detail ? ` — ${detail}` : ''}`); }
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

/* ── Página de producto falsa (con su selector de cantidad) ── */
function productPage(opts = {}) {
  const loader = `${PUBLIC_API}/storefront/loader.js?shop=${encodeURIComponent(SHOP)}&k=${encodeURIComponent(SEED.storefrontKey)}`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${FIX.PRODUCT_TITLE}</title>
<script>var Shopify = Shopify || {}; Shopify.shop = "${SHOP}"; Shopify.routes = { root: "/" };</script>
<style>body{margin:0;font:16px system-ui}main{padding:16px;max-width:560px;margin:0 auto}button[name=add]{width:100%;padding:14px}</style>
</head><body><main id="MainContent"><section id="product-information">
<h1>${FIX.PRODUCT_TITLE}</h1><div class="price">RD$1,450.00</div>
<form method="post" action="/cart/add" id="product-form-main">
  <input type="hidden" name="id" value="${FIX.VARIANT_ID}">
  ${opts.offerBox ? `<fieldset data-pd-offers><legend>Elige tu oferta</legend>
    ${[1, 2, 3].map((q) => `<label><input type="radio" name="pd-offer" value="${q}"${q === opts.offerBox ? ' checked' : ''}> ${q} unidad${q > 1 ? 'es' : ''} · RD$${[1450, 2600, 3600][q - 1]}</label>`).join('<br>')}
  </fieldset><input type="hidden" name="quantity" value="${opts.offerBox}">` : `<label for="Quantity">Cantidad</label><input id="Quantity" type="number" name="quantity" value="1" min="1">`}
  <button type="submit" name="add">Agregar al carrito</button>
</form>
<div data-cod-product data-product-id="${FIX.PRODUCT_GID}" data-variant-id="${FIX.VARIANT_GID}" hidden></div>
</section></main><script src="${loader}" defer></script></body></html>`;
}

/* ── Semilla de cada escenario: ofertas por cantidad y extras ── */
const ALL = { mode: 'all', codes: [] };
async function seedScenario({ offers = [], addons = [] }) {
  await prisma.offer.deleteMany({ where: { shopId: SEED.shopId } });
  const ids = {};
  let prio = 100;
  for (const o of offers) {
    const row = await prisma.offer.create({
      data: {
        shopId: SEED.shopId, name: o.title ?? `${o.minQty} unidades`, type: 'QUANTITY', priority: prio--,
        payload: { minQty: o.minQty, bundlePriceCents: o.bundlePriceCents ?? null, preselected: !!o.preselected, provinces: o.provinces ?? ALL, title: o.title ?? '', badge: o.badge ?? '', subtitle: o.subtitle ?? '', ...(o.style ? { style: o.style } : {}), ...(o.productIds ? { productIds: o.productIds } : {}), ...(o.layout ? { layout: o.layout } : {}) },
      },
    });
    ids[o.key] = row.id;
  }
  for (const a of addons) {
    const row = await prisma.offer.create({
      data: {
        shopId: SEED.shopId, name: a.title, type: a.kind, priority: prio--,
        payload: {
          kind: a.kind, variantId: a.variantId, title: a.title, priceCents: a.priceCents, qty: 1,
          minCartCents: a.minCartCents ?? 0, replacesId: a.replaces ? ids[a.replaces] : null, provinces: a.provinces ?? ALL,
          ...(a.days ? { days: a.days } : {}),
          ...(a.style ? { style: a.style } : {}),
          ...(a.productIds ? { productIds: a.productIds } : {}),
        },
      },
    });
    ids[a.key] = row.id;
  }
  return ids;
}

/* ── El cliente ── */
let phoneSeq = 0;
function nextPhone() { phoneSeq += 1; return `809 55${String(phoneSeq).padStart(1, '0')} ${String(1000 + phoneSeq * 37).slice(-4)}`; }

async function newPage(browser, rec, pageOpts = {}) {
  const context = await browser.newContext({ viewport: { width: Number(process.env.E2E_VW || 412), height: 860 }, isMobile: true, locale: 'es-DO' });
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = req.url();
    let u;
    try { u = new URL(url); } catch { return route.abort(); }
    if (u.hostname === SHOP) {
      if (u.pathname === `/products/${FIX.PRODUCT_HANDLE}`) return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: productPage(pageOpts) });
      if (u.pathname === '/cart.js') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token: 'e2e-cart', total_price: 0, items: [] }) });
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>ok</title>' });
    }
    if (url.startsWith(PUBLIC_API)) {
      const target = `http://127.0.0.1:${API_PORT}${u.pathname}${u.search}`;
      const entry = { method: req.method(), path: u.pathname.replace('/apps/cod', ''), body: null, status: null, response: null };
      try { entry.body = req.postData() ? JSON.parse(req.postData()) : null; } catch { entry.body = req.postData(); }
      rec.api.push(entry);
      try {
        const resp = await route.fetch({ url: target, headers: { ...req.headers(), 'x-forwarded-for': '200.88.12.34' } });
        const body = await resp.body();
        entry.status = resp.status();
        if (/json/.test(resp.headers()['content-type'] || '')) { try { entry.response = JSON.parse(body.toString('utf8')); } catch { /* nada */ } }
        return route.fulfill({ response: resp, body });
      } catch (e) { entry.status = 0; return route.abort(); }
    }
    if (/(^|\.)facebook\.(com|net)$/.test(u.hostname)) return route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
    return route.abort('blockedbyclient');
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => rec.pageErrors.push(String(e)));
  return { context, page };
}

/** Lo que el cliente ve en el formulario ahora: tarjeta marcada y extras marcados. */
async function uiState(page) {
  return page.evaluate(() => {
    const host = document.querySelector('[data-cod-modal]');
    const r = host?.shadowRoot;
    if (!r) return null;
    const cards = [...r.querySelectorAll('.cod-offer')].map((b) => ({ qty: Number(b.dataset.qty), on: b.getAttribute('aria-checked') === 'true' }));
    const addons = [...r.querySelectorAll('[data-addon-id]')].map((el) => ({
      title: el.querySelector('.cod-bump-title')?.textContent?.trim(),
      on: el.classList.contains('cod-upsell-on') || !!el.querySelector('input[type=checkbox]')?.checked,
    }));
    const price = r.querySelector('.cod-submit-price');
    return { cards, checkedQty: cards.find((c) => c.on)?.qty ?? null, addons, price: price && !price.hidden ? price.textContent : null };
  });
}

async function openForm(page) {
  const trigger = page.locator('[data-cod-auto] .cod-trigger');
  await trigger.waitFor({ state: 'visible', timeout: 20000 });
  await trigger.click({ force: true });
  await page.locator('[data-cod-modal] .cod-form').waitFor({ state: 'visible', timeout: 15000 });
  await sleep(400); // extras (se cargan aparte) y primera cotización
}

const cod = (page, sel) => page.locator(`[data-cod-modal] ${sel}`);
async function fillContact(page, phone) {
  await cod(page, '#cod-fullName').fill('Ana Gómez');
  await cod(page, '#cod-phone').pressSequentially(phone, { delay: 10 });
}
async function chooseProvince(page, code) {
  await cod(page, '#cod-province').waitFor({ state: 'visible', timeout: 5000 });
  await cod(page, '#cod-province').selectOption(code);
  await sleep(700); // repinta ofertas/extras (rAF + carga del módulo de extras) y recotiza
}
async function fillAddressAndSubmit(page, rec) {
  await cod(page, '#cod-city').fill('Ciudad E2E');
  await cod(page, '#cod-address').fill('Calle Primera #1, sector Centro');
  await cod(page, '.cod-field[data-key="confirm"] .cod-check').click();
  await sleep(700); // última cotización
  rec.beforeSubmit = await uiState(page);
  const lastQuote = [...rec.api].reverse().find((a) => a.path === '/quote' && a.status && a.status < 300);
  rec.lastQuote = lastQuote ? { body: lastQuote.body, totalCents: lastQuote.response?.totalCents ?? null } : null;
  await cod(page, '.cod-submit').click({ force: true });
  await cod(page, '.cod-done').waitFor({ state: 'visible', timeout: 25000 });
  const submit = rec.api.find((a) => a.path === '/submit' && a.status && a.status < 300);
  rec.submitBody = submit?.body ?? null;
  rec.submissionId = submit?.response?.submissionId ?? null;
}

const clickCard = (page, qty) => cod(page, `.cod-offer[data-qty="${qty}"]`).click({ force: true });
const addonEl = (page, title) => cod(page, `[data-addon-id]:has(.cod-bump-title:text-is("${title}"))`);

/** El pedido que creó el worker en Shopify simulado para esta Submission. */
async function orderOf(submissionId) {
  const sub = await waitFor(async () => {
    const s = await prisma.submission.findUnique({ where: { id: submissionId } });
    return s && s.shopifyOrderId ? s : null;
  }, 30000, 300);
  if (!sub) return { sub: await prisma.submission.findUnique({ where: { id: submissionId } }), order: null };
  const orders = JSON.parse(fs.readFileSync(path.join(OUT, 'shopify-orders.json'), 'utf8'));
  const o = orders.find((x) => x.id === sub.shopifyOrderId);
  return { sub, order: o?.input?.order ?? null };
}

const NAME = (v) => (v === FIX.VARIANT_GID ? FIX.PRODUCT_TITLE : FIX.EXTRA_VARIANTS[v]?.title ?? v);
const fmtLines = (lines) => lines.map((l) => `${NAME(l.variantId)}×${l.quantity}`).sort().join(' + ') || '(nada)';

/**
 * Corre un escenario: siembra, navega, pide y compara el pedido con lo esperado.
 * `expect`: líneas exactas { variantId: cantidad } del pedido en Shopify.
 */
async function scenario(browser, id, title, opts) {
  if (ONLY.length && !ONLY.includes(id)) return;
  console.log(`\n── ${id}: ${title} ──`);
  const ids = await seedScenario(opts.seed);
  const rec = { api: [], pageErrors: [], notes: {} };
  const { context, page } = await newPage(browser, rec, opts.page);
  try {
    await page.goto(`https://${SHOP}/products/${FIX.PRODUCT_HANDLE}?variant=${FIX.VARIANT_ID}`, { waitUntil: 'domcontentloaded' });
    await opts.steps({ page, rec, ids, phone: nextPhone() });
  } catch (e) {
    rec.flowError = String(e && e.stack || e);
    try { await page.screenshot({ path: path.join(OUT, `items-${id}-error.png`) }); } catch { /* nada */ }
  }
  await context.close();
  if (rec.flowError) { check(false, `${id}: el cliente completó el flujo`, rec.flowError.split('\n')[0]); return; }
  for (const [k, v] of Object.entries(rec.notes)) info(`${id}: ${k}`, typeof v === 'string' ? v : JSON.stringify(v));
  if (opts.ui) opts.ui(rec);

  const { sub, order } = rec.submissionId ? await orderOf(rec.submissionId) : { sub: null, order: null };
  if (!order) { check(false, `${id}: pedido creado en Shopify`, sub ? `${sub.status} ${sub.lastError ?? ''}` : 'sin submission'); return; }
  const got = (order.lineItems || []).map((l) => ({ variantId: l.variantId, quantity: l.quantity }));
  const want = Object.entries(opts.expect).map(([variantId, quantity]) => ({ variantId, quantity }));
  const same = fmtLines(got) === fmtLines(want) && got.length === want.length;
  check(same, `${id}: el pedido en Shopify lleva EXACTAMENTE lo elegido`, `pedido: ${fmtLines(got)} · esperado: ${fmtLines(want)} · /submit qty=${rec.submitBody?.qty} extras=${JSON.stringify((rec.submitBody?.acceptedAddons || []).map((a) => NAME(a.variantId)))}`);
  // El total que vio el cliente en el botón (última cotización) es el que se cobra.
  if (rec.lastQuote?.totalCents != null) {
    check(rec.lastQuote.totalCents === sub.totals.totalCents, `${id}: el total del botón es el que se cobra`,
      `botón (última /quote) RD$${rec.lastQuote.totalCents / 100} · cobrado RD$${sub.totals.totalCents / 100}`);
  }
  // Y lo que DE VERDAD decía el botón en la pantalla (no solo la última respuesta):
  // nunca el precio de otra tarjeta.
  const shown = rec.beforeSubmit?.price ? rec.beforeSubmit.price.replace(/[^0-9]/g, '') : '';
  if (shown) {
    const t = sub.totals.totalCents;
    const want = t % 100 === 0 ? String(t / 100) : String(t);
    check(shown === want, `${id}: el precio que se veía en el botón es el que se cobra`, `en pantalla «${rec.beforeSubmit.price.trim()}» · cobrado RD$${t / 100}`);
  }
  if (rec.pageErrors.length) check(false, `${id}: sin errores de JavaScript`, rec.pageErrors.join(' | '));
}

async function main() {
  // Diseño con el total en el botón «Finalizar pedido» (así se ve qué cotiza el formulario).
  await prisma.theme.create({ data: { shopId: SEED.shopId, name: 'E2E', isDefault: true, tokens: { submit: { priceDisplay: 'total' } } } });

  const browser = await chromium.launch();
  const P = FIX.VARIANT_GID;
  // Extra «Funda» que no se ofrece en Santo Domingo: al elegir la provincia, el
  // formulario repinta ofertas y extras (como en una tienda con reglas por provincia).
  const funda = { key: 'C', kind: 'ORDER_BUMP', variantId: C_VARIANT, title: 'Funda', priceCents: 20000, provinces: { mode: 'except', codes: [SD] } };

  await scenario(browser, 'S0', 'control: quita la oferta marcada de inicio y cambia de provincia', {
    seed: { offers: [{ key: 'o2', minQty: 2, bundlePriceCents: 260000 }, { key: 'o3', minQty: 3, bundlePriceCents: 360000, preselected: true }], addons: [funda] },
    steps: async ({ page, rec, phone }) => {
      await openForm(page);
      rec.notes['al abrir'] = (await uiState(page)).checkedQty;
      await clickCard(page, 1);
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      rec.notes['tras elegir provincia'] = (await uiState(page)).checkedQty;
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => check(rec.beforeSubmit?.checkedQty === 1, 'S0: la tarjeta «1 unidad» sigue marcada', `marcada: ${rec.beforeSubmit?.checkedQty}`),
    expect: { [P]: 1 },
  });

  await scenario(browser, 'S1', 'ofertas solo en algunas provincias: aparecen al elegir la provincia', {
    seed: { offers: [
      { key: 'o2', minQty: 2, bundlePriceCents: 260000, provinces: { mode: 'only', codes: [SD, STI] } },
      { key: 'o3', minQty: 3, bundlePriceCents: 360000, preselected: true, provinces: { mode: 'only', codes: [SD, STI] } },
    ] },
    steps: async ({ page, rec, phone }) => {
      await openForm(page);
      rec.notes['tarjetas al abrir'] = (await uiState(page)).cards.length;
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      rec.notes['tras elegir provincia (sin tocar tarjetas)'] = await uiState(page);
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => check(rec.beforeSubmit?.checkedQty === 1, 'S1: elegir la provincia no le cambia la cantidad (sigue en 1)', `marcada: ${rec.beforeSubmit?.checkedQty}`),
    expect: { [P]: 1 },
  });

  await scenario(browser, 'S2', 'la oferta elegida no existe en la provincia nueva', {
    seed: { offers: [
      { key: 'o2', minQty: 2, bundlePriceCents: 260000, provinces: { mode: 'except', codes: [STI] } },
      { key: 'o3', minQty: 3, bundlePriceCents: 360000, preselected: true },
    ] },
    steps: async ({ page, rec, phone }) => {
      await openForm(page);
      rec.notes['al abrir'] = (await uiState(page)).checkedQty;
      await clickCard(page, 2);
      await fillContact(page, phone);
      await chooseProvince(page, STI);
      rec.notes['tras elegir Santiago'] = await uiState(page);
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => check(rec.beforeSubmit?.checkedQty !== 3, 'S2: no vuelve sola la oferta de 3 que el cliente quitó', `marcada: ${rec.beforeSubmit?.checkedQty}`),
    expect: { [P]: 1 },
  });

  await scenario(browser, 'S3', 'cantidad de la página: el cliente elige 1 en el formulario, cierra y vuelve a abrir', {
    seed: { offers: [{ key: 'o2', minQty: 2, bundlePriceCents: 260000 }] },
    steps: async ({ page, rec, phone }) => {
      await page.locator('#Quantity').waitFor();
      await page.locator('#Quantity').fill('2'); // la página tenía 2 (el cliente la tocó antes)
      await openForm(page);
      rec.notes['al abrir'] = (await uiState(page)).checkedQty;
      await clickCard(page, 1);
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      // Cierra la ventana (X) y la vuelve a abrir.
      await cod(page, '.cod-modal-close').click();
      await sleep(500);
      await page.locator('[data-cod-auto] .cod-trigger').click({ force: true });
      await cod(page, '.cod-form').waitFor({ state: 'visible', timeout: 10000 });
      await sleep(400);
      rec.notes['al volver a abrir'] = (await uiState(page)).checkedQty;
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => check(rec.beforeSubmit?.checkedQty === 1, 'S3: al volver a abrir sigue «1 unidad» (lo que eligió)', `marcada: ${rec.beforeSubmit?.checkedQty}`),
    expect: { [P]: 1 },
  });

  await scenario(browser, 'S4', 'extra con mínimo de compra: lo marca con 3 unidades, baja a 1 y elige provincia', {
    seed: {
      offers: [{ key: 'o2', minQty: 2, bundlePriceCents: 260000 }, { key: 'o3', minQty: 3, bundlePriceCents: 360000, preselected: true }],
      addons: [{ key: 'B', kind: 'ORDER_BUMP', variantId: BUMP_VARIANT, title: 'Garantía extendida', priceCents: 30000, minCartCents: 2 * FIX.PRICE_CENTS }, funda],
    },
    steps: async ({ page, rec, phone }) => {
      await openForm(page);
      await addonEl(page, 'Garantía extendida').locator('.cod-bump-box').click();
      await clickCard(page, 1);
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      rec.notes['tras elegir provincia'] = await uiState(page);
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => {
      const shown = (rec.beforeSubmit?.addons || []).some((a) => a.title === 'Garantía extendida');
      const inBody = (rec.submitBody?.acceptedAddons || []).some((a) => a.variantId === BUMP_VARIANT);
      check(shown || !inBody, 'S4: no se manda un extra que ya no se ve en el formulario', `se ve: ${shown} · va en /submit: ${inBody}`);
    },
    // El extra dejó de ofrecerse (1 unidad < mínimo) y ya no se ve: no entra.
    expect: { [P]: 1 },
  });

  // Extra MARCADO: se tiene que notar (borde verde, fondo verde y «Agregado a tu pedido · +RD$300»).
  await scenario(browser, 'S4b', 'extra marcado se ve claro', {
    seed: { addons: [{ key: 'B', kind: 'ORDER_BUMP', variantId: BUMP_VARIANT, title: 'Garantía extendida', priceCents: 30000, style: { border: 'dashed', borderColor: '#1f2937', bg: '#ffffff', animation: 'none', animationSpeed: 'normal', badgeText: '', badgeColor: '', badgeSide: 'right', badgeTimer: 0 } }] },
    steps: async ({ page, rec, phone }) => {
      const look = () => page.evaluate(() => {
        const el = document.querySelector('[data-cod-modal]')?.shadowRoot?.querySelector('[data-addon-id]');
        const note = el?.querySelector('.cod-added');
        const cs = el ? getComputedStyle(el) : null;
        return { on: el?.classList.contains('cod-bump-on'), nota: note && getComputedStyle(note).display !== 'none' ? note.textContent.trim() : null,
          borde: cs ? `${cs.borderTopStyle} ${cs.borderTopColor}` : null, fondo: cs?.backgroundColor ?? null };
      });
      await openForm(page);
      rec.notes.antes = await look();
      await addonEl(page, 'Garantía extendida').locator('.cod-bump-box').click();
      rec.notes.marcado = await look();
      await sleep(600);
      rec.notes.resumen = await page.evaluate(() => {
        const r = document.querySelector('[data-cod-modal]')?.shadowRoot;
        const rows = [...(r?.querySelectorAll('.cod-summary .cod-sum-row') ?? [])].map((x) => x.textContent.replace(/\s+/g, ' ').trim());
        const box = r?.querySelector('.cod-summary');
        return { visible: !!box && !box.hidden, rows, alto: Math.round(box?.getBoundingClientRect().height ?? 0), boton: r?.querySelector('.cod-submit-price')?.textContent?.replace(/[^0-9]/g, '') ?? null };
      });
      if (process.env.E2E_SCREENSHOT_DIR) await cod(page, '.cod-summary').screenshot({ path: path.join(process.env.E2E_SCREENSHOT_DIR, 'resumen.png') }).catch(() => {});
      if (process.env.E2E_SCREENSHOT_DIR) await cod(page, '[data-addon-id]').screenshot({ path: path.join(process.env.E2E_SCREENSHOT_DIR, 'extra-marcado.png') });
      await addonEl(page, 'Garantía extendida').locator('.cod-bump-box').click();
      rec.notes.desmarcado = await look();
      await addonEl(page, 'Garantía extendida').locator('.cod-bump-box').click();
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => {
      const { antes = {}, marcado = {}, desmarcado = {} } = rec.notes;
      check(!antes.on && !antes.nota && /dashed/.test(antes.borde || ''), 'S4b: sin marcar se ve como lo diseñó la tienda (sin aviso)', JSON.stringify(antes));
      check(marcado.on && /Agregado a tu pedido/.test(marcado.nota || '') && /\+RD\$\s?300/.test(marcado.nota || ''), 'S4b: marcado dice «Agregado a tu pedido · +RD$300»', JSON.stringify(marcado));
      check(/solid/.test(marcado.borde || '') && marcado.fondo !== antes.fondo, 'S4b: marcado cambia el borde a sólido y el fondo', JSON.stringify({ antes, marcado }));
      check(!desmarcado.on && !desmarcado.nota, 'S4b: al quitarlo, el aviso desaparece', JSON.stringify(desmarcado));
      const res = rec.notes.resumen || {};
      const total = (res.rows || []).find((x) => /^Total/.test(x))?.replace(/[^0-9]/g, '');
      check(res.visible && res.rows.some((x) => /^Subtotal/.test(x)) && res.rows.some((x) => /^Extras.*300/.test(x)) && res.rows.some((x) => /^Envío/.test(x)) && !!total,
        'S4b: el resumen muestra subtotal, extras, envío y total', JSON.stringify(res));
      check(!!total && total === res.boton, 'S4b: el total del resumen es el mismo del botón', `resumen ${total} · botón ${res.boton}`);
      check(res.alto > 0 && res.alto < 140, 'S4b: el resumen es pequeño', `alto ${res.alto}px`);
    },
    expect: { [P]: 1, [BUMP_VARIANT]: 1 },
  });

  // «Resumen del pedido» como dato del formulario (Añadir rápido): sale donde la tienda lo
  // puso (aquí, debajo del nombre), solo una vez, y el pedido se hace igual.
  await scenario(browser, 'S4d', 'resumen movido debajo del nombre', {
    seed: { offers: [{ key: 'o2', minQty: 2, bundlePriceCents: 260000 }] },
    steps: async ({ page, rec, phone }) => {
      const v = await prisma.formVersion.findUnique({ where: { id: SEED.formVersionId } });
      const orig = v.schema;
      const fields = [...orig];
      const at = fields.findIndex((f) => f.key === 'fullName') + 1;
      fields.splice(at, 0, { key: 'summary_e2e', type: 'summary', label: '', content: '', required: false, width: '100', order: 0, visible: true, options: [], conditions: [] });
      fields.forEach((f, i) => { f.order = i + 1; });
      await prisma.formVersion.update({ where: { id: SEED.formVersionId }, data: { schema: fields } });
      try {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await openForm(page);
        await sleep(600);
        rec.notes.donde = await page.evaluate(() => {
          const r = document.querySelector('[data-cod-modal]')?.shadowRoot;
          const all = [...(r?.querySelectorAll('.cod-summary') ?? [])];
          const s = all[0];
          const name = r?.querySelector('#cod-fullName')?.closest('.cod-field');
          const phone = r?.querySelector('#cod-phone')?.closest('.cod-field');
          const sTop = s?.getBoundingClientRect().top ?? 0;
          return { cuantos: all.length, visible: !!s && !s.hidden, debajoDelNombre: !!name && !!phone && sTop > name.getBoundingClientRect().bottom - 1 && sTop < phone.getBoundingClientRect().top,
            total: s?.querySelector('.cod-sum-total')?.textContent?.replace(/[^0-9]/g, '') ?? null };
        });
        await fillContact(page, phone);
        await chooseProvince(page, SD);
        await fillAddressAndSubmit(page, rec);
      } finally {
        await prisma.formVersion.update({ where: { id: SEED.formVersionId }, data: { schema: orig } });
      }
    },
    ui: (rec) => {
      const d = rec.notes.donde || {};
      check(d.cuantos === 1 && d.visible && d.debajoDelNombre && !!d.total, 'S4d: el resumen sale donde se puso (debajo del nombre) y una sola vez', JSON.stringify(d));
    },
    expect: { [P]: 1 },
  });

  // Tarjeta de 1 unidad con texto (para todos los productos) y el texto del ahorro propio.
  await prisma.theme.updateMany({ where: { shopId: SEED.shopId }, data: { tokens: { submit: { priceDisplay: 'total' }, offerCard: { layout: 'list', saveText: 'Te ahorras RD$300 · te sale un 18% más barato' } } } });
  await scenario(browser, 'S4e', 'texto en la tarjeta de 1 unidad y texto del ahorro propio', {
    seed: { offers: [
      { key: 'o1', minQty: 1, subtitle: 'Para un cuarto', badge: '10 CEBOS' },
      { key: 'o2', minQty: 2, bundlePriceCents: 260000, subtitle: 'Casa completa', badge: '20 CEBOS' },
    ] },
    steps: async ({ page, rec, phone }) => {
      await openForm(page);
      rec.notes.tarjetas = await page.evaluate(() => [...(document.querySelector('[data-cod-modal]')?.shadowRoot?.querySelectorAll('.cod-offer') ?? [])].map((b) => b.textContent.replace(/\s+/g, ' ').trim()));
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => {
      const [uno = '', dos = ''] = rec.notes.tarjetas || [];
      check(/10 CEBOS/i.test(uno) && /Para un cuarto/.test(uno), 'S4e: la tarjeta de 1 unidad muestra su etiqueta y su descripción', uno);
      check(/Te ahorras RD\$\s?300 · te sale un 10% más barato/.test(dos), 'S4e: el ahorro dice el texto de la tienda con SU porcentaje (18% de ejemplo → 10% real) y su monto', dos);
    },
    expect: { [P]: 1 },
  });
  await prisma.theme.updateMany({ where: { shopId: SEED.shopId }, data: { tokens: { submit: { priceDisplay: 'total' } } } });

  // La página tiene su propia caja de ofertas (como ProtecDom): la tarjeta de 1 unidad
  // editada en «Ofertas y descuentos» sale con su descripción y su etiqueta, al precio
  // normal. Solo con E2E_PAGEBOX=1 (la caja se queda 5 min en caché y cambiaría los
  // precios de las demás pruebas).
  if (process.env.E2E_PAGEBOX === '1') {
    const boxFile = path.join(OUT, 'page-box.json');
    fs.writeFileSync(boxFile, JSON.stringify([{ qty: 1, cents: 189000 }, { qty: 2, cents: 260000 }, { qty: 3, cents: 370000 }]));
    await scenario(browser, 'S4f', 'caja de la página + tarjeta de 1 unidad editada', {
      seed: { offers: [
        { key: 'o1', minQty: 1, subtitle: 'Para un cuarto', badge: '10 CEBOS', bundlePriceCents: 100, layout: 'photo' },
        { key: 'o2', minQty: 2, subtitle: 'Casa completa', badge: '20 CEBOS', layout: 'photo' },
      ] },
      steps: async ({ page, rec, phone }) => {
        await openForm(page);
        rec.notes.clase = await page.evaluate(() => document.querySelector('[data-cod-modal]')?.shadowRoot?.querySelector('.cod-offers')?.className ?? null);
        rec.notes.tarjetas = await page.evaluate(() => [...(document.querySelector('[data-cod-modal]')?.shadowRoot?.querySelectorAll('.cod-offer') ?? [])].map((b) => b.textContent.replace(/\s+/g, ' ').trim()));
        await fillContact(page, phone);
        await chooseProvince(page, SD);
        await fillAddressAndSubmit(page, rec);
      },
      ui: (rec) => {
        const t = rec.notes.tarjetas || [];
        check(t.length === 3 && /10 CEBOS/.test(t[0]) && /Para un cuarto/.test(t[0]), 'S4f: con caja en la página, la tarjeta de 1 unidad sale con su etiqueta y descripción', JSON.stringify(t));
        check(/2,600/.test(t[1] || '') && /20 CEBOS/.test(t[1] || '') && /3,700/.test(t[2] || ''), 'S4f: los precios de 2 y 3 son los de la página', JSON.stringify(t));
        check(/cod-offers-photo/.test(rec.notes.clase || ''), 'S4f: con caja en la página, las tarjetas usan el diseño de este producto', String(rec.notes.clase));
      },
      expect: { [P]: 1 },
    });
    fs.writeFileSync(boxFile, '[]');
  }

  // Red lenta del celular: la cotización tarda 3 s (y luego una falla). Con la de 2
  // marcada de inicio, al tocar «1 unidad» el botón y el resumen deben decir YA el
  // precio de 1 (antes seguían diciendo el de 2 hasta que llegaba la respuesta, o
  // para siempre si fallaba: el cliente creía que 1 unidad costaba más).
  await scenario(browser, 'S4g', 'red lenta: el precio cambia al instante al elegir 1', {
    seed: { offers: [{ key: 'o2', minQty: 2, bundlePriceCents: 260000, preselected: true }] },
    steps: async ({ page, rec, phone }) => {
      await prisma.theme.updateMany({ where: { shopId: SEED.shopId }, data: { tokens: { submit: { priceDisplay: 'total' }, orderSummary: { show: true } } } });
      let n = 0;
      await page.route(/\/quote(\?|$)/, async (route) => {
        n++;
        await sleep(3000);
        if (n === 4) return route.abort('failed'); // la red se cae justo en una
        return route.fallback();
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await openForm(page);
      await sleep(7000);
      const read = () => page.evaluate(() => {
        const r = document.querySelector('[data-cod-modal]')?.shadowRoot;
        const num = (t) => (t ?? '').replace(/[^0-9]/g, '');
        return { elegida: [...(r?.querySelectorAll('.cod-offer[aria-checked="true"]') ?? [])].map((c) => c.dataset.qty).join(','),
          boton: num(r?.querySelector('.cod-submit-price:not([hidden])')?.textContent), total: num(r?.querySelector('.cod-summary:not([hidden]) .cod-sum-total')?.textContent),
          texto: r?.querySelector('.cod-submit')?.textContent.replace(/\s+/g, ' ').trim() };
      });
      rec.notes.inicio = await read();
      rec.notes.inicio.cotizaciones = n;
      await cod(page, '.cod-offer[data-qty="1"]').click();
      await sleep(250);
      rec.notes.enseguida = await read();
      await cod(page, '.cod-offer[data-qty="2"]').click();
      await sleep(250);
      rec.notes.dos = await read();
      await cod(page, '.cod-offer[data-qty="1"]').click();
      await sleep(4500);
      rec.notes.despues = await read();
      rec.notes.despues.cotizaciones = n;
      await page.unroute(/\/quote(\?|$)/);
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      await fillAddressAndSubmit(page, rec);
      await prisma.theme.updateMany({ where: { shopId: SEED.shopId }, data: { tokens: { submit: { priceDisplay: 'total' } } } });
    },
    ui: (rec) => {
      const { inicio = {}, enseguida = {}, dos = {}, despues = {} } = rec.notes;
      check(inicio.elegida === '2' && inicio.boton === '2750', 'S4g: abre con la de 2 marcada y su precio (RD$2,600 + envío RD$150)', JSON.stringify(inicio));
      check(enseguida.elegida === '1' && enseguida.boton === '1600' && enseguida.total === '1600', 'S4g: al tocar 1 unidad, el botón y el total dicen YA RD$1,600 (1,450 + envío; no el de 2)', JSON.stringify(enseguida));
      check(dos.boton === '2750', 'S4g: al volver a 2, dice RD$2,750 al instante', JSON.stringify(dos));
      check(despues.elegida === '1' && despues.boton === '1600' && despues.total === '1600', 'S4g: aunque una cotización falle, sigue diciendo el precio de 1', JSON.stringify(despues));
    },
    expect: { [P]: 1 },
  });

  // Correo opcional mal escrito («ana@gmail»): el formulario NO lo frena, el pedido se
  // crea en Shopify (sin ese correo, que Shopify rechazaría) y lo escrito queda anotado.
  await scenario(browser, 'S4h', 'correo opcional mal escrito no frena el pedido', {
    seed: {},
    steps: async ({ page, rec, phone }) => {
      await openForm(page);
      await fillContact(page, phone);
      await cod(page, '#cod-email').fill('ana@gmail');
      await cod(page, '#cod-email').blur();
      await sleep(300);
      rec.notes.aviso = await page.evaluate(() => document.querySelector('[data-cod-modal]')?.shadowRoot?.querySelector('.cod-field[data-key="email"] .cod-err')?.textContent ?? '');
      await chooseProvince(page, SD);
      await fillAddressAndSubmit(page, rec);
      const { order } = rec.submissionId ? await orderOf(rec.submissionId) : { order: null };
      rec.notes.correoPedido = order ? (order.email ?? null) : 'sin pedido';
      rec.notes.anotado = order ? JSON.stringify(order).includes('ana@gmail') : false;
    },
    ui: (rec) => {
      check(!rec.notes.aviso, 'S4h: no sale error en el correo opcional mal escrito', rec.notes.aviso);
      check(rec.notes.correoPedido === null || rec.notes.correoPedido === undefined, 'S4h: el pedido sale sin ese correo (Shopify lo rechazaría)', String(rec.notes.correoPedido));
      check(rec.notes.anotado === true, 'S4h: lo que escribió como correo queda anotado en el pedido', String(rec.notes.anotado));
    },
    expect: { [P]: 1 },
  });

  // Extras por producto: el de ESTE producto sale; el de otro producto no sale y, aunque
  // alguien lo mande a la fuerza, no se cobra ni entra al pedido.
  await scenario(browser, 'S5c', 'extras por producto', {
    seed: { addons: [
      { key: 'A', kind: 'ORDER_BUMP', variantId: BUMP_VARIANT, title: 'Garantía de este producto', priceCents: 30000, productIds: [FIX.PRODUCT_GID] },
      { key: 'X', kind: 'ORDER_BUMP', variantId: UP_VARIANT, title: 'Extra de otro producto', priceCents: 90000, productIds: ['gid://shopify/Product/424242'] },
    ] },
    steps: async ({ page, rec, phone, ids }) => {
      await openForm(page);
      await sleep(800);
      rec.notes.vistos = await page.evaluate(() => [...(document.querySelector('[data-cod-modal]')?.shadowRoot?.querySelectorAll('[data-addon-id]') ?? [])].map((a) => a.textContent.replace(/\s+/g, ' ').trim().slice(0, 40)));
      // Alguien manda a la fuerza el extra del otro producto.
      const otro = (await prisma.offer.findFirst({ where: { shopId: SEED.shopId, name: 'Extra de otro producto' } }))?.id;
      await page.route(/\/submit(\?|$)/, async (route) => {
        try {
          const b = JSON.parse(route.request().postData() || '{}');
          b.acceptedAddons = [...(b.acceptedAddons || []), { id: otro, variantId: UP_VARIANT, qty: 1 }];
          return route.fallback({ postData: JSON.stringify(b) });
        } catch { return route.fallback(); }
      });
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      await fillAddressAndSubmit(page, rec);
      await page.unroute(/\/submit(\?|$)/);
    },
    ui: (rec) => {
      const v = rec.notes.vistos || [];
      check(v.length === 1 && /este producto/.test(v[0]), 'S5c: solo sale el extra de este producto', JSON.stringify(v));
    },
    expect: { [P]: 1 },
  });

  // Diseño de las tarjetas POR PRODUCTO: el general es «una debajo de otra», pero las
  // ofertas de este producto eligieron «con foto»: salen con foto; y el pedido igual.
  await prisma.theme.updateMany({ where: { shopId: SEED.shopId }, data: { tokens: { submit: { priceDisplay: 'total' }, offerCard: { layout: 'list' } } } });
  await scenario(browser, 'S4i', 'diseño de tarjetas por producto', {
    seed: { offers: [
      { key: 'o2', minQty: 2, bundlePriceCents: 260000, productIds: [FIX.PRODUCT_GID], layout: 'photo' },
      { key: 'o3', minQty: 3, bundlePriceCents: 370000, productIds: [FIX.PRODUCT_GID], layout: 'photo' },
    ] },
    steps: async ({ page, rec, phone }) => {
      await openForm(page);
      rec.notes.clase = await page.evaluate(() => document.querySelector('[data-cod-modal]')?.shadowRoot?.querySelector('.cod-offers')?.className ?? null);
      await cod(page, '.cod-offer[data-qty="2"]').click();
      await sleep(300);
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => {
      check(/cod-offers-photo/.test(rec.notes.clase || ''), 'S4i: las tarjetas de este producto salen con su propio diseño («con foto»), no el general', String(rec.notes.clase));
    },
    expect: { [P]: 2 },
  });
  await prisma.theme.updateMany({ where: { shopId: SEED.shopId }, data: { tokens: { submit: { priceDisplay: 'total' } } } });

  // Color del botón «Comprar ahora» para ESTE producto (y también «Finalizar pedido»).
  await prisma.theme.updateMany({ where: { shopId: SEED.shopId }, data: { tokens: { submit: { priceDisplay: 'total' }, trigger: { bg: '#111111' },
    triggerByProduct: [{ productId: FIX.PRODUCT_GID, title: FIX.PRODUCT_TITLE, bg: '#dc2626', color: '#fde68a', alsoSubmit: true }, { productId: 'gid://shopify/Product/424242', title: 'Otro', bg: '#2563eb', color: '#ffffff' }] } } });
  await scenario(browser, 'S4j', 'color del botón por producto', {
    seed: {},
    steps: async ({ page, rec, phone }) => {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await sleep(1500);
      rec.notes.boton = await page.evaluate(() => {
        const hosts = [...document.querySelectorAll('[data-cod-form]')];
        for (const h of hosts) { const t = h.shadowRoot?.querySelector('.cod-trigger'); if (t) { const cs = getComputedStyle(t); return `${cs.backgroundColor} | ${cs.color}`; } }
        return null;
      });
      await openForm(page);
      rec.notes.finalizar = await page.evaluate(() => { const s = document.querySelector('[data-cod-modal]')?.shadowRoot?.querySelector('.cod-submit'); return s ? getComputedStyle(s).backgroundColor : null; });
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => {
      check(/rgb\(220, 38, 38\) \| rgb\(253, 230, 138\)/.test(rec.notes.boton || ''), 'S4j: el botón que abre el formulario tiene el color de ESTE producto (rojo con letra amarilla)', String(rec.notes.boton));
      check(/rgb\(220, 38, 38\)/.test(rec.notes.finalizar || ''), 'S4j: «Finalizar pedido» también (se pidió)', String(rec.notes.finalizar));
    },
    expect: { [P]: 1 },
  });
  await prisma.theme.updateMany({ where: { shopId: SEED.shopId }, data: { tokens: { submit: { priceDisplay: 'total' } } } });

  // Teclado del celular abierto (la parte visible baja a la mitad): la ventana ocupa todo
  // lo visible (no se ve «doblada»), el campo que se llena se ve y se puede subir a ver lo de arriba.
  await scenario(browser, 'S4c', 'teclado abierto: la ventana no se corta', {
    seed: { offers: [{ key: 'o2', minQty: 2, bundlePriceCents: 260000 }], addons: [{ key: 'B', kind: 'ORDER_BUMP', variantId: BUMP_VARIANT, title: 'Garantía extendida', priceCents: 30000 }] },
    steps: async ({ page, rec, phone }) => {
      await page.evaluate(() => {
        const fake = new EventTarget();
        fake.offsetTop = 0; fake.offsetLeft = 0; fake.pageTop = 0; fake.scale = 1; fake.width = innerWidth; fake.height = innerHeight;
        Object.defineProperty(window, 'visualViewport', { value: fake, configurable: true });
        // Como el iPhone: con el teclado, «innerHeight» también baja (no sirve para detectarlo).
        window.__full = innerHeight;
        Object.defineProperty(window, 'innerHeight', { get: () => fake.height, configurable: true });
        window.__kb = (h) => { fake.height = h; fake.dispatchEvent(new Event('resize')); };
        // El iPhone sube la página al abrir el teclado (offsetTop del área visible).
        window.__shift = (t) => { fake.offsetTop = t; fake.dispatchEvent(new Event('scroll')); };
        Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5, configurable: true });
        // Una animación de la página (como las burbujas de la tienda): se detiene con la ventana abierta.
        const st = document.createElement('style'); st.textContent = '@keyframes e2eBob{to{transform:translateY(4px)}}#e2e-anim{animation:e2eBob 1s infinite alternate}';
        document.head.appendChild(st);
        const d = document.createElement('div'); d.id = 'e2e-anim'; d.textContent = 'x'; document.querySelector('main')?.appendChild(d) ?? document.body.prepend(d);
      });
      await openForm(page);
      rec.notes.paginaAbierta = await page.evaluate(() => document.getElementById('e2e-anim')?.getAnimations()[0]?.playState ?? null);
      // Con la ventana abierta y quieta, nada de la página cambia sin parar (antes el botón
      // flotante se vigilaba a sí mismo y escribía ~40 veces por segundo).
      rec.notes.cambiosQuieto = await page.evaluate(() => new Promise((res) => {
        let n = 0; const mo = new MutationObserver((m) => { n += m.length; });
        mo.observe(document.body, { subtree: true, attributes: true, childList: true });
        setTimeout(() => { mo.disconnect(); res(n); }, 1500);
      }));
      const look = () => page.evaluate(() => {
        const r = document.querySelector('[data-cod-modal]')?.shadowRoot;
        const ov = r?.querySelector('.cod-modal-overlay'), m = r?.querySelector('.cod-modal'), body = r?.querySelector('.cod-modal-body');
        const act = r?.activeElement;
        const ar = act?.getBoundingClientRect(), br = body?.getBoundingClientRect(), mr = m?.getBoundingClientRect();
        return { kb: !!ov?.classList.contains('cod-kb'), altoVentana: Math.round(mr?.height ?? 0), arriba: Math.round(mr?.top ?? -1), visible: innerHeight,
          // El campo se ve ENCIMA del teclado (entre el borde de arriba de la ventana y el teclado).
          campoSeVe: !!(ar && br && ar.top >= Math.max(br.top, visualViewport.offsetTop) && ar.bottom <= Math.min(br.bottom, visualViewport.offsetTop + visualViewport.height)),
          seDesplaza: !!body && body.scrollHeight > body.clientHeight,
          capaArriba: Math.round(ov?.getBoundingClientRect().top ?? -1),
          anchoOk: !!body && body.scrollWidth <= body.clientWidth + 1 && getComputedStyle(body).overflowX === 'hidden',
          // El botón crece hasta un 8 % (animación) y tiene sombra: a los lados debe
          // quedar espacio para eso antes del borde que recorta (la ventana).
          botonCabe: (() => {
            const s = r?.querySelector('.cod-submit'); if (!s || !body) return null;
            const sb = s.getBoundingClientRect(), bb = body.getBoundingClientRect();
            const room = Math.min(sb.left - bb.left, bb.right - sb.right), need = sb.width * 0.04 + 10;
            const clipped = [...r.querySelectorAll('.cod-modal-body *')].some((e) => e.contains(s) && getComputedStyle(e).overflowX !== 'visible');
            return !clipped && room >= need ? true : { room: Math.round(room), need: Math.round(need), clipped };
          })() };
      });
      await cod(page, '#cod-fullName').fill('Ana Gómez');
      await cod(page, '#cod-address').focus().catch(() => cod(page, '#cod-phone').focus());
      await page.evaluate(() => window.__kb(Math.round(window.__full * 0.48)));
      await sleep(250);
      rec.notes.conTeclado = await look();
      // El iPhone desplaza la vista 120 px: la ventana NO lo persigue (lo hace el iPhone solo, fluido).
      await page.evaluate(() => window.__shift(120));
      await sleep(200);
      rec.notes.desplazado = await look();
      // Como el iPhone: con cada letra, si el campo no se ve encima del teclado, mueve la
      // vista para mostrarlo. Si la ventana «persigue» ese movimiento, el campo se vuelve
      // a esconder y el iPhone mueve otra vez… con cada letra (se traba).
      await page.evaluate(() => window.__shift(0));
      await cod(page, '#cod-address').focus();
      await sleep(400);
      rec.notes.pelea = await page.evaluate(async () => {
        const r = document.querySelector('[data-cod-modal]').shadowRoot;
        const el = r.querySelector('#cod-address');
        const vv = window.visualViewport;
        let shifts = 0;
        // Al tocar el campo, el iPhone ya movió la vista para mostrarlo (como hace de verdad).
        vv.offsetTop = 250; vv.dispatchEvent(new Event('scroll'));
        await new Promise((res) => setTimeout(res, 300));
        const ios = () => {
          const b = el.getBoundingClientRect();
          const top = vv.offsetTop, bot = vv.offsetTop + vv.height - 10;
          if (b.bottom > bot) { shifts++; vv.offsetTop += Math.round(b.bottom - bot); vv.dispatchEvent(new Event('scroll')); }
          else if (b.top < top) { shifts++; vv.offsetTop = Math.max(0, vv.offsetTop - Math.round(top - b.top)); vv.dispatchEvent(new Event('scroll')); }
        };
        el.addEventListener('input', () => requestAnimationFrame(() => requestAnimationFrame(ios)));
        for (const ch of 'Calle Duarte 25') {
          el.value += ch; el.dispatchEvent(new Event('input', { bubbles: true }));
          await new Promise((res) => setTimeout(res, 60));
        }
        await new Promise((res) => setTimeout(res, 300));
        return { shifts, offsetTop: vv.offsetTop };
      });
      await page.evaluate(() => window.__shift(0));
      // Escribir con el teclado abierto: cada letra sin tareas largas.
      await page.evaluate(() => { window.__long = []; try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(Math.round(e.duration)))).observe({ entryTypes: ['longtask'] }); } catch {} });
      await cod(page, '#cod-address').pressSequentially('Calle Duarte 25, Los Mina', { delay: 25 });
      rec.notes.tareasLargas = await page.evaluate(() => window.__long);
      await page.evaluate(() => window.__shift(0));
      rec.notes.conTeclado.esperado = await page.evaluate(() => Math.round(window.__full * 0.48));
      if (process.env.E2E_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.E2E_SCREENSHOT_DIR, 'teclado-abierto.png') });
      // Se puede subir a ver lo de arriba (ofertas, nombre).
      rec.notes.subir = await page.evaluate(() => { const b = document.querySelector('[data-cod-modal]')?.shadowRoot?.querySelector('.cod-modal-body'); b.scrollTop = 0; return b.scrollTop === 0 && !!b.querySelector('.cod-offer'); });
      await page.evaluate(() => window.__kb(window.__full));
      await sleep(250);
      rec.notes.sinTeclado = await look();
      // Al cerrar, la página vuelve a animarse; se vuelve a abrir y se sigue.
      await cod(page, '.cod-modal-close').click();
      await sleep(500);
      rec.notes.paginaCerrada = await page.evaluate(() => document.getElementById('e2e-anim')?.getAnimations()[0]?.playState ?? null);
      await openForm(page);
      await fillContact(page, phone).catch(async () => { await cod(page, '#cod-phone').pressSequentially(phone, { delay: 10 }); });
      await chooseProvince(page, SD);
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => {
      const k = rec.notes.conTeclado || {}, n = rec.notes.sinTeclado || {};
      const d = rec.notes.desplazado || {};
      check(!k.kb && Math.abs(k.altoVentana - n.altoVentana) <= 2 && k.arriba === n.arriba, 'S4c: con el teclado la ventana NO se encoge ni se corta (queda igual; el teclado sale encima)', JSON.stringify({ k, n }));
      check(k.campoSeVe === true && d.campoSeVe === true, 'S4c: el campo que se llena se ve encima del teclado', JSON.stringify({ k: k.campoSeVe, d: d.campoSeVe }));
      check(d.capaArriba === 0 && Math.abs(d.altoVentana - n.altoVentana) <= 2, 'S4c: si el iPhone mueve la vista, la ventana no lo persigue ni cambia de tamaño', JSON.stringify(d));
      check((rec.notes.pelea?.shifts ?? 99) <= 1, 'S4c: escribiendo la dirección, el iPhone no tiene que mover la vista con cada letra (no se traba)', JSON.stringify(rec.notes.pelea));
      check(rec.notes.paginaAbierta === 'paused' && rec.notes.paginaCerrada === 'running', 'S4c: las animaciones de la página se detienen con la ventana abierta y vuelven al cerrarla', `${rec.notes.paginaAbierta} → ${rec.notes.paginaCerrada}`);
      check(rec.notes.cambiosQuieto < 5, 'S4c: con la ventana quieta, la página no cambia sin parar', String(rec.notes.cambiosQuieto));
      check(Array.isArray(rec.notes.tareasLargas) && !rec.notes.tareasLargas.some((x) => x > 50), 'S4c: escribir no se traba (ninguna tarea larga por letra)', JSON.stringify(rec.notes.tareasLargas));
      check(k.seDesplaza !== undefined && rec.notes.subir === true, 'S4c: se puede subir y bajar dentro del formulario', String(rec.notes.subir));
      check(k.anchoOk, 'S4c: el formulario no se mueve de lado', JSON.stringify(k));
      check(n.botonCabe === true, 'S4c: la sombra y la animación del botón «Finalizar pedido» no se cortan a los lados', JSON.stringify(n.botonCabe));
    },
    expect: { [P]: 1 },
  });

  await scenario(browser, 'S5', 'downsell elegido y luego cambia la provincia', {
    seed: { addons: [
      { key: 'U', kind: 'UPSELL', variantId: UP_VARIANT, title: 'Pack premium', priceCents: 90000 },
      { key: 'D', kind: 'DOWNSELL', variantId: DOWN_VARIANT, title: 'Pack básico', priceCents: 50000, replaces: 'U' },
      funda,
    ] },
    steps: async ({ page, rec, phone }) => {
      await openForm(page);
      const up = addonEl(page, 'Pack premium').locator('.cod-upsell-add');
      await up.click(); await up.click(); // añade y quita el upsell → sale el downsell
      await addonEl(page, 'Pack básico').locator('.cod-upsell-add').click();
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      rec.notes['tras elegir provincia'] = await uiState(page);
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => {
      const d = (rec.beforeSubmit?.addons || []).find((a) => a.title === 'Pack básico');
      check(d?.on === true, 'S5: el downsell elegido se sigue viendo marcado', d ? `marcado: ${d.on}` : 'ya no se ve');
    },
    expect: { [P]: 1, [DOWN_VARIANT]: 1 },
  });

  await scenario(browser, 'S6', 'control: marca y desmarca un bump, añade el upsell y cambia la provincia', {
    seed: { addons: [
      { key: 'B2', kind: 'ORDER_BUMP', variantId: B2_VARIANT, title: 'Llavero', priceCents: 15000 },
      { key: 'U', kind: 'UPSELL', variantId: UP_VARIANT, title: 'Pack premium', priceCents: 90000 },
      funda,
    ] },
    steps: async ({ page, rec, phone }) => {
      await openForm(page);
      const box = addonEl(page, 'Llavero').locator('.cod-bump-box');
      await box.click(); await box.click();
      await addonEl(page, 'Pack premium').locator('.cod-upsell-add').click();
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      rec.notes['tras elegir provincia'] = await uiState(page);
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => {
      const b = (rec.beforeSubmit?.addons || []).find((a) => a.title === 'Llavero');
      check(b && b.on === false, 'S6: el bump desmarcado sigue desmarcado', b ? `marcado: ${b.on}` : 'no se ve');
    },
    expect: { [P]: 1, [UP_VARIANT]: 1 },
  });

  await scenario(browser, 'S7', 'control: con la ventana cerrada cambia la cantidad en la página y vuelve a abrir', {
    seed: { offers: [{ key: 'o2', minQty: 2, bundlePriceCents: 260000 }, { key: 'o3', minQty: 3, bundlePriceCents: 360000 }] },
    steps: async ({ page, rec, phone }) => {
      await page.locator('#Quantity').waitFor();
      await page.locator('#Quantity').fill('2');
      await openForm(page);
      rec.notes['al abrir'] = (await uiState(page)).checkedQty;
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      await cod(page, '.cod-modal-close').click();
      await sleep(500);
      await page.locator('#Quantity').fill('3'); // la cambia en la página: el formulario la sigue
      await page.locator('#Quantity').dispatchEvent('change');
      await page.locator('[data-cod-auto] .cod-trigger').click({ force: true });
      await cod(page, '.cod-form').waitFor({ state: 'visible', timeout: 10000 });
      await sleep(400);
      rec.notes['al volver a abrir'] = (await uiState(page)).checkedQty;
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => check(rec.beforeSubmit?.checkedQty === 3, 'S7: sigue la cantidad nueva de la página (3)', `marcada: ${rec.beforeSubmit?.checkedQty}`),
    expect: { [FIX.VARIANT_GID]: 3 },
  });

  // Ofertas EN FILA (diseño compacto): 1 · 2 · 3 en una sola línea, y el pedido igual.
  const shot = process.env.E2E_SCREENSHOT_DIR;
  for (const layout of ['row', 'list']) {
    await prisma.theme.updateMany({ where: { shopId: SEED.shopId }, data: { tokens: { submit: { priceDisplay: 'total' }, offerCard: { layout } } } });
    await scenario(browser, layout === 'row' ? 'S8' : 'S9', layout === 'row' ? 'ofertas en fila (compacto)' : 'ofertas una debajo de otra (como siempre)', {
      seed: { offers: [
        { key: 'o1', minQty: 1, title: '1 unidad' },
        { key: 'o2', minQty: 2, bundlePriceCents: 260000, title: '2 unidades', preselected: true, badge: 'Más vendido' },
        { key: 'o3', minQty: 3, bundlePriceCents: 360000, title: '3 unidades', badge: 'Mejor precio', subtitle: 'Envío prioritario incluido' },
      ] },
      steps: async ({ page, rec, phone }) => {
        await openForm(page);
        rec.notes.filas = await page.evaluate(() => {
          const r = document.querySelector('[data-cod-modal]')?.shadowRoot;
          const cards = [...(r?.querySelectorAll('.cod-offer') ?? [])].map((b) => b.getBoundingClientRect());
          const wrap = r?.querySelector('.cod-offers')?.getBoundingClientRect();
          return { tops: [...new Set(cards.map((c) => Math.round(c.top)))].length, n: cards.length, alto: Math.round(wrap?.height ?? 0), dentro: cards.every((c) => wrap && c.right <= wrap.right + 1 && c.left >= wrap.left - 1) };
        });
        if (shot) {
          const el = page.locator('[data-cod-modal] .cod-offers');
          await el.scrollIntoViewIfNeeded();
          await page.screenshot({ path: path.join(shot, `ofertas-${layout}.png`) });
        }
        await clickCard(page, 3);
        await fillContact(page, phone);
        await chooseProvince(page, SD);
        await fillAddressAndSubmit(page, rec);
      },
      ui: (rec) => {
        const f = rec.notes.filas || {};
        if (layout === 'row') check(f.n === 3 && f.tops === 1 && f.dentro, 'S8: las 3 ofertas van en UNA sola fila, dentro del formulario', JSON.stringify(f));
        else check(f.n === 3 && f.tops === 3, 'S9: una debajo de otra (como siempre)', JSON.stringify(f));
      },
      expect: { [FIX.VARIANT_GID]: 3 },
    });
  }

  // Tarjeta «1 unidad» EDITADA desde «Ofertas y descuentos» (título, descripción y
  // cinta propios, solo para el producto): sale así y el pedido de 1 unidad va al precio normal.
  await prisma.theme.updateMany({ where: { shopId: SEED.shopId }, data: { tokens: { submit: { priceDisplay: 'total' }, offerCard: { layout: 'list' } } } });
  await scenario(browser, 'S9b', 'tarjeta de 1 unidad editada', {
    seed: { offers: [
      { key: 'o1', minQty: 1, title: '1 camisa', subtitle: 'Para probarla', badge: 'Básica', productIds: [FIX.PRODUCT_GID] },
      { key: 'o2', minQty: 2, bundlePriceCents: 260000, title: '2 camisas', productIds: [FIX.PRODUCT_GID] },
    ] },
    steps: async ({ page, rec, phone }) => {
      await openForm(page);
      rec.notes.uno = await page.evaluate(() => {
        const r = document.querySelector('[data-cod-modal]')?.shadowRoot;
        const cards = [...(r?.querySelectorAll('.cod-offer') ?? [])];
        return { n: cards.length, first: (cards[0]?.textContent ?? '').replace(/\s+/g, ' ').trim() };
      });
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => {
      const u = rec.notes.uno || {};
      check(u.n === 2 && /1 camisa/.test(u.first) && /Para probarla/.test(u.first) && /Básica/.test(u.first), 'S9b: la tarjeta de 1 unidad sale con el título, la descripción y la cinta que se le pusieron', JSON.stringify(u));
    },
    expect: { [FIX.VARIANT_GID]: 1 },
  });

  // Caja de ofertas del TEMA con «2 unidades» marcada: las tarjetas del formulario
  // salen también («hermanas»), empiezan en 2 y el cliente la cambia a 3.
  await prisma.theme.updateMany({ where: { shopId: SEED.shopId }, data: { tokens: { submit: { priceDisplay: 'total' }, offerCard: { layout: 'row' } } } });
  await scenario(browser, 'S10', 'oferta del tema marcada (2) + tarjetas del formulario', {
    page: { offerBox: 2 },
    seed: { offers: [
      { key: 'o1', minQty: 1, title: '1 unidad' },
      { key: 'o2', minQty: 2, bundlePriceCents: 260000, title: '2 unidades' },
      { key: 'o3', minQty: 3, bundlePriceCents: 360000, title: '3 unidades' },
    ] },
    steps: async ({ page, rec, phone }) => {
      await openForm(page);
      rec.notes['al abrir'] = (await uiState(page)).checkedQty;
      if (shot) await page.screenshot({ path: path.join(shot, 'ofertas-hermanas.png') });
      await clickCard(page, 3);
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => {
      check(rec.notes['al abrir'] === 2, 'S10: las tarjetas salen y empiezan con la oferta del tema (2)', `marcada al abrir: ${rec.notes['al abrir']}`);
      check(rec.beforeSubmit?.checkedQty === 3, 'S10: el cliente la cambia en el formulario (3)', `marcada: ${rec.beforeSubmit?.checkedQty}`);
    },
    expect: { [FIX.VARIANT_GID]: 3 },
  });

  // La tienda movió las ofertas por cantidad DEBAJO del nombre: salen ahí y el pedido igual.
  await prisma.theme.updateMany({ where: { shopId: SEED.shopId }, data: { tokens: { submit: { priceDisplay: 'total' }, offerCard: { layout: 'row', afterField: 'fullName' } } } });
  await scenario(browser, 'S11', 'ofertas movidas debajo del nombre (y la de 2 con animación)', {
    seed: { offers: [
      { key: 'o1', minQty: 1, title: '1 unidad' },
      { key: 'o2', minQty: 2, bundlePriceCents: 260000, title: '2 unidades', style: { animation: 'pulse', animationSpeed: 'normal' } },
      { key: 'o3', minQty: 3, bundlePriceCents: 360000, title: '3 unidades' },
    ] },
    steps: async ({ page, rec, phone }) => {
      await openForm(page);
      rec.notes.orden = await page.evaluate(() => {
        const r = document.querySelector('[data-cod-modal]')?.shadowRoot;
        const y = (sel) => r?.querySelector(sel)?.getBoundingClientRect().top ?? -1;
        // Ubicación en modo «Manual» (sin mapa): no sale ningún botón de ubicación.
        const botones = [...(r?.querySelectorAll('.cod-seg-btn') ?? [])].filter((b) => b.getBoundingClientRect().height > 0).length;
        return { nombre: Math.round(y('#cod-fullName')), ofertas: Math.round(y('.cod-offers')), whatsapp: Math.round(y('#cod-phone')), botones };
      });
      if (shot) await page.screenshot({ path: path.join(shot, 'ofertas-movidas.png') });
      await clickCard(page, 2);
      await sleep(300);
      // La animación que la tienda le puso a «2 unidades» se ve, también ya marcada.
      rec.notes.animacion = await page.evaluate(() => {
        const c = document.querySelector('[data-cod-modal]')?.shadowRoot?.querySelector('.cod-offer[data-qty="2"]');
        return c ? getComputedStyle(c).animationName : 'sin tarjeta';
      });
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => {
      check(/pulse/.test(rec.notes.animacion || ''), 'S11: la animación de «2 unidades» se ve (marcada)', `animación: ${rec.notes.animacion}`);
      const o = rec.notes.orden || {};
      check(o.nombre >= 0 && o.nombre < o.ofertas && o.ofertas < o.whatsapp, 'S11: las ofertas salen debajo del nombre y encima del WhatsApp', JSON.stringify(o));
      check(o.botones === 0, 'S11: ubicación manual: sin botones de «Escribirla» ni del mapa', `botones visibles: ${o.botones}`);
    },
    expect: { [FIX.VARIANT_GID]: 2 },
  });

  // Extra con CONDICIÓN de provincia (como «Envío Plus Express» solo en Santo Domingo y
  // Distrito Nacional): si la condición se cumple, el extra TIENE que salir, y al marcarlo
  // va en el pedido. Se prueba eligiendo la provincia rápido (antes de que carguen los
  // extras), cambiando de provincia y volviendo, y con Distrito Nacional.
  const DN = 'DO-01';
  const express = { key: 'X', kind: 'ORDER_BUMP', variantId: B2_VARIANT, title: 'Envío express', priceCents: 35000, provinces: { mode: 'only', codes: [DN, SD] } };
  const expressVisible = (page) => page.evaluate(() => {
    const r = document.querySelector('[data-cod-modal]')?.shadowRoot;
    const el = [...(r?.querySelectorAll('[data-addon-id]') ?? [])].find((e) => /Envío express/.test(e.textContent));
    return !!el && el.getBoundingClientRect().height > 0;
  });
  // Botón «Finalizar pedido» grande (alto 110 y letra 30): se ve de ese alto y el texto cabe.
  await prisma.theme.updateMany({ where: { shopId: SEED.shopId }, data: { tokens: { submit: { priceDisplay: 'total', height: 110, fontSize: 30 } } } });
  for (const [id, first, final, fast] of [['S12', STI, SD, false], ['S13', DN, DN, true], ['S14', SD, SD, true]]) {
    await scenario(browser, id, `extra solo en SD/DN: ${first === final ? '' : 'Santiago → '}${final === SD ? 'Santo Domingo' : 'Distrito Nacional'}${fast ? ' (elegida al instante)' : ''}`, {
      seed: { addons: [express] },
      steps: async ({ page, rec, phone }) => {
        const trigger = page.locator('[data-cod-auto] .cod-trigger');
        await trigger.waitFor({ state: 'visible', timeout: 20000 });
        await trigger.click({ force: true });
        await page.locator('[data-cod-modal] .cod-form').waitFor({ state: 'visible', timeout: 15000 });
        if (!fast) await sleep(400);
        await cod(page, '#cod-province').selectOption(first);
        await sleep(900);
        rec.notes.primera = await expressVisible(page);
        if (first !== final) { await chooseProvince(page, final); await sleep(300); }
        rec.notes.final = await expressVisible(page);
        rec.notes.boton = await page.evaluate(() => {
          const b = document.querySelector('[data-cod-modal]')?.shadowRoot?.querySelector('.cod-submit');
          if (!b) return null;
          const r = b.getBoundingClientRect();
          const kids = [...b.children].filter((k) => k.getBoundingClientRect().width > 0);
          const inside = kids.every((k) => { const q = k.getBoundingClientRect(); return q.left >= r.left - 1 && q.right <= r.right + 1 && q.top >= r.top - 1 && q.bottom <= r.bottom + 1; });
          return { alto: Math.round(r.height), letra: getComputedStyle(b).fontSize, cabe: inside };
        });
        if (shot && id === 'S12') await page.screenshot({ path: path.join(shot, 'boton-grande.png') });
        if (rec.notes.final) await cod(page, '[data-addon-id]:has-text("Envío express") .cod-bump-box').click();
        // Una persona tarda más de 2-3 s en llenar: el antibot rechaza lo más rápido.
        await sleep(2500);
        await fillContact(page, phone);
        try { await fillAddressAndSubmit(page, rec); } catch (e) {
          rec.notes.errores = await page.evaluate(() => [...(document.querySelector('[data-cod-modal]')?.shadowRoot?.querySelectorAll('.cod-err, .cod-alert, .cod-banner-err') ?? [])].map((x) => x.textContent.trim()).filter(Boolean));
          rec.notes.api = rec.api.filter((a) => a.path === '/submit' || (a.status && a.status >= 400)).map((a) => `${a.path} ${a.status} ${JSON.stringify(a.response).slice(0, 300)}`);
          if (shot) await page.screenshot({ path: path.join(shot, `${id}-fallo.png`), fullPage: false });
          throw e;
        }
      },
      ui: (rec) => {
        if (first === STI) check(rec.notes.primera === false, `${id}: en Santiago el extra no sale`, `se ve: ${rec.notes.primera}`);
        check(rec.notes.final === true, `${id}: en ${final === SD ? 'Santo Domingo' : 'Distrito Nacional'} el extra SÍ sale`, `se ve: ${rec.notes.final}`);
        const bt = rec.notes.boton || {};
        check(bt.alto === 110 && bt.letra === '30px' && bt.cabe, `${id}: botón grande (110 px, letra 30) y el texto cabe`, JSON.stringify(bt));
      },
      expect: { [FIX.VARIANT_GID]: 1, [B2_VARIANT]: 1 },
    });
  }

  // Extra por DÍAS de la semana (día de la tienda, República Dominicana).
  // Las pruebas no dependen de qué día se corren: se arman con el día de hoy.
  const W = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const HOY = W.indexOf(new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'America/Santo_Domingo' }).format(new Date()));
  const OTRO = (HOY + 1) % 7;
  const expressDia = (days) => ({ key: 'X', kind: 'ORDER_BUMP', variantId: B2_VARIANT, title: 'Envío express', priceCents: 35000, days });
  await prisma.theme.updateMany({ where: { shopId: SEED.shopId }, data: { tokens: { submit: { priceDisplay: 'total' } } } });
  for (const [id, title, days, sale] of [
    ['S15', 'extra «solo estos días» con hoy marcado: sale', { mode: 'only', days: [HOY, OTRO] }, true],
    ['S16', 'extra «solo estos días» sin hoy: no sale', { mode: 'only', days: [OTRO] }, false],
    ['S17', 'extra «todos menos…» hoy: no sale', { mode: 'except', days: [HOY] }, false],
    ['S18', 'extra «todos menos…» otro día: sale', { mode: 'except', days: [OTRO] }, true],
  ]) {
    await scenario(browser, id, title, {
      seed: { addons: [expressDia(days)] },
      steps: async ({ page, rec, phone }) => {
        await openForm(page);
        await fillContact(page, phone);
        await chooseProvince(page, SD);
        rec.notes.seVe = await expressVisible(page);
        if (rec.notes.seVe) await cod(page, '[data-addon-id]:has-text("Envío express") .cod-bump-box').click();
        await sleep(800);
        await fillAddressAndSubmit(page, rec);
      },
      ui: (rec) => check(rec.notes.seVe === sale, `${id}: ${sale ? 'el extra SÍ sale hoy' : 'el extra NO sale hoy'}`, `se ve: ${rec.notes.seVe}`),
      expect: sale ? { [FIX.VARIANT_GID]: 1, [B2_VARIANT]: 1 } : { [FIX.VARIANT_GID]: 1 },
    });
  }

  // El extra estaba a la vista y marcado, y su día terminó (se simula quitándole hoy):
  // en la próxima cotización desaparece del formulario, el total baja y el pedido
  // sale sin él. Nunca se le muestra al cliente algo que no se va a cobrar.
  await scenario(browser, 'S19', 'extra marcado cuyo día termina mientras llena el formulario', {
    seed: { addons: [expressDia({ mode: 'only', days: [HOY] })] },
    steps: async ({ page, rec, ids, phone }) => {
      await openForm(page);
      await fillContact(page, phone);
      await chooseProvince(page, SD);
      await cod(page, '[data-addon-id]:has-text("Envío express") .cod-bump-box').click();
      await sleep(900);
      rec.notes.antes = await expressVisible(page);
      const row = await prisma.offer.findUnique({ where: { id: ids.X } });
      await prisma.offer.update({ where: { id: ids.X }, data: { payload: { ...row.payload, days: { mode: 'only', days: [OTRO] } } } });
      await chooseProvince(page, 'DO-01'); // otro cambio cualquiera: recotiza
      await sleep(1500);
      rec.notes.despues = await expressVisible(page);
      await fillAddressAndSubmit(page, rec);
    },
    ui: (rec) => {
      check(rec.notes.antes === true, 'S19: al principio el extra se ve y se marca', `se ve: ${rec.notes.antes}`);
      check(rec.notes.despues === false, 'S19: al terminar su día se quita del formulario', `se ve: ${rec.notes.despues}`);
    },
    expect: { [FIX.VARIANT_GID]: 1 },
  });

  await browser.close();
  await prisma.$disconnect();
  fs.writeFileSync(path.join(OUT, 'items-report.json'), JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${failed.length ? '\x1b[31m' : '\x1b[32m'}${results.length - failed.length}/${results.length} comprobaciones OK${failed.length ? ` · ${failed.length} FALLARON` : ''}\x1b[0m`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
