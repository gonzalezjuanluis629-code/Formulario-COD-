import { useEffect, useMemo, useState } from 'react';
import {
  Badge, Banner, BlockStack, Box, Button, ButtonGroup, Checkbox, Frame, InlineStack, Page, Select, Tabs, Text, TextField,
} from '@shopify/polaris';
import { ArrowDownIcon, ArrowUpIcon, DeleteIcon, PlusIcon } from '@shopify/polaris-icons';
import { useFetcher, useLoaderData, useSearchParams } from 'react-router';
import type { ActionFunctionArgs, LoaderFunctionArgs } from 'react-router';
import { EXIT_GIFT_ICONS, EXIT_OFFER_CODE, ExitIntentSchema, MAX_EXIT_GIFTS, ShopSettingsSchema, ThemeTokensSchema, type ExitGift, type ExitIntent, type Field } from '@cod/contracts';
import { Prisma } from '@prisma/client';
import { requireShop } from '../lib/shop.server';
import { gpsOn } from '../lib/gps.server';
import { db } from '../db.server';
import { Preview } from '../features/builder/Preview';
import { DEFAULT_FIELDS } from '../lib/defaults';
import { SavedToast } from '../components/SavedToast';
import { pickResources } from '../lib/base';
import { Color } from '../features/builder/DesignPanel';
import { GIFT_ICONS } from '../../../widget/src/ui/exit';

/**
 * «Antes de irse»: lo que ve el cliente si cierra el formulario sin pedir
 * («Elige un regalo» y, si también lo cierra, «¿Por qué no compraste?»), y los
 * resultados: qué regalo eligen más, cuánto venden con cada uno y por qué no compran.
 */

const DAY = 86_400_000;
/** Fecha YYYY-MM-DD de República Dominicana (UTC-4, sin horario de verano). */
const rdDate = (d: Date) => new Date(d.getTime() - 4 * 3_600_000).toISOString().slice(0, 10);
const rdStart = (s: string) => new Date(`${s}T04:00:00.000Z`);

function range(params: URLSearchParams): { from: string; to: string; preset: string } {
  const today = rdDate(new Date());
  const preset = params.get('r') ?? '30';
  if (preset === 'custom') {
    const ok = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
    const from = ok(params.get('from')) ?? today;
    const to = ok(params.get('to')) ?? today;
    return from <= to ? { from, to, preset } : { from: to, to: from, preset };
  }
  const days = preset === 'today' ? 1 : Math.max(1, Math.min(365, Number(preset) || 30));
  return { from: rdDate(new Date(Date.now() - (days - 1) * DAY)), to: today, preset };
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { shop } = await requireShop(request);
  const url = new URL(request.url);
  const { from, to, preset } = range(url.searchParams);
  const gte = rdStart(from);
  const lt = new Date(rdStart(to).getTime() + DAY);
  const when = { gte, lt };

  const settings = ShopSettingsSchema.parse(shop.settings ?? {});
  const [form, theme, counts, answers, sales, chosen] = await Promise.all([
    db.form.findFirst({ where: { shopId: shop.id, status: { not: 'ARCHIVED' } }, orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }] }),
    db.theme.findFirst({ where: { shopId: shop.id, isDefault: true } }),
    db.exitEvent.groupBy({ by: ['kind'], where: { shopId: shop.id, createdAt: when }, _count: { _all: true } }),
    db.exitEvent.findMany({
      where: { shopId: shop.id, kind: 'SURVEY_ANSWER', createdAt: when },
      orderBy: { createdAt: 'desc' }, take: 500,
      select: { id: true, reason: true, comment: true, product: true, createdAt: true },
    }),
    // Pedidos con regalo (o con la oferta de antes, de un solo descuento).
    db.$queryRaw<{ totals: unknown }[]>(Prisma.sql`
      SELECT "totals" FROM "Submission"
      WHERE "shopId" = ${shop.id} AND "createdAt" >= ${gte} AND "createdAt" < ${lt}
        AND "status"::text IN ('PENDING', 'CONFIRMED', 'HELD')
        AND ("totals"->'exitGift'->>'id' IS NOT NULL OR "totals"->'appliedDiscount'->>'code' = ${EXIT_OFFER_CODE})`),
    db.exitEvent.groupBy({ by: ['gift'], where: { shopId: shop.id, kind: 'OFFER_ACCEPTED', createdAt: when }, _count: { _all: true } }),
  ]);
  const version = form?.currentVersionId ? await db.formVersion.findUnique({ where: { id: form.currentVersionId } }) : null;
  const count = (k: string) => counts.find((c) => c.kind === k)?._count._all ?? 0;

  // Motivos con su porcentaje (los que solo dejaron comentario cuentan como «Otro»).
  const byReason = new Map<string, number>();
  for (const a of answers) byReason.set(a.reason || 'Otro', (byReason.get(a.reason || 'Otro') ?? 0) + 1);

  // Por regalo: cuántos lo eligieron, pedidos y ventas.
  type T = { totalCents?: number; exitGift?: { id: string; name: string } | null };
  const names = new Map(settings.exitIntent.offer.gifts.map((g) => [g.id, g.name]));
  const per = new Map<string, { id: string; name: string; chosen: number; orders: number; revenueCents: number }>();
  const row = (id: string, name?: string) => {
    let r = per.get(id);
    if (!r) { r = { id, name: names.get(id) ?? name ?? 'Oferta anterior', chosen: 0, orders: 0, revenueCents: 0 }; per.set(id, r); }
    return r;
  };
  for (const c of chosen) row(c.gift ?? 'oferta').chosen += c._count._all;
  for (const s of sales) {
    const t = s.totals as T;
    const r = row(t.exitGift?.id ?? 'oferta', t.exitGift?.name);
    r.orders += 1;
    r.revenueCents += t.totalCents ?? 0;
  }

  return {
    gpsEnabled: gpsOn(shop),
    exit: settings.exitIntent,
    fields: ((version?.schema as Field[] | undefined) ?? DEFAULT_FIELDS),
    tokens: ThemeTokensSchema.parse(theme?.tokens ?? {}),
    shipping: { defaultShippingCents: settings.defaultShippingCents, freeShippingOverCents: settings.freeShippingOverCents, codFeeCents: settings.codFeeCents },
    currency: settings.currency,
    range: { from, to, preset },
    stats: {
      offerShown: count('OFFER_SHOWN'),
      offerAccepted: count('OFFER_ACCEPTED'),
      surveyShown: count('SURVEY_SHOWN'),
      answered: answers.length,
      orders: sales.length,
      revenueCents: sales.reduce((s, r) => s + ((r.totals as { totalCents?: number })?.totalCents ?? 0), 0),
    },
    gifts: [...per.values()].sort((a, b) => b.chosen - a.chosen || b.orders - a.orders),
    reasons: [...byReason.entries()].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n),
    answers: answers.slice(0, 100).map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
  };
}

