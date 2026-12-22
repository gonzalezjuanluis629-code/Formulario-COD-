/**
 * FUENTE ÚNICA DE VERDAD.
 * El widget y la API importan estos mismos schemas. Es imposible que la
 * validación del cliente y la del servidor diverjan.
 */
import { z } from 'zod';

/* ─────────────── Ubicación ─────────────── */
export const LocationSourceSchema = z.enum(['GPS', 'MAP_PIN', 'MANUAL', 'NONE']);
export type LocationSource = z.infer<typeof LocationSourceSchema>;

export const LocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyMeters: z.number().nonnegative().nullable().optional(),
  source: LocationSourceSchema,
  capturedAt: z.string().datetime(),
});
export type Location = z.infer<typeof LocationSchema>;

/* ─────────────── Campos del formulario ─────────────── */
export const FieldTypeSchema = z.enum([
  'text', 'textarea', 'email', 'phone', 'number', 'date', 'time',
  'select', 'checkbox', 'radio', 'multiselect',
  'heading', 'subheading', 'richtext', 'divider', 'html', 'image', 'video',
  'location', 'map', 'file', 'discount',
  /** Resumen del pedido (subtotal, descuento, envío y total): se pone donde la tienda quiera. */
  'summary',
]);
export type FieldType = z.infer<typeof FieldTypeSchema>;

/** Regla condicional (JSON-Logic simplificado). Evaluada en cliente Y servidor. */
export const ConditionSchema = z.object({
  field: z.string(),
  op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'empty', 'notEmpty']),
  value: z.unknown().optional(),
});

export const FieldSchema = z.object({
  key: z.string().min(1),
  type: FieldTypeSchema,
  label: z.string().default(''),
  placeholder: z.string().default(''),
  help: z.string().default(''),
  required: z.boolean().default(false),
  defaultValue: z.string().nullable().default(null),
  width: z.enum(['25', '33', '50', '66', '75', '100']).default('100'),
  order: z.number().int().default(0),
  visible: z.boolean().default(true),
  options: z.array(z.object({ label: z.string(), value: z.string() })).default([]),
  validation: z.object({
    minLength: z.number().int().nullable().default(null),
    maxLength: z.number().int().nullable().default(null),
    regex: z.string().nullable().default(null),
    message: z.string().nullable().default(null),
  }).default({ minLength: null, maxLength: null, regex: null, message: null }),
  /** Se muestra solo si TODAS estas condiciones se cumplen. */
  conditions: z.array(ConditionSchema).default([]),
  /** Contenido para bloques no-input (heading, html, image…). */
  content: z.string().default(''),
  /** Sale DEBAJO del botón «Finalizar pedido» (un texto de garantía, una nota…). */
  belowSubmit: z.boolean().optional(),
  /**
   * Aspecto del texto: títulos, subtítulos y párrafos (icono, color, alineación,
   * tamaño) y, en los campos, el icono y el color de su título.
   */
  look: z.object({
    icon: z.string().default(''),
    color: z.string().default(''),
    align: z.enum(['left', 'center', 'right']).default('left'),
    size: z.enum(['sm', 'md', 'lg']).default('md'),
  }).optional(),
});
export type Field = z.infer<typeof FieldSchema>;

/* ─────────────── Botón que ABRE el formulario ("Comprar ahora") ───────────────
 * Vive en el tema, fuera del Shadow DOM del formulario. Por eso tiene su propia
 * config: tamaño, icono/imagen y descripciones rotativas tipo carrusel. */
export const TriggerButtonSchema = z.object({
  text: z.string().default('Comprar ahora'),
  /** '' = ancho automático; '100%' = ancho completo; o un valor en px. */
  width: z.string().default('auto'),
  height: z.number().int().min(36).max(96).default(52),
  fontSize: z.number().min(12).max(28).default(15),
  descriptionFontSize: z.number().min(9).max(18).default(12),
  bg: z.string().default('#111111'),
  color: z.string().default('#ffffff'),
  /** Fondo: color sólido o degradado entre `bg` y `bg2`. */
  bgType: z.enum(['solid', 'gradient']).default('solid'),
  bg2: z.string().default('#4f46e5'),
  gradientAngle: z.number().int().min(0).max(360).default(135),
  /** Sombra del botón (se combina con cualquier animación). */
  shadow: z.enum(['none', 'sm', 'md', 'lg']).default('none'),
  shadowColor: z.string().default('#000000'),
  /** Efecto de profundidad (botón «real»: brillo arriba, sombra del color del botón, se hunde al tocarlo). */
  depth: z.boolean().default(false),
  radius: z.number().int().min(0).max(60).default(60),
  /** Icono: un emoji/carácter, o una URL de imagen si iconType === 'image'. */
  iconType: z.enum(['none', 'emoji', 'image', 'svg']).default('svg'),
  icon: z.string().default('🛒'),
  /** Icono del sistema (iconType === 'svg'): nombre de BUTTON_ICONS. */
  iconName: z.string().default('cart'),
  iconImageUrl: z.string().nullable().default(null),
  /** Hasta 5 descripciones que rotan bajo el título (carrusel). */
  descriptions: z.array(z.string()).max(5).default([
    'Envío gratis a todo el país',
    'Pago contra entrega',
  ]),
  descriptionIntervalMs: z.number().int().min(1000).max(10000).default(3000),
  animation: z.enum(['none', 'pulse', 'heartbeat', 'bounce', 'float', 'shake', 'wobble', 'jello', 'tada', 'shine', 'glow', 'ripple']).catch('pulse').default('pulse'),
  animationSpeed: z.enum(['slow', 'normal', 'fast']).default('normal'),
});
export type TriggerButton = z.infer<typeof TriggerButtonSchema>;

