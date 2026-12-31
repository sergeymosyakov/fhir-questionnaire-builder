// ── XLSForm expressions: rules (enableWhen), choice filters, constraint keys ──
// toEnableWhen(tree, ctx) → { enableWhen, enableBehavior } | null; the tree is of ../formula/parse-xpath.js
// ctx.typeOf(name) → { type, repeats } of an already-defined question, or undefined.
import { parseExpr } from '../formula/parse-xpath.js';
import { toFhirPath, entryContext, isBoolean, answerPath, dateLiteral, DATE_TYPES, FULL_DATETIME } from '../formula/to-fhirpath.js';
import { parseBool } from '../formula/text.js';
import { readClock } from '../formula/clock.js';
import { conditionParts } from './answer-rules.js';

const INVERT = { '=': '!=', '!=': '=', '<': '>=', '>=': '<', '>': '<=', '<=': '>' };
const VALUE_KEY = { integer: 'valueInteger', decimal: 'valueDecimal', string: 'valueString', text: 'valueString', url: 'valueString', date: 'valueDate', dateTime: 'valueDateTime', time: 'valueTime', boolean: 'valueBoolean' };
const unwrapDate = (n) => {
  if (n.k === 'neg' && n.e.k === 'num') return { k: 'num', v: '-' + n.e.v };
  return (n.k === 'call' && ['date', 'string', 'number', 'int'].includes(n.name) && n.args.length === 1 && n.args[0].k !== 'ref') ? n.args[0] : n;
};

function condition(node, ctx, negate = false) {
  if (node.k === 'rule') {
    const made = condition({ k: 'bin', op: node.op, l: { k: 'ref', name: node.name }, r: node.value, among: node.choice }, ctx);
    if (!made || !node.unit) return made;
    const unit = ctx.typeOf(node.unit.name);
    if (!made.answerQuantity || unit?.unitOf !== node.name) return null;
    const system = unit.systems?.get(node.unit.value);
    return { ...made, answerQuantity: { ...made.answerQuantity, ...(system ? { system, code: node.unit.value } : { unit: node.unit.value }) } };
  }
  if (node.k === 'call' && node.name === 'not' && node.args.length === 1) return condition(node.args[0], ctx, !negate);
  let op, ref, lit;
  if (node.k === 'call' && node.name === 'selected' && node.args.length === 2 && node.args[0].k === 'ref' && node.args[1].k === 'str' && ['choice', 'open-choice'].includes(ctx.typeOf(node.args[0].name)?.type)) {
    op = '='; ref = node.args[0]; lit = node.args[1];
  } else if (node.k === 'bin' && INVERT[node.op]) {
    const [l, r] = [unwrapDate(node.l), unwrapDate(node.r)];
    if (l.k === 'ref' && ['str', 'num'].includes(r.k)) { op = node.op; ref = l; lit = r; }
    else if (r.k === 'ref' && ['str', 'num'].includes(l.k)) { op = { '<': '>', '>': '<', '<=': '>=', '>=': '<=' }[node.op] || node.op; ref = r; lit = l; }
    else return null;
  } else return null;
  // not(a < b) holds for an unanswered a in XPath, but an inverted enableWhen is false for it
  if (negate && op !== '=' && op !== '!=') return null;
  if (negate) op = INVERT[op];

  const q = ctx.typeOf(ref.name);
  if (!q || q.variable || q.unitOf || (q.path && !q.reference)) return null; // a rule names a question
  if (negate && q.repeats) return null; // not(selected()) of several answers: a rule on "any other answer" reads differently
  const textual = ['string', 'text', 'url'].includes(q.type);
  if (textual && op !== '=' && op !== '!=') return null; // an unanswered text would read as 0
  // a number as a code or text: 1.0 is 1 in XPath, and so is '01'; the FHIRPath route compares numbers
  if (lit.k === 'num' && (textual || (['choice', 'open-choice'].includes(q.type) && String(Number(lit.v)) !== String(lit.v)))) return null;
  if (lit.k === 'str' && lit.v === '') {
    if (op !== '=' && op !== '!=') return null;
    return { question: ref.name, operator: 'exists', answerBoolean: op === '!=' };
  }
  // not a date: no valid answerDate to hold; a date-time against a day reads by the time zone here and by the day in FHIRPath
  const dated = DATE_TYPES.includes(q.type) && lit.k === 'str' ? dateLiteral(q.type, lit.v) : null;
  // a date-time written to FHIR needs seconds and a zone
  if (DATE_TYPES.includes(q.type) && (!dated || (q.type === 'dateTime' && !FULL_DATETIME.test(String(lit.v).trim())))) return null;
  // codes 01 and 1 are the same number in XPath; the FHIRPath route compares numbers
  if (lit.k === 'num' && q.codes && !q.codes.includes(String(lit.v)) && q.codes.some((c) => Number(c) === Number(lit.v))) return null;
  const base = { question: ref.name, operator: op };
  if (q.type === 'choice' || q.type === 'open-choice') {
    if (op !== '=' && op !== '!=') return null;
    // on a select_multiple `=` means "the whole answer is exactly this"; only selected() means "this is among them"
    if (q.repeats && node.k !== 'call' && !node.among) return null;
    const system = q.systems?.get(String(lit.v));
    return { ...base, answerCoding: { ...(system ? { system } : {}), code: String(lit.v) } };
  }
  if (q.type === 'boolean') {
    if (q.ack) return lit.v === 'OK' && op === '=' ? { ...base, answerBoolean: true } : null; // an acknowledge holds "OK"
    const b = parseBool(lit.v);
    return b === null ? null : { ...base, answerBoolean: b };
  }
  const key = VALUE_KEY[q.type];
  if (!key) return null;
  if (['integer', 'decimal'].includes(q.type)) {
    const n = Number(lit.v);
    if (!Number.isFinite(n) || (q.type === 'integer' && !Number.isInteger(n))) return null;
    return q.quantity ? { ...base, answerQuantity: { value: n } } : { ...base, ['answer' + key.slice(5)]: n };
  }
  if (q.reference) return { ...base, answerReference: { reference: String(lit.v) } };
  return { ...base, ['answer' + key.slice(5)]: dated ? dated.replace(/^@T?/, '') : String(lit.v) };
}

