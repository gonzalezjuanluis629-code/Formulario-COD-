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
 *  · Baja probabilidad de entrega (lista de Figui): igual, con su propio botón.
 *  · «¿Necesitas ayuda?» nunca sale a quien no puede pedir (bloqueado).
 *    Cada intento bloqueado queda en «Pedidos» como Bloqueado con el motivo,
 *    sin llegar a Shopify; el contacto queda marcado (Figui no lo trata como
 *    abandonado) y la tienda puede crear el pedido igual.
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
/** Descifra la PII de un pedido (misma clave por tienda que la API: apps/admin/app/lib/crypto.server.ts). */
function decryptForShop(shopId, blob) {
  const key = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(process.env.MASTER_ENCRYPTION_KEY, 'base64'), Buffer.from(shopId), Buffer.from('cod-shop-key'), 32));
  const d = crypto.createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
  d.setAuthTag(blob.subarray(12, 28));
  return Buffer.concat([d.update(blob.subarray(28)), d.final()]).toString('utf8');
}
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

async function setBlacklistToggle(on, low = false, medium = false, few = false) {
  const shop = await prisma.shop.findUnique({ where: { id: SEED.shopId } });
  const settings = { ...(shop.settings || {}) };
  settings.antifraud = { ...(settings.antifraud || {}), blockFiguiBlacklist: on, blockFiguiLowDelivery: low, blockFiguiMediumDelivery: medium, blockFiguiFewHistory: few };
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

  console.log('\n── «¿Necesitas ayuda?» no sale a quien no puede pedir (navegador) ──');
  {
    const helpOut = path.join(OUT, 'help.js');
    esbuild.buildSync({ stdin: { contents: "import { setupHelp } from './src/ui/help'; window.setupHelp = setupHelp;", resolveDir: path.join(ROOT, 'apps/widget'), loader: 'ts' }, bundle: true, format: 'iife', outfile: helpOut, logLevel: 'silent', absWorkingDir: path.join(ROOT, 'apps/widget') });
    const { chromium } = require('playwright');
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await page.setContent('<div id="root"><form class="cod-form"></form></div>');
    await page.addScriptTag({ path: helpOut });
    const run = (blockedBefore, blockedAfter) => page.evaluate(([b1, b2]) => {
      document.getElementById('root').innerHTML = '<form class="cod-form"></form>';
      const fails = []; const nohelp = [];
      const state = {
        values: { fullName: 'Ana', phone: '8095550000' }, failedSubmits: 0, startedPerf: performance.now(), noHelp: b1,
        onSubmitFail: (fn) => fails.push(fn), onNoHelp: (fn) => nohelp.push(fn),
      };
      const config = { fields: [], product: { title: 'Producto' }, settings: { confirmation: {}, helpBanner: {
        enabled: true, phone: '18095551234', title: '¿Necesitas ayuda?', text: 'x', button: 'Escribir', message: 'Hola {producto}', colors: {},
        rules: { failedSubmits: { enabled: true, times: 2 }, timeOnForm: { enabled: false, seconds: 60 } },
      } } };
      window.setupHelp(document.getElementById('root'), config, state);
      const fail = () => { state.failedSubmits += 1; fails.forEach((f) => f([])); };
      fail(); fail();
      const shown = !!document.querySelector('.cod-help');
      if (b2) { state.noHelp = true; nohelp.forEach((f) => f()); }
      return { shown, after: !!document.querySelector('.cod-help') };
    }, [blockedBefore, blockedAfter]);
    const normal = await run(false, false);
    check(normal.shown && normal.after, 'Un cliente normal que falla 2 veces sí ve «¿Necesitas ayuda?»');
    const blockedRun = await run(true, false);
    check(!blockedRun.shown, 'Un cliente bloqueado nunca ve «¿Necesitas ayuda?»');
    const late = await run(false, true);
    check(late.shown && !late.after, 'Si se entera de que está bloqueado con el aviso a la vista, el aviso se quita');
    await browser.close();
  }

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
  check(r.json?.code === 'blocked', 'El formulario sabe que está bloqueado (para no mostrarle «¿Necesitas ayuda?»), sin decirle el motivo', `${r.json?.code}`);
  let lr = await post('lead', { formId: SEED.formId, sessionId: crypto.randomUUID(), phone: '829 555 0401', name: 'María' });
  check(lr.status === 201 && lr.json?.noHelp === true, 'Al escribir un WhatsApp bloqueado, el formulario ya sabe que no debe ofrecer ayuda', `${lr.status} ${JSON.stringify(lr.json)}`);
  lr = await post('lead', { formId: SEED.formId, sessionId: crypto.randomUUID(), phone: '829 555 0499', name: 'Ana' });
  check(lr.status === 201 && !lr.json?.noHelp, 'A un cliente que sí puede pedir se le sigue ofreciendo ayuda', `${lr.status} ${JSON.stringify(lr.json)}`);
  r = await post('submit', order('+1 829 555 0401', { qty: 3 }));
  check(r.status === 403, 'Encendido: tampoco escribiendo el número de otra forma (+1)', `${r.status}`);
  r = await post('submit', order('829 555 0402'));
  check(r.status === 201, 'Encendido: un cliente que NO está en la lista pide normal', `${r.status} ${r.json?.message ?? ''}`);
  const subsOf = (h, where = {}) => prisma.submission.findMany({ where: { shopId: SEED.shopId, phoneHash: h, ...where } });
  const realSubs = await subsOf(hash(blocked), { status: { not: 'REJECTED' } });
  check(realSubs.length === 1, 'El pedido bloqueado no se hizo', `${realSubs.length} pedido(s) de ese número (el de cuando estaba apagado)`);
  let blockedRows = await subsOf(hash(blocked), { status: 'REJECTED' });
  check(blockedRows.length === 2 && blockedRows.every((x) => x.riskFlags.includes('FIGUI_BLACKLIST') && /lista negra/.test(x.lastError ?? '')),
    'Cada intento queda en Pedidos como «Bloqueado: está en la lista negra»', `${blockedRows.length} intento(s)`);
  await sleep(3000);
  const notSent = await prisma.outboxEvent.count({ where: { shopId: SEED.shopId, type: 'ORDER_CREATE', payload: { path: ['submissionId'], equals: blockedRows[0]?.id ?? '-' } } });
  check(notSent === 0 && blockedRows.every((x) => !x.shopifyOrderId), 'El intento bloqueado no se manda a Shopify');
  // El mismo envío repetido (el cliente vuelve a tocar «Pedir»): sigue bloqueado y no se anota dos veces.
  const again = order('829 555 0401', { qty: 4 });
  await post('lead', { formId: SEED.formId, sessionId: again.idempotencyKey, phone: '829 555 0401', name: 'María' });
  await sleep(500);
  const r1 = await post('submit', again);
  const r2 = await post('submit', again);
  blockedRows = await subsOf(hash(blocked), { status: 'REJECTED' });
  check(r1.status === 403 && r2.status === 403 && blockedRows.length === 3, 'Tocar «Pedir» dos veces: sigue bloqueado y queda un solo intento', `${r1.status}/${r2.status}, ${blockedRows.length} intentos`);
  await sleep(500);
  const lead = await prisma.lead.findUnique({ where: { sessionId: again.idempotencyKey } });
  check(lead?.blockedAt && lead.blockedReason === 'FIGUI_BLACKLIST' && !lead.submittedAt, 'El contacto queda marcado como bloqueado (no como abandonado ni como enviado)', `${lead?.blockedReason}`);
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

  console.log('\n── Baja probabilidad de entrega (lista de Figui) ──');
  const low = '+18095550601';
  a = await call({ phones: ['+18095550699'], lowDelivery: ['809-555-0601', '+18095550602', 'basura'] }, tok);
  const lowRows = await prisma.figuiLowDeliveryPhone.findMany({ where: { shopId: SEED.shopId } });
  check(a.status === 200 && a.json?.lowDeliveryCount === 2 && lowRows.length === 2 && lowRows.some((x) => x.phoneHash === hash(low)),
    'Figui pasa la lista de baja probabilidad (solo el hash, sin basura)', `${a.status} count=${a.json?.lowDeliveryCount} filas=${lowRows.length}`);
  a = await call({ phones: ['+18095550699'] }, tok);
  check(a.status === 200 && (await prisma.figuiLowDeliveryPhone.count({ where: { shopId: SEED.shopId } })) === 2, 'Si Figui solo manda la lista negra, la de baja probabilidad no se borra');
  a = await call({ phones: [], lowDelivery: 'x' }, tok);
  check(a.status === 400, 'Una lista de baja probabilidad mal formada se rechaza', `${a.status}`);
  await setBlacklistToggle(true, false);
  r = await post('submit', order('809 555 0601'));
  check(r.status === 201, 'Solo la lista negra encendida: el de baja probabilidad SÍ puede pedir', `${r.status} ${r.json?.message ?? ''}`);
  await setBlacklistToggle(false, true);
  const lowOrder = order('809 555 0601', { qty: 2 });
  r = await post('submit', lowOrder);
  check(r.status === 403 && r.json?.message === 'No podemos procesar este pedido.', 'Encendido: el cliente con baja probabilidad de entrega NO puede pedir', `${r.status} ${r.json?.message ?? ''}`);
  r = await post('submit', order('809 555 0699'));
  check(r.status === 201, 'Solo baja probabilidad encendida: el de la lista negra SÍ puede pedir', `${r.status} ${r.json?.message ?? ''}`);
  r = await post('submit', order('809 555 0603'));
  check(r.status === 201, 'Encendido: un cliente que no está en la lista pide normal', `${r.status} ${r.json?.message ?? ''}`);
  const lowBlocked = await subsOf(hash(low), { status: 'REJECTED' });
  check(lowBlocked.length === 1 && lowBlocked[0].riskFlags.includes('FIGUI_LOW_DELIVERY') && lowBlocked[0].lastError === 'Cliente bloqueado por baja probabilidad de entrega (Figui).',
    'Queda en Pedidos: «Cliente bloqueado por baja probabilidad de entrega»', lowBlocked[0]?.lastError);
  const pii = lowBlocked[0] ? JSON.parse(decryptForShop(SEED.shopId, Buffer.from(lowBlocked[0].customerDataEnc))) : {};
  check(pii.firstName === 'María' && pii.phoneE164 === low && lowBlocked[0].totals?.totalCents > 0 && lowBlocked[0].items?.length >= 1,
    'El intento guarda nombre, teléfono, productos y total (para verlo en Pedidos)', `${pii.firstName} ${pii.phoneE164} ${lowBlocked[0]?.totals?.totalCents}`);
  // La tienda decide crearlo igual (lo mismo que hace el botón «Crear el pedido igual»).
  await prisma.$transaction([
    prisma.submission.update({ where: { id: lowBlocked[0].id }, data: { status: 'PENDING', lastError: null } }),
    prisma.outboxEvent.create({ data: { shopId: SEED.shopId, type: 'ORDER_CREATE', payload: { submissionId: lowBlocked[0].id } } }),
  ]);
  const until2 = Date.now() + 20_000;
  let forced = null;
  while (Date.now() < until2) {
    forced = await prisma.submission.findUnique({ where: { id: lowBlocked[0].id } });
    if (forced?.status === 'CONFIRMED') break;
    await sleep(500);
  }
  check(forced?.status === 'CONFIRMED' && forced.shopifyOrderId, '«Crear el pedido igual»: el pedido llega a Shopify', `${forced?.status}`);
  await call({ phones: [], lowDelivery: [] }, tok);
  r = await post('submit', order('809 555 0601', { qty: 3 }));
  check(r.status === 201, 'Al salir de la lista de baja probabilidad, vuelve a poder pedir', `${r.status} ${r.json?.message ?? ''}`);

  console.log('\n── Por nivel: baja, media y poco historial ──');
  const med = '+18095550701', few = '+18095550702', both = '+18095550703';
  a = await call({ phones: [], lowDelivery: [low, both], mediumDelivery: [med, both], fewHistory: [few] }, tok);
  const lv = Object.fromEntries((await prisma.figuiLowDeliveryPhone.findMany({ where: { shopId: SEED.shopId } })).map((x) => [x.phoneHash, x.level]));
  check(a.status === 200 && a.json?.lowDeliveryCount === 2 && a.json?.mediumDeliveryCount === 1 && a.json?.fewHistoryCount === 1,
    'Figui manda los tres niveles', `${a.status} baja=${a.json?.lowDeliveryCount} media=${a.json?.mediumDeliveryCount} poco=${a.json?.fewHistoryCount}`);
  check(lv[hash(low)] === 'LOW' && lv[hash(med)] === 'MEDIUM' && lv[hash(few)] === 'FEW' && lv[hash(both)] === 'LOW', 'Cada número queda con un solo nivel (el más bajo)');
  // Solo «baja» encendida (sigue así desde arriba): media y poco historial piden.
  r = await post('submit', order('809 555 0701'));
  check(r.status === 201, 'Solo baja: el de probabilidad media SÍ puede pedir', `${r.status}`);
  r = await post('submit', order('809 555 0702'));
  check(r.status === 201, 'Solo baja: el de poco historial SÍ puede pedir', `${r.status}`);
  await setBlacklistToggle(false, false, true, true);
  r = await post('submit', order('809 555 0701', { qty: 2 }));
  check(r.status === 403, 'Media encendida: el de probabilidad media NO puede pedir', `${r.status}`);
  r = await post('submit', order('809 555 0702', { qty: 2 }));
  check(r.status === 403, 'Poco historial encendido: el de poco historial sin recibir NO puede pedir', `${r.status}`);
  r = await post('submit', order('809 555 0601', { qty: 4 }));
  check(r.status === 201, 'Baja apagada: el de baja probabilidad SÍ puede pedir', `${r.status}`);
  const medRow = (await subsOf(hash(med), { status: 'REJECTED' }))[0];
  const fewRow = (await subsOf(hash(few), { status: 'REJECTED' }))[0];
  check(medRow?.riskFlags.includes('FIGUI_MEDIUM_DELIVERY') && medRow.lastError === 'Cliente bloqueado por probabilidad de entrega media (Figui).', 'Queda en Pedidos con su motivo (media)', medRow?.lastError);
  check(fewRow?.riskFlags.includes('FIGUI_FEW_HISTORY') && /poco historial/.test(fewRow.lastError ?? ''), 'Queda en Pedidos con su motivo (poco historial)', fewRow?.lastError);
  await call({ phones: [], lowDelivery: [], mediumDelivery: [], fewHistory: [] }, tok);
  await setBlacklistToggle(false, false);

  const failed = results.filter((x) => !x.ok);
  console.log(`\n${failed.length ? '\x1b[31m' : '\x1b[32m'}${results.length - failed.length}/${results.length} comprobaciones OK\x1b[0m`);
  await prisma.$disconnect();
  process.exit(failed.length ? 1 : 0);
}

main().catch(async (e) => { console.error(e); await prisma.$disconnect().catch(() => {}); process.exit(1); });
