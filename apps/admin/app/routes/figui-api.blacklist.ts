import type { ActionFunctionArgs } from 'react-router';
import * as crypto from 'node:crypto';
import { acceptedPhoneE164 } from '@cod/contracts';
import { db } from '../db.server';
import { FiguiError } from '../lib/figui-connect.server';
import { handle, serverClaims } from '../lib/figui-http.server';

/** Mismo hash que la API al recibir un pedido: HMAC-SHA256 + pepper del E.164. */
function phoneHash(e164: string): string {
  return crypto.createHmac('sha256', process.env.PII_HASH_PEPPER!).update(e164.trim().toLowerCase()).digest('hex');
}

/** Teléfono a E.164 como lo deja el formulario: +1 y los 10 dígitos. */
function toE164(raw: string): string | null {
  const ok = acceptedPhoneE164(raw);
  if (ok) return ok;
  // Un número de la lista negra que no es de RD ni de EE. UU. igual se guarda
  // con su forma de 10 dígitos (así no se pierde si la regla cambia).
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  return d.length === 10 ? `+1${d}` : null;
}

const MAX_PHONES = 50_000;

/** Lista de teléfonos → hashes sin repetir (descarta lo que no es un teléfono). */
function hashesOf(list: unknown[]): string[] {
  return [...new Set(list
    .filter((p): p is string => typeof p === 'string')
    .map(toE164)
    .filter((p): p is string => !!p)
    .map(phoneHash))];
}

/**
 * Lista negra de la tienda en Figui → formulario. Figui manda la lista
 * COMPLETA de teléfonos cada vez que cambia y aquí se reemplaza entera. Solo
 * se guarda el hash (nunca el número). Si la tienda activó «No permitir
 * pedidos de la lista negra», el formulario rechaza esos números.
 *
 * `lowDelivery` (opcional): los clientes con baja probabilidad de entrega en
 * Figui. Se usa si la tienda activó «No permitir pedidos de clientes con baja
 * probabilidad de entrega». Si no viene, esa lista no se toca.
 */
export async function action({ request }: ActionFunctionArgs) {
  return handle(async () => {
    const claims = serverClaims(request);
    if (!process.env.PII_HASH_PEPPER) throw new FiguiError('El formulario no está listo (falta configuración).', 503);
    const shop = await db.shop.findUnique({ where: { domain: claims.shop }, select: { id: true } });
    if (!shop) throw new FiguiError('Tienda no conectada.', 404);
    const body = (await request.json().catch(() => ({}))) as { phones?: unknown; lowDelivery?: unknown };
    if (!Array.isArray(body.phones)) throw new FiguiError('Falta la lista de teléfonos.', 400);
    if (body.lowDelivery !== undefined && !Array.isArray(body.lowDelivery)) throw new FiguiError('La lista de baja probabilidad no es válida.', 400);
    if (body.phones.length > MAX_PHONES || (Array.isArray(body.lowDelivery) && body.lowDelivery.length > MAX_PHONES)) {
      throw new FiguiError('La lista es demasiado grande.', 413);
    }
    const hashes = hashesOf(body.phones);
    const low = Array.isArray(body.lowDelivery) ? hashesOf(body.lowDelivery) : null;
    // Se reemplaza entera (de a 5000 por vez: Postgres tiene un tope de datos por consulta).
    await db.$transaction(async (tx) => {
      await tx.figuiBlockedPhone.deleteMany({ where: { shopId: shop.id } });
      for (let i = 0; i < hashes.length; i += 5000) {
        await tx.figuiBlockedPhone.createMany({ data: hashes.slice(i, i + 5000).map((phoneHash) => ({ shopId: shop.id, phoneHash })), skipDuplicates: true });
      }
      if (low) {
        await tx.figuiLowDeliveryPhone.deleteMany({ where: { shopId: shop.id } });
        for (let i = 0; i < low.length; i += 5000) {
          await tx.figuiLowDeliveryPhone.createMany({ data: low.slice(i, i + 5000).map((phoneHash) => ({ shopId: shop.id, phoneHash })), skipDuplicates: true });
        }
      }
    }, { timeout: 60_000 });
    return { ok: true, count: hashes.length, ...(low ? { lowDeliveryCount: low.length } : {}) };
  });
}
