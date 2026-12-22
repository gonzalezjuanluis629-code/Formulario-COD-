/**
 * Precarga (`node --require`) para la API y el worker del E2E local.
 *
 * Sustituye el `fetch` global y bloquea http/https hacia fuera:
 *   - *.myshopify.com   → Admin GraphQL simulado (y la página/carrito de la tienda).
 *   - graph.facebook.com → se GUARDA la petición (CAPI) y se responde {"events_received":1}.
 *   - 127.0.0.1/localhost → pasa tal cual.
 *   - Cualquier otro host → BLOQUEADO (se anota y falla como un corte de red).
 *
 * Todo lo interceptado queda en $E2E_OUT/*.jsonl para las comprobaciones.
 */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const FIX = require('./fixtures.cjs');

const OUT = process.env.E2E_OUT;
const PROC = process.env.E2E_PROC || `pid-${process.pid}`;
const SHOP = process.env.E2E_SHOP_DOMAIN;
const TOKEN = process.env.E2E_SHOPIFY_TOKEN;
if (!OUT || !SHOP || !TOKEN) throw new Error('[e2e-preload] faltan E2E_OUT / E2E_SHOP_DOMAIN / E2E_SHOPIFY_TOKEN');
fs.mkdirSync(OUT, { recursive: true });

const ORDERS_FILE = path.join(OUT, 'shopify-orders.json');
const LOCAL = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function record(file, obj) {
  fs.appendFileSync(path.join(OUT, file), `${JSON.stringify({ ts: new Date().toISOString(), proc: PROC, ...obj })}\n`);
}

const realFetch = globalThis.fetch;

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

async function readBody(input, init) {
  const b = init && init.body !== undefined ? init.body : (input instanceof Request ? await input.clone().text() : undefined);
  if (b == null) return null;
  if (typeof b === 'string') return b;
  if (b instanceof URLSearchParams) return b.toString();
  if (b instanceof ArrayBuffer || ArrayBuffer.isView(b)) return Buffer.from(b).toString('utf8');
  return String(b);
}
const tryJson = (s) => { try { return JSON.parse(s); } catch { return s; } };

/* ─────────────── Shopify Admin GraphQL simulado ─────────────── */

const throttle = () => ({
  cost: {
    requestedQueryCost: 10, actualQueryCost: 10,
    throttleStatus: { maximumAvailable: 2000, currentlyAvailable: 1990, restoreRate: 100 },
  },
});

function variantNode(id) {
  // Productos de los extras (bump, upsell…): variante simple con su producto.
  const extra = (FIX.EXTRA_VARIANTS || {})[id];
  if (extra) {
    return {
      id, price: extra.price, title: 'Default Title', availableForSale: true, image: null,
      product: { id: extra.product, title: extra.title, vendor: 'Demo E2E', tags: [], featuredImage: null, collections: { nodes: [] } },
    };
  }
  if (id !== FIX.VARIANT_GID) return null;
  return {
    id: FIX.VARIANT_GID,
    price: FIX.PRICE,
    title: FIX.VARIANT_TITLE,
    availableForSale: true,
    image: { url: FIX.IMAGE },
    product: {
      id: FIX.PRODUCT_GID,
      title: FIX.PRODUCT_TITLE,
      vendor: 'Demo E2E',
      tags: ['e2e'],
      featuredImage: { url: FIX.IMAGE },
      collections: { nodes: [{ id: FIX.COLLECTION_GID }] },
    },
  };
}

function productNode(id) {
  if (id !== FIX.PRODUCT_GID) return null;
  return { id: FIX.PRODUCT_GID, handle: FIX.PRODUCT_HANDLE, title: FIX.PRODUCT_TITLE, onlineStoreUrl: null };
}

function loadOrders() {
  try { return JSON.parse(fs.readFileSync(ORDERS_FILE, 'utf8')); } catch { return []; }
}

function orderById(id) {
  const o = loadOrders().find((x) => x.id === id);
  return o ? { id: o.id, name: o.name, statusPageUrl: o.statusPageUrl } : null;
}

