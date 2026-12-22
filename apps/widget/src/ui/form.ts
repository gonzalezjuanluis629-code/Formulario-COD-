import type { WidgetConfig, Field } from '@cod/contracts';
import { buttonIconSvg } from '@cod/contracts/dist/icons';

/** Icono y color/alineación/tamaño del texto (títulos, párrafos y títulos de campos). */
function lookOf(f: Field): { icon: string; style: string; cls: string } {
  const l = f.look ?? { icon: '', color: '', align: 'left', size: 'md' };
  const color = /^#[0-9a-f]{3,8}$/i.test(l.color) ? l.color : '';
  return {
    icon: l.icon ? `<span class="cod-tico">${buttonIconSvg(l.icon, 'cod-tico-svg')}</span>` : '',
    style: [color ? `color:${color}` : '', l.align && l.align !== 'left' ? `text-align:${l.align};justify-content:${l.align === 'center' ? 'center' : 'flex-end'}` : ''].filter(Boolean).join(';'),
    cls: l.size && l.size !== 'md' ? ` cod-t-${l.size}` : '',
  };
}
import type { FormState } from '../index';
import { validateField } from '../core/validate';
import { mountLocation } from './location';
import { renderOffers } from './offers';
import { provinceAllows } from '../core/province';
import { money } from '@cod/pricing';
import { api } from '../core/api';
import type { ExitHooks } from './exit';

/**
 * Renderiza los campos que vengan del panel. NO hay campos hardcodeados:
 * el orden, las etiquetas, el ancho y las validaciones salen de FormVersion.schema.
 * Añadir un campo nuevo en el admin = aparece aquí, sin tocar código.
 */