export function toEnableWhen(ast, ctx) {
  if (!ast) return null;
  const read = conditionParts(readClock(ast, (n) => (n.k === 'ref' ? ctx.typeOf(n.name) : undefined)), ctx.typeOf);
  if (!read) return null;
  const out = [];
  for (const p of read.parts) {
    const c = condition(p, ctx);
    if (!c) return null;
    out.push(c);
  }
  return { enableWhen: out.map((c) => {
    const { answerCoding, ...rest } = c;
    return answerCoding ? { ...rest, answerCoding } : rest;
  }), enableBehavior: out.length > 1 ? (read.any ? 'any' : 'all') : undefined };
}

/** The expression with each column name replaced by the value of that column in the option row; null when a column is missing. */
export function bindColumns(ast, row) {
  const go = (n) => {
    switch (n.k) {
      case 'col': {
        const v = row[n.name.toLowerCase()];
        return v === undefined ? null : { k: 'str', v: String(v) }; // a cell is text: `1` and `01` differ, a comparison with a number still reads it as one
      }
      case 'bin': { const [l, r] = [go(n.l), go(n.r)]; return l && r ? { ...n, l, r } : null; }
      case 'neg': { const x = go(n.e); return x ? { ...n, e: x } : null; }
      case 'call': { const args = n.args.map(go); return args.every(Boolean) ? { ...n, args } : null; }
      default: return n;
    }
  };
  return ast && go(ast);
}

/**
 * A choice_filter as answer-option toggles: for every option of the list the filter, read with that option's columns, as FHIRPath;
 * options with the same FHIRPath share one toggle. Null when the filter, or its form for any option, has no FHIRPath form.
 * @returns {{ expression: string, codes: string[] }[] | null}
 */