/* ─────────────── Botón que ENVÍA el formulario ("Finalizar pedido") ─────────────── */
export const SubmitButtonSchema = z.object({
  text: z.string().default('Finalizar pedido'),
  height: z.number().int().min(38).max(120).default(48),
  fontSize: z.number().min(12).max(32).default(15),
  radius: z.number().int().min(0).max(40).default(12),
  bg: z.string().default('#111111'),
  color: z.string().default('#ffffff'),
  /** Fondo: color sólido o degradado entre `bg` y `bg2`. */
  bgType: z.enum(['solid', 'gradient']).default('solid'),
  bg2: z.string().default('#4f46e5'),
  gradientAngle: z.number().int().min(0).max(360).default(135),
  /** Sombra del botón (se combina con cualquier animación). */
  shadow: z.enum(['none', 'sm', 'md', 'lg']).default('none'),
  shadowColor: z.string().default('#000000'),
  /** Efecto de profundidad (botón «real»: brillo arriba, sombra del color del botón, se hunde al tocarlo). */
  depth: z.boolean().default(false),
  /** Color al que cambia cuando el formulario está completo. */
  readyBg: z.string().default('#16a34a'),
  iconType: z.enum(['none', 'emoji', 'svg']).default('none'),
  icon: z.string().default('→'),
  /** Icono del sistema (iconType === 'svg'): nombre de BUTTON_ICONS. */
  iconName: z.string().default('check-circle'),
  animation: z.enum(['none', 'pulse', 'heartbeat', 'bounce', 'float', 'shake', 'wobble', 'jello', 'tada', 'shine', 'glow', 'ripple']).catch('none').default('none'),
  /** Precio dentro del botón: «Finalizar pedido · RD$ 2,140». Lo calcula el servidor. */
  priceDisplay: z.enum(['none', 'total', 'subtotal']).default('none'),
  animationSpeed: z.enum(['slow', 'normal', 'fast']).default('normal'),
});
export type SubmitButton = z.infer<typeof SubmitButtonSchema>;

/* ─────────────── Pantalla final + WhatsApp ─────────────── */
export const ConfirmationSchema = z.object({
  title: z.string().default('¡Pedido confirmado!'),
  message: z.string().default('Te contactamos por WhatsApp para coordinar la entrega.'),
  /** A dónde va el cliente tras confirmar. */
  redirectTarget: z.enum(['thankyou', 'whatsapp', 'none']).default('thankyou'),
  whatsapp: z.object({
    enabled: z.boolean().default(false),
    /** E.164 sin el '+', como exige wa.me. Ej: 18095551234 */
    phone: z.string().default(''),
    /** Plantilla con variables: {nombre} {telefono} {pedido} {total} */
    messageTemplate: z.string().default('Hola, soy {nombre} y ya realicé mi pedido {pedido}.'),
  }).default({ enabled: false, phone: '', messageTemplate: 'Hola, soy {nombre} y ya realicé mi pedido {pedido}.' }),
});
export type Confirmation = z.infer<typeof ConfirmationSchema>;

/* ─────────────── Anti-fraude ─────────────── */
export const AntifraudSettingsSchema = z.object({
  /** Pedidos con riesgo >= este umbral se RETIENEN para revisión manual. */
  holdHighRisk: z.boolean().default(false),
  riskThreshold: z.number().int().min(0).max(100).default(50),
  /** Máximo de pedidos por teléfono en 24 h (0 = sin límite). */
  maxOrdersPerPhonePerDay: z.number().int().min(0).default(0),
  /** No aceptar pedidos de los teléfonos que están en la lista negra de la tienda en Figui. */
  blockFiguiBlacklist: z.boolean().default(false),
  /** No aceptar pedidos de los clientes con baja probabilidad de entrega en Figui (la lista que compartieron otros e-commerce). */
  blockFiguiLowDelivery: z.boolean().default(false),
  /** … y los de probabilidad de entrega media. */
  blockFiguiMediumDelivery: z.boolean().default(false),
  /** … y los de poco historial (menos de 3 pedidos) que no han recibido ninguno. */
  blockFiguiFewHistory: z.boolean().default(false),
  /** Cloudflare Turnstile (CAPTCHA invisible). Vacío = desactivado. */
  turnstileSiteKey: z.string().default(''),
  turnstileSecret: z.string().default(''),
});
export type AntifraudSettings = z.infer<typeof AntifraudSettingsSchema>;

/* ─────────────── Tracking / píxeles ───────────────
 * El evento de compra se envía DOBLE: desde el navegador (píxel) y desde el
 * servidor (CAPI), con el MISMO eventId para que Meta lo deduplique. El
 * server-side es el que cuenta de verdad: los ad-blockers e iOS matan el píxel. */
export const TrackingSettingsSchema = z.object({
  metaPixelId: z.string().default(''),
  /** Token de la Conversions API de Meta. Vive en el servidor, nunca en el widget. */
  metaCapiToken: z.string().default(''),
  /** Test event code de Meta, para depurar en el Events Manager. */
  metaTestCode: z.string().default(''),
  /**
   * Otros píxeles de Meta que también reciben la compra por servidor (p. ej. el
   * de la app «Facebook e Instagram» de Shopify), cada uno con su token. Llevan
   * el mismo event_id que el navegador: cada píxel la cuenta una sola vez.
   */
  extraMetaPixels: z.array(z.object({
    pixelId: z.string().default(''),
    capiToken: z.string().default(''),
  })).max(5).default([]),
  tiktokPixelId: z.string().default(''),
  tiktokToken: z.string().default(''),
  ga4MeasurementId: z.string().default(''),
  ga4ApiSecret: z.string().default(''),
  /** Nombre del evento de conversión. Purchase por defecto. */
  purchaseEventName: z.string().default('Purchase'),
});
export type TrackingSettings = z.infer<typeof TrackingSettingsSchema>;

/** Eventos de embudo que emite el widget. */
export const TrackEventSchema = z.object({
  formId: z.string(),
  event: z.enum(['view', 'start', 'field_error', 'submit_attempt', 'abandon', 'location']),
  /** Campo donde ocurrió (para saber dónde abandonan). */
  field: z.string().nullable().optional(),
  sessionId: z.string(),
  ts: z.number().int().optional(),
});
export type TrackEvent = z.infer<typeof TrackEventSchema>;

