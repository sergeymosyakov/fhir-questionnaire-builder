// ── REDCap Branching Logic ↔ FHIR enableWhen ─────────────────────────────────
//
// REDCap branching logic syntax (subset we handle):
//   [variable] = '1'           →  =  (string/code)
//   [variable] <> '1'          →  !=
//   [variable] != '1'          →  !=  (alternative syntax)
//   [variable] > 2             →  >   (numeric)
//   [variable] >= 2            →  >=
//   [variable] < 2             →  <
//   [variable] <= 2            →  <=
//   expr AND expr              →  all (enableBehavior='all')
//   expr OR  expr              →  any (enableBehavior='any')
//   [variable] <> ''           →  exists true  ([variable] = '' → exists false)
//   [checkbox(3)] = '1'        →  = answerCoding 3 on the checkbox (choice, repeats) item
//   (expr)                     →  grouping — only one nesting level
//
// Mixed AND/OR at the same level returns null (too complex → store as extension).
//
// FHIR enableWhen → REDCap branching is the reverse mapping.

import { codingAsUnit, fixedUnit } from './units.js';
import { plainType } from './field-item.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

const OP_MAP = {
  '=':  '=',      '!=': '!=',        '<>': '!=',
  '>':  '>',      '>=': '>=',
  '<':  '<',      '<=': '<=',
};

// Reverse: FHIR operator → REDCap operator
const FHIR_OP_TO_REDCAP = {
  '=':  '=',
  '!=': '<>',
  'equal': '=',
  'not-equal': '<>',
  '>':  '>',  '>=': '>=', '<': '<', '<=': '<=',
};

/**
 * Parse a single comparison clause: [variable] op 'value' or [variable] op number.
 * Returns null if the clause doesn't match the expected pattern.
 *
 * @param {string} clause
 * @returns {{ question: string, operator: string, value: string|number }|null}
 */
