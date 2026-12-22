import type { WidgetConfig, SubmitRequest, QuoteResponse } from '@cod/contracts';
import { api, ApiError, DIRECT, readCart, readCartFull, clearCart, type ShopCartLine } from './core/api';
import { tokensToCss } from './core/theme';
import { validateField, isVisible } from './core/validate';
import { renderForm } from './ui/form';
import { CSS } from './ui/styles';
import { quote as localQuote } from '@cod/pricing';
import { provinceAllows } from './core/province';

/**
 * Punto de entrada del widget COD.
 *
 * Decisiones que importan:
 * - Shadow DOM: el CSS del tema del merchant NO puede romper el formulario,
 *   y el nuestro no puede romper su tema. Es la única forma de garantizarlo.
 * - El módulo del mapa se carga con import() dinámico: solo si el cliente
 *   pulsa "Usar mi ubicación". El bundle base no lo paga.
 * - El cliente NUNCA ve el resumen del pedido (decisión del proyecto):
 *   ni productos, ni cantidades, ni totales, ni descuentos. Solo confirmación.
 */

export interface MountOptions {
  productId: string;
  variantId: string;
  container: HTMLElement;
}

export async function mount(opts: MountOptions): Promise<void> {
  const host = opts.container;
  showHost(host);
  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  shadow.appendChild(style);

  const root = document.createElement('div');
  root.className = 'cod-root';
  shadow.appendChild(root);

  root.innerHTML = `<div class="cod-skeleton"><span></span><span></span><span></span></div>`;

  // El botón «Comprar ahora» se descarga mientras llegan los datos del formulario
  // (no después): el botón sale antes.
  if (host.dataset.mode !== 'embedded') void import('./ui/trigger').catch(() => undefined);

  let config: WidgetConfig;
  try {
    config = await api.config(opts.productId, opts.variantId);
  } catch (e) {
    // En el editor del tema se explica; en la tienda no se ensucia la página.
    if ((window as Window & { Shopify?: { designMode?: boolean } }).Shopify?.designMode && !host.dataset.floating) {
      const notFound = e instanceof ApiError && e.status === 404;
      root.innerHTML = `<div style="padding:12px;border:1.5px dashed #b5b5b5;border-radius:10px;color:#666;font:14px/1.4 system-ui;text-align:center"><b>Formulario COD</b><br>${
        notFound ? 'Este producto no tiene un formulario asignado. En la app, abre el formulario → Ajustes → «¿En qué productos se muestra?» y elige este producto o todos.'
                 : 'No se pudo cargar el formulario. Revisa que la app esté instalada y vuelve a intentarlo.'}</div>`;
      return;
    }
    host.remove();
    return;
  }

  style.textContent = `:host{${tokensToCss(config.tokens)}}\n${CSS}\n${config.tokens.customCss}`;
  preloadParts(config);

  const isCart = host.dataset.cart === 'true';

  const renderInto = (mountRoot: HTMLElement) => {
    if (isCart) { renderCartInto(mountRoot, config); return; }
    const state = new FormState(config);
    state.productId = opts.productId;
    // Si la página ya tiene su propia oferta o selector de cantidad («2 unidades»),
    // el formulario empieza con esa cantidad y la sigue mientras esté abierto.
    const fromPage = pageQuantityInfo(state.variantId);
    if (fromPage && (fromPage.qty > 1 || fromPage.managed)) { state.qty = fromPage.qty; state.qtyFromPage = true; }
    if (fromPage?.managed) state.pageManagesQty = true;
    renderForm(mountRoot, config, state, {
      onSubmit: () => submit(mountRoot, config, state),
    });
    // Última cantidad vista en la página. Solo se sigue cuando CAMBIA allí: si
    // no, al volver a abrir el formulario (o con cualquier cambio en la página)
    // se pisaba la tarjeta que el cliente eligió dentro del formulario (p. ej.
    // pasaba a «1 unidad» y le volvían a poner 2).
    let pageQty = fromPage?.qty ?? null;
    const sync = () => {
      followPageVariant(opts.productId, state);
      const q = pageQuantity(state.variantId);
      if (q && q !== pageQty) { pageQty = q; state.setQtyFromPage(q); }
    };
    // La variante elegida en la página antes de abrir el formulario, y mientras
    // está abierto (hay temas que la cambian un momento después, sin avisar).
    followPageVariant(opts.productId, state);
    const watch = window.setInterval(() => {
      if (!mountRoot.isConnected) { if (!keptRoots.has(mountRoot)) window.clearInterval(watch); return; }
      if (mountRoot.querySelector('.cod-done')) { window.clearInterval(watch); return; }
      void followPageVariant(opts.productId, state);
    }, 500);
    // Al volver a abrir un formulario guardado, toma la cantidad que haya ahora en la página.
    (mountRoot as HTMLElement & { codSync?: () => void }).codSync = sync;
    const follow = () => window.setTimeout(() => {
      if (!mountRoot.isConnected) {
        // Cerrado pero guardado para cuando lo vuelva a abrir: se sigue escuchando.
        if (!keptRoots.has(mountRoot)) document.removeEventListener('change', follow, true);
        return;
      }
      sync();
    }, 60);
    document.addEventListener('change', follow, true);
  };

  // Modo popup: el botón "Comprar ahora" abre el formulario en un modal.
  // Modo embebido (por defecto): el formulario va directo en la página.
  // Manda el bloque del tema si lo fija; si no, lo que se eligió en el panel.
  const mode = isCart ? 'popup' : host.dataset.mode === 'popup' || host.dataset.mode === 'embedded'
    ? host.dataset.mode
    : config.displayMode === 'POPUP' ? 'popup' : 'embedded';
  if (mode === 'popup') {
    const { renderTrigger } = await import('./ui/trigger');
    root.innerHTML = '';
    root.classList.add('cod-root-trigger');
    const floating = host.dataset.floating === 'true';
    host.dataset.codRendered = 'button';
    if (floating) {
      // Botón flotante (App Embed): fijo abajo, siempre a mano en el móvil.
      host.style.cssText = 'position:fixed;left:12px;right:12px;bottom:max(12px,env(safe-area-inset-bottom));'
        + 'z-index:2147482000;display:flex;justify-content:center;transition:opacity .25s ease,transform .25s ease;';
      hideWhileInlineVisible(host);
    }
    renderTrigger(root, config.tokens.trigger, () => {
      // Si en la página ya está el formulario completo, el botón flotante lleva hasta él.
      const inlineForm = floating ? findInline('form') : null;
      if (inlineForm) { inlineForm.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      // Con el carrito lateral abierto, el toque es para pagar EL CARRITO (este
      // botón puede quedar encima del «Comprar ahora» del carrito).
      if (!isCart && DIRECT?.cartButton && cartOpen()) { void openCartForm(); return; }
      fireCheckoutPixel(config); // «Inicio de pago»: al abrir el formulario, no al cargar la página
      openModal(shadow, config, renderInto, isCart ? undefined : `${config.formId}:${config.product.variantId}`);
    });
    try { api.track(config.formId, 'view', config.formVersionId); } catch { /* nunca bloquea */ }
    if (!floating && !isCart) ensureFloating(host);
    return;
  }

  root.innerHTML = '';
  host.dataset.codRendered = 'form';
  renderInto(root);
  ensureFloating(host);
  // Embudo: registramos la vista. sessionId estable por montaje.
  try { api.track(config.formId, 'view', config.formVersionId); } catch { /* nunca bloquea */ }
  // Formulario en la página: «Inicio de pago» cuando el cliente empieza a llenarlo.
  root.addEventListener('focusin', () => fireCheckoutPixel(config), { once: true });
}

/**
 * Descarga en segundo plano (cuando el navegador está libre) las partes que el
 * formulario usará: así al abrirlo los extras y el mapa salen al instante.
 */
let preloaded = false;
function preloadParts(config: WidgetConfig): void {
  if (preloaded) return;
  preloaded = true;
  const go = () => {
    if (config.addons.length) void import('./ui/addons').catch(() => undefined);
    if (config.fields.some((f) => f.type === 'location')) {
      void import('./ui/map').catch(() => undefined);
      // Conexión a las imágenes del mapa abierta de antemano: el mapa pinta antes.
      try {
        if (!document.querySelector('link[data-cod-tiles]')) {
          const l = document.createElement('link');
          l.rel = 'preconnect'; l.href = 'https://tile.openstreetmap.org'; l.crossOrigin = 'anonymous';
          l.setAttribute('data-cod-tiles', '');
          document.head.appendChild(l);
        }
      } catch { /* nada */ }
    }
  };
  const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (ric) ric(go, { timeout: 2500 }); else window.setTimeout(go, 1200);
}

/**
 * Formulario abierto desde el carrito: cobra TODO lo que hay en él. Se lee el
 * carrito al abrir (no al cargar la página) para que esté al día.
 */
function renderCartInto(mountRoot: HTMLElement, config: WidgetConfig): void {
  mountRoot.innerHTML = `<div class="cod-skeleton"><span></span><span></span><span></span></div>`;
  readCartFull().then(({ lines, token, totalCents }) => {
    if (!mountRoot.isConnected) return;
    if (!lines.length) {
      mountRoot.innerHTML = '<div class="cod-form-error" role="alert">Tu carrito está vacío.</div>';
      return;
    }
    const state = new FormState(config);
    state.cart = lines.map((l) => ({ variantId: l.variantId, qty: l.qty }));
    // Se cobra el TOTAL DEL CARRITO (con los descuentos de la tienda): el
    // servidor lo lee de la tienda con este token.
    state.cartToken = token;
    state.cartTotalCents = totalCents;
    // Las tarjetas de cantidad son de un producto: en el carrito no se muestran.
    state.pageManagesQty = true;
    renderForm(mountRoot, config, state, { onSubmit: () => submit(mountRoot, config, state) });
  }).catch(() => {
    if (mountRoot.isConnected) mountRoot.innerHTML = '<div class="cod-form-error" role="alert">No pudimos leer tu carrito. Recarga la página e inténtalo de nuevo.</div>';
  });
}

/**
 * El botón y el formulario se dibujan por dentro (Shadow DOM), así que para el
 * tema su contenedor está «vacío». Hay temas que esconden todo lo vacío
 * (`div:empty { display: none }`) y el botón pegado no se veía. Se fuerza a
 * mostrarse, salvo que ya tenga su propio display (flotante, carrito vacío).
 */
function showHost(el: HTMLElement): void {
  if (!el.style.display) el.style.setProperty('display', 'block', 'important');
}

/** Formularios o botones puestos en la página (no flotantes). */
function inlineHosts(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-cod-form]')].filter((el) => el.dataset.floating !== 'true');
}

