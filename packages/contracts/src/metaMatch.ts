/**
 * Datos del cliente para que Meta reconozca a la persona (Event Match Quality).
 *
 * Aquí solo se NORMALIZAN, tal como pide Meta: minúsculas, sin tildes, sin
 * espacios ni signos. El cifrado SHA-256 lo hace el servidor (API y worker)
 * antes de mandarlos; el píxel del navegador recibe esos mismos valores ya
 * cifrados, así el navegador y el servidor mandan exactamente lo mismo.
 */
export interface MetaMatchInput {
  phoneE164?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
  email?: string | null;
  city?: string | null;
  province?: string | null;
  country?: string | null;
}

/** Claves de Meta, normalizadas pero SIN cifrar. */
export interface MetaMatchKeys {
  ph?: string;
  fn?: string;
  ln?: string;
  em?: string;
  ct?: string;
  st?: string;
  country?: string;
  external_id?: string;
}

/** «Santo Domingo» → «santodomingo»; «José» → «jose». */
export function metaPlain(v: string | null | undefined): string {
  return String(v ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const EMPTY = new Set(['', 'sinespecificar', 'na', 'none', 'null']);

/**
 * Nombre y apellido a partir de lo que escribió el cliente.
 * «Juan Pérez» → juan / perez. «María José Rodríguez» → maria / rodriguez
 * (con 3 palabras casi siempre son dos nombres y un apellido).
 * «Juan Luis González Martínez» → juan / gonzalez (el primer apellido).
 * Con una sola palabra no hay apellido: no se manda `ln`.
 */
const PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'da', 'dos']);

/** Palabras del nombre; «de la Cruz» cuenta como una sola (las partículas van con la siguiente). */
function words(v: string, keepFirst: boolean): string[] {
  const t: string[] = [];
  let pre = '';
  for (const w of v.trim().split(/\s+/).filter(Boolean)) {
    if ((t.length || !keepFirst) && PARTICLES.has(metaPlain(w))) { pre += w; continue; }
    t.push(pre + w); pre = '';
  }
  return t;
}

export function splitFullName(full: string): { first: string; last: string | null } {
  const t = words(full, true);
  if (!t.length) return { first: '', last: null };
  if (t.length === 1) return { first: t[0]!, last: null };
  if (t.length <= 3) return { first: t[0]!, last: t[t.length - 1]! };
  return { first: t[0]!, last: t[t.length - 2]! };
}

export function metaMatchKeys(i: MetaMatchInput): MetaMatchKeys {
  const out: MetaMatchKeys = {};
  // Teléfono: solo números, con el código del país (18091234567).
  const ph = String(i.phoneE164 ?? '').replace(/\D/g, '');
  if (ph.length >= 8) { out.ph = ph; out.external_id = ph; } // el mismo para la misma persona

  let first = (i.firstName ?? '').trim();
  let last = (i.lastName ?? '').trim();
  if (!first && i.fullName) { const s = splitFullName(i.fullName); first = s.first; last = last || s.last || ''; }
  else if (first.includes(' ') && !last) { const s = splitFullName(first); first = s.first; last = s.last ?? ''; }
  // El apellido puede venir con dos palabras («González Pérez»): vale el primero.
  if (last.includes(' ')) last = words(last, false)[0] ?? '';
  first = first.split(/\s+/)[0] ?? '';
  const fn = metaPlain(first);
  const ln = metaPlain(last);
  if (fn) out.fn = fn;
  if (ln && ln !== fn) out.ln = ln;

  const em = String(i.email ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (/^[^@]+@[^@]+\.[^@]+$/.test(em)) out.em = em;

  const ct = metaPlain(i.city);
  if (!EMPTY.has(ct)) out.ct = ct;
  const st = metaPlain(i.province);
  if (!EMPTY.has(st)) out.st = st;
  const country = metaPlain(i.country);
  if (country.length === 2) out.country = country;
  return out;
}

/**
 * `user_data` de la API de conversiones: cada dato cifrado con SHA-256 (lo da
 * `sha256`, del servidor). IP, navegador, fbp y fbc van SIN cifrar, como pide Meta.
 */
export function metaUserData(
  keys: MetaMatchKeys,
  sha256: (v: string) => string,
  browser: { ip?: string | null; ua?: string | null; fbp?: string | null; fbc?: string | null } = {},
): Record<string, unknown> {
  const u: Record<string, unknown> = {};
  for (const k of ['em', 'ph', 'fn', 'ln', 'ct', 'st', 'country', 'external_id'] as const) {
    const v = keys[k];
    if (v) u[k] = [sha256(v)];
  }
  if (browser.ip) u.client_ip_address = browser.ip;
  if (browser.ua) u.client_user_agent = browser.ua;
  if (browser.fbp) u.fbp = browser.fbp;
  if (browser.fbc) u.fbc = browser.fbc;
  return u;
}

/** Lo mismo para el píxel del navegador (coincidencia avanzada), ya cifrado. */
export function metaPixelUserData(keys: MetaMatchKeys, sha256: (v: string) => string): Record<string, string> {
  const u: Record<string, string> = {};
  for (const k of ['em', 'ph', 'fn', 'ln', 'ct', 'st', 'country', 'external_id'] as const) {
    const v = keys[k];
    if (v) u[k] = sha256(v);
  }
  return u;
}
