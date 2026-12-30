// ── Input variables as XLSForm questions (see formula/inputs.js) ──
export const EXTERNAL = 'external';

/** The survey row type of an input. */
export const inputType = ({ kind }) => ({ boolean: 'select_one @yes_no', decimal: 'decimal', date: 'date' }[kind] ?? 'text');

/** Did the row come from a declared variable? */
export function declares(json) {
  try { return JSON.parse(json).expression !== undefined; } catch { return false; }
}
