import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { locateDO } from '../../infra/providers/geocoding/do-locate';
import type { SubmitRequest, SubmitResponse, Field } from '@cod/contracts';
import { ShopSettingsSchema, type ShopSettings, metaMatchKeys, metaPixelUserData, type MetaMatchKeys, isAcceptedPhone, PHONE_ERROR_MESSAGE } from '@cod/contracts';
import { createHash } from 'node:crypto';
import { getCountryProfile, type NormalizedAddress } from '@cod/geo';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AdminClientService } from '../../infra/shopify/admin-client.service';
import { RedisService } from '../../infra/redis/redis.service';
import { CryptoService } from '../../shared/crypto/crypto.service';
import type { ShopContext } from '../../infra/shopify/shop-context.service';
import { QuoteService, orderLines, findExitGift } from '../quote/quote.service';
import { AntifraudService, blockedError } from '../antifraud/antifraud.service';
import { AddonsService } from '../addons/addons.service';

/**
 * EL CASO DE USO CRÍTICO.
 *
 * Orden deliberado de los pasos:
 *   1. Idempotencia    → un doble-tap no crea dos pedidos.
 *   2. Rate limit      → un bot no nos tumba la tienda.
 *   3. Validación      → los datos del cliente NO son de fiar.
 *   4. Riesgo          → scoring (incluida la distancia GPS vs. provincia).
 *   5. Recálculo       → el precio SIEMPRE lo pone el servidor.
 *   6. Persistir + Outbox.
 *   7. RESPONDER YA.   ← el cliente ve la confirmación en <400 ms
 *   8. El worker crea el pedido en Shopify, con reintentos.
 *
 * El paso 7 antes del 8 es lo que hace que una caída de Shopify NO nos cueste
 * ventas: el pedido queda en la cola y entra cuando Shopify vuelva.
 */
@Injectable()
export class SubmitService {
  private readonly log = new Logger(SubmitService.name);

  constructor(
    private prisma: PrismaService,
    private redis: RedisService,
    private crypto: CryptoService,
    private quote: QuoteService,
    private antifraud: AntifraudService,
    private addons: AddonsService,
    private admin: AdminClientService,
  ) {}

  /** Enlace de «Estado del pedido» en Shopify (null mientras el pedido se crea). */
  async statusUrl(ctx: ShopContext, submissionId: string, key: string): Promise<{ ready: boolean; url: string | null }> {
    if (!submissionId || !key) return { ready: false, url: null };
    const sub = await this.prisma.submission.findFirst({
      where: { id: submissionId, shopId: ctx.shopId, idempotencyKey: key },
      select: { shopifyOrderId: true, status: true },
    });
    if (!sub?.shopifyOrderId) return { ready: false, url: null };
    const d = await this.admin.cachedGraphql<{ order: { statusPageUrl: string | null } | null }>(
      ctx, 'query($id: ID!){ order(id:$id){ statusPageUrl } }', { id: sub.shopifyOrderId }, 10 * 60_000,
    ).catch(() => null);
    const url = d?.order?.statusPageUrl ?? null;
    return { ready: !!url, url };
  }

