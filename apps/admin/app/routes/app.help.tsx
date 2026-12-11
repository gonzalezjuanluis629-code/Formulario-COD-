import { useEffect, useState } from 'react';
import { Badge, Banner, BlockStack, Checkbox, Frame, Page, Text, TextField } from '@shopify/polaris';
import { useFetcher, useLoaderData } from 'react-router';
import type { ActionFunctionArgs, LoaderFunctionArgs } from 'react-router';
import { HelpBannerSchema, ShopSettingsSchema, ThemeTokensSchema, type Field, type HelpBanner } from '@cod/contracts';
import { requireShop } from '../lib/shop.server';
import { gpsOn } from '../lib/gps.server';
import { db } from '../db.server';
import { Preview } from '../features/builder/Preview';
import { DEFAULT_FIELDS } from '../lib/defaults';
import { SavedToast } from '../components/SavedToast';
import { ColorSet, CSS, OnOff } from './app.exit';

/**
 * «Ayuda por WhatsApp»: banner «¿Necesitas ayuda?» dentro del formulario para
 * quien se traba llenándolo. La tienda elige cuándo sale (reglas), los textos,
 * el número y el mensaje que ya va escrito al abrir WhatsApp.
 */

export async function loader({ request }: LoaderFunctionArgs) {
  const { shop } = await requireShop(request);
  const settings = ShopSettingsSchema.parse(shop.settings ?? {});
  const [form, theme] = await Promise.all([
    db.form.findFirst({ where: { shopId: shop.id, status: { not: 'ARCHIVED' } }, orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }] }),
    db.theme.findFirst({ where: { shopId: shop.id, isDefault: true } }),
  ]);
  const version = form?.currentVersionId ? await db.formVersion.findUnique({ where: { id: form.currentVersionId } }) : null;
  return {
    gpsEnabled: gpsOn(shop),
    help: settings.helpBanner,
    /** El número de «Después del pedido»: se usa si aquí no se pone otro. */
    fallbackPhone: settings.confirmation.whatsapp.phone.replace(/\D/g, ''),
    fields: ((version?.schema as Field[] | undefined) ?? DEFAULT_FIELDS),
    tokens: ThemeTokensSchema.parse(theme?.tokens ?? {}),
    shipping: { defaultShippingCents: settings.defaultShippingCents, freeShippingOverCents: settings.freeShippingOverCents, codFeeCents: settings.codFeeCents },
  };
}

type Result = { ok: boolean; message: string };

export async function action({ request }: ActionFunctionArgs): Promise<Result> {
  const { shop } = await requireShop(request);
  const fd = await request.formData();
  let body: unknown;
  try { body = JSON.parse(String(fd.get('help'))); } catch { return { ok: false, message: 'No se pudo leer lo que guardaste.' }; }
  const help = HelpBannerSchema.parse(body);
  const settings = ShopSettingsSchema.parse(shop.settings ?? {});
  const phone = help.phone || settings.confirmation.whatsapp.phone.replace(/\D/g, '');
  if (help.enabled) {
    if (phone.length < 10) return { ok: false, message: 'Pon el número de WhatsApp con el código del país (ej.: 18095551234).' };
    if (!help.rules.failedSubmits.enabled && !help.rules.timeOnForm.enabled) {
      return { ok: false, message: 'Enciende al menos una regla para que el banner sepa cuándo salir.' };
    }
    if (!help.button.trim()) return { ok: false, message: 'Ponle texto al botón.' };
  }
  // Solo cambia «Ayuda por WhatsApp»: el resto de ajustes (y sus claves) queda igual.
  const raw = (shop.settings ?? {}) as Record<string, unknown>;
  await db.shop.update({ where: { id: shop.id }, data: { settings: { ...raw, helpBanner: help } as object } });
  return { ok: true, message: 'Cambios guardados.' };
}

const VARS: [string, string][] = [
  ['{producto}', 'el producto'],
  ['{nombre}', 'su nombre'],
  ['{telefono}', 'su teléfono'],
  ['{faltan}', 'lo que le faltó llenar'],
];

