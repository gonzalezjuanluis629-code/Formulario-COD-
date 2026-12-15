import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import type { Location } from '@cod/contracts';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';

/** Centroide aproximado de cada provincia de RD. Para el check de coherencia GPS. */
const CENTROIDS: Record<string, [number, number]> = {
  'DO-01': [18.486, -69.931], 'DO-32': [18.51, -69.85], 'DO-25': [19.451, -70.697],
  'DO-13': [19.222, -70.529], 'DO-18': [19.79, -70.687], 'DO-11': [18.616, -68.706],
  'DO-12': [18.427, -68.973], 'DO-23': [18.46, -69.297], 'DO-21': [18.417, -70.106],
  'DO-06': [19.3, -70.25], 'DO-28': [18.94, -70.41], 'DO-02': [18.453, -70.735],
  'DO-04': [18.212, -71.1], 'DO-27': [19.55, -71.08], 'DO-09': [19.55, -70.52],
  'DO-20': [19.206, -69.336],
};

/** Motivo del bloqueo (va en Submission.riskFlags y en Lead.blockedReason). */
export type FiguiBlockReason = 'FIGUI_BLACKLIST' | 'FIGUI_LOW_DELIVERY' | 'FIGUI_MEDIUM_DELIVERY' | 'FIGUI_FEW_HISTORY';
export const FIGUI_BLOCK_FLAGS: FiguiBlockReason[] = ['FIGUI_BLACKLIST', 'FIGUI_LOW_DELIVERY', 'FIGUI_MEDIUM_DELIVERY', 'FIGUI_FEW_HISTORY'];
/** Nivel guardado (FiguiLowDeliveryPhone.level) → motivo del bloqueo. */
const LEVEL_REASON: Record<string, FiguiBlockReason> = { LOW: 'FIGUI_LOW_DELIVERY', MEDIUM: 'FIGUI_MEDIUM_DELIVERY', FEW: 'FIGUI_FEW_HISTORY' };
/** Lo que ve el cliente (no se le dice el motivo). */
export const BLOCKED_MESSAGE = 'No podemos procesar este pedido.';
/**
 * Error de «no puede pedir»: mismo mensaje de siempre y `code: 'blocked'` para
 * que el formulario no le ofrezca «¿Necesitas ayuda?» (no se le dice el motivo).
 */
export function blockedError(): ForbiddenException {
  return new ForbiddenException({ statusCode: 403, message: BLOCKED_MESSAGE, code: 'blocked' });
}

export interface RiskInput {
  shopId: string;
  phoneHash: string;
  location: Location | null;
  declaredProvince: string | null;
}

@Injectable()
export class AntifraudService {
  constructor(private prisma: PrismaService, private redis: RedisService) {}

  async assertNotBlocked(shopId: string, h: { phoneHash: string; ipHash: string }) {
    const hit = await this.prisma.blocklistEntry.findFirst({
      where: {
        shopId,
        OR: [
          { type: 'PHONE', valueHash: h.phoneHash },
          { type: 'IP', valueHash: h.ipHash },
        ],
      },
    });
    if (hit) throw blockedError();
  }

  /**
   * Bloqueos que vienen de Figui (cada uno solo si la tienda lo activó):
   * el teléfono está en la lista negra de la tienda en Figui, o su
   * probabilidad de entrega es de un nivel que la tienda bloquea (baja, media
   * o poco historial sin recibir). Devuelve el motivo, o null si puede pedir.
   */
  async figuiBlockReason(
    shopId: string, phoneHash: string,
    opts: { blacklist: boolean; lowDelivery: boolean; mediumDelivery?: boolean; fewHistory?: boolean },
  ): Promise<FiguiBlockReason | null> {
    const where = { shopId_phoneHash: { shopId, phoneHash } };
    const anyLevel = opts.lowDelivery || opts.mediumDelivery || opts.fewHistory;
    const [black, level] = await Promise.all([
      opts.blacklist ? this.prisma.figuiBlockedPhone.findUnique({ where, select: { shopId: true } }) : null,
      anyLevel ? this.prisma.figuiLowDeliveryPhone.findUnique({ where, select: { level: true } }) : null,
    ]);
    if (black) return 'FIGUI_BLACKLIST';
    const reason = level ? LEVEL_REASON[level.level] : undefined;
    if (reason === 'FIGUI_LOW_DELIVERY' && opts.lowDelivery) return reason;
    if (reason === 'FIGUI_MEDIUM_DELIVERY' && opts.mediumDelivery) return reason;
    if (reason === 'FIGUI_FEW_HISTORY' && opts.fewHistory) return reason;
    return null;
  }

