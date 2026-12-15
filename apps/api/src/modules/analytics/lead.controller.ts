import { Body, Controller, Logger, Post, Req, UseGuards } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { LeadRequestSchema, ShopSettingsSchema, TrackingSettingsSchema, metaMatchKeys, metaUserData, isAcceptedPhone, type LeadRequest } from '@cod/contracts';
import { getCountryProfile } from '@cod/geo';
import { AppProxyGuard } from '../../shared/guards/app-proxy.guard';
import { ZodPipe } from '../../shared/zod.pipe';
import { Shop } from '../../shared/shop.decorator';
import type { ShopContext } from '../../infra/shopify/shop-context.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { CryptoService } from '../../shared/crypto/crypto.service';
import { clientIp } from '../../shared/client-ip';
import { AntifraudService } from '../antifraud/antifraud.service';

/** Días que se guarda un contacto (Figui lo lee en minutos). */
const KEEP_DAYS = 3;

/**
 * Pedido abandonado: el formulario manda el nombre y el WhatsApp apenas el
 * número está completo, aunque el cliente no envíe el pedido. Se guarda
 * cifrado (uno por visita: lo último que escribió) y Figui lo lee para avisar
 * si en ~25 min no llegó pedido de ese teléfono. Si envía el pedido en la
 * misma visita, queda marcado como enviado.
 */
@Controller('apps/cod/lead')
@UseGuards(AppProxyGuard)
export class LeadController {
  private readonly log = new Logger(LeadController.name);
  constructor(private prisma: PrismaService, private redis: RedisService, private crypto: CryptoService, private antifraud: AntifraudService) {}

  @Post()
  async record(@Shop() ctx: ShopContext, @Req() req: Request, @Body(new ZodPipe(LeadRequestSchema)) lead: LeadRequest) {
    const phone = getCountryProfile(ctx.countryCode).phone.normalize(lead.phone);
    // Un número mal escrito no se guarda: Figui no podría escribirle.
    if (!phone || !isAcceptedPhone(phone)) return { ok: true };
    // Anti-abuso: la clave del formulario es pública; nadie llena la tabla con números ajenos.
    const ipHash = this.crypto.hash(clientIp(req));
    if (!(await this.redis.allow(this.redis.key(ctx.shopId, 'lead-ip', ipHash), 20, 3600))) return { ok: true };
    // Si este cliente no puede pedir (bloqueado por la tienda o por Figui), el
    // formulario no le ofrece «¿Necesitas ayuda?». No se le dice el motivo.
    const af = ShopSettingsSchema.parse(ctx.settings ?? {}).antifraud;
    const noHelp = await this.antifraud.cannotOrder(ctx.shopId, { phoneHash: this.crypto.hash(phone), ipHash }, af).catch(() => false);
    const clean = (v: string | undefined, n: number) => (v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
    // El desplegable guarda el código (DO-25): a Figui le llega el nombre de la provincia.
    const profile = getCountryProfile(ctx.countryCode);
    const rawProvince = clean(lead.province, 120);
    const province = profile.provinces.find((p) => p.code === rawProvince.toUpperCase())?.name ?? rawProvince;
    const data = JSON.stringify({
      name: clean(lead.name, 120), phone, province, city: clean(lead.city, 120), address: clean(lead.address, 300),
    });
    const row = {
      formId: lead.formId,
      dataEnc: this.crypto.encrypt(ctx.shopId, data),
      phoneHash: this.crypto.hash(phone),
      product: clean(lead.product, 200) || null,
      variantId: lead.variantId ?? null,
      qty: lead.qty ?? 1,
      totalCents: lead.totalCents ?? null,
      currency: lead.currency ?? null,
    };
    // Una fila por visita (si corrige el número o el nombre, vale lo último).
    const existing = await this.prisma.lead.findUnique({ where: { sessionId: lead.sessionId }, select: { shopId: true } });
    if (existing && existing.shopId !== ctx.shopId) return noHelp ? { ok: true, noHelp: true } : { ok: true };
    await this.prisma.lead.upsert({
      where: { sessionId: lead.sessionId },
      update: row,
      create: { shopId: ctx.shopId, sessionId: lead.sessionId, ...row },
    }).catch(() => undefined);
    // «Inicio de pago» del servidor con el WhatsApp y el nombre ya escritos.
    void this.sendCheckout(ctx, req, lead, phone).catch(() => undefined);
    // Limpieza de vez en cuando: los contactos viejos ya no sirven.
    if (Math.random() < 0.02) {
      void this.prisma.lead.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - KEEP_DAYS * 86_400_000) } } }).catch(() => undefined);
    }
    return noHelp ? { ok: true, noHelp: true } : { ok: true };
  }

  /**
   * InitiateCheckout por la API de conversiones de Meta, una vez por visita, con
   * el teléfono, el nombre y el external_id cifrados. Usa el mismo event_id que
   * el píxel del navegador (checkoutEventId): Meta lo cuenta una sola vez.
   */
  private async sendCheckout(ctx: ShopContext, req: Request, lead: LeadRequest, phone: string): Promise<void> {
    const t = TrackingSettingsSchema.parse((ctx.settings as Record<string, unknown>).tracking ?? {});
    t.metaPixelId = t.metaPixelId.replace(/\D/g, '');
    t.metaCapiToken = t.metaCapiToken?.trim();
    if (!t.metaPixelId || !t.metaCapiToken || !lead.checkoutEventId) return;
    // Si el nombre todavía no está, se espera al siguiente aviso (llega al escribirlo).
    if (!lead.name?.trim()) return;
    if (!(await this.redis.allow(this.redis.key(ctx.shopId, 'capi-ic', lead.sessionId), 1, 86_400))) return;
    const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
    const ip = clientIp(req);
    const ua = String(req.headers['user-agent'] ?? '').slice(0, 500);
    const user = metaUserData(metaMatchKeys({ phoneE164: phone, fullName: lead.name }), sha256, {
      ip: ip && ip !== '0.0.0.0' ? ip : null, ua: ua || null, fbp: lead.fbp, fbc: lead.fbc,
    });
    const body: Record<string, unknown> = {
      data: [{
        event_name: 'InitiateCheckout',
        event_time: Math.floor(Date.now() / 1000),
        event_id: lead.checkoutEventId,
        action_source: 'website',
        ...(lead.url ? { event_source_url: lead.url } : {}),
        user_data: user,
        custom_data: {
          currency: lead.currency || String((ctx.settings as { currency?: string }).currency ?? 'DOP'),
          value: ((lead.totalCents ?? 0) / 100).toFixed(2),
        },
      }],
    };
    if (t.metaTestCode) body.test_event_code = t.metaTestCode;
    const res = await fetch(`https://graph.facebook.com/v21.0/${t.metaPixelId}/events?access_token=${encodeURIComponent(t.metaCapiToken)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) this.log.warn(`Meta CAPI InitiateCheckout ${res.status} en ${ctx.domain}: ${(await res.text()).slice(0, 300)}`);
    else this.log.log(`Meta InitiateCheckout enviado (CAPI, ${ctx.domain})`);
  }
}