/** Botones o formularios fijos de un producto (no los del carrito). */
function fixedHosts(): HTMLElement[] {
  return inlineHosts().filter((el) => el.dataset.cart !== 'true' && el.isConnected && !el.closest(CART_AREA));
}

function findInline(kind: 'form' | 'button'): HTMLElement | null {
  return fixedHosts().find((el) => el.dataset.codRendered === kind && el.getClientRects().length > 0) ?? null;
}

/**
 * Botón flotante: SOLO en páginas donde hay un botón (o formulario) fijo, y con
 * el mismo producto. En la portada con un botón pegado a mano también sale;
 * en páginas sin botón fijo, no. (Tiendas conectadas desde Figui; con la app
 * de Shopify lo pone la incrustación del tema.)
 */
/** Carritos laterales y paneles: un botón dentro de ellos no es «un botón en la página». */
const CART_AREA = '#pd-cart, .pd-panel, cart-drawer, cart-notification, [id*="CartDrawer"], [id*="cart-drawer"], [class*="cart-drawer"], [class*="CartDrawer"], [class*="mini-cart"], [class*="minicart"], [id*="mini-cart"], [role="dialog"]';

function ensureFloating(from: HTMLElement): void {
  if (!DIRECT?.floating || from.dataset.floating === 'true' || from.dataset.cart === 'true') return;
  // El flotante sale solo donde la tienda puso el botón (producto, o la portada
  // si lo pegó ahí). Un botón dentro del carrito lateral no cuenta: ese carrito
  // existe en todas las páginas y el flotante saldría en todas.
  if (from.closest(CART_AREA)) return;
  if (document.querySelector('[data-cod-form][data-floating="true"]')) return;
  const el = document.createElement('div');
  el.setAttribute('data-cod-form', '');
  el.dataset.mode = 'popup';
  el.dataset.floating = 'true';
  el.dataset.codAutoFloat = '1';
  el.dataset.productId = from.dataset.productId ?? '';
  el.dataset.variantId = from.dataset.variantId ?? '';
  document.body.appendChild(el);
}

/**
 * El botón flotante se esconde mientras se ve en pantalla un botón o formulario
 * puesto en la página, y vuelve a aparecer al pasarlo. Así nunca hay dos
 * «Comprar ahora» a la vez.
 */
function hideWhileInlineVisible(floatingHost: HTMLElement): void {
  if (!('IntersectionObserver' in window)) return;
  const visible = new Set<Element>();
  let lastHide: boolean | null = null;
  const apply = () => {
    for (const el of visible) if (!el.isConnected) visible.delete(el);
    // También se esconde con un carrito lateral o una ventana del tema abiertos:
    // si no, quedaba ENCIMA de sus botones (p. ej. «Comprar ahora» del carrito).
    const hide = visible.size > 0 || overlayOpen() || cartOpen();
    // Solo si cambia: escribir «aria-hidden» volvía a disparar el observador de abajo
    // (que vigila aria-hidden) y este volvía a escribir… sin parar, ~40 veces por
    // segundo mientras la página estaba abierta: el celular se trababa al escribir.
    if (hide === lastHide) return;
    lastHide = hide;
    floatingHost.style.opacity = hide ? '0' : '1';
    floatingHost.style.transform = hide ? 'translateY(120%)' : 'none';
    floatingHost.style.pointerEvents = hide ? 'none' : 'auto';
    floatingHost.setAttribute('aria-hidden', String(hide));
  };
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      // Un bloque que no llegó a montarse (sin formulario para el producto) no cuenta.
      if (e.isIntersecting && e.target.isConnected) visible.add(e.target); else visible.delete(e.target);
    }
    apply();
  }, { threshold: 0.15 });
  const watched = new WeakSet<Element>();
  let mo: MutationObserver | null = null;
  const scan = () => {
    // El flotante automático se va si ya no queda ningún botón fijo en la página.
    if (floatingHost.dataset.codAutoFloat && !fixedHosts().length) {
      floatingHost.remove(); io.disconnect(); mo?.disconnect(); return;
    }
    inlineHosts().forEach((el) => { if (!watched.has(el)) { watched.add(el); io.observe(el); } });
    apply();
  };
  scan();
  // Por si el tema añade el bloque después (carga diferida, editor del tema).
  mo = new MutationObserver(scan);
  mo.observe(document.body, { childList: true, subtree: true });
  // Abrir/cerrar carritos y ventanas del tema (cambian clases o aria-hidden).
  let queued = false;
  new MutationObserver((records) => {
    // Los cambios del propio botón flotante no cuentan (si no, se vigila a sí mismo).
    if (records.every((r) => r.target === floatingHost)) return;
    if (queued || !floatingHost.isConnected) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; apply(); });
  }).observe(document.body, { attributes: true, subtree: true, attributeFilter: ['class', 'aria-hidden', 'open', 'aria-modal'] });
}

/** Carritos laterales y ventanas del tema abiertos (no los nuestros). */
const OVERLAY = '[role="dialog"]:not([aria-hidden="true"]), [aria-modal="true"], dialog[open], cart-drawer[open], cart-drawer.active, .drawer.active, .is-open[role="dialog"]';
function overlayOpen(): boolean {
  return [...document.querySelectorAll<HTMLElement>(OVERLAY)].some((el) => {
    if (el.closest('[data-cod-form], [data-cod-modal]')) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 40) return false;
    if (r.right <= 0 || r.left >= window.innerWidth || r.bottom <= 0 || r.top >= window.innerHeight) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05;
  });
}

/** Carrito lateral abierto (temas comunes y el de la tienda), aunque no se marque como ventana. */
const CART_OPEN = '#pd-cart.is-open, .pd-panel.is-open, cart-drawer[open], cart-drawer.active, cart-drawer.is-open, .cart-drawer.active, .cart-drawer.is-open, .cart-drawer--active, [id*="CartDrawer"].active, [id*="CartDrawer"].is-open, [id*="cart-drawer"].active, [id*="cart-drawer"].is-open, .drawer--cart.is-open';
/** Último toque dentro de un carrito lateral (el tema puede cerrarlo y luego «pulsar» nuestro botón). */
let lastCartTap = 0;
const markCartTap = (e: Event) => {
  const t = e.target as Element | null;
  if (!t?.closest?.(`${CART_OPEN}, #pd-cart, .pd-panel, cart-drawer, [id*="CartDrawer"], [class*="cart-drawer"]`)) return;
  // Cerrar el carrito (la X o el fondo oscuro) no cuenta como «pagar desde el carrito».
  if (t.closest('[data-pd-close], [aria-label*="errar"], [aria-label*="lose"], .close, [class*="overlay"], [class*="close"]')) return;
  lastCartTap = Date.now();
};
document.addEventListener('pointerdown', markCartTap, true);
document.addEventListener('click', markCartTap, true);

function cartOpen(): boolean {
  if (Date.now() - lastCartTap < 1000) return true;
  const big = (e: Element) => {
    const r = e.getBoundingClientRect();
    return r.width > 40 && r.height > 40 && r.right > 0 && r.left < window.innerWidth && r.bottom > 0 && r.top < window.innerHeight;
  };
  return [...document.querySelectorAll<HTMLElement>(CART_OPEN)].some((el) => {
    if (el.closest('[data-cod-form], [data-cod-modal]')) return false;
    // El contenedor puede medir 0 y su panel (fijo) sí verse: se mira también lo de dentro.
    return big(el) || [...el.children].some((c) => big(c) && getComputedStyle(c).visibility !== 'hidden');
  });
}

/**
 * Botones del tema que antes abrían otra app de pago contra entrega desde el
 * carrito (p. ej. el «Comprar ahora · Paga al recibir» del carrito lateral):
 * ahora abren ESTE formulario con todo el carrito.
 */
export const CART_TRIGGERS = '[data-pd-rsi-cart], a[href*="pd_cod=1"], [data-cod-open-cart]';
/** Botones que deja Releasit en el tema (aunque ya no se use): abren ESTE formulario. */
const RELEASIT = '#rsi_buy_now_button, .rsi_animation_shake, [data-rsi-cod-button], ._rsi-buy-now-button-app-block-hook button';
const onCartPage = () => /\/cart\/?$/.test(location.pathname);

