import { useState } from 'react';

/**
 * Foto de una tarjeta de cantidad (diseño «En fila con foto»): se elige entre
 * las fotos del producto en Shopify o se pega un enlace. Vacía = la foto
 * principal del producto (una por unidad).
 */
export function OfferPhoto({ label, value, images, onChange }: {
  label: string; value: string; images: string[]; onChange: (url: string) => void;
}) {
  const [link, setLink] = useState(false);
  const [draft, setDraft] = useState('');
  const ok = /^https:\/\//i.test(value);
  return (
    <div className="op">
      <style>{CSS}</style>
      <div className="op-head">
        <span className="op-now">{ok ? <img src={value} alt="" /> : <i>Foto del producto</i>}</span>
        <div className="op-txt">
          <b>{label}</b>
          <small>{ok ? 'Foto elegida' : 'Sale la foto principal del producto (una por unidad).'}</small>
        </div>
        {ok && <button type="button" className="op-clear" onClick={() => onChange('')}>Usar la del producto</button>}
      </div>
      {images.length > 0 && (
        <div className="op-grid" role="radiogroup" aria-label={`Foto para ${label}`}>
          {images.map((u) => (
            <button key={u} type="button" role="radio" aria-checked={value === u} className={value === u ? 'on' : ''}
              onClick={() => onChange(value === u ? '' : u)} title="Usar esta foto"><img src={u} alt="" loading="lazy" /></button>
          ))}
        </div>
      )}
      {link ? (
        <div className="op-link">
          <input type="url" placeholder="https://… (enlace de la foto)" value={draft} onChange={(e) => setDraft(e.target.value.trim())} aria-label="Enlace de la foto" />
          <button type="button" disabled={!/^https:\/\/\S+$/i.test(draft)} onClick={() => { onChange(draft); setLink(false); setDraft(''); }}>Usar</button>
          <button type="button" className="op-cancel" onClick={() => { setLink(false); setDraft(''); }}>Cancelar</button>
        </div>
      ) : (
        <button type="button" className="op-paste" onClick={() => setLink(true)}>Usar otra foto (pegar enlace)</button>
      )}
    </div>
  );
}

const CSS = `
.op{border:1px solid #E4E7EC;border-radius:12px;padding:10px;margin-top:8px;background:#fff}
.op-head{display:flex;align-items:center;gap:10px}
.op-now{width:44px;height:44px;flex:0 0 44px;border-radius:9px;background:#F2F4F7;display:grid;place-items:center;overflow:hidden}
.op-now img{width:100%;height:100%;object-fit:contain}
.op-now i{font-style:normal;font-size:8.5px;line-height:1.1;text-align:center;color:#667085;padding:2px}
.op-txt{flex:1;min-width:0;display:flex;flex-direction:column}
.op-txt b{font-size:13.5px}
.op-txt small{font-size:12px;color:#667085}
.op-clear,.op-paste,.op-cancel{border:0;background:none;color:#2f5fd0;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;padding:4px 2px}
.op-grid{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.op-grid button{width:48px;height:48px;padding:2px;border-radius:9px;border:2px solid #E4E7EC;background:#fff;cursor:pointer}
.op-grid button.on{border-color:#2f5fd0;box-shadow:0 0 0 3px rgba(47,95,208,.18)}
.op-grid img{width:100%;height:100%;object-fit:contain;border-radius:6px}
.op-paste{margin-top:6px}
.op-link{display:flex;gap:6px;margin-top:8px;align-items:center}
.op-link input{flex:1;min-width:0;padding:7px 9px;border:1px solid #D0D5DD;border-radius:8px;font:inherit;font-size:13px}
.op-link button:not(.op-cancel){padding:7px 12px;border:0;border-radius:8px;background:#111;color:#fff;font:inherit;font-size:13px;font-weight:600;cursor:pointer}
.op-link button:disabled{opacity:.4;cursor:default}
html.cod-dark .op{background:#1a1e25;border-color:#2b313b}
html.cod-dark .op-now{background:#232833}
html.cod-dark .op-txt small,html.cod-dark .op-now i{color:#9aa3b2}
html.cod-dark .op-grid button{background:#232833;border-color:#2b313b}
html.cod-dark .op-link input{background:#232833;border-color:#353c48;color:#e6e8ec}
html.cod-dark .op-clear,html.cod-dark .op-paste,html.cod-dark .op-cancel{color:#7ea2ff}
`;