type Result = { ok: boolean; message: string };

export async function action({ request }: ActionFunctionArgs): Promise<Result> {
  const { shop } = await requireShop(request);
  const fd = await request.formData();
  let body: unknown;
  try { body = JSON.parse(String(fd.get('exit'))); } catch { return { ok: false, message: 'No se pudo leer lo que guardaste.' }; }
  // Cada regalo con nombre (y con producto, si es un producto de la tienda).
  const rawGifts = ((body as { offer?: { gifts?: unknown } })?.offer?.gifts ?? []) as Partial<ExitGift>[];
  if (!Array.isArray(rawGifts)) return { ok: false, message: 'No se pudo leer lo que guardaste.' };
  if (rawGifts.length > MAX_EXIT_GIFTS) return { ok: false, message: `Pon hasta ${MAX_EXIT_GIFTS} regalos.` };
  for (const g of rawGifts) {
    if (!String(g?.name ?? '').trim()) return { ok: false, message: 'Ponle nombre a cada regalo.' };
    if (g.type === 'PRODUCT' && !g.variantId) return { ok: false, message: `Elige el producto del regalo «${String(g.name).trim()}».` };
    if (g.type === 'PERCENT' && !(Number(g.valueBps) > 0)) return { ok: false, message: `Pon el porcentaje del regalo «${String(g.name).trim()}».` };
    if (g.type === 'FIXED' && !(Number(g.valueCents) > 0)) return { ok: false, message: `Pon el monto del regalo «${String(g.name).trim()}».` };
  }
  const exit = ExitIntentSchema.parse(body);
  exit.survey.options = exit.survey.options.map((o) => o.trim().slice(0, 80)).filter(Boolean).slice(0, 10);
  if (exit.survey.enabled && !exit.survey.options.length) return { ok: false, message: 'Pon al menos una opción en «¿Por qué no compraste?».' };
  if (!exit.survey.options.length) exit.survey.options = ExitIntentSchema.parse({}).survey.options;
  if (exit.offer.enabled && !exit.offer.gifts.some((g) => g.enabled)) {
    return { ok: false, message: 'Deja al menos un regalo encendido (o apaga «Elige un regalo»).' };
  }
  // Solo cambia «Antes de irse»: el resto de ajustes (y sus claves) queda igual.
  const raw = (shop.settings ?? {}) as Record<string, unknown>;
  await db.shop.update({ where: { id: shop.id }, data: { settings: { ...raw, exitIntent: exit } as object } });
  return { ok: true, message: 'Cambios guardados.' };
}

type Tab = 'offer' | 'survey' | 'results';
const TABS: { id: Tab; content: string }[] = [
  { id: 'offer', content: 'Elige un regalo' },
  { id: 'survey', content: '¿Por qué no compraste?' },
  { id: 'results', content: 'Resultados' },
];


