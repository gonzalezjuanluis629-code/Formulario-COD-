/**
 * Estilos del widget. TODO sale de CSS custom properties, que a su vez vienen
 * de Theme.tokens en la base de datos. Cambiar colores, radios, tipografía o
 * animaciones desde el panel repinta el formulario sin un solo deploy.
 *
 * Vive dentro del Shadow DOM: no puede ensuciar el tema, ni el tema a él.
 */
import { buttonAnimationCss } from "./animations";
import { cardAnimationCss } from "./cardAnimations";

export const CSS = `
*,*::before,*::after{box-sizing:border-box}
.cod-root{font-family:var(--cod-font);font-size:var(--cod-size);color:var(--cod-text);
  background:var(--cod-surface);border-radius:var(--cod-radius);box-shadow:var(--cod-shadow);
  padding:18px;-webkit-tap-highlight-color:transparent}
/* Modo botón: solo el botón «Comprar ahora», sin la tarjeta del formulario alrededor. */
.cod-root.cod-root-trigger{background:none;box-shadow:none;padding:4px 0;display:flex;justify-content:center}
.cod-root-trigger .cod-trigger[style*="width:100%"]{width:100%}

.cod-skeleton{display:grid;gap:10px}
.cod-skeleton span{height:42px;border-radius:var(--cod-radius);
  background:linear-gradient(100deg,#eee 30%,#f7f7f7 50%,#eee 70%);background-size:220% 100%;
  animation:cod-shim 1.1s linear infinite}
@keyframes cod-shim{from{background-position:120% 0}to{background-position:-120% 0}}

.cod-progress{height:4px;background:#f0f0f0;border-radius:99px;overflow:hidden;margin-bottom:14px}
.cod-progress span{display:block;height:100%;width:0;border-radius:99px;background:var(--cod-progress);
  transition:width .6s var(--cod-ease)}

.cod-fields{display:grid;grid-template-columns:repeat(12,1fr);gap:var(--cod-gap)}
.cod-fields-below{margin-top:12px}
.cod-fields-top{margin-bottom:var(--cod-gap)}
.cod-fields-top+.cod-offers-slot:empty{display:none}
.cod-field{grid-column:span 12;animation:cod-in .22s var(--cod-ease) both}
/* En la ventana ya entra todo junto: los campos no se animan uno a uno (más fluido en el móvil). */
.cod-modal .cod-field{animation:none}
/* Mientras el cliente escribe, las animaciones que se repiten se detienen: el teclado y el
   desplazamiento van fluidos. Vuelven al salir del campo. */
.cod-form:focus-within .cod-submit,.cod-form:focus-within .cod-submit::before,.cod-form:focus-within .cod-submit::after,
.cod-form:focus-within .cod-seg-btn::after{animation-play-state:paused!important}
/* Con la ventana abierta, el botón de la página (que queda detrás) no se anima. */
:host([data-cod-paused]) .cod-trigger,:host([data-cod-paused]) .cod-trigger::before,:host([data-cod-paused]) .cod-trigger::after{animation-play-state:paused!important}
.cod-w50{grid-column:span 6}.cod-w33{grid-column:span 4}.cod-w25{grid-column:span 3}
.cod-w66{grid-column:span 8}.cod-w75{grid-column:span 9}
.cod-hidden{display:none}
.cod-loc-solo{display:none}
@keyframes cod-in{from{opacity:0;transform:translate3d(0,8px,0)}to{opacity:1;transform:none}}

.cod-field label{display:block;font-size:12px;font-weight:600;color:var(--cod-text);margin-bottom:5px}
.cod-req{color:var(--cod-danger)}
.cod-opt{float:right;font-size:10px;color:var(--cod-muted);text-transform:uppercase}
.cod-field input,.cod-field select,.cod-field textarea{width:100%;padding:10px 12px;
  border:1.5px solid var(--cod-border);border-radius:var(--cod-radius);background:var(--cod-field);
  color:var(--cod-text);font:inherit;outline:none;-webkit-appearance:none;
  transition:border-color .2s var(--cod-ease),box-shadow .2s var(--cod-ease)}
.cod-field input:focus,.cod-field select:focus,.cod-field textarea:focus{
  border-color:var(--cod-brand);background:#fff;box-shadow:0 0 0 3.5px rgba(0,0,0,.06)}
.cod-field textarea{resize:none;line-height:1.5}
/* iPhone hace zoom (y no lo quita) en campos con letra < 16 px: nunca menos de 16 px. */
input:not([type=checkbox]):not([type=radio]),select,textarea{font-size:max(16px,1em)!important}
.cod-invalid input,.cod-invalid select,.cod-invalid textarea,.cod-invalid .cod-phone{
  border-color:var(--cod-danger);animation:cod-shake .34s var(--cod-ease)}
@keyframes cod-shake{0%,100%{transform:translateX(0)}20%{transform:translateX(-4px)}
  45%{transform:translateX(3px)}70%{transform:translateX(-2px)}}
.cod-err{display:block;font-size:11.5px;color:var(--cod-danger);margin-top:4px}
.cod-err:empty{display:none}
.cod-err.cod-soft{color:var(--cod-muted)}
.cod-help{display:block;font-size:11px;color:var(--cod-muted);margin-top:4px}

.cod-phone{display:flex;align-items:center;border:1.5px solid var(--cod-border);
  border-radius:var(--cod-radius);background:var(--cod-field);overflow:hidden}
.cod-phone:focus-within{border-color:var(--cod-brand);background:#fff;box-shadow:0 0 0 3.5px rgba(0,0,0,.06)}
.cod-phone span{white-space:nowrap;flex:none;padding:10px 10px 10px 12px;color:var(--cod-muted);border-right:1.5px solid var(--cod-border)}
.cod-phone input{border:none!important;background:transparent!important;box-shadow:none!important}

/* ".cod-field label" e ".cod-field input" son más específicos: hay que ganarles. */
.cod-field .cod-check{display:flex;align-items:center;gap:9px;cursor:pointer;font-size:12.5px;
  font-weight:500;margin:0;position:relative}
.cod-field .cod-check input{position:absolute;opacity:0;width:1px;height:1px;padding:0;border:0;margin:0}
.cod-check input:focus-visible+.cod-check-box{box-shadow:0 0 0 3.5px rgba(0,0,0,.12)}
.cod-invalid .cod-check-box{border-color:var(--cod-danger)}
.cod-check-box{width:20px;height:20px;border:2px solid var(--cod-border);border-radius:6px;
  background:var(--cod-field);flex-shrink:0;position:relative;
  transition:background .22s var(--cod-ease),border-color .22s var(--cod-ease),transform .28s cubic-bezier(.34,1.42,.64,1)}
.cod-check input:checked+.cod-check-box{background:var(--cod-ok);border-color:var(--cod-ok);transform:scale(1.08)}
.cod-check input:checked+.cod-check-box::after{content:'';position:absolute;left:6px;top:2px;width:5px;height:10px;
  border:2px solid #fff;border-top:0;border-left:0;transform:rotate(45deg)}

.cod-heading{margin:2px 0 0;font-size:1.25em;font-weight:700;line-height:1.25;color:var(--cod-text)}
.cod-heading,.cod-subheading,.cod-richtext{display:flex;align-items:center;gap:.45em}
.cod-flabel{display:flex;align-items:center;gap:.35em}
.cod-flabel .cod-opt{margin-left:auto;float:none}
.cod-tico{display:inline-flex;flex:none}.cod-tico-svg{width:1.15em;height:1.15em;display:block}
.cod-heading.cod-t-sm{font-size:1.05em}.cod-heading.cod-t-lg{font-size:1.6em}
.cod-subheading.cod-t-sm{font-size:.88em}.cod-subheading.cod-t-lg{font-size:1.18em}
.cod-richtext.cod-t-sm{font-size:12px}.cod-richtext.cod-t-lg{font-size:15px}
.cod-subheading{margin:0;font-size:1em;font-weight:600;color:var(--cod-muted)}
.cod-divider{border:0;border-top:1px solid var(--cod-border);margin:4px 0}
.cod-img{display:block;max-width:100%;height:auto;border-radius:var(--cod-radius)}
.cod-submit-price{font-weight:600;opacity:.92;white-space:nowrap;margin-left:-3px}
.cod-discount{display:flex;gap:8px}
.cod-discount input{flex:1;min-width:0;text-transform:uppercase}
.cod-discount input:disabled{opacity:.7}
.cod-depth{box-shadow:inset 0 1px 0 rgba(255,255,255,.28),inset 0 -1px 0 rgba(0,0,0,.10);transition:transform .12s ease,filter .15s ease}
.cod-depth:active{transform:translateY(1px) scale(.99)!important}
.cod-discount-btn.cod-depth{background-image:linear-gradient(180deg,rgba(255,255,255,.26),rgba(255,255,255,.06) 48%,rgba(0,0,0,.12));
  box-shadow:0 6px 12px -5px color-mix(in srgb,var(--cod-apply-bg,#111) 60%,transparent),inset 0 1px 0 rgba(255,255,255,.28)}
.cod-discount-btn{flex-shrink:0;padding:0 16px;border:0;border-radius:var(--cod-radius);background:var(--cod-apply-bg,var(--cod-text));
  color:var(--cod-apply-color,var(--cod-surface));font:inherit;font-weight:600;font-size:13px;cursor:pointer}
.cod-discount-btn:disabled{opacity:.6;cursor:default}
.cod-discount-btn.cod-discount-off{background:color-mix(in srgb,var(--cod-text) 10%,var(--cod-surface,#fff));background-image:none;
  color:color-mix(in srgb,var(--cod-text) 38%,var(--cod-surface,#fff));box-shadow:none;cursor:default}
.cod-help{position:sticky;bottom:8px;z-index:6;margin-top:12px;opacity:0;transform:translateY(10px);transition:opacity .25s ease,transform .25s ease}
.cod-help.cod-help-in{opacity:1;transform:none}
.cod-help-card{position:relative;padding:12px 12px 12px;border-radius:calc(var(--cod-radius) + 4px);
  background:var(--cod-help-bg,var(--cod-surface,#fff));border:1px solid color-mix(in srgb,var(--cod-text) 12%,transparent);
  box-shadow:0 12px 30px -12px rgba(0,0,0,.35)}
.cod-help-x{position:absolute;top:6px;right:6px;width:28px;height:28px;border:0;border-radius:50%;background:transparent;
  color:var(--cod-help-text,var(--cod-muted,#8a8a8a));font:inherit;font-size:20px;line-height:1;cursor:pointer}
.cod-help-head{display:flex;gap:10px;align-items:flex-start;padding-right:22px}
.cod-help-ico{flex:none;display:grid;place-items:center;width:34px;height:34px;border-radius:50%;background:#25D3661f;color:#1FA855}
.cod-help-ico svg{width:19px;height:19px}
.cod-help-txt{display:flex;flex-direction:column;gap:2px;min-width:0}
.cod-help-txt b{font-size:14.5px;color:var(--cod-help-title,var(--cod-text))}
.cod-help-txt span{font-size:13px;line-height:1.35;color:var(--cod-help-text,var(--cod-muted,#6b7280))}
.cod-help-btn{display:flex;align-items:center;justify-content:center;gap:8px;margin-top:10px;min-height:44px;border-radius:var(--cod-radius);
  background:var(--cod-help-btn,#25D366);color:var(--cod-help-btn-text,#fff);font-weight:700;font-size:14.5px;text-decoration:none}
.cod-help-btn svg{width:18px;height:18px}
.cod-discount-ok{display:block;margin-top:5px;font-size:12px;font-weight:600;color:var(--cod-ok)}
.cod-choices{display:grid;gap:7px}
.cod-field .cod-choice{display:flex;align-items:center;gap:9px;margin:0;padding:10px 12px;cursor:pointer;
  font-size:13px;font-weight:500;border:1.5px solid var(--cod-border);border-radius:var(--cod-radius);background:var(--cod-field)}
.cod-field .cod-choice input{position:absolute;opacity:0;width:1px;height:1px;padding:0;border:0;margin:0}
.cod-choice:has(input:checked){border-color:var(--cod-brand);background:#fff}
.cod-choice-dot{width:18px;height:18px;border-radius:50%;border:2px solid var(--cod-border);flex-shrink:0;position:relative}
.cod-choice input:checked+.cod-choice-dot{border-color:var(--cod-brand)}
.cod-choice input:checked+.cod-choice-dot::after{content:'';position:absolute;inset:3px;border-radius:50%;background:var(--cod-brand)}
.cod-choice input:checked+.cod-check-box{background:var(--cod-ok);border-color:var(--cod-ok)}
.cod-choice input:checked+.cod-check-box::after{content:'';position:absolute;left:6px;top:2px;width:5px;height:10px;
  border:2px solid #fff;border-top:0;border-left:0;transform:rotate(45deg)}
.cod-richtext{margin:0;font-size:13px;line-height:1.55;color:var(--cod-text)}
.cod-video{position:relative;width:100%;aspect-ratio:16/9;border-radius:var(--cod-radius);overflow:hidden;background:#000}
.cod-video iframe,.cod-video video{position:absolute;inset:0;width:100%;height:100%;border:0}

/* ── Ubicación ── */
.cod-seg{position:relative;display:grid;grid-template-columns:1fr 1fr;gap:8px}
.cod-seg-one{grid-template-columns:1fr}
.cod-glider{display:none}
/* Cada opción es un botón de verdad: fondo, borde, sombra, icono y se hunde al tocarlo. */
.cod-seg-btn{position:relative;display:flex;flex-direction:column;align-items:center;gap:3px;
  padding:11px 6px 10px;border:1.5px solid var(--cod-border);border-radius:var(--cod-radius);
  background:linear-gradient(180deg,var(--cod-surface),color-mix(in srgb,var(--cod-surface) 94%,#8a94a6));color:var(--cod-text);cursor:pointer;font:inherit;
  box-shadow:0 1px 1px rgba(0,0,0,.04),0 3px 8px -3px rgba(0,0,0,.16),inset 0 1px 0 #fff;
  transition:border-color .2s var(--cod-ease),box-shadow .2s var(--cod-ease),transform .12s}
.cod-seg-btn:hover{box-shadow:0 1px 1px rgba(0,0,0,.05),0 6px 14px -5px rgba(0,0,0,.22),inset 0 1px 0 #fff}
.cod-seg-btn:active{transform:translateY(1px) scale(.98);box-shadow:0 1px 2px rgba(0,0,0,.1)}
.cod-seg-btn[aria-checked="true"]{border-color:var(--cod-brand);border-width:2px;padding:10.5px 5.5px 9.5px;
  box-shadow:0 0 0 3px color-mix(in srgb,var(--cod-brand) 14%,transparent),0 3px 8px -3px rgba(0,0,0,.16)}
.cod-seg-ico{display:grid;place-items:center;width:34px;height:34px;border-radius:50%;margin-bottom:2px;
  background:color-mix(in srgb,var(--cod-brand) 10%,var(--cod-surface));color:var(--cod-brand)}
.cod-seg-ico::before{content:'';width:19px;height:19px;background:currentColor;-webkit-mask:var(--ico) no-repeat center/contain;mask:var(--ico) no-repeat center/contain}
.cod-seg-btn[data-mode="gps"] .cod-seg-ico{--ico:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23000' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 21s-7-6.2-7-11.5a7 7 0 1114 0C19 14.8 12 21 12 21z'/%3E%3Ccircle cx='12' cy='9.5' r='2.6'/%3E%3C/svg%3E")}
.cod-seg-btn[data-mode="manual"] .cod-seg-ico{--ico:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23000' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 20h4L19 9a2.8 2.8 0 00-4-4L4 16v4z'/%3E%3Cpath d='M13.5 6.5l4 4'/%3E%3C/svg%3E")}
.cod-locating .cod-seg-ico::before{display:none}
.cod-seg-tag{position:absolute;top:-9px;left:50%;transform:translateX(-50%);white-space:nowrap;z-index:2;
  padding:2px 8px;border-radius:99px;background:#16a34a;color:#fff;font-size:9.5px;font-weight:800;letter-spacing:.02em;
  box-shadow:0 2px 6px -2px rgba(22,163,74,.6)}
.cod-seg{margin-top:12px}
.cod-seg-btn b{font-size:12.5px;font-weight:700}.cod-seg-btn small{font-size:10.5px;color:var(--cod-muted)}
/* Mientras no elige nada, la opción del mapa «llama» suavemente para que se note que se toca. */
.cod-seg-btn[data-mode="gps"]::after{content:'';position:absolute;inset:-1px;border-radius:inherit;pointer-events:none;
  border:2px solid var(--cod-brand);opacity:0}
.cod-seg:not([data-active]) .cod-seg-btn[data-mode="gps"]::after{animation:cod-tapme 2.4s ease-out infinite}
@keyframes cod-tapme{0%{transform:scale(1);opacity:.45}55%,100%{transform:scale(1.06,1.12);opacity:0}}
@media (prefers-reduced-motion:reduce){.cod-seg:not([data-active]) .cod-seg-btn[data-mode="gps"]::after{animation:none}}
.cod-spinner-sm{display:none;width:15px;height:15px;border:2px solid rgba(0,0,0,.14);
  border-top-color:var(--cod-text);border-radius:50%;animation:cod-spin .65s linear infinite}
.cod-locating .cod-spinner-sm{display:block}
@keyframes cod-spin{to{transform:rotate(360deg)}}

.cod-map-panel{margin-top:9px}
.cod-map{position:relative;height:160px;border-radius:var(--cod-radius);overflow:hidden;
  border:1.5px solid var(--cod-border);background:#e9e7e2;user-select:none;
  transition:border-color .25s var(--cod-ease),box-shadow .25s var(--cod-ease)}
/* BLOQUEADO: el dedo hace scroll y NO mueve el pin sin querer. */
.cod-map-locked{touch-action:pan-y;cursor:default}
.cod-map-editing{touch-action:none;cursor:grab;border-color:var(--cod-brand);box-shadow:0 0 0 3.5px rgba(0,0,0,.08)}
.cod-map-editing.cod-grabbing{cursor:grabbing}
.cod-map-tiles{position:absolute;inset:0;will-change:transform}
.cod-map-tiles img{position:absolute;width:256px;height:256px;pointer-events:none;-webkit-user-drag:none}
.cod-map-acc{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);border-radius:50%;
  background:rgba(17,17,17,.1);border:1px solid rgba(17,17,17,.28);pointer-events:none;
  transition:width .4s var(--cod-ease),height .4s var(--cod-ease)}
.cod-map-pin{position:absolute;left:50%;top:50%;width:26px;height:34px;transform:translate(-50%,-100%);
  pointer-events:none;background:no-repeat center/contain;
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 26 34'%3E%3Cpath d='M13 33s11-12.4 11-20A11 11 0 102 13c0 7.6 11 20 11 20z' fill='%23111'/%3E%3Ccircle cx='13' cy='12.5' r='4.3' fill='%23fff'/%3E%3C/svg%3E");
  filter:drop-shadow(0 3px 5px rgba(0,0,0,.32))}
.cod-map-lock{position:absolute;left:7px;bottom:7px;padding:4px 8px;border-radius:99px;
  background:rgba(255,255,255,.94);font-size:10px;font-weight:600;color:var(--cod-muted)}
.cod-map-editing .cod-map-lock{opacity:0}

.cod-locbar{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;
  padding:8px 11px;background:#eaf7ef;border-radius:var(--cod-radius);color:#12813c}
.cod-loc-addr{font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cod-loc-coords{font-size:10px;opacity:.75;font-variant-numeric:tabular-nums;flex-shrink:0}

.cod-edit-btn{display:block;width:100%;margin-top:7px;padding:9px;border:1.5px solid var(--cod-border);
  background:var(--cod-field);border-radius:var(--cod-radius);font:inherit;font-size:12.5px;font-weight:600;
  color:var(--cod-muted);cursor:pointer;transition:all .16s var(--cod-ease)}
.cod-edit-btn:active{transform:scale(.97)}
.cod-edit-btn.cod-saving{background:var(--cod-brand);border-color:var(--cod-brand);color:#fff}

/* ── Submit ── */
.cod-form-error{font-size:12.5px;color:var(--cod-danger);margin-top:10px}
.cod-form-error:empty{display:none}
.cod-submit{width:100%;margin-top:14px;height:var(--cod-btn-height);display:flex;align-items:center;
  justify-content:center;flex-wrap:wrap;align-content:center;column-gap:8px;row-gap:2px;padding:0 14px;line-height:1.15;text-align:center;background:var(--cod-btn-bg);color:var(--cod-btn-color);border:0;
  border-radius:var(--cod-btn-radius);font:inherit;font-size:var(--cod-btn-size);font-weight:700;cursor:pointer;
  box-shadow:var(--cod-btn-shadow,none);
  transition:background .18s var(--cod-ease),transform .12s var(--cod-ease)}
.cod-submit:active{transform:scale(.985)}
.cod-submit.cod-ready{background:var(--cod-btn-ready)}
.cod-submit:disabled{opacity:.75;cursor:default}
.cod-submit-icon{font-size:1.1em;line-height:1}
${buttonAnimationCss('cod-submit', 'var(--cod-btn-solid)')}
${cardAnimationCss('cod-card', '.cod-bump-on,.cod-upsell-on')}
.cod-offer[aria-checked="true"] .cod-card-march rect{stroke:var(--cod-offer-accent)}
.cod-spinner{display:none;width:15px;height:15px;border:2px solid rgba(255,255,255,.35);
  border-top-color:#fff;border-radius:50%;animation:cod-spin .65s linear infinite}
.cod-loading .cod-spinner{display:block}
.cod-loading .cod-submit-label,.cod-loading .cod-submit-icon{opacity:.7}

/* ── Confirmación. SIN resumen: ni productos, ni cantidades, ni total. ── */
.cod-done{text-align:center;padding:26px 10px;animation:cod-in .45s var(--cod-ease) both}
.cod-done-tick{width:56px;height:56px;margin:0 auto 14px;border-radius:50%;background:#eaf7ef;
  display:grid;place-items:center;color:var(--cod-ok);
  animation:cod-pop .6s cubic-bezier(.34,1.42,.64,1) both}
.cod-done-tick svg{width:27px;height:27px;stroke-dasharray:26;stroke-dashoffset:26;
  animation:cod-draw .45s var(--cod-ease) .25s forwards}
@keyframes cod-pop{0%{transform:scale(.3);opacity:0}60%{transform:scale(1.12)}100%{transform:scale(1);opacity:1}}
@keyframes cod-draw{to{stroke-dashoffset:0}}
.cod-done h3{margin:0 0 6px;font-size:19px}
.cod-done p{margin:0 0 18px;color:var(--cod-muted);font-size:13.5px}
.cod-done-bar{height:3px;background:#eee;border-radius:99px;overflow:hidden;max-width:180px;margin:0 auto 8px}
.cod-done-bar span{display:block;height:100%;background:var(--cod-ok);width:0;
  animation:cod-fill linear forwards}
@keyframes cod-fill{to{width:100%}}
.cod-done small{font-size:11px;color:var(--cod-muted)}

/* ── Order bumps / upsells / downsells ── */
.cod-offers{display:grid;gap:12px;margin-bottom:16px}
.cod-offer{position:relative;display:flex;align-items:center;gap:12px;width:100%;padding:14px 14px;text-align:left;
  border:1.5px var(--offer-border-style,solid) var(--offer-border,var(--cod-border));border-radius:calc(var(--cod-radius) + 6px);background:var(--offer-bg,#fff);
  color:var(--cod-text);font:inherit;cursor:pointer;
  transition:border-color .2s var(--cod-ease),box-shadow .2s var(--cod-ease),transform .15s var(--cod-ease)}
.cod-offer:active{transform:scale(.99)}
.cod-offer-has-badge{margin-top:8px}
.cod-offer[aria-checked="true"]{border:2px solid var(--cod-offer-accent);
  box-shadow:var(--cod-offer-glow,0 0 0 7px color-mix(in srgb,var(--cod-offer-accent) 16%,transparent))}
.cod-offer-ribbon{position:absolute;top:-12px;right:16px;z-index:3;display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:99px;
  background:linear-gradient(90deg,var(--cod-badge-from),var(--cod-badge-to));color:var(--cod-badge-color);
  font-size:10.5px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;white-space:nowrap;pointer-events:none}
.cod-offer-ribbon-left{right:auto;left:16px}
.cod-offer-clock{display:inline-flex;align-items:center;gap:4px;font-variant-numeric:tabular-nums;letter-spacing:.02em}
.cod-offer-ribbon span+.cod-offer-clock{padding-left:6px;border-left:1px solid rgba(255,255,255,.45)}
.cod-offer-dot{width:22px;height:22px;border-radius:50%;border:2px solid #a9b0b8;flex-shrink:0;position:relative;background:#fff}
.cod-offer[aria-checked="true"] .cod-offer-dot{border-color:var(--cod-offer-accent)}
.cod-offer[aria-checked="true"] .cod-offer-dot::after{content:'';position:absolute;inset:4px;border-radius:50%;background:var(--cod-offer-accent)}
.cod-offer-text{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:2px}
.cod-offer-text b{font-size:15px;font-weight:800}
.cod-offer-text small{font-size:12px;color:var(--cod-muted)}
.cod-offer-save{display:inline-block;margin-top:4px;padding:3px 9px;border-radius:99px;background:var(--cod-save-bg);
  color:var(--cod-save-color);font-size:11px;font-weight:800}
.cod-offer-price{display:flex;flex-direction:column;align-items:flex-end;flex-shrink:0;line-height:1.1}
.cod-offer-price b{font-size:17px;font-weight:800}
.cod-offer-price s{font-size:12px;color:var(--cod-muted);margin-top:3px}
/* Ofertas en fila: 1 · 2 · 3 lado a lado, compactas (el formulario no se alarga).
   Sin círculo de selección: la elegida lleva el contorno y un fondo suave. */
.cod-offers-row{grid-template-columns:repeat(var(--cod-offer-cols,3),minmax(0,1fr));gap:6px;padding-top:4px;margin-bottom:12px}
.cod-offers-scroll{grid-template-columns:none;grid-auto-flow:column;grid-auto-columns:minmax(84px,1fr);overflow-x:auto;
  padding:8px 5px 6px;margin:0 -5px 12px;scrollbar-width:thin}
.cod-offers-row .cod-offer{flex-direction:column;justify-content:center;gap:0;padding:9px 4px 7px;text-align:center;min-width:0;height:100%;
  border-radius:calc(var(--cod-radius) + 3px);line-height:1.15}
.cod-offers-row .cod-offer-has-badge{margin-top:0;padding-top:12px}
.cod-offers-row .cod-offer[aria-checked="true"]{background:color-mix(in srgb,var(--cod-offer-accent) 7%,var(--offer-bg,#fff));
  box-shadow:var(--cod-offer-glow,0 0 0 3px color-mix(in srgb,var(--cod-offer-accent) 15%,transparent))}
.cod-offers-row .cod-offer-ribbon,.cod-offers-row .cod-offer-ribbon-left{left:50%;right:auto;transform:translateX(-50%);top:-8px;
  max-width:calc(100% - 6px);padding:2px 6px;font-size:7.5px;letter-spacing:.03em;gap:3px;overflow:hidden}
.cod-offers-row .cod-offer-ribbon span{overflow:hidden;text-overflow:ellipsis}
.cod-offer-q{font-size:11.5px;font-weight:700;color:var(--cod-muted)}
.cod-offers-row .cod-offer[aria-checked="true"] .cod-offer-q{color:var(--cod-text)}
.cod-offer-p{font-size:14px;font-weight:800;margin-top:1px;letter-spacing:-.01em}
.cod-offer-was{display:flex;align-items:center;justify-content:center;gap:4px;margin-top:2px;font-size:9.5px;max-width:100%}
.cod-offer-was s{color:var(--cod-muted)}
.cod-offer-was i{font-style:normal;font-weight:800;font-size:9px;padding:1px 5px;border-radius:99px;background:var(--cod-save-bg);color:var(--cod-save-color)}
.cod-offer-ship{margin-top:2px;font-size:9px;font-weight:700;color:var(--cod-save-color)}
/* Ofertas «con foto»: tarjetas en fila con la foto del producto, «2 UNIDADES»,
   el precio grande y el ahorro; la elegida con contorno grueso, fondo suave y
   un visto en la esquina. Los tamaños siguen el ancho de la tarjeta (cqi): el
   precio nunca se sale. Si la tarjeta es muy angosta, la foto va arriba. */
.cod-offers-photo{gap:9px;padding:12px 7px 6px;margin:0 -7px 14px}
.cod-offers-photo.cod-offers-scroll{grid-auto-columns:minmax(118px,1fr);padding:12px 7px 8px}
.cod-offer-cell{position:relative;display:flex;min-width:0}
.cod-offers-photo .cod-offer-ph{display:block;flex:1;width:100%;padding:8px 6px;text-align:left;
  /* Las no elegidas también con su marco completo (antes sin borde: solo se veía la sombra de las esquinas). */
  border:2px solid var(--offer-border,color-mix(in srgb,var(--cod-text) 13%,transparent));
  border-radius:calc(var(--cod-radius) + 8px);background:var(--offer-bg,#fff);min-width:0;overflow:visible;
  box-shadow:0 3px 12px -3px rgba(16,24,40,.16),0 1px 2px rgba(16,24,40,.06)}
.cod-offers-photo .cod-offer-ph.cod-offer-has-badge{padding-top:12px}
.cod-offers-photo .cod-offer-ph[aria-checked="true"]{border-color:var(--cod-offer-accent);
  background:color-mix(in srgb,var(--cod-offer-accent) 9%,var(--offer-bg,#fff));
  box-shadow:var(--cod-offer-glow,0 0 0 4px color-mix(in srgb,var(--cod-offer-accent) 14%,transparent))}
.cod-offer-tick{position:absolute;top:-7px;right:-6px;z-index:5;pointer-events:none;width:20px;height:20px;border-radius:50%;display:grid;place-items:center;
  background:#e6ebe8;border:2px solid #fff;color:transparent;box-shadow:0 1px 3px rgba(16,24,40,.18);transition:background .2s var(--cod-ease)}
.cod-offer-tick svg{width:12px;height:12px}
.cod-offer-ph[aria-checked="true"]+.cod-offer-tick{background:var(--cod-offer-accent);color:#fff}
.cod-offer-body{display:block;container-type:inline-size;min-width:0}
.cod-offer-row{display:flex;align-items:center;gap:4cqi;min-width:0}
.cod-offer-img{position:relative;flex:0 0 auto;width:clamp(18px,25cqi,40px);aspect-ratio:3/4}
.cod-offer-img img{position:absolute;width:92%;height:92%;left:4%;top:4%;object-fit:contain;border-radius:3px;background:#fff;
  filter:drop-shadow(0 1px 2px rgba(16,24,40,.2))}
.cod-offer-img-own img{left:0;top:0;width:100%;height:100%}
.cod-offer-img-2 img{width:74%;height:74%}
.cod-offer-img-2 img:nth-child(1){left:0;top:0}
.cod-offer-img-2 img:nth-child(2){left:26%;top:26%}
.cod-offer-img-3 img{width:62%;height:62%}
.cod-offer-img-3 img:nth-child(1){left:0;top:0}
.cod-offer-img-3 img:nth-child(2){left:19%;top:19%}
.cod-offer-img-3 img:nth-child(3){left:38%;top:38%}
.cod-offer-info{display:flex;flex-direction:column;align-items:flex-start;min-width:0;flex:1;line-height:1.12}
.cod-offers-photo .cod-offer-q{font-size:clamp(8px,8.4cqi,11px);font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--cod-muted);white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.cod-offers-photo .cod-offer-p{font-size:clamp(11.5px,13.4cqi,18px);font-weight:900;margin-top:1px;letter-spacing:-.02em;white-space:nowrap}
.cod-offer-sv,.cod-offer-sub{margin-top:2px;font-size:clamp(8px,8.4cqi,11px);font-weight:800;color:var(--cod-save-color);line-height:1.15;max-width:100%}
.cod-offer-sub{font-weight:600;color:var(--cod-muted)}
.cod-offers-photo .cod-offer-ribbon,.cod-offers-photo .cod-offer-ribbon-left{top:-10px;left:calc(50% - 8px);padding:3px 9px;font-size:9px;line-height:1.35;letter-spacing:.06em;max-width:calc(100% - 4px)}
/* Muy angosta: la foto arriba y el texto centrado. */
@container (max-width: 84px){
  .cod-offer-row{flex-direction:column;justify-content:center;gap:3px;text-align:center}
  .cod-offer-info{align-items:center}
  .cod-offer-img{width:clamp(24px,42cqi,34px)}
  .cod-offers-photo .cod-offer-p{font-size:clamp(11px,17cqi,15px)}
  .cod-offers-photo .cod-offer-q,.cod-offer-sv,.cod-offer-sub{font-size:clamp(7.5px,10.5cqi,10px)}
}
.cod-addons{display:grid;gap:9px;margin-top:4px}
/* Resumen del pedido: pequeño, encima del botón. */
.cod-summary{margin-top:12px;padding:8px 12px;border:1px solid var(--cod-border);border-radius:var(--cod-radius);
  background:var(--cod-field);font-size:12.5px;line-height:1.35;color:var(--cod-muted)}
.cod-summary[hidden]{display:none}
.cod-sum-row{display:flex;justify-content:space-between;gap:10px;padding:2px 0}
.cod-sum-row span:last-child{font-variant-numeric:tabular-nums;color:var(--cod-text);font-weight:600;white-space:nowrap}
.cod-sum-off span:last-child{color:var(--cod-ok)}
.cod-sum-total{margin-top:4px;padding-top:6px;border-top:1px dashed var(--cod-border);font-size:14px;color:var(--cod-text);font-weight:800}
.cod-sum-total span:last-child{font-weight:800}
.cod-has-tag{margin-top:12px}
.cod-tag{position:absolute;top:-12px;z-index:3;display:inline-flex;align-items:center;gap:6px;max-width:calc(100% - 24px);
  padding:4px 10px;border-radius:999px;background:var(--tag-bg,#e11d48);color:#fff;font-size:11.5px;font-weight:800;line-height:1.2;
  letter-spacing:.01em;white-space:nowrap;box-shadow:0 4px 10px -3px color-mix(in srgb,var(--tag-bg,#e11d48) 60%,transparent),inset 0 1px 0 rgba(255,255,255,.25);
  pointer-events:none}
.cod-tag-right{right:12px}.cod-tag-left{left:12px}
.cod-tag-text{overflow:hidden;text-overflow:ellipsis}
.cod-tag-clock{display:inline-flex;align-items:center;gap:4px;font-variant-numeric:tabular-nums}
.cod-tag-text+.cod-tag-clock{padding-left:6px;border-left:1px solid rgba(255,255,255,.45)}
.cod-tag-clock b{font-weight:800}
.cod-bump{position:relative;display:flex;align-items:center;gap:12px;padding:14px 14px;cursor:pointer;
  border-radius:var(--cod-radius);transition:transform .15s var(--cod-ease),box-shadow .2s var(--cod-ease)}
.cod-bump:active{transform:scale(.99)}
.cod-bump{flex-wrap:wrap}
/* Marcado: se nota a simple vista (borde verde sólido, fondo verde suave y «Agregado a tu pedido»).
   Gana sobre el borde y el fondo que eligió el comerciante, que van en el estilo de la tarjeta. */
.cod-bump-on,.cod-upsell-on{border:2px solid var(--cod-ok)!important;
  background:color-mix(in srgb,var(--cod-ok) 9%,var(--cod-surface,#fff))!important;
  box-shadow:0 0 0 3px color-mix(in srgb,var(--cod-ok) 20%,transparent)}
.cod-bump-on .cod-card-march,.cod-upsell-on .cod-card-march{display:none}
.cod-added{display:none;flex-basis:100%;align-items:center;gap:6px;margin-top:2px;padding:6px 10px;border-radius:9px;
  background:var(--cod-ok);color:#fff;font-size:12.5px;font-weight:700;line-height:1.25}
.cod-added svg{flex-shrink:0}
.cod-added b{font-weight:800}
.cod-bump-on .cod-added,.cod-upsell-on .cod-added{display:flex;animation:cod-in .25s var(--cod-ease) both}
@media (prefers-reduced-motion:reduce){.cod-bump-on .cod-added,.cod-upsell-on .cod-added{animation:none}}
.cod-bump input{position:absolute;opacity:0;width:0;height:0}
.cod-bump-box{flex-shrink:0;width:24px;height:24px;border:2px solid #9a9a9a;border-radius:6px;background:#fff;position:relative;
  transition:background .2s,border-color .2s}
.cod-bump input:checked+.cod-bump-box{background:var(--cod-ok);border-color:var(--cod-ok);animation:cod-bump-pop .3s cubic-bezier(.34,1.56,.64,1)}
@keyframes cod-bump-pop{0%{transform:scale(.7)}60%{transform:scale(1.15)}100%{transform:scale(1)}}
@media (prefers-reduced-motion:reduce){.cod-bump input:checked+.cod-bump-box{animation:none}}
.cod-bump input:checked+.cod-bump-box::after{content:'';position:absolute;left:7px;top:3px;width:5px;height:10px;
  border:2px solid #fff;border-top:0;border-left:0;transform:rotate(45deg)}
.cod-bump-img{width:56px;height:56px;object-fit:contain;border-radius:8px;flex-shrink:0}
.cod-bump-text{flex:1;min-width:0}
.cod-bump-title{display:block;font-size:13.5px;line-height:1.35;color:var(--cod-text)}
.cod-bump-title b{font-weight:800}
.cod-bump-text small,.cod-upsell-body small{display:block;font-size:12px;color:var(--cod-muted);margin-top:2px;line-height:1.35}
.cod-bump-price,.cod-upsell-price{display:inline-block;margin-top:3px;font-weight:800;font-size:13.5px;white-space:nowrap}
.cod-bump-price s,.cod-upsell-price s{color:var(--cod-muted);font-weight:400;margin-right:5px;font-size:12px}

.cod-upsell{position:relative;display:flex;align-items:center;gap:11px;padding:12px 13px;
  border-radius:var(--cod-radius);background:var(--cod-surface);animation:cod-in .3s var(--cod-ease) both}
.cod-upsell{flex-wrap:wrap}
.cod-upsell-img{width:52px;height:52px;object-fit:cover;border-radius:8px;flex-shrink:0}
.cod-upsell-body{flex:1;min-width:0}
.cod-upsell-body b{display:block;font-size:13.5px;line-height:1.3}
.cod-upsell-body small{display:block;font-size:11.5px;color:var(--cod-muted);margin:1px 0 3px}
.cod-upsell-price{font-weight:700;font-size:14px}
.cod-upsell-price s{color:var(--cod-muted);font-weight:400;margin-right:5px;font-size:12px}
.cod-upsell-add{flex-shrink:0;padding:8px 16px;border:1.5px solid var(--cod-brand);background:var(--cod-brand);
  color:#fff;border-radius:99px;font:inherit;font-size:12.5px;font-weight:700;cursor:pointer;
  transition:transform .12s var(--cod-ease)}
.cod-upsell-add:active{transform:scale(.94)}
.cod-upsell-on .cod-upsell-add{background:transparent;color:var(--cod-brand)}

/* ── Modal (modo popup) ── */
.cod-ico{display:inline-flex;align-items:center}.cod-ico-svg{width:1.25em;height:1.25em;display:block}
/* La capa ocupa SOLO la parte visible de la pantalla (--cod-vv-*): con el teclado
   abierto la ventana se encoge en vez de taparlo todo, y la X siempre se ve. */
.cod-modal-overlay{position:fixed;left:0;right:0;top:var(--cod-vv-top,0px);height:var(--cod-vv-h,100%);
  z-index:2147483000;display:flex;align-items:flex-end;justify-content:center;
  background:rgba(0,0,0,.55);opacity:0;transition:opacity .22s var(--cod-ease);overscroll-behavior:contain}
.cod-modal-overlay.cod-open{opacity:1}
.cod-modal{position:relative;display:flex;flex-direction:column;width:100%;max-width:440px;
  max-height:calc(var(--cod-vv-h,100vh) - 28px);background:var(--cod-surface);border-radius:20px 20px 0 0;
  transform:translateY(40px);transition:transform .32s cubic-bezier(.34,1.42,.64,1);overflow:hidden}
.cod-modal-overlay.cod-open .cod-modal{transform:none}
.cod-modal-head{position:relative;flex:none;height:44px}
.cod-modal-head::before{content:'';position:absolute;left:50%;top:8px;width:38px;height:4px;margin-left:-19px;
  border-radius:4px;background:rgba(0,0,0,.14)}
.cod-modal-title{display:none}
.cod-modal-close{position:absolute;top:8px;right:10px;z-index:2;display:grid;place-items:center;width:34px;height:34px;
  border:0;border-radius:50%;background:rgba(0,0,0,.07);color:var(--cod-text);cursor:pointer;padding:0}
.cod-modal-close svg{width:18px;height:18px}
.cod-modal-body{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:0 14px 14px;
  touch-action:pan-y}
/* Nada dentro de la ventana puede ser más ancho que ella (antes, en el iPhone, algo que se salía un poco
   —un bloque de HTML de la tienda, una animación— dejaba mover el formulario de lado y se veía cortado). */
.cod-modal-body>.cod-root{max-width:100%;overflow-x:clip}
.cod-modal-body img,.cod-modal-body video,.cod-modal-body iframe{max-width:100%}
.cod-modal-body .cod-root{box-shadow:none;padding:0 8px 8px}
/* Teclado abierto: la ventana ocupa toda la parte visible (sin el margen de arriba
   ni las esquinas de hoja) y se desplaza por dentro para ver lo de arriba. */
.cod-modal-overlay.cod-kb{padding:0;align-items:stretch}
.cod-modal-overlay.cod-kb .cod-modal{max-height:none;height:100%;max-width:none;border-radius:0;transform:none;transition:none;box-shadow:none}
.cod-modal-overlay.cod-kb .cod-modal-head{height:40px}
.cod-modal-overlay.cod-kb .cod-modal-head::before{display:none}
.cod-modal-overlay.cod-kb .cod-modal-close{top:4px}
.cod-modal-overlay.cod-kb .cod-modal-body{padding-bottom:24px}
.cod-modal-overlay.cod-kb .cod-modal-body>.cod-root{max-width:520px;margin:0 auto}
/* Desde abajo: en computadora se centra como ventana. */
@media(min-width:540px){
  .cod-mode-sheet{align-items:center}
  .cod-mode-sheet .cod-modal{border-radius:18px}
  .cod-mode-sheet .cod-modal-head::before{display:none}
}
/* Ventana flotante: centrada con margen, entra creciendo. */
.cod-mode-popup{align-items:center;padding:14px}
.cod-mode-popup .cod-modal{border-radius:18px;max-height:calc(var(--cod-vv-h,100vh) - 28px);transform:scale(.92);
  box-shadow:0 24px 60px -12px rgba(0,0,0,.45)}
.cod-mode-popup .cod-modal-head::before{display:none}
/* Página completa: ocupa toda la pantalla con su barra arriba. */
.cod-mode-page{align-items:stretch;background:var(--cod-surface);-webkit-backdrop-filter:none;backdrop-filter:none}
.cod-mode-page .cod-modal{max-width:none;max-height:none;height:100%;border-radius:0;transform:translateY(16px)}
.cod-mode-page .cod-modal-head{height:54px;border-bottom:1px solid var(--cod-border);display:flex;align-items:center;justify-content:center}
.cod-mode-page .cod-modal-head::before{display:none}
.cod-mode-page .cod-modal-title{display:block;font-weight:800;font-size:16px;color:var(--cod-text)}
.cod-mode-page .cod-modal-close{top:10px}
.cod-mode-page .cod-modal-body{padding-top:12px}
.cod-mode-page .cod-modal-body>.cod-root{max-width:520px;margin:0 auto}

/* «Antes de irte»: «Elige un regalo» y encuesta al cerrar sin pedir */
.cod-exit-layer{padding:4px 8px 8px}
.cod-exit{display:flex;flex-direction:column;align-items:center;text-align:center;gap:10px;color:var(--cod-text);
  animation:cod-exit-in .32s cubic-bezier(.2,.8,.2,1) both}
@keyframes cod-exit-in{from{opacity:0;transform:translateY(10px) scale(.98)}to{opacity:1;transform:none}}
.cod-exit-badge{display:inline-block;padding:5px 12px;border-radius:999px;background:var(--cx-badge-bg,var(--cod-brand));color:var(--cx-badge-text,#fff);
  font-size:11px;font-weight:800;letter-spacing:.08em}
.cod-gift-hero{display:grid;place-items:center;width:62px;height:62px;border-radius:50%;margin-top:2px;
  background:color-mix(in srgb,var(--cx-accent,var(--cod-brand)) 12%,var(--cod-surface));color:var(--cx-accent,var(--cod-brand));
  animation:cod-gift-wiggle 2.6s ease-in-out .5s infinite}
.cod-gift-hero svg{width:32px;height:32px}
@keyframes cod-gift-wiggle{0%,70%,100%{transform:none}76%{transform:rotate(-10deg) scale(1.06)}84%{transform:rotate(9deg) scale(1.06)}92%{transform:rotate(-4deg)}}
.cod-gifts{display:flex;flex-direction:column;gap:10px;width:100%;margin-top:6px}
.cod-gift{display:flex;align-items:center;gap:12px;width:100%;min-height:68px;padding:11px 14px 11px 11px;text-align:left;
  border:1.5px solid var(--cod-border);border-radius:calc(var(--cod-radius,12px) + 2px);background:var(--cod-field);color:var(--cod-text);
  font:inherit;cursor:pointer;transition:border-color .15s ease,background .15s ease,box-shadow .15s ease,transform .12s ease}
.cod-gift:active{transform:scale(.99)}
.cod-gift[aria-checked="true"]{border-color:var(--cx-accent,var(--cod-brand));background:color-mix(in srgb,var(--cx-accent,var(--cod-brand)) 6%,var(--cod-field));
  box-shadow:0 0 0 3px color-mix(in srgb,var(--cx-accent,var(--cod-brand)) 14%,transparent)}
.cod-gift-ico{flex:none;display:grid;place-items:center;width:46px;height:46px;border-radius:12px;overflow:hidden;
  background:color-mix(in srgb,var(--cx-accent,var(--cod-brand)) 10%,var(--cod-surface));color:var(--cx-accent,var(--cod-brand))}
.cod-gift-ico svg{width:24px;height:24px}
.cod-gift-ico img{width:100%;height:100%;object-fit:cover}
.cod-gift-txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.cod-gift-txt b{font-size:15.5px;font-weight:800;line-height:1.25}
.cod-gift-txt small{display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-size:13px;color:var(--cod-muted);font-weight:600}
.cod-gift-worth[hidden]{display:none}
.cod-gift-txt em{background:var(--cx-free,var(--cod-ok,#16a34a))!important}
.cod-gift-txt em,.cod-exit-applied em{font-style:normal;font-size:11px;font-weight:900;letter-spacing:.06em;padding:3px 8px;border-radius:999px;
  background:var(--cod-ok,#16a34a);color:#fff}
.cod-gift-radio{flex:none;display:grid;place-items:center;width:24px;height:24px;border-radius:50%;border:2px solid var(--cod-border);
  background:var(--cod-surface);color:transparent;transition:all .15s ease}
.cod-gift-radio svg{width:14px;height:14px}
.cod-gift[aria-checked="true"] .cod-gift-radio{border-color:var(--cx-accent,var(--cod-brand));background:var(--cx-accent,var(--cod-brand));color:#fff}
.cod-exit-title{margin:6px 0 0;color:var(--cx-title,inherit);font-size:21px;font-weight:800;line-height:1.2;letter-spacing:-.01em}
.cod-exit-text{margin:0;font-size:14.5px;line-height:1.45;color:var(--cx-text,var(--cod-muted));max-width:340px}
.cod-exit-cta{width:100%;height:var(--cod-btn-height,52px);margin-top:6px;border:0;border-radius:var(--cod-btn-radius,12px);
  background:var(--cx-btn-bg,var(--cod-btn-bg,var(--cx-accent,var(--cod-brand))));color:var(--cx-btn-text,var(--cod-btn-color,#fff));font:inherit;font-size:16.5px;font-weight:800;
  cursor:pointer;box-shadow:var(--cod-btn-shadow,0 8px 18px -8px rgba(0,0,0,.45));transition:transform .12s ease,opacity .15s ease}
.cod-exit[style*="--cx-btn-bg"] .cod-exit-cta{background-image:none}
.cod-exit-cta:active{transform:scale(.985)}
.cod-exit-cta:disabled{opacity:.45;cursor:default;box-shadow:none}
.cod-exit-no{border:0;background:none;color:var(--cod-muted);font:inherit;font-size:14px;font-weight:600;padding:8px 14px;cursor:pointer;
  text-decoration:underline;text-underline-offset:3px}
.cod-exit-opts{display:flex;flex-direction:column;gap:8px;width:100%;margin-top:4px}
.cod-exit-opt{display:flex;align-items:center;gap:12px;width:100%;min-height:48px;padding:10px 14px;text-align:left;
  border:1.5px solid var(--cod-border);border-radius:var(--cod-radius,12px);background:var(--cod-field);color:var(--cod-text);
  font:inherit;font-size:15px;font-weight:600;cursor:pointer;transition:border-color .15s ease,background .15s ease}
.cod-exit-opt[aria-checked="true"]{border-color:var(--cx-accent,var(--cod-brand));background:color-mix(in srgb,var(--cx-accent,var(--cod-brand)) 7%,var(--cod-field))}
.cod-exit-dot{flex:none;width:20px;height:20px;border-radius:50%;border:2px solid var(--cod-border);background:var(--cod-surface);
  box-shadow:inset 0 0 0 4px var(--cod-surface);transition:all .15s ease}
.cod-exit-opt[aria-checked="true"] .cod-exit-dot{border-color:var(--cx-accent,var(--cod-brand));background:var(--cx-accent,var(--cod-brand))}
.cod-exit-comment{width:100%;box-sizing:border-box;min-height:64px;padding:12px 14px;border:1.5px solid var(--cod-border);
  border-radius:var(--cod-radius,12px);background:var(--cod-field);color:var(--cod-text);font:inherit;font-size:16px;resize:vertical}
.cod-exit-comment:focus{outline:none;border-color:var(--cx-accent,var(--cod-brand))}
.cod-exit-thanks{padding:28px 8px}
.cod-exit-ok{display:grid;place-items:center;width:64px;height:64px;border-radius:50%;background:var(--cod-ok,#16a34a);color:#fff}
.cod-exit-ok svg{width:34px;height:34px}
.cod-exit-applied{display:flex;align-items:center;gap:10px;margin-top:12px;padding:10px 12px;border-radius:var(--cod-radius,12px);
  background:color-mix(in srgb,var(--cod-ok,#16a34a) 10%,transparent);color:var(--cod-ok,#16a34a);font-size:14px;font-weight:700}
.cod-exit-applied svg{flex:none;width:20px;height:20px}
.cod-exit-applied>span{flex:1;min-width:0;color:var(--cod-text);font-weight:600}
.cod-exit-applied>span b{font-weight:800}
.cod-exit-change{flex:none;border:0;background:none;color:var(--cod-text);font:inherit;font-size:13.5px;font-weight:700;padding:4px 2px;
  cursor:pointer;text-decoration:underline;text-underline-offset:3px}

@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;
