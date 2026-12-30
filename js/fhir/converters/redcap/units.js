// ── The units of a quantity in REDCap: one is the field note, several are a dropdown beside the number ──
import { FHIR } from '../../urls/fhir.js';

const extensionsOf = (item, url) => (item?.extension ?? []).filter((e) => e?.url === url);
/** The units a quantity offers, as codings. */
export const unitsOf = (item) => (extensionsOf(item, FHIR.unitValueSet).length ? [] : extensionsOf(item, extensionsOf(item, FHIR.unitOption).length ? FHIR.unitOption : FHIR.unit)).map((e) => e.valueCoding).filter((c) => c?.code || c?.display);
/** The only unit of a quantity: it is written as the field note. */
export const fixedUnit = (item) => { const units = unitsOf(item); return units.length === 1 ? units[0] : null; };
/** A unit that `@DEFAULT` cannot hold. */
export const isUnwritable = (unit) => /["'[\]\r\n]/.test(unit ?? '');
const unitCode = (c) => String(c.code ?? c.display ?? '');
/** The code of a unit as a choice of its dropdown: `mm[Hg]` would be read as a field. */
export const unitChoice = (c) => unitCode(c).replace(/[,|[\]'"]/g, '_');
export const unitText = (c) => String(c.display ?? c.code ?? '');
/** The label of a unit as a choice: REDCap separates choices with `|`. */
export const unitLabel = (c) => unitText(c).replace(/\|/g, '/');

/** The field note of a quantity with one unit, beside its help text. */
export const unitNote = (unit, help) => (help ? `${help} (${unitText(unit)})` : unitText(unit));

/** A unit as the parts of a Quantity. */
export const codingAsUnit = (c) => ({ unit: unitText(c), ...(c.system ? { system: c.system } : {}), ...(c.code ? { code: c.code } : {}) });