export default function ExitIntentPage() {
  const data = useLoaderData<typeof loader>();
  const fetcher = useFetcher<Result>();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>(params.get('ver') === 'resultados' ? 'results' : 'offer');
  const [x, setX] = useState<ExitIntent>(data.exit);
  const [dirty, setDirty] = useState(false);
  const [screen, setScreen] = useState<'survey' | 'thanks'>('survey');
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const [openGift, setOpenGift] = useState<string | null>(data.exit.offer.gifts[0]?.id ?? null);

  useEffect(() => {
    if (fetcher.state !== 'idle' || !fetcher.data) return;
    setToast({ text: fetcher.data.message, error: !fetcher.data.ok });
    if (fetcher.data.ok) setDirty(false);
  }, [fetcher.state, fetcher.data]);

  const offer = (p: Partial<ExitIntent['offer']>) => { setX((v) => ({ ...v, offer: { ...v.offer, ...p } })); setDirty(true); };
  const gifts = x.offer.gifts;
  const setGifts = (g: ExitGift[]) => offer({ gifts: g });
  const updGift = (id: string, p: Partial<ExitGift>) => setGifts(gifts.map((g) => (g.id === id ? { ...g, ...p } : g)));
  const moveGift = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= gifts.length) return;
    const next = [...gifts];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setGifts(next);
  };
  const addGift = () => {
    const g: ExitGift = {
      id: `g${Date.now().toString(36)}`, enabled: true, type: 'PERK', name: '', worthCents: 0, valueBps: 1000, valueCents: 0,
      icon: 'gift', image: '', variantId: '', productTitle: '', tag: '',
    };
    setGifts([...gifts, g]);
    setOpenGift(g.id);
  };
  const pickGiftProduct = async (id: string) => {
    const picked = await pickResources({ type: 'product' });
    const p = picked?.[0];
    const v = p?.variants?.[0];
    if (!p || !v) return;
    const img = p.images?.[0]?.originalSrc || p.images?.[0]?.url || '';
    const g = gifts.find((y) => y.id === id);
    updGift(id, {
      variantId: v.id, productTitle: p.title,
      ...(img && !g?.image ? { image: img } : {}),
      ...(!g?.name ? { name: p.title.slice(0, 60) } : {}),
      ...(v.price && !g?.worthCents ? { worthCents: Math.round(Number(v.price) * 100) } : {}),
    });
  };
  const survey = (p: Partial<ExitIntent['survey']>) => { setX((v) => ({ ...v, survey: { ...v.survey, ...p } })); setDirty(true); };

  const save = async () => {
    const url = new URL(window.location.href);
    const shopify = (window as unknown as { shopify?: { idToken?: () => Promise<string> } }).shopify;
    if (shopify?.idToken) url.searchParams.set('id_token', await shopify.idToken());
    fetcher.submit({ exit: JSON.stringify(x) }, { method: 'post', action: `${url.pathname}${url.search}` });
  };

  const pv = useMemo(() => ({
    screen: tab === 'survey' ? screen : 'offer' as const,
    config: x,
  }), [tab, screen, x]);

  const switchTab = (t: Tab) => {
    setTab(t);
    const next = new URLSearchParams(params);
    if (t === 'results') next.set('ver', 'resultados'); else next.delete('ver');
    setParams(next, { replace: true, preventScrollReset: true });
  };

  return (
    <Frame>
      <style>{CSS}</style>
      <Page
        fullWidth
        title="Antes de irse"
        subtitle="Lo que ve el cliente si cierra el formulario sin pedir"
        titleMetadata={dirty ? <Badge tone="attention">Cambios sin guardar</Badge> : undefined}
        primaryAction={tab === 'results' ? undefined : { content: 'Guardar', loading: fetcher.state !== 'idle', disabled: !dirty, onAction: save }}
      >
        <div className="cx-tabs">
          <Tabs tabs={TABS} selected={TABS.findIndex((t) => t.id === tab)} onSelect={(i) => switchTab(TABS[i]!.id)} />
        </div>

        {tab === 'results' ? <Results /> : (
          <div className="cod-editor">
            <div className="cod-editor-side">
              <div className="cod-editor-body">
                {tab === 'offer' && (
                  <BlockStack gap="400">
                    <OnOff
                      on={x.offer.enabled} onChange={(v) => offer({ enabled: v })}
                      title="Elige un regalo"
                      text="Si el cliente cierra el formulario sin pedir, le sale «Elige un regalo». Escoge uno y vuelve al formulario con el regalo puesto, gratis." />

                    <BlockStack gap="200">
                      <InlineStack align="space-between" blockAlign="center">
                        <Text as="h3" variant="headingSm">Regalos</Text>
                        <Text as="span" variant="bodySm" tone="subdued">{gifts.length} de {MAX_EXIT_GIFTS}</Text>
                      </InlineStack>
                      {gifts.length === 0 && <p className="cx-empty">Agrega de 2 a {MAX_EXIT_GIFTS} regalos para que el cliente elija.</p>}
                      {gifts.map((g, i) => (
                        <GiftCard key={g.id} g={g} i={i} total={gifts.length} open={openGift === g.id}
                          onToggle={() => setOpenGift(openGift === g.id ? null : g.id)}
                          onChange={(p) => updGift(g.id, p)}
                          onMove={(d) => moveGift(i, d)}
                          onDelete={() => setGifts(gifts.filter((y) => y.id !== g.id))}
                          onPick={() => pickGiftProduct(g.id)} />
                      ))}
                      <div>
                        <Button icon={PlusIcon} disabled={gifts.length >= MAX_EXIT_GIFTS} onClick={addGift}>Agregar regalo</Button>
                      </div>
                    </BlockStack>

                    <BlockStack gap="300">
                      <Text as="h3" variant="headingSm">Textos</Text>
                      <TextField label="Etiqueta de arriba" value={x.offer.badge} onChange={(v) => offer({ badge: v })} autoComplete="off" maxLength={30} helpText="Déjala vacía para no mostrarla." />
                      <TextField label="Título" value={x.offer.title} onChange={(v) => offer({ title: v })} autoComplete="off" maxLength={80} />
                      <TextField label="Texto" value={x.offer.text} onChange={(v) => offer({ text: v })} autoComplete="off" multiline={2} maxLength={200} />
                      <TextField label="Botón" value={x.offer.button} onChange={(v) => offer({ button: v })} autoComplete="off" maxLength={60}
                        helpText={<>Escribe <b>{'{regalo}'}</b> donde quieras el nombre del regalo elegido. Ej.: «Pedir con: {'{regalo}'}».</>}
                        connectedRight={x.offer.button.toLowerCase().includes('{regalo}') ? undefined
                          : <Button onClick={() => offer({ button: 'Pedir con: {regalo}' })}>Usar «Pedir con: {'{regalo}'}»</Button>} />
                      <TextField label="Para no aceptar" value={x.offer.decline} onChange={(v) => offer({ decline: v })} autoComplete="off" maxLength={40} />
                    </BlockStack>

                    <ColorSet title="Colores" value={x.offer.colors} onChange={(c) => offer({ colors: c })} items={[
                      ['badgeBg', 'Fondo de la etiqueta', 'La de arriba («REGALO GRATIS»).'],
                      ['badgeText', 'Texto de la etiqueta', ''],
                      ['title', 'Título', ''],
                      ['text', 'Texto', ''],
                      ['accent', 'Lo elegido', 'Borde del regalo marcado, su círculo y los iconos.'],
                      ['free', 'Etiqueta «GRATIS»', ''],
                      ['buttonBg', 'Fondo del botón', ''],
                      ['buttonText', 'Texto del botón', ''],
                    ]} />

                    <Banner tone="info">
                      Sale una sola vez por visita y solo si el cliente no ha pedido. Un regalo por pedido. El pedido llega a Shopify con las etiquetas «Oferta de salida» y «Regalo: …».
                    </Banner>
                  </BlockStack>
                )}

                {tab === 'survey' && (
                  <BlockStack gap="400">
                    <OnOff
                      on={x.survey.enabled} onChange={(v) => survey({ enabled: v })}
                      title="¿Por qué no compraste?"
                      text="Sale si el cliente cierra también la oferta (o si la oferta está apagada). Las respuestas llegan a «Resultados»." />

                    <BlockStack gap="300">
                      <Text as="h3" variant="headingSm">Textos</Text>
                      <TextField label="Pregunta" value={x.survey.title} onChange={(v) => survey({ title: v })} autoComplete="off" maxLength={80} />
                      <TextField label="Texto" value={x.survey.text} onChange={(v) => survey({ text: v })} autoComplete="off" maxLength={160} />
                    </BlockStack>

                    <BlockStack gap="200">
                      <Text as="h3" variant="headingSm">Opciones</Text>
                      {x.survey.options.map((o, i) => (
                        <InlineStack key={i} gap="200" wrap={false} blockAlign="center">
                          <div style={{ flex: 1 }}>
                            <TextField label={`Opción ${i + 1}`} labelHidden value={o} autoComplete="off" maxLength={80}
                              onChange={(v) => survey({ options: x.survey.options.map((y, j) => (j === i ? v : y)) })} />
                          </div>
                          <Button icon={DeleteIcon} variant="tertiary" accessibilityLabel="Quitar opción" disabled={x.survey.options.length <= 1}
                            onClick={() => survey({ options: x.survey.options.filter((_, j) => j !== i) })} />
                        </InlineStack>
                      ))}
                      <div>
                        <Button icon={PlusIcon} disabled={x.survey.options.length >= 10}
                          onClick={() => survey({ options: [...x.survey.options, ''] })}>Agregar opción</Button>
                      </div>
                    </BlockStack>

                    <BlockStack gap="300">
                      <Checkbox label="Dejar escribir un comentario" checked={x.survey.allowComment} onChange={(v) => survey({ allowComment: v })}
                        helpText={x.survey.allowComment ? 'El cliente toca una opción, puede escribir algo y toca «Enviar».' : 'Con un toque en la opción ya queda contestada.'} />
                      {x.survey.allowComment && (
                        <>
                          <TextField label="Texto de ayuda del comentario" value={x.survey.commentPlaceholder} onChange={(v) => survey({ commentPlaceholder: v })} autoComplete="off" maxLength={80} />
                          <TextField label="Botón" value={x.survey.button} onChange={(v) => survey({ button: v })} autoComplete="off" maxLength={30} />
                        </>
                      )}
                      <TextField label="Mensaje de gracias" value={x.survey.thanks} onChange={(v) => survey({ thanks: v })} autoComplete="off" maxLength={120} />
                    </BlockStack>

                    <ColorSet title="Colores" value={x.survey.colors} onChange={(c) => survey({ colors: c })} items={[
                      ['title', 'Pregunta', 'También el mensaje de gracias.'],
                      ['text', 'Texto', ''],
                      ['accent', 'Opción elegida', ''],
                      ['buttonBg', 'Fondo del botón', ''],
                      ['buttonText', 'Texto del botón', ''],
                    ]} />
                  </BlockStack>
                )}
              </div>
            </div>

            <div className="cod-editor-preview">
              <div className="cx-pv">
                {tab === 'survey' && (
                  <div className="cx-pv-switch">
                    <ButtonGroup variant="segmented">
                      <Button size="slim" pressed={screen === 'survey'} onClick={() => setScreen('survey')}>Pregunta</Button>
                      <Button size="slim" pressed={screen === 'thanks'} onClick={() => setScreen('thanks')}>Gracias</Button>
                    </ButtonGroup>
                  </div>
                )}
                <div style={{ flex: 1, minHeight: 0 }}>
                  <Preview gpsEnabled={data.gpsEnabled} fields={data.fields} tokens={data.tokens} shipping={data.shipping} exit={pv}
                    hint={tab === 'offer'
                      ? 'Así salen los regalos en la tienda (con un precio de ejemplo). Los colores son los de tu diseño o los que elijas en «Colores».'
                      : 'Así sale la pregunta. Las respuestas llegan a «Resultados».'} />
                </div>
              </div>
            </div>
          </div>
        )}

        {toast && <SavedToast content={toast.text} error={toast.error} onDismiss={() => setToast(null)} />}
      </Page>
    </Frame>
  );
}