/* ─────────────── Diseño (design tokens) ─────────────── */
export const ThemeTokensSchema = z.object({
  brand: z.string().default('#111111'),
  success: z.string().default('#16a34a'),
  danger: z.string().default('#e53935'),
  surface: z.string().default('#ffffff'),
  field: z.string().default('#fafafa'),
  border: z.string().default('#e4e4e4'),
  text: z.string().default('#111111'),
  muted: z.string().default('#8a8a8a'),
  fontFamily: z.string().default('-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif'),
  fontSize: z.number().default(14.5),
  radius: z.number().default(10),
  buttonRadius: z.number().default(12),
  buttonHeight: z.number().default(48),
  buttonText: z.string().default('Finalizar pedido'),
  shadow: z.enum(['none', 'sm', 'md', 'lg']).default('md'),
  spacing: z.enum(['compact', 'normal', 'relaxed']).default('compact'),
  animations: z.boolean().default(true),
  progressBar: z.boolean().default(true),
  progressColor: z.string().default('#16a34a'),
  /** Tarjetas de ofertas por cantidad. */
  offerCard: z.object({
    accent: z.string().default('#4f6b94'),
    /** Brillo suave alrededor de la tarjeta elegida (false = solo el contorno). */
    glow: z.boolean().default(true),
    badgeFrom: z.string().default('#4f6b94'),
    badgeTo: z.string().default('#8fb06e'),
    badgeColor: z.string().default('#ffffff'),
    saveBg: z.string().default('#e3ecd9'),
    saveColor: z.string().default('#3f6b2a'),
    showCompare: z.boolean().default(true),
    showSave: z.boolean().default(true),
    /** Texto del ahorro. Vacío = el de siempre («Ahorras 18%» / «Ahorras RD$648»).
     *  Puede llevar {porcentaje} («18%») y {monto} («RD$648»). */
    saveText: z.string().max(60).default(''),
    /** false = las tarjetas no salen en el formulario (la tienda tiene su propia
     *  caja de ofertas): el precio de la oferta se aplica igual con la cantidad
     *  que el cliente eligió en la página. */
    showInForm: z.boolean().default(true),
    /** Cómo se ponen las tarjetas: una debajo de otra ('list', como siempre),
     *  en una sola fila, más compactas ('row': 1 · 2 · 3 lado a lado), o en fila
     *  con la foto del producto ('photo': foto, «2 UNIDADES», precio y ahorro). */
    layout: z.enum(['list', 'row', 'photo']).catch('list').default('list'),
    /** Debajo de qué dato del formulario van las tarjetas (clave del campo).
     *  null = arriba de todo (como siempre). Si ese dato ya no existe, arriba. */
    afterField: z.string().max(80).nullable().default(null),
  }).default({}),
  /** Botón «Aplicar» del código de descuento. */
  applyBg: z.string().default('#111111'),
  applyColor: z.string().default('#ffffff'),
  /** Efecto de profundidad en el botón «Aplicar». */
  applyDepth: z.boolean().default(false),
  /** Color del botón de envío cuando el formulario está completo. */
  readyColor: z.string().default('#16a34a'),
  logoUrl: z.string().nullable().default(null),
  darkMode: z.boolean().default(false),
  /** Cómo aparece el formulario al tocar el botón: desde abajo, ventana flotante o página completa. */
  display: z.enum(['sheet', 'popup', 'page']).default('sheet'),
  customCss: z.string().default(''),
  /** Resumen pequeño encima del botón: subtotal, descuento, envío y total. */
  orderSummary: z.object({ show: z.boolean().default(true) }).default({}),
  /**
   * Color del botón que abre el formulario («Comprar ahora») para productos
   * concretos. Los demás usan el de siempre (trigger.bg / trigger.color).
   */
  triggerByProduct: z.array(z.object({
    productId: z.string().max(80),
    title: z.string().max(200).default(''),
    bg: z.string().max(20),
    color: z.string().max(20).default('#ffffff'),
    /** También el botón «Finalizar pedido» de ese producto. */
    alsoSubmit: z.boolean().default(false),
  })).max(100).catch([]).default([]),
  /** Botones (trigger y submit) totalmente configurables. */
  trigger: TriggerButtonSchema.default({}),
  submit: SubmitButtonSchema.default({}),
});
export type ThemeTokens = z.infer<typeof ThemeTokensSchema>;

/* ─────────────── Ubicación: configuración ─────────────── */
export const LocationConfigSchema = z.object({
  enabled: z.boolean().default(true),
  gpsEnabled: z.boolean().default(true),
  manualEnabled: z.boolean().default(true),
  requireLocation: z.boolean().default(false),
  lockAfterCapture: z.boolean().default(true),
  defaultCenter: z.object({ lat: z.number(), lng: z.number() })
    .default({ lat: 18.4861, lng: -69.9312 }),
  defaultZoom: z.number().int().min(10).max(19).default(17),
  gpsLabel: z.string().default('Usar mi ubicación actual'),
  gpsHint: z.string().default('Tomada del mapa, precisa'),
  manualLabel: z.string().default('Escribirla'),
  manualHint: z.string().default('La escribes tú mismo'),
});
export type LocationConfig = z.infer<typeof LocationConfigSchema>;

/* ─────────────── Ajustes de la tienda ─────────────── */
/* ─────────────── Antes de irse (al cerrar el formulario sin pedir) ───────────────
 * Pantalla 1: «Elige un regalo». El cliente escoge UNO y vuelve al formulario
 *   con el regalo puesto (el servidor lo valida y lo cobra a RD$0).
 * Pantalla 2: «¿Por qué no compraste?» (respuestas que ve la tienda).
 * Cada una se enciende por separado y sale una sola vez por visita. */
export const EXIT_OFFER_CODE = 'OFERTA-SALIDA';
/** Lo que no sea un objeto (dato viejo o roto) se lee como vacío: vale lo de fábrica. */
const asObject = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

export const EXIT_GIFT_ICONS = ['gift', 'percent', 'truck', 'bolt', 'shield', 'star', 'heart', 'clock'] as const;
/**
 * Un regalo:
 *  - PERCENT / FIXED: descuento (reemplaza el cupón escrito).
 *  - FREE_SHIPPING: envío gratis.
 *  - PRODUCT: un producto de la tienda que se suma al pedido a RD$0.
 *  - PERK: un beneficio sin producto («Envío express», «Protección de envío»):
 *    línea a RD$0 en el pedido + etiqueta.
 */
