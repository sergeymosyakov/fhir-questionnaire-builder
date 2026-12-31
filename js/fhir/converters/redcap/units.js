// ── The units of a quantity in REDCap: one is the field note, several are a dropdown beside the number ──
import { unitText } from '../units.js';

export { unitsOf, fixedUnit, unitText, codingAsUnit } from '../units.js';
/** A unit that `@DEFAULT` cannot hold. */
export const isUnwritable = (unit) => /["'[\]\r\n]/.test(unit ?? '');
const unitCode = (c) => String(c.code ?? c.display ?? '');
/** The code of a unit as a choice of its dropdown: `mm[Hg]` would be read as a field. */
export const unitChoice = (c) => unitCode(c).replace(/[,|[\]'"]/g, '_');
/** The label of a unit as a choice: REDCap separates choices with `|`. */
export const unitLabel = (c) => unitText(c).replace(/\|/g, '/');

/** The field note of a quantity with one unit, beside its help text. */
export const unitNote = (unit, help) => (help ? `${help} (${unitText(unit)})` : unitText(unit));
