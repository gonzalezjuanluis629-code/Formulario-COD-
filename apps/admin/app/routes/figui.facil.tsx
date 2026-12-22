import { useEffect, useMemo, useState, type HTMLAttributes, type ReactNode } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS as DndCSS } from '@dnd-kit/utilities';
import { Banner, Frame } from '@shopify/polaris';
import { SavedToast } from '../components/SavedToast';
import { Link, redirect, useFetcher, useLoaderData } from 'react-router';
import type { ActionFunctionArgs, LoaderFunctionArgs } from 'react-router';
import {
  AddonSchema, FieldSchema, LocationConfigSchema, OfferSchema, ShopSettingsSchema, ThemeTokensSchema, type Field, type Offer, type ThemeTokens,
} from '@cod/contracts';
import { requireShop } from '../lib/shop.server';
import { pickResources } from '../lib/base';
import { productInfo } from '../lib/products.server';
import { newField } from '../lib/defaults';
import { db } from '../db.server';
import { Preview } from '../features/builder/Preview';
import { OfferPhoto } from '../features/offers/OfferPhoto';
import { FieldSettings } from '../features/builder/FieldSettings';
import { DesignPanel } from '../features/builder/DesignPanel';
import { ADDABLE_TYPES, CONTENT_TYPES, FIELD_META, GROUPS } from '../features/builder/fieldMeta';
import { IconPicker } from '../components/IconPicker';
import { DisplayPicker, type DisplayMode } from '../components/DisplayPicker';
import {
  PersonIcon, PhoneIcon, EmailIcon, HomeIcon, LocationIcon, NoteIcon, CheckboxIcon, ListBulletedIcon,
  ChevronUpIcon, DragHandleIcon, DeleteIcon, XIcon, PlusIcon, CheckIcon, ViewIcon, HideIcon, ProductIcon,
  DeliveryIcon, CashDollarIcon, DiscountCodeIcon, CheckCircleIcon, PageIcon, ChatIcon, SaveIcon, ColorIcon, AdjustIcon, ButtonIcon,
  ShieldCheckMarkIcon, ShieldNoneIcon, ReceiptIcon,
} from '@shopify/polaris-icons';

type Ico = typeof PersonIcon;
/** Icono del sistema (mismo trazo y tamaño en todo el editor). */
const Ic = ({ s: S, size = 20 }: { s: Ico; size?: number }) => <S className="ef-ic" width={size} height={size} aria-hidden focusable="false" />;

/** El orden real de cada dato es `order` (lo usa la vista previa y el formulario): se rehace en cada cambio. */
const reindex = (list: Field[]) => list.map((f, i) => (f.order === i + 1 ? f : { ...f, order: i + 1 }));
/** Primero lo que va arriba del botón «Finalizar pedido» y luego lo que va debajo (mismo orden). */
const arrange = (list: Field[]) => [...list.filter((f) => !f.belowSubmit), ...list.filter((f) => f.belowSubmit)];
/** Fila fija del botón «Finalizar pedido» en la lista: lo que quede debajo sale debajo del botón. */
const SUBMIT_ROW = '__submit__';
/** Rehace la lista a partir del orden que se ve (con la fila del botón en medio). */
const fromOrder = (list: Field[], ids: string[]) => {
  const at = ids.indexOf(SUBMIT_ROW);
  const byKey = new Map(list.map((f) => [f.key, f]));
  return reindex(ids.flatMap((id, i) => {
    const f = byKey.get(id);
    if (!f) return [];
    const below = i > at;
    return [Boolean(f.belowSubmit) === below ? f : { ...f, belowSubmit: below }];
  }));
};
const shownIds = (list: Field[]) => [...list.filter((f) => !f.belowSubmit).map((f) => f.key), SUBMIT_ROW, ...list.filter((f) => f.belowSubmit).map((f) => f.key)];
/** Fila de las «Ofertas por cantidad»: se arrastra entre los datos (siempre arriba del botón). */
const OFFERS_ROW = '__offers__';
/** Orden que se ve: la fila de ofertas debajo del dato elegido (o arriba de todo). */
const listIds = (list: Field[], afterField: string | null) => {
  const ids = shownIds(list);
  const at = afterField && list.some((f) => f.key === afterField && !f.belowSubmit) ? ids.indexOf(afterField) + 1 : 0;
  return [...ids.slice(0, at), OFFERS_ROW, ...ids.slice(at)];
};
/** Del orden que se ve: los datos (con su lado del botón) y debajo de qué dato van las ofertas. */
const splitIds = (list: Field[], ids: string[]): { fields: Field[]; afterField: string | null } => {
  let order = [...ids];
  // Las ofertas no van debajo del botón: si la llevan ahí, queda justo encima.
  if (order.indexOf(OFFERS_ROW) > order.indexOf(SUBMIT_ROW)) {
    order = order.filter((id) => id !== OFFERS_ROW);
    order.splice(order.indexOf(SUBMIT_ROW), 0, OFFERS_ROW);
  }
  const at = order.indexOf(OFFERS_ROW);
  const prev = at > 0 ? order[at - 1] : null;
  return { fields: fromOrder(list, order.filter((id) => id !== OFFERS_ROW)), afterField: prev && prev !== SUBMIT_ROW ? prev : null };
};

/** Fila que se arrastra para cambiar el orden (solo desde el asa, para no estorbar al escribir). */
function SortableRow({ id, className, children }: { id: string; className: string; children: (handle: HTMLAttributes<HTMLElement>) => ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <li ref={setNodeRef} data-fkey={id} className={`${className}${isDragging ? ' dragging' : ''}`}
      style={{ transform: DndCSS.Translate.toString(transform), transition, position: 'relative', zIndex: isDragging ? 5 : undefined }}>
      {children({ ...attributes, ...listeners })}
    </li>
  );
}

/**
 * EDITOR FÁCIL (Figui). Tres pasos en una pantalla y un solo botón «Guardar»:
 *   1. Los datos que se piden al cliente (nombre, obligatorio, mostrar, orden).
 *   2. Los botones (textos y color).
 *   3. Precios por cantidad de cada producto («si lleva 2 → RD$ 2,950»).
 * Aquí está TODO: datos, títulos, diseño completo, dónde se muestra, precios…
 */

type PriceRow = { qty: string; price: string; image?: string };
type Coupon = { id: string | null; code: string; kind: 'PERCENTAGE' | 'FIXED'; value: string };
type AfterOrder = { title: string; message: string; target: 'none' | 'thankyou' | 'whatsapp'; phone: string; waText: string };
type ShipDraft = { mode: 'free' | 'paid'; cost: string; freeOver: string };
type Where = { displayMode: 'EMBEDDED' | 'POPUP'; active: boolean; type: 'ALL' | 'PRODUCT' | 'COLLECTION' | 'TAG' | 'VENDOR'; value: string; label: string };
type ProductPrices = {
  id: string; title: string; priceCents: number | null; rows: PriceRow[];
  /** Fotos del producto en Shopify (para elegir la de cada tarjeta). */
  images?: string[];
  /** Foto de la tarjeta «1 unidad» (diseño «En fila con foto»). Vacía = la del producto. */
  baseImage?: string;
};
const httpsOnly = (v: unknown) => (typeof v === 'string' && /^https:\/\/\S+$/i.test(v.trim()) ? v.trim().slice(0, 1000) : '');

