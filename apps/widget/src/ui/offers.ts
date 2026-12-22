import type { Offer, WidgetConfig } from '@cod/contracts';
import { provinceAllows } from '../core/province';
import { money } from '@cod/pricing';
import type { FormState } from '../index';
import { ANIMATION_SPEEDS } from './animations';
import { marchSvg } from './cardAnimations';

/**
 * Tarjetas de cantidad: «1 unidad · RD$1,799» / «2 unidades · RD$2,950 (tachado
 * RD$3,598) · Ahorras 18 % · MÁS VENDIDO». El precio que se ve es una estimación
 * con el precio del producto; el que se cobra lo recalcula SIEMPRE el servidor.
 */
export function renderOffers(host: HTMLElement, config: WidgetConfig, state: FormState, onChange: () => void): void {
  // Solo las que se ofrecen en la provincia del cliente.
  const list = [...config.offers].filter((o) => provinceAllows(o.provinces, state.province())).sort((a, b) => a.minQty - b.minQty);
  if (!list.some((o) => o.minQty > 1)) {
    // La oferta elegida dejó de valer en esta provincia: vuelve a 1 unidad.
    if (state.qty > 1 && !state.qtyFromPage) state.qty = 1;
    // Al abrir no había tarjetas (p. ej. ofertas solo para algunas provincias):
    // la «marcada de inicio» ya no se aplica. Si no, al elegir la provincia la
    // cantidad saltaba sola a la oferta marcada sin que el cliente la tocara.
    state.preselectDone = true;
    return;
  }
  // Las tarjetas salen también cuando la página tiene su propia caja de ofertas
  // («hermanas»): empiezan con la que el cliente marcó en la página y desde el
  // formulario la puede cambiar. No salen si el comerciante las ocultó ni en el
  // pedido desde el carrito (son de un solo producto).
  if (state.cart || config.tokens.offerCard.showInForm === false) return;

  // Precio de la variante elegida (sigue la talla/color que el cliente marque en la página).
  const unit = state.unitPriceCents;
  const cur = config.settings.currency;
  const style = config.tokens.offerCard;

  // La de 1 unidad: si el comerciante la configuró, se usa; si no, una básica.
  const base: Offer = list.find((o) => o.minQty === 1) ?? {
    id: 'base', type: 'QUANTITY', minQty: 1, discountBps: 0, freeShipping: false, label: '1 unidad',
    title: '', subtitle: '', badge: '', image: '', bundlePriceCents: null, discountCents: 0, productIds: [], preselected: false,
    provinces: { mode: 'all', codes: [] },
    style: { border: 'solid', borderColor: '', bg: '', animation: 'none', animationSpeed: 'normal', badgeColor: '', badgeSide: 'right', badgeTimer: 0 },
  };
  const cards = [base, ...list.filter((o) => o.minQty > 1)];

  // La tarjeta elegida ya no sale (otra provincia): vuelve a 1 unidad. Nunca a
  // la «marcada de inicio»: el cliente ya la había cambiado por otra, y volver a
  // ella le subía la cantidad sin que la eligiera.
  if (!state.qtyFromPage && !cards.some((o) => o.minQty === state.qty)) {
    state.qty = 1;
  }
  const pre = cards.find((o) => o.preselected);
  // La cantidad elegida en la página manda sobre la tarjeta marcada de inicio.
  // La marcada de inicio solo al abrir: si aparece después (p. ej. al elegir la
  // provincia), no le cambia la cantidad al cliente sin que la toque.
  if (pre && state.qty === 1 && !state.qtyFromPage && !state.preselectDone) state.qty = pre.minQty;
  state.preselectDone = true;

  const wrap = document.createElement('div');
  // En fila: todas en una sola línea (más de 4 se deslizan de lado, sin bajar a otra línea).
  // «Con foto»: también en fila, con la foto del producto en cada tarjeta.
  // El diseño de las tarjetas de ESTE producto (si sus ofertas lo eligieron); si no, el general.
  const layout = cards.find((o) => o.layout)?.layout ?? style.layout;
  const photo = layout === 'photo';
  const row = layout === 'row' || photo;
  const maxCols = photo ? 3 : 4;
  wrap.className = `cod-offers${row ? ` cod-offers-row${photo ? ' cod-offers-photo' : ''}${cards.length > maxCols ? ' cod-offers-scroll' : ''}` : ''}`;
  if (row) wrap.style.setProperty('--cod-offer-cols', String(Math.min(cards.length, maxCols)));
  const img = safeImage(config.product.image);
  wrap.setAttribute('role', 'radiogroup');
  wrap.setAttribute('aria-label', 'Cantidad');

  wrap.innerHTML = cards.map((o) => {
    const full = unit * o.minQty;
    const price = o.bundlePriceCents != null
      ? o.bundlePriceCents
      : o.discountCents > 0
        ? Math.max(0, full - o.discountCents)
        : Math.round(full * (1 - o.discountBps / 10000));
    const save = full > 0 && price < full ? Math.round((1 - price / full) * 100) : 0;
    // Texto del ahorro que puso la tienda; si no puso, el de siempre. Se escribe con
    // un ejemplo («Te sale un 18% más barato»): el «18%» se cambia en cada tarjeta por
    // su ahorro real (y «RD$300» por el monto). También vale {porcentaje} y {monto}.
    const saveSays = (fallback: string, amount: string) => {
      const t = (style.saveText ?? '').trim();
      if (!t) return esc(fallback);
      return esc(t)
        .replace(/\{porcentaje\}|\d+(?:[.,]\d+)?\s?%/gi, `${save}%`)
        .replace(/\{monto\}|RD\$\s?\d[\d,.]*/gi, esc(amount));
    };
    const title = o.title || (o.minQty === 1 ? '1 unidad' : `${o.minQty} unidades`);
    const st = o.style;
    const anim = st?.animation && st.animation !== 'none' ? ` cod-card cod-card-anim-${st.animation}` : '';
    const ribbon = !!(o.badge || st?.badgeTimer);
    const ribbonHtml = ribbon ? `<span class="cod-offer-ribbon${st?.badgeSide === 'left' ? ' cod-offer-ribbon-left' : ''}"${st?.badgeColor ? ` style="background:${cssColor(st.badgeColor)}"` : ''}>${o.badge ? `<span>${esc(o.badge)}</span>` : ''}${st?.badgeTimer ? `<span class="cod-offer-clock">${o.badge ? '' : 'Termina en '}<b data-timer="${st.badgeTimer}" data-key="${esc(o.id)}"></b></span>` : ''}</span>` : '';
    if (photo) {
      // Con foto: la foto (una por unidad, hasta 3), «2 UNIDADES», el precio y
      // debajo el ahorro en dinero (o la descripción corta de la oferta).
      // La foto que la tienda eligió para esta tarjeta (una sola); si no, la del
      // producto repetida una vez por unidad (hasta 3).
      const own = safeImage(o.image);
      const n = own ? 1 : Math.min(Math.max(o.minQty, 1), 3);
      const src = own || img;
      const pics = src ? `<span class="cod-offer-img cod-offer-img-${n}${own ? ' cod-offer-img-own' : ''}" aria-hidden="true">${Array.from({ length: n }, () => `<img src="${esc(src)}" alt="" loading="lazy" decoding="async">`).join('')}</span>` : '';
      // Sin el espacio de «RD$ 2,950»: en la tarjeta chica cabe en una línea.
      const tight = (c: number) => money(c, cur).replace(/\s+/g, '');
      const line = style.showSave && save > 0 ? `<span class="cod-offer-sv">${saveSays(`Ahorras ${tight(full - price)}`, tight(full - price))}</span>`
        : o.subtitle ? `<span class="cod-offer-sub">${esc(o.subtitle)}</span>`
          : o.freeShipping ? '<span class="cod-offer-sv">Envío gratis</span>' : '';
      // Las rayas que caminan no van con este diseño (parecían un borde roto):
      // esa tarjeta late suave en su lugar (el brillo alrededor se confundía con la elegida).
      const phAnim = st?.animation === 'march' || st?.animation === 'glow' ? ' cod-card cod-card-anim-pulse' : anim;
      // El visto va fuera del botón: así ninguna animación (el brillo recorta los lados) lo corta.
      return `
    <span class="cod-offer-cell">
    <button type="button" class="cod-offer cod-offer-ph${ribbon ? ' cod-offer-has-badge' : ''}${phAnim}" role="radio"
      aria-checked="${o.minQty === state.qty}" data-qty="${o.minQty}" data-offer="${esc(o.id)}" style="${cardVars(o)}">
      ${ribbonHtml}
      <span class="cod-offer-body">
        <span class="cod-offer-row">
          ${pics}
          <span class="cod-offer-info">
            <b class="cod-offer-q">${esc(title)}</b>
            ${unit > 0 ? `<b class="cod-offer-p">${tight(price)}</b>` : ''}
            ${line}
          </span>
        </span>
      </span>
    </button>
    <span class="cod-offer-tick" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M4 8.4 6.8 11 12 5.4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
    </span>`;
    }
    if (row) {
      // En fila: sin el círculo de selección (la marca el contorno), y el ahorro
      // como un «-10 %» pequeño al lado del precio tachado: una línea menos.
      const was = (style.showCompare && save > 0) || (style.showSave && save > 0)
        ? `<span class="cod-offer-was">${style.showCompare && save > 0 ? `<s>${money(full, cur)}</s>` : ''}${style.showSave && save > 0 ? `<i>${saveSays(`-${save}%`, money(full - price, cur))}</i>` : ''}</span>` : '';
      return `
    <button type="button" class="cod-offer${ribbon ? ' cod-offer-has-badge' : ''}${anim}" role="radio"
      aria-checked="${o.minQty === state.qty}" data-qty="${o.minQty}" data-offer="${esc(o.id)}" style="${cardVars(o)}">
      ${st?.animation === 'march' ? marchSvg('cod-card') : ''}
      ${ribbonHtml}
      <b class="cod-offer-q">${esc(title)}</b>
      ${unit > 0 ? `<b class="cod-offer-p">${money(price, cur)}</b>` : ''}
      ${unit > 0 ? was : ''}
      ${o.freeShipping ? '<span class="cod-offer-ship">Envío gratis</span>' : ''}
    </button>`;
    }
    return `
    <button type="button" class="cod-offer${ribbon ? ' cod-offer-has-badge' : ''}${anim}" role="radio"
      aria-checked="${o.minQty === state.qty}" data-qty="${o.minQty}" data-offer="${esc(o.id)}" style="${cardVars(o)}">
      ${st?.animation === 'march' ? marchSvg('cod-card') : ''}
      ${ribbonHtml}
      <span class="cod-offer-dot"></span>
      <span class="cod-offer-text">
        <b>${esc(title)}</b>
        ${o.subtitle ? `<small>${esc(o.subtitle)}</small>` : ''}
        ${style.showSave && save > 0 ? `<span class="cod-offer-save">${saveSays(`Ahorras ${save}%`, money(full - price, cur))}</span>` : ''}
        ${o.freeShipping ? '<span class="cod-offer-save">Envío gratis</span>' : ''}
      </span>
      ${unit > 0 ? `<span class="cod-offer-price">
        <b>${money(price, cur)}</b>
        ${style.showCompare && save > 0 ? `<s>${money(full, cur)}</s>` : ''}
      </span>` : ''}
    </button>`;
  }).join('');

  wrap.querySelectorAll<HTMLButtonElement>('.cod-offer').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.qty = Number(btn.dataset.qty) || 1;
      // Ya la eligió en el formulario: la de la página deja de mandar aquí.
      state.qtyFromPage = false;
      wrap.querySelectorAll('.cod-offer').forEach((b) => b.setAttribute('aria-checked', String(b === btn)));
      onChange();
    });
  });

  host.appendChild(wrap);
  // Las rayas que caminan siguen la esquina redondeada de la tarjeta.
  wrap.querySelectorAll<HTMLElement>('.cod-card-anim-march').forEach((el) => requestAnimationFrame(() => {
    const r = Math.max(0, (parseFloat(getComputedStyle(el).borderTopLeftRadius) || 12) - 1);
    el.querySelector('.cod-card-march rect')?.setAttribute('rx', String(r));
    el.querySelector('.cod-card-march rect')?.setAttribute('ry', String(r));
  }));
  wrap.querySelectorAll<HTMLElement>('[data-timer]').forEach((b) => countdown(b, Number(b.dataset.timer) || 0, `cod-offer-${b.dataset.key}`));
}