export const ExitGiftSchema = z.object({
  id: z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/),
  enabled: z.boolean().catch(true).default(true),
  type: z.enum(['PERCENT', 'FIXED', 'FREE_SHIPPING', 'PRODUCT', 'PERK']),
  name: z.string().trim().min(1).max(60),
  /** Lo que «vale» (se muestra «Valor RD$X»). 0 = no se muestra. En % y envío se calcula solo. */
  worthCents: z.number().int().min(0).max(100_000_000).catch(0).default(0),
  /** 1000 = 10 %. */
  valueBps: z.number().int().min(0).max(9000).catch(1000).default(1000),
  valueCents: z.number().int().min(0).max(100_000_000).catch(0).default(0),
  icon: z.enum(EXIT_GIFT_ICONS).catch('gift').default('gift'),
  image: z.string().max(1000).catch('').default(''),
  /** Solo PRODUCT: la variante que se regala. */
  variantId: z.string().max(80).catch('').default(''),
  productTitle: z.string().max(200).catch('').default(''),
  /** Solo PERK: etiqueta extra en Shopify («Express»). Vacía = solo «Regalo: …». */
  tag: z.string().max(40).catch('').default(''),
});
export type ExitGift = z.infer<typeof ExitGiftSchema>;

export const DEFAULT_EXIT_GIFTS: ExitGift[] = [
  { id: 'descuento', enabled: true, type: 'PERCENT', name: '10% de descuento', worthCents: 0, valueBps: 1000, valueCents: 0, icon: 'percent', image: '', variantId: '', productTitle: '', tag: '' },
  { id: 'express', enabled: true, type: 'PERK', name: 'Envío express gratis', worthCents: 25000, valueBps: 0, valueCents: 0, icon: 'bolt', image: '', variantId: '', productTitle: '', tag: 'Express' },
  { id: 'proteccion', enabled: true, type: 'PERK', name: 'Protección de envío', worthCents: 19900, valueBps: 0, valueCents: 0, icon: 'shield', image: '', variantId: '', productTitle: '', tag: 'Protección de envío' },
];
export const MAX_EXIT_GIFTS = 4;

/** Los regalos guardados: los rotos se saltan; si nunca se configuró, los de fábrica. */
const giftList = (v: unknown): ExitGift[] => {
  if (!Array.isArray(v)) return DEFAULT_EXIT_GIFTS.map((g) => ({ ...g }));
  const out: ExitGift[] = [];
  const ids = new Set<string>();
  for (const g of v) {
    const r = ExitGiftSchema.safeParse(g);
    if (!r.success || ids.has(r.data.id)) continue;
    if (r.data.type === 'PRODUCT' && !r.data.variantId) continue;
    ids.add(r.data.id);
    out.push(r.data);
    if (out.length >= MAX_EXIT_GIFTS) break;
  }
  return out;
};

/** ¿El regalo sirve? (encendido y con algo que dar). */
export function exitGiftUsable(g: ExitGift): boolean {
  if (!g.enabled) return false;
  if (g.type === 'PERCENT') return g.valueBps > 0;
  if (g.type === 'FIXED') return g.valueCents > 0;
  if (g.type === 'PRODUCT') return !!g.variantId;
  return true;
}

/**
 * Ajustes guardados con la versión de una sola oferta (sin `gifts`): su
 * descuento pasa a ser el primer regalo y los textos vuelven a los de «Elige un regalo».
 */
const fromSingleOffer = (v: unknown) => {
  const o = asObject(v) as Record<string, unknown>;
  if ('gifts' in o || !('kind' in o)) return o;
  const kind = o.kind;
  const first: Partial<ExitGift> = kind === 'FREE_SHIPPING'
    ? { id: 'descuento', type: 'FREE_SHIPPING', name: 'Envío gratis', icon: 'truck' }
    : kind === 'FIXED'
      ? { id: 'descuento', type: 'FIXED', name: `RD$${Math.round(Number(o.valueCents) / 100) || 200} de descuento`, valueCents: Number(o.valueCents) || 20000, icon: 'percent' }
      : { id: 'descuento', type: 'PERCENT', name: `${Math.round(Number(o.valueBps) / 100) || 10}% de descuento`, valueBps: Number(o.valueBps) || 1000, icon: 'percent' };
  return { enabled: o.enabled, gifts: [first, ...DEFAULT_EXIT_GIFTS.slice(1)] };
};