  async submit(ctx: ShopContext, dto: SubmitRequest, ip: string, ua: string): Promise<SubmitResponse> {
    const settings = { ...ShopSettingsSchema.parse(ctx.settings ?? {}), ...(ctx.currency ? { currency: ctx.currency } : {}) };
    const profile = getCountryProfile(ctx.countryCode);
    fillFromMap(dto);

    /* 1 ─ Idempotencia. Es la misma tecla pulsada dos veces, no dos pedidos. */
    const existing = await this.prisma.submission.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
    });
    if (existing) {
      // Reintento del mismo envío: reconstruimos el nombre desde los fields.
      const name = String(dto.fields.firstName ?? dto.fields.fullName ?? '').split(' ')[0] ?? '';
      const phone = String(dto.fields.phone ?? '');
      const prevTotal = (existing.totals as { totalCents?: number })?.totalCents ?? 0;
      return this.response(existing.id, settings, { name, phone }, prevTotal);
    }

    /* 2 ─ Rate limit por IP y por teléfono. */
    const ipHash = this.crypto.hash(ip);
    if (!(await this.redis.allow(this.redis.key(ctx.shopId, 'rl:ip', ipHash), 30, 600))) {
      throw new ConflictException('Demasiados intentos. Espera unos minutos.');
    }

    /* 3 ─ Honeypot + tiempo mínimo. Un humano no llena esto en 2 segundos. */
    if (dto.hp) { this.log.warn(`Pedido rechazado (campo trampa lleno) en ${ctx.domain}`); throw new BadRequestException('Solicitud rechazada'); }
    // Se usa lo que midió el formulario (no depende de la hora del celular). Con
    // un formulario viejo se compara la hora; si da negativa, el reloj del
    // celular está adelantado: eso no es un robot y no se rechaza.
    const elapsed = typeof dto.fillMs === 'number' ? dto.fillMs
      : dto.startedAt ? Date.now() - dto.startedAt : Infinity;
    if (elapsed >= 0 && elapsed < 2000) { this.log.warn(`Pedido rechazado (llenado en ${elapsed} ms) en ${ctx.domain}`); throw new BadRequestException('Solicitud rechazada'); }

    /* 4 ─ Teléfono a E.164. Shopify no acepta otro formato. */
    const rawPhone = String(dto.fields.phone ?? '');
    // Solo números de República Dominicana o de Estados Unidos (un número mal
    // escrito no se convierte en un pedido que nadie puede confirmar).
    const phoneE164 = profile.phone.normalize(rawPhone);
    if (!phoneE164 || !isAcceptedPhone(phoneE164)) {
      const d = rawPhone.replace(/\D/g, '');
      this.log.warn(`Teléfono no aceptado (${d.length} dígitos, empieza ${d.replace(/^1(?=\d{10}$)/, '').slice(0, 3) || '—'}) en ${ctx.domain}`);
      throw new BadRequestException(PHONE_ERROR_MESSAGE);
    }
    const phoneHash = this.crypto.hash(phoneE164);

    /* 5 ─ Blocklist + duplicados + riesgo. */
    await this.antifraud.assertNotBlocked(ctx.shopId, { phoneHash, ipHash });
    // Lista negra / baja probabilidad de entrega en Figui (si la tienda lo
    // activó): el pedido NO se hace, pero el intento queda en «Pedidos» como
    // «Bloqueado» con el motivo (por eso se siguen armando sus datos abajo).
    const blocked = await this.antifraud.figuiBlockReason(ctx.shopId, phoneHash, {
      blacklist: settings.antifraud.blockFiguiBlacklist,
      lowDelivery: settings.antifraud.blockFiguiLowDelivery,
      mediumDelivery: settings.antifraud.blockFiguiMediumDelivery,
      fewHistory: settings.antifraud.blockFiguiFewHistory,
    });
    const lines = orderLines(dto);
    const cartHash = this.crypto.hash(lines.map((l) => `${l.variantId}:${l.qty}`).sort().join('|'));
    if (!blocked) {
      await this.antifraud.assertNotDuplicate(ctx.shopId, phoneHash, cartHash, dto.idempotencyKey);
      await this.antifraud.assertUnderDailyLimit(
        ctx.shopId, phoneHash, settings.antifraud.maxOrdersPerPhonePerDay,
      );
    }

    const risk = await this.antifraud.score({
      shopId: ctx.shopId,
      phoneHash,
      location: dto.location,
      declaredProvince: this.declaredProvince(dto),
    });

    /* 6 ─ RECÁLCULO. Lo que el cliente diga que cuesta nos da igual. */
    const detailed = await this.quote.computeDetailed(ctx, {
      formId: dto.formId,
      variantId: dto.variantId,
      qty: dto.qty,
      province: this.declaredProvince(dto),
      discountCode: dto.discountCode ?? null,
      exitGift: dto.exitGift,
      addonIds: dto.acceptedAddons.map((a: { id: string }) => a.id),
      cart: dto.cart?.length ? lines : undefined,
      cartToken: dto.cartToken,
      cartTotalCents: dto.cartTotalCents,
    });
    const totals = detailed.quote;

    /* 6b ─ Addons aceptados: se validan contra Shopify (precio real). Los de otras
       provincias o de otros productos no entran (igual que en la cotización). */
    const resolvedAddons = await this.addons.resolve(
      ctx,
      dto.acceptedAddons.map((a: { id: string }) => a.id),
      { province: this.declaredProvince(dto), productIds: detailed.productIds },
    );
    // Desde el carrito, las líneas son las del carrito real de la tienda.
    if (dto.cart?.length) lines.splice(0, lines.length, ...detailed.lines);
    if (!detailed.cartVerified) {
      // No se pudo leer el carrito en la tienda: se usó el total que vio el cliente.
      risk.flags.push('CART_TOTAL_UNVERIFIED');
    }

    if (dto.clientTotals && dto.clientTotals.totalCents !== totals.totalCents) {
      // No bloquea: el precio bueno es el nuestro. Pero queda marcado.
      risk.flags.push('PRICE_MISMATCH');
      risk.score += 25;
      this.log.warn(
        `Total del cliente (${dto.clientTotals.totalCents}) ≠ servidor (${totals.totalCents}) en ${ctx.domain}`,
      );
    }

    /* 7 ─ PII cifrada. En claro no se guarda nada. */
    const address = this.buildAddress(dto, profile);
    // Datos para que Meta reconozca a la persona (teléfono, nombre, ciudad,
    // provincia, país): normalizados aquí; se cifran con SHA-256 al enviarlos.
    const match = this.metaMatch(dto, phoneE164, address, profile);
    const pii = JSON.stringify({
      firstName: String(dto.fields.firstName ?? dto.fields.fullName ?? '').split(' ')[0] ?? '',
      lastName: this.lastName(dto),
      phoneE164,
      email: (dto.fields.email as string) || null,
      address,
      note: (dto.fields.note as string) || null,
      // Lo que llenó el cliente, con el nombre EXACTO de cada campo del formulario
      // (va a «Detalles adicionales» del pedido en Shopify).
      answers: await this.answers(dto),
      // Para el CAPI de Meta (va cifrado como el resto): con esto Meta reconoce
      // a la persona del anuncio y cuenta la compra.
      meta: {
        ip: ip && ip !== '0.0.0.0' ? ip : null,
        ua: ua.slice(0, 500) || null,
        url: dto.attribution?.url ?? null,
        fbp: dto.attribution?.fbp ?? null,
        fbc: dto.attribution?.fbc ?? null,
      },
      match,
    });

    /* 8 ─ Persistir + (quizá) encolar.
       Si el riesgo supera el umbral y el merchant activó la retención, el pedido
       NO se envía a Shopify todavía: queda HELD para que él lo apruebe a mano.
       El cliente ve su confirmación igual — no sabe que quedó en revisión. */
    const hold =
      settings.antifraud.holdHighRisk && risk.score >= settings.antifraud.riskThreshold;
    if (blocked) risk.flags.push(blocked);

    let submission;
    try {
    submission = await this.prisma.$transaction(async (tx) => {
      const s = await tx.submission.create({
        data: {
          shopId: ctx.shopId,
          formId: dto.formId,
          formVersionId: dto.formVersionId,
          // Un intento bloqueado lleva otra clave: si el cliente vuelve a tocar
          // «Pedir» no se repite, y si después lo desbloquean, su pedido entra normal.
          idempotencyKey: blocked ? `blocked:${dto.idempotencyKey}` : dto.idempotencyKey,
          status: blocked ? 'REJECTED' : hold ? 'HELD' : 'PENDING',
          ...(blocked ? { lastError: blockedText(blocked) } : {}),
          customerDataEnc: this.crypto.encrypt(ctx.shopId, pii),
          phoneHash,
          emailHash: dto.fields.email ? this.crypto.hash(String(dto.fields.email)) : null,
          cartHash,
          items: [
            ...lines.map((l) => ({ variantId: l.variantId, qty: l.qty })),
            ...resolvedAddons.lineItems, // extras con producto (con su precio cobrado)
            // Cargos sin producto (p. ej. «Envío express»): van como línea de envío.
            ...resolvedAddons.charges.map((c) => ({ charge: true, title: c.title, priceCents: c.priceCents, qty: 1 })),
            // Regalo «Antes de irte» que no es descuento: línea a RD$0.
            ...giftItems(settings, totals.exitGift?.id),
          ],
          appliedOffers: resolvedAddons.accepted as unknown as object,
          totals: totals as unknown as object,
          latitude: dto.location?.lat ?? null,
          longitude: dto.location?.lng ?? null,
          accuracyMeters: dto.location?.accuracyMeters ?? null,
          locationSource: (dto.location?.source ?? 'NONE') as never,
          locationCapturedAt: dto.location ? new Date(dto.location.capturedAt) : null,
          ipHash,
          userAgent: ua.slice(0, 255),
          riskScore: risk.score,
          riskFlags: risk.flags,
          timeToCompleteMs: Number.isFinite(elapsed) ? elapsed : null,
          // Retención de datos protegidos (Protected Customer Data).
          purgeAfter: new Date(Date.now() + 1000 * 60 * 60 * 24 * 180),
        },
      });

      // Solo se encola si NO está retenido ni bloqueado. Al aprobarlo, el admin crea el evento.
      if (!hold && !blocked) {
        await tx.outboxEvent.create({
          data: {
            shopId: ctx.shopId,
            type: 'ORDER_CREATE',
            payload: { submissionId: s.id } as object,
          },
        });
      }

      return s;
    });
    } catch (e) {
      // Intento bloqueado repetido (el cliente volvió a tocar «Pedir»): ya quedó anotado.
      if (blocked && (e as { code?: string }).code === 'P2002') throw blockedError();
      // El mismo envío llegó dos veces a la vez (reintento del navegador): es UN pedido.
      if ((e as { code?: string }).code === 'P2002') {
        const prev = await this.prisma.submission.findUnique({ where: { idempotencyKey: dto.idempotencyKey } });
        if (prev) {
          const n = String(dto.fields.firstName ?? dto.fields.fullName ?? '').split(' ')[0] ?? '';
          return this.response(prev.id, settings, { name: n, phone: phoneE164 }, (prev.totals as { totalCents?: number })?.totalCents ?? 0, match);
        }
      }
      throw e;
    }

    if (blocked) {
      this.log.warn(`Submission ${submission.id} BLOQUEADA (${blocked}) en ${ctx.domain}`);
      // Pedido abandonado: Figui no le escribe como si hubiera dejado el pedido a medias.
      void this.prisma.lead.updateMany({
        where: { sessionId: dto.idempotencyKey, submittedAt: null },
        data: { blockedAt: new Date(), blockedReason: blocked },
      }).catch(() => undefined);
      throw blockedError();
    }
    this.log.log(
      `Submission ${submission.id} ${hold ? 'RETENIDA' : 'aceptada'} (riesgo ${risk.score})`,
    );
    // Aviso al worker: el pedido se crea en Shopify al instante (sin esperar su ronda).
    if (!hold) void this.redis.client.publish('cod:outbox', submission.id).catch(() => undefined);
    // Pedido abandonado: el contacto de esta visita ya no está abandonado.
    void this.prisma.lead.updateMany({ where: { sessionId: dto.idempotencyKey, submittedAt: null }, data: { submittedAt: new Date() } }).catch(() => undefined);

    /* 9 ─ Respondemos YA. El pedido en Shopify lo crea el worker. */
    const firstName = String(dto.fields.firstName ?? dto.fields.fullName ?? '').split(' ')[0] ?? '';
    return this.response(submission.id, settings, { name: firstName, phone: phoneE164 }, totals.totalCents, match);
  }

  private response(
    id: string,
    settings: ReturnType<typeof ShopSettingsSchema.parse>,
    customer: { name: string; phone: string },
    totalCents: number,
    match?: MetaMatchKeys,
  ): SubmitResponse {
    const c = settings.confirmation;
    const t = settings.tracking;

    // El número de pedido aún no existe (lo pone el worker), así que en el
    // mensaje de WhatsApp usamos algo estable. Si el merchant quiere el número
    // real, se resuelve cuando el pedido ya está en Shopify (no en este turno).
    const whatsappUrl =
      c.redirectTarget === 'whatsapp' && c.whatsapp.enabled && c.whatsapp.phone
        ? this.buildWhatsappUrl(c.whatsapp.phone, c.whatsapp.messageTemplate, customer)
        : null;

    // eventId estable = submissionId. El píxel del navegador y el CAPI usan el
    // mismo, así Meta deduplica y no cuenta la compra dos veces.
    // Siempre se devuelve: aunque la tienda no haya puesto su píxel en Ajustes,
    // el formulario usa el que instaló la app «Facebook e Instagram» de Shopify.
    const hasPixel = true;

    return {
      ok: true,
      submissionId: id,
      title: c.title,
      message: c.message,
      redirectTarget: c.redirectTarget,
      redirectUrl: settings.thankYouUrl, // configurable desde el panel, nunca fija
      whatsappUrl,
      redirectDelayMs: settings.redirectDelayMs,
      purchasePixel: hasPixel
        ? {
            eventId: id,
            valueCents: totalCents,
            currency: settings.currency,
            metaPixelId: t.metaPixelId || null,
            extraMetaPixelIds: (t.extraMetaPixels ?? []).map((p) => String(p.pixelId ?? '').replace(/\D/g, '')).filter(Boolean),
            tiktokPixelId: t.tiktokPixelId || null,
            eventName: t.purchaseEventName || 'Purchase',
            // Coincidencia avanzada del píxel: lo mismo que va por el servidor.
            ...(match ? { userData: metaPixelUserData(match, sha256) } : {}),
          }
        : null,
    };
  }

  /**
   * Sustituye {nombre} {telefono} {pedido} {total} y arma el enlace de WhatsApp.
   *
   * Va directo a api.whatsapp.com/send (el mismo destino al que redirige wa.me):
   * la redirección de wa.me cambia cada emoji por «�» cuando el enlace se abre
   * desde un navegador (p. ej. el de Facebook/Instagram), así que el cliente
   * mandaba «Hola � ya realicé mi pedido».
   */
  private buildWhatsappUrl(
    phone: string,
    template: string,
    customer: { name: string; phone: string },
  ): string {
    const msg = template
      .replace(/\{nombre\}/g, customer.name)
      .replace(/\{telefono\}/g, customer.phone)
      .replace(/\{pedido\}/g, '') // el número real no existe todavía
      .replace(/\{total\}/g, '')
      .replace(/[ \t]+/g, ' ')
      // Sin el número o el total queda «mi pedido .»: se quita el espacio suelto.
      .replace(/ +([.,;:!?)])/g, '$1')
      .replace(/\(\s*\)/g, '')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    const digits = phone.replace(/\D/g, '');
    return `https://api.whatsapp.com/send/?phone=${digits}&text=${encodeURIComponent(msg)}&type=phone_number&app_absent=0`;
  }

  /**
   * Respuestas del formulario como «Nombre del campo: valor», en el orden del
   * formulario. Las opciones de listas se guardan con su texto, no su código.
   */
  private async answers(dto: SubmitRequest): Promise<{ label: string; value: string }[]> {
    const version = await this.prisma.formVersion.findUnique({ where: { id: dto.formVersionId }, select: { schema: true } }).catch(() => null);
    const schema = Array.isArray(version?.schema) ? (version!.schema as Field[]) : [];
    // «location» guarda el modo (GPS / escrita): la dirección y el mapa van aparte.
    const SKIP = new Set(['heading', 'subheading', 'richtext', 'divider', 'html', 'image', 'video', 'map', 'file', 'discount', 'location', 'summary']);
    const out: { label: string; value: string }[] = [];
    const used = new Set<string>();
    const text = (v: unknown) => (v == null ? '' : typeof v === 'boolean' ? (v ? 'Sí' : '') : String(v)).trim();
    const plain = (h: string) => h.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    for (const f of [...schema].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
      if (SKIP.has(f.type)) continue;
      used.add(f.key);
      let value = text(dto.fields[f.key]);
      if (f.type === 'checkbox' && !f.options?.length) value = value === 'true' || value === 'on' || value === 'Sí' ? 'Sí' : '';
      if (!value || value === 'false') continue;
      if (f.options?.length) {
        const parts = value.split(',').map((x) => x.trim());
        value = parts.map((p) => f.options.find((o) => o.value === p)?.label ?? p).join(', ');
      }
      // Casillas sin título: su texto («Confirmo que recibiré mi pedido.») es el nombre.
      const label = (f.label || plain(f.content || '') || f.placeholder || f.key).replace(/\s*\*\s*$/, '').trim().slice(0, 120);
      out.push({ label, value: value.slice(0, 500) });
    }
    // Lo que el bloque de dirección/ubicación escribe aparte (provincia, dirección…).
    const EXTRA: Record<string, string> = {
      province: 'Provincia', city: 'Ciudad', municipality: 'Municipio', sector: 'Sector',
      address: 'Dirección', street: 'Calle', number: 'Número', reference: 'Referencia', postalCode: 'Código postal',
    };
    for (const [key, label] of Object.entries(EXTRA)) {
      if (used.has(key)) continue;
      const value = text(dto.fields[key]);
      if (value && !out.some((a) => a.value === value)) out.push({ label, value: value.slice(0, 500) });
    }
    return out;
  }

  private declaredProvince(dto: SubmitRequest): string | null {
    return (dto.fields.province as string) || (dto.fields.provinceCode as string) || null;
  }

  /** Datos del cliente para Meta, normalizados (sin cifrar todavía). */
  private metaMatch(
    dto: SubmitRequest, phoneE164: string, address: NormalizedAddress, profile: ReturnType<typeof getCountryProfile>,
  ): MetaMatchKeys {
    const f = dto.fields;
    const province = (address.provinceCode && profile.provinces.find((p) => p.code === address.provinceCode)?.name)
      || address.province || null;
    return metaMatchKeys({
      phoneE164,
      firstName: f.firstName ? String(f.firstName) : null,
      lastName: f.lastName ? String(f.lastName) : null,
      fullName: f.fullName ? String(f.fullName) : null,
      email: f.email ? String(f.email) : null,
      city: address.city,
      province,
      country: address.country ?? profile.code,
    });
  }

  private lastName(dto: SubmitRequest): string {
    if (dto.fields.lastName) return String(dto.fields.lastName);
    const full = String(dto.fields.fullName ?? '').trim().split(/\s+/);
    return full.length > 1 ? full.slice(1).join(' ') : '.'; // Shopify no acepta apellido vacío
  }

  private buildAddress(dto: SubmitRequest, profile: ReturnType<typeof getCountryProfile>): NormalizedAddress {
    const f = dto.fields;
    return {
      formatted: (f.address as string) || null,
      street: (f.street as string) || (f.address as string) || null,
      number: (f.number as string) || null,
      district: (f.sector as string) || null,
      city: (f.city as string) || (f.municipality as string) || null,
      province: (f.province as string) || null,
      provinceCode: profile.matchProvince((f.provinceCode as string) || (f.province as string)),
      postalCode: (f.postalCode as string) || null,
      country: profile.code,
    };
  }
}