const GIFT_TYPES: { value: ExitGift['type']; label: string; help: string }[] = [
  { value: 'PERCENT', label: 'Descuento en %', help: 'Se descuenta del precio del producto y reemplaza cualquier cupón.' },
  { value: 'FIXED', label: 'Descuento de monto fijo', help: 'Se descuenta del precio del producto y reemplaza cualquier cupón.' },
  { value: 'FREE_SHIPPING', label: 'Envío gratis', help: 'El pedido no paga envío.' },
  { value: 'PRODUCT', label: 'Producto de tu tienda', help: 'El producto se suma al pedido a RD$0.' },
  { value: 'PERK', label: 'Beneficio (sin producto)', help: 'Por ejemplo «Envío express» o «Protección de envío»: entra al pedido como una línea a RD$0, con su etiqueta.' },
];
const ICON_NAMES: Record<ExitGift['icon'], string> = {
  gift: 'Regalo', percent: 'Porcentaje', truck: 'Camión', bolt: 'Rayo', shield: 'Escudo', star: 'Estrella', heart: 'Corazón', clock: 'Reloj',
};
const typeLabel = (t: ExitGift['type']) => GIFT_TYPES.find((y) => y.value === t)?.label ?? '';
const cents = (v: string) => Math.round((Number(String(v).replace(/[^0-9.]/g, '')) || 0) * 100);