/** Color #rrggbb o vacío (= el del diseño del formulario). */
const exitColor = z.string().regex(/^(#[0-9a-fA-F]{6})?$/).catch('').default('');
const ExitOfferColorsSchema = z.preprocess(asObject, z.object({
  badgeBg: exitColor, badgeText: exitColor, title: exitColor, text: exitColor,
  /** Lo elegido: borde de la tarjeta, círculo e iconos. */
  accent: exitColor, free: exitColor, buttonBg: exitColor, buttonText: exitColor,
}));
const ExitSurveyColorsSchema = z.preprocess(asObject, z.object({
  title: exitColor, text: exitColor, accent: exitColor, buttonBg: exitColor, buttonText: exitColor,
}));
export type ExitColors = Partial<Record<'badgeBg' | 'badgeText' | 'title' | 'text' | 'accent' | 'free' | 'buttonBg' | 'buttonText', string>>;

export const ExitIntentSchema = z.preprocess(asObject, z.object({
  offer: z.preprocess(fromSingleOffer, z.object({
    enabled: z.boolean().catch(false).default(false),
    title: z.string().max(120).catch('¡Sabemos que lo necesitas!').default('¡Sabemos que lo necesitas!'),
    text: z.string().max(400).catch('').default('Por eso, elige un regalo:'),
    gifts: z.unknown().transform(giftList),
    button: z.string().max(60).catch('Quiero mi regalo').default('Quiero mi regalo'),
    decline: z.string().max(60).catch('No, gracias').default('No, gracias'),
    /** Etiqueta arriba («REGALO GRATIS»). Vacía = sin etiqueta. */
    badge: z.string().max(40).catch('REGALO GRATIS').default('REGALO GRATIS'),
    colors: ExitOfferColorsSchema,
  })),
  survey: z.preprocess(asObject, z.object({
    enabled: z.boolean().catch(false).default(false),
    title: z.string().max(120).catch('¿Por qué no compraste?').default('¿Por qué no compraste?'),
    text: z.string().max(300).catch('').default('Tu respuesta nos ayuda a mejorar. Toca una opción.'),
    options: z.array(z.string().min(1).max(80)).min(1).max(10)
      .catch(['Está caro', 'Solo estaba mirando', 'El envío tarda mucho', 'No me convence el producto', 'Lo compro después', 'Otro'])
      .default(['Está caro', 'Solo estaba mirando', 'El envío tarda mucho', 'No me convence el producto', 'Lo compro después', 'Otro']),
    allowComment: z.boolean().catch(true).default(true),
    commentPlaceholder: z.string().max(120).catch('Cuéntanos más (opcional)').default('Cuéntanos más (opcional)'),
    button: z.string().max(60).catch('Enviar').default('Enviar'),
    thanks: z.string().max(200).catch('¡Gracias! Nos ayudas a mejorar.').default('¡Gracias! Nos ayudas a mejorar.'),
    colors: ExitSurveyColorsSchema,
  })),
}));
export type ExitIntent = z.infer<typeof ExitIntentSchema>;

/* ─────────────── Ayuda por WhatsApp ───────────────
 * Banner «¿Necesitas ayuda?» dentro del formulario, para quien se traba
 * llenándolo: lleva a un chat de WhatsApp con un mensaje ya escrito. */
export const HelpBannerSchema = z.preprocess(asObject, z.object({
  enabled: z.boolean().catch(false).default(false),
  /** Reglas: sale apenas se cumpla UNA de las que estén encendidas. */
  rules: z.preprocess(asObject, z.object({
    /** Tocó «Finalizar pedido» y no se hizo el pedido (le falta un dato o el pedido falló). */
    failedSubmits: z.preprocess(asObject, z.object({
      enabled: z.boolean().catch(true).default(true),
      times: z.number().int().min(1).max(10).catch(2).default(2),
    })),
    /** Lleva este tiempo con el formulario abierto sin pedir. */
    timeOnForm: z.preprocess(asObject, z.object({
      enabled: z.boolean().catch(false).default(false),
      seconds: z.number().int().min(10).max(1800).catch(60).default(60),
    })),
  })),
  title: z.string().max(80).catch('¿Necesitas ayuda?').default('¿Necesitas ayuda?'),
  text: z.string().max(240).catch('').default('Escríbenos por WhatsApp y te ayudamos a realizar tu pedido.'),
  button: z.string().max(40).catch('Escribir por WhatsApp').default('Escribir por WhatsApp'),
  /** Número con código de país, solo dígitos (18095551234). Vacío = el de «Después del pedido». */
  phone: z.string().max(20).transform((v) => v.replace(/\D/g, '')).catch('').default(''),
  /** Mensaje ya escrito. Variables: {producto} {nombre} {telefono} {faltan}. */
  message: z.string().max(500).catch('Hola, necesito ayuda para hacer mi pedido de {producto}.')
    .default('Hola, necesito ayuda para hacer mi pedido de {producto}.'),
  colors: z.preprocess(asObject, z.object({
    bg: exitColor, title: exitColor, text: exitColor, buttonBg: exitColor, buttonText: exitColor,
  })),
}));
export type HelpBanner = z.infer<typeof HelpBannerSchema>;

/** Lo que manda el formulario: vio la oferta, la aceptó o contestó la encuesta. */
export const ExitEventRequestSchema = z.object({
  formId: z.string().max(64),
  sessionId: z.string().max(64),
  kind: z.enum(['OFFER_SHOWN', 'OFFER_ACCEPTED', 'SURVEY_SHOWN', 'SURVEY_ANSWER']),
  /** OFFER_ACCEPTED: el regalo que eligió. */
  gift: z.string().max(40).optional(),
  reason: z.string().max(80).optional(),
  comment: z.string().max(500).optional(),
  product: z.string().max(200).optional(),
});
export type ExitEventRequest = z.infer<typeof ExitEventRequestSchema>;

/**
 * Pedido abandonado: el formulario manda nombre y WhatsApp apenas el número
 * está completo, aunque el cliente no envíe el pedido.
 */
export const LeadRequestSchema = z.object({
  formId: z.string().max(64),
  /** La misma clave del pedido (idempotencyKey): si lo envía, el contacto queda como enviado. */
  sessionId: z.string().uuid(),
  phone: z.string().max(30),
  name: z.string().max(120).optional(),
  province: z.string().max(120).optional(),
  city: z.string().max(120).optional(),
  address: z.string().max(300).optional(),
  product: z.string().max(200).optional(),
  variantId: z.string().max(64).optional(),
  qty: z.number().int().min(1).max(50).optional(),
  totalCents: z.number().int().min(0).optional(),
  currency: z.string().max(8).optional(),
  /** Para el «Inicio de pago» del servidor: cookies de Meta, la página y el id del evento del píxel. */
  fbp: z.string().max(200).optional(),
  fbc: z.string().max(500).optional(),
  url: z.string().max(1000).optional(),
  checkoutEventId: z.string().max(80).optional(),
});
export type LeadRequest = z.infer<typeof LeadRequestSchema>;

export const ShopSettingsSchema = z.object({
  /** Página de gracias del TEMA. Nunca una URL fija en el código. */
  thankYouUrl: z.string().default('/pages/gracias'),
  redirectDelayMs: z.number().int().min(0).max(15000).default(3000),
  orderTag: z.string().default('COD'),
  gateway: z.string().default('Cash on Delivery (COD)'),
  currency: z.string().default('DOP'),
  freeShippingOverCents: z.number().int().nullable().default(null),
  /** Sin configurar = 0: nunca se cobra un envío que el comerciante no puso. */
  defaultShippingCents: z.number().int().default(0),
  /** Tarifa de envío por provincia (código DO-XX → centavos). Si falta, usa la default. */
  shippingByProvince: z.record(z.string(), z.number().int()).default({}),
  /** Recargo por pagar contra entrega (COD fee). 0 = sin recargo. */
  codFeeCents: z.number().int().min(0).default(0),
  codFeeLabel: z.string().default('Recargo contra entrega'),
  /** El cliente NUNCA ve el resumen del pedido. Solo el admin, en el panel. */
  showOrderSummaryToCustomer: z.boolean().default(false),
  /** Pantalla final + redirección (incluye WhatsApp). */
  confirmation: ConfirmationSchema.default({}),
  antifraud: AntifraudSettingsSchema.default({}),
  tracking: TrackingSettingsSchema.default({}),
  /** Tiendas conectadas desde Figui: dónde pone la app el botón en la tienda. */
  storefront: z.object({
    /** Botón fijo debajo de «Agregar al carrito» (o del precio). */
    autoPlace: z.boolean().default(true),
    /** Botón flotante abajo de la pantalla al bajar (solo donde hay un botón fijo). */
    floating: z.boolean().default(true),
    /** Botón «Comprar ahora» en el carrito (página y carrito lateral): cobra todo el carrito. */
    cartButton: z.boolean().default(true),
    /** Cuándo se quitó desde Figui (para no decir «activo» por las visitas de ese día). */
    removedAt: z.string().optional(),
  }).default({}),
  /** Antes de irse: oferta y encuesta al cerrar el formulario sin pedir. */
  exitIntent: ExitIntentSchema,
  /** Banner «¿Necesitas ayuda?» con enlace a WhatsApp. */
  helpBanner: HelpBannerSchema,
});
export type ShopSettings = z.infer<typeof ShopSettingsSchema>;

/* ─────────────── Ofertas y descuentos ─────────────── */
/* ─────────────── Días de la semana en que sale un extra ───────────────
 * Todos los días, solo algunos, o todos menos algunos. 0 = domingo … 6 = sábado.
 * El día es el de la TIENDA (su zona horaria), nunca el del celular del cliente. */
export const WeekdayRuleSchema = z.object({
  mode: z.enum(['all', 'only', 'except']).catch('all').default('all'),
  days: z.array(z.number().int().min(0).max(6)).max(7).catch([]).default([]),
}).catch({ mode: 'all', days: [] }).default({ mode: 'all', days: [] });
export type WeekdayRule = z.infer<typeof WeekdayRuleSchema>;

export const WEEKDAYS = [
  { day: 1, short: 'Lun', name: 'lunes' }, { day: 2, short: 'Mar', name: 'martes' },
  { day: 3, short: 'Mié', name: 'miércoles' }, { day: 4, short: 'Jue', name: 'jueves' },
  { day: 5, short: 'Vie', name: 'viernes' }, { day: 6, short: 'Sáb', name: 'sábado' },
  { day: 0, short: 'Dom', name: 'domingo' },
] as const;

/** ¿Sale este día? Sin días marcados cuenta como «todos los días». */
export function dayAllows(rule: Partial<WeekdayRule> | null | undefined, weekday: number): boolean {
  const mode = rule?.mode ?? 'all';
  const days = rule?.days ?? [];
  if (mode === 'all' || !days.length) return true;
  return mode === 'only' ? days.includes(weekday) : !days.includes(weekday);
}

const WEEKDAY_EN: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Día de la semana (0 = domingo) en la zona horaria de la tienda. */
export function weekdayIn(timeZone: string | null | undefined, at: Date = new Date()): number {
  try {
    const w = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: timeZone || 'America/Santo_Domingo' }).format(at);
    if (w in WEEKDAY_EN) return WEEKDAY_EN[w]!;
  } catch { /* zona horaria desconocida: abajo */ }
  return new Date(at.getTime() - 4 * 3600_000).getUTCDay(); // República Dominicana (UTC-4)
}

