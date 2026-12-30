// ── XLSForm (XPath subset) expressions → enableWhen / FHIRPath ──
// parseExpr(text) → AST | null · toEnableWhen(ast, ctx) → { enableWhen, enableBehavior } | null · toFhirPath(ast, ctx) → string | null
// ctx.typeOf(name) → { type, repeats } of an already-defined question, or undefined.
import { caseChange } from './case-map.js';
import { NUMBER_TYPES } from './formula-ast.js';
import { DAY_ZERO } from './calendar.js';
import { varRef } from '../redcap/calc-transpiler.js';
import { parseBool, quotedId, TODAY, WHOLE_NUMBER } from './types.js';
import { dayNumber } from '../../expr-builder/gallery/date-math.js';

const TOKEN = /\s*(?:(\$\{[^}]+\})|('(?:[^']|'')*'|"(?:[^"]|"")*")|(\d+(?:\.\d+)?)|(<=|>=|!=|[=<>+\-*(),.])|([A-Za-z_][\w.-]*))/y;

function tokenize(src) {
  const out = [];
  TOKEN.lastIndex = 0;
  let pos = 0;
  while (pos < src.length) {
    if (/^\s*$/.test(src.slice(pos))) break;
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(src);
    if (!m) return null;
    pos = TOKEN.lastIndex;
    if (m[1]) out.push({ t: 'ref', v: m[1].slice(2, -1).trim() });
    else if (m[2]) out.push({ t: 'str', v: m[2].slice(1, -1).replace(m[2][0] === "'" ? /''/g : /""/g, m[2][0]) });
    else if (m[3]) out.push({ t: 'num', v: m[3] });
    else if (m[4]) out.push({ t: 'op', v: m[4] });
    else out.push({ t: ['and', 'or', 'div', 'mod'].includes(m[5]) ? 'op' : 'id', v: m[5] });
  }
  return out;
}

/** AST: {k:'ref',name} {k:'str',v} {k:'num',v} {k:'self'} {k:'bin',op,l,r} {k:'neg',e} {k:'call',name,args}; with opts.columns a bare name is {k:'col',name} (a column of the choices row, as in choice_filter) */
export function parseExpr(text, opts = {}) {
  const toks = tokenize(String(text ?? ''));
  if (!toks || !toks.length) return null;
  let i = 0;
  const peek = () => toks[i];
  const isOp = (...ops) => peek()?.t === 'op' && ops.includes(peek().v);
  const fail = () => { throw new Error('parse'); };

  const level = (next, ops) => () => {
    let l = next();
    while (isOp(...ops)) { const op = toks[i++].v; l = { k: 'bin', op, l, r: next() }; }
    return l;
  };
  const primary = () => {
    const t = toks[i++];
    if (!t) fail();
    if (t.t === 'ref') return { k: 'ref', name: t.v };
    if (t.t === 'str') return { k: 'str', v: t.v };
    if (t.t === 'num') return { k: 'num', v: t.v };
    if (t.t === 'op' && t.v === '(') { const e = or(); if (!isOp(')')) fail(); i++; return e; }
    if (t.t === 'op' && t.v === '-') return { k: 'neg', e: primary() };
    if (t.t === 'op' && t.v === '.') return { k: 'self' };
    if (t.t === 'id') {
      if (!isOp('(')) { if (opts.columns) return { k: 'col', name: t.v }; fail(); }
      i++;
      const args = [];
      if (!isOp(')')) { args.push(or()); while (isOp(',')) { i++; args.push(or()); } }
      if (!isOp(')')) fail();
      i++;
      return { k: 'call', name: t.v, args };
    }
    return fail();
  };
  const mul = level(primary, ['*', 'div', 'mod']);
  const add = level(mul, ['+', '-']);
  const rel = level(add, ['<', '>', '<=', '>=']);
  const eq  = level(rel, ['=', '!=']);
  const and = level(eq, ['and']);
  const or  = level(and, ['or']);
  try { const e = or(); return i === toks.length ? e : null; } catch { return null; }
}

// ── enableWhen ──────────────────────────────────────────────────────────────
const INVERT = { '=': '!=', '!=': '=', '<': '>=', '>=': '<', '>': '<=', '<=': '>' };
const VALUE_KEY = { integer: 'valueInteger', decimal: 'valueDecimal', string: 'valueString', text: 'valueString', url: 'valueString', date: 'valueDate', dateTime: 'valueDateTime', time: 'valueTime', boolean: 'valueBoolean' };
const unwrapDate = (n) => {
  if (n.k === 'neg' && n.e.k === 'num') return { k: 'num', v: '-' + n.e.v };
  return (n.k === 'call' && ['date', 'string', 'number', 'int'].includes(n.name) && n.args.length === 1 && n.args[0].k !== 'ref') ? n.args[0] : n;
};