/** Un regalo: tipo, nombre, valor, icono o foto. */
function GiftCard({ g, i, total, open, onToggle, onChange, onMove, onDelete, onPick }: {
  g: ExitGift; i: number; total: number; open: boolean;
  onToggle: () => void; onChange: (p: Partial<ExitGift>) => void; onMove: (d: -1 | 1) => void; onDelete: () => void; onPick: () => void;
}) {
  // Lo que se escribe (se guarda en centavos / puntos básicos).
  const [pct, setPct] = useState(String(g.valueBps / 100));
  const [amount, setAmount] = useState(g.valueCents ? String(g.valueCents / 100) : '');
  const [worth, setWorth] = useState(g.worthCents ? String(g.worthCents / 100) : '');
  useEffect(() => { if (g.worthCents && cents(worth) !== g.worthCents) setWorth(String(g.worthCents / 100)); }, [g.worthCents]); // eslint-disable-line react-hooks/exhaustive-deps
  const img = /^https:\/\//.test(g.image) ? g.image : '';
  return (
    <div className={`cx-gift${g.enabled ? '' : ' cx-gift-off'}`}>
      <div className="cx-gift-head">
        <button type="button" className="cx-gift-main" onClick={onToggle} aria-expanded={open}>
          <span className="cx-gift-ico">{img ? <img src={img} alt="" /> : <span dangerouslySetInnerHTML={{ __html: GIFT_ICONS[g.icon] }} />}</span>
          <span className="cx-gift-txt"><b>{g.name || 'Regalo sin nombre'}</b><small>{typeLabel(g.type)}{g.enabled ? '' : ' · Apagado'}</small></span>
        </button>
        <InlineStack gap="100" wrap={false} blockAlign="center">
          <Button icon={ArrowUpIcon} variant="tertiary" size="slim" accessibilityLabel="Subir" disabled={i === 0} onClick={() => onMove(-1)} />
          <Button icon={ArrowDownIcon} variant="tertiary" size="slim" accessibilityLabel="Bajar" disabled={i === total - 1} onClick={() => onMove(1)} />
          <button type="button" role="switch" aria-checked={g.enabled} aria-label={g.enabled ? 'Apagar regalo' : 'Encender regalo'} className="cx-switch cx-switch-sm"
            onClick={() => onChange({ enabled: !g.enabled })}><span /></button>
        </InlineStack>
      </div>
      {open && (
        <div className="cx-gift-body">
          <BlockStack gap="300">
            <Select label="Qué regalo es" value={g.type} options={GIFT_TYPES.map((t) => ({ label: t.label, value: t.value }))}
              helpText={GIFT_TYPES.find((t) => t.value === g.type)?.help}
              onChange={(v) => {
                const type = v as ExitGift['type'];
                const icon: ExitGift['icon'] = type === 'PERCENT' || type === 'FIXED' ? 'percent' : type === 'FREE_SHIPPING' ? 'truck' : g.icon;
                onChange({ type, icon });
              }} />
            {g.type === 'PRODUCT' && (
              <BlockStack gap="100">
                <Text as="p" variant="bodyMd">Producto</Text>
                <div><Button onClick={onPick}>{g.productTitle || 'Elegir producto…'}</Button></div>
              </BlockStack>
            )}
            <TextField label="Nombre" value={g.name} onChange={(v) => onChange({ name: v.slice(0, 60) })} autoComplete="off" maxLength={60}
              placeholder={g.type === 'PERCENT' ? '10% de descuento' : g.type === 'PERK' ? 'Envío express gratis' : ''} />
            {g.type === 'PERCENT' && (
              <div style={{ maxWidth: 200 }}>
                <TextField label="Porcentaje" type="number" min={1} max={90} suffix="%" autoComplete="off" value={pct}
                  onChange={(v) => { setPct(v); onChange({ valueBps: Math.min(9000, Math.round((Number(v) || 0) * 100)) }); }} />
              </div>
            )}
            {g.type === 'FIXED' && (
              <div style={{ maxWidth: 200 }}>
                <TextField label="Monto" type="number" min={1} prefix="RD$" autoComplete="off" value={amount}
                  onChange={(v) => { setAmount(v); onChange({ valueCents: cents(v) }); }} />
              </div>
            )}
            {(g.type === 'PRODUCT' || g.type === 'PERK') && (
              <div style={{ maxWidth: 240 }}>
                <TextField label="Valor que se muestra" type="number" min={0} prefix="RD$" autoComplete="off" value={worth}
                  helpText="Sale como «Valor RD$X · GRATIS». Vacío = solo «GRATIS»."
                  onChange={(v) => { setWorth(v); onChange({ worthCents: cents(v) }); }} />
              </div>
            )}
            {g.type === 'PERK' && (
              <TextField label="Etiqueta extra en Shopify" value={g.tag} onChange={(v) => onChange({ tag: v.replace(/,/g, ' ').slice(0, 40) })} autoComplete="off" maxLength={40}
                placeholder="Express" helpText="Además de «Regalo: …». Sirve para encontrar estos pedidos (por ejemplo, los express)." />
            )}
            <BlockStack gap="100">
              <Text as="p" variant="bodyMd">Icono</Text>
              <div className="cx-icons" role="radiogroup" aria-label="Icono">
                {EXIT_GIFT_ICONS.map((n) => (
                  <button key={n} type="button" role="radio" aria-checked={g.icon === n} title={ICON_NAMES[n]} aria-label={ICON_NAMES[n]}
                    className="cx-icon" onClick={() => onChange({ icon: n })} dangerouslySetInnerHTML={{ __html: GIFT_ICONS[n] }} />
                ))}
              </div>
            </BlockStack>
            <TextField label="Foto en vez del icono (enlace)" value={g.image} onChange={(v) => onChange({ image: v.trim() })} autoComplete="off"
              placeholder="https://…" helpText="Opcional. Vacía = el icono." />
            <div><Button icon={DeleteIcon} tone="critical" variant="plain" onClick={onDelete}>Quitar regalo</Button></div>
          </BlockStack>
        </div>
      )}
    </div>
  );
}