/** Formulario del producto de la página: el mismo que abre nuestro botón fijo. */
function openProductForm(): boolean {
  const host = [...document.querySelectorAll<HTMLElement>('[data-cod-form][data-cod-rendered="button"]')]
    .find((el) => el.dataset.cart !== 'true' && el.shadowRoot?.querySelector('.cod-trigger'));
  const btn = host?.shadowRoot?.querySelector<HTMLElement>('.cod-trigger');
  if (!btn) return false;
  btn.click();
  return true;
}
let cartOpening = false;
async function openCartForm(): Promise<void> {
  if (cartOpening) return;
  cartOpening = true;
  try {
    const lines = await readCart();
    if (!lines.length) return;
    const seen = new Set<string>();
    for (const l of lines) {
      if (seen.has(l.productId)) continue;
      seen.add(l.productId);
      let config: WidgetConfig;
      try { config = await api.config(l.productId, l.variantId); } catch { continue; }
      openModal(null, config, (root) => renderCartInto(root, config));
      try { api.track(config.formId, 'view', config.formVersionId); } catch { /* no bloquea */ }
      fireCheckoutPixel(config);
      return;
    }
  } catch { /* sin carrito: no se abre nada */ } finally {
    cartOpening = false;
  }
}

/** Modal para el modo popup. El formulario se monta fresco cada apertura. */
/**
 * Formularios cerrados sin pedir: si el cliente cierra sin querer y lo vuelve a
 * abrir, encuentra lo que ya había escrito (nombre, teléfono, dirección…).
 */
const keptForms = new Map<string, HTMLElement>();
const keptRoots = new WeakSet<HTMLElement>();