function condition(node, ctx, negate = false) {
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
  if (!q || q.variable) return null; // a rule names a question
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
    if (q.repeats && node.k !== 'call') return null;
    return { ...base, answerCoding: { code: String(lit.v) } };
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
    return { ...base, ['answer' + key.slice(5)]: n };
  }
  return { ...base, ['answer' + key.slice(5)]: dated ? dated.replace(/^@T?/, '') : String(lit.v) };
}

function flatten(node, op) {
  return node.k === 'bin' && node.op === op ? [...flatten(node.l, op), ...flatten(node.r, op)] : [node];
}

export function toEnableWhen(ast, ctx) {
  if (!ast) return null;
  const isOr  = ast.k === 'bin' && ast.op === 'or';
  const parts = flatten(ast, isOr ? 'or' : 'and');
  const out = [];
  for (const p of parts) {
    if (p.k === 'bin' && (p.op === 'and' || p.op === 'or')) return null; // mixed and/or
    const c = condition(p, ctx);
    if (!c) return null;
    out.push(c);
  }
  return { enableWhen: out.map((c) => {
    const { answerCoding, ...rest } = c;
    return answerCoding ? { ...rest, answerCoding } : rest;
  }), enableBehavior: out.length > 1 ? (isOr ? 'any' : 'all') : undefined };
}

// ── FHIRPath ────────────────────────────────────────────────────────────────
// ctx: { typeOf, self?, yesNo? (the result is a yes/no answer written as 'yes' / 'no'), noRepeatRefs? (refuse a question inside a repeat: a default is not evaluated per entry),
//        repeatChain? (the repeats around the row this is for: it may read a question of those repeats, not of another one),
//        legacy? (the first release's output, to recognise text stored by it) }
const TEXT_TYPES = ['string', 'text', 'url', 'choice'];
const DATE_TYPES = ['date', 'dateTime', 'time'];
const rowsOf = (name) => `%resource.repeat(item).where(linkId='${quotedId(name)}')`;
const answersOf = (name) => `${rowsOf(name)}.answer`;
const VALUE_OF = { string: 'valueString', text: 'valueString', url: 'valueString', date: 'valueDate', dateTime: 'valueDateTime', time: 'valueTime', boolean: 'valueBoolean' };
const AS_DATE = { date: '.toDate()', dateTime: '.toDateTime()', time: '.toTime()' };
// A question inside a repeat is read per entry only from a row that sits in the same repeat (or deeper): from anywhere else it would be ambiguous.
export const refusesRepeat = (q, ctx) => !!q?.inRepeat && (!!ctx.noRepeatRefs || (!!ctx.repeatChain && !(Array.isArray(q.chain) && q.chain.every((g, i) => ctx.repeatChain[i] === g))));
const refPath = (name, q, ctx) => {
  if (!q) return null;
  if (q.variable) return `%${name}`;
  if (!ctx.legacy) {
    if (q.ack || q.repeats) return null; // an acknowledge holds "OK", a select_multiple several codes
    if (refusesRepeat(q, ctx)) return null;
  }
  if (NUMBER_TYPES.has(q.type)) return varRef(name);
  const value = q.uri ? 'valueUri' : VALUE_OF[q.type]; // XLSForm keeps reading a url as text: it recognises its stored formulas by that
  if (value) return `${answersOf(name)}.first().${value}${ctx.legacy ? '' : AS_DATE[q.type] || ''}`;
  if (q.type === 'choice') return `${answersOf(name)}.first().valueCoding.code`;
  return null;
};
const quote = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const BIN = { '=': '=', '!=': '!=', '<': '<', '>': '>', '<=': '<=', '>=': '>=', and: 'and', or: 'or', '+': '+', '-': '-', '*': '*', div: '/', mod: 'mod' };
const COMPARE = ['=', '!=', '<', '>', '<=', '>='];
const ARITH = ['+', '-', '*', 'div', 'mod'];
const isEmptyText = (n) => n.k === 'str' && n.v === '';
const NUM_CALLS = new Set(['round', 'int', 'abs', 'sqrt', 'ceiling', 'floor', 'exp', 'log', 'log10', 'pow', 'count', 'sum', 'min', 'max', 'count-selected', 'string-length', 'number']);
const NUMERIC_TEXT = /^\s*-?(\d+(\.\d*)?|\.\d+)\s*$/;
const TEXT_CALLS = new Set(['substr', 'concat', 'string', 'normalize-space', 'translate', 'format-date']);
const TEXT_RESULT = new Set(['uuid', 'selected-at', 'format-date', 'format-date-time', 'substring-before', 'substring-after', 'join', 'translate', 'digest']); // functions that return text, translated or not
const TEXT_VALUED = new Set([...TEXT_CALLS, 'if', 'coalesce']); // may hold a number written as text

