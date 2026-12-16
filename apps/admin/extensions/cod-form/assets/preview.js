import { fillHelpMessage, helpBannerHtml, helpWhatsappUrl } from "./help-CiDcES4g.js";
import { renderExitSurvey, renderExitThanks, renderExitGifts } from "./exit-hnH11Pzh.js";
import { C as CSS, t as tokensToCss, F as FormState, q as quote, r as renderForm } from "./index-C31lQIcp.js";
import { renderTrigger } from "./trigger-Da9YQdIo.js";
let lastFocus = null;
let lastSelected = null;
let lastFormKey = "";
let lastTriggerKey = "";
let currentOnSelect;
const PREVIEW_CSS = `
.cod-field{position:relative;cursor:pointer;border-radius:8px;transition:box-shadow .15s}
.cod-field:hover{box-shadow:0 0 0 2px rgba(0,91,211,.25)}
.cod-field.cod-selected{box-shadow:0 0 0 2px #005bd3}
.cod-field.cod-selected.cod-hidden{display:block;opacity:.6}
.cod-field.cod-selected.cod-loc-solo{display:block;opacity:.6}
.cod-static .cod-field{animation:none}
.cod-field.cod-selected::before{content:attr(data-label);position:absolute;top:-9px;right:6px;z-index:2;
  background:#005bd3;color:#fff;font-size:10px;font-weight:600;padding:1px 6px;border-radius:4px}`;