/**
 * El cliente marcó el mapa pero la dirección de ese punto no llegó a tiempo (el
 * servicio de direcciones falló o tardó más de lo que tardó él en pedir): la
 * provincia y el municipio salen del punto con los límites oficiales. Así el
 * pedido nunca llega a Shopify sin provincia ni con «Sin especificar».
 */
function fillFromMap(dto: SubmitRequest): void {
  const loc = dto.location;
  if (!loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) return;
  const f = dto.fields as Record<string, unknown>;
  if (f.provinceCode && f.city) return;
  const place = locateDO(loc.lat, loc.lng);
  if (!place) return;
  if (!f.provinceCode && !f.province) f.provinceCode = place.provinceCode;
  if (!f.city && !f.municipality) f.city = place.municipality;
}

/** Línea del regalo elegido: producto de la tienda o beneficio sin producto, a RD$0. */
function giftItems(settings: ShopSettings, id: string | undefined): object[] {
  if (!id) return [];
  const g = findExitGift(settings, id);
  if (!g) return [];
  if (g.type === 'PRODUCT') return [{ variantId: g.variantId, qty: 1, priceCents: 0, gift: true, title: `Regalo: ${g.name}` }];
  if (g.type === 'PERK') return [{ perk: true, gift: true, qty: 1, priceCents: 0, title: `Regalo: ${g.name}` }];
  return [];
}

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

/** Lo que se ve en «Pedidos» del formulario (el cliente no lo ve). */
function blockedText(reason: string): string {
  if (reason === 'FIGUI_LOW_DELIVERY') return 'Cliente bloqueado por baja probabilidad de entrega (Figui).';
  if (reason === 'FIGUI_MEDIUM_DELIVERY') return 'Cliente bloqueado por probabilidad de entrega media (Figui).';
  if (reason === 'FIGUI_FEW_HISTORY') return 'Cliente bloqueado: poco historial y ningún pedido recibido (Figui).';
  return 'Cliente bloqueado: está en la lista negra de Figui.';
}
