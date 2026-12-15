import type { HelpBanner, WidgetConfig } from '@cod/contracts';
import type { FormState } from '../index';

/**
 * «¿Necesitas ayuda?»: banner con un botón a WhatsApp para quien se traba
 * llenando el formulario. Sale una sola vez por visita, cuando se cumple
 * cualquiera de las reglas encendidas:
 *   - tocó «Finalizar pedido» N veces sin que se hiciera el pedido;
 *   - lleva X segundos con el formulario abierto sin pedir.
 * El mensaje ya va escrito (con el producto, su nombre y lo que le faltó).
 * Nunca sale a quien no puede pedir (bloqueado por la tienda o por Figui): si
 * ya estaba a la vista, se quita.
 */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const color = (v: string) => (/^#[0-9a-fA-F]{6}$/.test(v) ? v : '');

const WA_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.47 14.38c-.3-.15-1.75-.86-2.02-.96-.27-.1-.47-.15-.67.15-.2.3-.77.96-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.25-.46-2.38-1.47-.88-.79-1.47-1.76-1.65-2.05-.17-.3-.02-.46.13-.6.13-.14.3-.35.44-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.6-.92-2.2-.24-.58-.49-.5-.67-.5h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.21 3.08.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.7.63.71.22 1.36.19 1.87.12.57-.09 1.75-.72 2-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35zM12.05 21.5h-.01a9.4 9.4 0 0 1-4.8-1.32l-.34-.2-3.57.94.95-3.48-.22-.36a9.38 9.38 0 0 1-1.44-5.01c0-5.19 4.23-9.42 9.43-9.42 2.52 0 4.88.98 6.66 2.76a9.36 9.36 0 0 1 2.76 6.67c0 5.2-4.23 9.42-9.42 9.42zm8.02-17.44A11.27 11.27 0 0 0 12.05.75C5.8.75.72 5.83.72 12.08c0 2 .52 3.95 1.52 5.66L.62 23.25l5.65-1.48a11.3 11.3 0 0 0 5.78 1.48h.01c6.24 0 11.33-5.08 11.33-11.33 0-3.03-1.18-5.87-3.32-8.01z"/></svg>';

/** Enlace a WhatsApp con el mensaje ya escrito (api.whatsapp.com: respeta los emojis). */
export function helpWhatsappUrl(phone: string, message: string): string {
  return `https://api.whatsapp.com/send/?phone=${phone.replace(/\D/g, '')}&text=${encodeURIComponent(message)}&type=phone_number&app_absent=0`;
}

/** Cambia {producto} {nombre} {telefono} {faltan} y limpia lo que quede vacío. */
export function fillHelpMessage(tpl: string, vars: Record<string, string>): string {
  return tpl
    .replace(/\{(producto|nombre|telefono|faltan)\}/gi, (_, k: string) => vars[k.toLowerCase()] ?? '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
}

/** El banner (también lo usa la vista previa del panel). */
export function helpBannerHtml(cfg: HelpBanner, href: string): string {
  const c = cfg.colors;
  const vars = [
    color(c.bg) && `--cod-help-bg:${c.bg}`,
    color(c.title) && `--cod-help-title:${c.title}`,
    color(c.text) && `--cod-help-text:${c.text}`,
    color(c.buttonBg) && `--cod-help-btn:${c.buttonBg}`,
    color(c.buttonText) && `--cod-help-btn-text:${c.buttonText}`,
  ].filter(Boolean).join(';');
  return `
    <div class="cod-help-card"${vars ? ` style="${vars}"` : ''}>
      <button type="button" class="cod-help-x" aria-label="Cerrar">&times;</button>
      <div class="cod-help-head">
        <span class="cod-help-ico">${WA_ICON}</span>
        <div class="cod-help-txt">
          ${cfg.title ? `<b>${esc(cfg.title)}</b>` : ''}
          ${cfg.text ? `<span>${esc(cfg.text)}</span>` : ''}
        </div>
      </div>
      <a class="cod-help-btn" href="${esc(href)}" target="_blank" rel="noopener">${WA_ICON}<span>${esc(cfg.button || 'Escribir por WhatsApp')}</span></a>
    </div>`;
}

export function setupHelp(root: HTMLElement, config: WidgetConfig, state: FormState): void {
  const cfg = config.settings.helpBanner;
  const phone = (cfg?.phone || config.settings.confirmation?.whatsapp?.phone || '').replace(/\D/g, '');
  if (!cfg?.enabled || phone.length < 8) return;
  const { failedSubmits, timeOnForm } = cfg.rules;
  if (!failedSubmits.enabled && !timeOnForm.enabled) return;

  const form = root.querySelector<HTMLFormElement>('.cod-form');
  if (!form) return;
  let shown = false;
  let missing: string[] = [];
  const labelOf = (key: string) => {
    const f = config.fields.find((x) => x.key === key);
    return (f?.label || f?.placeholder || '').replace(/\s*\*$/, '').trim();
  };

  const show = () => {
    if (shown || state.noHelp || !form.isConnected || root.querySelector('.cod-done')) return;
    shown = true;
    const v = state.values;
    const message = fillHelpMessage(cfg.message, {
      producto: config.product.title || '',
      nombre: (v.fullName || v.name || v.firstName || '').trim(),
      telefono: (v.phone || '').trim(),
      faltan: missing.map(labelOf).filter(Boolean).join(', '),
    });
    const box = document.createElement('div');
    box.className = 'cod-help';
    box.setAttribute('role', 'status');
    box.innerHTML = helpBannerHtml(cfg, helpWhatsappUrl(phone, message));
    box.querySelector('.cod-help-x')!.addEventListener('click', () => box.remove());
    form.appendChild(box);
    requestAnimationFrame(() => box.classList.add('cod-help-in'));
  };

  state.onNoHelp(() => root.querySelectorAll('.cod-help').forEach((el) => el.remove()));

  if (failedSubmits.enabled) {
    const check = (keys: string[]) => {
      if (keys.length) missing = keys;
      if (state.failedSubmits >= failedSubmits.times) show();
    };
    state.onSubmitFail(check);
    if (state.failedSubmits) check([]);
  }
  if (timeOnForm.enabled) {
    const left = timeOnForm.seconds * 1000 - (performance.now() - state.startedPerf);
    window.setTimeout(() => {
      // Si se está enviando el pedido en este momento, no se interrumpe.
      if (root.querySelector('.cod-submit.cod-loading')) return;
      show();
    }, Math.max(0, left));
  }
}