const PREVIEW_PRODUCT_IMAGE = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 80"><rect x="6" y="4" width="48" height="72" rx="6" fill="#e8eef8" stroke="#9fb3d1" stroke-width="2"/><rect x="12" y="14" width="36" height="22" rx="3" fill="#4f6b94"/><rect x="12" y="44" width="36" height="5" rx="2" fill="#9fb3d1"/><rect x="12" y="54" width="26" height="5" rx="2" fill="#c3d1e6"/></svg>')}`;
function renderPreview(host, fields, tokens, opts = {}) {
  var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k;
  currentOnSelect = opts.onSelect;
  renderTriggerPreview(host, tokens, !!opts.showTrigger);
  const firstTime = !host.shadowRoot;
  const shadow = (_a = host.shadowRoot) != null ? _a : host.attachShadow({ mode: "open" });
  if (firstTime) {
    host.textContent = "";
    shadow.appendChild(document.createElement("style"));
    shadow.addEventListener("pointerdown", (e) => {
      const el = e.target.closest(".cod-field[data-key]");
      if (el) currentOnSelect == null ? void 0 : currentOnSelect(el.dataset.key);
    });
  }
  const style = shadow.querySelector("style");
  const css = `:host{${tokensToCss(tokens)}}
${CSS}
${tokens.customCss}
${PREVIEW_CSS}`;
  if (style.textContent !== css) style.textContent = css;
  const formKey = JSON.stringify([
    fields,
    tokens.progressBar,
    tokens.submit.text,
    tokens.submit.iconType,
    tokens.submit.icon,
    tokens.submit.iconName,
    tokens.submit.priceDisplay,
    tokens.submit.depth,
    tokens.applyDepth,
    tokens.offerCard.showCompare,
    tokens.offerCard.showSave,
    tokens.offerCard.showInForm,
    tokens.offerCard.layout,
    tokens.offerCard.afterField,
    (_b = opts.offers) != null ? _b : [],
    (_c = opts.addons) != null ? _c : [],
    (_d = opts.unitPriceCents) != null ? _d : 0,
    (_e = opts.shipping) != null ? _e : null,
    opts.gpsEnabled !== false,
    (_f = opts.productImage) != null ? _f : null
  ]);
  let root = shadow.querySelector(".cod-root");
  if (formKey !== lastFormKey || !root) {
    lastFormKey = formKey;
    const next = document.createElement("div");
    next.className = root ? "cod-root cod-static" : "cod-root";
    buildForm(next, fields, tokens, opts);
    if (root) shadow.replaceChild(next, root);
    else shadow.appendChild(next);
    root = next;
  }
  const btn = root.querySelector(".cod-submit");
  if (btn) {
    const cls = `cod-submit-anim-${tokens.submit.animation}`;
    if (!btn.classList.contains(cls)) {
      btn.className = btn.className.replace(/\bcod-submit-anim-\S+/g, "").trim() + " " + cls;
    }
  }
  let layer = shadow.querySelector(".cod-exit-layer");
  if (opts.exit) {
    if (!layer) {
      layer = document.createElement("div");
      layer.className = "cod-root cod-exit-layer";
      shadow.appendChild(layer);
    }
    const exitKey = JSON.stringify([opts.exit, (_g = opts.unitPriceCents) != null ? _g : 0, (_h = opts.shipping) != null ? _h : null]);
    if (layer.dataset.key !== exitKey) {
      layer.dataset.key = exitKey;
      renderExitPreview(layer, opts.exit, opts);
    }
    layer.hidden = false;
    root.style.display = "none";
  } else {
    if (layer) {
      layer.hidden = true;
      layer.dataset.key = "";
    }
    root.style.display = "";
  }
  const form = root.querySelector(".cod-form");
  let help = root.querySelector(".cod-help");
  if (opts.help && form) {
    const key = JSON.stringify(opts.help);
    if (!help) {
      help = document.createElement("div");
      help.className = "cod-help cod-help-in";
      form.appendChild(help);
      window.setTimeout(() => help == null ? void 0 : help.scrollIntoView({ block: "end", behavior: "smooth" }), 250);
    }
    if (help.dataset.key !== key) {
      help.dataset.key = key;
      const msg = fillHelpMessage(opts.help.message, { producto: "Producto de ejemplo", nombre: "Ana", telefono: "809 555 1234", faltan: "Dirección" });
      help.innerHTML = helpBannerHtml(opts.help, helpWhatsappUrl(opts.help.phone || "18095551234", msg));
      (_i = help.querySelector(".cod-help-x")) == null ? void 0 : _i.addEventListener("click", (e) => e.preventDefault());
    }
  } else if (help) help.remove();
  if (opts.focus && opts.focus !== lastFocus) {
    const target = root.querySelector(opts.focus === "offers" ? ".cod-offers-slot" : ".cod-addons-slot");
    window.setTimeout(() => target == null ? void 0 : target.scrollIntoView({ block: "center", behavior: "smooth" }), 250);
  }
  lastFocus = (_j = opts.focus) != null ? _j : null;
  markSelection(root, fields, (_k = opts.selectedKey) != null ? _k : null);
}
function buildForm(root, fields, tokens, opts) {
  var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j;
  const config = {
    formId: "preview",
    formVersionId: "preview",
    displayMode: "EMBEDDED",
    fields,
    tokens,
    location: {
      enabled: true,
      gpsEnabled: opts.gpsEnabled !== false,
      manualEnabled: true,
      requireLocation: false,
      lockAfterCapture: true,
      defaultCenter: { lat: 18.4861, lng: -69.9312 },
      defaultZoom: 17,
      gpsLabel: "Usar mi ubicación actual",
      gpsHint: "Tomada del mapa, precisa",
      manualLabel: "Escribirla",
      manualHint: "La escribes tú mismo"
    },
    settings: {
      thankYouUrl: "/pages/gracias",
      redirectDelayMs: 3e3,
      orderTag: "COD",
      gateway: "Cash on Delivery (COD)",
      currency: "DOP",
      freeShippingOverCents: (_b = (_a = opts.shipping) == null ? void 0 : _a.freeShippingOverCents) != null ? _b : null,
      defaultShippingCents: (_d = (_c = opts.shipping) == null ? void 0 : _c.defaultShippingCents) != null ? _d : 0,
      shippingByProvince: {},
      codFeeCents: (_f = (_e = opts.shipping) == null ? void 0 : _e.codFeeCents) != null ? _f : 0,
      codFeeLabel: "Recargo contra entrega",
      showOrderSummaryToCustomer: false,
      confirmation: {
        title: "¡Pedido confirmado!",
        message: "Te contactamos por WhatsApp para coordinar la entrega.",
        redirectTarget: "none",
        whatsapp: { enabled: false, phone: "", messageTemplate: "" }
      },
      antifraud: {
        holdHighRisk: false,
        riskThreshold: 50,
        maxOrdersPerPhonePerDay: 0,
        blockFiguiBlacklist: false,
        blockFiguiLowDelivery: false,
        blockFiguiMediumDelivery: false,
        blockFiguiFewHistory: false,
        turnstileSiteKey: "",
        turnstileSecret: ""
      },
      tracking: {
        metaPixelId: "",
        metaCapiToken: "",
        metaTestCode: "",
        extraMetaPixels: [],
        tiktokPixelId: "",
        tiktokToken: "",
        ga4MeasurementId: "",
        ga4ApiSecret: "",
        purchaseEventName: "Purchase"
      },
      storefront: { autoPlace: true, floating: true, cartButton: true },
      exitIntent: (_h = (_g = opts.exit) == null ? void 0 : _g.config) != null ? _h : EXIT_OFF,
      // En la vista previa el banner se pone fijo (abajo), sin reglas.
      helpBanner: HELP_OFF
    },
    offers: (_i = opts.offers) != null ? _i : [],
    addons: (_j = opts.addons) != null ? _j : [],
    // Sin foto real en la vista previa: una caja de ejemplo (para ver las ofertas «con foto»).
    product: { variantId: "preview", title: "Producto de ejemplo", unitPriceCents: opts.unitPriceCents || 189e3, image: opts.productImage || PREVIEW_PRODUCT_IMAGE }
  };
  const state = new FormState(config);
  state.captureLeads = false;
  state.quoter = async (r) => quote({
    qty: r.qty,
    unitPriceCents: config.product.unitPriceCents,
    currency: config.settings.currency,
    offers: config.offers,
    defaultShippingCents: config.settings.defaultShippingCents,
    freeShippingOverCents: config.settings.freeShippingOverCents,
    codFeeCents: config.settings.codFeeCents,
    addonsCents: state.acceptedAddons.reduce((sum, x) => {
      const a = config.addons.find((y) => y.id === x.id);
      return sum + (a ? a.priceCents * a.qty : 0);
    }, 0),
    discount: r.discountCode ? { code: r.discountCode.toUpperCase(), source: "APP", label: "Ejemplo", kind: "PERCENTAGE", valueBps: 1e3 } : null
  });
  renderForm(root, config, state, {
    onSubmit: () => {
      root.innerHTML = `
        <div class="cod-done">
          <div class="cod-done-tick">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8"
                 stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
          </div>
          <h3>¡Pedido confirmado!</h3>
          <p>Te contactamos por WhatsApp para coordinar la entrega.</p>
          <div class="cod-done-bar"><span style="animation-duration:3000ms"></span></div>
          <small>Vista previa — sin resumen, tal como lo verá el cliente</small>
        </div>`;
    }
  });
}
function markSelection(root, fields, selectedKey) {
  var _a;
  const names = new Map(fields.map((f) => [f.key, f.label || f.content || f.key]));
  root.querySelectorAll(".cod-field[data-key]").forEach((el) => {
    var _a2;
    el.dataset.label = ((_a2 = names.get(el.dataset.key)) != null ? _a2 : "").slice(0, 40);
    el.classList.toggle("cod-selected", el.dataset.key === selectedKey);
  });
  if (selectedKey && selectedKey !== lastSelected) {
    (_a = root.querySelector(".cod-selected")) == null ? void 0 : _a.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  lastSelected = selectedKey;
}
function renderTriggerPreview(host, tokens, show) {
  var _a;
  let box = document.getElementById("cod-trigger-preview");
  if (!show) {
    box == null ? void 0 : box.remove();
    lastTriggerKey = "";
    return;
  }
  const key = JSON.stringify(tokens.trigger);
  if (box && key === lastTriggerKey) return;
  lastTriggerKey = key;
  if (!box) {
    box = document.createElement("div");
    box.id = "cod-trigger-preview";
    box.style.cssText = "margin:0 auto 16px;max-width:420px";
    (_a = host.parentElement) == null ? void 0 : _a.insertBefore(box, host);
  }
  box.innerHTML = '<div style="font:600 11px system-ui;color:#8a8a8a;margin-bottom:6px;text-transform:uppercase;letter-spacing:.04em">Botón «Comprar ahora»</div>';
  const slot = document.createElement("div");
  box.appendChild(slot);
  renderTrigger(slot, tokens.trigger, () => void 0);
}
const HELP_OFF = {
  enabled: false,
  rules: { failedSubmits: { enabled: false, times: 2 }, timeOnForm: { enabled: false, seconds: 60 } },
  title: "",
  text: "",
  button: "",
  phone: "",
  message: "",
  colors: { bg: "", title: "", text: "", buttonBg: "", buttonText: "" }
};
const EXIT_OFF = {
  offer: { enabled: false, title: "", text: "", gifts: [], button: "", decline: "", badge: "", colors: {} },
  survey: { enabled: false, title: "", text: "", options: [], allowComment: false, commentPlaceholder: "", button: "", thanks: "", colors: {} }
};
function renderExitPreview(el, exit, opts) {
  var _a, _b, _c, _d, _e, _f;
  const noop = () => void 0;
  if (exit.screen === "survey") {
    renderExitSurvey(el, exit.config.survey, { send: () => renderExitThanks(el, exit.config.survey), close: noop });
    return;
  }
  if (exit.screen === "thanks") {
    renderExitThanks(el, exit.config.survey);
    return;
  }
  const q = quote({
    qty: 1,
    unitPriceCents: opts.unitPriceCents || 189e3,
    currency: "DOP",
    offers: [],
    defaultShippingCents: (_b = (_a = opts.shipping) == null ? void 0 : _a.defaultShippingCents) != null ? _b : 0,
    freeShippingOverCents: (_d = (_c = opts.shipping) == null ? void 0 : _c.freeShippingOverCents) != null ? _d : null,
    codFeeCents: (_f = (_e = opts.shipping) == null ? void 0 : _e.codFeeCents) != null ? _f : 0,
    addonsCents: 0,
    discount: null
  });
  renderExitGifts(el, exit.config.offer, { currency: "DOP", quote: q }, { choose: noop, decline: noop });
}
export {
  renderPreview
};