const MATH1 = { abs: 'abs()', sqrt: 'sqrt()', ceiling: 'ceiling()', floor: 'floor()', int: 'truncate()', exp: 'exp()', log: 'ln()', log10: 'log(10)' };
const STR2 = { 'starts-with': 'startsWith', 'ends-with': 'endsWith', contains: 'contains' };
const AGG = { sum: 'sum()', min: 'min()', max: 'max()' };
const TEXT_ARGS = { 'string-length': [0], 'normalize-space': [0], regex: [0], substr: [0], 'starts-with': [0, 1], 'ends-with': [0, 1], contains: [0, 1] };
// functions XLSForm / ODK defines, translated or not: any other name followed by brackets is plain text
const KNOWN_FUNCTIONS = new Set(['today', 'now', 'not', 'if', 'round', 'number', 'string', 'pow', 'min', 'max', 'string-length', 'regex', 'starts-with', 'ends-with', 'contains', 'normalize-space', 'concat', 'coalesce', 'substr', 'date', 'selected', 'count-selected', 'count', 'sum', 'true', 'false', 'abs', 'sqrt', 'ceiling', 'floor', 'int', 'exp', 'log', 'log10', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'pi', 'random', 'uuid', 'once', 'pulldata', 'decimal-date-time', 'decimal-time', 'count-non-empty', 'exp10', 'digest', 'format-date', 'format-date-time', 'boolean', 'boolean-from-string', 'position', 'indexed-repeat', 'join', 'translate', 'substring-before', 'substring-after', 'avg', 'selected-at', 'weighted-checklist', 'checklist', 'area', 'distance']);
const BOOL_CALLS = new Set(['not', 'selected', 'contains', 'starts-with', 'ends-with', 'regex', 'true', 'false']);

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
  return fp && `iif(${fp}, ${answersOf(name)}.exists(), true)`;
}

/** Does the expression yield true/false (a condition), not a number or text? */
export function isBoolean(ast) {
  if (!ast) return false;
  if (ast.k === 'bin') return [...COMPARE, 'and', 'or'].includes(ast.op);
  return ast.k === 'call' && BOOL_CALLS.has(ast.name);
}