/**
 * ¿El extra se puede cobrar ahora? Además del día de hoy, vale el de hace
 * `graceMin` minutos: quien abrió el formulario el viernes a las 11:50 p. m.
 * y pide a las 12:05 a. m. del sábado recibe lo que vio y marcó.
 */
export function dayAllowsNow(rule: Partial<WeekdayRule> | null | undefined, timeZone: string | null | undefined, now: Date = new Date(), graceMin = 30): boolean {
  return dayAllows(rule, weekdayIn(timeZone, now)) || dayAllows(rule, weekdayIn(timeZone, new Date(now.getTime() - graceMin * 60_000)));
}

/* ─────────────── Provincias donde se ofrece ───────────────
 * Una oferta o un extra puede salir en todas las provincias, solo en algunas
 * o en todas menos algunas. La provincia es la que el cliente eligió a mano o
 * la del mapa (código ISO, p. ej. «DO-32» Santo Domingo). */
export const ProvinceRuleSchema = z.object({
  mode: z.enum(['all', 'only', 'except']).catch('all').default('all'),
  codes: z.array(z.string().max(12)).max(64).catch([]).default([]),
}).catch({ mode: 'all', codes: [] }).default({ mode: 'all', codes: [] });
export type ProvinceRule = z.infer<typeof ProvinceRuleSchema>;

/**
 * ¿Se ofrece en esta provincia? Sin provincia todavía (el cliente no la ha
 * puesto): las de «solo en…» no salen y las de «todas menos…» sí.
 */
export function provinceAllows(rule: Partial<ProvinceRule> | null | undefined, province: string | null | undefined): boolean {
  const mode = rule?.mode ?? 'all';
  const codes = rule?.codes ?? [];
  if (mode === 'all' || !codes.length) return true;
  const p = (province ?? '').trim().toUpperCase();
  if (mode === 'only') return !!p && codes.includes(p);
  return !p || !codes.includes(p);
}