/** Colores de una pantalla. Vacío = el color del diseño del formulario. */
export function ColorSet<T extends Record<string, string>>({ title, value, onChange, items }: {
  title: string; value: T; onChange: (v: T) => void; items: [keyof T & string, string, string][];
}) {
  const custom = items.some(([k]) => value[k]);
  return (
    <BlockStack gap="300">
      <InlineStack align="space-between" blockAlign="center">
        <Text as="h3" variant="headingSm">{title}</Text>
        {custom && <Button variant="plain" onClick={() => onChange(Object.fromEntries(items.map(([k]) => [k, ''])) as T)}>Usar los de mi diseño</Button>}
      </InlineStack>
      <Text as="p" variant="bodySm" tone="subdued">Los que no cambies usan los colores de tu diseño.</Text>
      {items.map(([k, label, help]) => (
        <div key={k} className="cx-color">
          <div style={{ flex: 1, minWidth: 0 }}>
            <Color label={label} help={value[k] ? help : `${help ? `${help} ` : ''}Del diseño.`} value={value[k] || ''}
              onChange={(v) => onChange({ ...value, [k]: /^#[0-9a-fA-F]{6}$/.test(v) || v === '' ? v : value[k] } as T)} />
          </div>
          {value[k] && <Button variant="tertiary" size="slim" accessibilityLabel={`Quitar color de ${label}`} onClick={() => onChange({ ...value, [k]: '' } as T)}>Quitar</Button>}
        </div>
      ))}
    </BlockStack>
  );
}

/** Encendido / apagado de una pantalla. */
export function OnOff({ on, onChange, title, text }: { on: boolean; onChange: (v: boolean) => void; title: string; text: string }) {
  return (
    <Box padding="300" background="bg-surface-secondary" borderRadius="300">
      <InlineStack gap="300" wrap={false} blockAlign="start" align="space-between">
        <BlockStack gap="100">
          <InlineStack gap="200" blockAlign="center">
            <Text as="h2" variant="headingMd">{title}</Text>
            <Badge tone={on ? 'success' : undefined}>{on ? 'Encendida' : 'Apagada'}</Badge>
          </InlineStack>
          <Text as="p" variant="bodySm" tone="subdued">{text}</Text>
        </BlockStack>
        <button type="button" role="switch" aria-checked={on} aria-label={on ? 'Apagar' : 'Encender'} className="cx-switch" onClick={() => onChange(!on)}>
          <span />
        </button>
      </InlineStack>
    </Box>
  );
}

function Results() {
  const { stats, reasons, answers, range: r, currency, gifts } = useLoaderData<typeof loader>();
  const [params, setParams] = useSearchParams();
  const money = (c: number) => `${currency === 'DOP' ? 'RD$' : currency} ${(c / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)} %` : '—');
  const setRange = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) next.set(k, v);
    if (next.get('r') !== 'custom') { next.delete('from'); next.delete('to'); }
    setParams(next, { preventScrollReset: true });
  };
  const fmt = (iso: string) => new Date(iso).toLocaleString('es-DO', { timeZone: 'America/Santo_Domingo', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

  return (
    <BlockStack gap="400">
      <InlineStack gap="300" blockAlign="end" wrap>
        <div style={{ minWidth: 200 }}>
          <Select label="Fechas" value={r.preset} onChange={(v) => setRange(v === 'custom' ? { r: v, from: r.from, to: r.to } : { r: v })}
            options={[
              { label: 'Hoy', value: 'today' },
              { label: 'Últimos 7 días', value: '7' },
              { label: 'Últimos 30 días', value: '30' },
              { label: 'Últimos 90 días', value: '90' },
              { label: 'Elegir fechas', value: 'custom' },
            ]} />
        </div>
        {r.preset === 'custom' && (
          <>
            <div style={{ width: 170 }}><TextField label="Desde" type="date" value={r.from} autoComplete="off" onChange={(v) => v && setRange({ r: 'custom', from: v, to: r.to })} /></div>
            <div style={{ width: 170 }}><TextField label="Hasta" type="date" value={r.to} autoComplete="off" onChange={(v) => v && setRange({ r: 'custom', from: r.from, to: v })} /></div>
          </>
        )}
      </InlineStack>

      <Text as="h2" variant="headingMd">Elige un regalo</Text>
      <div className="cx-stats">
        <Stat label="Vieron los regalos" value={String(stats.offerShown)} />
        <Stat label="Eligieron un regalo" value={String(stats.offerAccepted)} hint={`${pct(stats.offerAccepted, stats.offerShown)} de los que los vieron`} />
        <Stat label="Pedidos con regalo" value={String(stats.orders)} hint={`${pct(stats.orders, stats.offerShown)} de los que los vieron`} />
        <Stat label="Ventas con regalo" value={money(stats.revenueCents)} hint="Clientes que se iban sin comprar" />
      </div>

      <div className="cx-card">
        <Text as="h3" variant="headingSm">Regalos más elegidos</Text>
        {gifts.length === 0 ? (
          <p className="cx-empty">Aquí sale qué regalo eligen más tus clientes y cuánto vendes con cada uno.</p>
        ) : (
          <div className="cx-gtable" role="table">
            <div className="cx-grow cx-ghead" role="row">
              <span role="columnheader">Regalo</span><span role="columnheader">Lo eligieron</span>
              <span role="columnheader">Pedidos</span><span role="columnheader">Ventas</span>
            </div>
            {gifts.map((g) => {
              const p = stats.offerAccepted ? Math.round((g.chosen / stats.offerAccepted) * 100) : 0;
              return (
                <div key={g.id} className="cx-grow" role="row">
                  <span role="cell" className="cx-gname">
                    <b>{g.name}</b>
                    <span className="cx-bar"><span style={{ width: `${p}%` }} /></span>
                  </span>
                  <span role="cell"><b>{g.chosen}</b> <small>{stats.offerAccepted ? `${p} %` : ''}</small></span>
                  <span role="cell"><b>{g.orders}</b></span>
                  <span role="cell"><b>{money(g.revenueCents)}</b></span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Text as="h2" variant="headingMd">¿Por qué no compraste?</Text>
      <div className="cx-stats">
        <Stat label="Vieron la pregunta" value={String(stats.surveyShown)} />
        <Stat label="Respondieron" value={String(stats.answered)} hint={`${pct(stats.answered, stats.surveyShown)} de los que la vieron`} />
      </div>

      <div className="cx-two">
        <div className="cx-card">
          <Text as="h3" variant="headingSm">Motivos</Text>
          {reasons.length === 0 ? (
            <p className="cx-empty">Todavía no hay respuestas en estas fechas.</p>
          ) : (
            <div className="cx-reasons">
              {reasons.map((x) => {
                const p = Math.round((x.n / stats.answered) * 100);
                return (
                  <div key={x.reason} className="cx-reason">
                    <div className="cx-reason-top"><span>{x.reason}</span><b>{p} %</b><small>{x.n}</small></div>
                    <div className="cx-bar"><span style={{ width: `${p}%` }} /></div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div className="cx-card">
          <Text as="h3" variant="headingSm">Respuestas</Text>
          {answers.length === 0 ? (
            <p className="cx-empty">Aquí salen las respuestas de tus clientes, con su comentario.</p>
          ) : (
            <ul className="cx-answers">
              {answers.map((a) => (
                <li key={a.id}>
                  <div className="cx-a-top"><b>{a.reason || 'Solo comentario'}</b><time>{fmt(a.createdAt)}</time></div>
                  {a.comment && <p>«{a.comment}»</p>}
                  {a.product && <small>{a.product}</small>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </BlockStack>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="cx-card">
      <Text as="p" variant="bodySm" tone="subdued">{label}</Text>
      <p className="cx-num">{value}</p>
      {hint && <Text as="p" variant="bodySm" tone="subdued">{hint}</Text>}
    </div>
  );
}

export const CSS = `
.cx-tabs{margin:-4px 0 14px}
.cod-editor{display:grid;grid-template-columns:minmax(330px,440px) 1fr;gap:16px;align-items:start}
.cod-editor-side{background:var(--p-color-bg-surface);border-radius:12px;box-shadow:0 1px 0 rgba(0,0,0,.07),0 0 0 1px rgba(0,0,0,.06);
  display:flex;flex-direction:column;height:calc(100vh - 190px);min-height:520px;overflow:hidden}
.cod-editor-body{padding:16px;overflow:auto;flex:1}
.cod-editor-preview{position:sticky;top:var(--cod-sticky-top,12px);height:calc(100vh - 190px);min-height:520px;border-radius:12px;overflow:hidden;
  box-shadow:0 1px 0 rgba(0,0,0,.07),0 0 0 1px rgba(0,0,0,.06);background:var(--p-color-bg)}
.cx-pv{display:flex;flex-direction:column;height:100%}
.cx-pv-switch{display:flex;justify-content:center;padding:10px;border-bottom:1px solid var(--p-color-border-secondary);background:var(--p-color-bg-surface)}
.cx-switch{all:unset;flex:none;position:relative;width:44px;height:26px;border-radius:999px;background:var(--p-color-bg-fill-disabled,#d4d4d4);cursor:pointer;transition:background .18s ease}
.cx-switch span{position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.3);transition:transform .18s ease}
.cx-switch[aria-checked=true]{background:#16a34a}
.cx-switch[aria-checked=true] span{transform:translateX(18px)}
.cx-switch:focus-visible{outline:2px solid var(--p-color-border-focus);outline-offset:2px}
.cx-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
.cx-card{background:var(--p-color-bg-surface);border-radius:12px;padding:16px;box-shadow:0 1px 0 rgba(0,0,0,.07),0 0 0 1px rgba(0,0,0,.06);min-width:0}
.cx-num{margin:4px 0 2px;font-size:28px;font-weight:700;line-height:1.15;color:var(--p-color-text);letter-spacing:-.01em}
.cx-two{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:start}
.cx-empty{margin:12px 0 4px;color:var(--p-color-text-secondary);font-size:13px}
.cx-reasons{display:flex;flex-direction:column;gap:12px;margin-top:12px}
.cx-reason-top{display:flex;align-items:baseline;gap:8px;font-size:13.5px;color:var(--p-color-text)}
.cx-reason-top span{flex:1;min-width:0}
.cx-reason-top small{color:var(--p-color-text-secondary);min-width:28px;text-align:right}
.cx-bar{height:8px;margin-top:6px;border-radius:99px;background:var(--p-color-bg-surface-secondary);overflow:hidden}
.cx-bar span{display:block;height:100%;border-radius:99px;background:var(--p-color-text)}
.cx-answers{list-style:none;margin:8px 0 0;padding:0;max-height:520px;overflow:auto}
.cx-answers li{padding:10px 0;border-bottom:1px solid var(--p-color-border-secondary)}
.cx-answers li:last-child{border-bottom:0}
.cx-a-top{display:flex;justify-content:space-between;gap:10px;font-size:13.5px;color:var(--p-color-text)}
.cx-a-top time{color:var(--p-color-text-secondary);font-size:12px;white-space:nowrap}
.cx-answers p{margin:4px 0 0;font-size:13.5px;color:var(--p-color-text)}
.cx-answers small{display:block;margin-top:3px;color:var(--p-color-text-secondary);font-size:12px}
.cx-color{display:flex;align-items:center;gap:6px}
.cx-gift{border-radius:12px;box-shadow:0 0 0 1px var(--p-color-border-secondary);background:var(--p-color-bg-surface);overflow:hidden}
.cx-gift-off .cx-gift-main{opacity:.55}
.cx-gift-head{display:flex;align-items:center;gap:8px;padding:8px 10px 8px 8px}
.cx-gift-main{all:unset;flex:1;min-width:0;display:flex;align-items:center;gap:10px;cursor:pointer;border-radius:8px;padding:2px}
.cx-gift-main:focus-visible{outline:2px solid var(--p-color-border-focus)}
.cx-gift-ico{flex:none;display:grid;place-items:center;width:38px;height:38px;border-radius:10px;overflow:hidden;
  background:var(--p-color-bg-surface-secondary);color:var(--p-color-text)}
.cx-gift-ico span{display:grid;place-items:center}
.cx-gift-ico svg{width:20px;height:20px}
.cx-gift-ico img{width:100%;height:100%;object-fit:cover}
.cx-gift-txt{min-width:0;display:flex;flex-direction:column}
.cx-gift-txt b{font-size:13.5px;font-weight:650;color:var(--p-color-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cx-gift-txt small{font-size:12px;color:var(--p-color-text-secondary)}
.cx-gift-body{padding:12px 14px 14px;border-top:1px solid var(--p-color-border-secondary)}
.cx-switch-sm{width:36px;height:22px}
.cx-switch-sm span{width:16px;height:16px}
.cx-switch-sm[aria-checked=true] span{transform:translateX(14px)}
.cx-icons{display:flex;flex-wrap:wrap;gap:6px}
.cx-icon{all:unset;display:grid;place-items:center;width:38px;height:38px;border-radius:10px;cursor:pointer;color:var(--p-color-text);
  box-shadow:0 0 0 1px var(--p-color-border-secondary);background:var(--p-color-bg-surface)}
.cx-icon svg{width:20px;height:20px}
.cx-icon[aria-checked=true]{box-shadow:0 0 0 2px var(--p-color-text);background:var(--p-color-bg-surface-secondary)}
.cx-icon:focus-visible{outline:2px solid var(--p-color-border-focus);outline-offset:2px}
.cx-gtable{margin-top:10px}
.cx-grow{display:grid;grid-template-columns:minmax(0,2.2fr) 1fr .8fr 1fr;gap:12px;align-items:center;padding:10px 0;
  border-bottom:1px solid var(--p-color-border-secondary);font-size:13.5px;color:var(--p-color-text)}
.cx-grow:last-child{border-bottom:0}
.cx-ghead{padding-top:4px;font-size:12px;color:var(--p-color-text-secondary)}
.cx-gname{display:flex;flex-direction:column;gap:6px;min-width:0}
.cx-gname b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cx-gname .cx-bar{margin-top:0}
.cx-grow small{color:var(--p-color-text-secondary)}
@media (max-width: 860px){
  .cod-editor{grid-template-columns:1fr}
  .cod-editor-side{height:auto;min-height:0}
  .cod-editor-body{overflow:visible}
  .cod-editor-preview{position:relative;top:0;height:640px}
  .cx-two{grid-template-columns:1fr}
}`;
