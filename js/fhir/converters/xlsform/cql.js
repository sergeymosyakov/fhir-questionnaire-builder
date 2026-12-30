// ── CQL of a library inside the form ⇄ XLSForm formulas: the compiled ELM is translated, patient fields are asked ──
import { FHIR } from '../../urls/fhir.js';
import { resolveContainedLibrary, extractElmJson } from '../../sdc-cql-eval.js';
import { ref, str, num, bin, call, EMPTY, no } from '../formula/ast.js';
import { printExpr } from '../formula/print-xpath.js';
import { isTrue, guarded, yesNoValue } from '../formula/truth.js';

export const CQL = 'text/cql-identifier';
export const PATIENT = 'patient'; // the mark of a row that asks for a field of the patient

const FIELDS = {
  birthDate: { name: 'patient_birthDate', label: 'Patient birth date', type: 'date' },
  gender: { name: 'patient_gender', label: 'Patient gender', options: ['male', 'female', 'other', 'unknown'] },
};
export const PATIENT_LABELS = new Map(Object.values(FIELDS).map((f) => [f.name, f.label]));
const COMPARE = { Equal: '=', Less: '<', Greater: '>', LessOrEqual: '<=', GreaterOrEqual: '>=' };
const ARITHMETIC = { Add: '+', Subtract: '-', Multiply: '*', And: 'and', Or: 'or' };
const AS_IS = new Set(['As', 'ToString', 'ToDecimal', 'ToDate', 'ToDateTime']);
const NOW = new Set(['Today', 'Now']);
const BOOLEAN = new Set([...Object.keys(COMPARE), 'And', 'Or', 'Not']);

const today = call('today');
// "today", as a date or the current moment cut to one
const isToday = (at) => NOW.has(at?.type) || ((at?.type === 'ToDate' || at?.type === 'ToDateTime') && NOW.has(at.operand?.type));
// text to CQL, whatever its formula looks like: `+` of XPath would add it
const isText = (node, defines, seen = new Set()) => {
  if (!node) return false;
  if (node.type === 'ToString' || (node.type === 'Literal' && String(node.valueType).endsWith('}String'))) return true;
  if (node.type === 'FunctionRef') return node.libraryName === 'FHIRHelpers' && node.name === 'ToString';
  if (node.type === 'As') return String(node.asType).endsWith('}String') || isText(node.operand, defines, seen);
  if (node.type === 'If') return isText(node.then, defines, seen) || isText(node.else, defines, seen);
  if (node.type === 'Case') return isText(node.else, defines, seen) || (node.caseItem || []).some((c) => isText(c.then, defines, seen));
  return node.type === 'ExpressionRef' && !seen.has(node.name) && isText(defines.get(node.name), defines, seen.add(node.name));
};
const part = (date, from, to) => call('int', call('substr', call('string', date), num(from), num(to)));
const nonZero = (node) => node?.type === 'Literal' && Number(node.value) !== 0;

const anyOf = (names) => names.map((n) => bin('!=', ref(n), EMPTY)).reduce((l, r) => bin('or', l, r));
/** `made`, or nothing when none of the fields is given (a single comparison may say that itself already). */
function unlessNone(names, made) {
  const none = names.map((n) => bin('=', ref(n), EMPTY)).reduce((l, r) => bin('and', l, r));
  const said = made.k === 'call' && made.name === 'if' && made.args[1] === EMPTY && printExpr(made.args[0]) === printExpr(none);
  return said ? made : call('if', none, EMPTY, made);
}

/** Whole years, months, weeks or days from `born` to today, counted as the CQL engine counts them. */
function age(precision, born) {
  const days = bin('-', today, born);
  if (precision === 'Day') return call('int', days);
  if (precision === 'Week') return call('int', bin('div', days, num(7)));
  if (precision !== 'Month' && precision !== 'Year') return no();
  // a month is complete on the day of birth, and on the last day of a shorter month
  const last = bin('=', call('substr', call('string', call('date', bin('+', today, num(1)))), num(8), num(10)), str('01'));
  const short = bin('and', bin('<', part(today, 8, 10), part(born, 8, 10)), call('not', last));
  const months = bin('-', bin('+', bin('*', bin('-', part(today, 0, 4), part(born, 0, 4)), num(12)), bin('-', part(today, 5, 7), part(born, 5, 7))), call('if', short, num(1), num(0)));
  return precision === 'Month' ? months : call('int', bin('div', months, num(12)));
}

/** `Patient.birthDate.value` → 'birthDate.value', else null. */
function patientPath(node) {
  if (node?.type !== 'Property') return null;
  if (node.source?.type === 'ExpressionRef' && node.source.name === 'Patient') return node.path;
  const base = patientPath(node.source);
  return base ? `${base}.${node.path}` : null;
}