function openModal(shadow: ShadowRoot | null, config: WidgetConfig, renderInto: (el: HTMLElement) => void, keepKey?: string): void {
  // La ventana va en su propio contenedor AL FINAL DE LA PÁGINA (no dentro de la
  // sección del tema): las animaciones/transformaciones del tema podían dejarla
  // atrapada debajo de otras capas («se ve pero no se puede tocar»).
  document.querySelectorAll('[data-cod-modal]').forEach((el) => el.remove());
  const portal = document.createElement('div');
  portal.setAttribute('data-cod-modal', '');
  portal.style.cssText = 'position:fixed;inset:0;z-index:2147483600;display:block !important;';
  const pshadow = portal.attachShadow({ mode: 'open' });
  // Los mismos estilos (y colores del diseño) que el botón que la abrió.
  if (shadow) shadow.querySelectorAll('style').forEach((st) => pshadow.appendChild(st.cloneNode(true)));
  else {
    const st = document.createElement('style');
    st.textContent = `:host{${tokensToCss(config.tokens)}}\n${CSS}\n${config.tokens.customCss}`;
    pshadow.appendChild(st);
  }
  document.body.appendChild(portal);

  const overlay = document.createElement('div');
  overlay.className = `cod-modal-overlay cod-mode-${config.tokens.display ?? 'sheet'}`;
  // Teclado del celular: la ventana NO se encoge ni se mueve (el teclado sale encima,
  // como en un formulario normal). Si el iPhone desplaza la vista, lo hace él solo:
  // la ventana no lo «persigue» (perseguirlo, un cuadro tarde, se sentía trabado al
  // escribir). Debajo del formulario se deja el alto del teclado (--cod-kb-h) para
  // subir el campo por encima de él, y el campo se centra en la parte que se ve: así
  // el iPhone no tiene que mover nada con cada letra.
  const vv = window.visualViewport;
  let fitRaf = 0, kbH = -1, fitFull = -1;
  const touch = !!window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  // Alto de la pantalla SIN teclado (el más alto visto; se reinicia al girar el teléfono).
  let fullH = Math.round(vv?.height ?? window.innerHeight), fullW = Math.round(vv?.width ?? window.innerWidth);
  overlay.style.setProperty('--cod-full-h', `${fullH}px`); fitFull = fullH;
  const showFocused = () => {
    const el = pshadow.activeElement as HTMLElement | null;
    if (!el || !modal.contains(el) || !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
    const body = modal.querySelector<HTMLElement>('.cod-modal-body');
    if (!body) return;
    const r = el.getBoundingClientRect(), b = body.getBoundingClientRect();
    // Lo que se ve de la ventana: entre su borde de arriba y el teclado.
    const top = Math.max(b.top, vv ? vv.offsetTop : 0);
    const bottom = Math.min(b.bottom, vv ? vv.offsetTop + vv.height : window.innerHeight);
    if (r.top < top + 8 || r.bottom > bottom - 8) body.scrollTop += (r.top + r.height / 2) - (top + (bottom - top) / 2);
  };
  const fit = () => {
    if (!vv || fitRaf) return;
    fitRaf = requestAnimationFrame(() => {
      fitRaf = 0;
      const h = Math.round(vv.height), w = Math.round(vv.width);
      if (Math.abs(w - fullW) > 40) { fullW = w; fullH = h; } // giró el teléfono
      // Solo en pantallas táctiles una bajada grande es el teclado; si no, la ventana
      // sigue el tamaño de la pantalla (p. ej. al achicar la del computador).
      const open = touch && h < fullH - 120 && h < fullH * 0.8;
      if (!open) fullH = h;
      if (fullH !== fitFull) { fitFull = fullH; overlay.style.setProperty('--cod-full-h', `${fullH}px`); }
      const k = open ? fullH - h : 0;
      if (k !== kbH) {
        const opened = k > 0 && kbH <= 0;
        kbH = k;
        overlay.style.setProperty('--cod-kb-h', `${k}px`);
        overlay.classList.toggle('cod-kb-open', k > 0);
        if (opened) requestAnimationFrame(showFocused);
      }
    });
  };
  vv?.addEventListener('resize', fit, { passive: true });
  // Con el teclado ya abierto, al pasar a otro campo también queda a la vista.
  overlay.addEventListener('focusin', () => { if (kbH > 0) window.setTimeout(showFocused, 280); });
  const pausedHosts = [...document.querySelectorAll<HTMLElement>('[data-cod-form]')];
  pausedHosts.forEach((h) => h.setAttribute('data-cod-paused', ''));

  const modal = document.createElement('div');
  modal.className = 'cod-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.innerHTML = `<div class="cod-modal-head"><span class="cod-modal-title">${(config.tokens.submit.text || '').replace(/[<>&"]/g, '')}</span>`
    + `<button type="button" class="cod-modal-close" aria-label="Cerrar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`
    + `<div class="cod-modal-body"></div>`;
  overlay.appendChild(modal);
  pshadow.appendChild(overlay);
  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  // La página queda detrás, tapada: sus animaciones (burbujas, barras, flotantes…)
  // se detienen mientras la ventana está abierta. Cada cuadro de esas animaciones
  // hacía que el celular recalculara la página entera y escribir se trababa.
  // Vuelven tal cual al cerrar.
  let pagePause = document.getElementById('cod-page-pause');
  if (!pagePause) {
    pagePause = document.createElement('style');
    pagePause.id = 'cod-page-pause';
    pagePause.textContent = 'body>:not([data-cod-modal]),body>:not([data-cod-modal]) *,body>:not([data-cod-modal]) *::before,body>:not([data-cod-modal]) *::after{animation-play-state:paused!important}';
    document.head.appendChild(pagePause);
  }

  requestAnimationFrame(() => overlay.classList.add('cod-open'));

  // «Atrás» del teléfono con el formulario abierto: cierra el formulario y el
  // cliente sigue en la página del producto (antes salía de la página).
  let pushed = false;
  try { history.pushState({ ...(history.state ?? {}), codModal: true }, ''); pushed = true; } catch { /* sin historial */ }
  // «Antes de irte»: cada intento de cerrar pregunta primero (oferta y encuesta).
  let exitFlow: { intercept: () => boolean } | null = null;
  const attempt = (fromBack = false) => {
    if (!closed && exitFlow?.intercept()) {
      // «Atrás» ya quitó la entrada del historial: se vuelve a poner para que
      // el siguiente «Atrás» siga cerrando la ventana (no la página).
      if (fromBack && pushed) { try { history.pushState({ ...(history.state ?? {}), codModal: true }, ''); } catch { /* nada */ } }
      return;
    }
    close(fromBack);
  };
  const onPop = () => attempt(true);
  if (pushed) window.addEventListener('popstate', onPop);

  let closed = false;
  const close = (fromBack = false) => {
    if (closed) return;
    closed = true;
    window.removeEventListener('popstate', onPop);
    // Cerrado con la X, tocando fuera o con Escape: se quita la entrada que se añadió.
    if (pushed && !fromBack && (history.state as { codModal?: boolean } | null)?.codModal) {
      try { history.back(); } catch { /* nada */ }
    }
    if (keepKey && formRoot.isConnected && !formRoot.querySelector('.cod-done')) {
      keptForms.set(keepKey, formRoot);
      keptRoots.add(formRoot);
    } else if (keepKey) keptForms.delete(keepKey);
    overlay.classList.remove('cod-open');
    document.body.style.overflow = prevOverflow;
    document.getElementById('cod-page-pause')?.remove();
    document.removeEventListener('keydown', esc);
    vv?.removeEventListener('resize', fit);
    if (fitRaf) cancelAnimationFrame(fitRaf);
    pausedHosts.forEach((h) => h.removeAttribute('data-cod-paused'));
    setTimeout(() => portal.remove(), 250);
  };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') attempt(); };
  overlay.addEventListener('click', (e) => { if (e.target === overlay) attempt(); });
  modal.querySelector('.cod-modal-close')!.addEventListener('click', () => attempt());
  document.addEventListener('keydown', esc);

  const kept = keepKey ? keptForms.get(keepKey) : undefined;
  const formRoot = kept ?? document.createElement('div');
  if (!kept) formRoot.className = 'cod-root';
  const body = modal.querySelector<HTMLElement>('.cod-modal-body')!;
  body.appendChild(formRoot);
  if (kept) {
    keptForms.delete(keepKey!);
    keptRoots.delete(kept);
    // Se cerró desde una pantalla de «Antes de irte» (encuesta, gracias, «No,
    // gracias»): el formulario quedó oculto detrás de ella. Se vuelve a mostrar.
    kept.style.display = '';
    (kept as HTMLElement & { codSync?: () => void }).codSync?.();
  } else {
    renderInto(formRoot);
  }

  const exitCfg = config.settings.exitIntent;
  if (exitCfg && (exitCfg.offer.enabled || exitCfg.survey.enabled)) {
    const layer = document.createElement('div');
    layer.className = 'cod-root cod-exit-layer';
    layer.hidden = true;
    body.insertBefore(layer, formRoot);
    void import('./ui/exit').then(({ createExitFlow }) => {
      if (closed) return;
      exitFlow = createExitFlow({
        cfg: exitCfg,
        layer,
        formRoot,
        hooks: () => {
          const host = formRoot.matches('[data-cod-exit]') ? formRoot : formRoot.querySelector<HTMLElement>('[data-cod-exit]');
          return (host as (HTMLElement & { codExit?: import('./ui/exit').ExitHooks }) | null)?.codExit;
        },
        close: () => close(),
      });
    }).catch(() => undefined);
  }
}

export interface QuoteInput {
  formId: string; variantId: string; qty: number;
  province: string | null; discountCode: string | null; addonIds: string[];
  cart?: { variantId: string; qty: number }[];
  cartToken?: string;
  cartTotalCents?: number;
  exitGift?: string;
}

/** Estado del formulario. Deliberadamente simple: sin framework, sin peso. */
export class FormState {
  values: Record<string, string> = {};
  qty = 1;
  /** La cantidad la eligió el cliente en la página (oferta o selector del tema). */
  qtyFromPage = false;
  /** La página tiene su propia caja de ofertas: el formulario no las repite. */
  pageManagesQty = false;
  /** Pedido desde el carrito: todas sus líneas (si no, el producto del formulario). */
  cart: { variantId: string; qty: number }[] | null = null;
  cartToken = '';
  cartTotalCents = 0;
  private qtyListeners: ((q: number) => void)[] = [];
  location: SubmitRequest['location'] = null;
  discountCode: string | null = null;
  /** Regalo elegido en «Antes de irte» (id). Si es un descuento, reemplaza el cupón. */
  exitGift: string | null = null;
  exitGiftIsDiscount = false;
  acceptedAddons: { id: string; variantId: string | null; qty: number }[] = [];
  /** Extras que el servidor ya no cobra (p. ej. hoy no es su día): no se muestran más. */
  closedAddons = new Set<string>();
  readonly idempotencyKey: string;
  /**
   * Variante que se pide. Empieza con la de la página al cargar y sigue al
   * cliente si elige otra talla/color en la página (validada por el servidor).
   */
  variantId: string;
  /** Producto del formulario (para validar la variante elegida en la página). */
  productId = '';
  /** Precio de la variante elegida (para las tarjetas de cantidad). */
  unitPriceCents: number;
  private variantListeners: (() => void)[] = [];

  /** Última cotización del servidor (precio real, descuento validado). */
  quote: QuoteResponse | null = null;
  /** Quién cotiza: la API en la tienda; un cálculo local en la vista previa del panel. */
  quoter: (r: QuoteInput) => Promise<QuoteResponse> = (r) => api.quote(r);
  private quoteListeners: ((q: QuoteResponse | null) => void)[] = [];
  /** La cotización mostrada es un cálculo del navegador (la del servidor viene en camino). */
  quoteEstimated = false;
  private quoteRetries = 0;
  private quoteKey = '';
  private quoteTimer = 0;
  readonly startedAt = Date.now();
  /** Reloj interno que no cambia aunque la hora del celular esté mal. */
  readonly startedPerf = performance.now();
  /** Veces que tocó «Finalizar pedido» y no se hizo el pedido (para «¿Necesitas ayuda?»). */
  failedSubmits = 0;
  private failListeners: ((missing: string[]) => void)[] = [];
  onSubmitFail(fn: (missing: string[]) => void): void { this.failListeners.push(fn); }
  /** Este cliente no puede pedir (bloqueado): no se le muestra «¿Necesitas ayuda?». */
  noHelp = false;
  private noHelpListeners: (() => void)[] = [];
  onNoHelp(fn: () => void): void { this.noHelpListeners.push(fn); }
  markNoHelp(): void {
    if (this.noHelp) return;
    this.noHelp = true;
    this.noHelpListeners.forEach((fn) => { try { fn(); } catch { /* nunca bloquea */ } });
  }
  /** `missing`: las claves de los campos que faltaron (vacío si falló el envío). */
  submitFailed(missing: string[] = []): void {
    this.failedSubmits += 1;
    this.failListeners.forEach((fn) => { try { fn(missing); } catch { /* nunca bloquea */ } });
  }

  /** Pedido abandonado: se apaga en la vista previa del panel (nada se guarda). */
  captureLeads = true;
  private leadSent = '';
  private leadTimer = 0;
  /**
   * Pedido abandonado: apenas el WhatsApp está completo se guarda el contacto
   * (aunque no envíe el pedido). Si después corrige el nombre, el número o la
   * dirección, se manda de nuevo (vale lo último). Espera 1 s sin escribir.
   */
  captureLead(): void {
    if (!this.captureLeads) return;
    const digits = (this.values.phone ?? '').replace(/\D/g, '');
    if (digits.length < 10) return;
    // Con cada letra solo se reprograma el envío: el pedido abandonado (cookies del
    // píxel, dirección de la página…) se arma cuando deja de escribir. Leer las cookies
    // con cada letra (lo que se escribe después del WhatsApp, como la dirección) trababa el iPhone.
    clearTimeout(this.leadTimer);
    this.leadTimer = window.setTimeout(() => {
      const v = this.values;
      const name = (v.fullName || [v.firstName, v.lastName].filter(Boolean).join(' ')).trim();
      const body = {
        formId: this.config.formId, sessionId: this.idempotencyKey, phone: v.phone, name: name || undefined,
        province: (v.province || v.provinceCode || '').trim() || undefined, city: (v.city || v.municipality || '').trim() || undefined,
        address: (v.address || v.street || '').trim() || undefined,
        product: this.config.product.title, variantId: this.variantId, qty: this.qty,
        totalCents: this.quote?.totalCents ?? this.unitPriceCents * this.qty, currency: this.quote?.currency,
        // Para el «Inicio de pago» del servidor (mismo id que el del píxel).
        ...metaAttribution(), checkoutEventId: checkoutId(),
      };
      const key = JSON.stringify([body.phone, body.name, body.province, body.city, body.address]);
      if (key === this.leadSent) return;
      this.leadSent = key;
      try { api.lead(body, () => this.markNoHelp()); } catch { /* nunca bloquea */ }
    }, 1000);
  }

  constructor(readonly config: WidgetConfig) {
    // Se genera al ABRIR el formulario, no al enviarlo: un doble-tap en
    // "Finalizar" manda la misma clave y el backend devuelve el mismo pedido.
    this.idempotencyKey = crypto.randomUUID();
    this.variantId = config.product.variantId;
    this.unitPriceCents = config.product.unitPriceCents;

    for (const f of config.fields) {
      if (f.defaultValue) this.values[f.key] = f.defaultValue;
    }
  }

  onQuote(fn: (q: QuoteResponse | null) => void) { this.quoteListeners.push(fn); }

  /**
   * El precio de lo elegido AHORA, calculado en el navegador con las mismas reglas
   * que el servidor (@cod/pricing): así el botón y el resumen cambian al instante
   * al tocar otra tarjeta, también con la red lenta del celular. Antes seguían
   * mostrando el precio de la tarjeta anterior (p. ej. «RD$ 2,950» con «1 unidad»
   * marcada) hasta que llegaba la respuesta, o para siempre si la red fallaba.
   * null si no se puede calcular igual que el servidor (cupón, regalo, carrito…):
   * entonces no se muestra precio hasta que responda.
   */
  private estimate(input: QuoteInput): QuoteResponse | null {
    if (this.cart || input.exitGift || input.discountCode || !(this.unitPriceCents > 0)) return null;
    const st = this.config.settings;
    const province = input.province;
    let addonsCents = 0;
    for (const a of this.acceptedAddons) {
      const c = this.config.addons.find((x) => x.id === a.id);
      if (!c || !(c.priceCents > 0)) return null;
      if (!provinceAllows(c.provinces, province)) continue; // el servidor no lo cobra en esa provincia
      addonsCents += c.priceCents * c.qty;
    }
    return localQuote({
      qty: input.qty,
      unitPriceCents: this.unitPriceCents,
      currency: st.currency,
      offers: this.config.offers.filter((o) => provinceAllows(o.provinces, province)),
      defaultShippingCents: st.defaultShippingCents,
      freeShippingOverCents: st.freeShippingOverCents,
      provinceShippingCents: province && st.shippingByProvince?.[province] != null ? st.shippingByProvince[province]! : null,
      codFeeCents: st.codFeeCents,
      discount: null,
      addonsCents,
    });
  }

  onQtyChange(fn: (q: number) => void) { this.qtyListeners.push(fn); }

  onVariantChange(fn: () => void) { this.variantListeners.push(fn); }

  /** Provincia del cliente: la que eligió a mano o la del mapa (null si aún no). */
  province(): string | null {
    return this.values.province || this.values.provinceCode || null;
  }
  /** Ofertas y extras que se ven ahora (cambia con la provincia). */
  shownKey = '';
  /** Ya se aplicó la tarjeta «marcada de inicio» (solo una vez, al abrir). */
  preselectDone = false;

  /** El cliente eligió otra variante en la página: el pedido y el precio la siguen. */
  setVariant(variantId: string, unitPriceCents: number): void {
    if (variantId === this.variantId) return;
    this.variantId = variantId;
    this.unitPriceCents = unitPriceCents;
    this.variantListeners.forEach((fn) => fn());
    this.requestQuote();
  }

  /** Cambio de cantidad que viene de la página (no de las tarjetas del formulario). */
  setQtyFromPage(q: number): void {
    if (q === this.qty) return;
    this.qty = q;
    this.qtyFromPage = true;
    this.qtyListeners.forEach((fn) => fn(q));
  }

  private quoteInput(discountCode = this.discountCode): QuoteInput {
    return {
      ...(this.exitGift ? { exitGift: this.exitGift } : {}),
      formId: this.config.formId,
      variantId: this.variantId,
      qty: this.qty,
      province: this.province(),
      discountCode,
      addonIds: this.acceptedAddons.map((a) => a.id),
      ...(this.cart ? { cart: this.cart, cartToken: this.cartToken, cartTotalCents: this.cartTotalCents } : {}),
    };
  }

  /** Recotiza (con pausa de 300 ms) solo si cambió algo que afecta al precio. */
  private quoteSeq = 0;
  requestQuote(): void {
    const key = JSON.stringify(this.quoteInput());
    if (key === this.quoteKey) return;
    this.quoteKey = key;
    window.clearTimeout(this.quoteTimer);
    // Lo que se ve cambia YA: el cálculo del navegador, o nada si no se puede
    // calcular (nunca el precio de lo que el cliente ya no tiene elegido).
    const est = this.estimate(this.quoteInput());
    this.quote = est;
    this.quoteEstimated = !!est;
    this.quoteListeners.forEach((fn) => fn(est));
    this.quoteTimer = window.setTimeout(() => {
      // Solo vale la respuesta de la ÚLTIMA cotización: en el móvil pueden llegar
      // desordenadas y el botón mostraría un total viejo (p. ej. con un extra ya quitado).
      const seq = ++this.quoteSeq;
      const input = this.quoteInput();
      this.quoter(input)
        .then((q) => {
          if (seq !== this.quoteSeq) return;
          this.quoteRetries = 0;
          this.quoteEstimated = false;
          // Un extra marcado que el servidor ya no cobra se quita a la vista: el
          // cliente nunca cree que lleva algo que no va en el pedido.
          if (Array.isArray(q.addonIds)) {
            for (const id of input.addonIds ?? []) if (!q.addonIds.includes(id)) this.closedAddons.add(id);
          }
          this.quote = q;
          this.quoteListeners.forEach((fn) => fn(q));
        })
        .catch(() => {
          // El precio es informativo: nunca bloquea. Se queda el cálculo del
          // navegador (o nada) y se reintenta un par de veces.
          if (seq !== this.quoteSeq) return;
          this.quoteKey = '';
          if (this.quoteRetries++ < 3) window.setTimeout(() => { if (seq === this.quoteSeq) this.requestQuote(); }, 1500 * this.quoteRetries);
        });
    }, 120);
  }

  /** Valida un código en el servidor. Devuelve la cotización con o sin el descuento aplicado. */
  async applyDiscount(code: string | null): Promise<QuoteResponse> {
    const seq = ++this.quoteSeq;
    window.clearTimeout(this.quoteTimer);
    const q = await this.quoter(this.quoteInput(code));
    if (seq !== this.quoteSeq) return q;
    this.discountCode = q.appliedDiscount ? q.appliedDiscount.code : null;
    this.quote = q;
    this.quoteKey = JSON.stringify(this.quoteInput());
    this.quoteListeners.forEach((fn) => fn(q));
    return q;
  }

  /** Solo pregunta si un código es válido, sin aplicarlo ni cambiar el precio. */
  async checkDiscount(code: string): Promise<boolean> {
    const q = await this.quoter(this.quoteInput(code));
    return !!q.appliedDiscount;
  }

  /** Cotización de ahora (para «Valor RD$X» de los regalos). */
  async currentQuote(): Promise<QuoteResponse | null> {
    return this.quote ?? this.quoter(this.quoteInput()).catch(() => null);
  }

  /** Pone el regalo de «Antes de irte» y recotiza al momento. */
  setExitGift(id: string, isDiscount: boolean): void {
    this.exitGift = id;
    this.exitGiftIsDiscount = isDiscount;
    if (isDiscount) this.discountCode = null; // el regalo reemplaza el cupón
    this.quoteKey = '';
    this.requestQuote();
  }

  visibleFields() {
    return this.config.fields.filter((f) => isVisible(f, this.values));
  }

  /** Devuelve los errores por campo. Vacío = válido. */
  validate(): Record<string, string> {
    const errors: Record<string, string> = {};
    for (const f of this.visibleFields()) {
      const err = validateField(f, this.values[f.key] ?? '');
      if (err) errors[f.key] = err;
    }
    return errors;
  }
}

async function submit(root: HTMLElement, config: WidgetConfig, state: FormState): Promise<void> {
  const btn = root.querySelector<HTMLButtonElement>('.cod-submit')!;
  const errBox = root.querySelector<HTMLElement>('.cod-form-error')!;

  btn.disabled = true;
  btn.classList.add('cod-loading');
  errBox.textContent = '';

  // Algunos temas cambian la variante sin avisar (solo la dirección o el campo
  // escondido): se revisa justo antes de pedir. Si con eso cambió el precio, no
  // se pide todavía: el cliente ve el total nuevo y vuelve a tocar.
  const priceBefore = state.unitPriceCents;
  await followPageVariant(state.productId, state);
  if (state.unitPriceCents !== priceBefore) {
    btn.disabled = false;
    btn.classList.remove('cod-loading');
    errBox.textContent = 'Actualizamos el precio según la opción que elegiste. Revisa el total y toca de nuevo para pedir.';
    return;
  }

  // Los extras que se envían son EXACTAMENTE los que el cliente ve marcados
  // (también cuando ya no se ve ninguno: un extra escondido no entra al pedido).
  const addonEls = root.querySelectorAll<HTMLElement>('[data-addon-id]');
  if (config.addons.length) {
    const on = new Set([...addonEls]
      .filter((el) => el.classList.contains('cod-upsell-on') || !!el.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked)
      .map((el) => el.dataset.addonId!));
    state.acceptedAddons = config.addons.filter((a) => on.has(a.id)).map((a) => ({ id: a.id, variantId: a.variantId, qty: a.qty }));
  }

  const payload: SubmitRequest = {
    formId: config.formId,
    formVersionId: config.formVersionId,
    idempotencyKey: state.idempotencyKey,
    variantId: state.variantId,
    qty: state.qty,
    discountCode: state.exitGiftIsDiscount ? null : state.discountCode,
    ...(state.exitGift ? { exitGift: state.exitGift } : {}),
    acceptedAddons: state.acceptedAddons,
    fields: state.values,
    ...(state.cart ? { cart: state.cart, cartToken: state.cartToken, cartTotalCents: state.cartTotalCents } : {}),
    location: state.location,
    startedAt: state.startedAt,
    fillMs: Math.max(0, Math.round(performance.now() - state.startedPerf)),
    hp: '', // honeypot: si un bot lo rellena, el backend rechaza
    attribution: metaAttribution(),
  };

  try {
    const res = await api.submit(payload, () => {
      errBox.textContent = 'Sin señal. Tu pedido se enviará solo apenas vuelva tu internet.';
    });
    errBox.textContent = '';
    if (state.cart) clearCart();
    try { api.track(config.formId, 'submit_attempt', state.idempotencyKey); } catch { /* no bloquea */ }
    announce('figui:cod-order'); // antes: la confirmación puede llevar a WhatsApp
    showConfirmation(root, res, state.idempotencyKey);
  } catch (e) {
    btn.disabled = false;
    btn.classList.remove('cod-loading');
    errBox.textContent =
      e instanceof ApiError ? e.message : 'No pudimos enviar tu pedido. Inténtalo de nuevo.';
    errBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // No puede pedir (bloqueado): sin «¿Necesitas ayuda?».
    if (e instanceof ApiError && e.code === 'blocked') state.markNoHelp();
    state.submitFailed();
  }
}

/**
 * Pantalla final. SIN resumen: ni producto, ni cantidad, ni total, ni descuentos.
 * El texto (título y mensaje) se edita desde Figui («Después del pedido»).
 *
 * Destino, según lo que eligió la tienda:
 *   - 'whatsapp' → abre WhatsApp con el mensaje ya escrito y la página queda en
 *                  «Estado del pedido»: si el cliente vuelve al navegador, está ahí.
 *   - 'thankyou' → la página «Estado del pedido» de Shopify (o la de gracias si
 *                  el pedido aún no está listo).
 *   - 'none'     → se queda en la confirmación.
 * Sin botones: todo pasa solo.
 */
function showConfirmation(root: HTMLElement, res: import('@cod/contracts').SubmitResponse, key: string): void {
  const goWhatsapp = res.redirectTarget === 'whatsapp' && !!res.whatsappUrl;
  const willRedirect = goWhatsapp || res.redirectTarget === 'thankyou';

  // Píxel de compra (client-side). Mismo eventId que el CAPI → Meta deduplica.
  // El server-side es el que cuenta; este cubre a quien no tenga ad-blocker.
  if (res.purchasePixel) firePurchasePixel(res.purchasePixel);

  root.innerHTML = `
    <div class="cod-done">
      <div class="cod-done-tick">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8"
             stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
      </div>
      <h3>${escapeHtml(res.title)}</h3>
      ${res.message ? `<p>${escapeHtml(res.message)}</p>` : ''}
      ${willRedirect
        ? `<div class="cod-done-bar"><span style="animation-duration:${res.redirectDelayMs}ms"></span></div>`
        : ''}
    </div>`;

  root.querySelector('.cod-done')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (!willRedirect) return;

  // El pedido se crea en Shopify en 1-2 segundos: mientras corre la barra se
  // pide el enlace de «Estado del pedido».
  const statusUrl = waitForStatusUrl(res.submissionId, key, Math.max(res.redirectDelayMs, 2500) + 6000);
  const delay = new Promise((r) => window.setTimeout(r, res.redirectDelayMs));

  void Promise.all([statusUrl.peek(Math.max(res.redirectDelayMs, 2500)), delay]).then(([url]) => {
    if (!goWhatsapp) {
      window.location.assign(url || res.redirectUrl);
      return;
    }
    // WhatsApp + «Estado del pedido»: al volver al navegador, el cliente queda ahí.
    const toStatus = (u: string | null) => {
      if (!u) return;
      try {
        const t = new URL(u, location.href);
        // Mismo dominio: la entrada actual del historial pasa a ser «Estado del pedido».
        if (t.origin === location.origin) history.replaceState(history.state, '', t.pathname + t.search + t.hash);
      } catch { /* sin cambios */ }
      // Volvió de WhatsApp a esta pestaña (o con «atrás»): se muestra el estado del pedido.
      let wasHidden = document.visibilityState === 'hidden';
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') wasHidden = true;
        else if (wasHidden) window.location.replace(u);
      });
      window.addEventListener('pageshow', (e) => { if (e.persisted) window.location.replace(u); });
    };
    if (url) toStatus(url);
    else void statusUrl.done.then(toStatus);
    window.location.assign(res.whatsappUrl!);
  });
}

