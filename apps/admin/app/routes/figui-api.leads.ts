import type { ActionFunctionArgs } from 'react-router';
import { db } from '../db.server';
import { decryptForShop } from '../lib/crypto.server';
import { FiguiError } from '../lib/figui-connect.server';
import { handle, serverClaims } from '../lib/figui-http.server';

type LeadData = { name?: string; phone?: string; province?: string; city?: string; address?: string };

/**
 * Pedido abandonado: Figui lee los contactos (nombre y WhatsApp) que los
 * clientes escribieron en el formulario, los enviaran o no. `since` es el
 * cursor (fecha de la última actualización ya leída, incluida: Figui ignora
 * los repetidos); máximo 200 por llamada.
 */
export async function action({ request }: ActionFunctionArgs) {
  return handle(async () => {
    const claims = serverClaims(request);
    const shop = await db.shop.findUnique({ where: { domain: claims.shop }, select: { id: true } });
    if (!shop) throw new FiguiError('Tienda no conectada.', 404);
    const body = (await request.json().catch(() => ({}))) as { since?: unknown };
    const raw = typeof body.since === 'string' ? body.since : null;
    const since = raw && !Number.isNaN(Date.parse(raw)) ? new Date(raw) : new Date(Date.now() - 2 * 86_400_000);
    const rows = await db.lead.findMany({
      where: { shopId: shop.id, updatedAt: { gte: since } },
      orderBy: { updatedAt: 'asc' },
      take: 200,
    });
    const leads = rows.flatMap((r) => {
      let d: LeadData;
      try { d = JSON.parse(decryptForShop(shop.id, Buffer.from(r.dataEnc))) as LeadData; } catch { return []; }
      if (!d.phone) return [];
      return [{
        id: r.id, sessionId: r.sessionId, formId: r.formId,
        name: d.name || null, phone: d.phone, province: d.province || null, city: d.city || null, address: d.address || null,
        product: r.product, variantId: r.variantId, qty: r.qty, totalCents: r.totalCents, currency: r.currency,
        submittedAt: r.submittedAt?.toISOString() ?? null,
        // El formulario no lo dejó pedir (lista negra / baja probabilidad de entrega): no es un abandonado.
        blockedAt: r.blockedAt?.toISOString() ?? null, blockedReason: r.blockedReason ?? null,
        createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
      }];
    });
    return { leads, next: rows.length ? rows[rows.length - 1].updatedAt.toISOString() : raw ?? null };
  });
}