export function renderForm(
  root: HTMLElement,
  config: WidgetConfig,
  state: FormState,
  handlers: { onSubmit: () => void },
): void {
  root.innerHTML = `
    <form class="cod-form" novalidate>
      ${config.tokens.progressBar ? '<div class="cod-progress"><span></span></div>' : ''}
      <div class="cod-fields cod-fields-top"></div>
      <div class="cod-offers-slot"></div>
      <div class="cod-fields cod-fields-main"></div>
      <div class="cod-addons-slot"></div>
      ${config.tokens.orderSummary?.show !== false && !config.fields.some((f) => f.type === 'summary') ? '<div class="cod-summary" hidden aria-live="polite"></div>' : ''}
      <div class="cod-form-error" role="alert"></div>
      <button type="submit" class="cod-submit cod-submit-anim-${config.tokens.submit.animation}${config.tokens.submit.depth ? ' cod-depth' : ''}">
        <span class="cod-submit-label">${esc(config.tokens.submit.text)}</span>
        <span class="cod-submit-price" hidden></span>
        ${config.tokens.submit.iconType === 'svg' && config.tokens.submit.iconName
          ? `<span class="cod-submit-icon cod-ico">${buttonIconSvg(config.tokens.submit.iconName, 'cod-ico-svg')}</span>`
          : config.tokens.submit.iconType === 'emoji'
            ? `<span class="cod-submit-icon">${esc(config.tokens.submit.icon)}</span>`
            : ''}
        <span class="cod-spinner" aria-hidden="true"></span>
      </button>
      <div class="cod-fields cod-fields-below"></div>
    </form>`;

  const form = root.querySelector<HTMLFormElement>('.cod-form')!;
  const box = root.querySelector<HTMLElement>('.cod-fields-main')!;
  // Lo que la tienda puso ARRIBA de las ofertas por cantidad (las movió más abajo).
  const top = root.querySelector<HTMLElement>('.cod-fields-top')!;

  const offersSlot = root.querySelector<HTMLElement>('.cod-offers-slot')!;
  state.shownKey = shownKeyOf(state);
  renderOffers(offersSlot, config, state, () => update(root, state));
  // Otra variante con otro precio: las tarjetas muestran el precio nuevo.
  state.onVariantChange(() => { offersSlot.innerHTML = ''; renderOffers(offersSlot, config, state, () => update(root, state)); });

  const fields = [...config.fields].sort((a, b) => a.order - b.order);
  // Lo marcado «debajo del botón» va después de «Finalizar pedido».
  const below = root.querySelector<HTMLElement>('.cod-fields-below')!;
  // Las ofertas por cantidad van debajo del dato que eligió la tienda (si no, arriba de todo).
  const anchor = fields.find((f) => f.key === config.tokens.offerCard.afterField && !f.belowSubmit);
  for (const f of fields) {
    const el = renderField(f, config, state, () => update(root, state));
    (f.belowSubmit ? below : anchor && f.order <= anchor.order ? top : box).appendChild(el);
  }
  if (!below.childElementCount) below.remove();
  if (!top.childElementCount) top.remove();

  // Order bumps / upsells / downsells, entre los campos y el botón.
  if (config.addons.length) {
    void import('./addons').then(({ renderAddons }) => {
      renderAddons(root.querySelector<HTMLElement>('.cod-addons-slot')!, config, state, () => update(root, state));
    });
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    // Un aviso viejo del cupón (opcional) no debe quedarse ni llevarse el scroll.
    root.querySelectorAll<HTMLElement>('.cod-field.cod-invalid').forEach((el) => {
      if (el.querySelector('.cod-discount')) clearError(el);
    });
    const errors = state.validate();

    if (Object.keys(errors).length) {
      for (const [key, msg] of Object.entries(errors)) showError(root, key, msg);
      root.querySelector('.cod-invalid')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      state.submitFailed(Object.keys(errors));
      return;
    }
    handlers.onSubmit();
  });

  // «¿Necesitas ayuda?»: solo se descarga si la tienda lo encendió.
  if (config.settings.helpBanner?.enabled) {
    void import('./help').then(({ setupHelp }) => setupHelp(root, config, state)).catch(() => undefined);
  }

  state.onQuote(() => { paintPrice(root, state); paintSummary(root, state); });
  // El servidor dejó de cobrar un extra marcado (p. ej. pasó la medianoche y hoy no
  // es su día): se quita del formulario y se recotiza sin él.
  let closed = 0;
  state.onQuote(() => {
    if (state.closedAddons.size === closed) return;
    closed = state.closedAddons.size;
    const slot = root.querySelector<HTMLElement>('.cod-addons-slot');
    if (!slot || !config.addons.length) return;
    void import('./addons').then(({ renderAddons }) => {
      slot.innerHTML = '';
      renderAddons(slot, config, state, () => update(root, state));
    });
  });
  // La cantidad cambió en la página: marca la tarjeta que toca y recotiza.
  state.onQtyChange((q) => {
    root.querySelectorAll<HTMLElement>('.cod-offer').forEach((b) => b.setAttribute('aria-checked', String(Number(b.dataset.qty) === q)));
    update(root, state);
  });
  update(root, state);

  // «Antes de irte»: la ventana del formulario pregunta aquí antes de cerrar.
  const hooks: ExitHooks = {
    formId: config.formId,
    sessionId: state.idempotencyKey,
    product: config.product.title,
    currency: config.settings.currency,
    productImage: config.product.image,
    busy: () => !!root.querySelector('.cod-done') || !!root.querySelector('.cod-submit.cod-loading'),
    quote: () => state.currentQuote(),
    current: () => state.exitGift,
    accept: (g) => {
      const isDiscount = g.type === 'PERCENT' || g.type === 'FIXED' || g.type === 'FREE_SHIPPING';
      state.setExitGift(g.id, isDiscount);
      // Si el regalo es un descuento, el cupón ya no hace falta (lo reemplaza).
      root.querySelectorAll<HTMLElement>('.cod-discount').forEach((d) => {
        const field = d.closest<HTMLElement>('.cod-field');
        if (!field) return;
        if (isDiscount) { clearError(field); field.style.display = 'none'; } else field.style.display = '';
      });
      let note = root.querySelector<HTMLElement>('.cod-exit-applied');
      if (!note) {
        note = document.createElement('div');
        note.className = 'cod-exit-applied';
        root.querySelector('.cod-form-error')?.before(note);
      }
      note.innerHTML = `${GIFT_ICON}<span>Tu regalo: <b>${esc(g.name)}</b> <em>GRATIS</em></span><button type="button" class="cod-exit-change">Cambiar</button>`;
      note.querySelector('.cod-exit-change')!.addEventListener('click', () => {
        note!.dispatchEvent(new CustomEvent('cod-exit-change', { bubbles: true, composed: true }));
      });
    },
    track: (kind, extra) => api.exit({ formId: config.formId, sessionId: state.idempotencyKey, kind, product: config.product.title, ...extra }),
  };
  (root as HTMLElement & { codExit?: ExitHooks }).codExit = hooks;
  root.setAttribute('data-cod-exit', '');
}