/** Foto del producto: solo https (o una imagen incrustada de la vista previa). */
function safeImage(v: string | null | undefined): string {
  const s = (v ?? '').trim();
  return /^https:\/\//i.test(s) || /^data:image\/(png|jpe?g|webp|svg\+xml);/i.test(s) ? s : '';
}

/** Solo colores simples (#hex, rgb(), nombres): nada que rompa el atributo style. */
function cssColor(v: string): string {
  const c = v.trim();
  return /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]{3,20})$/i.test(c) ? c : '';
}

/** Borde, fondo y animación que eligió la tienda para esta tarjeta (vacío = los del diseño). */
function cardVars(o: Offer): string {
  const st = o.style;
  if (!st) return '';
  const out: string[] = [];
  const border = cssColor(st.borderColor);
  const bg = cssColor(st.bg);
  if (st.border === 'none') out.push('--offer-border:transparent');
  else {
    if (border) out.push(`--offer-border:${border}`);
    if (st.border === 'dashed') out.push('--offer-border-style:dashed');
  }
  if (bg) out.push(`--offer-bg:${bg}`);
  out.push(`--card-color:${border || 'var(--cod-offer-accent)'}`);
  out.push(`--anim-speed:${ANIMATION_SPEEDS[st.animationSpeed ?? 'normal']}`);
  return out.join(';');
}

/** Cuenta regresiva de la cinta: por visitante (se recuerda en el navegador) y vuelve a empezar en cero. */
function countdown(out: HTMLElement, mins: number, key: string): void {
  if (!mins) return;
  const total = mins * 60;
  let start = Date.now();
  try { const v = Number(localStorage.getItem(key)); if (v > 0 && v <= Date.now()) start = v; else localStorage.setItem(key, String(start)); } catch { /* sin almacenamiento: dura esta visita */ }
  const p = (n: number) => String(n).padStart(2, '0');
  const tick = () => {
    let left = total - Math.floor((Date.now() - start) / 1000);
    if (left <= 0) { start = Date.now(); try { localStorage.setItem(key, String(start)); } catch { /* nada */ } left = total; }
    const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), s = left % 60;
    out.textContent = h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
  };
  tick();
  const t = window.setInterval(() => { if (!out.isConnected) { window.clearInterval(t); return; } tick(); }, 1000);
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
