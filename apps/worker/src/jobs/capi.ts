import type { PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import * as crypto from 'node:crypto';
import { metaMatchKeys, metaUserData, type MetaMatchKeys } from '@cod/contracts';
import { getCountryProfile } from '@cod/geo';

/**
 * Despacha los eventos de conversión (Meta CAPI / TikTok / GA4) que el
 * order-create dejó en el outbox tras confirmar el pedido.
 *
 * Va por el outbox (no inline) para que un fallo de Meta no afecte la creación
 * del pedido, y se reintente solo con backoff. 3 intentos bastan: si Meta está
 * caído más que eso, el píxel del navegador ya cubrió el evento.
 */
const MAX = 3;
const backoff = (n: number) => Math.min(10 * 60_000, 30_000 * 2 ** n);

export async function processCapiOutbox(prisma: PrismaClient, log: Logger): Promise<void> {
  const events = await prisma.outboxEvent.findMany({
    where: { status: 'PENDING', nextRetryAt: { lte: new Date() }, type: 'CAPI' },
    orderBy: { nextRetryAt: 'asc' },
    take: 10,
  });
  if (!events.length) return;

  for (const ev of events) {
    const locked = await prisma.outboxEvent.updateMany({
      where: { id: ev.id, status: 'PENDING' },
      data: { status: 'PROCESSING' },
    });
    if (locked.count === 0) continue;

    const payload = ev.payload as { submissionId: string; sent?: Channel[] };
    const sent = new Set<Channel>(payload.sent ?? []);
    try {
      await dispatch(prisma, log, payload.submissionId, sent);
      await prisma.outboxEvent.update({
        where: { id: ev.id },
        data: { status: 'DONE', attempts: { increment: 1 }, payload: { ...payload, sent: [...sent] } },
      });
    } catch (e) {
      const attempts = ev.attempts + 1;
      const dead = attempts >= MAX;
      await prisma.outboxEvent.update({
        where: { id: ev.id },
        data: {
          status: dead ? 'DEAD' : 'PENDING',
          attempts,
          nextRetryAt: new Date(Date.now() + backoff(attempts)),
          lastError: (e as Error).message.slice(0, 500),
          // Lo que ya salió queda anotado: el reintento solo repite lo que falló
          // (la compra nunca se le manda dos veces a Meta por un fallo de TikTok o GA4).
          payload: { ...payload, sent: [...sent] },
        },
      });
      log[dead ? 'error' : 'warn']({ outboxId: ev.id }, `CAPI ${dead ? 'agotado' : 'reintento'}`);
    }
  }
}

/** 'meta' = píxel principal; 'meta:<id>' = cada uno de los otros píxeles. */
type Channel = 'meta' | `meta:${string}` | 'tiktok' | 'ga4';

/** Píxeles de Meta que reciben la compra por servidor (sin repetir ninguno). */
export function metaPurchaseTargets(t: TrackingConfig): Array<{ channel: Channel; pixelId: string; token: string }> {
  const out: Array<{ channel: Channel; pixelId: string; token: string }> = [];
  const seen = new Set<string>();
  const add = (channel: Channel, id: unknown, token: unknown) => {
    const pixelId = String(id ?? '').replace(/\D/g, '');
    const tok = String(token ?? '').trim();
    if (!pixelId || !tok || seen.has(pixelId)) return;
    seen.add(pixelId);
    out.push({ channel, pixelId, token: tok });
  };
  add('meta', t.metaPixelId, t.metaCapiToken);
  for (const p of t.extraMetaPixels ?? []) {
    const id = String(p?.pixelId ?? '').replace(/\D/g, '');
    add(`meta:${id}`, id, p?.capiToken);
  }
  return out;
}

/**
 * Hora del evento = cuando el cliente pidió (la misma del píxel del navegador),
 * no cuando sale: un pedido que se creó tarde no queda con otra hora. Meta no
 * acepta eventos de más de 7 días.
 */
export function purchaseEventTime(createdAt: Date, now = Date.now()): number {
  const min = now - 7 * 24 * 3600_000 + 3600_000;
  return Math.floor(Math.min(now, Math.max(createdAt.getTime(), min)) / 1000);
}

async function dispatch(prisma: PrismaClient, log: Logger, submissionId: string, sent: Set<Channel> = new Set()): Promise<void> {
  const sub = await prisma.submission.findUnique({
    where: { id: submissionId },
    include: { shop: true },
  });
  if (!sub || !sub.customerDataEnc) return;

  const settings = (sub.shop.settings ?? {}) as { tracking?: TrackingConfig };
  const t = settings.tracking;
  if (!t) return;

  const pii = JSON.parse(decrypt(sub.shop.id, Buffer.from(sub.customerDataEnc))) as Pii;
  const totals = sub.totals as { totalCents: number };
  const value = (totals.totalCents / 100).toFixed(2);

  const sends: Promise<unknown>[] = [];
  const eventTime = purchaseEventTime(sub.createdAt);

  /* ── Meta CAPI ── */
  // El píxel principal y los otros de la tienda (cada uno con su token). Mismo
  // event_id que el navegador en todos: cada píxel cuenta la compra una sola vez.
  const metaTargets = metaPurchaseTargets(t);
  if (metaTargets.some((m) => !sent.has(m.channel))) {
    // Teléfono, nombre, apellido, ciudad, provincia, país y external_id cifrados
    // con SHA-256; IP, navegador, fbp y fbc sin cifrar (así los pide Meta).
    const userData = metaUserData(matchOf(pii), sha256, {
      ip: pii.meta?.ip, ua: pii.meta?.ua, fbp: pii.meta?.fbp, fbc: pii.meta?.fbc,
    });

    const body: Record<string, unknown> = {
      data: [{
        event_name: t.purchaseEventName || 'Purchase',
        event_time: eventTime,
        event_id: sub.id, // dedup con el píxel del navegador (mismo eventID)
        action_source: 'website',
        ...(pii.meta?.url ? { event_source_url: pii.meta.url } : {}),
        user_data: userData,
        custom_data: { currency: sub.shop.currency, value },
      }],
    };
    if (t.metaTestCode) body.test_event_code = t.metaTestCode;

    for (const target of metaTargets) {
      if (sent.has(target.channel)) continue;
      sends.push(
        fetch(`https://graph.facebook.com/v21.0/${target.pixelId}/events?access_token=${encodeURIComponent(target.token)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        }).then(async (r) => {
          if (!r.ok) throw new Error(`Meta ${target.pixelId} ${r.status}: ${await r.text()}`);
          sent.add(target.channel);
          log.info({ shop: sub.shop.domain, pixel: target.pixelId, eventId: sub.id }, 'Meta Purchase enviado (CAPI)');
        }),
      );
    }
  }

  /* ── TikTok ── */
  if (t.tiktokPixelId && t.tiktokToken && !sent.has('tiktok')) {
    sends.push(
      fetch('https://business-api.tiktok.com/open_api/v1.3/event/track/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Access-Token': t.tiktokToken },
        body: JSON.stringify({
          event_source: 'web',
          event_source_id: t.tiktokPixelId,
          data: [{
            event: 'CompletePayment',
            event_id: sub.id,
            event_time: eventTime,
            user: {
              email: pii.email ? sha256(pii.email) : undefined,
              phone: pii.phoneE164 ? sha256(pii.phoneE164) : undefined,
            },
            properties: { currency: sub.shop.currency, value: Number(value) },
          }],
        }),
      }).then((r) => {
        if (!r.ok) throw new Error(`TikTok ${r.status}`);
        sent.add('tiktok');
      }),
    );
  }

  /* ── GA4 ── */
  if (t.ga4MeasurementId && t.ga4ApiSecret && !sent.has('ga4')) {
    sends.push(
      fetch(`https://www.google-analytics.com/mp/collect?measurement_id=${t.ga4MeasurementId}&api_secret=${t.ga4ApiSecret}`, {
        method: 'POST',
        body: JSON.stringify({
          client_id: sub.id,
          events: [{ name: 'purchase', params: { currency: sub.shop.currency, value: Number(value), transaction_id: sub.id } }],
        }),
      }).then((r) => {
        if (!r.ok) throw new Error(`GA4 ${r.status}`);
        sent.add('ga4');
      }),
    );
  }

  // Si alguno de los canales configurados falla, se reintenta el evento entero.
  const results = await Promise.allSettled(sends);
  const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
  if (failed) throw failed.reason;
}

function sha256(v: string): string {
  return crypto.createHash('sha256').update(v.trim().toLowerCase()).digest('hex');
}

/** Datos para Meta: los que guardó el formulario; en pedidos viejos se arman aquí. */
function matchOf(pii: Pii): MetaMatchKeys {
  if (pii.match) return pii.match;
  const a = pii.address;
  let province = a?.province ?? null;
  try {
    if (a?.provinceCode && a.country) province = getCountryProfile(a.country).provinces.find((p) => p.code === a.provinceCode)?.name ?? province;
  } catch { /* país sin perfil */ }
  return metaMatchKeys({
    phoneE164: pii.phoneE164,
    firstName: pii.firstName,
    lastName: pii.lastName === '.' ? null : pii.lastName,
    email: pii.email,
    city: a?.city ?? null,
    province,
    country: a?.country ?? null,
  });
}

function decrypt(shopId: string, blob: Buffer): string {
  const master = Buffer.from(process.env.MASTER_ENCRYPTION_KEY ?? '', 'base64');
  const key = Buffer.from(
    crypto.hkdfSync('sha256', master, Buffer.from(shopId), Buffer.from('cod-shop-key'), 32),
  );
  const d = crypto.createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
  d.setAuthTag(blob.subarray(12, 28));
  return Buffer.concat([d.update(blob.subarray(28)), d.final()]).toString('utf8');
}

interface Pii {
  firstName: string;
  lastName: string;
  phoneE164: string;
  email: string | null;
  address?: { city?: string | null; province?: string | null; provinceCode?: string | null; country?: string | null };
  match?: MetaMatchKeys;
  meta?: { ip: string | null; ua: string | null; url: string | null; fbp: string | null; fbc: string | null };
}
interface TrackingConfig {
  metaPixelId?: string;
  metaCapiToken?: string;
  metaTestCode?: string;
  extraMetaPixels?: Array<{ pixelId?: string; capiToken?: string }>;
  tiktokPixelId?: string;
  tiktokToken?: string;
  ga4MeasurementId?: string;
  ga4ApiSecret?: string;
  purchaseEventName?: string;
}
