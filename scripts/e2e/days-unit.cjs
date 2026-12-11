// Días de los extras: medianoche, zona horaria de la tienda y datos raros.
// Uso: pnpm build:packages && node scripts/e2e/days-unit.cjs
const c = require(require('path').join(__dirname, '../../packages/contracts/dist/index.js'));
const ok = (cond, msg) => { console.log(cond ? 'PASS' : 'FAIL', msg); if (!cond) process.exitCode = 1; };
const TZ = 'America/Santo_Domingo';
// Viernes 11 dic 2026, 11:50 p. m. RD = 12 dic 03:50 UTC
const fri2350 = new Date('2026-12-12T03:50:00Z');
const sat0005 = new Date('2026-12-12T04:05:00Z');
const sat0040 = new Date('2026-12-12T04:40:00Z');
const sun1200 = new Date('2026-12-13T16:00:00Z');
ok(c.weekdayIn(TZ, fri2350) === 5, 'viernes 11:50 p. m. en RD es viernes (en UTC ya es sábado)');
ok(c.weekdayIn(TZ, sat0005) === 6, 'sábado 12:05 a. m. en RD es sábado');
const lv = { mode: 'only', days: [1, 2, 3, 4, 5] };
ok(c.dayAllows(lv, 5) && !c.dayAllows(lv, 6) && !c.dayAllows(lv, 0), 'lunes a viernes: sí viernes, no sábado ni domingo');
const noSat = { mode: 'except', days: [6] };
ok(c.dayAllows(noSat, 0) && !c.dayAllows(noSat, 6) && c.dayAllows(noSat, 5), 'todos menos sábado');
ok(c.dayAllows({ mode: 'all', days: [] }, 6), 'todos los días');
ok(c.dayAllows({ mode: 'only', days: [] }, 6), '«solo» sin días = todos (nunca bloquea por error)');
ok(c.dayAllowsNow(lv, TZ, sat0005) === true, 'abrió el viernes 11:50 p. m. y pide el sábado 12:05 a. m.: se le respeta');
ok(c.dayAllowsNow(lv, TZ, sat0040) === false, 'sábado 12:40 a. m.: ya no');
ok(c.dayAllowsNow(lv, TZ, sun1200) === false, 'domingo al mediodía: no');
ok(c.dayAllowsNow(noSat, TZ, fri2350) === true, 'viernes 11:50 p. m. con «menos sábado»: sí');
ok(c.weekdayIn('Zona/Inventada', fri2350) === 5, 'zona horaria rara: usa la de RD');
const parsed = c.AddonSchema.parse({ id: 'x', kind: 'ORDER_BUMP', title: 't', priceCents: 1 });
ok(parsed.days.mode === 'all' && parsed.days.days.length === 0, 'extras viejos (sin días) = todos los días');
const bad = c.AddonSchema.parse({ id: 'x', kind: 'ORDER_BUMP', title: 't', priceCents: 1, days: { mode: 'raro', days: [9] } });
ok(bad.days.mode === 'all', 'datos raros en días: todos los días (no rompe)');
