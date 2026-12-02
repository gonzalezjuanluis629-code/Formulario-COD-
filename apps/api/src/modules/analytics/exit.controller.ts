import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ExitEventRequestSchema, ShopSettingsSchema, type ExitEventRequest } from '@cod/contracts';
import { AppProxyGuard } from '../../shared/guards/app-proxy.guard';
import { ZodPipe } from '../../shared/zod.pipe';
import { Shop } from '../../shared/shop.decorator';
import type { ShopContext } from '../../infra/shopify/shop-context.service';
import { PrismaService } from '../../infra/prisma/prisma.service';

/**
 * «Antes de irse»: el formulario avisa cuando el cliente vio la oferta, la
 * aceptó, vio la encuesta o la contestó. Una vez por visita y por tipo (la
 * misma visita no se cuenta dos veces). Sin datos personales.
 */
@Controller('apps/cod/exit')
@UseGuards(AppProxyGuard)
export class ExitController {
  constructor(private prisma: PrismaService) {}

  @Post()
  async record(@Shop() ctx: ShopContext, @Body(new ZodPipe(ExitEventRequestSchema)) ev: ExitEventRequest) {
    const exit = ShopSettingsSchema.parse(ctx.settings ?? {}).exitIntent;
    // Solo lo que la tienda tiene encendido (nadie llena la tabla desde fuera).
    const on = ev.kind.startsWith('OFFER') ? exit.offer.enabled : exit.survey.enabled;
    if (!on) return { ok: true };
    const clean = (v: string | undefined, n: number) => (v ?? '').replace(/\s+/g, ' ').trim().slice(0, n) || null;
    const data = {
      reason: ev.kind === 'SURVEY_ANSWER' ? clean(ev.reason, 80) : null,
      comment: ev.kind === 'SURVEY_ANSWER' ? clean(ev.comment, 500) : null,
      product: clean(ev.product, 200),
      gift: ev.kind === 'OFFER_ACCEPTED' ? clean(ev.gift, 40) : null,
    };
    if (ev.kind === 'SURVEY_ANSWER' && !data.reason && !data.comment) return { ok: true };
    await this.prisma.exitEvent.upsert({
      where: { sessionId_kind: { sessionId: ev.sessionId, kind: ev.kind } },
      // Si contesta otra vez (o cambia de regalo) en la misma visita, vale lo último.
      update: ev.kind === 'SURVEY_ANSWER' || (ev.kind === 'OFFER_ACCEPTED' && data.gift) ? data : {},
      create: { shopId: ctx.shopId, formId: ev.formId, sessionId: ev.sessionId, kind: ev.kind, ...data },
    }).catch(() => undefined);
    return { ok: true };
  }
}