/** Validación parecida a la de Shopify: lo esencial tiene que venir bien. */
function orderCreate(vars) {
  const o = vars.order || {};
  const errs = [];
  const err = (field, message) => errs.push({ field, message });
  if (!Array.isArray(o.lineItems) || !o.lineItems.length) err(['order', 'lineItems'], 'Line items must have at least one item');
  (o.lineItems || []).forEach((li, i) => {
    if (li.variantId && !variantNode(li.variantId)) err(['order', 'lineItems', String(i), 'variantId'], 'Variant does not exist');
    if (!li.variantId && !li.title) err(['order', 'lineItems', String(i)], 'Title is required for custom line items');
    if (!(li.quantity >= 1)) err(['order', 'lineItems', String(i), 'quantity'], 'Quantity must be greater than 0');
  });
  if (o.currency && o.currency !== 'DOP') err(['order', 'currency'], 'Currency must match the shop currency');
  const a = o.shippingAddress || {};
  if (!a.lastName) err(['order', 'shippingAddress', 'lastName'], "Last name can't be blank");
  if (!a.address1) err(['order', 'shippingAddress', 'address1'], "Address1 can't be blank");
  if (!a.countryCode) err(['order', 'shippingAddress', 'countryCode'], "Country can't be blank");
  if (o.phone && !/^\+\d{8,15}$/.test(o.phone)) err(['order', 'phone'], 'Phone is invalid');
  // Como Shopify: un correo mal escrito rechaza el pedido.
  if (o.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(o.email)) err(['order', 'email'], 'Email is invalid');
  // Como Shopify: un cobro (SALE) de 0 rechaza el pedido.
  (o.transactions || []).forEach((t) => {
    if (t.kind === 'SALE' && !(Number(t.amountSet && t.amountSet.shopMoney && t.amountSet.shopMoney.amount) > 0)) err(['order', 'transactions'], 'Transactions Amount must be greater than zero for sale transactions');
  });
  // Cliente: como Shopify, un teléfono que ya es de otro cliente se rechaza (simulado con +18295550199).
  const cu = o.customer && o.customer.toUpsert;
  if (cu && cu.phone && !/^\+\d{8,15}$/.test(cu.phone)) err(['order', 'customer', 'toUpsert', 'phone'], 'Phone is invalid');
  if (cu && cu.phone === '+18295550199') err(['order', 'customer', 'toUpsert', 'phone'], 'Phone has already been taken');
  if (errs.length) return { orderCreate: { order: null, userErrors: errs } };

  const orders = loadOrders();
  const n = orders.length + 1;
  const token = require('node:crypto').randomBytes(16).toString('hex');
  const order = {
    id: `gid://shopify/Order/${5900000000000 + n}`,
    name: `#${1000 + n}`,
    statusPageUrl: `https://${SHOP}/90000001/orders/${token}/authenticate?key=e2e${token.slice(0, 8)}`,
    createdAt: new Date().toISOString(),
    input: vars,
  };
  orders.push(order);
  fs.writeFileSync(ORDERS_FILE, JSON.stringify(orders, null, 2));
  return { orderCreate: { order: { id: order.id, name: order.name }, userErrors: [] } };
}