function read(node, ctx) {
  const operands = () => [node.operand].flat().map((o) => read(o, ctx));
  if (!node) return no();
  const path = patientPath(node);
  if (path) {
    const field = path.replace(/\.value$/, '');
    if (!Object.hasOwn(FIELDS, field)) return no();
    ctx.used.add(field);
    return ref(ctx.nameOf(field));
  }
  if (AS_IS.has(node.type)) return read(node.operand, ctx);
  if (node.type === 'FunctionRef' && node.libraryName === 'FHIRHelpers' && node.operand.length === 1) return read(node.operand[0], ctx);
  if (node.type === 'Literal') {
    const type = String(node.valueType).split('}').at(-1);
    if (type === 'Boolean') return call(node.value);
    return type === 'String' ? str(node.value) : /^(Integer|Long|Decimal)$/.test(type) ? num(node.value) : no();
  }
  if (node.type === 'ExpressionRef') {
    const next = !node.libraryName && ctx.defines.get(node.name);
    if (!next || ctx.open.has(node.name)) return no();
    ctx.open.add(node.name);
    const made = read(next, ctx);
    ctx.open.delete(node.name);
    return made;
  }
  if (node.type === 'CalculateAge' || node.type === 'CalculateAgeAt' || node.type === 'DurationBetween') {
    const [born, at] = [node.operand].flat();
    if (at && !isToday(at)) return no(); // an age at another date is not asked for
    const date = read(born, ctx);
    return date.k === 'ref' && date.name === ctx.nameOf('birthDate') ? age(node.precision, date) : no();
  }
  if (COMPARE[node.type]) return bin(COMPARE[node.type], ...operands());
  if (ARITHMETIC[node.type]) {
    const sides = operands();
    const joins = [node.operand].flat().some((o) => isText(o, ctx.defines)) || sides.some((s) => s.k === 'ref' && s.name === ctx.nameOf('gender'));
    if (node.type === 'Add' && joins) return no(); // CQL joins text, XPath `+` does not
    return bin(ARITHMETIC[node.type], ...sides);
  }
  if (node.type === 'Divide' || node.type === 'TruncatedDivide') {
    if (!nonZero(node.operand[1])) return no();
    const made = bin('div', ...operands());
    return node.type === 'Divide' ? made : call('int', made);
  }
  if (node.type === 'Not') return call('not', read(node.operand, ctx));
  // an unknown condition takes the else branch, as in CQL
  const when = (c) => isTrue(read(c, ctx));
  if (node.type === 'If') return call('if', when(node.condition), read(node.then, ctx), read(node.else, ctx));
  if (node.type === 'Case' && !node.comparand) return node.caseItem.reduceRight((rest, c) => call('if', when(c.when), read(c.then, ctx), rest), read(node.else, ctx));
  return no();
}

const isBoolean = (node, defines, seen = new Set()) => {
  if (!node) return false;
  if (BOOLEAN.has(node.type)) return true;
  if (node.type === 'Literal') return String(node.valueType).endsWith('}Boolean');
  if (node.type === 'If') return isBoolean(node.then, defines, seen);
  if (node.type === 'Case') return isBoolean(node.else, defines, seen);
  return node.type === 'ExpressionRef' && !seen.has(node.name) && isBoolean(defines.get(node.name), defines, seen.add(node.name));
};

/** The defines of the library inside the form, as formulas; `asked` are the patient fields the written ones read. */
export function cqlReader(q, taken) {
  const canonical = q.extension?.find((e) => e.url === FHIR.cqfLibrary)?.valueCanonical;
  const library = canonical ? resolveContainedLibrary(q.contained, canonical) : null;
  const statements = (library && extractElmJson(library)?.library?.statements?.def) || [];
  const defines = new Map(statements.filter((d) => d.name !== 'Patient' && d.expression).map((d) => [d.name, d.expression]));
  const asked = new Map();
  const nameOf = (field) => { let name = FIELDS[field].name; while (taken(name)) name += '_'; return name; };

  /** → { text, boolean }, or null when the define is not there or has no XLSForm form. */
  function formula(define, { condition = false } = {}) {
    if (!defines.has(define)) return null;
    const ctx = { defines, nameOf, used: new Set(), open: new Set([define]) };
    try {
      let made = read(defines.get(define), ctx);
      const boolean = isBoolean(defines.get(define), defines);
      const names = [...ctx.used].map(nameOf);
      // CQL's unknown is FHIRPath's empty; with no patient field at all the builder computes nothing
      if (condition) made = isTrue(made);
      else made = boolean ? yesNoValue(made) : guarded(made);
      if (names.length) made = condition ? bin('and', anyOf(names), made) : unlessNone(names, made);
      const text = printExpr(made);
      for (const field of ctx.used) asked.set(field, { ...FIELDS[field], name: nameOf(field) });
      return { text, boolean: boolean && !condition };
    } catch { return null; }
  }

  return { formula, asked };
}