export const OfferSchema = z.object({
  id: z.string(),
  type: z.enum(['QUANTITY', 'FREE_SHIPPING', 'PERCENTAGE']),
  minQty: z.number().int().min(1),
  /** Basis points: 1000 = 10 %. Enteros, nada de floats con dinero. */
  discountBps: z.number().int().min(0).max(10000).default(0),
  freeShipping: z.boolean().default(false),
  label: z.string(),
  /** Tarjeta: «2 unidades» / «Ideal para regalar». */
  title: z.string().default(''),
  subtitle: z.string().default(''),
  /** Cinta destacada, p. ej. «MÁS VENDIDO». Vacío = sin cinta. */
  badge: z.string().default(''),
  /** Foto de la tarjeta en el diseño «En fila con foto» (https). Vacía = la foto del producto, una por unidad. */
  image: z.string().max(1000).catch('').default(''),
  /** Precio fijo del paquete (en vez de %). Null = usa discountBps. */
  bundlePriceCents: z.number().int().min(0).nullable().default(null),
  /** Monto fijo que se descuenta al paquete (RD$ 200 menos). 0 = no. */
  discountCents: z.number().int().min(0).default(0),
  /** Productos en los que vale (gid://shopify/Product/…). Vacío = todos. */
  productIds: z.array(z.string()).default([]),
  /**
   * Cómo se ven las tarjetas de ESTE producto (lo eligen las ofertas del producto).
   * Sin valor = como en el diseño general (offerCard.layout).
   */
  layout: z.enum(['list', 'row', 'photo']).optional().catch(undefined),
  /** Esta tarjeta viene marcada al abrir el formulario. */
  preselected: z.boolean().default(false),
  /** Provincias donde sale esta oferta. */
  provinces: ProvinceRuleSchema,
  /**
   * Aspecto de esta tarjeta (como los extras). Colores vacíos = los del
   * diseño del formulario, así las ofertas de antes se ven igual.
   */
  style: z.object({
    border: z.enum(['solid', 'dashed', 'none']).catch('solid').default('solid'),
    borderColor: z.string().max(20).catch('').default(''),
    bg: z.string().max(20).catch('').default(''),
    /** Animación para llamar la atención (se detiene en la tarjeta elegida). */
    animation: z.enum(['none', 'march', 'shine', 'pulse', 'glow', 'shake']).catch('none').default('none'),
    animationSpeed: z.enum(['slow', 'normal', 'fast']).catch('normal').default('normal'),
    /** Color de la cinta (vacío = el degradado del diseño). */
    badgeColor: z.string().max(20).catch('').default(''),
    badgeSide: z.enum(['left', 'right']).catch('right').default('right'),
    /** Cuenta regresiva en la cinta, en minutos (0 = sin reloj). Por visitante; vuelve a empezar en cero. */
    badgeTimer: z.number().int().min(0).max(1440).catch(0).default(0),
  }).default({}),
});
export type Offer = z.infer<typeof OfferSchema>;

/* ─────────────── AOV: upsells, order bumps, downsells ───────────────
 * Un "Addon" es un producto EXTRA que se puede sumar al pedido:
 *   - ORDER_BUMP: casilla de un clic ("añade la garantía por RD$290").
 *   - UPSELL: se ofrece un producto mejor/complementario, con imagen y precio.
 *   - DOWNSELL: si rechaza el upsell, se le ofrece una alternativa más barata.
 * Todos apuntan a una variante REAL de Shopify; el precio lo pone el servidor. */
export const AddonSchema = z.object({
  id: z.string(),
  kind: z.enum(['ORDER_BUMP', 'UPSELL', 'DOWNSELL']),
  /** gid://shopify/ProductVariant/… — null = cargo extra sin producto (p. ej. «Envío express»). */
  variantId: z.string().nullable().default(null),
  title: z.string(),
  description: z.string().default(''),
  image: z.string().nullable().default(null),
  /** Precio con el que se muestra (informativo). El servidor recalcula. */
  priceCents: z.number().int(),
  compareAtCents: z.number().int().nullable().default(null),
  qty: z.number().int().min(1).default(1),
  /** Para downsell: id del upsell al que reemplaza si se rechaza. */
  replacesId: z.string().nullable().default(null),
  /** Se muestra solo si el carrito supera este umbral (0 = siempre). */
  minCartCents: z.number().int().default(0),
  /** Provincias donde sale este extra. */
  provinces: ProvinceRuleSchema,
  /** Días de la semana en que sale este extra (día de la tienda). */
  days: WeekdayRuleSchema,
  /** Productos en los que sale este extra (gid://shopify/Product/…). Vacío = todos. */
  productIds: z.array(z.string()).default([]),
  /** Aspecto de la tarjeta. El título admite **negritas** y {precio}. */
  style: z.object({
    border: z.enum(['dashed', 'solid', 'none']).default('dashed'),
    borderColor: z.string().default('#94b07f'),
    bg: z.string().default('#f7faf3'),
    /** Animación para llamar la atención (se detiene al marcarla). */
    animation: z.enum(['none', 'march', 'shine', 'pulse', 'glow', 'shake']).catch('none').default('none'),
    animationSpeed: z.enum(['slow', 'normal', 'fast']).catch('normal').default('normal'),
    /** Etiqueta que sobresale arriba de la tarjeta («🔥 Oferta flash»). Vacía = sin etiqueta. */
    badgeText: z.string().max(40).catch('').default(''),
    badgeColor: z.string().max(20).catch('#e11d48').default('#e11d48'),
    badgeSide: z.enum(['left', 'right']).catch('right').default('right'),
    /** Cuenta regresiva en la etiqueta, en minutos (0 = sin reloj). Es por visitante y vuelve a empezar al llegar a cero. */
    badgeTimer: z.number().int().min(0).max(1440).catch(0).default(0),
  }).default({}),
});
export type Addon = z.infer<typeof AddonSchema>;

/** Lo que el cliente aceptó, para enviarlo con el pedido. */
export const AcceptedAddonSchema = z.object({
  id: z.string(),
  variantId: z.string().nullable(),
  qty: z.number().int().min(1),
});
export type AcceptedAddon = z.infer<typeof AcceptedAddonSchema>;

/* ─────────────── Config que consume el widget ─────────────── */
export const WidgetConfigSchema = z.object({
  formId: z.string(),
  formVersionId: z.string(),
  fields: z.array(FieldSchema),
  tokens: ThemeTokensSchema,
  location: LocationConfigSchema,
  settings: ShopSettingsSchema,
  offers: z.array(OfferSchema).default([]),
  addons: z.array(AddonSchema).default([]),
  /** Cómo se muestra: el formulario en la página o un botón que lo abre en ventana. */
  displayMode: z.enum(['EMBEDDED', 'POPUP']).default('EMBEDDED'),
  product: z.object({
    variantId: z.string(),
    title: z.string(),
    unitPriceCents: z.number().int(),
    image: z.string().nullable(),
  }),
});
export type WidgetConfig = z.infer<typeof WidgetConfigSchema>;

/* ─────────────── Cotización ─────────────── */
/** Líneas del carrito de la tienda (formulario abierto desde el carrito). */
export const CartLineSchema = z.object({
  variantId: z.string(),
  qty: z.number().int().min(1).max(99),
});
export type CartLine = z.infer<typeof CartLineSchema>;