// a quoted date, date-time or time as a FHIRPath literal, or null when the text is none of them
const FULL_DATETIME = /T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-](0\d|1[0-3]):[0-5]\d|[+-]14:00)$/;
const realDate = (t) => { const d = new Date(`${t}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(t); };
const TIME_PART = '([01]\\d|2[0-3]):[0-5]\\d(:[0-5]\\d(\\.\\d+)?)?';
function dateLiteral(kind, v) {
  const t = String(v).trim();
  if (kind === 'time') return new RegExp(`^${TIME_PART}$`).test(t) ? `@T${t.length === 5 ? `${t}:00` : t}` : null;
  const m = new RegExp(`^(\\d{4}-\\d{2}-\\d{2})(T${TIME_PART}(Z|[+-](0\\d|1[0-3]):[0-5]\\d|[+-]14:00)?)?$`).exec(t);
  if (!m || !realDate(m[1]) || (kind === 'date' && m[2])) return null;
  return `@${t}`;
}

const flat = (n, op) => (n.k === 'bin' && n.op === op ? [...flat(n.l, op), ...flat(n.r, op)] : [n]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// functions whose FHIRPath is empty when an argument is (not the ones that read a missing text as '')
const CARRY_EMPTY = new Set(['round', 'pow', 'int', 'number', 'format-date', 'decimal-date-time', 'date', 'translate']);
// what earlier releases took the guard off too: the FHIRPath they stored is still recognised
const CARRIED_BEFORE = new Set([...CARRY_EMPTY, 'string', 'substr', 'string-length']);
// `join('', ${a})`, which is '' when no entry of a repeat has an answer → the name `a`, else null
const entriesOf = (n) => (n.k === 'call' && n.name === 'join' && n.args.length === 2 && isEmptyText(n.args[0]) && n.args[1].k === 'ref' ? n.args[1].name : null);
// `${a} = '' or d = 0`: the shape of the guard the export writes
const isGuardTest = (test) => flat(test, 'or').every((t) => t.k === 'bin' && t.op === '=' && ((isEmptyText(t.r) && (t.l.k === 'ref' || entriesOf(t.l))) || (t.r.k === 'num' && t.r.v === '0')));
/** `${a} = '' or d = 0` around a formula that divides by d and reads a, and would be empty then anyway. `answers(y)`: the FHIRPath of y is never empty. */
function isGuard(test, body, yesNo, carriers = CARRY_EMPTY, answers = () => false) {
  const carries = (leaf, y) => !answers(y) && (leaf(y)
    || (y.k === 'neg' && carries(leaf, y.e))
    || (y.k === 'bin' && y.op !== 'and' && y.op !== 'or' && (carries(leaf, y.l) || carries(leaf, y.r)))
    || (y.k === 'call' && carriers.has(y.name) && y.args.some((z) => carries(leaf, z)))
    // `iif` takes its else branch on an empty condition: both branches have to be empty, or the yes/no wrapper comes off
    || (y.k === 'call' && y.name === 'if' && (yesNo && y.args[1]?.v === 'yes' && y.args[2]?.v === 'no' ? carries(leaf, y.args[0]) : y.args.slice(1).every((z) => carries(leaf, z)))));
  const divides = (d) => (y) => y.k === 'bin' && (y.op === 'div' || y.op === 'mod') && same(y.r, d);
  return flat(test, 'or').every((t) => t.k === 'bin' && t.op === '=' && ((isEmptyText(t.r) && t.l.k === 'ref' && carries((y) => same(y, t.l), body)) || (t.r.k === 'num' && t.r.v === '0' && carries(divides(t.l), body))));
}

// `if(x = '', '', body)`
const blankTest = (n) => (n.k === 'call' && n.name === 'if' && n.args.length === 3 && isEmptyText(n.args[1]) ? n.args[0] : null);

const dayCount = (n) => (n?.k === 'call' && n.name === 'decimal-date-time' && n.args.length === 1 ? n.args[0] : null);
const isDayZero = (n) => n?.k === 'call' && n.name === 'date' && n.args[0]?.v === DAY_ZERO;
// `date(round(decimal-date-time(x) - decimal-date-time(date('1970-01-01'))) ± n)`, blank where the first date is: the export's `x ± n days`.
// Returns that addition, else null.
function shiftOf(n) {
  if (n.k !== 'call') return null;
  const test = blankTest(n);
  if (test?.k === 'bin' && test.op === '=' && isEmptyText(test.r)) {
    const inner = shiftOf(n.args[2]);
    let source = inner?.l;
    while (source && shiftOf(source)) source = shiftOf(source).l;
    return source && same(source, test.l) ? inner : null;
  }
  const sum = n.name === 'date' && n.args.length === 1 && n.args[0].k === 'bin' && (n.args[0].op === '+' || n.args[0].op === '-') ? n.args[0] : null;
  const count = sum?.l.k === 'call' && sum.l.name === 'round' && sum.l.args.length === 1 ? sum.l.args[0] : null;
  const date = count?.k === 'bin' && count.op === '-' && isDayZero(dayCount(count.r)) ? dayCount(count.l) : null;
  return date && { ...sum, l: date };
}

export function toFhirPath(ast, ctx) {
  const modern = !ctx.legacy;
  const selfName = (n) => (n.k === 'ref' ? n.name : n.k === 'self' ? ctx.self : null);
  const typeOfNode = (n) => ctx.typeOf(selfName(n))?.type;
  const isDateCall = (n) => n.k === 'call' && ['today', 'now', 'date'].includes(n.name);
  const wholeDays = (m) => { const v = m.k === 'num' ? m.v : m.k === 'neg' && m.e.k === 'num' ? `-${m.e.v}` : null; return v !== null && /^-?\d{1,9}$/.test(String(v)) ? Number(v) : null; };
  // a date or date-time answer, today() / now(), or one of those plus or minus a whole number of days
  const dayKind = (m) => {
    const t = typeOfNode(m);
    if (t === 'date' || t === 'dateTime') return t;
    if (m.k === 'call' && m.name === 'if' && m.args.length === 3) return dayKind(m.args[1]) === 'date' && dayKind(m.args[2]) === 'date' ? 'date' : null;
    if (m.k === 'call') return m.name === 'now' ? 'dateTime' : m.name === 'today' || m.name === 'date' ? 'date' : null;
    return m.k === 'bin' && (m.op === '+' || m.op === '-') && dayKind(m.l) && wholeDays(m.r) !== null ? dayKind(m.l) : null;
  };
  // what the export spells out is read as what it stands for; a date-time would lose its time in a shift, so it stays as written
  const unshift = (n) => {
    const shifted = shiftOf(n);
    if (shifted) { const l = unshift(shifted.l); if (dayKind(l) === 'date') return { ...shifted, l }; }
    if (n.k === 'bin') return { ...n, l: unshift(n.l), r: unshift(n.r) };
    if (n.k === 'neg') return { ...n, e: unshift(n.e) };
    return n.k === 'call' ? { ...n, args: n.args.map(unshift) } : n;
  };
  const inRepeat = (name) => modern && refusesRepeat(ctx.typeOf(name), ctx);
  const orEmpty = (x) => (modern ? `(${x}).combine('').first()` : x); // XPath reads a missing text as ''
  const numberLiteral = (n) => (n.k === 'num' ? n.v : n.k === 'neg' && n.e.k === 'num' ? `-${n.e.v}` : null);
  const textish = (m) => TEXT_TYPES.includes(typeOfNode(m)) || (m.k === 'call' && TEXT_VALUED.has(m.name) && !dayKind(m));
  // `!=` and a comparison of texts read a missing answer as ''
  const neverEmpty = (m) => m.k === 'bin' && (m.op === '!=' || (m.op === '=' && (textish(m.l) || textish(m.r))));
  const isNumeric = (m) => numberLiteral(m) !== null || NUMBER_TYPES.has(typeOfNode(m)) || (m.k === 'bin' && ARITH.includes(m.op) && !dayKind(m)) || (m.k === 'call' && NUM_CALLS.has(m.name));
  // XPath compares and calculates with numbers: a text answer (a choice code) or a quoted number is read as one
  // null: a date, time or yes/no answer has no number to compare; strict: a quoted text that is no number would make the comparison fail
  const toNum = (m, x, strict = false) => {
    const t = typeOfNode(m);
    if (DATE_TYPES.includes(t) || t === 'boolean') return null;
    if (TEXT_TYPES.includes(t)) return `(${x}).trim().toDecimal()`;
    if (m.k === 'call' && TEXT_VALUED.has(m.name)) return `(${x}).toString().trim().toDecimal()`;
    if (m.k === 'str') return NUMERIC_TEXT.test(m.v) ? String(Number(m.v)) : strict ? null : x;
    return x;
  };
  const go = (n) => {
    switch (n.k) {
      case 'num': return n.v;
      case 'str': return quote(n.v);
      case 'ref': return refPath(n.name, ctx.typeOf(n.name), ctx);
      case 'self': return ctx.self ? refPath(ctx.self, ctx.typeOf(ctx.self), ctx) : null;
      case 'neg': { const e = go(n.e); const v = e && modern ? toNum(n.e, e, true) : e; return v && (modern ? `(0 - ${v})` : `-(${v})`); }
      case 'bin': return bin(n);
      case 'call': return call(n);
      default: return null;
    }
  };
  const bin = (n) => {
    const eq = n.op === '=' || n.op === '!=';
    if (modern && (n.op === 'and' || n.op === 'or') && !(isBoolean(n.l) && isBoolean(n.r))) return null; // XPath reads 0 and '' as false, FHIRPath reads any value as true
    if (modern && eq && (isEmptyText(n.l) || isEmptyText(n.r))) {
      const name = selfName(isEmptyText(n.l) ? n.r : n.l);
      const test = n.op === '=' ? 'empty()' : 'exists()';
      if (name && ctx.typeOf(name)) return inRepeat(name) ? null : `${answersOf(name)}.${test}`;
      const other = isEmptyText(n.l) ? n.r : n.l;
      const entries = entriesOf(other);
      if (entries) { const q = ctx.typeOf(entries); return q && q.type !== 'group' ? `${answersOf(entries)}.${test}` : null; }
      if (dayKind(other)) { const x = go(other); return x && `(${x}).${test}`; }
    }
    if (modern) {
      const sides = [typeOfNode(n.l), typeOfNode(n.r)];
      if (ARITH.includes(n.op) && (isDateCall(n.l) || isDateCall(n.r) || sides.some((t) => DATE_TYPES.includes(t)) || dayKind(n.l) || dayKind(n.r))) {
        // XPath adds days to a date; FHIRPath needs the unit. A date plus or minus a whole number of days, and the days between two dates
        const [lk, rk] = [dayKind(n.l), dayKind(n.r)];
        const days = wholeDays(n.r);
        if ((n.op === '+' || n.op === '-') && lk && days !== null) {
          const l = go(n.l);
          return l && `(${l} ${(n.op === '+') === (days >= 0) ? '+' : '-'} ${Math.abs(days)} days)`;
        }
        if (n.op === '-' && lk === 'date' && rk === 'date') {
          const [l, r] = [go(n.l), go(n.r)];
          return l && r && `(${dayNumber(l)} - ${dayNumber(r)})`;
        }
        return null;
      }
    }
    let l = go(n.l), r = go(n.r);
    if (!l || !r) return null;
    const yesNo = modern && eq && [n.l, n.r].findIndex((m) => typeOfNode(m) === 'boolean' && !ctx.typeOf(selfName(m)).ack);
    if (yesNo === 0 || yesNo === 1) {
      const word = [n.r, n.l][yesNo];
      const constant = word.k === 'call' && !word.args.length && (word.name === 'true' || word.name === 'false');
      const value = constant ? word.name === 'true' : word.k === 'str' ? parseBool(word.v) : null;
      const answer = [l, r][yesNo];
      if (value !== null) return n.op === '=' ? `(${answer} = ${value})` : `iif(${answer} = ${value}, false, true)`;
      if (typeOfNode(word) !== 'boolean') return null; // two yes/no answers are compared below; anything else is never true
    }
    const dated = [n.l, n.r].some((m) => DATE_TYPES.includes(typeOfNode(m)) || isDateCall(m) || dayKind(m)); // dates are compared as dates
    if (modern && dated && COMPARE.includes(n.op)) {
      const kinds = [n.l, n.r].map((m) => (DATE_TYPES.includes(typeOfNode(m)) ? typeOfNode(m) : m.k === 'bin' ? dayKind(m) : null));
      const kind = kinds.find(Boolean) ?? 'date';
      if ([n.l, n.r].some((m) => isNumeric(m) || textish(m)) || (kinds[0] && kinds[1] && kinds[0] !== kinds[1])) return null; // a date is neither a number nor text
      if (kind === 'time' && [n.l, n.r].some(isDateCall)) return null;
      // a date-time question compared with a day is compared by its day
      const dayOnly = (m) => isDateCall(m) && m.name !== 'now' || (m.k === 'str' && dateLiteral('date', m.v));
      const dayOf = (m, x) => (kind === 'dateTime' && DATE_TYPES.includes(typeOfNode(m)) && [n.l, n.r].some(dayOnly) ? `(${x}).toDate()` : x);
      [l, r] = [n.l, n.r].map((m, i) => (m.k === 'str' ? dateLiteral(kind, m.v) : dayOf(m, [l, r][i])));
      if (!l || !r) return null;
    }
    const ordering = !dated && ['<', '>', '<=', '>='].includes(n.op);
    if (modern && (ARITH.includes(n.op) || ordering || (eq && (isNumeric(n.l) || isNumeric(n.r))))) {
      [l, r] = [toNum(n.l, l, ordering || ARITH.includes(n.op)), toNum(n.r, r, ordering || ARITH.includes(n.op))];
      if (!l || !r) return null;
    } else if (modern && eq) [l, r] = [n.l, n.r].map((m, i) => (textish(m) ? orEmpty([l, r][i]) : [l, r][i])); // a missing text answer is ''
    return n.op === '!=' && modern ? `iif(${l} = ${r}, false, true)` : `(${l} ${BIN[n.op]} ${r})`;
  };
  const call = (n) => {
    const arg0 = n.args[0];
    if (modern && n.name === 'if' && n.args.length === 3 && isEmptyText(n.args[1]) && isGuard(arg0, n.args[2], ctx.yesNo, ...(ctx.before ? [CARRIED_BEFORE] : [CARRY_EMPTY, neverEmpty]))) return go(n.args[2]);
    if (ctx.yesNo && n.name === 'if' && n.args[1]?.v === 'yes' && n.args[2]?.v === 'no' && isBoolean(arg0)) return go(arg0);
    const q0 = arg0?.k === 'ref' ? ctx.typeOf(arg0.name) : undefined;
    // these read the answers of a question (or all rows of a repeat), not one value
    if (n.name === 'selected' && n.args.length === 2 && q0) {
      if (inRepeat(arg0.name) || (modern && q0.type !== 'choice' && !TEXT_TYPES.includes(q0.type))) return null;
      const v = modern && numberLiteral(n.args[1]) !== null ? quote(numberLiteral(n.args[1])) : go(n.args[1]);
      if (!v) return null;
      return modern && q0.type !== 'choice' ? `(${v} in ${answersOf(arg0.name)}.first().${q0.uri ? 'valueUri' : 'valueString'}.split(' '))` : `(${v} in ${answersOf(arg0.name)}.valueCoding.code)`;
    }
    if (n.name === 'count-selected' && n.args.length === 1 && q0) return inRepeat(arg0.name) || (modern && q0.type !== 'choice') ? null : `${answersOf(arg0.name)}.valueCoding.count()`;
    if (n.name === 'count' && n.args.length === 1 && q0) return modern && q0.repeats ? null :  q0.type === 'group' ? `${rowsOf(arg0.name)}.count()` : `${answersOf(arg0.name)}.count()`;
    if (Object.hasOwn(AGG, n.name) && n.args.length === 1 && q0) {
      if (!NUMBER_TYPES.has(q0.type)) return null;
      const all = `${answersOf(arg0.name)}.value${q0.type === 'integer' ? 'Integer' : 'Decimal'}`;
      return n.name === 'sum' ? `iif(${all}.exists(), ${all}.sum(), 0)` : `${all}.${AGG[n.name]}`;
    }
    if (n.name === 'true' && !n.args.length) return 'true';
    if (n.name === 'false' && !n.args.length) return 'false';
    if (modern && n.name === 'not' && !(n.args.length === 1 && isBoolean(arg0))) return null; // XPath not() of a text or number is a different test
    if (modern && n.name === 'if' && !(n.args.length === 3 && isBoolean(arg0))) return null; // a text or number as the test reads differently in XPath
    const a = n.args.map(go);
    if (a.some((x) => x === null)) return null;
    if (modern && (Object.hasOwn(MATH1, n.name) || ['round', 'pow', 'min', 'max'].includes(n.name))) {
      n.args.forEach((m, i) => { a[i] = toNum(m, a[i], true); });
      if (a.some((x) => x === null)) return null;
    }
    if (modern && Object.hasOwn(TEXT_ARGS, n.name)) {
      for (const i of TEXT_ARGS[n.name]) {
        const m = n.args[i];
        if (!m || m.k === 'str') continue;
        a[i] = TEXT_TYPES.includes(typeOfNode(m)) ? orEmpty(a[i]) : orEmpty(`(${a[i]}).toString()`); // a number or date reads as its text
      }
    }
    switch (n.name) {
      case 'today': return a.length ? null : TODAY;
      case 'now': return a.length ? null : 'now()';
      case 'not': return a.length === 1 ? (modern ? `iif(${a[0]}, false, true)` : `(${a[0]}).not()`) : null; // an unanswered comparison is empty: XPath not() of it holds
      // a guard that could not be taken off still means "no value"
      case 'if': return a.length !== 3 ? null : `iif(${a[0]}, ${modern && isEmptyText(n.args[1]) && isGuardTest(arg0) ? '{}' : a[1]}, ${a[2]})`;
      case 'round': return a.length === 1 || a.length === 2 ? `(${a[0]}).round(${a[1] ?? ''})` : null;
      case 'number': return a.length !== 1 ? null : modern ? toNum(arg0, a[0], true) : a[0];
      case 'string': return a.length === 1 ? orEmpty(`(${a[0]}).toString()`) : null;
      case 'pow': return a.length === 2 ? `(${a[0]}).power(${a[1]})` : null;
      case 'min': case 'max': { // XPath gives NaN when an operand is missing
        if (a.length !== 2) return null;
        const pick = `iif(${a[0]} ${n.name === 'min' ? '<' : '>'} ${a[1]}, ${a[0]}, ${a[1]})`;
        return modern ? `iif((${a[0]}).exists() and (${a[1]}).exists(), ${pick}, {})` : pick;
      }
      case 'string-length': return a.length === 1 ? `(${a[0]}).length()` : null;
      case 'regex': return a.length === 2 ? `(${a[0]}).matches(${a[1]})` : null;
      case 'normalize-space': return a.length === 1 ? orEmpty(`(${a[0]}).trim().replaceMatches('\\\\s+', ' ')`) : null;
      case 'concat': return a.length ? `(${a.map((x, i) => (n.args[i].k === 'str' ? x : `(${x}).toString()`)).join(' & ')})` : null;
      case 'coalesce': return a.length === 2 ? `(${a[0]}).combine(${a[1]}).first()` : null;
      case 'substr': { // XPath end is exclusive, FHIRPath takes a length
        if (a.length !== 2 && a.length !== 3) return null;
        const [s, from, to] = a;
        const len = to === undefined ? '' : WHOLE_NUMBER.test(from) && WHOLE_NUMBER.test(to) ? `, ${Math.max(0, Number(to) - Number(from))}` : `, ${to} - ${from}`;
        return orEmpty(`(${s}).substring(${from}${len})`);
      }
      case 'date':
        if (a.length !== 1) return null;
        if (n.args[0].k === 'str') return dateLiteral('date', n.args[0].v) ? `@${n.args[0].v.trim()}` : null;
        return modern && n.args[0].k === 'bin' && dayKind(n.args[0]) === 'date' ? a[0] : null; // date(${d} + 10)
      case 'format-date': return modern && a.length === 2 && n.args[1].v === '%Y-%m-%d' && dayKind(n.args[0]) === 'date' ? `(${a[0]}).toString()` : null;
      case 'translate': { // only a change of case is one FHIRPath can say
        if (!modern || a.length !== 3) return null;
        const change = caseChange(n.args[1].v, n.args[2].v);
        const t = typeOfNode(arg0);
        const text = NUMBER_TYPES.has(t) || DATE_TYPES.includes(t) ? `(${a[0]}).toString()` : a[0]; // upper() takes a string only
        return change && `(${text}).${change}()`;
      }
      default:
        if (Object.hasOwn(STR2, n.name)) return a.length === 2 ? `(${a[0]}).${STR2[n.name]}(${a[1]})` : null;
        if (Object.hasOwn(MATH1, n.name)) return a.length === 1 ? `(${a[0]}).${MATH1[n.name]}` : null;
        return null;
    }
  };
  return ast ? go(modern ? unshift(ast) : ast) : null;
}

/** The FHIR type a calculation yields: text, a date, or (otherwise) a number. */
export function resultType(ast, typeOf) {
  const kind = (n) => {
    switch (n?.k) {
      case 'str': return 'string';
      case 'ref': { const t = typeOf(n.name)?.type; return TEXT_TYPES.includes(t) ? 'string' : DATE_TYPES.includes(t) ? t : 'decimal'; }
      case 'call':
        if (TEXT_CALLS.has(n.name)) return 'string';
        if (n.name === 'today' || n.name === 'date') return 'date';
        if (n.name === 'now') return 'dateTime';
        if (n.name === 'if') return kind(n.args[n.args[1]?.k === 'str' && n.args[1].v === '' ? 2 : 1]); // '' is "no value", not a text
        if (n.name === 'coalesce' || n.name === 'once') return kind(n.args[0]);
        if (TEXT_RESULT.has(n.name)) return 'string';
        return NUM_CALLS.has(n.name) || ['true', 'false', 'not', 'selected', 'regex', 'starts-with', 'ends-with', 'contains'].includes(n.name) ? 'decimal' : null; // a function it does not know may return text
      case 'bin': { // a date plus or minus days is a date; the difference of two dates is a number of days
        const dated = [kind(n.l), kind(n.r)].filter((t) => t === 'date' || t === 'dateTime');
        return (n.op === '+' || n.op === '-') && dated.length === 1 ? dated[0] : 'decimal';
      }
      case 'num': case 'neg': return 'decimal';
      default: return null;
    }
  };
  return kind(ast);
}

/** Does the text hold a function call or a question reference (so it is an expression, not a plain value)? */
export function isExpression(ast) {
  if (!ast) return false;
  if (ast.k === 'ref') return true;
  if (ast.k === 'call' && ast.args.some(isExpression)) return true;
  if (ast.k === 'call') return KNOWN_FUNCTIONS.has(ast.name) && !(['true', 'false'].includes(ast.name) && !ast.args.length); // Tel(555) is text; true() is a yes/no value
  return ['l', 'r', 'e'].some((k) => ast[k] && isExpression(ast[k]));
}
