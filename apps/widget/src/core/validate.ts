import { isAcceptedPhone, PHONE_ERROR_MESSAGE, type Field } from '@cod/contracts';

/**
 * MISMAS reglas que el servidor: ambos leen el `Field` de @cod/contracts.
 * El cliente valida para dar feedback instantáneo; la verdad está en el backend.
 */
export function validateField(f: Field, value: string): string | null {
  const v = (value ?? '').trim();

  if (f.type === 'location') {
    return f.required && !v ? 'Elige cómo darnos tu dirección: tu ubicación o escribirla.' : null;
  }
  if (f.type === 'checkbox') {
    return f.required && v !== 'true' ? 'Marca esta casilla para continuar.' : null;
  }
  if (f.required && !v) return `${f.label || 'Este campo'} es obligatorio.`;
  if (!v) return null;

  const { minLength, maxLength, regex, message } = f.validation;
  if (minLength != null && v.length < minLength) return message ?? `Mínimo ${minLength} caracteres.`;
  if (maxLength != null && v.length > maxLength) return message ?? `Máximo ${maxLength} caracteres.`;
  if (regex && !new RegExp(regex).test(v)) return message ?? 'Formato no válido.';

  // Correo opcional mal escrito: no frena el pedido (el pedido sale sin correo en
  // Shopify y lo que escribió queda en las respuestas). Solo si es obligatorio se pide bien.
  if (f.type === 'email' && f.required && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return 'Revisa el correo.';
  if (f.type === 'phone' && !validPhone(v)) return PHONE_ERROR_MESSAGE;
  return null;
}

/** Reglas condicionales: "si provincia = X, muestra el campo Y". */
export function isVisible(f: Field, values: Record<string, string>): boolean {
  if (!f.visible) return false;
  return f.conditions.every((c) => {
    const v = values[c.field] ?? '';
    switch (c.op) {
      case 'eq': return v === String(c.value);
      case 'neq': return v !== String(c.value);
      case 'contains': return v.includes(String(c.value));
      case 'empty': return v === '';
      case 'notEmpty': return v !== '';
      case 'gt': return Number(v) > Number(c.value);
      case 'gte': return Number(v) >= Number(c.value);
      case 'lt': return Number(v) < Number(c.value);
      case 'lte': return Number(v) <= Number(c.value);
      default: return true;
    }
  });
}

/**
 * Teléfono aceptado: SOLO República Dominicana (809/829/849) o Estados Unidos
 * (con Puerto Rico). La misma regla que aplica el servidor (@cod/contracts).
 */
export function validPhone(v: string): boolean {
  return isAcceptedPhone(v);
}
