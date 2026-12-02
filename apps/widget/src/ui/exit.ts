import type { ExitIntent, ExitGift, ExitColors, QuoteResponse } from '@cod/contracts';
import { money } from '@cod/pricing';

/**
 * «Antes de irte»: lo que ve el cliente si cierra el formulario sin pedir.
 *  1. «Elige un regalo»: escoge uno y vuelve al formulario con el regalo
 *     puesto (el servidor lo valida y lo cobra a RD$0). «Cambiar» lo reabre.
 *  2. Encuesta «¿Por qué no compraste?»: sale si cierra también la oferta.
 * Cada pantalla sale una sola vez por visita. La vista previa del panel usa
 * estas mismas funciones (lo que se ve allí es lo que ve el cliente).
 */

type Offer = ExitIntent['offer'];
type Survey = ExitIntent['survey'];
type Gift = ExitGift;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const safeImg = (u: string) => (/^(https:)?\/\//.test(u) ? u : '');

/** Colores propios de la pantalla como variables CSS (vacío = los del diseño). */
const VAR: Record<keyof ExitColors, string> = {
  badgeBg: '--cx-badge-bg', badgeText: '--cx-badge-text', title: '--cx-title', text: '--cx-text',
  accent: '--cx-accent', free: '--cx-free', buttonBg: '--cx-btn-bg', buttonText: '--cx-btn-text',
};
function colorStyle(c: ExitColors | undefined): string {
  if (!c) return '';
  const css = (Object.keys(VAR) as (keyof ExitColors)[])
    .filter((k) => /^#[0-9a-fA-F]{6}$/.test(c[k] ?? ''))
    .map((k) => `${VAR[k]}:${c[k]}`).join(';');
  return css ? ` style="${css}"` : '';
}

const svg = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
/** Iconos de los regalos (los mismos del panel). */
export const GIFT_ICONS: Record<Gift['icon'], string> = {
  gift: svg('<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/>'),
  percent: svg('<path d="M19 5 5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>'),
  truck: svg('<path d="M3 6h11v10H3zM14 9h4l3 3v4h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>'),
  bolt: svg('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>'),
  shield: svg('<path d="M12 3 4 6v6c0 5 3.4 8.3 8 9 4.6-.7 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>'),
  star: svg('<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>'),
  heart: svg('<path d="M12 20s-7-4.4-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.6-9 9-9 9z"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
};

/** Los regalos que se ofrecen (encendidos y con algo que dar). */
export function giftsOn(o: Offer): Gift[] {
  return o.gifts.filter((g) => g.enabled && (g.type === 'PERCENT' ? g.valueBps > 0 : g.type === 'FIXED' ? g.valueCents > 0 : g.type === 'PRODUCT' ? !!g.variantId : true));
}

/** Cuánto «vale» el regalo con el pedido de ahora (null = no se sabe / no mostrar). */
export function giftWorth(g: Gift, q: { subtotalCents: number; discountCents: number; shippingCents: number } | null): number | null {
  if (g.type === 'PERCENT') return q ? Math.round(Math.max(0, q.subtotalCents - q.discountCents) * g.valueBps / 10000) || null : null;
  if (g.type === 'FIXED') return g.valueCents || null;
  if (g.type === 'FREE_SHIPPING') return q && q.shippingCents > 0 ? q.shippingCents : (g.worthCents || null);
  return g.worthCents || null;
}

export interface GiftView {
  currency: string;
  /** Regalo marcado al abrir (al tocar «Cambiar», el que ya tenía). */
  selected?: string | null;
  /** Cotización de ahora (para «Valor RD$X» del descuento y del envío). */
  quote?: { subtotalCents: number; discountCents: number; shippingCents: number } | null;
  /** Al volver con «Cambiar»: el botón de abajo dice «Volver». */
  changing?: boolean;
}

const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const RADIO = '<span class="cod-gift-radio" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>';

/** Pantalla 1: «Elige un regalo». */
export function renderExitGifts(el: HTMLElement, o: Offer, view: GiftView, on: { choose: (g: Gift) => void; decline: () => void }): { setQuote: (q: GiftView['quote']) => void } {
  const gifts = giftsOn(o);
  let sel: string | null = gifts.find((g) => g.id === view.selected)?.id ?? gifts[0]?.id ?? null;
  /** Texto del botón; «{regalo}» se cambia por el nombre del regalo marcado. */
  const ctaText = () => (o.button || 'Quiero mi regalo').replace(/\{regalo\}/gi, gifts.find((g) => g.id === sel)?.name ?? '').trim();
  el.innerHTML = `
    <div class="cod-exit cod-exit-offer" role="dialog" aria-label="${esc(o.title)}"${colorStyle(o.colors)}>
      ${o.badge ? `<span class="cod-exit-badge">${esc(o.badge)}</span>` : ''}
      <span class="cod-gift-hero" aria-hidden="true">${GIFT_ICONS.gift}</span>
      <h3 class="cod-exit-title">${esc(o.title)}</h3>
      ${o.text ? `<p class="cod-exit-text">${esc(o.text)}</p>` : ''}
      <div class="cod-gifts" role="radiogroup" aria-label="${esc(o.text || 'Elige un regalo')}">
        ${gifts.map((g) => {
          const img = safeImg(g.image);
          return `<button type="button" class="cod-gift" role="radio" aria-checked="${g.id === sel}" data-id="${esc(g.id)}">
            <span class="cod-gift-ico">${img ? `<img src="${esc(img)}" alt="" loading="eager">` : GIFT_ICONS[g.icon] ?? GIFT_ICONS.gift}</span>
            <span class="cod-gift-txt"><b>${esc(g.name)}</b><small><span class="cod-gift-worth"></span><em>GRATIS</em></small></span>
            ${RADIO}
          </button>`;
        }).join('')}
      </div>
      <button type="button" class="cod-exit-cta">${esc(ctaText())}</button>
      <button type="button" class="cod-exit-no">${esc(view.changing ? 'Volver' : (o.decline || 'No, gracias'))}</button>
    </div>`;
  const cards = [...el.querySelectorAll<HTMLButtonElement>('.cod-gift')];
  cards.forEach((b) => b.addEventListener('click', () => {
    sel = b.dataset.id ?? null;
    cards.forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    el.querySelector('.cod-exit-cta')!.textContent = ctaText();
  }));
  el.querySelector('.cod-exit-cta')!.addEventListener('click', () => {
    const g = gifts.find((x) => x.id === sel);
    if (g) on.choose(g);
  });
  el.querySelector('.cod-exit-no')!.addEventListener('click', on.decline);
  const setQuote = (q: GiftView['quote']) => {
    cards.forEach((b, i) => {
      const w = giftWorth(gifts[i]!, q ?? null);
      const span = b.querySelector<HTMLElement>('.cod-gift-worth')!;
      span.textContent = w ? `Valor ${money(w, view.currency).replace(/\.00$/, '')}` : '';
      span.hidden = !w;
    });
  };
  setQuote(view.quote ?? null);
  return { setQuote };
}

/** Pantalla 2: «¿Por qué no compraste?». */
export function renderExitSurvey(el: HTMLElement, s: Survey, on: { send: (reason: string, comment: string) => void; close: () => void }): void {
  el.innerHTML = `
    <div class="cod-exit cod-exit-survey" role="dialog" aria-label="${esc(s.title)}"${colorStyle(s.colors)}>
      <h3 class="cod-exit-title">${esc(s.title)}</h3>
      ${s.text ? `<p class="cod-exit-text">${esc(s.text)}</p>` : ''}
      <div class="cod-exit-opts" role="radiogroup">
        ${s.options.map((opt, i) => `<button type="button" class="cod-exit-opt" role="radio" aria-checked="false" data-i="${i}"><span class="cod-exit-dot"></span><span>${esc(opt)}</span></button>`).join('')}
      </div>
      ${s.allowComment ? `<textarea class="cod-exit-comment" rows="2" maxlength="500" placeholder="${esc(s.commentPlaceholder)}"></textarea>
      <button type="button" class="cod-exit-cta cod-exit-send" disabled>${esc(s.button || 'Enviar')}</button>` : ''}
      <button type="button" class="cod-exit-no">Cerrar</button>
    </div>`;
  let reason = '';
  const comment = el.querySelector<HTMLTextAreaElement>('.cod-exit-comment');
  const sendBtn = el.querySelector<HTMLButtonElement>('.cod-exit-send');
  const refresh = () => { if (sendBtn) sendBtn.disabled = !reason && !(comment?.value.trim()); };
  el.querySelectorAll<HTMLButtonElement>('.cod-exit-opt').forEach((b) => b.addEventListener('click', () => {
    el.querySelectorAll('.cod-exit-opt').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    reason = s.options[Number(b.dataset.i)] ?? '';
    // Sin comentario: un toque basta para contestar.
    if (!s.allowComment) { on.send(reason, ''); return; }
    refresh();
  }));
  comment?.addEventListener('input', refresh);
  sendBtn?.addEventListener('click', () => on.send(reason, comment?.value.trim() ?? ''));
  el.querySelector('.cod-exit-no')!.addEventListener('click', on.close);
}

/** Gracias, después de contestar. */
export function renderExitThanks(el: HTMLElement, s: Survey): void {
  el.innerHTML = `<div class="cod-exit cod-exit-thanks" role="status"${colorStyle(s.colors)}><span class="cod-exit-ok">${CHECK_SVG}</span><p class="cod-exit-title">${esc(s.thanks)}</p></div>`;
}

/* ── En la tienda: qué pantalla toca y una sola vez por visita ── */

export interface ExitHooks {
  formId: string;
  sessionId: string;
  product: string;
  currency: string;
  productImage: string | null;
  /** Ya pidió o está enviando: no se le muestra nada. */
  busy: () => boolean;
  /** Cotización de ahora (para «Valor RD$X»). */
  quote: () => Promise<QuoteResponse | null>;
  /** Regalo que ya tiene puesto (null = ninguno). */
  current: () => string | null;
  /** Pone el regalo en el formulario. */
  accept: (g: ExitGift) => void;
  track: (kind: 'OFFER_SHOWN' | 'OFFER_ACCEPTED' | 'SURVEY_SHOWN' | 'SURVEY_ANSWER', extra?: { reason?: string; comment?: string; gift?: string }) => void;
}

/** El botón «Cambiar» del aviso del regalo avisa con este evento. */
export const GIFT_CHANGE_EVENT = 'cod-exit-change';

const memory = new Set<string>();
function seen(kind: string): boolean {
  if (memory.has(kind)) return true;
  try { return sessionStorage.getItem(`cod-exit:${kind}`) === '1'; } catch { return false; }
}
function markSeen(kind: string): void {
  memory.add(kind);
  try { sessionStorage.setItem(`cod-exit:${kind}`, '1'); } catch { /* sin almacenamiento: queda en memoria */ }
}

function offerOn(o: Offer): boolean {
  return o.enabled && giftsOn(o).length > 0;
}

/**
 * Controla las pantallas dentro de la ventana del formulario. `intercept()` se
 * llama en cada intento de cerrar (X, tocar fuera, Escape, «Atrás»): devuelve
 * true si mostró una pantalla (la ventana sigue abierta) o false si ya toca cerrar.
 */
export function createExitFlow(opts: {
  cfg: ExitIntent;
  layer: HTMLElement;
  formRoot: HTMLElement;
  hooks: () => ExitHooks | undefined;
  close: () => void;
}): { intercept: () => boolean; showing: () => boolean } {
  const { cfg, layer, formRoot } = opts;
  let current: 'offer' | 'change' | 'survey' | 'thanks' | null = null;

  const hide = () => {
    current = null;
    layer.hidden = true;
    layer.innerHTML = '';
    formRoot.style.display = '';
  };
  const show = () => {
    formRoot.style.display = 'none';
    layer.hidden = false;
    layer.scrollIntoView?.({ block: 'start' });
    (layer.closest('.cod-modal-body') as HTMLElement | null)?.scrollTo?.({ top: 0 });
  };
  const surveyNext = () => cfg.survey.enabled && !seen('survey');

  const showSurvey = (h: ExitHooks) => {
    current = 'survey';
    markSeen('survey');
    h.track('SURVEY_SHOWN');
    renderExitSurvey(layer, cfg.survey, {
      send: (reason, comment) => {
        h.track('SURVEY_ANSWER', { reason, comment });
        current = 'thanks';
        renderExitThanks(layer, cfg.survey);
        window.setTimeout(opts.close, 1400);
      },
      close: opts.close,
    });
    show();
  };

  /** La pantalla de regalos: al cerrar el formulario o al tocar «Cambiar». */
  const showGifts = (h: ExitHooks, changing: boolean) => {
    current = changing ? 'change' : 'offer';
    if (!changing) { markSeen('offer'); h.track('OFFER_SHOWN'); }
    const view = renderExitGifts(layer, cfg.offer, { currency: h.currency, selected: h.current(), changing }, {
      choose: (g) => {
        h.track('OFFER_ACCEPTED', { gift: g.id });
        h.accept(g);
        hide();
      },
      decline: () => {
        if (changing) { hide(); return; }
        if (surveyNext()) showSurvey(h); else opts.close();
      },
    });
    show();
    h.quote().then((q) => { if (current === 'offer' || current === 'change') view.setQuote(q); }).catch(() => undefined);
  };

  formRoot.addEventListener(GIFT_CHANGE_EVENT, () => {
    const h = opts.hooks();
    if (h && !current && offerOn(cfg.offer)) showGifts(h, true);
  });

  return {
    showing: () => current !== null,
    intercept: () => {
      const h = opts.hooks();
      if (!h) return false;
      // Cerró mientras cambiaba de regalo: vuelve al formulario con el que tenía.
      if (current === 'change') { hide(); return true; }
      if (current === 'offer') {
        // Cerró los regalos: la encuesta, si está encendida.
        if (surveyNext()) { showSurvey(h); return true; }
        return false;
      }
      if (current) return false;
      if (h.busy()) return false;
      if (!h.current() && offerOn(cfg.offer) && !seen('offer')) { showGifts(h, false); return true; }
      if (surveyNext()) { showSurvey(h); return true; }
      return false;
    },
  };
}
