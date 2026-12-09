// What every value box of a comparison shares: the operator labels, what counts as a number, and keeping a typed value when its kind changes.
import { COMPARE_OPS } from '../../../fhir/expr-builder/model.js';

export { COMPARE_OPS };
export const OP_LABEL = { '=': '=', '!=': '≠', '>': '>', '<': '<', '>=': '≥', '<=': '≤' };
// Decimal notation (with an exponent): not '', ' ', 0x10 or Infinity.
export const isNumber = (v) => /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(String(v).trim()) && Number.isFinite(Number(v));
// A typed value kept when it still fits the new kind, else true (yes/no) or empty.
export const fitValue = (value, type) => {
  if (type === 'boolean') return value === 'true' || value === 'false' ? value : 'true';
  if (type === 'number') return isNumber(value) ? value : '';
  return value === 'true' || value === 'false' ? '' : value;
};
