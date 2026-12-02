import type { ExitIntent, QuoteResponse } from '@cod/contracts';
import { money } from '@cod/pricing';

/**
 * «Antes de irte»: lo que ve el cliente si cierra el formulario sin pedir.
 *  1. Oferta: «Comprar con descuento» lo devuelve al formulario con el
 *     descuento ya puesto (lo calcula el servidor).
 *  2. Encuesta «¿Por qué no compraste?»: sale si cierra también la oferta.
 * Cada pantalla sale una sola vez por visita. La vista previa del panel usa
 * estas mismas funciones (lo que se ve allí es lo que ve el cliente).
 */

type Offer = ExitIntent['offer'];
type Survey = ExitIntent['survey'];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const safeImg = (u: string) => (/^(https:)?\/\//.test(u) ? u : '');

/** «10%», «RD$200» o «Envío gratis»: lo grande de la tarjeta. */
export function exitDiscountText(o: Offer, currency: string): { big: string; small: string } {
  if (o.kind === 'FREE_SHIPPING') return { big: 'Envío', small: 'GRATIS' };
  if (o.kind === 'FIXED') return { big: money(o.valueCents, currency).replace(/\.00$/, ''), small: 'DE DESCUENTO' };
  return { big: `${Math.round(o.valueBps / 100)}%`, small: 'DE DESCUENTO' };
}

export interface OfferView {
  currency: string;
  /** Imagen del producto (si la oferta no tiene la suya). */
  productImage?: string | null;
  /** Total sin y con la oferta (null mientras se calcula o si no cambia). */
  before?: number | null;
  after?: number | null;
}

const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

/** Pantalla 1: la oferta. */
export function renderExitOffer(el: HTMLElement, o: Offer, view: OfferView, on: { accept: () => void; decline: () => void }): { setPrices: (before: number | null, after: number | null) => void } {
  const d = exitDiscountText(o, view.currency);
  const img = safeImg(o.image) || safeImg(view.productImage ?? '');
  el.innerHTML = `
    <div class="cod-exit cod-exit-offer" role="dialog" aria-label="${esc(o.title)}">
      ${o.badge ? `<span class="cod-exit-badge">${esc(o.badge)}</span>` : ''}
      <div class="cod-exit-hero">
        ${img
          ? `<span class="cod-exit-art"><img class="cod-exit-img" src="${esc(img)}" alt="" loading="eager"><span class="cod-exit-ticket"><b>${esc(d.big)}</b><small>${esc(d.small)}</small></span></span>`
          : `<span class="cod-exit-ticket cod-exit-solo"><b>${esc(d.big)}</b><small>${esc(d.small)}</small></span>`}
      </div>
      <h3 class="cod-exit-title">${esc(o.title)}</h3>
      ${o.text ? `<p class="cod-exit-text">${esc(o.text)}</p>` : ''}
      <div class="cod-exit-prices" hidden><s></s><b></b></div>
      <button type="button" class="cod-exit-cta">${esc(o.button || 'Comprar con descuento')}</button>
      <button type="button" class="cod-exit-no">${esc(o.decline || 'No, gracias')}</button>
    </div>`;
  el.querySelector('.cod-exit-cta')!.addEventListener('click', on.accept);
  el.querySelector('.cod-exit-no')!.addEventListener('click', on.decline);
  const prices = el.querySelector<HTMLElement>('.cod-exit-prices')!;
  const setPrices = (before: number | null, after: number | null) => {
    if (before == null || after == null || after >= before) { prices.hidden = true; return; }
    prices.querySelector('s')!.textContent = money(before, view.currency);
    prices.querySelector('b')!.textContent = money(after, view.currency);
    prices.hidden = false;
  };
  setPrices(view.before ?? null, view.after ?? null);
  return { setPrices };
}

/** Pantalla 2: «¿Por qué no compraste?». */
export function renderExitSurvey(el: HTMLElement, s: Survey, on: { send: (reason: string, comment: string) => void; close: () => void }): void {
  el.innerHTML = `
    <div class="cod-exit cod-exit-survey" role="dialog" aria-label="${esc(s.title)}">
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
  el.innerHTML = `<div class="cod-exit cod-exit-thanks" role="status"><span class="cod-exit-ok">${CHECK_SVG}</span><p class="cod-exit-title">${esc(s.thanks)}</p></div>`;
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
  /** Totales sin y con la oferta (para «antes / ahora»). */
  prices: () => Promise<{ before: QuoteResponse | null; after: QuoteResponse | null }>;
  /** Aplica la oferta al formulario. */
  accept: () => void;
  track: (kind: 'OFFER_SHOWN' | 'OFFER_ACCEPTED' | 'SURVEY_SHOWN' | 'SURVEY_ANSWER', extra?: { reason?: string; comment?: string }) => void;
}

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
  return o.enabled && (o.kind === 'FREE_SHIPPING' || (o.kind === 'FIXED' ? o.valueCents > 0 : o.valueBps > 0));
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
  let current: 'offer' | 'survey' | 'thanks' | null = null;
  let accepted = false;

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

  const showOffer = (h: ExitHooks) => {
    current = 'offer';
    markSeen('offer');
    h.track('OFFER_SHOWN');
    const view = renderExitOffer(layer, cfg.offer, { currency: h.currency, productImage: h.productImage }, {
      accept: () => {
        accepted = true;
        h.track('OFFER_ACCEPTED');
        h.accept();
        hide();
      },
      decline: () => { if (surveyNext()) showSurvey(h); else opts.close(); },
    });
    show();
    h.prices().then(({ before, after }) => {
      if (current === 'offer') view.setPrices(before?.totalCents ?? null, after?.totalCents ?? null);
    }).catch(() => undefined);
  };

  return {
    showing: () => current !== null,
    intercept: () => {
      const h = opts.hooks();
      if (!h) return false;
      if (current === 'offer') {
        // Cerró la oferta: la encuesta, si está encendida.
        if (surveyNext()) { showSurvey(h); return true; }
        return false;
      }
      if (current) return false;
      if (h.busy()) return false;
      if (!accepted && offerOn(cfg.offer) && !seen('offer')) { showOffer(h); return true; }
      if (surveyNext()) { showSurvey(h); return true; }
      return false;
    },
  };
}