const cents = (v: string) => Math.round((Number(String(v).replace(/[^0-9.]/g, '')) || 0) * 100);
const money = (c: number) => `RD$ ${(c / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

async function themeFor(shopId: string, themeId: string | null) {
  if (themeId) {
    const own = await db.theme.findFirst({ where: { id: themeId, shopId } });
    if (own) return own;
  }
  return (await db.theme.findFirst({ where: { shopId, isDefault: true } }))
    ?? db.theme.create({ data: { shopId, name: 'Tema por defecto', isDefault: true, tokens: {} } });
}

/** Una oferta «fácil»: un solo producto y precio total del paquete. */
/** Ofertas que el editor fácil maneja. Las que tienen provincias se editan en «Ofertas» (aquí no se tocan). */
// Con aspecto propio (colores, animación, temporizador) se edita en «Ofertas» para no perderlo aquí.
const plainStyle = (o: Offer) => !o.style.bg && !o.style.borderColor && o.style.border === 'solid' && o.style.animation === 'none' && !o.style.badgeTimer && !o.style.badgeColor;
// Con título, descripción, cinta, «marcada de inicio» o envío gratis también se
// edita en «Ofertas» (aquí no hay dónde ponerlos: al guardar se perdían).
const plainText = (o: Offer) => !o.title && !o.subtitle && !o.badge && !o.preselected && !o.freeShipping;
const isSimple = (o: Offer) => o.productIds.length === 1 && o.bundlePriceCents != null && o.minQty > 1 && o.provinces.mode === 'all' && plainStyle(o) && plainText(o);
/** La tarjeta «1 unidad» de un producto que solo lleva su foto (la maneja el editor fácil). */
const isBasePhoto = (o: Offer) => o.productIds.length === 1 && o.minQty === 1 && o.bundlePriceCents == null && !o.discountBps && !o.discountCents
  && plainText(o) && o.provinces.mode === 'all' && plainStyle(o);
const isEasy = (o: Offer) => isSimple(o) || isBasePhoto(o);

export async function loader({ request }: LoaderFunctionArgs) {
  const { shop, admin } = await requireShop(request);
  const form = await db.form.findFirst({
    where: { shopId: shop.id, status: { not: 'ARCHIVED' } },
    orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
    include: { assignments: true },
  });
  if (!form) throw redirect('/figui?lista=1');
  const as = form.assignments[0];
  const version = form.currentVersionId ? await db.formVersion.findUnique({ where: { id: form.currentVersionId } }) : null;
  const theme = await themeFor(shop.id, form.themeId);

  const rows = await db.offer.findMany({ where: { shopId: shop.id, type: 'QUANTITY' }, orderBy: { priority: 'asc' } });
  const offers = rows.map((r) => ({ row: r, o: OfferSchema.safeParse({ id: r.id, label: r.name, type: 'QUANTITY', ...(r.payload as object) }) }))
    .filter((x) => x.o.success).map((x) => ({ active: x.row.active, o: x.o.data! }));
  const simple = offers.filter((x) => x.active && isSimple(x.o));
  const bases = offers.filter((x) => x.active && isBasePhoto(x.o));
  const ids = [...new Set([...simple, ...bases].map((x) => x.o.productIds[0]!))];
  // Las demás ofertas activas (las de «Ofertas y descuentos»): también salen en la vista previa.
  const others = offers.filter((x) => x.active && !isEasy(x.o)).map((x) => x.o);
  const otherIds = [...new Set(others.flatMap((o) => o.productIds))];
  const live = await productInfo(shop, admin, [...new Set([...ids, ...otherIds])]);
  const products: ProductPrices[] = ids.map((id) => ({
    id,
    title: live.get(id)?.title ?? 'Producto',
    priceCents: live.get(id)?.priceCents ?? null,
    images: live.get(id)?.images ?? [],
    // La tarjeta de 1 unidad que solo lleva su foto (si hay una de «Ofertas y descuentos», va con las demás).
    baseImage: bases.find((x) => x.o.productIds[0] === id)?.o.image ?? '',
    rows: simple.filter((x) => x.o.productIds[0] === id).sort((a, b) => a.o.minQty - b.o.minQty)
      .map((x) => ({ qty: String(x.o.minQty), price: String((x.o.bundlePriceCents ?? 0) / 100), image: x.o.image })),
  }));
  const addonRows = await db.offer.findMany({ where: { shopId: shop.id, active: true, type: { in: ['UPSELL', 'ORDER_BUMP', 'DOWNSELL'] } }, orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }] }).catch(() => []);
  const previewAddons = addonRows.map((r) => AddonSchema.safeParse({ id: r.id, ...(r.payload as object) })).filter((x) => x.success).map((x) => x.data!);
  const previewProducts = Object.fromEntries([...live].map(([id, v]) => [id, { title: v.title, priceCents: v.priceCents, image: v.images[0] ?? null }]));
  const productImages = Object.fromEntries([...live].map(([id, v]) => [id, v.images]));
  const st = ShopSettingsSchema.parse(shop.settings ?? {});
  const discounts = await db.discount.findMany({ where: { shopId: shop.id, type: { in: ['PERCENTAGE', 'FIXED'] } }, orderBy: { name: 'asc' } });
  const coupons: Coupon[] = discounts
    .filter((d) => d.code && !((d.conditions as { productIds?: unknown[] } | null)?.productIds?.length))
    .map((d) => {
      const p = d.payload as { valueBps?: number; valueCents?: number };
      return { id: d.id, code: d.code!, kind: d.type as Coupon['kind'], value: String(d.type === 'PERCENTAGE' ? (p.valueBps ?? 0) / 100 : (p.valueCents ?? 0) / 100) };
    });
  const c = st.confirmation;

  return {
    coupons,
    ship: { mode: st.defaultShippingCents > 0 ? 'paid' : 'free', cost: st.defaultShippingCents ? String(st.defaultShippingCents / 100) : '', freeOver: st.freeShippingOverCents ? String(st.freeShippingOverCents / 100) : '' } as ShipDraft,
    after: { title: c.title, message: c.message, target: c.redirectTarget, phone: c.whatsapp.phone, waText: c.whatsapp.messageTemplate } as AfterOrder,
    formId: form.id,
    where: {
      displayMode: form.displayMode as 'EMBEDDED' | 'POPUP',
      active: form.status !== 'PAUSED',
      type: (as?.type ?? 'ALL') as Where['type'], value: as?.value ?? '', label: as?.label ?? '',
    } as Where,
    fields: ((version?.schema as Field[] | undefined) ?? []).slice().sort((a, b) => a.order - b.order),
    tokens: ThemeTokensSchema.parse(theme.tokens ?? {}),
    products,
    advancedOffers: others.length,
    // Para la vista previa: las ofertas de «Ofertas y descuentos», los extras y los productos.
    previewOffers: others, previewAddons, previewProducts, productImages,
    shipping: { defaultShippingCents: st.defaultShippingCents, freeShippingOverCents: st.freeShippingOverCents, codFeeCents: st.codFeeCents },
    // Dirección: con «Usar mi ubicación» en el mapa, o solo escribirla.
    locMode: (LocationConfigSchema.parse((shop.settings as { location?: unknown } | null)?.location ?? {}).gpsEnabled ? 'map' : 'manual') as LocMode,
    // Lista negra de Figui: si está activo, esos clientes no pueden pedir.
    blockBlacklist: st.antifraud.blockFiguiBlacklist,
    // Baja probabilidad de entrega (lista que compartieron otros e-commerce con Figui).
    blockLowDelivery: st.antifraud.blockFiguiLowDelivery,
    blockMediumDelivery: st.antifraud.blockFiguiMediumDelivery,
    blockFewHistory: st.antifraud.blockFiguiFewHistory,
  };
}

type Result = { ok: boolean; message: string };
type LocMode = 'map' | 'manual';

/**
 * Al guardar, la pantalla ya tiene lo último: no se vuelve a pedir todo al
 * servidor (menos llamadas a Shopify y nada que se pueda romper después de guardar).
 */
export function shouldRevalidate({ formMethod, defaultShouldRevalidate }: { formMethod?: string; defaultShouldRevalidate: boolean }) {
  if (formMethod && formMethod.toUpperCase() === 'POST') return false;
  return defaultShouldRevalidate;
}

export async function action({ request }: ActionFunctionArgs): Promise<Result> {
  const { shop } = await requireShop(request);
  const fd = await request.formData();
  const body = JSON.parse(String(fd.get('data') || '{}')) as {
    fields: Field[];
    tokens: unknown;
    where?: Where;
    products: ProductPrices[];
    /** Fotos de las tarjetas de «Ofertas y descuentos» (id de la oferta → enlace; vacío = la del producto). */
    otherImages?: Record<string, string>;
    ship?: ShipDraft;
    coupons?: Coupon[];
    after?: AfterOrder;
    locMode?: LocMode;
    blockBlacklist?: boolean;
    blockLowDelivery?: boolean;
    blockMediumDelivery?: boolean;
    blockFewHistory?: boolean;
  };
  const form = await db.form.findFirst({ where: { shopId: shop.id, status: { not: 'ARCHIVED' } }, orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }] });
  if (!form) return { ok: false, message: 'No se encontró el formulario.' };

  // 1) Datos que se piden → versión nueva publicada (se puede volver atrás en avanzadas).
  const parsed = FieldSchema.array().safeParse(body.fields.map((f, i) => ({ ...f, order: i + 1 })));
  if (!parsed.success) return { ok: false, message: 'Hay un dato del formulario sin nombre o con algo raro. Revísalo.' };
  if (parsed.data.some((f) => !['heading', 'subheading', 'divider', 'richtext', 'html', 'image', 'video', 'summary'].includes(f.type) && !(f.label || f.content).trim())) {
    return { ok: false, message: 'Hay un dato sin nombre. Escríbele un nombre (por ejemplo «Teléfono»).' };
  }
  const keys = new Set<string>();
  for (const f of parsed.data) {
    if (keys.has(f.key)) return { ok: false, message: `Hay dos datos con el mismo nombre interno «${f.key}». Cámbialo en «Ajustes» de uno de ellos.` };
    keys.add(f.key);
  }
  const tokens = ThemeTokensSchema.safeParse(body.tokens);
  if (!tokens.success) return { ok: false, message: 'Algún valor del diseño no es válido. Revísalo.' };
  const where = body.where;
  if (where && where.type !== 'ALL' && !where.value.trim()) {
    return { ok: false, message: 'Elige el producto, la colección, la etiqueta o el proveedor donde se muestra el formulario.' };
  }
  const last = await db.formVersion.findFirst({ where: { formId: form.id }, orderBy: { version: 'desc' } });
  const version = await db.formVersion.create({
    data: { formId: form.id, version: (last?.version ?? 0) + 1, schema: parsed.data as object, publishedAt: new Date() },
  });
  await db.form.update({ where: { id: form.id }, data: { currentVersionId: version.id, ...(body.where ? {} : { status: 'ACTIVE' as const }) } });

  // 2) Diseño (botones, colores, letras…).
  const theme = await themeFor(shop.id, form.themeId);
  await db.theme.update({ where: { id: theme.id }, data: { tokens: tokens.data as object } });
  if (form.themeId !== theme.id) await db.form.update({ where: { id: form.id }, data: { themeId: theme.id } });

  // Dónde y cómo se muestra (y si está activo).
  if (where) {
    const priority = { PRODUCT: 5, COLLECTION: 4, TAG: 3, VENDOR: 2, ALL: 1 }[where.type];
    await db.formAssignment.deleteMany({ where: { formId: form.id } });
    await db.formAssignment.create({ data: { formId: form.id, type: where.type, value: where.type === 'ALL' ? null : where.value.trim(), label: where.label || null, priority } });
    await db.form.update({ where: { id: form.id }, data: { displayMode: where.displayMode === 'EMBEDDED' ? 'EMBEDDED' : 'POPUP', status: where.active ? 'ACTIVE' : 'PAUSED' } });
  }

  // 3) Precios por cantidad: se rehacen las ofertas «fácil» (un producto + precio total).
  for (const p of body.products) {
    for (const r of p.rows) {
      const qty = parseInt(r.qty, 10);
      if (!(qty >= 2 && qty <= 50)) return { ok: false, message: `En «${p.title}», la cantidad tiene que ser de 2 en adelante.` };
      if (!(cents(r.price) > 0)) return { ok: false, message: `En «${p.title}», pon el precio total para ${qty} unidades.` };
    }
  }
  const existing = await db.offer.findMany({ where: { shopId: shop.id, type: 'QUANTITY' } });
  const advancedBase = (productId: string) => existing.map((row) => ({ row, p: OfferSchema.safeParse({ id: row.id, label: row.name, type: 'QUANTITY', ...(row.payload as object) }) }))
    .filter((x) => x.p.success && x.row.active && !isEasy(x.p.data) && x.p.data.minQty === 1 && x.p.data.productIds.includes(productId))
    .map((x) => ({ row: x.row, o: x.p.data! }))[0];
  const toDelete = existing.filter((r) => {
    const o = OfferSchema.safeParse({ id: r.id, label: r.name, type: 'QUANTITY', ...(r.payload as object) });
    return o.success && r.active && isEasy(o.data);
  }).map((r) => r.id);
  await db.$transaction([
    db.offer.deleteMany({ where: { id: { in: toDelete }, shopId: shop.id } }),
    ...body.products.flatMap((p) => p.rows.map((r) => {
      const qty = parseInt(r.qty, 10);
      return db.offer.create({
        data: {
          shopId: shop.id, name: `${qty} unidades`, type: 'QUANTITY', priority: qty, active: true,
          payload: {
            minQty: qty, discountBps: 0, freeShipping: false, title: '', subtitle: '', badge: '',
            bundlePriceCents: cents(r.price), preselected: false, discountCents: 0,
            productIds: [p.id], productTitles: [p.title], image: httpsOnly(r.image),
          },
        },
      });
    })),
    // Fotos de las tarjetas de «Ofertas y descuentos» (solo se cambia la foto).
    ...existing.flatMap((row) => {
      const want = body.otherImages?.[row.id];
      if (typeof want !== 'string') return [];
      const o = OfferSchema.safeParse({ id: row.id, label: row.name, type: 'QUANTITY', ...(row.payload as object) });
      if (!o.success || isEasy(o.data) || o.data.image === httpsOnly(want)) return [];
      return [db.offer.update({ where: { id: row.id }, data: { payload: { ...(row.payload as object), image: httpsOnly(want) } } })];
    }),
    // La tarjeta «1 unidad» que solo lleva la foto (si no hay una de «Ofertas y descuentos»).
    ...body.products.filter((p) => httpsOnly(p.baseImage) && !advancedBase(p.id)).map((p) => db.offer.create({
      data: {
        shopId: shop.id, name: '1 unidad', type: 'QUANTITY', priority: 1, active: true,
        payload: {
          minQty: 1, discountBps: 0, freeShipping: false, title: '', subtitle: '', badge: '',
          bundlePriceCents: null, preselected: false, discountCents: 0,
          productIds: [p.id], productTitles: [p.title], image: httpsOnly(p.baseImage),
        },
      },
    })),
  ]);

  // 4) Envío y 6) después del pedido (ajustes de la tienda).
  if (body.ship || body.after || body.locMode || typeof body.blockBlacklist === 'boolean' || typeof body.blockLowDelivery === 'boolean'
    || typeof body.blockMediumDelivery === 'boolean' || typeof body.blockFewHistory === 'boolean') {
    const fresh = await db.shop.findUniqueOrThrow({ where: { id: shop.id } });
    const st = ShopSettingsSchema.parse(fresh.settings ?? {});
    const next = { ...(fresh.settings as object) } as Record<string, unknown>;
    if (body.ship) {
      next.defaultShippingCents = body.ship.mode === 'paid' ? cents(body.ship.cost) : 0;
      next.freeShippingOverCents = body.ship.mode === 'paid' && cents(body.ship.freeOver) > 0 ? cents(body.ship.freeOver) : null;
      if (body.ship.mode === 'paid' && !(cents(body.ship.cost) > 0)) return { ok: false, message: 'Pon cuánto cobras de envío, o elige «Envío gratis siempre».' };
    }
    if (body.after) {
      const phone = body.after.phone.replace(/\D/g, '');
      if (body.after.target === 'whatsapp' && phone.length < 10) return { ok: false, message: 'Escribe tu número de WhatsApp completo (por ejemplo 18095551234).' };
      next.confirmation = {
        ...st.confirmation,
        title: body.after.title.trim() || st.confirmation.title,
        message: body.after.message.trim(),
        redirectTarget: body.after.target,
        whatsapp: { ...st.confirmation.whatsapp, enabled: body.after.target === 'whatsapp', phone, messageTemplate: body.after.waText.trim() || st.confirmation.whatsapp.messageTemplate },
      };
    }
    if (body.locMode) {
      // «Solo escribirla»: sin el botón del mapa (escribir la dirección siempre queda).
      const loc = LocationConfigSchema.parse((fresh.settings as { location?: unknown } | null)?.location ?? {});
      next.location = { ...loc, gpsEnabled: body.locMode === 'map', manualEnabled: true };
    }
    if (typeof body.blockBlacklist === 'boolean' || typeof body.blockLowDelivery === 'boolean'
      || typeof body.blockMediumDelivery === 'boolean' || typeof body.blockFewHistory === 'boolean') {
      next.antifraud = {
        ...st.antifraud,
        ...(typeof body.blockBlacklist === 'boolean' ? { blockFiguiBlacklist: body.blockBlacklist } : {}),
        ...(typeof body.blockLowDelivery === 'boolean' ? { blockFiguiLowDelivery: body.blockLowDelivery } : {}),
        ...(typeof body.blockMediumDelivery === 'boolean' ? { blockFiguiMediumDelivery: body.blockMediumDelivery } : {}),
        ...(typeof body.blockFewHistory === 'boolean' ? { blockFiguiFewHistory: body.blockFewHistory } : {}),
      };
    }
    const checked = ShopSettingsSchema.safeParse(next);
    if (!checked.success) return { ok: false, message: 'Algún ajuste no es válido. Revísalo.' };
    await db.shop.update({ where: { id: shop.id }, data: { settings: next as object } });
  }

  // 5) Cupones: los de este editor (sin productos) se crean, cambian o borran.
  if (body.coupons) {
    const seen = new Set<string>();
    for (const cp of body.coupons) {
      const code = cp.code.trim().toUpperCase().replace(/\s+/g, '');
      if (!code) return { ok: false, message: 'Hay un cupón sin código. Escríbele un código (por ejemplo BIENVENIDO10).' };
      if (seen.has(code)) return { ok: false, message: `El cupón ${code} está repetido.` };
      seen.add(code);
      const v = Number(cp.value);
      if (!(v > 0)) return { ok: false, message: `Pon cuánto descuenta el cupón ${code}.` };
      if (cp.kind === 'PERCENTAGE' && v > 100) return { ok: false, message: `El cupón ${code} no puede pasar del 100 %.` };
    }
    const mine = await db.discount.findMany({ where: { shopId: shop.id, type: { in: ['PERCENTAGE', 'FIXED'] } } });
    const editable = mine.filter((d) => d.code && !((d.conditions as { productIds?: unknown[] } | null)?.productIds?.length));
    const keep = new Set(body.coupons.map((c) => c.id).filter(Boolean));
    await db.discount.deleteMany({ where: { shopId: shop.id, id: { in: editable.filter((d) => !keep.has(d.id)).map((d) => d.id) } } });
    for (const cp of body.coupons) {
      const code = cp.code.trim().toUpperCase().replace(/\s+/g, '');
      const v = Number(cp.value);
      const fields = {
        name: code, code, type: cp.kind,
        payload: cp.kind === 'PERCENTAGE' ? { valueBps: Math.round(v * 100) } : { valueCents: Math.round(v * 100) },
      };
      await db.discount.upsert({ where: { shopId_code: { shopId: shop.id, code } }, update: fields, create: { shopId: shop.id, ...fields } });
    }
  }

  return { ok: true, message: '¡Guardado! Ya está en tu tienda (puede tardar 1 minuto).' };
}

/* ─────────────────────────── Pantalla ─────────────────────────── */

const ADD: { label: string; icon: Ico; make: (order: number) => Field }[] = [
  { label: 'Nombre', icon: PersonIcon, make: (o) => ({ ...newField('text', o), label: 'Nombre completo', placeholder: 'Tu nombre completo', required: true }) },
  { label: 'Teléfono / WhatsApp', icon: PhoneIcon, make: (o) => ({ ...newField('phone', o), label: 'WhatsApp', placeholder: '809 000 0000', required: true }) },
  { label: 'Correo', icon: EmailIcon, make: (o) => ({ ...newField('email', o), label: 'Correo', placeholder: 'tucorreo@ejemplo.com' }) },
  { label: 'Dirección', icon: HomeIcon, make: (o) => ({ ...newField('textarea', o), label: 'Dirección', placeholder: 'Calle, número, sector…', required: true }) },
  { label: 'Ciudad', icon: LocationIcon, make: (o) => ({ ...newField('text', o), label: 'Ciudad', placeholder: 'Tu ciudad' }) },
  { label: 'Nota', icon: NoteIcon, make: (o) => ({ ...newField('textarea', o), label: 'Nota para el pedido', placeholder: 'Algo que debamos saber' }) },
  { label: 'Casilla «Acepto»', icon: CheckboxIcon, make: (o) => ({ ...newField('checkbox', o), label: '', content: 'Confirmo que recibiré mi pedido.', required: true }) },
  { label: 'Resumen (subtotal y total)', icon: ReceiptIcon, make: (o) => newField('summary', o) },
  { label: 'Pregunta con opciones', icon: ListBulletedIcon, make: (o) => ({ ...newField('radio', o), label: '¿Qué prefieres?', options: [{ label: 'Opción 1', value: 'opcion-1' }, { label: 'Opción 2', value: 'opcion-2' }] }) },
];


const OFFER_COLORS = ['#4f6b94', '#111111', '#16a34a', '#2563eb', '#dc2626', '#ea580c', '#7c3aed', '#db2777'];
/** Colores del descuento («-10 %» y «Ahorras 10 %»): fondo y texto que se leen bien juntos. */
const SAVE_COLORS: { bg: string; color: string }[] = [
  { bg: '#e3ecd9', color: '#3f6b2a' }, { bg: '#16a34a', color: '#ffffff' },
  { bg: '#fde2e2', color: '#b42318' }, { bg: '#dc2626', color: '#ffffff' },
  { bg: '#fff1db', color: '#b54708' }, { bg: '#e0ecff', color: '#1d4ed8' },
  { bg: '#111111', color: '#ffffff' }, { bg: '#fde68a', color: '#111111' },
];
/** Textos del ahorro listos (el 18% se cambia solo por el de cada tarjeta). */
const SAVE_TEXTS: { label: string; value: string }[] = [
  { label: 'Ahorras 18%', value: '' },
  { label: 'Te sale un 18% más barato', value: 'Te sale un 18% más barato' },
  { label: '18% más barato', value: '18% más barato' },
  { label: '18% de descuento', value: '18% de descuento' },
  { label: 'Ahorras RD$300', value: 'Ahorras {monto}' },
];
/** Etiqueta de arriba de las tarjetas: fondo y texto. */
const RIBBON_COLORS: { bg: string; color: string }[] = [
  { bg: '#4f6b94', color: '#ffffff' }, { bg: '#111111', color: '#ffffff' },
  { bg: '#16a34a', color: '#ffffff' }, { bg: '#dc2626', color: '#ffffff' },
  { bg: '#ea580c', color: '#ffffff' }, { bg: '#fde68a', color: '#111111' },
  { bg: '#e0ecff', color: '#1d4ed8' }, { bg: '#ffffff', color: '#111111' },
];
const COLORS = ['#111111', '#16a34a', '#2563eb', '#dc2626', '#ea580c', '#7c3aed', '#db2777', '#0f766e'];

export default function EditorFacil() {
  const data = useLoaderData<typeof loader>();
  const fetcher = useFetcher<Result>();
  const [fields, setFields] = useState<Field[]>(() => reindex(arrange([...data.fields].sort((a, b) => a.order - b.order))));
  // Todo el diseño en un solo objeto: lo usan los controles fáciles y el panel de diseño completo.
  const [tok, setTokRaw] = useState<ThemeTokens>(data.tokens);
  const upTok = (fn: (t: ThemeTokens) => ThemeTokens) => { setTokRaw(fn); setDirty(true); };
  const trigger = tok.trigger.text;
  const setTrigger = (v: string) => upTok((t) => ({ ...t, trigger: { ...t.trigger, text: v } }));
  const triggerSub = tok.trigger.descriptions[0] ?? '';
  const setTriggerSub = (v: string) => upTok((t) => ({ ...t, trigger: { ...t.trigger, descriptions: [v, ...t.trigger.descriptions.slice(1)].filter((d, i) => i > 0 || d.trim()) } }));
  const submitText = tok.submit.text;
  const setSubmitText = (v: string) => upTok((t) => ({ ...t, submit: { ...t.submit, text: v } }));
  const color = tok.submit.bg;
  const setColor = (c: string) => upTok((t) => ({ ...t, trigger: { ...t.trigger, bg: c, bgType: 'solid' }, submit: { ...t.submit, bg: c, bgType: 'solid' } }));
  const showPrice = tok.submit.priceDisplay !== 'none';
  const setShowPrice = (v: boolean) => upTok((t) => ({ ...t, submit: { ...t.submit, priceDisplay: v ? 'total' : 'none' } }));
  const showSummary = tok.orderSummary?.show !== false;
  const setShowSummary = (v: boolean) => upTok((t) => ({ ...t, orderSummary: { ...(t.orderSummary ?? {}), show: v } }));
  const offerColor = tok.offerCard.accent;
  const setOfferColor = (c: string) => upTok((t) => ({ ...t, offerCard: { ...t.offerCard, accent: c } }));
  const saveBg = tok.offerCard.saveBg;
  const saveColor = tok.offerCard.saveColor;
  // Etiqueta de arriba de cada tarjeta («10 CEBOS», «MÁS VENDIDO»): fondo y texto.
  const ribbonBg = tok.offerCard.badgeFrom;
  const ribbonColor = tok.offerCard.badgeColor;
  const setRibbon = (p: { bg?: string; color?: string }) => upTok((t) => ({ ...t, offerCard: { ...t.offerCard,
    ...(p.bg ? { badgeFrom: p.bg, badgeTo: p.bg } : {}), ...(p.color ? { badgeColor: p.color } : {}) } }));
  const setSave = (p: { bg?: string; color?: string }) => upTok((t) => ({ ...t, offerCard: { ...t.offerCard, ...(p.bg ? { saveBg: p.bg } : {}), ...(p.color ? { saveColor: p.color } : {}) } }));
  const offerGlow = tok.offerCard.glow !== false;
  const setOfferGlow = (v: boolean) => upTok((t) => ({ ...t, offerCard: { ...t.offerCard, glow: v } }));
  const offerLayout = tok.offerCard.layout ?? 'list';
  const setOfferLayout = (v: 'list' | 'row' | 'photo') => upTok((t) => ({ ...t, offerCard: { ...t.offerCard, layout: v } }));
  const triggerIcon = tok.trigger.iconType === 'svg' ? tok.trigger.iconName : tok.trigger.iconType === 'none' ? '' : undefined;
  const setTriggerIcon = (n: string) => upTok((t) => ({ ...t, trigger: { ...t.trigger, ...(n ? { iconType: 'svg' as const, iconName: n } : { iconType: 'none' as const }) } }));
  const submitIcon = tok.submit.iconType === 'svg' ? tok.submit.iconName : tok.submit.iconType === 'none' ? '' : undefined;
  const setSubmitIcon = (n: string) => upTok((t) => ({ ...t, submit: { ...t.submit, ...(n ? { iconType: 'svg' as const, iconName: n } : { iconType: 'none' as const }) } }));
  const display = tok.display;
  const setDisplay = (v: DisplayMode) => upTok((t) => ({ ...t, display: v }));
  // «Ajustes» de diseño abiertos: el del formulario y el de cada botón.
  const [lookOpen, setLookOpen] = useState<'form' | 'trigger' | 'submit' | null>(null);
  const toggleLook = (k: 'form' | 'trigger' | 'submit') => setLookOpen((v) => (v === k ? null : k));
  const noop = () => undefined;
  const [where, setWhere] = useState<Where>(data.where);
  const upWhere = (p: Partial<Where>) => { setWhere((w) => ({ ...w, ...p })); setDirty(true); };
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [products, setProducts] = useState<ProductPrices[]>(data.products);
  const [otherImages, setOtherImages] = useState<Record<string, string>>(() => Object.fromEntries(data.previewOffers.map((o) => [o.id, o.image ?? ''])));
  const [ship, setShip] = useState<ShipDraft>(data.ship);
  const [coupons, setCoupons] = useState<Coupon[]>(data.coupons);
  const [after, setAfter] = useState<AfterOrder>(data.after);
  const [locMode, setLocMode] = useState<LocMode>(data.locMode);
  const [blockBlacklist, setBlockBlacklist] = useState<boolean>(data.blockBlacklist);
  const [blockLowDelivery, setBlockLowDelivery] = useState<boolean>(data.blockLowDelivery);
  const [blockMediumDelivery, setBlockMediumDelivery] = useState<boolean>(data.blockMediumDelivery);
  const [blockFewHistory, setBlockFewHistory] = useState<boolean>(data.blockFewHistory);
  const upShip = (p: Partial<ShipDraft>) => { setShip((x) => ({ ...x, ...p })); setDirty(true); };
  const upAfter = (p: Partial<AfterOrder>) => { setAfter((x) => ({ ...x, ...p })); setDirty(true); };
  const upCoupon = (i: number, p: Partial<Coupon>) => { setCoupons((l) => l.map((c, j) => (j === i ? { ...c, ...p } : c))); setDirty(true); };
  const [dirty, setDirty] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const busy = fetcher.state !== 'idle';

  useEffect(() => {
    if (fetcher.state === 'idle' && fetcher.data?.ok) { setToast(fetcher.data.message); setDirty(false); }
  }, [fetcher.state, fetcher.data]);

  const touch = () => setDirty(true);
  const setField = (i: number, p: Partial<Field>) => { setFields((l) => l.map((f, j) => (j === i ? { ...f, ...p } : f))); touch(); };
  // Dónde van las ofertas por cantidad (debajo de qué dato; null = arriba de todo).
  const offersAfter = tok.offerCard.afterField ?? null;
  const ids = listIds(fields, offersAfter);
  /** Aplica un orden nuevo de la lista (datos, botón y fila de ofertas). */
  const applyOrder = (next: string[]) => {
    const r = splitIds(fields, next);
    setFields(r.fields);
    if (r.afterField !== offersAfter) upTok((t) => ({ ...t, offerCard: { ...t.offerCard, afterField: r.afterField } }));
    touch();
  };
  // Subir / Bajar: pasa también por encima o por debajo del botón «Finalizar pedido» y de las ofertas.
  const move = (i: number, d: -1 | 1) => {
    const from = ids.indexOf(fields[i]?.key ?? '');
    const to = from + d;
    if (from < 0 || to < 0 || to >= ids.length) return;
    applyOrder(arrayMove(ids, from, to));
  };
  const remove = (i: number) => { setFields((l) => reindex(l.filter((_, j) => j !== i))); touch(); };
  // Arrastrar para cambiar el orden (con el ratón, el dedo o el teclado desde el asa).
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    applyOrder(arrayMove(ids, from, to));
  };
  const add = (make: (o: number) => Field) => { const f = make(fields.length + 1); setFields((l) => reindex(arrange([...l, f]))); setAddOpen(false); touch(); window.setTimeout(() => document.querySelector(`[data-fkey="${f.key}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60); };

  const addProduct = async () => {
    const picked = await pickResources({ type: 'product' });
    const p = picked?.[0];
    if (!p || products.some((x) => x.id === p.id)) return;
    const price = p.variants?.[0]?.price;
    const images = (p.images ?? []).map((i: { originalSrc?: string; url?: string }) => i.originalSrc || i.url || '').filter((u: string) => /^https:\/\//.test(u));
    setProducts((l) => [...l, { id: p.id, title: p.title, priceCents: price ? cents(price) : null, images, baseImage: '', rows: [{ qty: '2', price: '' }, { qty: '3', price: '' }] }]);
    touch();
  };
  const setRow = (pi: number, ri: number, p: Partial<PriceRow>) => {
    setProducts((l) => l.map((x, i) => (i !== pi ? x : { ...x, rows: x.rows.map((r, j) => (j === ri ? { ...r, ...p } : r)) })));
    touch();
  };

  /** Elige un producto y le pone su propio color al botón que abre el formulario. */
  const addButtonProduct = async () => {
    const picked = await pickResources({ type: 'product' });
    const p = picked?.[0] as { id?: string; title?: string } | undefined;
    if (!p?.id) return;
    upTok((t) => {
      const list = t.triggerByProduct ?? [];
      if (list.some((x) => x.productId === p.id)) return t;
      return { ...t, triggerByProduct: [...list, { productId: p.id!, title: String(p.title ?? '').slice(0, 200), bg: '#16a34a', color: '#ffffff', alsoSubmit: false }] };
    });
    touch();
  };
  const save = () => fetcher.submit(
    { data: JSON.stringify({ fields, tokens: tok, where, products, ship, coupons, after, locMode, blockBlacklist, blockLowDelivery, blockMediumDelivery, blockFewHistory, otherImages }) },
    { method: 'post' },
  );

  // Vista previa con lo que se está editando ahora mismo.
  const pvTokens = tok;
  // Producto de la vista previa: el primero con precios aquí; si no hay, el de
  // la primera oferta de «Ofertas y descuentos».
  const pvProduct = products[0];
  const pvId = pvProduct?.id ?? data.previewOffers.find((o) => o.productIds.length)?.productIds[0] ?? null;
  const pvInfo = pvId ? data.previewProducts[pvId] : undefined;
  const pvOffers = useMemo<Offer[]>(() => {
    const look = { border: 'solid', borderColor: '', bg: '', animation: 'none', animationSpeed: 'normal', badgeColor: '', badgeSide: 'right', badgeTimer: 0 } as Offer['style'];
    const base = { type: 'QUANTITY' as const, discountBps: 0, discountCents: 0, freeShipping: false, title: '', subtitle: '', badge: '', preselected: false, productIds: [] as string[], provinces: { mode: 'all' as const, codes: [] as string[] }, style: look };
    const easy: Offer[] = (pvProduct?.rows ?? []).filter((r) => parseInt(r.qty, 10) >= 2 && cents(r.price) > 0).map((r) => {
      const q = parseInt(r.qty, 10);
      return { ...base, id: `pv-${q}`, minQty: q, bundlePriceCents: cents(r.price), label: `${q} unidades`, image: r.image ?? '' };
    });
    // Las de «Ofertas y descuentos» de ese producto (o de todos); las de aquí mandan en la misma cantidad.
    const others = data.previewOffers.filter((o) => (!o.productIds.length || (pvId && o.productIds.includes(pvId))) && !easy.some((e) => e.minQty === o.minQty))
      // Con la foto que se esté eligiendo aquí.
      .map((o) => ({ ...o, image: otherImages[o.id] ?? o.image }));
    if (pvProduct?.baseImage && !others.some((o) => o.minQty === 1)) easy.push({ ...base, id: 'pv-1', minQty: 1, bundlePriceCents: null, label: '1 unidad', image: pvProduct.baseImage });
    return [...easy, ...others].sort((a, b) => a.minQty - b.minQty);
  }, [pvProduct, pvId, data.previewOffers, otherImages]);

  // «Foto de cada tarjeta»: por producto, todas sus tarjetas (las de aquí y las de «Ofertas y descuentos»).
  type PhotoCard = { key: string; qty: number; label: string; value: string; onChange: (u: string) => void };
  const photoGroups = useMemo(() => {
    const ids = [...new Set([...products.map((p) => p.id), ...data.previewOffers.flatMap((o) => o.productIds)])];
    const label = (o: Offer) => o.title || (o.minQty === 1 ? '1 unidad' : `${o.minQty} unidades`);
    const otherCard = (o: Offer): PhotoCard => ({ key: o.id, qty: o.minQty, label: label(o), value: otherImages[o.id] ?? '', onChange: (u) => { setOtherImages((m) => ({ ...m, [o.id]: u })); touch(); } });
    const groups = ids.map((id) => {
      const pi = products.findIndex((p) => p.id === id);
      const p = pi >= 0 ? products[pi] : null;
      const others = data.previewOffers.filter((o) => o.productIds.includes(id));
      const cards: PhotoCard[] = others.map(otherCard);
      if (p && !others.some((o) => o.minQty === 1)) {
        cards.push({ key: `${id}-1`, qty: 1, label: '1 unidad', value: p.baseImage ?? '', onChange: (u) => { setProducts((l) => l.map((x, i) => (i !== pi ? x : { ...x, baseImage: u }))); touch(); } });
      }
      p?.rows.forEach((r, ri) => {
        if (parseInt(r.qty, 10) >= 2) cards.push({ key: `${id}-r${ri}`, qty: parseInt(r.qty, 10), label: `${r.qty} unidades`, value: r.image ?? '', onChange: (u) => setRow(pi, ri, { image: u }) });
      });
      const info = data.previewProducts[id];
      return { id, title: p?.title ?? info?.title ?? 'Producto', images: p?.images?.length ? p.images : info ? (data.productImages[id] ?? []) : [], cards: cards.sort((a, b) => a.qty - b.qty) };
    }).filter((g) => g.cards.length);
    const forAll = data.previewOffers.filter((o) => !o.productIds.length);
    if (forAll.length) groups.push({ id: 'all', title: 'Todos los productos', images: [...new Set(Object.values(data.productImages).flat())], cards: forAll.map(otherCard).sort((a, b) => a.qty - b.qty) });
    return groups;
  }, [products, otherImages, data.previewOffers, data.previewProducts, data.productImages]);

  return (
    <Frame>
      <style>{CSS}</style>
      <div className="ef">
        <div className="ef-side">
          <header className="ef-head">
            <div>
              <h1>Edita tu formulario</h1>
              <p>Cambia lo que quieras y pulsa <b>Guardar</b>. En la vista previa lo ves tal cual lo verá tu cliente.</p>
            </div>
            <button type="button" className={`ef-save-btn${dirty ? ' dirty' : ''}`} disabled={busy || !dirty} onClick={save}>
              {!busy && <Ic s={dirty ? SaveIcon : CheckIcon} size={18} />}{busy ? 'Guardando…' : dirty ? 'Guardar' : 'Guardado'}
            </button>
          </header>
          {fetcher.data && !fetcher.data.ok && !busy && <Banner tone="critical">{fetcher.data.message}</Banner>}

          {/* 1 ─ El formulario: datos, títulos y textos */}
          <section className="ef-card">
            <h2><span className="ef-n">1</span> Lo que ve y llena el cliente</h2>
            <p className="ef-hint">Datos, títulos, textos e imágenes del formulario. Arrastra desde <b>⠿</b> para cambiar el orden y usa <b>Ajustes</b> en cada uno para todo lo demás (ancho, icono, color, reglas…).</p>
            <button type="button" className={`ef-pill ef-more ef-lookbtn${lookOpen === 'form' ? ' on' : ''}`} aria-expanded={lookOpen === 'form'} onClick={() => toggleLook('form')}>
              <Ic s={ColorIcon} size={16} />{lookOpen === 'form' ? 'Cerrar ajustes del formulario' : 'Ajustes del formulario: colores, letra, esquinas, espacios'}
            </button>
            {lookOpen === 'form' && (
              <div className="ef-detail ef-lookpanel">
                <DesignPanel tokens={tok} onChange={(t) => upTok(() => t)} open={null} onOpen={noop} only={['colors', 'shape', 'extras']} />
              </div>
            )}
            <DndContext id="ef-fields-dnd" sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            <ul className="ef-fields">
              {ids.map((id) => {
                if (id === OFFERS_ROW) {
                  const first = ids.indexOf(OFFERS_ROW) === 0;
                  return (
                    <SortableRow key={id} id={id} className="ef-field ef-submitrow ef-offersrow">{(handle) => (<>
                      <button type="button" className="ef-grip" aria-label="Arrastrar las ofertas por cantidad para cambiar dónde salen" title="Arrastra para cambiar el orden" {...handle}>
                        <Ic s={DragHandleIcon} />
                      </button>
                      <div className="ef-main">
                        <span className="ef-kind"><Ic s={ProductIcon} size={14} />Ofertas por cantidad</span>
                        <span className="ef-offerspv"><i>1</i><i className="on">2</i><i>3</i></span>
                        <span className="ef-submithint">{first
                          ? 'Salen arriba de todo. Arrastra esta fila para ponerlas más abajo, entre los datos.'
                          : 'Salen aquí, debajo del dato de arriba. Arrástrala para moverlas.'}</span>
                      </div>
                    </>)}</SortableRow>
                  );
                }
                if (id === SUBMIT_ROW) {
                  const hasBelow = fields.some((x) => x.belowSubmit);
                  return (
                    <SortableRow key={id} id={id} className="ef-field ef-submitrow">{(handle) => (<>
                      <button type="button" className="ef-grip" aria-label="Arrastrar el botón para cambiar lo que va debajo" title="Arrastra para cambiar el orden" {...handle}>
                        <Ic s={DragHandleIcon} />
                      </button>
                      <div className="ef-main">
                        <span className="ef-kind">Botón para confirmar el pedido</span>
                        <span className="ef-submitpv" style={{ background: tok.submit.bg || '#111', color: tok.submit.color || '#fff' }}>{submitText || 'Finalizar pedido'}</span>
                        <span className="ef-submithint">{hasBelow
                          ? 'Lo que está debajo de esta fila sale debajo del botón en el formulario.'
                          : 'Arrastra aquí debajo un texto, una imagen o lo que quieras para que salga debajo del botón.'}</span>
                      </div>
                    </>)}</SortableRow>
                  );
                }
                const i = fields.findIndex((x) => x.key === id);
                const f = fields[i]!;
                const isContent = CONTENT_TYPES.includes(f.type);
                const isCheck = f.type === 'checkbox';
                const usesContent = isContent || isCheck;
                const name = usesContent ? f.content : f.label;
                const meta = FIELD_META[f.type];
                const open = openKey === f.key;
                return (
                  <SortableRow key={f.key} id={f.key} className={`ef-field${f.visible ? '' : ' off'}${open ? ' open' : ''}`}>{(handle) => (<>
                    <button type="button" className="ef-grip" aria-label="Arrastrar para cambiar el orden" title="Arrastra para cambiar el orden" {...handle}>
                      <Ic s={DragHandleIcon} />
                    </button>
                    <div className="ef-main">
                      <span className="ef-kind">{meta?.icon && <Ic s={meta.icon} size={14} />}{meta?.label ?? f.type}{f.conditions.length ? ' · con reglas' : ''}</span>
                      {f.type === 'divider' ? (
                        <span className="ef-divider-line" aria-label="Línea separadora" />
                      ) : f.type === 'summary' ? (
                        <span className="ef-summary-note">Subtotal · Descuento · Envío · Total</span>
                      ) : f.type === 'richtext' || f.type === 'html' ? (
                        <textarea className="ef-input ef-opts" rows={3} value={f.content} aria-label={meta?.label}
                          placeholder={f.type === 'html' ? 'Código HTML' : 'Escribe el texto'} onChange={(e) => setField(i, { content: e.target.value })} />
                      ) : (
                        <input className="ef-input" value={name} aria-label="Nombre del dato"
                          placeholder={f.type === 'image' ? 'Enlace (URL) de la imagen' : f.type === 'video' ? 'Enlace del video' : isCheck ? 'Texto de la casilla' : isContent ? 'Escribe el texto' : 'Nombre del dato'}
                          onChange={(e) => setField(i, usesContent ? { content: e.target.value } : { label: e.target.value })} />
                      )}
                      {f.type === 'location' && (
                        <div className="ef-seg small ef-locmode" role="radiogroup" aria-label="Cómo pone el cliente su dirección">
                          <button type="button" role="radio" aria-checked={locMode === 'map'} className={locMode === 'map' ? 'on' : ''} onClick={() => { setLocMode('map'); touch(); }}>Con mapa</button>
                          <button type="button" role="radio" aria-checked={locMode === 'manual'} className={locMode === 'manual' ? 'on' : ''} onClick={() => { setLocMode('manual'); touch(); }}>Manual</button>
                        </div>
                      )}
                      {f.type === 'location' && locMode === 'manual' && (
                        <p className="ef-hint">El cliente no ve botones de ubicación: llena directo la provincia, la ciudad y la dirección.</p>
                      )}
                      {(f.type === 'radio' || f.type === 'multiselect' || (f.type === 'select' && f.options.length <= 12)) && (
                        <textarea className="ef-input ef-opts" rows={Math.max(2, f.options.length)} aria-label="Opciones"
                          value={f.options.map((o) => o.label).join('\n')}
                          onChange={(e) => setField(i, { options: e.target.value.split('\n').map((l, k) => ({ label: l, value: l.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || `opcion-${k + 1}` })) })} />
                      )}
                      <div className="ef-toggles">
                        {!isContent && (
                          <label className={`ef-pill${f.required ? ' on' : ''}`}>
                            <input type="checkbox" checked={f.required} onChange={(e) => setField(i, { required: e.target.checked })} />
                            {f.required && <Ic s={CheckIcon} size={16} />}{f.required ? 'Obligatorio' : 'Opcional'}
                          </label>
                        )}
                        <label className={`ef-pill${f.visible ? ' on' : ''}`}>
                          <input type="checkbox" checked={f.visible} onChange={(e) => setField(i, { visible: e.target.checked })} />
                          <Ic s={f.visible ? ViewIcon : HideIcon} size={16} />{f.visible ? 'Se ve' : 'Oculto'}
                        </label>
                        <button type="button" className={`ef-pill ef-more${open ? ' on' : ''}`} aria-expanded={open} onClick={() => setOpenKey(open ? null : f.key)}>
                          <Ic s={AdjustIcon} size={16} />{open ? 'Cerrar ajustes' : 'Ajustes'}
                        </button>
                      </div>
                      {open && (
                        <div className="ef-detail">
                          <FieldSettings field={f} allFields={fields}
                            onChange={(nf) => { setFields((l) => reindex(arrange(l.map((x) => (x.key === f.key ? nf : x))))); if (nf.key !== f.key) setOpenKey(nf.key); touch(); }}
                            onBack={() => setOpenKey(null)}
                            onRemove={() => { setOpenKey(null); remove(i); }}
                            onMove={(d) => move(i, d)}
                            tokens={tok} onTokens={(t) => upTok(() => t)} />
                        </div>
                      )}
                    </div>
                    <button type="button" className="ef-del" aria-label={`Quitar ${name || meta?.label}`} onClick={() => remove(i)}><Ic s={DeleteIcon} /></button>
                  </>)}</SortableRow>
                );
              })}
            </ul>
            </SortableContext>
            </DndContext>
            <p className="ef-sub">Añadir rápido</p>
            <div className="ef-add">
              {ADD.map((a) => (
                <button type="button" key={a.label} onClick={() => add(a.make)}><span className="ef-add-ic"><Ic s={a.icon} /></span>{a.label}</button>
              ))}
            </div>
            <button type="button" className="ef-link" aria-expanded={addOpen} onClick={() => setAddOpen((v) => !v)}>
              <Ic s={addOpen ? ChevronUpIcon : PlusIcon} size={18} />{addOpen ? 'Ocultar' : 'Más cosas para añadir: títulos, textos, imágenes, fechas…'}
            </button>
            {addOpen && GROUPS.map((g) => {
              const types = ADDABLE_TYPES.filter((t) => FIELD_META[t].group === g.id);
              if (!types.length) return null;
              return (
                <div key={g.id}>
                  <p className="ef-sub sm">{g.title}</p>
                  <div className="ef-add">
                    {types.map((t) => (
                      <button type="button" key={t} title={FIELD_META[t].hint} onClick={() => add((o) => newField(t, o))}>
                        <span className="ef-add-ic"><Ic s={FIELD_META[t].icon} /></span>{FIELD_META[t].label}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </section>

          {/* 2 ─ Botones */}
          <section className="ef-card">
            <h2><span className="ef-n">2</span> Los botones y la ventana</h2>
            <label className="ef-label">Botón para abrir el formulario
              <input className="ef-input" value={trigger} onChange={(e) => { setTrigger(e.target.value); touch(); }} placeholder="Comprar ahora" />
            </label>
            <label className="ef-label">Frase pequeña debajo (opcional)
              <input className="ef-input" value={triggerSub} onChange={(e) => { setTriggerSub(e.target.value); touch(); }} placeholder="Pagas al recibir" />
            </label>
            <span className="ef-label">Icono del botón para abrir el formulario</span>
            <IconPicker label="Icono del botón para abrir el formulario" value={triggerIcon ?? ''} onChange={(n) => { setTriggerIcon(n); touch(); }} />
            <label className="ef-label">Botón para confirmar el pedido
              <input className="ef-input" value={submitText} onChange={(e) => { setSubmitText(e.target.value); touch(); }} placeholder="Finalizar pedido" />
            </label>
            <span className="ef-label">Icono del botón para confirmar</span>
            <IconPicker label="Icono del botón para confirmar" value={submitIcon ?? ''} onChange={(n) => { setSubmitIcon(n); touch(); }} />
            <span className="ef-label">Color de los botones</span>
            <div className="ef-colors" role="radiogroup" aria-label="Color de los botones">
              {COLORS.map((c) => (
                <button type="button" key={c} role="radio" aria-checked={color.toLowerCase() === c} aria-label={c}
                  className={color.toLowerCase() === c ? 'on' : ''} style={{ background: c }} onClick={() => { setColor(c); touch(); }} />
              ))}
              <label className="ef-custom" title="Otro color">
                <input type="color" value={/^#[0-9a-f]{6}$/i.test(color) ? color : '#111111'} onChange={(e) => { setColor(e.target.value); touch(); }} /><Ic s={ColorIcon} />
              </label>
            </div>
            <span className="ef-label">Color del botón «{trigger || 'Comprar ahora'}» en un producto (opcional)</span>
            <p className="ef-hint">Cada producto puede tener su propio color en el botón que abre el formulario. Los demás usan el de arriba.</p>
            {(tok.triggerByProduct ?? []).map((pb, i) => {
              const setPb = (p: Partial<typeof pb>) => { upTok((t) => ({ ...t, triggerByProduct: (t.triggerByProduct ?? []).map((x, j) => (j === i ? { ...x, ...p } : x)) })); touch(); };
              return (
                <div key={pb.productId} className="ef-pbtn">
                  <span className="ef-pbtn-pv" style={{ background: pb.bg, color: pb.color }}>{trigger || 'Comprar ahora'}</span>
                  <div className="ef-pbtn-main">
                    <b>{pb.title || 'Producto'}</b>
                    <div className="ef-savecustom">
                      <label>Fondo <input type="color" aria-label={`Fondo del botón en ${pb.title}`} value={/^#[0-9a-f]{6}$/i.test(pb.bg) ? pb.bg : '#111111'} onChange={(e) => setPb({ bg: e.target.value })} /></label>
                      <label>Texto <input type="color" aria-label={`Texto del botón en ${pb.title}`} value={/^#[0-9a-f]{6}$/i.test(pb.color) ? pb.color : '#ffffff'} onChange={(e) => setPb({ color: e.target.value })} /></label>
                      <label><input type="checkbox" style={{ width: 'auto', height: 'auto' }} checked={pb.alsoSubmit} onChange={(e) => setPb({ alsoSubmit: e.target.checked })} /> También «{submitText || 'Finalizar pedido'}»</label>
                    </div>
                  </div>
                  <button type="button" className="ef-del" aria-label={`Quitar el color de ${pb.title}`}
                    onClick={() => { upTok((t) => ({ ...t, triggerByProduct: (t.triggerByProduct ?? []).filter((_, j) => j !== i) })); touch(); }}><Ic s={DeleteIcon} /></button>
                </div>
              );
            })}
            <button type="button" className="ef-btn-ghost" onClick={() => void addButtonProduct()}><Ic s={ProductIcon} />Poner otro color al botón en un producto</button>
            <label className={`ef-pill big${showPrice ? ' on' : ''}`}>
              <input type="checkbox" checked={showPrice} onChange={(e) => { setShowPrice(e.target.checked); touch(); }} />
              {showPrice && <Ic s={CheckIcon} size={16} />}Mostrar el total en el botón de confirmar
            </label>
            <label className={`ef-pill big${showSummary ? ' on' : ''}`}>
              <input type="checkbox" checked={showSummary} onChange={(e) => { setShowSummary(e.target.checked); touch(); }} />
              {showSummary && <Ic s={CheckIcon} size={16} />}Mostrar el resumen (subtotal, descuento, envío y total) encima del botón (si lo añadiste como dato, sale donde lo pusiste)
            </label>
            <span className="ef-label">¿Cómo aparece el formulario al tocar el botón?</span>
            <DisplayPicker value={display} onChange={(v) => { setDisplay(v); touch(); }} />
            <div className="ef-morebtns">
              <button type="button" className={`ef-pill ef-more${lookOpen === 'trigger' ? ' on' : ''}`} aria-expanded={lookOpen === 'trigger'} onClick={() => toggleLook('trigger')}>
                <Ic s={AdjustIcon} size={16} />Ajustes del botón para abrir: colores, tamaño, letra, esquinas, sombra, animación
              </button>
              {lookOpen === 'trigger' && (
                <div className="ef-detail ef-lookpanel">
                  <DesignPanel tokens={tok} onChange={(t) => upTok(() => t)} open={null} onOpen={noop} only={['trigger']} />
                </div>
              )}
              <button type="button" className={`ef-pill ef-more${lookOpen === 'submit' ? ' on' : ''}`} aria-expanded={lookOpen === 'submit'} onClick={() => toggleLook('submit')}>
                <Ic s={AdjustIcon} size={16} />Ajustes del botón para confirmar: colores, tamaño, letra, esquinas, sombra, animación
              </button>
              {lookOpen === 'submit' && (
                <div className="ef-detail ef-lookpanel">
                  <DesignPanel tokens={tok} onChange={(t) => upTok(() => t)} open={null} onOpen={noop} only={['submit']} />
                </div>
              )}
            </div>
          </section>

          {/* 3 ─ Dónde se muestra */}
          <section className="ef-card">
            <h2><span className="ef-n">3</span> Dónde y cómo se muestra</h2>
            <label className={`ef-pill big${where.active ? ' on' : ''}`}>
              <input type="checkbox" checked={where.active} onChange={(e) => upWhere({ active: e.target.checked })} />
              <Ic s={where.active ? CheckIcon : HideIcon} size={16} />{where.active ? 'El formulario está activo en tu tienda' : 'El formulario está pausado (no se ve en la tienda)'}
            </label>
            <span className="ef-label">¿Cómo lo ve el cliente en la página del producto?</span>
            <div className="ef-seg col" role="radiogroup" aria-label="Cómo se muestra">
              <button type="button" role="radio" aria-checked={where.displayMode === 'POPUP'} className={where.displayMode === 'POPUP' ? 'on' : ''} onClick={() => upWhere({ displayMode: 'POPUP' })}><Ic s={ButtonIcon} />Un botón que abre el formulario</button>
              <button type="button" role="radio" aria-checked={where.displayMode === 'EMBEDDED'} className={where.displayMode === 'EMBEDDED' ? 'on' : ''} onClick={() => upWhere({ displayMode: 'EMBEDDED' })}><Ic s={PageIcon} />El formulario completo en la página</button>
            </div>
            <span className="ef-label">¿En qué productos?</span>
            <div className="ef-seg col" role="radiogroup" aria-label="En qué productos">
              {([['ALL', 'En todos los productos'], ['PRODUCT', 'Solo en un producto'], ['COLLECTION', 'En una colección'], ['TAG', 'En productos con una etiqueta'], ['VENDOR', 'En productos de un proveedor']] as const).map(([v, l]) => (
                <button key={v} type="button" role="radio" aria-checked={where.type === v} className={where.type === v ? 'on' : ''} onClick={() => upWhere({ type: v, value: v === where.type ? where.value : '', label: v === where.type ? where.label : '' })}>{l}</button>
              ))}
            </div>
            {(where.type === 'PRODUCT' || where.type === 'COLLECTION') && (
              <button type="button" className="ef-btn-ghost" onClick={async () => {
                const picked = await pickResources({ type: where.type === 'PRODUCT' ? 'product' : 'collection' });
                const x = picked?.[0]; if (x) upWhere({ value: x.id, label: x.title });
              }}><Ic s={ProductIcon} />{where.label || `Elegir ${where.type === 'PRODUCT' ? 'el producto' : 'la colección'}`}</button>
            )}
            {(where.type === 'TAG' || where.type === 'VENDOR') && (
              <label className="ef-label">{where.type === 'TAG' ? 'Etiqueta' : 'Proveedor'}
                <input className="ef-input" value={where.value} onChange={(e) => upWhere({ value: e.target.value, label: e.target.value })} placeholder={where.type === 'TAG' ? 'Ej. contraentrega' : 'Ej. Mi marca'} />
              </label>
            )}
          </section>

          {/* 3 ─ Precios */}
          <section className="ef-card">
            <h2><span className="ef-n">4</span> Precios por cantidad</h2>
            <p className="ef-hint">Pon cuánto cobras en total si el cliente lleva 2, 3… unidades. Si tu página de producto ya tiene su caja de ofertas, se usan esos precios y aquí no tienes que poner nada.</p>
            {products.map((p, pi) => (
              <div key={p.id} className="ef-prod">
                <div className="ef-prod-head">
                  <div><b>{p.title}</b>{p.priceCents != null && <small>Precio normal: {money(p.priceCents)} c/u</small>}</div>
                  <button type="button" className="ef-del" aria-label={`Quitar precios de ${p.title}`}
                    onClick={() => { setProducts((l) => l.filter((_, i) => i !== pi)); touch(); }}><Ic s={DeleteIcon} /></button>
                </div>
                {p.rows.map((r, ri) => {
                  const q = parseInt(r.qty, 10) || 0;
                  const full = p.priceCents != null ? p.priceCents * q : null;
                  const pay = cents(r.price);
                  return (
                    <div key={ri} className="ef-row">
                      <span>Si lleva</span>
                      <input className="ef-input ef-qty" inputMode="numeric" value={r.qty} aria-label="Unidades" onChange={(e) => setRow(pi, ri, { qty: e.target.value.replace(/\D/g, '') })} />
                      <span>unidades, cobra</span>
                      <div className="ef-money"><i>RD$</i><input className="ef-input" inputMode="decimal" value={r.price} aria-label="Precio total" placeholder="0" onChange={(e) => setRow(pi, ri, { price: e.target.value.replace(/[^0-9.]/g, '') })} /></div>
                      <button type="button" className="ef-x" aria-label="Quitar esta cantidad"
                        onClick={() => { setProducts((l) => l.map((x, i) => (i !== pi ? x : { ...x, rows: x.rows.filter((_, j) => j !== ri) }))); touch(); }}><Ic s={XIcon} size={18} /></button>
                      {full != null && pay > 0 && (
                        <small className={pay < full ? 'ef-save' : 'ef-warn'}>
                          {pay < full ? `Ahorra ${money(full - pay)} (normal ${money(full)})` : `Es igual o más que el precio normal (${money(full)})`}
                        </small>
                      )}
                    </div>
                  );
                })}
                <button type="button" className="ef-link" onClick={() => {
                  const next = Math.max(1, ...p.rows.map((r) => parseInt(r.qty, 10) || 1)) + 1;
                  setProducts((l) => l.map((x, i) => (i !== pi ? x : { ...x, rows: [...x.rows, { qty: String(next), price: '' }] }))); touch();
                }}><Ic s={PlusIcon} size={18} />Añadir otra cantidad</button>
              </div>
            ))}
            <button type="button" className="ef-btn-ghost" onClick={() => void addProduct()}><Ic s={ProductIcon} />Poner precios a un producto</button>
            <span className="ef-label">Cómo se ven las ofertas en el formulario</span>
            <div className="ef-seg" role="radiogroup" aria-label="Cómo se ven las ofertas">
              <button type="button" role="radio" aria-checked={offerLayout === 'list'} className={offerLayout === 'list' ? 'on' : ''} onClick={() => { setOfferLayout('list'); touch(); }}>Una debajo de otra</button>
              <button type="button" role="radio" aria-checked={offerLayout === 'row'} className={offerLayout === 'row' ? 'on' : ''} onClick={() => { setOfferLayout('row'); touch(); }}>En fila (más compacto)</button>
              <button type="button" role="radio" aria-checked={offerLayout === 'photo'} className={offerLayout === 'photo' ? 'on' : ''} onClick={() => { setOfferLayout('photo'); touch(); }}>En fila con foto</button>
            </div>
            {offerLayout === 'photo' && (
              <>
                <p className="ef-hint">Elige la foto de cada tarjeta. Si no eliges una, sale la foto principal del producto (una por unidad).</p>
                {photoGroups.length === 0 && <p className="ef-hint">Todavía no tienes ofertas por cantidad: pon los precios arriba y aquí eliges sus fotos.</p>}
                {photoGroups.map((g) => (
                  <div key={g.id} className="ef-photos">
                    <span className="ef-label">Fotos de las tarjetas · {g.title}</span>
                    {g.cards.map((c) => <OfferPhoto key={c.key} label={c.label} value={c.value} images={g.images} onChange={c.onChange} />)}
                  </div>
                ))}
              </>
            )}
            <span className="ef-label">Color del contorno de la oferta elegida</span>
            <div className="ef-colors" role="radiogroup" aria-label="Color del contorno de la oferta elegida">
              {OFFER_COLORS.map((c) => (
                <button type="button" key={c} role="radio" aria-checked={offerColor.toLowerCase() === c} aria-label={c}
                  className={offerColor.toLowerCase() === c ? 'on' : ''} style={{ background: c }} onClick={() => { setOfferColor(c); touch(); }} />
              ))}
              <label className="ef-custom" title="Otro color">
                <input type="color" aria-label="Otro color" value={/^#[0-9a-f]{6}$/i.test(offerColor) ? offerColor : '#4f6b94'} onChange={(e) => { setOfferColor(e.target.value); touch(); }} /><Ic s={ColorIcon} />
              </label>
            </div>
            <span className="ef-label">Color del descuento («-10 %» y «Ahorras 10 %»)</span>
            <div className="ef-saves" role="radiogroup" aria-label="Color del descuento">
              {SAVE_COLORS.map((c) => {
                const on = saveBg.toLowerCase() === c.bg && saveColor.toLowerCase() === c.color;
                return (
                  <button type="button" key={c.bg + c.color} role="radio" aria-checked={on} className={on ? 'on' : ''}
                    style={{ background: c.bg, color: c.color }} onClick={() => { setSave(c); touch(); }}>-10%</button>
                );
              })}
            </div>
            <div className="ef-savecustom">
              <label>Fondo<input type="color" value={/^#[0-9a-f]{6}$/i.test(saveBg) ? saveBg : '#e3ecd9'} onChange={(e) => { setSave({ bg: e.target.value }); touch(); }} /></label>
              <label>Texto<input type="color" value={/^#[0-9a-f]{6}$/i.test(saveColor) ? saveColor : '#3f6b2a'} onChange={(e) => { setSave({ color: e.target.value }); touch(); }} /></label>
              <span className="ef-savepv" style={{ background: saveBg, color: saveColor }}>-10%</span>
            </div>
            <span className="ef-label">Qué dice el ahorro</span>
            <div className="ef-saves" role="radiogroup" aria-label="Qué dice el ahorro">
              {SAVE_TEXTS.map((p) => {
                const on = (tok.offerCard.saveText ?? '').trim() === p.value;
                return (
                  <button type="button" key={p.label} role="radio" aria-checked={on} className={`ef-savetxt${on ? ' on' : ''}`}
                    onClick={() => { upTok((t) => ({ ...t, offerCard: { ...t.offerCard, saveText: p.value } })); touch(); }}>{p.label}</button>
                );
              })}
            </div>
            <input className="ef-input" maxLength={60} value={tok.offerCard.saveText ?? ''} placeholder="O escribe el tuyo: Te sale un 18% más barato"
              aria-label="Texto del ahorro"
              onChange={(e) => { const v = e.target.value; upTok((t) => ({ ...t, offerCard: { ...t.offerCard, saveText: v } })); touch(); }} />
            <p className="ef-hint">Escríbelo con un porcentaje de ejemplo, como «Te sale un 18% más barato»: en cada tarjeta el 18% se cambia solo por lo que ahorra esa tarjeta (2 unidades → 18%, 3 unidades → 21%).</p>
            <span className="ef-label">Color de la etiqueta de arriba («10 CEBOS», «MÁS VENDIDO»)</span>
            <div className="ef-saves" role="radiogroup" aria-label="Color de la etiqueta de arriba">
              {RIBBON_COLORS.map((c) => {
                const on = ribbonBg.toLowerCase() === c.bg && ribbonColor.toLowerCase() === c.color && tok.offerCard.badgeTo.toLowerCase() === c.bg;
                return (
                  <button type="button" key={c.bg + c.color} role="radio" aria-checked={on} className={on ? 'on' : ''}
                    style={{ background: c.bg, color: c.color }} onClick={() => { setRibbon(c); touch(); }}>10 CEBOS</button>
                );
              })}
            </div>
            <div className="ef-savecustom">
              <label>Fondo<input type="color" value={/^#[0-9a-f]{6}$/i.test(ribbonBg) ? ribbonBg : '#4f6b94'} onChange={(e) => { setRibbon({ bg: e.target.value }); touch(); }} /></label>
              <label>Texto<input type="color" value={/^#[0-9a-f]{6}$/i.test(ribbonColor) ? ribbonColor : '#ffffff'} onChange={(e) => { setRibbon({ color: e.target.value }); touch(); }} /></label>
              <span className="ef-savepv" style={{ background: `linear-gradient(90deg,${ribbonBg},${tok.offerCard.badgeTo})`, color: ribbonColor }}>10 CEBOS</span>
            </div>
            <label className={`ef-pill big${offerGlow ? ' on' : ''}`}>
              <input type="checkbox" checked={offerGlow} onChange={(e) => { setOfferGlow(e.target.checked); touch(); }} />
              {offerGlow && <Ic s={CheckIcon} size={16} />}Brillo suave alrededor de la oferta elegida
            </label>
            {data.advancedOffers > 0 && (
              <p className="ef-hint">Tienes {data.advancedOffers} oferta(s) avanzada(s) (porcentaje, varios productos…). Siguen igual; se cambian en <Link to="/figui/offers">Ofertas y descuentos</Link>.</p>
            )}
          </section>

          {/* 4 ─ Envío */}
          <section className="ef-card">
            <h2><span className="ef-n">5</span> Envío</h2>
            <div className="ef-seg" role="radiogroup" aria-label="Envío">
              <button type="button" role="radio" aria-checked={ship.mode === 'free'} className={ship.mode === 'free' ? 'on' : ''} onClick={() => upShip({ mode: 'free' })}><Ic s={DeliveryIcon} />Envío gratis siempre</button>
              <button type="button" role="radio" aria-checked={ship.mode === 'paid'} className={ship.mode === 'paid' ? 'on' : ''} onClick={() => upShip({ mode: 'paid' })}><Ic s={CashDollarIcon} />Cobrar envío</button>
            </div>
            {ship.mode === 'paid' && (
              <>
                <label className="ef-label">¿Cuánto cobras de envío?
                  <div className="ef-money"><i>RD$</i><input className="ef-input" inputMode="decimal" value={ship.cost} placeholder="250" onChange={(e) => upShip({ cost: e.target.value.replace(/[^0-9.]/g, '') })} /></div>
                </label>
                <label className="ef-label">Envío gratis si la compra pasa de… (opcional)
                  <div className="ef-money"><i>RD$</i><input className="ef-input" inputMode="decimal" value={ship.freeOver} placeholder="Déjalo vacío si no" onChange={(e) => upShip({ freeOver: e.target.value.replace(/[^0-9.]/g, '') })} /></div>
                </label>
              </>
            )}
            <p className="ef-hint" style={{ marginTop: 10 }}>¿Un precio distinto por provincia? Eso está en <Link to="/figui/shipping">Envíos por provincia</Link>.</p>
          </section>

          {/* 5 ─ Cupones */}
          <section className="ef-card">
            <h2><span className="ef-n">6</span> Cupones de descuento</h2>
            <p className="ef-hint">Códigos que el cliente escribe en el formulario. Los cupones que ya tienes en Shopify también funcionan.</p>
            {coupons.map((cp, i) => (
              <div key={cp.id ?? `n${i}`} className="ef-coupon">
                <div className="ef-row">
                  <span className="ef-w">Código</span>
                  <input className="ef-input ef-code" value={cp.code} placeholder="BIENVENIDO10" aria-label="Código"
                    onChange={(e) => upCoupon(i, { code: e.target.value.toUpperCase().replace(/\s+/g, '') })} />
                  <button type="button" className="ef-del" aria-label={`Borrar cupón ${cp.code}`} onClick={() => { setCoupons((l) => l.filter((_, j) => j !== i)); setDirty(true); }}><Ic s={DeleteIcon} /></button>
                </div>
                <div className="ef-row">
                  <span className="ef-w">Descuenta</span>
                  <input className="ef-input ef-qty" inputMode="decimal" value={cp.value} aria-label="Cuánto"
                    onChange={(e) => upCoupon(i, { value: e.target.value.replace(/[^0-9.]/g, '') })} />
                  <div className="ef-seg small" role="radiogroup" aria-label="Tipo">
                    <button type="button" role="radio" aria-checked={cp.kind === 'PERCENTAGE'} className={cp.kind === 'PERCENTAGE' ? 'on' : ''} onClick={() => upCoupon(i, { kind: 'PERCENTAGE' })}>%</button>
                    <button type="button" role="radio" aria-checked={cp.kind === 'FIXED'} className={cp.kind === 'FIXED' ? 'on' : ''} onClick={() => upCoupon(i, { kind: 'FIXED' })}>RD$</button>
                  </div>
                </div>
              </div>
            ))}
            <button type="button" className="ef-btn-ghost" onClick={() => { setCoupons((l) => [...l, { id: null, code: '', kind: 'PERCENTAGE', value: '10' }]); setDirty(true); }}><Ic s={DiscountCodeIcon} />Crear un cupón</button>
          </section>

          {/* 6 ─ Después del pedido */}
          <section className="ef-card">
            <h2><span className="ef-n">7</span> Después del pedido</h2>
            <p className="ef-hint">Lo que ve el cliente al terminar. Escribe tu propio título y mensaje.</p>
            <div className="ef-done-pv" aria-label="Así se ve la pantalla final">
              <span className="ef-done-tick"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg></span>
              <b>{after.title.trim() || '¡Pedido confirmado!'}</b>
              {after.message.trim() && <span>{after.message}</span>}
              {after.target !== 'none' && <i className="ef-done-bar" />}
            </div>
            <label className="ef-label">Título
              <input className="ef-input" value={after.title} onChange={(e) => upAfter({ title: e.target.value })} placeholder="¡Pedido confirmado!" />
            </label>
            <label className="ef-label">Mensaje (opcional)
              <textarea className="ef-input ef-opts" rows={2} value={after.message} onChange={(e) => upAfter({ message: e.target.value })} placeholder="Te contactamos por WhatsApp para coordinar la entrega." />
            </label>
            <span className="ef-label">Luego, el cliente…</span>
            <div className="ef-seg col" role="radiogroup" aria-label="Después del pedido">
              <button type="button" role="radio" aria-checked={after.target === 'none'} className={after.target === 'none' ? 'on' : ''} onClick={() => upAfter({ target: 'none' })}><Ic s={CheckCircleIcon} />Se queda viendo el mensaje</button>
              <button type="button" role="radio" aria-checked={after.target === 'thankyou'} className={after.target === 'thankyou' ? 'on' : ''} onClick={() => upAfter({ target: 'thankyou' })}><Ic s={PageIcon} />Va a «Estado del pedido»</button>
              <button type="button" role="radio" aria-checked={after.target === 'whatsapp'} className={after.target === 'whatsapp' ? 'on' : ''} onClick={() => upAfter({ target: 'whatsapp' })}><Ic s={ChatIcon} />Te escribe por WhatsApp y queda en «Estado del pedido»</button>
            </div>
            {after.target !== 'none' && (
              <p className="ef-hint">{after.target === 'whatsapp'
                ? 'Se abre WhatsApp con el mensaje ya escrito. Cuando el cliente vuelve al navegador, está en la página «Estado del pedido» de su compra.'
                : 'Al terminar la barra, el cliente pasa a la página «Estado del pedido» de su compra.'}</p>
            )}
            {after.target === 'whatsapp' && (
              <>
                <label className="ef-label">Tu número de WhatsApp (con el 1 delante)
                  <input className="ef-input" inputMode="tel" value={after.phone} placeholder="18095551234" onChange={(e) => upAfter({ phone: e.target.value.replace(/[^0-9]/g, '') })} />
                </label>
                <label className="ef-label">Mensaje que te llega (puedes usar {'{nombre}'})
                  <input className="ef-input" value={after.waText} onChange={(e) => upAfter({ waText: e.target.value })} />
                </label>
              </>
            )}
          </section>

          {/* 8 ─ Protección */}
          <section className="ef-card">
            <h2><span className="ef-n">8</span> Protección de pedidos</h2>
            <label className={`ef-pill big${blockBlacklist ? ' on' : ''}`}>
              <input type="checkbox" checked={blockBlacklist} onChange={(e) => { setBlockBlacklist(e.target.checked); touch(); }} />
              <Ic s={blockBlacklist ? ShieldCheckMarkIcon : ShieldNoneIcon} size={16} />{blockBlacklist ? 'Los clientes de la lista negra NO pueden pedir' : 'Los clientes de la lista negra pueden pedir'}
            </label>
            <p className="ef-hint">Si lo activas, cuando alguien que está en la lista negra de tu tienda en Figui intente pedir, el pedido no se hace y queda en Pedidos → Bloqueados. La lista se pasa sola de Figui al formulario cada pocos minutos.</p>
            <h3 className="ef-levtitle">No dejar pedir según la probabilidad de entrega en Figui</h3>
            <p className="ef-hint">Toca los niveles que quieres bloquear (puedes marcar varios). Es la misma probabilidad que ves en Figui: sale de los entregados, devueltos y cancelados del cliente en Figui y en la lista que compartieron otros e-commerce.</p>
            <div className="ef-levels">
              {([
                ['Baja probabilidad', 'menos de 50 %', blockLowDelivery, setBlockLowDelivery],
                ['Probabilidad media', 'de 50 % a 74 %', blockMediumDelivery, setBlockMediumDelivery],
                ['Poco historial sin recibir', 'menos de 3 pedidos y ninguno recibido', blockFewHistory, setBlockFewHistory],
              ] as const).map(([label, hint, on, set]) => (
                <label key={label} className={`ef-pill big ef-level${on ? ' on' : ''}`}>
                  <input type="checkbox" checked={on} onChange={(e) => { set(e.target.checked); touch(); }} />
                  <Ic s={on ? ShieldCheckMarkIcon : ShieldNoneIcon} size={16} />
                  <span><b>{label}</b><small>{on ? 'NO pueden pedir' : 'pueden pedir'} · {hint}</small></span>
                </label>
              ))}
            </div>
            <p className="ef-hint">Los de probabilidad alta y los clientes nuevos siempre pueden pedir. Cada intento bloqueado queda en Pedidos → Bloqueados con el motivo, y desde ahí puedes crear el pedido igual.</p>
          </section>

                  </div>

        {dirty && (
          <button type="button" className="ef-save-btn dirty ef-float-save" disabled={busy} onClick={save}>
            {!busy && <Ic s={SaveIcon} size={18} />}{busy ? 'Guardando…' : 'Guardar cambios'}
          </button>
        )}
        <div className="ef-preview">
          <Preview gpsEnabled={locMode === 'map'} fields={fields} tokens={pvTokens} offers={pvOffers} addons={data.previewAddons}
            unitPriceCents={pvProduct?.priceCents ?? pvInfo?.priceCents ?? 0} productImage={pvInfo?.image ?? pvProduct?.images?.[0] ?? null}
            shipping={{ ...data.shipping, defaultShippingCents: ship.mode === 'paid' ? cents(ship.cost) : 0, freeShippingOverCents: ship.mode === 'paid' && cents(ship.freeOver) > 0 ? cents(ship.freeOver) : null }}
            showTrigger focus={null}
            hint={pvId ? `Precios de «${pvProduct?.title ?? pvInfo?.title ?? 'tu producto'}».` : 'Así lo ve tu cliente.'} />
        </div>
      </div>
      {toast && <SavedToast content={toast} onDismiss={() => setToast(null)} />}
    </Frame>
  );
}

const CSS = `
.ef{
  --blue-grad:linear-gradient(180deg,#4A9DF8 0%,#1A73E8 100%);
  --blue-glow:0 8px 18px -6px rgba(26,115,232,.55),0 2px 4px rgba(26,115,232,.18),inset 0 1px 0 rgba(255,255,255,.24);
  /* Lo elegido: negro en claro, blanco en oscuro (el azul queda para guardar y los números). */
  --sel-grad:linear-gradient(180deg,#2B2F36 0%,#0B0D10 100%);
  --sel-glow:0 8px 16px -8px rgba(0,0,0,.5),0 2px 4px rgba(0,0,0,.12),inset 0 1px 0 rgba(255,255,255,.12);
  --sel-ink:#fff;
  --green-grad:linear-gradient(180deg,#34D07A 0%,#16A34A 100%);
  --green-glow:0 10px 22px -8px rgba(22,163,74,.6),0 2px 4px rgba(22,163,74,.2),inset 0 1px 0 rgba(255,255,255,.28);
  --soft-grad:linear-gradient(180deg,#FFFFFF 0%,#F6F8FB 100%);
  --soft-shadow:0 1px 2px rgba(16,24,40,.06),0 3px 8px -3px rgba(16,24,40,.10),inset 0 1px 0 #fff;
  --soft-shadow-hover:0 2px 4px rgba(16,24,40,.06),0 8px 16px -6px rgba(16,24,40,.14),inset 0 1px 0 #fff;
  --line:#E3E7ED;--ink:#0A1120;--muted:#667085;--page:#F2F4F8;
  display:grid;grid-template-columns:minmax(0,560px) minmax(0,1fr);gap:18px;align-items:start;padding:16px;max-width:1240px;margin:0 auto;
  font-family:Inter,-apple-system,BlinkMacSystemFont,sans-serif;color:var(--ink)}
.ef-ic{width:20px;height:20px;fill:currentColor;flex:none}
.ef button{transition:transform .12s ease,box-shadow .15s ease,filter .15s ease}
.ef button:active{transform:translateY(1px)}
.ef-side{display:flex;flex-direction:column;gap:14px;min-width:0;padding-bottom:24px}
.ef-head{display:flex;align-items:flex-start;justify-content:space-between;gap:14px}
.ef-float-save{position:fixed;right:20px;bottom:20px;z-index:30;animation:ef-pop .25s cubic-bezier(.34,1.4,.64,1)}
@keyframes ef-pop{from{transform:scale(.8);opacity:0}to{transform:none;opacity:1}}
.ef-head h1{margin:0;font-size:24px;font-weight:800;letter-spacing:-.01em}
.ef-head p{margin:6px 0 0;color:#475467;font-size:15px;line-height:1.45}
.ef-card{background:#fff;border-radius:18px;padding:18px;border:1px solid var(--line);box-shadow:0 1px 2px rgba(16,24,40,.06),0 8px 24px -12px rgba(16,24,40,.12)}
.ef-card h2{display:flex;align-items:center;gap:10px;margin:0 0 6px;font-size:19px;font-weight:800}
.ef-n{display:inline-grid;place-items:center;width:32px;height:32px;border-radius:50%;background:var(--blue-grad);box-shadow:var(--blue-glow);color:#fff;font-size:15px;flex:none}
.ef-hint{margin:0 0 12px;color:var(--muted);font-size:14px;line-height:1.45}
.ef-hint a{color:#1A73E8;font-weight:700}
.ef-done-pv{display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center;padding:18px 14px;margin:0 0 14px;border-radius:14px;border:1px dashed var(--line);background:#f8fafc}
.ef-done-pv b{font-size:17px;color:#111827}.ef-done-pv span{font-size:13.5px;color:#4b5563;line-height:1.45;white-space:pre-line}
.ef-done-tick{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:#16a34a;color:#fff;box-shadow:0 6px 16px -6px rgba(22,163,74,.6)}
.ef-done-tick svg{width:22px;height:22px}
.ef-done-bar{display:block;width:70%;height:4px;border-radius:4px;margin-top:6px;background:linear-gradient(90deg,#16a34a 55%,#e5e7eb 55%)}
.ef-fields{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
.ef-field{display:flex;gap:10px;align-items:flex-start;border:1px solid var(--line);border-radius:14px;padding:10px;background:var(--soft-grad);box-shadow:var(--soft-shadow)}
.ef-field.off{opacity:.55}
.ef-submitrow{border-style:dashed;background:transparent;box-shadow:none}
.ef-submitpv{display:flex;align-items:center;justify-content:center;height:42px;margin-top:6px;border-radius:11px;font-size:15px;font-weight:700;box-shadow:0 1px 2px rgba(16,24,40,.12);pointer-events:none}
.ef-submithint{display:block;margin-top:7px;font-size:13px;color:var(--muted,#667085);line-height:1.35}
.ef-offerspv{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:6px;pointer-events:none}
.ef-offerspv i{display:flex;align-items:center;justify-content:center;height:30px;border:1.5px solid var(--line,#E4E7EC);border-radius:9px;font-style:normal;font-weight:800;font-size:13px;color:#475467;background:#fff}
.ef-offerspv i.on{border-color:#4f6b94;box-shadow:0 0 0 3px rgba(79,107,148,.15);color:#101828}
.ef-grip{display:grid;place-items:center;flex:none;width:34px;min-height:44px;align-self:stretch;border:1px solid var(--line);border-radius:10px;background:var(--soft-grad);box-shadow:var(--soft-shadow);color:#667085;cursor:grab;touch-action:none;padding:0}
.ef-grip:hover{box-shadow:var(--soft-shadow-hover);color:#344054}
.ef-grip:active{cursor:grabbing}
.ef-field.dragging{box-shadow:0 14px 30px -10px rgba(16,24,40,.35);border-color:#BFD5F2;opacity:.97}
.ef-move{display:flex;flex-direction:column;gap:5px}
.ef-move button{display:grid;place-items:center;width:38px;height:31px;border:1px solid var(--line);border-radius:9px;background:var(--soft-grad);box-shadow:var(--soft-shadow);font-size:12px;cursor:pointer;color:#344054}
.ef-move button:hover:not(:disabled){box-shadow:var(--soft-shadow-hover)}
.ef-move button:disabled{opacity:.35;cursor:default;box-shadow:none}
.ef-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:7px}
.ef-kind{font-size:12px;font-weight:700;color:#98A2B3;text-transform:uppercase;letter-spacing:.04em}
.ef-input{width:100%;box-sizing:border-box;border:1px solid #D0D5DD;border-radius:11px;padding:11px 12px;font:inherit;font-size:16px;background:#fff;color:var(--ink);outline:none;box-shadow:inset 0 1px 2px rgba(16,24,40,.05)}
.ef-input:focus{border-color:#4F8FE0;box-shadow:0 0 0 3px rgba(79,143,224,.18)}
.ef-opts{resize:vertical;font-size:15px;line-height:1.5}
.ef-toggles{display:flex;gap:8px;flex-wrap:wrap}
.ef-pill{display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:99px;border:1px solid var(--line);background:var(--soft-grad);box-shadow:var(--soft-shadow);font-size:14px;font-weight:600;cursor:pointer;user-select:none;color:#475467;transition:box-shadow .15s ease}
.ef-pill:hover{box-shadow:var(--soft-shadow-hover)}
.ef-pill input{position:absolute;opacity:0;pointer-events:none}
.ef-pill.on{background:var(--sel-grad);border-color:transparent;color:var(--sel-ink);box-shadow:var(--sel-glow)}
.ef-pill.big{margin-top:12px;padding:12px 16px;font-size:15px}
.ef-levtitle{margin:22px 0 0;font-size:15px;font-weight:700}
.ef-photos{margin-top:12px}
.ef-levels{display:flex;flex-wrap:wrap;gap:0 10px}
.ef-level span{display:flex;flex-direction:column;line-height:1.25}
.ef-level small{font-size:12px;font-weight:500;opacity:.8}
.ef-del{display:grid;place-items:center;color:#D92D20;border:1px solid #FECDCA;background:linear-gradient(180deg,#FFF6F5,#FEE4E2);box-shadow:0 1px 2px rgba(180,35,24,.08),inset 0 1px 0 #fff;width:40px;height:40px;border-radius:11px;font-size:17px;cursor:pointer;flex:none}
.ef-sub{margin:16px 0 8px;font-weight:800;font-size:15px}
.ef-sub.sm{margin:12px 0 6px;font-size:13px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.ef-kind{display:inline-flex;align-items:center;gap:5px}
.ef-divider-line{display:block;height:2px;margin:10px 0;border-radius:2px;background:var(--line)}
.ef-saves button.ef-savetxt{padding:0 14px;background:var(--soft-grad);color:var(--ink);font-weight:700}
.ef-saves button.ef-savetxt.on{background:var(--sel-grad);color:var(--sel-ink);box-shadow:var(--sel-glow)}
.ef-summary-note{display:block;margin-top:4px;font-size:14px;font-weight:600;color:var(--muted, #667085)}
.ef-more{font:inherit;font-size:14px;font-weight:600}
.ef-field.open{border-color:#BFD5F2}
.ef-detail{margin-top:8px;padding:14px;border-radius:14px;background:var(--detail,#fff);border:1px solid var(--line)}
html.cod-dark .ef-detail{--detail:#10141a}
.ef-morebtns{display:flex;flex-direction:column;gap:8px;margin-top:12px}
.ef-morebtns .ef-btn-ghost{justify-content:flex-start;font-size:14px}
.ef-morebtns .ef-more,.ef-lookbtn{justify-content:flex-start;text-align:left;width:100%;padding:11px 14px;border-radius:12px}
.ef-lookbtn{margin:0 0 12px}
.ef-lookpanel{margin:0 0 10px}
.ef-add{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
.ef-add button{display:flex;align-items:center;gap:8px;padding:13px 12px;border:1px solid var(--line);border-radius:13px;background:var(--soft-grad);box-shadow:var(--soft-shadow);font:inherit;font-size:15px;font-weight:600;cursor:pointer;text-align:left;color:var(--ink)}
.ef-add button:hover{box-shadow:var(--soft-shadow-hover);border-color:#BFD5F2}
.ef-add-ic{display:grid;place-items:center;width:32px;height:32px;border-radius:9px;background:#EEF4FF;color:#1A73E8;flex:none}
.ef-label{display:flex;flex-direction:column;gap:6px;margin:10px 0 0;font-size:14px;font-weight:700;color:#344054}
.ef-colors{display:flex;gap:10px;flex-wrap:wrap;margin-top:6px}
.ef-pbtn{display:flex;align-items:center;gap:12px;padding:10px 12px;margin:8px 0;border:1px solid var(--line);border-radius:14px;background:var(--card,transparent)}
.ef-pbtn-pv{flex:none;padding:8px 14px;border-radius:999px;font-weight:800;font-size:13px;max-width:140px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ef-pbtn-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.ef-pbtn-main b{font-size:14px;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ef-colors button,.ef-custom{width:42px;height:42px;border-radius:50%;border:3px solid #fff;box-shadow:0 0 0 1px #D0D5DD,0 4px 10px -4px rgba(16,24,40,.25),inset 0 1px 0 rgba(255,255,255,.3);cursor:pointer}
.ef-colors button.on{box-shadow:0 0 0 3px #0B0D10,0 6px 14px -4px rgba(0,0,0,.4)}
.ef-custom{display:grid;place-items:center;background:var(--soft-grad);color:#475467;position:relative;overflow:hidden}
.ef-custom input{position:absolute;inset:0;opacity:0;cursor:pointer}
.ef-saves{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}
.ef-saves button{min-width:58px;height:34px;padding:0 10px;border-radius:99px;border:0;font:inherit;font-size:13px;font-weight:800;cursor:pointer;
  box-shadow:0 0 0 1px rgba(16,24,40,.12)}
.ef-saves button.on{box-shadow:0 0 0 3px #0B0D10}
.ef-savecustom{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:8px;font-size:13px;font-weight:600;color:#475467}
.ef-savecustom label{display:inline-flex;align-items:center;gap:6px;cursor:pointer}
.ef-savecustom input{width:34px;height:28px;padding:0;border:1px solid #D0D5DD;border-radius:8px;background:none;cursor:pointer}
.ef-savepv{display:inline-block;padding:3px 10px;border-radius:99px;font-size:12px;font-weight:800}
.ef-seg{display:flex;gap:6px;padding:5px;border-radius:14px;background:#F2F4F7;box-shadow:inset 0 1px 2px rgba(16,24,40,.08);flex-wrap:wrap}
.ef-seg.col{flex-direction:column}
.ef-seg button{display:flex;align-items:center;justify-content:center;gap:8px;flex:1;min-width:0;padding:11px 12px;border:0;border-radius:10px;background:transparent;font:inherit;font-size:15px;font-weight:700;color:#475467;cursor:pointer;text-align:center}
.ef-seg.col button{justify-content:flex-start;text-align:left}
.ef-seg button.on{background:var(--sel-grad);color:var(--sel-ink);box-shadow:var(--sel-glow)}
.ef-seg.small{padding:3px;flex:none}
.ef-seg.small button{padding:8px 11px;font-size:14px}
.ef-locmode{margin-top:8px;flex:none}
.ef-prod,.ef-coupon{border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:10px;background:var(--soft-grad);box-shadow:var(--soft-shadow)}
.ef-coupon{padding:4px 12px}
.ef-coupon .ef-row:first-child{border-top:0}
.ef-w{min-width:78px}
.ef-prod-head{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:6px}
.ef-prod-head b{display:block;font-size:16px}
.ef-prod-head small{display:block;color:var(--muted);font-size:13px;margin-top:2px}
.ef-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 0;border-top:1px dashed var(--line);font-size:15px;font-weight:600}
.ef-qty{width:70px!important;text-align:center}
.ef-code{flex:1;min-width:140px;width:auto!important;text-transform:uppercase}
.ef-money{display:flex;align-items:center;border:1px solid #D0D5DD;border-radius:11px;background:#fff;padding-left:10px;flex:1;min-width:120px;box-shadow:inset 0 1px 2px rgba(16,24,40,.05)}
.ef-money:focus-within{border-color:#4F8FE0;box-shadow:0 0 0 3px rgba(79,143,224,.18)}
.ef-money i{font-style:normal;color:#98A2B3;font-weight:600}
.ef-money .ef-input{border:0;box-shadow:none}
.ef-x{display:grid;place-items:center;border:0;background:transparent;font-size:16px;color:#98A2B3;cursor:pointer;width:32px;height:32px;border-radius:8px}
.ef-x:hover{background:#F2F4F7;color:#475467}
.ef-row small{flex-basis:100%;font-size:13px;font-weight:600}
.ef-save{color:#067647}.ef-warn{color:#B54708}
.ef-link{display:inline-flex;align-items:center;gap:6px;border:0;background:transparent;color:#1A73E8;font:inherit;font-size:14px;font-weight:700;cursor:pointer;padding:8px 0}
.ef-btn-ghost{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;padding:14px;border:1px solid var(--line);border-radius:13px;background:var(--soft-grad);box-shadow:var(--soft-shadow);font:inherit;font-size:15px;font-weight:700;cursor:pointer;color:var(--ink)}
.ef-btn-ghost:hover{box-shadow:var(--soft-shadow-hover);border-color:#BFD5F2}
.ef-save-btn{flex:none;display:inline-flex;align-items:center;gap:7px;height:42px;padding:0 18px;border-radius:12px;font:inherit;font-size:15px;font-weight:750;cursor:pointer;border:1px solid var(--line);background:var(--soft-grad);color:var(--muted);box-shadow:var(--soft-shadow)}
.ef-save-btn.dirty{border-color:transparent;background:var(--blue-grad);color:#fff;box-shadow:var(--blue-glow)}
.ef-save-btn.dirty:hover{filter:brightness(1.05)}
.ef-save-btn:hover{filter:brightness(1.04)}
.ef-save-btn:disabled{opacity:.7}
.ef-preview{position:sticky;top:calc(var(--cod-sticky-top,70px) + 6px);height:calc(100vh - var(--cod-sticky-top,70px) - 22px);min-height:560px;border-radius:18px;overflow:hidden;border:1px solid var(--line);box-shadow:0 8px 24px -12px rgba(16,24,40,.18);background:#f1f1f1}
/* ── Modo oscuro (mismos colores que Figui) ── */
html.cod-dark .ef{--soft-grad:linear-gradient(180deg,#262a32 0%,#20242b 100%);
  --soft-shadow:0 1px 2px rgba(0,0,0,.4),0 3px 8px -3px rgba(0,0,0,.5),inset 0 1px 0 rgba(255,255,255,.04);
  --soft-shadow-hover:0 2px 4px rgba(0,0,0,.45),0 8px 16px -6px rgba(0,0,0,.6),inset 0 1px 0 rgba(255,255,255,.05);
  --line:#2f333a;--ink:#e4e8ef;--muted:#9fa5ae;--page:#10141a;
  --sel-grad:linear-gradient(180deg,#FFFFFF 0%,#E4E7EB 100%);--sel-glow:0 8px 16px -8px rgba(0,0,0,.6),inset 0 1px 0 #fff;--sel-ink:#0B0D10}
html.cod-dark .ef-head p,html.cod-dark .ef-pill,html.cod-dark .ef-seg button{color:#b4bac4}
html.cod-dark .ef-label{color:#c9ced6}
html.cod-dark .ef-done-pv{background:#12161c;border-color:#2a3039}html.cod-dark .ef-done-pv b{color:#f3f4f6}html.cod-dark .ef-done-pv span{color:#aab2bf}
html.cod-dark .ef-done-bar{background:linear-gradient(90deg,#16a34a 55%,#2a3039 55%)}
html.cod-dark .ef-card{background:#1a1e25;box-shadow:0 1px 2px rgba(0,0,0,.4),0 8px 24px -12px rgba(0,0,0,.6)}
html.cod-dark .ef-input,html.cod-dark .ef-money{background:#10141a;border-color:#3a3f48;color:#e4e8ef;box-shadow:inset 0 1px 2px rgba(0,0,0,.3)}
html.cod-dark .ef-money .ef-input{background:transparent}
html.cod-dark .ef-input::placeholder{color:#6f7682}
html.cod-dark .ef-move button,html.cod-dark .ef-grip,html.cod-dark .ef-custom{color:#c9ced6}
html.cod-dark .ef-seg{background:#10141a;box-shadow:inset 0 1px 2px rgba(0,0,0,.5)}
html.cod-dark .ef-seg button.on,html.cod-dark .ef-pill.on{color:var(--sel-ink)}
html.cod-dark .ef-del{background:linear-gradient(180deg,#3d1c24,#33171d);border-color:#5c2630;color:#ff8a80;box-shadow:none}
html.cod-dark .ef-add-ic{background:#1c2b40;color:#5AA0F2}
html.cod-dark .ef-add button:hover,html.cod-dark .ef-btn-ghost:hover{border-color:#3d5a80}
html.cod-dark .ef-colors button,html.cod-dark .ef-custom{border-color:#1a1e25;box-shadow:0 0 0 1px #3a3f48,0 4px 10px -4px rgba(0,0,0,.6)}
html.cod-dark .ef-colors button.on{box-shadow:0 0 0 3px #FFFFFF,0 6px 14px -4px rgba(0,0,0,.6)}
html.cod-dark .ef-saves button.on{box-shadow:0 0 0 3px #FFFFFF}
html.cod-dark .ef-savecustom{color:#c3c8d0}
html.cod-dark .ef-savecustom input{border-color:#3a3f48}
html.cod-dark .ef-x{color:#7f8692}
html.cod-dark .ef-x:hover{background:#262a32;color:#c9ced6}
html.cod-dark .ef-save{color:#4ade80}html.cod-dark .ef-warn{color:#fbbf24}
html.cod-dark .ef-hint a,html.cod-dark .ef-link{color:#5AA0F2}
html.cod-dark html.cod-dark .ef-preview{background:#10141a;box-shadow:0 8px 24px -12px rgba(0,0,0,.6)}
html.cod-nobar .ef{max-width:none;margin:0;padding:0 2px 16px;grid-template-columns:minmax(0,600px) minmax(0,1fr)}
@media (max-width: 900px){
  .ef{grid-template-columns:1fr;padding:12px}
  html.cod-nobar .ef{grid-template-columns:1fr;padding:0 2px 16px}
  .ef-preview{position:relative;top:0;height:640px}
}
`;
