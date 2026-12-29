// ── Form validation checks ────────────────────────────────────────────────────
// Pure functions — no state, no side-effects.
// store (AnswerStore) is passed explicitly as a parameter.
//
// Usage:
//   import { calcFormOk, isMandatory, evalConstraints,
//            CHECKABLE_TYPES, NONEMPTY_TYPES } from './form-checks.js';
import { fhirModel } from './fhir-model.js';
import { regexMatches } from './safe-regex.js';
import { referenceTypesOf } from './reference-types.js';
import { splitCodes } from './checklist-codec.js';
import { TEMPORAL_BOUND_KEY } from './item-extensions/bound-extension.js';

// Item types that have form-value validation logic in the preview.
// CHECKABLE_TYPES: any validation exists (mandatory empty-check, format, or required-file).
// NONEMPTY_TYPES: mandatory → value must be non-empty (subset, excludes url/attachment).
export const CHECKABLE_TYPES = new Set(['checkbox', 'text', 'number', 'date', 'dateTime', 'time', 'url', 'attachment', 'open-choice', 'decimal', 'integer', 'quantity', 'reference', 'radio', 'select', 'checklist']);
export const NONEMPTY_TYPES  = new Set(['text', 'number', 'date', 'dateTime', 'time', 'open-choice', 'decimal', 'integer', 'radio', 'select', 'checklist']);

/** follows FHIR spec — required defaults to false; only true when explicitly set */
export const isMandatory = node => node.mandatory === true;

/** The response an expression at `path` reads: that repeat entry's own answers, or the whole response outside a repeat. */
export const scopedQR = (ctx, path) => (path?.length && ctx?.qrFor ? ctx.qrFor(path) : ctx?.qr);

// Evaluate FHIR questionnaire-constraint[] against current value.
// Returns true if all error-severity constraints pass (or there are none).
export function evalConstraints(node, fp, qr, varEnv) {
  if (!node.constraint || !node.constraint.length) return true;
  if (!fp || !qr) return true;
  const env = { resource: qr, ...varEnv };
  for (const c of node.constraint) {
    if (!c.expression || c.severity !== 'error') continue;
    try {
      const result = fp.evaluate(qr, c.expression, env, fhirModel());
      if (!result || result.length === 0 || result[0] === false) return false;
    } catch (e) {
      console.warn(`Constraint "${c.key ?? c.expression}" failed to evaluate:`, e.message);
      return false;
    }
  }
  return true;
}

// Number of decimal places of a numeric value, exponent notation included (1e-7 → 7).
export function decimalPlaces(val) {
  const m = /^-?\d*\.?(\d*)(?:e([+-]?\d+))?$/i.exec(String(val));
  if (!m) return 0;
  return Math.max(0, m[1].length - (m[2] ? Number(m[2]) : 0));
}

function _isValidUrl(s) {
  try { new URL(s); return true; } catch { return false; }
}

/**
 * True when a reference answer's resource type does not match the item's allowed
 * type. Empty value or no allowed type → not a mismatch.
 * @param {object} value        answer value ({ reference: 'Type/id' })
 * @param {string} allowedType   node.referenceResource
 * @returns {boolean}
 */
export function refTypeMismatch(value, allowedType) {
  const allowed = [allowedType].flat().filter(Boolean);
  if (!allowed.length) return false;
  const ref = value && typeof value === 'object' ? value.reference : '';
  // a reference given by identifier only says its type in `type`
  const t = ref ? refResourceType(ref) : value?.identifier ? resourceName(value.type) : '';
  return !!t && !allowed.includes(t); // a urn: or #contained reference names no type, so it cannot mismatch
}

