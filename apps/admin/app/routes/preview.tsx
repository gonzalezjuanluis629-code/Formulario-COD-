/**
 * Iframe de vista previa.
 *
 * Monta el MISMO widget que corre en la tienda, pero en modo demo:
 * no llama al App Proxy, recibe los campos y los tokens por postMessage
 * desde el builder. Si aquí se ve bien, en la tienda se ve bien.
 *
 * Ruta pública (sin autenticación): no expone ningún dato — todo lo que
 * pinta llega por postMessage desde el admin, que sí está autenticado.
 */
export function loader() {
  // Figui también la muestra (el editor va dentro de Figui, y esta dentro del editor).
  const figui = (process.env.FIGUI_APP_URL ?? '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean).join(' ');
  return new Response(HTML, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // Solo se puede embeber desde el admin de Shopify (o desde Figui).
      'Content-Security-Policy': `frame-ancestors 'self' https://admin.shopify.com https://*.myshopify.com ${figui}`.trim(),
    },
  });
}

const HTML = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  body{margin:0;padding:20px 16px;background:#f1f1f1;
    font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif}
  #root{max-width:420px;margin:0 auto}
  .empty{padding:60px 20px;text-align:center;color:#8a8a8a;font-size:13px}
</style></head>
<body>
<div id="root"><div class="empty">Añade un campo para ver la vista previa.</div></div>

<script type="module">
  import { renderPreview } from '/widget/preview.js';

  window.addEventListener('message', (e) => {
    if (e.source !== parent || e.origin !== location.origin) return;
    if (e.data?.type !== 'cod:preview') return;
    try {
      document.body.style.background = e.data.dark ? '#10141a' : '';
      renderPreview(document.getElementById('root'), e.data.fields, e.data.tokens, {
        selectedKey: e.data.selectedKey ?? null,
        showTrigger: !!e.data.showTrigger,
        offers: e.data.offers || [],
        addons: e.data.addons || [],
        unitPriceCents: e.data.unitPriceCents || 0,
        shipping: e.data.shipping || null,
        gpsEnabled: e.data.gpsEnabled !== false,
        focus: e.data.focus || null,
        exit: e.data.exit || null,
        help: e.data.help || null,
        productImage: e.data.productImage || null,
        onSelect: (key) => parent.postMessage({ type: 'cod:select', key }, location.origin),
      });
    } catch (err) {
      console.error('[preview]', err);
    }
  });

  // Avisamos al builder de que ya podemos recibir datos (él responde con los campos).
  parent.postMessage({ type: 'cod:preview-ready' }, location.origin);
</script>
</body></html>`;