const GIFT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/></svg>';

/**
 * Resumen pequeño encima del botón: Subtotal · Extras · Descuento · Envío ·
 * Total, con lo que cotizó el servidor (lo mismo que se cobra).
 */
function paintSummary(root: HTMLElement, state: FormState): void {
  const els = [...root.querySelectorAll<HTMLElement>('.cod-summary')];
  const q = state.quote;
  if (!els.length) return;
  if (!q) { els.forEach((el) => { if (!el.hidden) el.hidden = true; }); return; }
  // La misma cotización (p. ej. con cada letra): no se vuelve a armar nada.
  const qk = `${q.subtotalCents}|${q.addonsCents}|${q.discountCents}|${q.shippingCents}|${q.codFeeCents}|${q.totalCents}|${q.currency}`;
  if (els.every((el) => !el.hidden && el.dataset.q === qk)) return;
  const cur = q.currency;
  const row = (label: string, value: string, cls = '') => `<div class="cod-sum-row${cls ? ` ${cls}` : ''}"><span>${esc(label)}</span><span>${value}</span></div>`;
  const rows = [
    row('Subtotal', money(q.subtotalCents, cur)),
    q.addonsCents > 0 ? row('Extras', money(q.addonsCents, cur)) : '',
    q.discountCents > 0 ? row('Descuento', `−${money(q.discountCents, cur)}`, 'cod-sum-off') : '',
    row('Envío', q.shippingCents > 0 ? money(q.shippingCents, cur) : 'Gratis', q.shippingCents > 0 ? '' : 'cod-sum-off'),
    q.codFeeCents > 0 ? row(state.config.settings.codFeeLabel || 'Recargo contra entrega', money(q.codFeeCents, cur)) : '',
    row('Total', money(q.totalCents, cur), 'cod-sum-total'),
  ].join('');
  for (const el of els) {
    if (el.dataset.q !== qk) { el.innerHTML = rows; el.dataset.q = qk; }
    if (el.hidden) el.hidden = false;
  }
}

/** «Finalizar pedido · RD$ 2,140» con el precio que dio el servidor. */
function paintPrice(root: HTMLElement, state: FormState): void {
  const el = root.querySelector<HTMLElement>('.cod-submit-price');
  const mode = state.config.tokens.submit.priceDisplay;
  const q = state.quote;
  if (!el) return;
  if (!q || !mode || mode === 'none') { el.hidden = true; return; }
  const cents = mode === 'total' ? q.totalCents : q.subtotalCents - q.discountCents + q.addonsCents;
  // Igual que antes (p. ej. con cada letra que se escribe): no se toca nada.
  const shownKey = `${cents}|${q.currency}`;
  if (!el.hidden && el.dataset.shown === shownKey) return;
  el.dataset.shown = shownKey;
  const dot = document.createElement('span');
  dot.className = 'cod-submit-dot';
  dot.textContent = '· ';
  el.replaceChildren(dot, document.createTextNode(money(cents, q.currency)));
  el.hidden = false;
  // Botón con letra grande: si el precio baja a la segunda línea, sin el «·» delante.
  requestAnimationFrame(() => {
    const label = root.querySelector<HTMLElement>('.cod-submit-label');
    dot.hidden = !!label && el.offsetTop > label.offsetTop + label.offsetHeight / 2;
  });
}

