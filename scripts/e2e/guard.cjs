#!/usr/bin/env node
/**
 * E2E «protección del pedido» (API real, Postgres, Redis y worker locales):
 *  · Teléfonos: SOLO República Dominicana (809/829/849) y Estados Unidos (con
 *    Puerto Rico) hacen pedido; Canadá, otros países del +1, números gratuitos,
 *    códigos que no existen, de menos o de más dígitos: el pedido NO se hace.
 *    El mensaje le dice al cliente qué escribir.
 *  · El widget usa la misma regla (validateField) que el servidor.
 *  · Lista negra de Figui: apagada, el número bloqueado SÍ pide; encendida, NO
 *    pide (y los demás sí). Un número mal escrito tampoco queda como contacto.
 *
 *   E2E_TEST=guard bash scripts/e2e/run.sh
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const FIX = require('./mocks/fixtures.cjs');

const ROOT = path.resolve(__dirname, '../..');
const OUT = process.env.E2E_OUT;
const API_PORT = Number(process.env.E2E_API_PORT);
const SHOP = process.env.E2E_SHOP_DOMAIN;
const SEED = JSON.parse(fs.readFileSync(path.join(OUT, 'seed.json'), 'utf8'));
const { PrismaClient } = require(path.join(ROOT, 'node_modules/@prisma/client'));
const prisma = new PrismaClient();
const contracts = require(path.join(ROOT, 'packages/contracts/dist/index.js'));
const esbuild = require(path.join(ROOT, 'node_modules/.pnpm/node_modules/esbuild'));

const results = [];
function check(ok, label, detail) {
  results.push({ ok: !!ok, label });
  console.log(`${ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m'}  ${label}${detail ? ` — ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hash = (v) => crypto.createHmac('sha256', process.env.PII_HASH_PEPPER).update(v.trim().toLowerCase()).digest('hex');

let ipN = 10;
async function post(route, body) {
  const url = `http://127.0.0.1:${API_PORT}/apps/cod/${route}?shop=${encodeURIComponent(SHOP)}&k=${encodeURIComponent(SEED.storefrontKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `200.88.30.${ipN++}`, 'user-agent': 'Mozilla/5.0 (E2E guard)' },
    body: JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* sin cuerpo */ }
  return { status: res.status, json };
}

function order(phone, extra = {}) {
  return {
    formId: SEED.formId, formVersionId: SEED.formVersionId, idempotencyKey: crypto.randomUUID(),
    variantId: FIX.VARIANT_GID, qty: 1, acceptedAddons: [], location: null, fillMs: 9000,
    fields: {
      fullName: 'María Gómez', phone, province: 'DO-32', city: 'Santo Domingo Este',
      address: 'Calle 5 #10, Los Mina, frente al parque', confirm: 'true', location: 'manual',
    },
    ...extra,
  };
}

async function setBlacklistToggle(on) {
  const shop = await prisma.shop.findUnique({ where: { id: SEED.shopId } });
  const settings = { ...(shop.settings || {}) };
  settings.antifraud = { ...(settings.antifraud || {}), blockFiguiBlacklist: on };
  await prisma.shop.update({ where: { id: SEED.shopId }, data: { settings } });
  await sleep(61_000); // los ajustes de la tienda se guardan 1 minuto en memoria: el cambio se aplica en 1 minuto
}

