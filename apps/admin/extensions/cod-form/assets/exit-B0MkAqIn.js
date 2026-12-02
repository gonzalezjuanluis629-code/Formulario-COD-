import { m as money } from "./index-DqbNLBXW.js";
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const safeImg = (u) => /^(https:)?\/\//.test(u) ? u : "";
function exitDiscountText(o, currency) {
  if (o.kind === "FREE_SHIPPING") return { big: "Envío", small: "GRATIS" };
  if (o.kind === "FIXED") return { big: money(o.valueCents, currency).replace(/\.00$/, ""), small: "DE DESCUENTO" };
  return { big: `${Math.round(o.valueBps / 100)}%`, small: "DE DESCUENTO" };
}
const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
function renderExitOffer(el, o, view, on) {
  var _a, _b, _c;
  const d = exitDiscountText(o, view.currency);
  const img = safeImg(o.image) || safeImg((_a = view.productImage) != null ? _a : "");
  el.innerHTML = `
    <div class="cod-exit cod-exit-offer" role="dialog" aria-label="${esc(o.title)}">
      ${o.badge ? `<span class="cod-exit-badge">${esc(o.badge)}</span>` : ""}
      <div class="cod-exit-hero">
        ${img ? `<span class="cod-exit-art"><img class="cod-exit-img" src="${esc(img)}" alt="" loading="eager"><span class="cod-exit-ticket"><b>${esc(d.big)}</b><small>${esc(d.small)}</small></span></span>` : `<span class="cod-exit-ticket cod-exit-solo"><b>${esc(d.big)}</b><small>${esc(d.small)}</small></span>`}
      </div>
      <h3 class="cod-exit-title">${esc(o.title)}</h3>
      ${o.text ? `<p class="cod-exit-text">${esc(o.text)}</p>` : ""}
      <div class="cod-exit-prices" hidden><s></s><b></b></div>
      <button type="button" class="cod-exit-cta">${esc(o.button || "Comprar con descuento")}</button>
      <button type="button" class="cod-exit-no">${esc(o.decline || "No, gracias")}</button>
    </div>`;
  el.querySelector(".cod-exit-cta").addEventListener("click", on.accept);
  el.querySelector(".cod-exit-no").addEventListener("click", on.decline);
  const prices = el.querySelector(".cod-exit-prices");
  const setPrices = (before, after) => {
    if (before == null || after == null || after >= before) {
      prices.hidden = true;
      return;
    }
    prices.querySelector("s").textContent = money(before, view.currency);
    prices.querySelector("b").textContent = money(after, view.currency);
    prices.hidden = false;
  };
  setPrices((_b = view.before) != null ? _b : null, (_c = view.after) != null ? _c : null);
  return { setPrices };
}
function renderExitSurvey(el, s, on) {
  el.innerHTML = `
    <div class="cod-exit cod-exit-survey" role="dialog" aria-label="${esc(s.title)}">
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
  el.innerHTML = `<div class="cod-exit cod-exit-thanks" role="status"><span class="cod-exit-ok">${CHECK_SVG}</span><p class="cod-exit-title">${esc(s.thanks)}</p></div>`;
}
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
  return o.enabled && (o.kind === "FREE_SHIPPING" || (o.kind === "FIXED" ? o.valueCents > 0 : o.valueBps > 0));
}
function createExitFlow(opts) {
  const { cfg, layer, formRoot } = opts;
  let current = null;
  let accepted = false;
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
  const showOffer = (h) => {
    current = "offer";
    markSeen("offer");
    h.track("OFFER_SHOWN");
    const view = renderExitOffer(layer, cfg.offer, { currency: h.currency, productImage: h.productImage }, {
      accept: () => {
        accepted = true;
        h.track("OFFER_ACCEPTED");
        h.accept();
        hide();
      },
      decline: () => {
        if (surveyNext()) showSurvey(h);
        else opts.close();
      }
    });
    show();
    h.prices().then(({ before, after }) => {
      var _a, _b;
      if (current === "offer") view.setPrices((_a = before == null ? void 0 : before.totalCents) != null ? _a : null, (_b = after == null ? void 0 : after.totalCents) != null ? _b : null);
    }).catch(() => void 0);
  };
  return {
    showing: () => current !== null,
    intercept: () => {
      const h = opts.hooks();
      if (!h) return false;
      if (current === "offer") {
        if (surveyNext()) {
          showSurvey(h);
          return true;
        }
        return false;
      }
      if (current) return false;
      if (h.busy()) return false;
      if (!accepted && offerOn(cfg.offer) && !seen("offer")) {
        showOffer(h);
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
  createExitFlow,
  exitDiscountText,
  renderExitOffer,
  renderExitSurvey,
  renderExitThanks
};
