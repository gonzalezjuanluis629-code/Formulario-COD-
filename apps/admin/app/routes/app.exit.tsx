import { useEffect, useMemo, useState } from 'react';
import {
  Badge, Banner, BlockStack, Box, Button, ButtonGroup, Checkbox, Frame, InlineStack, Page, Select, Tabs, Text, TextField,
} from '@shopify/polaris';
import { DeleteIcon, PlusIcon } from '@shopify/polaris-icons';
import { useFetcher, useLoaderData, useSearchParams } from 'react-router';
import type { ActionFunctionArgs, LoaderFunctionArgs } from 'react-router';
import { EXIT_OFFER_CODE, ExitIntentSchema, ShopSettingsSchema, ThemeTokensSchema, type ExitIntent, type Field } from '@cod/contracts';
import { requireShop } from '../lib/shop.server';
import { db } from '../db.server';
import { Preview } from '../features/builder/Preview';
import { DEFAULT_FIELDS } from '../lib/defaults';
import { SavedToast } from '../components/SavedToast';

/**
 * «Antes de irse»: lo que ve el cliente si cierra el formulario sin pedir
 * (una oferta con descuento y, si también la cierra, «¿Por qué no compraste?»),
 * y los resultados: cuántos la vieron, cuántos compraron con ella y por qué no compran.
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
  const [form, theme, counts, answers, sales] = await Promise.all([
    db.form.findFirst({ where: { shopId: shop.id, status: { not: 'ARCHIVED' } }, orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }] }),
    db.theme.findFirst({ where: { shopId: shop.id, isDefault: true } }),
    db.exitEvent.groupBy({ by: ['kind'], where: { shopId: shop.id, createdAt: when }, _count: { _all: true } }),
    db.exitEvent.findMany({
      where: { shopId: shop.id, kind: 'SURVEY_ANSWER', createdAt: when },
      orderBy: { createdAt: 'desc' }, take: 500,
      select: { id: true, reason: true, comment: true, product: true, createdAt: true },
    }),
    db.submission.findMany({
      where: {
        shopId: shop.id, createdAt: when,
        status: { in: ['PENDING', 'CONFIRMED', 'HELD'] },
        totals: { path: ['appliedDiscount', 'code'], equals: EXIT_OFFER_CODE },
      },
      select: { totals: true },
    }),
  ]);
  const version = form?.currentVersionId ? await db.formVersion.findUnique({ where: { id: form.currentVersionId } }) : null;
  const count = (k: string) => counts.find((c) => c.kind === k)?._count._all ?? 0;

  // Motivos con su porcentaje (los que solo dejaron comentario cuentan como «Otro»).
  const byReason = new Map<string, number>();
  for (const a of answers) byReason.set(a.reason || 'Otro', (byReason.get(a.reason || 'Otro') ?? 0) + 1);

  return {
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
  const exit = ExitIntentSchema.parse(body);
  exit.survey.options = exit.survey.options.map((o) => o.trim().slice(0, 80)).filter(Boolean).slice(0, 10);
  if (exit.survey.enabled && !exit.survey.options.length) return { ok: false, message: 'Pon al menos una opción en «¿Por qué no compraste?».' };
  if (!exit.survey.options.length) exit.survey.options = ExitIntentSchema.parse({}).survey.options;
  if (exit.offer.enabled && exit.offer.kind !== 'FREE_SHIPPING' && (exit.offer.kind === 'FIXED' ? exit.offer.valueCents : exit.offer.valueBps) <= 0) {
    return { ok: false, message: 'Pon cuánto descuento lleva la oferta.' };
  }
  // Solo cambia «Antes de irse»: el resto de ajustes (y sus claves) queda igual.
  const raw = (shop.settings ?? {}) as Record<string, unknown>;
  await db.shop.update({ where: { id: shop.id }, data: { settings: { ...raw, exitIntent: exit } as object } });
  return { ok: true, message: 'Cambios guardados.' };
}

type Tab = 'offer' | 'survey' | 'results';
const TABS: { id: Tab; content: string }[] = [
  { id: 'offer', content: 'Oferta' },
  { id: 'survey', content: '¿Por qué no compraste?' },
  { id: 'results', content: 'Resultados' },
];

const num = (v: string) => Number(String(v).replace(/[^0-9.]/g, '')) || 0;

export default function ExitIntentPage() {
  const data = useLoaderData<typeof loader>();
  const fetcher = useFetcher<Result>();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>(params.get('ver') === 'resultados' ? 'results' : 'offer');
  const [x, setX] = useState<ExitIntent>(data.exit);
  const [dirty, setDirty] = useState(false);
  const [screen, setScreen] = useState<'survey' | 'thanks'>('survey');
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  // Lo que se escribe en los montos (se guarda en centavos / puntos básicos).
  const [pct, setPct] = useState(String(data.exit.offer.valueBps / 100));
  const [amount, setAmount] = useState(String(data.exit.offer.valueCents / 100));

  useEffect(() => {
    if (fetcher.state !== 'idle' || !fetcher.data) return;
    setToast({ text: fetcher.data.message, error: !fetcher.data.ok });
    if (fetcher.data.ok) setDirty(false);
  }, [fetcher.state, fetcher.data]);

  const offer = (p: Partial<ExitIntent['offer']>) => { setX((v) => ({ ...v, offer: { ...v.offer, ...p } })); setDirty(true); };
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
                      title="Oferta antes de irte"
                      text="Si el cliente cierra el formulario sin pedir, le sale esta oferta. Al tocar el botón vuelve al formulario con el descuento ya puesto." />

                    <BlockStack gap="200">
                      <Text as="h3" variant="headingSm">Descuento</Text>
                      <ButtonGroup variant="segmented">
                        <Button pressed={x.offer.kind === 'PERCENTAGE'} onClick={() => offer({ kind: 'PERCENTAGE' })}>Porcentaje</Button>
                        <Button pressed={x.offer.kind === 'FIXED'} onClick={() => offer({ kind: 'FIXED' })}>Monto fijo</Button>
                        <Button pressed={x.offer.kind === 'FREE_SHIPPING'} onClick={() => offer({ kind: 'FREE_SHIPPING' })}>Envío gratis</Button>
                      </ButtonGroup>
                      {x.offer.kind === 'PERCENTAGE' && (
                        <div style={{ maxWidth: 200 }}>
                          <TextField label="Porcentaje" type="number" min={1} max={90} suffix="%" autoComplete="off" value={pct}
                            onChange={(v) => { setPct(v); offer({ valueBps: Math.min(9000, Math.round(num(v) * 100)) }); }} />
                        </div>
                      )}
                      {x.offer.kind === 'FIXED' && (
                        <div style={{ maxWidth: 200 }}>
                          <TextField label="Monto" type="number" min={1} prefix="RD$" autoComplete="off" value={amount}
                            onChange={(v) => { setAmount(v); offer({ valueCents: Math.round(num(v) * 100) }); }} />
                        </div>
                      )}
                      <Text as="p" variant="bodySm" tone="subdued">
                        {x.offer.kind === 'FREE_SHIPPING'
                          ? 'El pedido no paga envío.'
                          : 'Se descuenta del precio del producto (también sobre las ofertas por cantidad).'}
                        {' '}Reemplaza cualquier cupón y el pedido llega a Shopify con la etiqueta «Oferta de salida».
                      </Text>
                    </BlockStack>

                    <BlockStack gap="300">
                      <Text as="h3" variant="headingSm">Textos</Text>
                      <TextField label="Etiqueta de arriba" value={x.offer.badge} onChange={(v) => offer({ badge: v })} autoComplete="off" maxLength={30} helpText="Déjala vacía para no mostrarla." />
                      <TextField label="Título" value={x.offer.title} onChange={(v) => offer({ title: v })} autoComplete="off" maxLength={80} />
                      <TextField label="Texto" value={x.offer.text} onChange={(v) => offer({ text: v })} autoComplete="off" multiline={2} maxLength={200} />
                      <TextField label="Botón" value={x.offer.button} onChange={(v) => offer({ button: v })} autoComplete="off" maxLength={40} />
                      <TextField label="Para no aceptar" value={x.offer.decline} onChange={(v) => offer({ decline: v })} autoComplete="off" maxLength={40} />
                      <TextField label="Imagen (enlace)" value={x.offer.image} onChange={(v) => offer({ image: v.trim() })} autoComplete="off"
                        placeholder="https://…" helpText="Vacía = la foto del producto que está viendo el cliente." />
                    </BlockStack>

                    <Banner tone="info">Sale una sola vez por visita. Si el cliente ya pidió, no sale.</Banner>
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
                  <Preview fields={data.fields} tokens={data.tokens} shipping={data.shipping} exit={pv}
                    hint={tab === 'offer'
                      ? 'Así sale la oferta en la tienda (precio de ejemplo). Los colores del botón son los de tu diseño.'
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

/** Encendido / apagado de una pantalla. */
function OnOff({ on, onChange, title, text }: { on: boolean; onChange: (v: boolean) => void; title: string; text: string }) {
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
  const { stats, reasons, answers, range: r, currency } = useLoaderData<typeof loader>();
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

      <Text as="h2" variant="headingMd">Oferta antes de irte</Text>
      <div className="cx-stats">
        <Stat label="Vieron la oferta" value={String(stats.offerShown)} />
        <Stat label="Tocaron «Comprar con descuento»" value={String(stats.offerAccepted)} hint={`${pct(stats.offerAccepted, stats.offerShown)} de los que la vieron`} />
        <Stat label="Pedidos con la oferta" value={String(stats.orders)} hint={`${pct(stats.orders, stats.offerShown)} de los que la vieron`} />
        <Stat label="Ventas con la oferta" value={money(stats.revenueCents)} hint="Clientes que se iban sin comprar" />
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

const CSS = `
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
@media (max-width: 860px){
  .cod-editor{grid-template-columns:1fr}
  .cod-editor-side{height:auto;min-height:0}
  .cod-editor-body{overflow:visible}
  .cod-editor-preview{position:relative;top:0;height:640px}
  .cx-two{grid-template-columns:1fr}
}`;
