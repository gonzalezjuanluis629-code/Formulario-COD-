/**
 * Semilla del E2E local: una tienda FALSA (demo-test.myshopify.com) con su app
 * custom, token cifrado, formulario publicado y asignado a un producto falso.
 * Se corre sobre una base recién creada (run.sh la borra y la vuelve a crear).
 *
 * Usa la misma derivación de claves que la API (HKDF por tienda + AES-256-GCM).
 */
const path = require('node:path');
const crypto = require('node:crypto');
const fs = require('node:fs');

const ROOT = path.resolve(__dirname, '../..');
const { PrismaClient } = require(path.join(ROOT, 'node_modules/@prisma/client'));
const { FieldSchema } = require(path.join(ROOT, 'packages/contracts/dist/index.js'));
const { DO_PROVINCES } = require(path.join(ROOT, 'packages/geo/dist/index.js'));
const FIX = require('./mocks/fixtures.cjs');

function encrypt(keyId, plain) {
  const master = Buffer.from(process.env.MASTER_ENCRYPTION_KEY, 'base64');
  const key = Buffer.from(crypto.hkdfSync('sha256', master, Buffer.from(keyId), Buffer.from('cod-shop-key'), 32));
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}

/** Igual que apps/api/src/shared/storefront/storefront-key.ts */
function storefrontKey(domain) {
  const master = Buffer.from(process.env.MASTER_ENCRYPTION_KEY, 'base64');
  return crypto.createHmac('sha256', master).update(`cod-storefront:${domain.toLowerCase()}`).digest('base64url').slice(0, 32);
}

// Campos como la plantilla de prisma/seed.ts, con «Ciudad / municipio» y la
// ubicación solo escrita (sin GPS: así no hace falta Google ni el mapa).
const FIELDS = [
  { key: 'fullName', type: 'text', label: 'Nombre completo', placeholder: 'Tu nombre completo',
    required: true, width: '100', order: 1, validation: { minLength: 3, maxLength: 80, regex: null, message: null } },
  { key: 'phone', type: 'phone', label: 'WhatsApp', placeholder: '809 000 0000', required: true, width: '50', order: 2 },
  { key: 'email', type: 'email', label: 'Correo', placeholder: 'tucorreo@ejemplo.com', required: false, width: '50', order: 3 },
  { key: 'location', type: 'location', label: 'Dirección de entrega', required: true, width: '100', order: 4 },
  { key: 'province', type: 'select', label: 'Provincia', placeholder: 'Selecciona tu provincia', required: true, width: '100', order: 5,
    options: DO_PROVINCES.map((p) => ({ label: p.name, value: p.code })),
    conditions: [{ field: 'locationMode', op: 'eq', value: 'manual' }] },
  { key: 'city', type: 'text', label: 'Ciudad / municipio', placeholder: 'Ej.: Santo Domingo Este', required: true, width: '100', order: 6,
    conditions: [{ field: 'locationMode', op: 'eq', value: 'manual' }] },
  { key: 'address', type: 'textarea', label: 'Dirección', placeholder: 'Calle, número, sector y punto de referencia…',
    required: true, width: '100', order: 7, validation: { minLength: 5, maxLength: 300, regex: null, message: null },
    conditions: [{ field: 'locationMode', op: 'eq', value: 'manual' }] },
  { key: 'confirm', type: 'checkbox', content: 'Confirmo que recibiré mi pedido.', label: '', required: true, width: '100', order: 8 },
].map((f) => FieldSchema.parse(f));

async function main() {
  const prisma = new PrismaClient();
  const domain = process.env.E2E_SHOP_DOMAIN;

  const app = await prisma.shopifyApp.create({
    data: {
      handle: 'e2e-demo', clientId: 'e2e_fake_client_id', clientSecretEnc: Buffer.alloc(0),
      scopes: 'write_orders,read_orders,read_products', apiVersion: '2025-07',
    },
  });
  // El secreto se cifra con la clave de la app (`app:<id>`), como en el admin.
  await prisma.shopifyApp.update({ where: { id: app.id }, data: { clientSecretEnc: encrypt(`app:${app.id}`, process.env.E2E_APP_SECRET) } });

  const shopId = 'shop_e2e_demo';
  await prisma.shop.create({
    data: {
      id: shopId,
      domain,
      shopifyAppId: app.id,
      accessTokenEnc: encrypt(shopId, process.env.E2E_SHOPIFY_TOKEN),
      scopes: 'write_orders,read_orders,read_products',
      name: 'Demo Test (E2E)',
      email: 'e2e@example.invalid',
      currency: 'DOP',
      countryCode: 'DO',
      settings: {
        defaultShippingCents: FIX.SHIPPING_CENTS,
        location: { gpsEnabled: false, manualEnabled: true },
        tracking: {
          metaPixelId: process.env.E2E_PIXEL_ID,
          metaCapiToken: 'FAKE_TOKEN',
          metaTestCode: 'TEST_E2E',
          // Otro píxel de la tienda (como el de la app de Shopify) con su token.
          extraMetaPixels: [{ pixelId: '1183865280645378', capiToken: 'FAKE_TOKEN_2' }],
          purchaseEventName: 'Purchase',
        },
      },
    },
  });

  const form = await prisma.form.create({
    data: { shopId, name: 'Formulario E2E', status: 'ACTIVE', displayMode: 'POPUP' },
  });
  const version = await prisma.formVersion.create({
    data: { formId: form.id, version: 1, schema: FIELDS, publishedAt: new Date(), createdBy: 'e2e' },
  });
  await prisma.form.update({ where: { id: form.id }, data: { currentVersionId: version.id } });
  await prisma.formAssignment.create({
    data: { formId: form.id, type: 'PRODUCT', value: FIX.PRODUCT_GID, label: FIX.PRODUCT_TITLE },
  });

  const info = { shopId, appId: app.id, formId: form.id, formVersionId: version.id, storefrontKey: storefrontKey(domain) };
  fs.writeFileSync(path.join(process.env.E2E_OUT, 'seed.json'), JSON.stringify(info, null, 2));
  console.log(`✓ Tienda falsa ${domain} sembrada (formulario ${form.id}, producto ${FIX.PRODUCT_GID})`);
  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
