import { LocationConfigSchema } from '@cod/contracts';

/** ¿La tienda ofrece «Usar mi ubicación» (mapa)? Para que las vistas previas salgan como la tienda. */
export function gpsOn(shop: { settings: unknown }): boolean {
  const s = (shop.settings ?? {}) as { location?: unknown };
  return LocationConfigSchema.parse(s.location ?? {}).gpsEnabled;
}