/** Bloque «Código de descuento»: campo + «Aplicar», validado por el servidor. */
function renderDiscount(f: Field, config: WidgetConfig, state: FormState, onChange: () => void, wrap: HTMLElement): HTMLElement {
  const id = `cod-${f.key}`;
  const req = f.required ? '<span class="cod-req">*</span>' : '<span class="cod-opt">Opcional</span>';
  wrap.innerHTML = `
    ${f.label ? `<label for="${id}">${esc(f.label)} ${req}</label>` : ''}
    <div class="cod-discount">
      <input type="text" id="${id}" autocomplete="off" autocapitalize="characters" spellcheck="false"
        placeholder="${esc(f.placeholder || 'Escribe tu código')}">
      <button type="button" class="cod-discount-btn cod-discount-off${config.tokens.applyDepth ? ' cod-depth' : ''}" aria-disabled="true">${esc(f.content || 'Aplicar')}</button>
    </div>
    <span class="cod-discount-ok" hidden></span>
    ${f.help ? `<span class="cod-help">${esc(f.help)}</span>` : ''}
    <span class="cod-err"></span>`;

  const input = wrap.querySelector<HTMLInputElement>('input')!;
  const btn = wrap.querySelector<HTMLButtonElement>('.cod-discount-btn')!;
  const okEl = wrap.querySelector<HTMLElement>('.cod-discount-ok')!;
  const label = f.content || 'Aplicar';
  let applied = false;

  // «Aplicar» se ve apagado (gris) hasta que lo escrito sea un código válido,
  // para que nadie lo confunda con «Finalizar pedido». Se comprueba en el
  // servidor sin aplicarlo, un momento después de dejar de escribir.
  const setReady = (ready: boolean) => {
    btn.classList.toggle('cod-discount-off', !ready);
    btn.setAttribute('aria-disabled', ready ? 'false' : 'true');
  };
  let checkTimer = 0;
  let checkSeq = 0;
  const scheduleCheck = () => {
    window.clearTimeout(checkTimer);
    const seq = ++checkSeq;
    setReady(false);
    const code = input.value.trim();
    if (!code || applied) return;
    checkTimer = window.setTimeout(() => {
      state.checkDiscount(code)
        .then((ok) => { if (seq === checkSeq && !applied) setReady(ok); })
        .catch(() => { if (seq === checkSeq && !applied) setReady(true); /* sin conexión: que pueda intentarlo */ });
    }, 450);
  };

  const reset = () => {
    applied = false;
    input.disabled = false;
    btn.textContent = label;
    okEl.hidden = true;
    delete state.values[f.key];
    scheduleCheck();
  };

  const apply = async () => {
    clearError(wrap);
    if (applied) {
      reset();
      await state.applyDiscount(null).catch(() => undefined);
      onChange();
      return;
    }
    const code = input.value.trim();
    // El cupón es opcional: vacío no es un error (se toca «Aplicar» sin querer
    // cuando el teclado se cierra y el formulario se mueve).
    if (!code) return;
    btn.disabled = true;
    btn.classList.add('cod-loading');
    try {
      const q = await state.applyDiscount(code);
      if (!q.appliedDiscount) {
        setError(wrap, 'Este código no es válido o ya caducó.');
      } else {
        applied = true;
        window.clearTimeout(checkTimer);
        checkSeq++;
        setReady(true);
        input.disabled = true;
        btn.textContent = 'Quitar';
        state.values[f.key] = q.appliedDiscount.code;
        okEl.textContent = q.discountCents > 0
          ? `Código ${q.appliedDiscount.code} aplicado: ahorras ${money(q.discountCents, q.currency)}`
          : `Código ${q.appliedDiscount.code} aplicado`;
        okEl.hidden = false;
      }
    } catch {
      setError(wrap, 'No pudimos comprobar el código. Inténtalo de nuevo.');
    } finally {
      btn.disabled = false;
      btn.classList.remove('cod-loading');
      onChange();
    }
  };

  btn.addEventListener('click', () => void apply());
  // «Ir» del teclado del celular: con un código lo aplica; vacío hace lo mismo
  // que en los demás campos (finalizar el pedido), nunca pide un cupón.
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (input.value.trim() || applied) { void apply(); return; }
    input.blur();
    wrap.closest('form')?.querySelector<HTMLButtonElement>('.cod-submit')?.click();
  });
  input.addEventListener('input', () => { clearError(wrap); scheduleCheck(); });
  return wrap;
}

