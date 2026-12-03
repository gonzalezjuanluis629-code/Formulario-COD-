import { m as money } from "./index-DyO49Qfh.js";
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const safeImg = (u) => /^(https:)?\/\//.test(u) ? u : "";
const VAR = {
  badgeBg: "--cx-badge-bg",
  badgeText: "--cx-badge-text",
  title: "--cx-title",
  text: "--cx-text",
  accent: "--cx-accent",
  free: "--cx-free",
  buttonBg: "--cx-btn-bg",
  buttonText: "--cx-btn-text"
};
function colorStyle(c) {
  if (!c) return "";
  const css = Object.keys(VAR).filter((k) => {
    var _a;
    return /^#[0-9a-fA-F]{6}$/.test((_a = c[k]) != null ? _a : "");
  }).map((k) => `${VAR[k]}:${c[k]}`).join(";");
  return css ? ` style="${css}"` : "";
}
const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const GIFT_ICONS = {
  gift: svg('<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/>'),
  percent: svg('<path d="M19 5 5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>'),
  truck: svg('<path d="M3 6h11v10H3zM14 9h4l3 3v4h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>'),
  bolt: svg('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>'),
  shield: svg('<path d="M12 3 4 6v6c0 5 3.4 8.3 8 9 4.6-.7 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>'),
  star: svg('<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>'),
  heart: svg('<path d="M12 20s-7-4.4-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.6-9 9-9 9z"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>')
};
function giftsOn(o) {
  return o.gifts.filter((g) => g.enabled && (g.type === "PERCENT" ? g.valueBps > 0 : g.type === "FIXED" ? g.valueCents > 0 : g.type === "PRODUCT" ? !!g.variantId : true));
}
function giftWorth(g, q) {
  if (g.type === "PERCENT") return q ? Math.round(Math.max(0, q.subtotalCents - q.discountCents) * g.valueBps / 1e4) || null : null;
  if (g.type === "FIXED") return g.valueCents || null;
  if (g.type === "FREE_SHIPPING") return q && q.shippingCents > 0 ? q.shippingCents : g.worthCents || null;
  return g.worthCents || null;
}
const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const RADIO = '<span class="cod-gift-radio" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>';
function renderExitGifts(el, o, view, on) {
  var _a, _b, _c, _d, _e;
  const gifts = giftsOn(o);
  let sel = (_d = (_c = (_a = gifts.find((g) => g.id === view.selected)) == null ? void 0 : _a.id) != null ? _c : (_b = gifts[0]) == null ? void 0 : _b.id) != null ? _d : null;
  const ctaText = () => {
    var _a2, _b2;
    return (o.button || "Quiero mi regalo").replace(/\{regalo\}/gi, (_b2 = (_a2 = gifts.find((g) => g.id === sel)) == null ? void 0 : _a2.name) != null ? _b2 : "").trim();
  };
  el.innerHTML = `
    <div class="cod-exit cod-exit-offer" role="dialog" aria-label="${esc(o.title)}"${colorStyle(o.colors)}>
      ${o.badge ? `<span class="cod-exit-badge">${esc(o.badge)}</span>` : ""}
      <span class="cod-gift-hero" aria-hidden="true">${GIFT_ICONS.gift}</span>
      <h3 class="cod-exit-title">${esc(o.title)}</h3>
      ${o.text ? `<p class="cod-exit-text">${esc(o.text)}</p>` : ""}
      <div class="cod-gifts" role="radiogroup" aria-label="${esc(o.text || "Elige un regalo")}">
        ${gifts.map((g) => {
    var _a2;
    const img = safeImg(g.image);
    return `<button type="button" class="cod-gift" role="radio" aria-checked="${g.id === sel}" data-id="${esc(g.id)}">
            <span class="cod-gift-ico">${img ? `<img src="${esc(img)}" alt="" loading="eager">` : (_a2 = GIFT_ICONS[g.icon]) != null ? _a2 : GIFT_ICONS.gift}</span>
            <span class="cod-gift-txt"><b>${esc(g.name)}</b><small><span class="cod-gift-worth"></span><em>GRATIS</em></small></span>
            ${RADIO}
          </button>`;
  }).join("")}
      </div>
      <button type="button" class="cod-exit-cta">${esc(ctaText())}</button>
      <button type="button" class="cod-exit-no">${esc(view.changing ? "Volver" : o.decline || "No, gracias")}</button>
    </div>`;
  const cards = [...el.querySelectorAll(".cod-gift")];
  cards.forEach((b) => b.addEventListener("click", () => {
    var _a2;
    sel = (_a2 = b.dataset.id) != null ? _a2 : null;
    cards.forEach((x) => x.setAttribute("aria-checked", String(x === b)));
    el.querySelector(".cod-exit-cta").textContent = ctaText();
  }));
  el.querySelector(".cod-exit-cta").addEventListener("click", () => {
    const g = gifts.find((x) => x.id === sel);
    if (g) on.choose(g);
  });
  el.querySelector(".cod-exit-no").addEventListener("click", on.decline);
  const setQuote = (q) => {
    cards.forEach((b, i) => {
      const w = giftWorth(gifts[i], q != null ? q : null);
      const span = b.querySelector(".cod-gift-worth");
      span.textContent = w ? `Valor ${money(w, view.currency).replace(/\.00$/, "")}` : "";
      span.hidden = !w;
    });
  };
  setQuote((_e = view.quote) != null ? _e : null);
  return { setQuote };
}
function renderExitSurvey(el, s, on) {
  el.innerHTML = `
    <div class="cod-exit cod-exit-survey" role="dialog" aria-label="${esc(s.title)}"${colorStyle(s.colors)}>
      <h3 class="cod-exit-title">${esc(s.title)}</h3>
      ${s.text ? `<p class="cod-exit-text">${esc(s.text)}</p>` : ""}
      <div class="cod-exit-opts" role="radiogroup">
        ${s.options.map((opt, i) => `<button type="button" class="cod-exit-opt" role="radio" aria-checked="false" data-i="${i}"><span class="cod-exit-dot"></span><span>${esc(opt)}</span></button>`).join("")}
      </div>
      ${s.allowComment ? `<textarea class="cod-exit-comment" rows="2" maxlength="500" placeholder="${esc(s.commentPlaceholder)}"></textarea>
      <button type="button" class="cod-exit-cta cod-exit-send" disabled>${esc(s.button || "Enviar")}</button>` : ""}
      <button type="button" class="cod-exit-no">Cerrar</button>
    </div>`;
  let reason = "";
  const comment = el.querySelector(".cod-exit-comment");
  const sendBtn = el.querySelector(".cod-exit-send");
  const refresh = () => {
    if (sendBtn) sendBtn.disabled = !reason && !(comment == null ? void 0 : comment.value.trim());
  };
  el.querySelectorAll(".cod-exit-opt").forEach((b) => b.addEventListener("click", () => {
    var _a;
    el.querySelectorAll(".cod-exit-opt").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
    reason = (_a = s.options[Number(b.dataset.i)]) != null ? _a : "";
    if (!s.allowComment) {
      on.send(reason, "");
      return;
    }
    refresh();
  }));
  comment == null ? void 0 : comment.addEventListener("input", refresh);
  sendBtn == null ? void 0 : sendBtn.addEventListener("click", () => {
    var _a;
    return on.send(reason, (_a = comment == null ? void 0 : comment.value.trim()) != null ? _a : "");
  });
  el.querySelector(".cod-exit-no").addEventListener("click", on.close);
}
function renderExitThanks(el, s) {
  el.innerHTML = `<div class="cod-exit cod-exit-thanks" role="status"${colorStyle(s.colors)}><span class="cod-exit-ok">${CHECK_SVG}</span><p class="cod-exit-title">${esc(s.thanks)}</p></div>`;
}
const GIFT_CHANGE_EVENT = "cod-exit-change";
const memory = /* @__PURE__ */ new Set();
function seen(kind) {
  if (memory.has(kind)) return true;
  try {
    return sessionStorage.getItem(`cod-exit:${kind}`) === "1";
  } catch {
    return false;
  }
}
function markSeen(kind) {
  memory.add(kind);
  try {
    sessionStorage.setItem(`cod-exit:${kind}`, "1");
  } catch {
  }
}
function offerOn(o) {
  return o.enabled && giftsOn(o).length > 0;
}
function createExitFlow(opts) {
  const { cfg, layer, formRoot } = opts;
  let current = null;
  const hide = () => {
    current = null;
    layer.hidden = true;
    layer.innerHTML = "";
    formRoot.style.display = "";
  };
  const show = () => {
    var _a, _b, _c;
    formRoot.style.display = "none";
    layer.hidden = false;
    (_a = layer.scrollIntoView) == null ? void 0 : _a.call(layer, { block: "start" });
    (_c = (_b = layer.closest(".cod-modal-body")) == null ? void 0 : _b.scrollTo) == null ? void 0 : _c.call(_b, { top: 0 });
  };
  const surveyNext = () => cfg.survey.enabled && !seen("survey");
  const showSurvey = (h) => {
    current = "survey";
    markSeen("survey");
    h.track("SURVEY_SHOWN");
    renderExitSurvey(layer, cfg.survey, {
      send: (reason, comment) => {
        h.track("SURVEY_ANSWER", { reason, comment });
        current = "thanks";
        renderExitThanks(layer, cfg.survey);
        window.setTimeout(opts.close, 1400);
      },
      close: opts.close
    });
    show();
  };
  const showGifts = (h, changing) => {
    current = changing ? "change" : "offer";
    if (!changing) {
      markSeen("offer");
      h.track("OFFER_SHOWN");
    }
    const view = renderExitGifts(layer, cfg.offer, { currency: h.currency, selected: h.current(), changing }, {
      choose: (g) => {
        h.track("OFFER_ACCEPTED", { gift: g.id });
        h.accept(g);
        hide();
      },
      decline: () => {
        if (changing) {
          hide();
          return;
        }
        if (surveyNext()) showSurvey(h);
        else opts.close();
      }
    });
    show();
    h.quote().then((q) => {
      if (current === "offer" || current === "change") view.setQuote(q);
    }).catch(() => void 0);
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
      if (current === "change") {
        hide();
        return true;
      }
      if (current === "offer") {
        if (surveyNext()) {
          showSurvey(h);
          return true;
        }
        return false;
      }
      if (current) return false;
      if (h.busy()) return false;
      if (!h.current() && offerOn(cfg.offer) && !seen("offer")) {
        showGifts(h, false);
        return true;
      }
      if (surveyNext()) {
        showSurvey(h);
        return true;
      }
      return false;
    }
  };
}
export {
  GIFT_CHANGE_EVENT,
  GIFT_ICONS,
  createExitFlow,
  giftWorth,
  giftsOn,
  renderExitGifts,
  renderExitSurvey,
  renderExitThanks
};