export function choiceToggles(filterText, optionRows, ctx) {
  const ast = parseExpr(filterText, { columns: true });
  if (!ast || !isBoolean(ast)) return null;
  const groups = new Map();
  for (const row of optionRows) {
    if (row.name === undefined || row.name === '') continue;
    const bound = bindColumns(ast, row);
    const fp = bound && toFhirPath(bound, ctx);
    if (!fp) return null;
    if (!groups.has(fp)) groups.set(fp, []);
    groups.get(fp).push(String(row.name));
  }
  return groups.size ? [...groups].map(([expression, codes]) => ({ expression, codes })) : null;
}

/** The answer-option toggles an item carries, as { expression, codes } in file order. */
export const togglesOf = (item, url) => (item.extension || []).filter((e) => e?.url === url).map((e) => ({
  expression: e.extension?.find((x) => x.url === 'expression')?.valueExpression?.expression ?? '',
  codes: (e.extension || []).filter((x) => x.url === 'option').map((x) => String(x.valueCoding?.code ?? '')),
}));

/** A constraint cell as the rule of its question: an empty answer passes, and of several answers each has to. */
export function constraintPath(name, ast, ctx, way = {}) {
  if (ctx.typeOf(name)?.shape === 'entries') {
    const each = toFhirPath(ast, { ...entryContext(name, ctx), ...way });
    return each && `${answerPath(name)}.all(${each})`;
  }
  const fp = toFhirPath(ast, { ...ctx, self: name, ...way });
  return fp && `${answerPath(name)}.empty() or ${fp}`;
}

/** Key of the constraint made from an XLSForm `constraint`. */
export const constraintKey = (name) => `xf-${name}`.replace(/[^A-Za-z0-9\-.]/g, '-').slice(0, 64);

/** Key of the constraint that carries a conditional `required` (so the export can tell it from a constraint of the user's). */
export const requiredKey = (name) => {
  const safe = String(name).replace(/[^A-Za-z0-9\-.]/g, '-');
  const hash = [...String(name)].reduce((h, c) => (Math.imul(h, 31) + c.codePointAt(0)) >>> 0, 7).toString(36);
  return safe === name && safe.length <= 40 ? `xf-required-${safe}` : `xf-required-${safe.slice(0, 40)}-${hash}`; // a name that was changed or cut keeps a key of its own
};

/** The rule behind a conditional `required`: when the condition holds, the question is answered (FHIR has no required-when). Null when the condition has no FHIRPath form. */
export function requiredWhenPath(name, ast, ctx) {
  const fp = isBoolean(ast) ? toFhirPath(ast, ctx) : null;
  return fp && `iif(${fp}, ${answerPath(name)}.exists(), true)`;
}

// functions XLSForm / ODK defines, translated or not: any other name followed by brackets is plain text
const KNOWN_FUNCTIONS = new Set(['today', 'now', 'not', 'if', 'round', 'number', 'string', 'pow', 'min', 'max', 'string-length', 'regex', 'starts-with', 'ends-with', 'contains', 'normalize-space', 'concat', 'coalesce', 'substr', 'date', 'selected', 'count-selected', 'count', 'sum', 'true', 'false', 'abs', 'sqrt', 'ceiling', 'floor', 'int', 'exp', 'log', 'log10', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'pi', 'random', 'uuid', 'once', 'pulldata', 'decimal-date-time', 'decimal-time', 'count-non-empty', 'exp10', 'digest', 'format-date', 'format-date-time', 'boolean', 'boolean-from-string', 'position', 'indexed-repeat', 'join', 'translate', 'substring-before', 'substring-after', 'avg', 'selected-at', 'weighted-checklist', 'checklist', 'area', 'distance']);
/** Does the text hold a function call or a question reference (so it is an expression, not a plain value)? */
export function isExpression(ast) {
  if (!ast) return false;
  if (ast.k === 'ref') return true;
  if (ast.k === 'call' && ast.args.some(isExpression)) return true;
  if (ast.k === 'call') return KNOWN_FUNCTIONS.has(ast.name) && !(['true', 'false'].includes(ast.name) && !ast.args.length); // Tel(555) is text; true() is a yes/no value
  return ['l', 'r', 'e', 'test'].some((k) => ast[k] && isExpression(ast[k]));
}