/** `Reference.type` is a uri: the full StructureDefinition address names the same resource. */
export const resourceName = (type) => String(type || '').replace(/^.*\//, '');

/** The resource type a reference names: 'Patient/1', 'http://x/fhir/Patient/9' and 'Patient/1/_history/2' say Patient; urn:uuid:… and #id say nothing. */
export function refResourceType(ref) {
  const m = /(?:^|\/)([A-Z][A-Za-z]+)\/[^/]+(?:\/_history\/[^/]+)?$/.exec(String(ref).trim());
  return m ? m[1] : '';
}

/** A relative 'Type/id' reference split into its parts, or null for an absolute, urn: or #contained one. */
export function parseRelativeRef(ref) {
  const m = /^([A-Z][A-Za-z]+)\/([^/]+(?:\/_history\/[^/]+)?)$/.exec(String(ref).trim()); // a versioned reference keeps its _history part in the id
  return m ? { type: m[1], id: m[2] } : null;
}

const ZONE = /(Z|[+-]\d{2}:\d{2})$/;
const zoned = (s) => s.includes('T') && ZONE.test(s);
// -1, 0 or 1: two moments with time zones as instants, else as written down to the precision both have.
function temporalOrder(value, bound) {
  if (zoned(value) && zoned(bound)) return Math.sign(Date.parse(value) - Date.parse(bound));
  const [x, y] = [value.replace(ZONE, ''), bound.replace(ZONE, '')];
  const n = Math.min(x.length, y.length);
  const [a, b] = [x.slice(0, n), y.slice(0, n)];
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 'Min: …' or 'Max: …' when a date, dateTime or time answer is outside its limits, else ''. */
export function temporalLimitError(node, value) {
  const key = TEMPORAL_BOUND_KEY[node.itemType];
  if (typeof value !== 'string' || !value) return '';
  const min = node._minValueRaw?.[key], max = node._maxValueRaw?.[key];
  if (min && temporalOrder(value, min) < 0) return 'Min: ' + min;
  if (max && temporalOrder(value, max) > 0) return 'Max: ' + max;
  return '';
}

// Range, precision, length or pattern limits on the answer value.
export const hasValueRule = (node) => node._minValue !== undefined || node._maxValue !== undefined ||
  !!node._minValueRaw || !!node._maxValueRaw ||
  node._maxDecimalPlaces !== undefined || !!node._minLength || !!node._maxLength || !!node._regex;

// A repeating question that asks for a number of answers.
export const countsAnswers = (node) => node.type !== 'group' && !!node.repeats && (node._minOccurs > 0 || !!node._minOccursExpr);

// True when the node carries any rule that can make calcFormOk fail — the single
// source for "does this item count toward a group's aggregate pass/fail".
export function hasEnforceableRule(node) {
  return (isMandatory(node) && CHECKABLE_TYPES.has(node.itemType)) ||
    !!(node._calculatedExpr && node._readOnly && node.itemType === 'checkbox') ||
    node.constraint?.length > 0 ||
    hasValueRule(node) || countsAnswers(node) ||
    (node.itemType === 'attachment' && node._maxFileSizeMB !== undefined) ||
    (node.itemType === 'reference' && !!node.referenceResource);
}

// Items that show a pass/fail icon of their own: the enforceable ones, plus a url (its format is always checked)
// and a quantity (a value without a unit is wrong). An empty optional one still passes, so it is not group-relevant.
export const showsCheckIcon = (node) => hasEnforceableRule(node) || node.itemType === 'url' || node.itemType === 'quantity';

/**
 * Check whether a node's current answer satisfies all validation rules.
 * @param {object} node  — tree node
 * @param {object} store — AnswerStore instance (get(id) / data)
 * @param {Array}  [path] — instance path for a field inside a repeating group
 */
export function calcFormOk(node, store, path, min = node._minOccurs) {
  if (path && path.length) {
    const base = store;                                    // scope all reads to the instance
    store = { get: id => base.get(id, path) };
  }
  const extra = node.repeats ? Number(store.get(node.id + '$$n')) || 0 : 0;
  for (let i = 1; i <= extra; i++) {                       // rows 1..n; row 0 is checked below
    const rowStore = { get: id => store.get(id === node.id ? node.id + '$$' + i : id) };
    if (!rowOk(node, rowStore)) return false;
  }
  if (node.type !== 'group' && node.repeats && min > 0) {
    const rows = [store.get(node.id), ...Array.from({ length: extra }, (_, i) => store.get(node.id + '$$' + (i + 1)))]
      .filter(v => v !== undefined && v !== null && v !== '');
    const given = node.itemType === 'checklist' && rows.length ? splitCodes(rows[0]).length : rows.length;
    if (given < min && (given > 0 || isMandatory(node))) return false; // an optional question left empty is fine
  }
  return rowOk(node, store);
}

function rowOk(node, store) {
  if (node._calculatedExpr && node._readOnly) {
    if (node.itemType !== 'checkbox') return true;
    return store.get(node.id) === true;
  }
  // Reference type validation runs before the optional/mandatory shortcuts: a
  // wrong-type reference is invalid whether or not the item is required.
  if (node.itemType === 'reference' && node.referenceResource
      && refTypeMismatch(store.get(node.id), referenceTypesOf(node))) {
    return false;
  }
  if (node.itemType === 'checkbox' && isMandatory(node)) {
    const val = store.get(node.id);
    return val === true || val === false;
  }
  if (node.itemType === 'quantity' && store.get(node.id)?.incomplete) return false; // a value without a unit (or the reverse) is wrong, required or not
  if (node.itemType === 'url') {
    const val = store.get(node.id);
    if (!val || val === '') return !isMandatory(node);
    if (!_isValidUrl(val)) return false;
    if (node._minLength && String(val).length < node._minLength) return false;
    if (node._maxLength && String(val).length > node._maxLength) return false;
    if (node._regex && !regexMatches(node._regex, val)) return false;
    return true;
  }
  if (node.itemType === 'attachment') {
    const val = store.get(node.id);
    if (val && node._maxFileSizeMB !== undefined) {
      if (val.size > node._maxFileSizeMB * 1024 * 1024) return false;
    }
    if (!isMandatory(node)) return true;
    return val != null;
  }
  if (node.itemType === 'integer' || node.itemType === 'decimal' || node.itemType === 'number') {
    const val = store.get(node.id);
    if (val !== undefined && val !== '' && val !== null) {
      const num = Number(val);
      if (!isFinite(num)) return false;
      if (node._minValue !== undefined && num < Number(node._minValue)) return false;
      if (node._maxValue !== undefined && num > Number(node._maxValue)) return false;
      if (node._maxDecimalPlaces !== undefined) {
        if (decimalPlaces(val) > node._maxDecimalPlaces) return false;
      }
    }
    if (isMandatory(node)) return val !== undefined && val !== '' && val !== null;
    return true;
  }
  if (temporalLimitError(node, store.get(node.id))) return false;
  // Format rules apply to any non-empty text, mandatory or not.
  if (node._minLength) {
    const val = store.get(node.id);
    if (val && typeof val !== 'object' && String(val).length < node._minLength) return false;
  }
  if (node._maxLength && node.itemType === 'text') { // a loaded or computed answer is not held back by the input's own limit
    const val = store.get(node.id);
    if (typeof val === 'string' && val.length > node._maxLength) return false;
  }
  if (node._regex) {
    const val = store.get(node.id);
    if (val && typeof val !== 'object' && !regexMatches(node._regex, val)) return false;
  }
  if (node.mandatory === false) return true;
  if (node.itemType === 'reference') {
    if (!isMandatory(node)) return true;
    const val = store.get(node.id);
    return val != null && typeof val === 'object' && !!(val.reference || val.identifier);
  }
  if (node.itemType === 'quantity') {
    if (!isMandatory(node)) return true;
    const val = store.get(node.id);
    return val != null && typeof val === 'object' && val.value !== undefined && !!val.unit;
  }
  if (isMandatory(node) && NONEMPTY_TYPES.has(node.itemType)) {
    const val = store.get(node.id);
    return val !== undefined && val !== '' && val !== null;
  }
  return true;
}