async function main() {
  console.log('\n── Teléfonos (regla compartida, sin servidor) ──');
  const accept = ['809 223 4567', '(829) 555-1234', '+1 849 555 1234', '18095551234', '305 555 1234', '+1 (212) 555-7788', '787 555 1234', '939-555-1234'];
  const reject = ['416 555 1234', '876 555 1234', '242 555 1234', '890 555 1234', '800 555 1234', '809 123 4567', '809 555 123', '1809555123456', '911 555 1234', '809 911 1234', ''];
  for (const n of accept) check(contracts.isAcceptedPhone(n), `Se acepta «${n}»`, contracts.acceptedPhoneE164(n));
  for (const n of reject) check(!contracts.isAcceptedPhone(n), `No se acepta «${n || '(vacío)'}»`);
  check(contracts.acceptedPhoneE164('1 (829) 555-1234') === '+18295551234', 'Queda en el formato de Shopify (+1 y 10 dígitos)');

  // El widget usa exactamente la misma regla.
  // (se compila aquí mismo el archivo del widget, con lo que usa de @cod/contracts)
  const outFile = path.join(OUT, 'validate.cjs');
  esbuild.buildSync({ entryPoints: [path.join(ROOT, 'apps/widget/src/core/validate.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: outFile, logLevel: 'silent', absWorkingDir: path.join(ROOT, 'apps/widget') });
  const { validateField } = require(outFile);
  const phoneField = { type: 'phone', label: 'WhatsApp', required: true, validation: {} };
  check(validateField(phoneField, '416 555 1234') === contracts.PHONE_ERROR_MESSAGE, 'El formulario avisa al cliente con un número de Canadá', validateField(phoneField, '416 555 1234'));
  check(validateField(phoneField, '829 555 1234') === null, 'El formulario deja pasar un 829');
  check(validateField(phoneField, '305 555 1234') === null, 'El formulario deja pasar un número de Estados Unidos');

  console.log('\n── Pedidos por la API ──');
  const ok = [['829 555 0101', 'RD (829)'], ['849 555 0102', 'RD (849)'], ['305 555 0103', 'Estados Unidos (305)'], ['787 555 0104', 'Puerto Rico (787)']];
  const okIds = [];
  for (const [n, label] of ok) {
    const r = await post('submit', order(n));
    check(r.status === 201 && r.json?.ok, `Pedido con número de ${label}: se hace`, `${r.status} ${r.json?.message ?? ''}`);
    if (r.json?.submissionId) okIds.push(r.json.submissionId);
  }
  const bad = [['416 555 0201', 'Canadá (416)'], ['876 555 0202', 'Jamaica (876)'], ['890 555 0203', 'código que no existe (890)'], ['800 555 0204', 'número gratuito (800)'], ['809 555 020', '9 dígitos'], ['8095550205999', '13 dígitos']];
  for (const [n, label] of bad) {
    const r = await post('submit', order(n));
    check(r.status === 400 && r.json?.message === contracts.PHONE_ERROR_MESSAGE, `Pedido con ${label}: NO se hace y se le dice qué escribir`, `${r.status} ${r.json?.message ?? ''}`);
  }
  const before = await prisma.submission.count({ where: { shopId: SEED.shopId } });
  check(before === okIds.length, 'Solo quedaron guardados los pedidos con número bueno', `${before} de ${okIds.length}`);

  // El worker los crea en Shopify (simulado).
  const until = Date.now() + 20_000;
  let confirmed = 0;
  while (Date.now() < until) {
    confirmed = await prisma.submission.count({ where: { id: { in: okIds }, status: 'CONFIRMED' } });
    if (confirmed === okIds.length) break;
    await sleep(500);
  }
  check(confirmed === okIds.length, 'Los pedidos buenos llegan a Shopify', `${confirmed}/${okIds.length}`);

  // Contacto (pedido abandonado): un número mal escrito no se guarda.
  const leadsBefore = await prisma.lead.count({ where: { shopId: SEED.shopId } });
  await post('lead', { formId: SEED.formId, sessionId: crypto.randomUUID(), phone: '416 555 0301', name: 'Juan' });
  await post('lead', { formId: SEED.formId, sessionId: crypto.randomUUID(), phone: '829 555 0302', name: 'Ana' });
  await sleep(500);
  const leadsAfter = await prisma.lead.count({ where: { shopId: SEED.shopId } });
  check(leadsAfter - leadsBefore === 1, 'Contactos: el número de RD se guarda y el de Canadá no', `${leadsAfter - leadsBefore} guardado(s)`);

  console.log('\n── Lista negra de Figui ──');
  const blocked = '+18295550401';
  await prisma.figuiBlockedPhone.create({ data: { shopId: SEED.shopId, phoneHash: hash(blocked) } });
  await setBlacklistToggle(false);
  let r = await post('submit', order('829 555 0401'));
  check(r.status === 201, 'Apagado: el cliente de la lista negra SÍ puede pedir', `${r.status} ${r.json?.message ?? ''}`);
  await setBlacklistToggle(true);
  r = await post('submit', order('(829) 555-0401', { qty: 2 }));
  check(r.status === 403 && r.json?.message === 'No podemos procesar este pedido.', 'Encendido: el cliente de la lista negra NO puede pedir', `${r.status} ${r.json?.message ?? ''}`);
  r = await post('submit', order('+1 829 555 0401', { qty: 3 }));
  check(r.status === 403, 'Encendido: tampoco escribiendo el número de otra forma (+1)', `${r.status}`);
  r = await post('submit', order('829 555 0402'));
  check(r.status === 201, 'Encendido: un cliente que NO está en la lista pide normal', `${r.status} ${r.json?.message ?? ''}`);
  const blockedSubs = await prisma.submission.count({ where: { shopId: SEED.shopId, phoneHash: hash(blocked) } });
  check(blockedSubs === 1, 'El pedido bloqueado no quedó guardado', `${blockedSubs} pedido(s) de ese número (el de cuando estaba apagado)`);
  await setBlacklistToggle(false);

  console.log('\n── Figui le pasa la lista negra al formulario (figui-api/blacklist) ──');
  process.env.FIGUI_COD_SECRET = process.env.FIGUI_COD_SECRET || crypto.randomBytes(32).toString('hex');
  const routeOut = path.join(__dirname, '.cache', 'blacklist-route.cjs'); // dentro del repo: así encuentra @prisma/client
  fs.mkdirSync(path.dirname(routeOut), { recursive: true });
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'apps/admin/app/routes/figui-api.blacklist.ts')], bundle: true, platform: 'node', format: 'cjs',
    outfile: routeOut, logLevel: 'silent', absWorkingDir: path.join(ROOT, 'apps/admin'),
    external: ['@prisma/client', 'react-router', '@shopify/*'],
  });
  const route = require(routeOut);
  const { signFiguiToken } = (() => {
    const o = path.join(__dirname, '.cache', 'figui-token.cjs');
    esbuild.buildSync({ entryPoints: [path.join(ROOT, 'apps/admin/app/lib/figui.server.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: o, logLevel: 'silent', absWorkingDir: path.join(ROOT, 'apps/admin'), external: ['@prisma/client'] });
    return require(o);
  })();
  const call = async (body, token) => {
    const res = await route.action({ request: new Request('http://admin.local/figui-api/blacklist', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }) });
    return { status: res.status, json: await res.json() };
  };
  let a = await call({ phones: ['+18095550501'] }, null);
  check(a.status === 401, 'Sin firma de Figui no se acepta la lista', `${a.status}`);
  const tok = signFiguiToken({ shop: SHOP, aud: 'cod-server' });
  a = await call({ phones: ['+18095550501', '809-555-0502', '18095550501', '416 555 0503', 'basura', 12345] }, tok);
  const rows = await prisma.figuiBlockedPhone.findMany({ where: { shopId: SEED.shopId } });
  check(a.status === 200 && a.json?.count === 3 && rows.length === 3, 'La lista se reemplaza entera (sin repetidos ni basura)', `${a.status} count=${a.json?.count} filas=${rows.length}`);
  check(rows.some((r) => r.phoneHash === hash('+18095550502')) && !rows.some((r) => r.phoneHash === hash(blocked)), 'Se guarda el hash del número (no el número) y la lista vieja se quita');
  await setBlacklistToggle(true);
  r = await post('submit', order('809 555 0502'));
  check(r.status === 403, 'Encendido: un número que llegó desde Figui no puede pedir', `${r.status}`);
  a = await call({ phones: [] }, tok);
  check(a.status === 200 && (await prisma.figuiBlockedPhone.count({ where: { shopId: SEED.shopId } })) === 0, 'Lista vacía: ya no queda nadie bloqueado');
  r = await post('submit', order('809 555 0502', { qty: 2 }));
  check(r.status === 201, 'Al salir de la lista negra, vuelve a poder pedir', `${r.status} ${r.json?.message ?? ''}`);
  await setBlacklistToggle(false);

  const failed = results.filter((x) => !x.ok);
  console.log(`\n${failed.length ? '\x1b[31m' : '\x1b[32m'}${results.length - failed.length}/${results.length} comprobaciones OK\x1b[0m`);
  await prisma.$disconnect();
  process.exit(failed.length ? 1 : 0);
}

main().catch(async (e) => { console.error(e); await prisma.$disconnect().catch(() => {}); process.exit(1); });