function shopifyGraphql(body) {
  const q = String(body.query || '');
  const v = body.variables || {};
  if (/\borderCreate\s*\(/.test(q)) {
    // Como Shopify de verdad: el cliente sin correo ni id rechaza TODA la llamada (error general).
    const cu = v.order && v.order.customer && v.order.customer.toUpsert;
    if (cu && !cu.email && !cu.id) return { op: 'orderCreate', errors: [{ message: 'OrderCreateUpsertCustomerAttributesInput requires at least one of id, email' }] };
    return { op: 'orderCreate', data: orderCreate(v) };
  }
  if (/\bproductVariant\s*\(/.test(q)) return { op: 'productVariant', data: { productVariant: variantNode(v.id) } };
  if (/\bproduct\s*\(\s*id/.test(q)) return { op: 'product', data: { product: productNode(v.id) } };
  if (/\border\s*\(\s*id/.test(q)) return { op: 'order', data: { order: orderById(v.id) } };
  if (/codeDiscountNodeByCode/.test(q)) return { op: 'codeDiscountNodeByCode', data: { codeDiscountNodeByCode: null } };
  if (/primaryDomain/.test(q)) return { op: 'shop', data: { shop: { primaryDomain: { url: `https://${SHOP}` } } } };
  if (/\bnodes\s*\(\s*ids/.test(q)) {
    // El panel pide productos (nombre, precio y fotos); la API, variantes.
    const node = (id) => (/on Product\b/.test(q) && id === FIX.PRODUCT_GID
      ? { id, title: FIX.PRODUCT_TITLE, variants: { nodes: [{ price: FIX.PRICE }] }, images: { nodes: [{ url: FIX.IMAGE }, { url: FIX.IMAGE.replace(/\.jpg$/, '-2.jpg') }] } }
      : variantNode(id));
    return { op: 'nodes', data: { nodes: (v.ids || []).map(node) } };
  }
  return null;
}

async function mockShopify(u, method, headers, rawBody) {
  // Admin GraphQL
  if (/^\/admin\/api\/[\w-]+\/graphql\.json$/.test(u.pathname) && method === 'POST') {
    const body = tryJson(rawBody || '{}');
    if (u.hostname !== SHOP) {
      record('shopify.jsonl', { op: 'unknown-shop', host: u.hostname, status: 404 });
      return json({ errors: 'Not Found' }, 404);
    }
    if (headers.get('x-shopify-access-token') !== TOKEN) {
      record('shopify.jsonl', { op: 'auth', status: 401, error: 'token incorrecto' });
      return json({ errors: '[API] Invalid API key or access token (unrecognized login or wrong password)' }, 401);
    }
    const r = shopifyGraphql(body);
    if (!r) {
      record('shopify.jsonl', { op: 'UNMOCKED', status: 200, query: String(body.query).slice(0, 400), variables: body.variables });
      return json({ errors: [{ message: 'E2E: operación de Shopify no simulada' }] });
    }
    record('shopify.jsonl', { op: r.op, status: 200, apiVersion: u.pathname.split('/')[3], variables: body.variables, query: String(body.query).replace(/\s+/g, ' ').slice(0, 300), response: r.data ?? null, errors: r.errors });
    if (r.errors) return json({ errors: r.errors, extensions: throttle() });
    return json({ data: r.data, extensions: throttle() });
  }
  // Página pública del producto (ofertas de la página): sin caja de ofertas.
  if (method === 'GET' && u.pathname === `/products/${FIX.PRODUCT_HANDLE}`) {
    record('shopify.jsonl', { op: 'storefront-page', status: 200, url: u.href });
    return new Response(`<!doctype html><html><head><script>var Shopify = Shopify || {}; Shopify.shop = "${SHOP}";</script></head>`
      + `<body><main><h1>${FIX.PRODUCT_TITLE}</h1>${pageBox()}<form action="/cart/add"><input name="id" value="${FIX.VARIANT_ID}"><button type="submit">Agregar</button></form></main></body></html>`,
      { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
  if (method === 'GET' && u.pathname === '/cart.js') {
    record('shopify.jsonl', { op: 'cart.js', status: 200 });
    return json({ token: '', total_price: 0, items: [] });
  }
  record('shopify.jsonl', { op: 'UNMOCKED-HTTP', status: 404, method, url: u.href });
  return new Response('Not Found', { status: 404 });
}

/** Caja de ofertas propia de la página (solo si la prueba la pide en $E2E_OUT/page-box.json). */
function pageBox() {
  try {
    const rows = JSON.parse(fs.readFileSync(path.join(OUT, 'page-box.json'), 'utf8'));
    return rows.map((r) => `<label><input type="radio" name="qty" value="${r.qty}"> ${r.qty} unidades RD$${(r.cents / 100).toLocaleString('en-US')}</label>`).join('');
  } catch { return ''; }
}

/* ─────────────── fetch global ─────────────── */

globalThis.fetch = async function e2eFetch(input, init = {}) {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const u = new URL(urlStr);
  const method = String(init.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));

  if (LOCAL.has(u.hostname)) return realFetch(input, init);

  const rawBody = await readBody(input, init);

  if (u.hostname === SHOP || u.hostname.endsWith('.myshopify.com')) {
    return mockShopify(u, method, headers, rawBody);
  }

  if (u.hostname === 'graph.facebook.com') {
    const m = u.pathname.match(/^\/(v[\d.]+)\/(\d+)\/events$/);
    record('meta-capi.jsonl', {
      method, path: u.pathname, apiVersion: m?.[1] ?? null, pixelId: m?.[2] ?? null,
      accessToken: u.searchParams.get('access_token'), contentType: headers.get('content-type'),
      body: tryJson(rawBody),
    });
    return json({ events_received: 1, messages: [], fbtrace_id: 'E2E-FAKE-TRACE' });
  }

  record('blocked.jsonl', { via: 'fetch', method, url: u.href });
  throw new TypeError(`fetch failed (E2E: host ${u.hostname} bloqueado; nada sale a internet)`);
};

/* ─────────────── http/https hacia fuera: bloqueados ─────────────── */

function guard(mod, scheme) {
  for (const fn of ['request', 'get']) {
    const orig = mod[fn];
    mod[fn] = function guarded(...args) {
      let host = '';
      try {
        const a = args[0];
        if (typeof a === 'string' || a instanceof URL) host = new URL(String(a)).hostname;
        else if (a && typeof a === 'object') host = a.hostname || (a.host || '').split(':')[0];
        if (!host && args[1] && typeof args[1] === 'object') host = args[1].hostname || (args[1].host || '').split(':')[0];
      } catch { /* sin host */ }
      if (!host || LOCAL.has(host)) return orig.apply(this, args);
      record('blocked.jsonl', { via: `${scheme}.${fn}`, host });
      // Se manda a un puerto local cerrado: el llamador recibe un error de conexión normal.
      const cb = args.find((x) => typeof x === 'function');
      return orig.call(this, { host: '127.0.0.1', port: 9, path: '/', method: 'GET' }, cb);
    };
  }
}
guard(http, 'http');
guard(https, 'https');

record('preload.jsonl', { event: 'preload-ok', pid: process.pid });