export default function HelpBannerPage() {
  const data = useLoaderData<typeof loader>();
  const fetcher = useFetcher<Result>();
  const [x, setX] = useState<HelpBanner>(data.help);
  const [dirty, setDirty] = useState(false);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  // Lo que se escribe en los números (se guarda al ser válido).
  const [times, setTimes] = useState(String(data.help.rules.failedSubmits.times));
  const [secs, setSecs] = useState(String(data.help.rules.timeOnForm.seconds));

  useEffect(() => {
    if (fetcher.state !== 'idle' || !fetcher.data) return;
    setToast({ text: fetcher.data.message, error: !fetcher.data.ok });
    if (fetcher.data.ok) setDirty(false);
  }, [fetcher.state, fetcher.data]);

  const set = (p: Partial<HelpBanner>) => { setX((v) => ({ ...v, ...p })); setDirty(true); };
  const rule = <K extends keyof HelpBanner['rules']>(k: K, p: Partial<HelpBanner['rules'][K]>) =>
    set({ rules: { ...x.rules, [k]: { ...x.rules[k], ...p } } });

  const save = async () => {
    const url = new URL(window.location.href);
    const shopify = (window as unknown as { shopify?: { idToken?: () => Promise<string> } }).shopify;
    if (shopify?.idToken) url.searchParams.set('id_token', await shopify.idToken());
    fetcher.submit({ help: JSON.stringify(x) }, { method: 'post', action: `${url.pathname}${url.search}` });
  };

  const usedPhone = x.phone || data.fallbackPhone;
  const addVar = (v: string) => set({ message: `${x.message}${x.message && !/\s$/.test(x.message) ? ' ' : ''}${v}`.slice(0, 500) });

  return (
    <Frame>
      <style>{CSS + HELP_CSS}</style>
      <Page
        fullWidth
        title="Ayuda por WhatsApp"
        subtitle="Un aviso para quien no sabe cómo llenar el formulario: te escribe por WhatsApp y lo ayudas a pedir"
        titleMetadata={dirty ? <Badge tone="attention">Cambios sin guardar</Badge> : undefined}
        primaryAction={{ content: 'Guardar', loading: fetcher.state !== 'idle', disabled: !dirty, onAction: save }}
      >
        <div className="cod-editor">
          <div className="cod-editor-side">
            <div className="cod-editor-body">
              <BlockStack gap="400">
                <OnOff
                  on={x.enabled} onChange={(v) => set({ enabled: v })}
                  title="¿Necesitas ayuda?"
                  text="Sale abajo del formulario cuando se cumple una de tus reglas. Al tocar el botón, se abre WhatsApp con tu número y el mensaje ya escrito." />

                <BlockStack gap="300">
                  <Text as="h3" variant="headingSm">Cuándo sale</Text>
                  <Text as="p" variant="bodySm" tone="subdued">Sale apenas se cumpla una de las reglas encendidas, una sola vez por visita.</Text>
                  <div className="hb-rule">
                    <Checkbox label="Tocó «Finalizar pedido» y no se hizo el pedido" checked={x.rules.failedSubmits.enabled}
                      onChange={(v) => rule('failedSubmits', { enabled: v })}
                      helpText="Por ejemplo, le faltó un dato o el pedido no se pudo enviar." />
                    {x.rules.failedSubmits.enabled && (
                      <div className="hb-num">
                        <TextField label="Cuántas veces" type="number" min={1} max={10} autoComplete="off" value={times} suffix="veces"
                          onChange={(v) => { setTimes(v); const n = Math.round(Number(v)); if (n >= 1 && n <= 10) rule('failedSubmits', { times: n }); }}
                          onBlur={() => setTimes(String(x.rules.failedSubmits.times))} />
                      </div>
                    )}
                  </div>
                  <div className="hb-rule">
                    <Checkbox label="Lleva tiempo con el formulario abierto sin pedir" checked={x.rules.timeOnForm.enabled}
                      onChange={(v) => rule('timeOnForm', { enabled: v })}
                      helpText="Cuenta desde que abre el formulario." />
                    {x.rules.timeOnForm.enabled && (
                      <div className="hb-num">
                        <TextField label="Después de" type="number" min={10} max={1800} autoComplete="off" value={secs} suffix="segundos"
                          helpText={Number(secs) >= 60 ? `${Math.floor(Number(secs) / 60)} min${Number(secs) % 60 ? ` ${Number(secs) % 60} s` : ''}` : undefined}
                          onChange={(v) => { setSecs(v); const n = Math.round(Number(v)); if (n >= 10 && n <= 1800) rule('timeOnForm', { seconds: n }); }}
                          onBlur={() => setSecs(String(x.rules.timeOnForm.seconds))} />
                      </div>
                    )}
                  </div>
                </BlockStack>

                <BlockStack gap="300">
                  <Text as="h3" variant="headingSm">Textos</Text>
                  <TextField label="Título" value={x.title} onChange={(v) => set({ title: v })} autoComplete="off" maxLength={80} />
                  <TextField label="Texto" value={x.text} onChange={(v) => set({ text: v })} autoComplete="off" multiline={2} maxLength={240} />
                  <TextField label="Botón" value={x.button} onChange={(v) => set({ button: v })} autoComplete="off" maxLength={40} />
                </BlockStack>

                <BlockStack gap="300">
                  <Text as="h3" variant="headingSm">WhatsApp</Text>
                  <TextField label="Número de WhatsApp" value={x.phone} autoComplete="off" inputMode="tel" maxLength={20}
                    placeholder={data.fallbackPhone || '18095551234'}
                    onChange={(v) => set({ phone: v.replace(/[^\d+\s()-]/g, '') })}
                    helpText={x.phone
                      ? 'Con el código del país, sin espacios. Ej.: 18095551234.'
                      : data.fallbackPhone
                        ? `Vacío = el de «Después del pedido» (${data.fallbackPhone}).`
                        : 'Con el código del país. Ej.: 18095551234.'} />
                  <TextField label="Mensaje que ya va escrito" value={x.message} onChange={(v) => set({ message: v })} autoComplete="off" multiline={3} maxLength={500}
                    helpText="El cliente lo ve escrito en WhatsApp y solo toca enviar." />
                  <div className="hb-vars">
                    <Text as="span" variant="bodySm" tone="subdued">Agregar:</Text>
                    {VARS.map(([v, label]) => (
                      <button key={v} type="button" className="hb-var" onClick={() => addVar(v)} title={`Se cambia por ${label}`}>
                        {v}<small>{label}</small>
                      </button>
                    ))}
                  </div>
                </BlockStack>

                <ColorSet title="Colores" value={x.colors} onChange={(c) => set({ colors: c })} items={[
                  ['bg', 'Fondo del aviso', ''],
                  ['title', 'Título', ''],
                  ['text', 'Texto', ''],
                  ['buttonBg', 'Fondo del botón', 'Verde de WhatsApp si no eliges otro.'],
                  ['buttonText', 'Texto del botón', ''],
                ]} />

                {x.enabled && !usedPhone && (
                  <Banner tone="warning">Pon tu número de WhatsApp para que el aviso pueda salir.</Banner>
                )}
              </BlockStack>
            </div>
          </div>

          <div className="cod-editor-preview">
            <Preview gpsEnabled={data.gpsEnabled} fields={data.fields} tokens={data.tokens} shipping={data.shipping} help={{ ...x, phone: usedPhone }}
              hint="Así sale el aviso en la tienda, abajo del formulario. Se queda a la vista aunque el cliente suba o baje." />
          </div>
        </div>

        {toast && <SavedToast content={toast.text} error={toast.error} onDismiss={() => setToast(null)} />}
      </Page>
    </Frame>
  );
}

const HELP_CSS = `
.hb-rule{display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:12px;box-shadow:0 0 0 1px var(--p-color-border-secondary);background:var(--p-color-bg-surface)}
.hb-num{max-width:200px;padding-left:28px}
.hb-vars{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.hb-var{all:unset;display:inline-flex;align-items:baseline;gap:5px;padding:4px 9px;border-radius:999px;cursor:pointer;font-size:12.5px;font-weight:600;
  color:var(--p-color-text);box-shadow:0 0 0 1px var(--p-color-border-secondary);background:var(--p-color-bg-surface)}
.hb-var small{font-weight:400;color:var(--p-color-text-secondary)}
.hb-var:hover{background:var(--p-color-bg-surface-secondary)}
.hb-var:focus-visible{outline:2px solid var(--p-color-border-focus);outline-offset:2px}
`;