/** Pregunta por el enlace de «Estado del pedido» hasta que exista (o se acabe el tiempo). */
function waitForStatusUrl(submissionId: string, key: string, maxMs: number): {
  done: Promise<string | null>;
  peek: (ms: number) => Promise<string | null>;
} {
  const until = Date.now() + maxMs;
  const done = (async () => {
    while (Date.now() < until) {
      try {
        const r = await api.orderStatus(submissionId, key);
        if (r.ready && r.url) return r.url;
      } catch { /* se reintenta */ }
      await new Promise((r) => window.setTimeout(r, 700));
    }
    return null;
  })();
  return {
    done,
    peek: (ms) => Promise.race([done, new Promise<null>((r) => window.setTimeout(() => r(null), ms))]),
  };
}

/** Cookies de Meta (_fbp/_fbc) y la página: así Meta une la compra con el anuncio. */
function metaAttribution(): { fbp?: string; fbc?: string; url?: string } {
  try {
    const ck = (n: string) => document.cookie.split('; ').find((c) => c.startsWith(n + '='))?.slice(n.length + 1);
    let fbc = ck('_fbc');
    const fbclid = new URLSearchParams(location.search).get('fbclid');
    if (!fbc && fbclid) fbc = `fb.1.${Date.now()}.${fbclid}`;
    return { fbp: ck('_fbp') || undefined, fbc: fbc || undefined, url: location.href.slice(0, 1000) };
  } catch {
    return {};
  }
}

