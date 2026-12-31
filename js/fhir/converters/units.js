// ── The units of a quantity ──
import { FHIR } from '../urls/fhir.js';

const extensionsOf = (item, url) => (item?.extension ?? []).filter((e) => e?.url === url);
/** The units a quantity offers, as codings. */
export const unitsOf = (item) => (extensionsOf(item, FHIR.unitValueSet).length ? [] : extensionsOf(item, extensionsOf(item, FHIR.unitOption).length ? FHIR.unitOption : FHIR.unit)).map((e) => e.valueCoding).filter((c) => c?.code || c?.display);
/** The only unit of a quantity. */
export const fixedUnit = (item) => { const units = unitsOf(item); return units.length === 1 ? units[0] : null; };
export const unitText = (c) => String(c.display ?? c.code ?? '');
/** A unit as the parts of a Quantity. */
export const codingAsUnit = (c) => ({ unit: unitText(c), ...(c.system ? { system: c.system } : {}), ...(c.code ? { code: c.code } : {}) });