  /**
   * ¿Este teléfono (o esta IP) no puede pedir? Bloqueo de la tienda, lista
   * negra o probabilidad de entrega de Figui, según lo que la tienda activó.
   * Lo usa el formulario para no mostrarle «¿Necesitas ayuda?».
   */
  async cannotOrder(
    shopId: string, h: { phoneHash: string; ipHash: string },
    af: { blockFiguiBlacklist: boolean; blockFiguiLowDelivery: boolean; blockFiguiMediumDelivery: boolean; blockFiguiFewHistory: boolean },
  ): Promise<boolean> {
    const manual = await this.prisma.blocklistEntry.findFirst({
      where: { shopId, OR: [{ type: 'PHONE', valueHash: h.phoneHash }, { type: 'IP', valueHash: h.ipHash }] },
      select: { id: true },
    });
    if (manual) return true;
    return !!(await this.figuiBlockReason(shopId, h.phoneHash, {
      blacklist: af.blockFiguiBlacklist, lowDelivery: af.blockFiguiLowDelivery,
      mediumDelivery: af.blockFiguiMediumDelivery, fewHistory: af.blockFiguiFewHistory,
    }));
  }

  /** Mismo teléfono + mismo carrito en 10 minutos = doble envío, no dos pedidos. */
  async assertNotDuplicate(shopId: string, phoneHash: string, cartHash: string, sendKey = '') {
    const key = this.redis.key(shopId, 'dedup', phoneHash, cartHash);
    // Se guarda la clave del envío: si el MISMO envío se reintenta (se cortó la
    // conexión a mitad), pasa; solo se frena un pedido nuevo igual. Si Redis no
    // responde, no se bloquea el pedido.
    const check = (async () => {
      const first = await this.redis.client.set(key, sendKey || '1', 'EX', 600, 'NX');
      if (first) return true;
      return !!sendKey && (await this.redis.client.get(key)) === sendKey;
    })();
    const ok = await Promise.race([check, new Promise<boolean>((r) => setTimeout(() => r(true), 400))]).catch(() => true);
    if (!ok) throw new ConflictException('Ya recibimos este pedido hace un momento.');
  }

  /**
   * Límite duro configurable de pedidos por teléfono en 24 h.
   * Distinto del scoring: esto SÍ bloquea. Frena al que hace 20 pedidos falsos.
   */
  async assertUnderDailyLimit(shopId: string, phoneHash: string, max: number) {
    if (max <= 0) return; // 0 = sin límite
    const count = await this.prisma.submission.count({
      where: {
        shopId, phoneHash,
        status: { notIn: ['REJECTED', 'CANCELLED'] },
        createdAt: { gte: new Date(Date.now() - 86_400_000) },
      },
    });
    if (count >= max) {
      throw new ConflictException('Alcanzaste el máximo de pedidos por hoy.');
    }
  }

  /**
   * Scoring 0-100. No bloquea: etiqueta.
   * El check estrella: si el GPS dice que estás a 200 km de la provincia que
   * declaraste, algo no cuadra — y eso es RTO puro.
   */
  async score(input: RiskInput): Promise<{ score: number; flags: string[] }> {
    const flags: string[] = [];
    let score = 0;

    if (!input.location) {
      score += 10;
      flags.push('NO_GPS');
    } else {
      if (input.location.source === 'MANUAL') score += 5;
      if ((input.location.accuracyMeters ?? 0) > 1000) {
        score += 15;
        flags.push('LOW_ACCURACY');
      }

      const c = input.declaredProvince ? CENTROIDS[input.declaredProvince] : undefined;
      if (c) {
        const km = haversine(input.location.lat, input.location.lng, c[0], c[1]);
        if (km > 150) {
          score += 35;
          flags.push('GPS_PROVINCE_MISMATCH');
        }
      }
    }

    // Velocidad: muchos pedidos del mismo teléfono en 24 h.
    const recent = await this.prisma.submission.count({
      where: {
        shopId: input.shopId,
        phoneHash: input.phoneHash,
        createdAt: { gte: new Date(Date.now() - 86_400_000) },
      },
    });
    if (recent >= 3) {
      score += 20;
      flags.push('HIGH_VELOCITY');
    }

    return { score: Math.min(100, score), flags };
  }
}

function haversine(la1: number, lo1: number, la2: number, lo2: number): number {
  const R = 6371;
  const dLa = ((la2 - la1) * Math.PI) / 180;
  const dLo = ((lo2 - lo1) * Math.PI) / 180;
  const a =
    Math.sin(dLa / 2) ** 2 +
    Math.cos((la1 * Math.PI) / 180) * Math.cos((la2 * Math.PI) / 180) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
