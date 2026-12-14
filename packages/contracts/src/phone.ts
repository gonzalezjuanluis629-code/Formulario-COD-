/**
 * Teléfonos que acepta el formulario: SOLO República Dominicana y Estados
 * Unidos (con Puerto Rico). Así, un número mal escrito (un dígito de más o de
 * menos, o un código de área que no existe) no se convierte en un pedido que
 * nadie puede confirmar.
 *
 * Se aceptan escritos de cualquier forma: «809 555 1234», «(829)555-1234»,
 * «+1 849 555 1234», «18095551234»… Siempre 10 dígitos (más el 1 del país si
 * lo ponen); el número local (la central) no empieza por 0 ni 1.
 */

/** Códigos de área de República Dominicana. */
export const DO_AREA_CODES = ['809', '829', '849'] as const;

/** Puerto Rico (territorio de EE. UU.; muchos clientes compran desde allá). */
export const PR_AREA_CODES = ['787', '939'] as const;

/**
 * Códigos de área de Estados Unidos (los 50 estados y Washington D. C.), sin
 * los números gratuitos (800, 833…), los de pago (900) ni los no geográficos
 * (500, 533…). Sacados de la base de datos de numeración de Google
 * (libphonenumber 1.11.17).
 */
export const US_AREA_CODES: readonly string[] = [
  '201', '202', '203', '205', '206', '207', '208', '209', '210', '212', '213', '214', '215', '216', '217', '218', '219', '220', '223', '224',
  '225', '227', '228', '229', '231', '234', '235', '239', '240', '248', '251', '252', '253', '254', '256', '260', '262', '267', '269', '270',
  '272', '276', '279', '281', '283', '301', '302', '303', '304', '305', '307', '308', '309', '310', '312', '313', '314', '315', '316', '317',
  '318', '319', '320', '321', '323', '325', '326', '327', '329', '330', '331', '332', '334', '336', '337', '339', '341', '346', '347', '350',
  '351', '352', '360', '361', '363', '364', '369', '380', '385', '386', '401', '402', '404', '405', '406', '407', '408', '409', '410', '412',
  '413', '414', '415', '417', '419', '423', '424', '425', '430', '432', '434', '435', '440', '442', '443', '445', '447', '448', '458', '463',
  '464', '469', '470', '472', '475', '478', '479', '480', '484', '501', '502', '503', '504', '505', '507', '508', '509', '510', '512', '513',
  '515', '516', '517', '518', '520', '530', '531', '534', '539', '540', '541', '551', '557', '559', '561', '562', '563', '564', '567', '570',
  '571', '572', '573', '574', '575', '580', '582', '585', '586', '601', '602', '603', '605', '606', '607', '608', '609', '610', '612', '614',
  '615', '616', '617', '618', '619', '620', '623', '626', '628', '629', '630', '631', '636', '640', '641', '645', '646', '650', '651', '656',
  '657', '659', '660', '661', '662', '667', '669', '678', '680', '681', '682', '689', '701', '702', '703', '704', '706', '707', '708', '712',
  '713', '714', '715', '716', '717', '718', '719', '720', '724', '725', '726', '727', '728', '730', '731', '732', '734', '737', '740', '743',
  '747', '754', '757', '760', '762', '763', '765', '769', '770', '771', '772', '773', '774', '775', '779', '781', '785', '786', '801', '802',
  '803', '804', '805', '806', '808', '810', '812', '813', '814', '815', '816', '817', '818', '820', '826', '828', '830', '831', '832', '835',
  '838', '839', '840', '843', '845', '847', '848', '850', '854', '856', '857', '858', '859', '860', '862', '863', '864', '865', '870', '872',
  '878', '901', '903', '904', '906', '907', '908', '909', '910', '912', '913', '914', '915', '916', '917', '918', '919', '920', '925', '928',
  '929', '930', '931', '934', '936', '937', '938', '940', '941', '943', '945', '947', '948', '949', '951', '952', '954', '956', '959', '970',
  '971', '972', '973', '978', '979', '980', '983', '984', '985', '986', '989',
];

const ACCEPTED = new Set<string>([...DO_AREA_CODES, ...PR_AREA_CODES, ...US_AREA_CODES]);

/** Los 10 dígitos del número (sin el 1 del país), o null si no tiene esa forma. */
function tenDigits(raw: string): string | null {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  return /^\d{10}$/.test(d) ? d : null;
}

/** ¿Es un número de RD o de EE. UU. bien escrito? */
export function isAcceptedPhone(raw: string): boolean {
  return acceptedPhoneE164(raw) !== null;
}

/** El número en E.164 (+18095551234) si es de RD o de EE. UU.; si no, null. */
export function acceptedPhoneE164(raw: string): string | null {
  const d = tenDigits(raw);
  if (!d) return null;
  // La central (los 3 del medio) no empieza por 0 ni 1, y no es un N11 (911, 411…).
  if (!/^\d{3}[2-9]\d{6}$/.test(d) || /^\d{3}[2-9]11/.test(d)) return null;
  if (!ACCEPTED.has(d.slice(0, 3))) return null;
  return `+1${d}`;
}

/** ¿Es de República Dominicana? (para el mensaje de error y las métricas) */
export function isDominicanPhone(raw: string): boolean {
  const d = tenDigits(raw);
  return !!d && (DO_AREA_CODES as readonly string[]).includes(d.slice(0, 3));
}

/** Mensaje para el cliente cuando el número no se acepta. */
export const PHONE_ERROR_MESSAGE = 'Revisa tu número: escribe los 10 dígitos de tu WhatsApp de República Dominicana (809, 829 o 849) o de Estados Unidos.';
