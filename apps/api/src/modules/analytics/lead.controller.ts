import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { LeadRequestSchema, type LeadRequest } from '@cod/contracts';
import { getCountryProfile } from '@cod/geo';
import { AppProxyGuard } from '../../shared/guards/app-proxy.guard';
import { ZodPipe } from '../../shared/zod.pipe';
import { Shop } from '../../shared/shop.decorator';
import type { ShopContext } from '../../infra/shopify/shop-context.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { CryptoService } from '../../shared/crypto/crypto.service';
import { clientIp } from '../../shared/client-ip';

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
  constructor(private prisma: PrismaService, private redis: RedisService, private crypto: CryptoService) {}

  @Post()
  async record(@Shop() ctx: ShopContext, @Req() req: Request, @Body(new ZodPipe(LeadRequestSchema)) lead: LeadRequest) {
    const phone = getCountryProfile(ctx.countryCode).phone.normalize(lead.phone);
    if (!phone) return { ok: true };
    // Anti-abuso: la clave del formulario es pública; nadie llena la tabla con números ajenos.
    const ipHash = this.crypto.hash(clientIp(req));
    if (!(await this.redis.allow(this.redis.key(ctx.shopId, 'lead-ip', ipHash), 20, 3600))) return { ok: true };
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
    if (existing && existing.shopId !== ctx.shopId) return { ok: true };
    await this.prisma.lead.upsert({
      where: { sessionId: lead.sessionId },
      update: row,
      create: { shopId: ctx.shopId, sessionId: lead.sessionId, ...row },
    }).catch(() => undefined);
    // Limpieza de vez en cuando: los contactos viejos ya no sirven.
    if (Math.random() < 0.02) {
      void this.prisma.lead.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - KEEP_DAYS * 86_400_000) } } }).catch(() => undefined);
    }
    return { ok: true };
  }
}