export const QuoteRequestSchema = z.object({
  formId: z.string(),
  variantId: z.string(),
  qty: z.number().int().min(1).max(50),
  province: z.string().nullable().optional(),
  discountCode: z.string().max(64).nullable().optional(),
  /** Regalo elegido en «Antes de irte» (su id): el servidor lo busca en los ajustes. */
  exitGift: z.string().max(40).optional(),
  /** IDs de addons aceptados (order bumps / upsells / downsells). */
  addonIds: z.array(z.string()).default([]),
  /** Si viene, se cobra TODO el carrito (variantId/qty se ignoran). */
  cart: z.array(CartLineSchema).min(1).max(50).optional(),
  /** Token del carrito de la tienda: el servidor lee ese carrito y cobra SU total. */
  cartToken: z.string().max(300).optional(),
  /** Total del carrito que vio el cliente (solo si el servidor no puede leerlo). */
  cartTotalCents: z.number().int().min(0).optional(),
});
export type QuoteRequest = z.infer<typeof QuoteRequestSchema>;

export const QuoteResponseSchema = z.object({
  subtotalCents: z.number().int(),
  discountCents: z.number().int(),
  shippingCents: z.number().int(),
  addonsCents: z.number().int().default(0),
  codFeeCents: z.number().int().default(0),
  totalCents: z.number().int(),
  currency: z.string(),
  appliedOffer: z.string().nullable(),
  appliedDiscount: z.object({
    code: z.string(),
    source: z.enum(['SHOPIFY', 'APP']),
    label: z.string(),
  }).nullable(),
  /** Regalo de «Antes de irte» que entró (validado por el servidor). */
  exitGift: z.object({
    id: z.string(),
    name: z.string(),
    type: z.enum(['PERCENT', 'FIXED', 'FREE_SHIPPING', 'PRODUCT', 'PERK']),
    /** Etiqueta extra para Shopify («Express»). */
    tag: z.string().optional(),
  }).nullable().optional(),
  /** Extras que el servidor sí cobra en esta cotización. Uno que mandó el
   *  formulario y no está aquí ya no se ofrece (p. ej. hoy no es su día). */
  addonIds: z.array(z.string()).optional(),
});
export type QuoteResponse = z.infer<typeof QuoteResponseSchema>;

/* ─────────────── Envío del formulario ─────────────── */
export const SubmitRequestSchema = z.object({
  formId: z.string(),
  formVersionId: z.string(),
  idempotencyKey: z.string().uuid(),
  variantId: z.string(),
  qty: z.number().int().min(1).max(50),
  discountCode: z.string().max(64).nullable().optional(),
  exitGift: z.string().max(40).optional(),
  /** Addons aceptados: se convierten en líneas extra del pedido. */
  acceptedAddons: z.array(AcceptedAddonSchema).default([]),
  /** Pedido desde el carrito: todas sus líneas (variantId/qty se ignoran). */
  cart: z.array(CartLineSchema).min(1).max(50).optional(),
  cartToken: z.string().max(300).optional(),
  cartTotalCents: z.number().int().min(0).optional(),
  /** Valores de los campos dinámicos, indexados por `key`. */
  fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  location: LocationSchema.nullable(),
  /** Solo para detectar manipulación. El servidor SIEMPRE recalcula. */
  clientTotals: z.object({ totalCents: z.number().int() }).nullable().optional(),
  /** Anti-bot: debe venir vacío. */
  hp: z.string().max(0).optional(),
  startedAt: z.number().int().optional(),
  /** Cuánto tardó en llenar (medido en el celular, sin depender de su reloj). */
  fillMs: z.number().int().min(0).optional(),
  /** Datos del navegador para que Meta reconozca la compra (cookies _fbp/_fbc y la página). */
  attribution: z.object({
    fbp: z.string().max(200).optional(),
    fbc: z.string().max(400).optional(),
    url: z.string().max(1000).optional(),
  }).optional(),
});
export type SubmitRequest = z.infer<typeof SubmitRequestSchema>;

export const SubmitResponseSchema = z.object({
  ok: z.literal(true),
  submissionId: z.string(),
  /** Texto de la pantalla final (editable desde el panel). */
  title: z.string(),
  message: z.string(),
  /** 'thankyou' | 'whatsapp' | 'none' */
  redirectTarget: z.enum(['thankyou', 'whatsapp', 'none']),
  /** Página de gracias del tema, ya resuelta. */
  redirectUrl: z.string(),
  /** Enlace de WhatsApp listo (api.whatsapp.com/send con número y mensaje), o null. */
  whatsappUrl: z.string().nullable(),
  redirectDelayMs: z.number().int(),
  /** Píxel de compra (client-side). El eventId se comparte con el CAPI para deduplicar. */
  purchasePixel: z.object({
    eventId: z.string(),
    valueCents: z.number().int(),
    currency: z.string(),
    metaPixelId: z.string().nullable(),
    /** Otros píxeles de Meta de la tienda (la compra del navegador también va a ellos). */
    extraMetaPixelIds: z.array(z.string()).optional(),
    tiktokPixelId: z.string().nullable(),
    eventName: z.string(),
    /**
     * Coincidencia avanzada del píxel: los mismos datos del cliente que van al
     * servidor (ph, fn, ln, ct, st, country, external_id, em), ya cifrados.
     */
    userData: z.record(z.string(), z.string()).optional(),
  }).nullable(),
});
export type SubmitResponse = z.infer<typeof SubmitResponseSchema>;

/* ─────────────── Geo ─────────────── */
export const ReverseGeocodeRequestSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export const ReverseGeocodeResponseSchema = z.object({
  formatted: z.string().nullable(),
  country: z.string().nullable(),
  province: z.string().nullable(),
  provinceCode: z.string().nullable(),
  city: z.string().nullable(),
  district: z.string().nullable(),
  street: z.string().nullable(),
  number: z.string().nullable(),
  postalCode: z.string().nullable(),
  confidence: z.number().min(0).max(1),
});
export type ReverseGeocodeResponse = z.infer<typeof ReverseGeocodeResponseSchema>;

export * from './icons';

export * from './metaMatch';
export * from './phone';