function parseClause(clause) {
  clause = clause.trim();
  // Match [variable] followed by operator then value
  const m = clause.match(/^\[([^\]]+)\]\s*(<=|>=|<>|!=|[=<>])\s*(.+)$/);
  if (!m) return null;

  const [, variable, rawOp, rawVal] = m;
  const operator = OP_MAP[rawOp];
  if (!operator) return null;
  if (/^\s*\[/.test(rawVal)) return null; // a comparison of two fields has no enableWhen form

  let value;
  // Unquote string values
  const quotedStr = rawVal.match(/^['"](.*)['"]$/);
  if (quotedStr) {
    value = quotedStr[1];
  } else {
    // Numeric
    const num = Number(rawVal.trim());
    value = isNaN(num) ? rawVal.trim() : num;
  }

  // [field(3)] addresses one checkbox option: only "ticked" has an enableWhen equivalent
  const box = variable.match(/^(\w+)\(([^()[\]]+)\)$/);
  if (box) {
    const ticked = (operator === '=' && String(value) === '1') || (operator === '!=' && String(value) === '0');
    return ticked ? { question: box[1], operator: '=', value: box[2], isString: true } : null;
  }

  return /^\w+$/.test(variable) ? { question: variable, operator, value } : null;
}

/**
 * Split expression by a top-level logical operator (AND or OR),
 * respecting parentheses.
 *
 * @param {string} expr
 * @param {string} op  'AND' or 'OR'
 * @returns {string[]|null}  null if op not found at top level
 */
function splitByOp(expr, op) {
  const parts = [];
  const pat = new RegExp(`^${op}\\b`, 'i');
  let last = 0, depth = 0, quote = null;
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (quote) { if (c === quote) quote = null; continue; }
    if (c === "'" || c === '"') quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (depth === 0 && !/\w/.test(expr[i - 1] ?? ' ') && pat.test(expr.slice(i))) {
      parts.push(expr.slice(last, i).trim());
      last = i + op.length;
      i = last - 1;
    }
  }
  if (parts.length === 0) return null;
  parts.push(expr.slice(last).trim());
  return parts;
}

// "(a AND b)" -> "a AND b" when the first "(" closes at the very end (quotes ignored)
function stripOuterParens(expr) {
  for (;;) {
    if (!expr.startsWith('(') || !expr.endsWith(')')) return expr;
    let depth = 0, quote = null;
    for (let i = 0; i < expr.length; i++) {
      const c = expr[i];
      if (quote) { if (c === quote) quote = null; continue; }
      if (c === "'" || c === '"') quote = c;
      else if (c === '(') depth++;
      else if (c === ')' && --depth === 0 && i < expr.length - 1) return expr;
    }
    expr = expr.slice(1, -1).trim();
  }
}

/**
 * Convert a REDCap branching logic expression to FHIR enableWhen array.
 *
 * @param {string} expr  REDCap branching logic string.
 * @returns {{ enableWhen: Array, enableBehavior: 'all'|'any' }|null}
 *          null if expression is too complex to represent in FHIR enableWhen.
 */
export function branchingToEnableWhen(expr) {
  if (!expr || !expr.trim()) return null;

  expr = stripOuterParens(expr.trim());

  // Detect logical operator at top level
  const andParts = splitByOp(expr, 'AND');
  const orParts  = splitByOp(expr, 'OR');

  let behavior;
  let clauses;

  if (andParts && !orParts) {
    behavior = 'all';
    clauses  = andParts;
  } else if (orParts && !andParts) {
    behavior = 'any';
    clauses  = orParts;
  } else if (!andParts && !orParts) {
    // Single clause
    behavior = 'all';
    clauses  = [expr];
  } else {
    // Mixed AND/OR — too complex
    return null;
  }

  const enableWhen = [];
  for (let clause of clauses) {
    // Strip wrapping parens
    clause = stripOuterParens(clause.trim());
    if (splitByOp(clause, 'AND') || splitByOp(clause, 'OR')) return null; // nested logic

    const parsed = parseClause(clause);
    if (!parsed) return null; // unrecognised syntax

    const ew = { question: parsed.question, operator: parsed.operator };

    if (parsed.value === '' && (parsed.operator === '=' || parsed.operator === '!=')) {
      ew.operator = 'exists';                              // [q] <> '' is "answered", [q] = '' is "not answered"
      ew.answerBoolean = parsed.operator === '!=';
    } else if (typeof parsed.value === 'number' && !parsed.isString) {
      ew.answerDecimal = parsed.value;
    } else {
      ew.answerCoding = { code: String(parsed.value) };
    }

    enableWhen.push(ew);
  }

  return { enableWhen, enableBehavior: behavior };
}

const DATE_SHAPES = { date: [/^\d{4}-\d{2}-\d{2}$/, 'answerDate'], dateTime: [/^\d{4}-\d{2}-\d{2}T/, 'answerDateTime'], time: [/^\d{2}:\d{2}(:\d{2})?$/, 'answerTime'] };

// the answer of a parsed condition in the type of the question it reads; null when that question cannot be compared so
function typedCondition(ew, target) {
  if (!target) return null;
  if (ew.operator === 'exists' || ew.answerQuantity || (ew.answerString !== undefined && target.type === 'open-choice')) return ew;
  const raw = String(ew.answerDecimal ?? ew.answerCoding?.code ?? ew.answerInteger ?? (ew.answerBoolean === undefined ? ew.answerString : Number(ew.answerBoolean)) ?? '');
  const equality = ew.operator === '=' || ew.operator === '!=';
  const answer = (key, value) => ({ question: ew.question, operator: ew.operator, [key]: value });
  const number = raw.trim() === '' ? NaN : Number(raw);
  const type = plainType({ ...target, repeats: false }) ?? target.type;
  switch (type) {
    case 'boolean': return !equality ? (Number.isFinite(number) ? ew : null) : raw === '1' || raw === '0' ? answer('answerBoolean', raw === '1') : null;
    case 'integer': return Number.isInteger(number) ? answer('answerInteger', number) : Number.isFinite(number) ? answer('answerDecimal', number) : null;
    case 'decimal': return Number.isFinite(number) ? answer('answerDecimal', number) : null;
    case 'choice': case 'open-choice': { // codes are ordered as numbers
      const picked = target.answerOption?.find((o) => o.valueCoding?.code === raw)?.valueCoding;
      return equality || Number.isFinite(number) ? answer('answerCoding', picked?.system ? { system: picked.system, code: raw, ...(picked.display ? { display: picked.display } : {}) } : { code: raw }) : null;
    }
    case 'quantity': { const unit = fixedUnit(target); return Number.isFinite(number) ? answer('answerQuantity', { value: number, ...(unit ? codingAsUnit(unit) : {}) }) : null; }
    case 'reference': return equality ? answer('answerReference', { reference: raw }) : null;
    case 'string': case 'text': case 'url': return equality ? answer('answerString', raw) : Number.isFinite(number) ? ew : null;
    default: {
      const [shape, key] = DATE_SHAPES[type] ?? [];
      return shape?.test(raw) ? answer(key, raw) : null;
    }
  }
}

/** Every condition typed to the question it reads (byId: linkId → item); null when one of them cannot be. */
export function typeConditions(enableWhen, byId) {
  const typed = enableWhen.map((w) => typedCondition(w, byId.get(w.question)));
  return typed.includes(null) ? null : typed;
}

/**
 * Convert FHIR enableWhen array back to REDCap branching logic string.
 *
 * @param {Array}  enableWhen
 * @param {'all'|'any'} enableBehavior
 * @returns {string}
 */
export function enableWhenToBranching(enableWhen, enableBehavior, checkboxIds = new Set(), nameOf = (id) => id, codeOf = (id, code) => code, boxesOf = () => []) {
  if (!enableWhen || enableWhen.length === 0) return '';

  const op = enableBehavior === 'any' ? ' OR ' : ' AND ';

  const parts = enableWhen.map(ew => {
    if (ew.enableWhen) return enableWhenToBranching(ew.enableWhen, ew.enableBehavior, checkboxIds, nameOf, codeOf, boxesOf);
    const fhirOp = ew.operator || '=';
    const picked = ew.answerCoding?.code ?? ew.answerString ?? ew.answerInteger ?? ew.answerDate ?? ew.answerTime ?? ew.answerReference?.reference;
    if (checkboxIds.has(ew.question)) {
      const box = (code, ticked) => `[${nameOf(ew.question)}(${codeOf(ew.question, String(code))})] ${ticked ? '=' : '<>'} '1'`;
      const all = boxesOf(ew.question);
      const oneOf = (list, joiner) => (list.length > 1 ? `(${list.join(joiner)})` : list[0]);
      if (fhirOp === 'exists' && all.length) return ew.answerBoolean === false ? oneOf(all.map((c) => box(c, false)), ' and ') : oneOf(all.map((c) => box(c, true)), ' or ');
      if (fhirOp === '=' && picked !== undefined) return box(picked, true);
      if (fhirOp === '!=' && picked !== undefined) return oneOf([box(picked, false), ...all.filter((c) => c !== String(picked)).map((c) => box(c, true))], ' or '); // the builder: any other answer
    }
    if (fhirOp === 'exists') return `[${nameOf(ew.question)}] ${ew.answerBoolean === false ? '=' : '<>'} ''`;
    const question = `[${nameOf(ew.question)}]`;
    const quoted = (s) => (String(s).includes("'") ? `"${s}"` : `'${s}'`);
    const redcapOp = FHIR_OP_TO_REDCAP[fhirOp] ?? '=';

    let val;
    if (ew.answerQuantity)                    val = String(ew.answerQuantity.value);
    else if (ew.answerReference)              val = quoted(ew.answerReference.reference);
    else if (ew.answerDecimal !== undefined)  val = String(ew.answerDecimal);
    else if (ew.answerInteger !== undefined)   val = String(ew.answerInteger);
    else if (ew.answerBoolean !== undefined)   val = ew.answerBoolean ? '1' : '0';
    else if (ew.answerCoding?.code !== undefined) val = quoted(codeOf(ew.question, ew.answerCoding.code));
    else if (ew.answerString !== undefined)    val = quoted(codeOf(ew.question, ew.answerString));
    else if ((ew.answerDate ?? ew.answerDateTime ?? ew.answerTime) !== undefined) val = `'${ew.answerDate ?? ew.answerDateTime ?? ew.answerTime}'`;
    else                                       val = "''";

    return `${question} ${redcapOp} ${val}`;
  });

  return parts.length === 1 ? parts[0] : parts.map(p => `(${p})`).join(op);
}
