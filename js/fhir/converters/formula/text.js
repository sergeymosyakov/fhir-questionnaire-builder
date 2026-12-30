// ── Words, names and paths shared by the expression readers and writers ──
const TRUE_WORDS  = new Set(['yes', 'true', 'true()', '1', 'y']);
const FALSE_WORDS = new Set(['no', 'false', 'false()', '0', 'n']);
/** A yes/no word → true | false | null (null: something else, e.g. an expression). */
export const parseBool = (v) => { const t = String(v ?? '').trim().toLowerCase(); return TRUE_WORDS.has(t) ? true : FALSE_WORDS.has(t) ? false : null; };
export const TODAY = 'today()';
export const WHOLE_NUMBER = /^\d+$/;

/** A FHIRPath with its strings emptied and its comments removed: only names and operators are left. */
export const codeOf = (fp) => fp.replace(/'(?:[^'\\]|\\[^])*'|\/\*[^]*?\*\/|\/\/[^\n]*/g, (m) => (m[0] === "'" ? "''" : ' '));

/** A linkId as written between the quotes of a FHIRPath string. */
export const quotedId = (id) => String(id).replace(/[\\']/g, '\\$&');

// a choice counts as its code, a yes/no as 1 or 0, as REDCap stores them
const ANSWER_AS_NUMBER = { code: 'valueCoding.code', choice: 'valueCoding.code.toDecimal() | valueInteger', boolean: 'valueBoolean.select(iif($this, 1, 0))' };
/** FHIRPath navigation to a numeric answer on a QR item by linkId. */
export function varRef(name, type) {
  return `%resource.repeat(item).where(linkId='${name}').answer.first().select(${ANSWER_AS_NUMBER[type] ?? 'valueDecimal | valueInteger'})`;
}