/** Carga el píxel de Meta si el tema no lo tiene (solo con el ID que puso la tienda). */
function ensureFbq(pixelId: string): ((...a: unknown[]) => void) | null {
  const w = window as unknown as { fbq?: (...a: unknown[]) => void; __codFbqInit?: Record<string, boolean> };
  if (!w.fbq) {
    (function (f: any, b, e, v) {
      if (f.fbq) return; const n: any = (f.fbq = function () {
        n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
      });
      if (!f._fbq) f._fbq = n; n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
      const t = b.createElement(e) as HTMLScriptElement; t.async = true; t.src = v;
      const s = b.getElementsByTagName(e)[0]!; s.parentNode!.insertBefore(t, s);
    })(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
  }
  w.__codFbqInit ??= {};
  if (!w.__codFbqInit[pixelId]) { w.__codFbqInit[pixelId] = true; w.fbq!('init', pixelId); }
  return w.fbq ?? null;
}

/**
 * Píxeles de Meta que la tienda ya tiene puestos con la app «Facebook e
 * Instagram» de Shopify. Shopify los escribe en la página (webPixelsConfigList,
 * `"pixel_id":"…","pixel_type":"facebook_pixel"`), pero los corre aislados: el
 * formulario no los ve. Así, sin configurar nada, la compra del formulario le
 * llega al mismo píxel (como hacen otras apps de pago contra entrega).
 */
let shopifyPixelsCache: string[] | null = null;
function shopifyMetaPixels(): string[] {
  if (shopifyPixelsCache) return shopifyPixelsCache;
  const found = new Set<string>();
  try {
    const re = /\\?"pixel_id\\?"\s*:\s*\\?"(\d{6,20})\\?"\s*,\s*\\?"pixel_type\\?"\s*:\s*\\?"facebook_pixel/g;
    for (const s of Array.from(document.scripts)) {
      if (s.src) continue;
      const text = s.textContent ?? '';
      if (!text.includes('pixel_id')) continue;
      for (const m of text.matchAll(re)) found.add(m[1]!);
    }
  } catch { /* nada */ }
  shopifyPixelsCache = Array.from(found).slice(0, 5);
  return shopifyPixelsCache;
}

/** Píxeles de Meta a los que va el evento: el que puso la tienda en Ajustes y los de la app de Shopify. */
function metaPixelIds(configured: string | null | undefined, extra: string[] = []): string[] {
  // Solo números: «1005… » con un espacio sería otro píxel y la compra saldría dos veces.
  const ids = [configured, ...extra].map((v) => String(v ?? '').replace(/\D/g, '')).filter(Boolean);
  return Array.from(new Set([...ids, ...shopifyMetaPixels()]));
}

/** Envía el evento a cada píxel por separado (sin tocar otros píxeles que tenga el tema). */
function trackMeta(
  ids: string[], event: string, data: Record<string, unknown>, opts?: Record<string, unknown>, userData?: Record<string, string>,
): void {
  for (const id of ids) {
    const fbq = ensureFbq(id);
    if (!fbq) continue;
    // Coincidencia avanzada: los datos del cliente (ya cifrados) van con el evento.
    if (userData && Object.keys(userData).length) fbq('init', id, userData);
    fbq('trackSingle', id, event, data, ...(opts ? [opts] : []));
  }
}

/** id del «Inicio de pago» de esta visita: el píxel y el servidor usan el mismo. */
let checkoutEventId = '';
function checkoutId(): string {
  if (!checkoutEventId) {
    try { checkoutEventId = `ic-${crypto.randomUUID()}`; } catch { checkoutEventId = `ic-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
  }
  return checkoutEventId;
}

/** «Inicio de pago» en Meta al abrir el formulario (una vez por página). */
let checkoutFired = false;
/**
 * Avisa a la página que el formulario se abrió o que el pedido quedó hecho
 * (figui:cod-open / figui:cod-order). Lo escucha el mapa de calor de Figui
 * para saber de dónde vienen los que abren el formulario y los que compran.
 */
function announce(name: 'figui:cod-open' | 'figui:cod-order'): void {
  try { document.dispatchEvent(new CustomEvent(name)); } catch { /* nunca bloquea */ }
}

function fireCheckoutPixel(config: WidgetConfig): void {
  announce('figui:cod-open');
  try {
    const ids = metaPixelIds(config.settings.tracking.metaPixelId, (config.settings.tracking.extraMetaPixels ?? []).map((p) => p.pixelId));
    if (!ids.length || checkoutFired) return;
    checkoutFired = true;
    trackMeta(ids, 'InitiateCheckout', { currency: config.settings.currency, value: (config.product?.unitPriceCents ?? 0) / 100 }, { eventID: checkoutId() });
  } catch { /* nunca bloquea el formulario */ }
}

/**
 * Dispara el evento de compra en los píxeles del navegador que el merchant
 * haya configurado. Si el píxel base (fbq/ttq) no está cargado en el tema, lo
 * inicializamos al vuelo con su ID. `eventID` va compartido con el CAPI.
 */
function firePurchasePixel(p: NonNullable<import('@cod/contracts').SubmitResponse['purchasePixel']>): void {
  const value = p.valueCents / 100;

  try {
    const metaIds = metaPixelIds(p.metaPixelId, p.extraMetaPixelIds ?? []);
    if (metaIds.length) trackMeta(metaIds, p.eventName, { currency: p.currency, value }, { eventID: p.eventId }, p.userData);

    if (p.tiktokPixelId) {
      const w = window as unknown as { ttq?: { track: (...a: unknown[]) => void } };
      w.ttq?.track('CompletePayment', { currency: p.currency, value, event_id: p.eventId });
    }
  } catch {
    // Un fallo del píxel del navegador JAMÁS bloquea la confirmación:
    // el CAPI server-side ya registró la compra.
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

/* ── Auto-montaje desde la Theme App Extension ── */
declare global {
  interface Window { CodForm?: { mount: typeof mount } }
}

/**
 * Botón fijo automático: lo pone justo debajo del «Agregar al carrito» del
 * tema (como las apps COD conocidas), sin que el comerciante tenga que añadir
 * un bloque. Si ya puso un bloque a mano, no se duplica.
 */
function autoPlace(): void {
  // Si el comerciante puso su propio bloque, manda ese: fuera el automático.
  placeCartButtons();
  const manualShown = () => fixedHosts().some((el) => !el.dataset.codAuto && el.getClientRects().length > 0);
  if (manualShown()) document.querySelectorAll('[data-cod-auto]').forEach((el) => el.remove());
  document.querySelectorAll<HTMLElement>('[data-cod-autoplace]').forEach((marker) => {
    if (manualShown()) { marker.remove(); return; }
    const anchor = findBuyAnchor((marker.dataset.variantId ?? '').replace(/\D/g, ''));
    if (!anchor) return; // se reintenta cuando el tema termine de cargar
    const el = document.createElement('div');
    el.setAttribute('data-cod-form', '');
    el.dataset.mode = 'popup';
    el.dataset.codAuto = '1';
    el.dataset.productId = marker.dataset.productId ?? '';
    el.dataset.variantId = marker.dataset.variantId ?? '';
    el.style.margin = '10px 0';
    anchor.insertAdjacentElement('afterend', el);
    marker.remove();
  });
}

/** Botones «Pagar» / «Checkout» del tema (página del carrito y carrito lateral). */
const CHECKOUT = 'button[name="checkout"], input[name="checkout"], button#checkout, a[href$="/checkout"]';

/**
 * Botón del carrito: debajo del botón de pagar del tema, en la página del
 * carrito y en el carrito lateral. Abre el formulario con TODO el carrito.
 */
function placeCartButtons(): void {
  if (!DIRECT?.cartButton) return;
  if (onCartPage()) placeOnCartPage();
  document.querySelectorAll<HTMLElement>(CHECKOUT).forEach((btn) => {
    if (btn.closest('[data-cod-form], [data-cod-modal]')) return;
    // Si el botón va en una fila (junto a otros), el nuestro va debajo de la fila.
    const parent = btn.parentElement;
    const row = parent && parent.tagName !== 'FORM' && getComputedStyle(parent).display.includes('flex')
      && !getComputedStyle(parent).flexDirection.startsWith('column');
    const anchor = row ? parent! : btn;
    const next = anchor.nextElementSibling as HTMLElement | null;
    if (next?.dataset.cart === 'true') return;
    // Un solo botón nuestro por contenedor (algunos temas tienen dos «Pagar»).
    if (anchor.parentElement?.querySelector(':scope > [data-cod-form][data-cart="true"]')) return;
    const el = document.createElement('div');
    el.setAttribute('data-cod-form', '');
    el.dataset.mode = 'popup';
    el.dataset.cart = 'true';
    el.style.cssText = 'display:block;width:100%;margin:10px 0 0;';
    anchor.insertAdjacentElement('afterend', el);
  });
}

/**
 * Página del carrito sin botón «Pagar» propio (temas hechos para otra app de
 * pago contra entrega): nuestro botón va debajo del TOTAL del carrito, donde
 * esa app ponía el suyo. Si la otra app sigue puesta y muestra su botón, no se
 * duplica: ese botón ya abre este formulario.
 */
function placeOnCartPage(): void {
  const shown = (e: Element) => e.getClientRects().length > 0;
  const ours = document.querySelector<HTMLElement>('[data-cod-cart-page]');
  const theirs = [...document.querySelectorAll(RELEASIT)].some((b) => shown(b) && !b.closest('[data-cod-form]'));
  const checkout = [...document.querySelectorAll(CHECKOUT)].some((b) => shown(b) && !b.closest('[data-cod-form], [data-cod-modal]'));
  if (theirs || checkout) { ours?.remove(); return; }
  if (ours?.isConnected) return;
  const total = document.querySelector('[data-mc-total], .mc-total__val, .totals__total-value, [data-cart-total], .cart__total, .cart-subtotal__price');
  // El hueco donde iba el botón de la otra app; si no, debajo de la fila del total.
  const anchor = document.querySelector<HTMLElement>('.rsi-app-block-container')?.closest<HTMLElement>('.mc-appblock')
    ?? document.querySelector<HTMLElement>('.rsi-app-block-container')
    ?? document.querySelector<HTMLElement>('.mc-summary .mc-total')
    ?? total?.parentElement?.closest<HTMLElement>('.mc-total, .totals, .cart__totals, .cart-subtotal, .totals__total')
    ?? total?.parentElement
    ?? null;
  if (!anchor) return;
  const el = document.createElement('div');
  el.setAttribute('data-cod-form', '');
  el.dataset.mode = 'popup';
  el.dataset.cart = 'true';
  el.dataset.codCartPage = '1';
  el.style.cssText = 'display:block;width:100%;margin:14px 0 4px;';
  anchor.insertAdjacentElement('afterend', el);
}

/**
 * Cantidad elegida en la página del producto (selector del tema o su propia
 * caja de ofertas, que suelen escribir en el campo «quantity» del formulario
 * de compra). null si la página no tiene.
 */
export function pageQuantity(variantId: string): number | null {
  return pageQuantityInfo(variantId)?.qty ?? null;
}

/**
 * Además dice si la cantidad la maneja una caja de ofertas del tema (campo
 * oculto): entonces manda siempre, también cuando el cliente elige 1.
 */
export function pageQuantityInfo(variantId: string): { qty: number; managed: boolean } | null {
  // 1) La caja de ofertas del tema («1 unidad · 2 unidades · 3 unidades» con
  //    precios): la opción marcada manda. No depende de campos escondidos de
  //    otras apps (antes solo funcionaba porque otra app dejaba uno).
  const fromBox = offerBoxQty();
  if (fromBox) return { qty: fromBox, managed: true };
  const variant = variantId.replace(/\D/g, '');
  const forms = [...document.querySelectorAll<HTMLFormElement>('form[action*="/cart/add"]')]
    .filter((f) => !f.closest('[data-cod-form]') && !f.closest(CARD) && f.querySelector('[name="quantity"]'));
  const idOf = (f: HTMLFormElement) => f.querySelector<HTMLInputElement | HTMLSelectElement>('[name="id"]')?.value ?? '';
  const form = forms.find((f) => idOf(f) === variant)
    ?? forms.find((f) => f.closest('main, #MainContent, [id*="main"], [id*="product-information"], [id*="product-template"]'))
    ?? null;
  const input = form?.querySelector<HTMLInputElement | HTMLSelectElement>('[name="quantity"]');
  const q = Math.floor(Number(input?.value));
  if (!input || !Number.isFinite(q) || q < 1 || q > 99) return null;
  return { qty: q, managed: input instanceof HTMLInputElement && input.type === 'hidden' };
}

/**
 * Variante elegida AHORA en la página del producto: el selector de talla/color
 * del tema escribe su id en el campo «id» del formulario de compra (y en la
 * dirección, ?variant=). null si la página no dice otra cosa.
 */
export function pageVariant(): string | null {
  if (!/\/products\//.test(location.pathname)) return null;
  const forms = [...document.querySelectorAll<HTMLFormElement>('form[action*="/cart/add"]')]
    .filter((f) => !f.closest('[data-cod-form], [data-cod-modal]') && !f.closest(CARD));
  const main = forms.find((f) => f.closest('main, #MainContent, [id*="main"], [id*="product-information"], [id*="product-template"]'))
    ?? (forms.length === 1 ? forms[0] : undefined);
  let id = main?.querySelector<HTMLInputElement | HTMLSelectElement>('[name="id"]')?.value ?? '';
  if (!/^\d+$/.test(id)) id = new URLSearchParams(location.search).get('variant') ?? '';
  return /^\d+$/.test(id) ? `gid://shopify/ProductVariant/${id}` : null;
}

/**
 * Si el cliente eligió otra variante en la página, el formulario la sigue. El
 * servidor confirma que la variante es de ESTE producto (si no, se ignora) y da
 * su precio. Así el pedido nunca sale con la talla/color equivocado.
 */
export function followPageVariant(productId: string, state: FormState): Promise<void> {
  const v = state.cart ? null : pageVariant();
  if (!productId || !v || v === state.variantId) return Promise.resolve();
  return api.config(productId, v)
    .then((c) => { if (pageVariant() === v) state.setVariant(c.product.variantId, c.product.unitPriceCents); })
    .catch(() => undefined);
}

/** Opción (radio) de una caja de ofertas: cantidad numérica con un precio en su etiqueta. */
function offerRadio(el: Element | null): HTMLInputElement | null {
  if (!(el instanceof HTMLInputElement) || el.type !== 'radio' || !/^\d{1,2}$/.test(el.value)) return null;
  if (el.closest('[data-cod-form], [data-cod-modal]')) return null;
  const label = el.closest('label') ?? (el.id ? document.querySelector(`label[for="${window.CSS.escape(el.id)}"]`) : null) ?? el.parentElement;
  return label && /(RD\s?\$|US\s?\$|\$|€|£)\s?\d/.test(label.textContent ?? '') ? el : null;
}

/** La última oferta que el cliente marcó en la página (o la marcada de inicio). */
let lastOfferQty: number | null = null;
document.addEventListener('change', (e) => {
  const r = offerRadio(e.target as Element);
  if (r?.checked) lastOfferQty = Number(r.value);
}, true);

function offerBoxQty(): number | null {
  if (lastOfferQty && lastOfferQty >= 1 && lastOfferQty <= 50) return lastOfferQty;
  const checked = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]:checked')]
    .map(offerRadio).filter((r): r is HTMLInputElement => !!r && !r.closest(CARD));
  const r = checked.find((x) => (x.closest('label') ?? x).getClientRects().length > 0) ?? checked[0];
  const q = r ? Number(r.value) : 0;
  return q >= 1 && q <= 50 ? q : null;
}

/** Tarjetas de «productos relacionados», carruseles, etc.: nunca son el sitio. */
const CARD = 'product-card, .card, .card-wrapper, [class*="product-card"], [class*="related"], [class*="recommend"], [id*="related"], [id*="recommend"]';

function findBuyAnchor(variant: string): HTMLElement | null {
  const shown = (e: Element) => e.getClientRects().length > 0;
  const forms = [...document.querySelectorAll<HTMLFormElement>('form[action*="/cart/add"]')].filter((f) =>
    !f.closest('[data-cod-form]') && shown(f)
    && f.querySelector('button[type="submit"], button[name="add"], input[type="submit"]'));
  const idOf = (f: HTMLFormElement) => (f.querySelector<HTMLInputElement | HTMLSelectElement>('[name="id"]')?.value ?? '');
  const form = forms.find((f) => idOf(f) === variant)
    ?? forms.find((f) => !f.closest(CARD) && f.closest('[id*="main"], [id*="product-information"], [id*="product-template"]'))
    ?? null;
  if (form) return form.closest<HTMLElement>('product-form, product-form-component') ?? form;
  // Sin formulario de compra (temas que usaban otra app): debajo de la caja de ofertas.
  const radio = [...document.querySelectorAll('input[type="radio"]')].map(offerRadio)
    .find((r) => r && !r.closest(CARD) && shown(r.closest('label') ?? r));
  const box = radio?.closest<HTMLElement>('[data-pd-offers]') ?? radio?.closest<HTMLElement>('fieldset, [role="radiogroup"]');
  if (box) return box;
  // Sin botón de compra (p. ej. producto agotado en algunos temas): debajo del precio.
  const price = [...document.querySelectorAll<HTMLElement>(
    'main product-price, main .product__price, main [id^="price-"], main .price, #MainContent .price',
  )].find((e) => shown(e) && !e.closest(`[data-cod-form], ${CARD}`));
  return price ?? null;
}

function boot() {
  // Antes de decidir si hay un bloque pegado a mano: que el tema no lo esconda por «vacío».
  document.querySelectorAll<HTMLElement>('[data-cod-form]:not([data-cod-mounted])').forEach(showHost);
  autoPlace();
  document.querySelectorAll<HTMLElement>('[data-cod-form]:not([data-cod-mounted])').forEach((el) => {
    el.dataset.codMounted = '1';
    if (el.dataset.cart === 'true') { void mountCart(el); return; }
    // Código pegado en «Liquid personalizado»: los ids llegan como números.
    if (/^\d+$/.test(el.dataset.productId ?? '')) el.dataset.productId = `gid://shopify/Product/${el.dataset.productId}`;
    if (/^\d+$/.test(el.dataset.variantId ?? '')) el.dataset.variantId = `gid://shopify/ProductVariant/${el.dataset.variantId}`;
    // Sin producto (portada, colecciones…) no hay nada que mostrar.
    if (!/\d+$/.test(el.dataset.variantId ?? '') || !/\d+$/.test(el.dataset.productId ?? '')) { el.remove(); return; }
    void mount({
      productId: el.dataset.productId!,
      variantId: el.dataset.variantId!,
      container: el,
    });
  });
}

/**
 * Botón del carrito: el formulario se busca con un producto del carrito (el
 * primero que tenga formulario). Carrito vacío: no se muestra nada.
 */
async function mountCart(el: HTMLElement): Promise<void> {
  let lines: ShopCartLine[];
  try { lines = await readCart(); } catch { el.remove(); return; }
  if (!lines.length) { el.style.display = 'none'; return; }
  const seen = new Set<string>();
  for (const l of lines) {
    if (seen.has(l.productId)) continue;
    seen.add(l.productId);
    try {
      await api.config(l.productId, l.variantId);
    } catch { continue; }
    el.dataset.productId = l.productId;
    el.dataset.variantId = l.variantId;
    if (!el.isConnected) return;
    await mount({ productId: l.productId, variantId: l.variantId, container: el });
    return;
  }
  el.remove();
}

if (DIRECT?.cartButton) {
  document.addEventListener('click', (e) => {
    const el = e.target as Element | null;
    const cartBtn = el?.closest?.(CART_TRIGGERS);
    const rsiBtn = cartBtn ? null : el?.closest?.(RELEASIT);
    if ((!cartBtn && !rsiBtn) || el?.closest?.('[data-cod-modal]')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    // Ya está abierto: el tema a veces «pulsa» el botón solo varias veces; no se
    // vuelve a abrir (se perdería lo que el cliente está escribiendo).
    if (document.querySelector('[data-cod-modal]')) return;
    // En la página del carrito o con el carrito lateral abierto (un botón de otra
    // app puede quedar ENCIMA del carrito): TODO el carrito.
    // Botón de Releasit en la página de un producto: el formulario de ese producto.
    const fromCart = !!cartBtn || onCartPage() || overlayOpen() || cartOpen()
      || !!el?.closest?.('#pd-cart, .pd-panel, cart-drawer, cart-notification, [id*="CartDrawer"], [class*="cart-drawer"]');
    if (fromCart || !openProductForm()) void openCartForm();
  }, true);
  // Llegó a la página del carrito para pagar contra entrega (/cart?pd_cod=1).
  if (/\/cart\/?$/.test(location.pathname) && /[?&](pd_)?cod=1\b/.test(location.search)) {
    window.setTimeout(() => void openCartForm(), 600);
  }
}

// El cargador pone el botón cuando sabe el producto: lo monta al instante.
if (DIRECT) (DIRECT as { boot?: () => void }).boot = boot;

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
window.addEventListener('load', () => {
  autoPlace(); boot();
  if (/[?&]cod_debug=1/.test(location.search)) setTimeout(showDebug, 2500);
});

function showDebug(): void {
  const shown = (e: Element) => e.getClientRects().length > 0;
  const desc = (e: Element | null) => e ? `<${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}>` : 'ninguno';
  const hosts = [...document.querySelectorAll<HTMLElement>('[data-cod-form]')];
  const marker = document.querySelector<HTMLElement>('[data-cod-autoplace]');
  const lines = [
    `Incrustación «COD Forms»: ${document.querySelector('[data-floating="true"], [data-cod-auto], [data-cod-autoplace]') ? 'activa' : 'NO activa o sin producto'}`,
    `Botón automático: ${document.querySelector('[data-cod-auto]') ? 'puesto' : marker ? 'sin sitio (no encontré «Agregar al carrito» ni el precio)' : 'no pedido / quitado'}`,
    `Sitio elegido: ${desc(findBuyAnchor((marker?.dataset.variantId ?? '').replace(/\D/g, '')))}`,
    `Formularios de compra del tema: ${document.querySelectorAll('form[action*="/cart/add"]').length}`,
    ...hosts.map((h, i) => `#${i + 1} ${h.dataset.floating ? 'flotante' : h.dataset.codAuto ? 'automático' : 'bloque manual'} · muestra: ${h.dataset.codRendered ?? 'nada'} · visible: ${shown(h) ? 'sí' : 'no'} · dentro de ${desc(h.parentElement)}`),
  ];
  const box = document.createElement('pre');
  box.style.cssText = 'position:fixed;top:8px;left:8px;right:8px;z-index:2147483647;background:#111;color:#0f0;font:12px/1.4 monospace;padding:10px;border-radius:8px;white-space:pre-wrap;max-height:60vh;overflow:auto';
  box.textContent = 'COD Forms — diagnóstico\n' + lines.join('\n');
  box.addEventListener('click', () => box.remove());
  document.body.appendChild(box);
  console.log(box.textContent);
}

// Editor del tema (y temas que cargan secciones después): al añadir o recargar
// una sección, su bloque aparece al momento, sin recargar la página.
let bootQueued = false;
const queueBoot = () => {
  if (bootQueued) return;
  bootQueued = true;
  requestAnimationFrame(() => { bootQueued = false; boot(); });
};
new MutationObserver((muts) => {
  for (const m of muts) {
    for (const n of m.addedNodes) {
      if (n instanceof HTMLElement && (n.matches('[data-cod-form]') || n.querySelector('[data-cod-form]'))) { queueBoot(); return; }
      // Carrito lateral que se vuelve a dibujar (al añadir un producto): su «Pagar» nuevo.
      if (DIRECT?.cartButton && n instanceof HTMLElement && (n.matches(CHECKOUT) || n.querySelector(CHECKOUT))) { queueBoot(); return; }
      // Página del carrito que se redibuja (al cambiar cantidades) o botón de otra app que aparece.
      if (DIRECT?.cartButton && n instanceof HTMLElement && onCartPage()) { queueBoot(); return; }
    }
  }
}).observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener('shopify:section:load', queueBoot);

window.CodForm = { mount };