function renderField(
  f: Field,
  config: WidgetConfig,
  state: FormState,
  onChange: () => void,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = `cod-field cod-w${f.width}`;
  wrap.dataset.key = f.key;

  /* Bloques de contenido: no son inputs. */
  const lk = lookOf(f);
  if (f.type === 'heading') { wrap.innerHTML = `<h3 class="cod-heading${lk.cls}" style="${lk.style}">${lk.icon}<span>${esc(f.content)}</span></h3>`; return wrap; }
  if (f.type === 'subheading') { wrap.innerHTML = `<p class="cod-subheading${lk.cls}" style="${lk.style}">${lk.icon}<span>${esc(f.content)}</span></p>`; return wrap; }
  if (f.type === 'divider') { wrap.innerHTML = '<hr class="cod-divider">'; return wrap; }
  // Resumen del pedido donde la tienda lo puso (se llena con cada cotización: paintSummary).
  if (f.type === 'summary') { wrap.innerHTML = '<div class="cod-summary cod-summary-field" hidden aria-live="polite"></div>'; return wrap; }
  if (f.type === 'html') { wrap.innerHTML = `<div class="cod-html">${f.content}</div>`; return wrap; }
  if (f.type === 'image') { wrap.innerHTML = f.content ? `<img class="cod-img" src="${esc(f.content)}" alt="" loading="lazy">` : ''; return wrap; }
  if (f.type === 'richtext') { wrap.innerHTML = `<p class="cod-richtext${lk.cls}" style="${lk.style}">${lk.icon}<span>${esc(f.content).replace(/\n/g, '<br>')}</span></p>`; return wrap; }
  if (f.type === 'video') { wrap.innerHTML = videoEmbed(f.content); return wrap; }
  // Tipos sin soporte en el envío (subir archivo, mapa antiguo): no se muestran.
  if (f.type === 'file' || f.type === 'map') { wrap.className += ' cod-hidden'; return wrap; }

  if (f.type === 'discount') return renderDiscount(f, config, state, onChange, wrap);

  /* El bloque de ubicación es especial: trae su propio módulo (y su mapa lazy). */
  if (f.type === 'location') {
    mountLocation(wrap, config, state, onChange);
    return wrap;
  }

  const id = `cod-${f.key}`;
  const req = f.required ? '<span class="cod-req">*</span>' : '<span class="cod-opt">Opcional</span>';
  const label = f.label ? `<label for="${id}" class="cod-flabel" style="${lk.style}">${lk.icon}<span>${esc(f.label)}</span> ${req}</label>` : '';
  const help = f.help ? `<span class="cod-help">${esc(f.help)}</span>` : '';

  // Con límite de largo, el campo no deja pasarse: así no aparece un aviso de
  // «Máximo N caracteres» que mueve el formulario justo cuando el cliente toca.
  const maxLen = f.validation?.maxLength != null ? ` maxlength="${Number(f.validation.maxLength)}"` : '';

  // Pistas para el teclado del celular: autocompletar (nombre, dirección…) y, en la
  // dirección, sin corrector ni revisión de ortografía (en el iPhone revisaba el texto
  // largo con cada letra y se trababa; además «corregía» nombres de calles).
  const hint = fieldHints(f);

  let control: string;
  switch (f.type) {
    case 'textarea':
      control = `<textarea id="${id}" rows="2"${maxLen}${hint} placeholder="${esc(f.placeholder)}"></textarea>`;
      break;
    case 'select':
      control = `<div class="cod-select"><select id="${id}">
        <option value="" disabled selected>${esc(f.placeholder || 'Selecciona…')}</option>
        ${f.options.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}
      </select></div>`;
      break;
    case 'checkbox':
      control = `<label class="cod-check">
        <input type="checkbox" id="${id}"><span class="cod-check-box"></span>
        <span>${esc(f.content || f.label)}</span></label>`;
      break;
    case 'radio':
      control = `<div class="cod-choices" role="radiogroup">${f.options.map((o, i) => `
        <label class="cod-choice"><input type="radio" name="${id}" value="${esc(o.value)}" ${i === 0 ? `id="${id}"` : ''}>
        <span class="cod-choice-dot"></span><span>${esc(o.label)}</span></label>`).join('')}</div>`;
      break;
    case 'multiselect':
      control = `<div class="cod-choices">${f.options.map((o, i) => `
        <label class="cod-choice"><input type="checkbox" value="${esc(o.value)}" ${i === 0 ? `id="${id}"` : ''}>
        <span class="cod-check-box"></span><span>${esc(o.label)}</span></label>`).join('')}</div>`;
      break;
    case 'phone':
      control = `<div class="cod-phone"><span>+1</span>
        <input type="tel" id="${id}" inputmode="tel" placeholder="${esc(f.placeholder)}"></div>`;
      break;
    default: {
      const type = f.type === 'email' ? 'email' : f.type === 'date' ? 'date' : f.type === 'time' ? 'time' : 'text';
      control = `<input type="${type}" id="${id}"${maxLen}${hint}
        placeholder="${esc(f.placeholder)}" ${f.type === 'number' ? 'inputmode="numeric"' : ''}>`;
    }
  }

  wrap.innerHTML = `${f.type === 'checkbox' ? '' : label}${control}${help}<span class="cod-err"></span>`;

  if (f.type === 'radio' || f.type === 'multiselect') {
    const boxes = [...wrap.querySelectorAll<HTMLInputElement>('.cod-choices input')];
    boxes.forEach((b) => b.addEventListener('change', () => {
      state.values[f.key] = boxes.filter((x) => x.checked).map((x) => x.value).join(', ');
      clearError(wrap);
      onChange();
    }));
    return wrap;
  }

  const input = wrap.querySelector<HTMLInputElement>('input, select, textarea')!;
  const event = f.type === 'select' || f.type === 'checkbox' ? 'change' : 'input';

  input.addEventListener(event, () => {
    if (f.type === 'checkbox') {
      state.values[f.key] = input.checked ? 'true' : '';
    } else if (f.type === 'phone') {
      // Máscara: 809 555 1234 (RD) o 305 555 1234 (EE. UU.). Si el cliente pega el
      // número con el código del país («+1 809-555-1234», como lo copia de WhatsApp),
      // el 1 se quita: ningún código de área empieza por 1.
      let d = input.value.replace(/\D/g, '');
      if (d.startsWith('1')) d = d.slice(1);
      d = d.slice(0, 10);
      input.value = d.length > 6 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`
                  : d.length > 3 ? `${d.slice(0, 3)} ${d.slice(3)}` : d;
      state.values[f.key] = input.value;
    } else {
      state.values[f.key] = input.value;
    }
    clearError(wrap);
    onChange();
    state.captureLead(); // pedido abandonado: guarda el contacto si el WhatsApp ya está completo
  });

  input.addEventListener('blur', () => {
    const err = validateField(f, state.values[f.key] ?? '');
    if (err) setError(wrap, err);
  });

  return wrap;
}

/** Repinta visibilidad condicional + barra de progreso. Throttled con rAF (uno por formulario). */
const pending = new WeakMap<HTMLElement, number>();
function update(root: HTMLElement, state: FormState): void {
  if (pending.get(root)) return;
  pending.set(root, requestAnimationFrame(() => {
    pending.delete(root);
    // Cambió la provincia y con ella las ofertas/extras que se ofrecen: se repintan.
    const key = shownKeyOf(state);
    if (key !== state.shownKey) { state.shownKey = key; repaintOffers(root, state); }
    const visible = new Set(state.visibleFields().map((f) => f.key));

    // Con cada letra pasa por aquí: solo se toca lo que cambia (escribir no mueve nada).
    root.querySelectorAll<HTMLElement>('.cod-field').forEach((el) => {
      const key = el.dataset.key!;
      const show = visible.has(key) || !state.config.fields.some((f) => f.key === key);
      if (el.classList.contains('cod-hidden') === show) el.classList.toggle('cod-hidden', !show);
    });

    if (state.config.tokens.submit.priceDisplay !== 'none' || state.config.tokens.orderSummary?.show !== false
      || state.config.fields.some((f) => f.type === 'summary')) state.requestQuote();
    paintPrice(root, state);
    paintSummary(root, state);

    const bar = root.querySelector<HTMLElement>('.cod-progress span');
    if (bar) {
      const required = state.visibleFields().filter((f) => f.required);
      const done = required.filter((f) => !validateField(f, state.values[f.key] ?? '')).length;
      const pct = required.length ? (done / required.length) * 100 : 0;
      const w = `${pct}%`;
      if (bar.style.width !== w) bar.style.width = w;
      const btn = root.querySelector('.cod-submit');
      if (btn && btn.classList.contains('cod-ready') !== (pct === 100)) btn.classList.toggle('cod-ready', pct === 100);
    }
  }));
}

/** Ofertas y extras que se ofrecen en la provincia del cliente (para saber si cambió). */
function shownKeyOf(state: FormState): string {
  const p = state.province();
  return [...state.config.offers, ...state.config.addons]
    .filter((x) => provinceAllows(x.provinces, p)).map((x) => x.id).join(',');
}

function repaintOffers(root: HTMLElement, state: FormState): void {
  const config = state.config;
  // Los extras que no se ofrecen en esta provincia salen del pedido.
  const allowed = new Set(config.addons.filter((a) => provinceAllows(a.provinces, state.province())).map((a) => a.id));
  state.acceptedAddons = state.acceptedAddons.filter((a) => allowed.has(a.id));
  const offersSlot = root.querySelector<HTMLElement>('.cod-offers-slot');
  if (offersSlot) { offersSlot.innerHTML = ''; renderOffers(offersSlot, config, state, () => update(root, state)); }
  const addonsSlot = root.querySelector<HTMLElement>('.cod-addons-slot');
  if (addonsSlot && config.addons.length) {
    void import('./addons').then(({ renderAddons }) => {
      addonsSlot.innerHTML = '';
      renderAddons(addonsSlot, config, state, () => update(root, state));
    });
  }
}

function showError(root: HTMLElement, key: string, msg: string) {
  const el = root.querySelector<HTMLElement>(`.cod-field[data-key="${key}"]`);
  if (el) setError(el, msg);
}
function setError(wrap: HTMLElement, msg: string) {
  wrap.classList.add('cod-invalid');
  const e = wrap.querySelector('.cod-err');
  if (e) e.textContent = msg;
}
/** Autocompletar y corrector según el dato (por su clave o su nombre). */
function fieldHints(f: Field): string {
  const k = `${f.key} ${f.label}`.toLowerCase();
  const isAddress = f.type === 'textarea' || /direcci|address|calle|street|sector|referencia/.test(k);
  if (/fullname|nombre|name/.test(k) && !isAddress) return ' autocomplete="name" autocapitalize="words" spellcheck="false" autocorrect="off"';
  if (f.type === 'email') return ' autocomplete="email" autocapitalize="off" spellcheck="false" autocorrect="off"';
  if (/city|ciudad|municipio/.test(k)) return ' autocomplete="address-level2" spellcheck="false" autocorrect="off"';
  if (isAddress) return ' autocomplete="street-address" spellcheck="false" autocorrect="off"';
  return '';
}

function clearError(wrap: HTMLElement) {
  // Solo si hay un error: con cada letra se llamaba y reescribía la clase del campo
  // (el celular recalculaba estilos y la grabación del mapa de calor lo anotaba).
  if (wrap.classList.contains('cod-invalid')) wrap.classList.remove('cod-invalid');
  const e = wrap.querySelector('.cod-err');
  if (e && e.textContent) e.textContent = '';
}

/** YouTube / Vimeo como iframe; cualquier otra URL como <video>. */
function videoEmbed(url: string): string {
  const u = (url || '').trim();
  if (!u) return '';
  const yt = /(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{6,})/.exec(u);
  if (yt) return `<div class="cod-video"><iframe src="https://www.youtube-nocookie.com/embed/${yt[1]}" allow="encrypted-media; picture-in-picture" allowfullscreen loading="lazy"></iframe></div>`;
  const vm = /vimeo\.com\/(\d+)/.exec(u);
  if (vm) return `<div class="cod-video"><iframe src="https://player.vimeo.com/video/${vm[1]}" allowfullscreen loading="lazy"></iframe></div>`;
  return `<div class="cod-video"><video src="${esc(u)}" controls playsinline preload="metadata"></video></div>`;
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
