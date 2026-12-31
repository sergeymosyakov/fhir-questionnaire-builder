// ── The expression tree of an XPath → FHIRPath ──
// toFhirPath(tree, ctx) → string | null · resultType(tree, typeOf) → FHIR type | null
// ctx.typeOf(name) → { type, repeats } of an already-defined question, or undefined.
import { caseChange } from './case-map.js';
import { NUMBER_TYPES, floorOf } from './ast.js';
import { shiftOf, monthShiftOf, inMonths } from './calendar.js';
import { readClock } from './clock.js';
import { patternOfWhole } from './pattern.js';
import { refusesRepeat } from './questions.js';
import { parseBool, quotedId, TODAY, WHOLE_NUMBER, varRef } from './text.js';
import { dayNumber } from '../../expr-builder/gallery/date-math.js';

// ctx: { typeOf, self?, yesNo? (the result is a yes/no answer written as 'yes' / 'no'), noRepeatRefs? (refuse a question inside a repeat: a default is not evaluated per entry),
//        repeatChain? (the repeats around the row this is for: it may read a question of those repeats, not of another one),
//        blanks? (a choice may end in '' and mean no value: the result is not a text),
//        functions? (name → (args as FHIRPath, args as nodes) → FHIRPath: functions of one format only), legacy? (the first release's output, to recognise text stored by it),
//        earlier? (as the release before read a file: regex() looks anywhere in the text, equal entries count once) }
const TEXT_TYPES = ['string', 'text', 'url', 'choice'];
export const DATE_TYPES = ['date', 'dateTime', 'time'];
const rowsOf = (name) => `%resource.repeat(item).where(linkId='${quotedId(name)}')`;
export const answerPath = (name) => `${rowsOf(name)}.answer`;
// repeat(item) drops an entry that equals another one, so what adds or counts entries does not use it
const everyRow = (name, ctx) => { const q = ctx.typeOf(name); return !ctx.legacy && !ctx.before && !ctx.earlier && (q?.type === 'group' || (q?.around ? q.around.length : q?.inRepeat)) ? `%resource.descendants().where(linkId='${quotedId(name)}')` : rowsOf(name); };
const VALUE_OF = { string: 'valueString', text: 'valueString', url: 'valueString', date: 'valueDate', dateTime: 'valueDateTime', time: 'valueTime', boolean: 'valueBoolean' };
const AS_DATE = { date: '.toDate()', dateTime: '.toDateTime()', time: '.toTime()' };
const refPath = (name, q, ctx) => {
  if (!q) return null;
  if (q.variable) return `%${typeof q.variable === 'string' ? q.variable : name}`; // a text: its name in the questionnaire
  if (!ctx.legacy) {
    if (q.ack || q.repeats || q.shape === 'entries') return null; // an acknowledge holds "OK", a select_multiple several codes
    if (refusesRepeat(q, ctx)) return null;
  }
  if (q.path) return q.path; // a part of another question's answer, which the format keeps in a field of its own
  if (q.quantity) return `${answerPath(name)}.first().valueQuantity.value`;
  if (NUMBER_TYPES.has(q.type)) return varRef(name);
  const value = q.uri ? 'valueUri' : VALUE_OF[q.type]; // XLSForm keeps reading a url as text: it recognises its stored formulas by that
  if (value) return `${answerPath(name)}.first().${value}${ctx.legacy ? '' : AS_DATE[q.type] || ''}`;
  if (q.type === 'choice') return `${answerPath(name)}.first().valueCoding.code`;
  return null;
};
const ENTRY_VALUE = { ...VALUE_OF, integer: 'valueInteger', decimal: 'valueDecimal', choice: 'valueCoding.code' };
/** Does a test ask for an entry left blank? The answers of FHIR have none. */
const asksBlank = (n, op = '=') => (n.k === 'bin' ? (n.op === op && [[n.l, n.r], [n.r, n.l]].some(([a, b]) => a.k === 'self' && b.k === 'str' && b.v === '')) || asksBlank(n.l, op) || asksBlank(n.r, op) : n.k === 'call' && n.args.some((a) => asksBlank(a, n.name !== 'not' ? op : op === '=' ? '!=' : '=')));
/** What a formula has to know to read one answer of a question that has several (`.`), and the unit beside it. */
export function entryContext(name, ctx) {
  const q = ctx.typeOf(name);
  const value = q.quantity ? 'valueQuantity.value' : q.reference ? 'valueReference.reference' : q.uri ? 'valueUri' : ENTRY_VALUE[q.type];
  const self = Symbol('entry');
  const entry = value && { type: q.type, path: `${value}${AS_DATE[q.type] || ''}` };
  return { ...ctx, self, typeOf: (n) => { if (n === self) return entry || undefined; const t = ctx.typeOf(n); return t?.inEntry && t.unitOf === name ? { type: 'string', path: t.inEntry } : t; } };
}
/** The same inside `${a}[…]`, where the other answers of the repeat are not known. */
function answerContext(name, ctx) {
  const { shape, chain } = ctx.typeOf(name);
  const repeat = shape === 'entries' ? undefined : chain?.at(-1); // the one whose entries are gone through
  const made = entryContext(name, ctx);
  return { ...made, typeOf: (n) => (n !== made.self && (n === name || (repeat && (n === repeat || ctx.typeOf(n)?.chain?.includes(repeat)))) && !ctx.typeOf(n)?.inEntry ? undefined : made.typeOf(n)) };
}
/** What a formula has to know to read the questions of one entry of a repeating group (`${g}[…]`). */
function rowContext(group, ctx) {
  const own = [...(ctx.typeOf(group).chain ?? []), group];
  return { ...ctx, typeOf: (n) => {
    const q = ctx.typeOf(n);
    if (n === group || (q?.type === 'group' && q.chain?.includes(group))) return undefined; // only the entry at hand is known there
    if (q?.answers) return undefined; // of the entry a condition around this one is about
    if (!q?.inRepeat || q.type === 'group' || !q.chain?.includes(group)) return q;
    const value = q.quantity ? 'valueQuantity.value' : q.reference ? 'valueReference.reference' : q.uri ? 'valueUri' : ENTRY_VALUE[q.type];
    const here = Array.isArray(q.chain) && q.chain.length === own.length && q.chain.every((g, i) => g === own[i]);
    const answers = `repeat(item).where(linkId='${quotedId(n)}').answer`;
    if (!here || !value || q.ack || q.path || (q.repeats && q.type !== 'choice')) return undefined;
    return { ...q, inRepeat: false, answers, ...(q.repeats ? {} : { path: `${answers}.first().${value}${AS_DATE[q.type] || ''}` }) };
  } };
}
const quote = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const BIN = { '=': '=', '!=': '!=', '<': '<', '>': '>', '<=': '<=', '>=': '>=', and: 'and', or: 'or', '+': '+', '-': '-', '*': '*', div: '/', mod: 'mod' };
const COMPARE = ['=', '!=', '<', '>', '<=', '>='];
const ARITH = ['+', '-', '*', 'div', 'mod'];
const isEmptyText = (n) => n.k === 'str' && n.v === '';
const NUM_CALLS = new Set(['round', 'int', 'abs', 'sqrt', 'ceiling', 'floor', 'exp', 'log', 'log10', 'pow', 'count', 'count-non-empty', 'sum', 'min', 'max', 'count-selected', 'string-length', 'number']);
const NUMERIC_TEXT = /^\s*-?(\d+(\.\d*)?|\.\d+)\s*$/;
const TEXT_CALLS = new Set(['substr', 'concat', 'string', 'normalize-space', 'translate', 'format-date']);
const TEXT_RESULT = new Set(['uuid', 'selected-at', 'format-date', 'format-date-time', 'substring-before', 'substring-after', 'join', 'translate', 'digest']); // functions that return text, translated or not
const TEXT_VALUED = new Set([...TEXT_CALLS, 'if', 'coalesce']); // may hold a number written as text

const MATH1 = { abs: 'abs()', sqrt: 'sqrt()', ceiling: 'ceiling()', floor: 'floor()', int: 'truncate()', exp: 'exp()', log: 'ln()', log10: 'log(10)' };
const STR2 = { 'starts-with': 'startsWith', 'ends-with': 'endsWith', contains: 'contains' };
const AGG = { sum: 'sum()', min: 'min()', max: 'max()' };
const TEXT_ARGS = { 'string-length': [0], 'normalize-space': [0], regex: [0], matches: [0], substr: [0], 'starts-with': [0, 1], 'ends-with': [0, 1], contains: [0, 1] };
const BOOL_CALLS = new Set(['not', 'selected', 'contains', 'starts-with', 'ends-with', 'regex', 'matches', 'true', 'false']);

/** Does the expression yield true/false (a condition), not a number or text? */
export function isBoolean(ast) {
  if (!ast) return false;
  if (ast.k === 'bin') return [...COMPARE, 'and', 'or'].includes(ast.op);
  return ast.k === 'call' && BOOL_CALLS.has(ast.name);
}

// a quoted date, date-time or time as a FHIRPath literal, or null when the text is none of them
export const FULL_DATETIME = /T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-](0\d|1[0-3]):[0-5]\d|[+-]14:00)$/;
const realDate = (t) => { const d = new Date(`${t}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(t); };
const TIME_PART = '([01]\\d|2[0-3]):[0-5]\\d(:[0-5]\\d(\\.\\d+)?)?';
export function dateLiteral(kind, v) {
  const t = String(v).trim();
  if (kind === 'time') return new RegExp(`^${TIME_PART}$`).test(t) ? `@T${t.length === 5 ? `${t}:00` : t}` : null;
  const m = new RegExp(`^(\\d{4}-\\d{2}-\\d{2})(T${TIME_PART}(Z|[+-](0\\d|1[0-3]):[0-5]\\d|[+-]14:00)?)?$`).exec(t);
  if (!m || !realDate(m[1]) || (kind === 'date' && m[2])) return null;
  return `@${t}`;
}

const flat = (n, op) => (n.k === 'bin' && n.op === op ? [...flat(n.l, op), ...flat(n.r, op)] : [n]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// functions whose FHIRPath is empty when an argument is (not the ones that read a missing text as '')
const CARRY_LAST = new Set(['shift', 'round', 'pow', 'int', 'number', 'format-date', 'decimal-date-time', 'date', 'translate']);
const CARRY_EMPTY = new Set([...CARRY_LAST, 'abs', 'sqrt', 'floor', 'ceiling', 'exp', 'log', 'log10']);
// what earlier releases took the guard off too: the FHIRPath they stored is still recognised
const CARRIED_BEFORE = new Set([...CARRY_LAST, 'string', 'substr', 'string-length']);
// `join('', ${a})`, which is '' when no entry of a repeat has an answer → the name `a`, else null
const entriesOf = (n) => (n.k === 'call' && n.name === 'join' && n.args.length === 2 && isEmptyText(n.args[0]) && n.args[1].k === 'ref' ? n.args[1].name : null);
// `x = '' or string-length(x) <= 2`: the export's guard of a part after the end of a text
const pastEnd = (t, tests) => t.k === 'bin' && t.op === '<=' && t.l.k === 'call' && t.l.name === 'string-length' && t.r.k === 'num' && tests.some((o) => o.k === 'bin' && o.op === '=' && isEmptyText(o.r) && same(o.l, t.l.args[0]));
// `${a} = '' or d = 0`: the shape of the guard the export writes
const isGuardTest = (test) => flat(test, 'or').every((t, _, tests) => pastEnd(t, tests) || (t.k === 'bin' && t.op === '=' && ((isEmptyText(t.r) && (t.l.k === 'ref' || entriesOf(t.l))) || (t.r.k === 'num' && t.r.v === '0'))));
/** `${a} = '' or d = 0` around a formula that divides by d and reads a, and would be empty then anyway. `answers(y)`: the FHIRPath of y is never empty. */
function isGuard(test, body, yesNo, carriers = CARRY_EMPTY, answers = () => false) {
  const carries = (leaf, y) => !answers(y) && (leaf(y)
    || (y.k === 'neg' && carries(leaf, y.e))
    || (y.k === 'bin' && y.op !== 'and' && y.op !== 'or' && (carries(leaf, y.l) || carries(leaf, y.r)))
    || (y.k === 'call' && carriers.has(y.name) && y.args.some((z) => carries(leaf, z)))
    // `iif` takes its else branch on an empty condition: both branches have to be empty, or the yes/no wrapper comes off
    || (y.k === 'call' && y.name === 'if' && (yesNo && y.args[1]?.v === 'yes' && y.args[2]?.v === 'no' ? carries(leaf, y.args[0]) : y.args.slice(1).every((z) => carries(leaf, z)))));
  const divides = (d) => (y) => y.k === 'bin' && (y.op === 'div' || y.op === 'mod') && same(y.r, d);
  // the root of a negative number is empty; a logarithm is NaN there, so its guard stays
  const beyond = (t) => t.k === 'bin' && t.op === '<' && t.r.v === '0' && carriers === CARRY_EMPTY && carries((y) => y.k === 'call' && y.name === 'sqrt' && same(y.args[0], t.l), body);
  return flat(test, 'or').every((t) => beyond(t) || (t.k === 'bin' && t.op === '=' && ((isEmptyText(t.r) && t.l.k === 'ref' && carries((y) => same(y, t.l), body)) || (t.r.k === 'num' && t.r.v === '0' && carries(divides(t.l), body)))));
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
    if (m.k === 'call' && m.name === 'shift') return m.kind === 'time' ? null : m.kind;
    if (m.k === 'call') return m.name === 'now' ? 'dateTime' : m.name === 'today' || m.name === 'date' ? 'date' : null;
    return m.k === 'bin' && (m.op === '+' || m.op === '-') && dayKind(m.l) && wholeDays(m.r) !== null ? dayKind(m.l) : null;
  };
  // what the export spells out is read as what it stands for; a date-time would lose its time in a shift, so it stays as written
  const unshift = (n) => {
    const shifted = shiftOf(n);
    if (shifted) { const l = unshift(shifted.l); if (dayKind(l) === 'date') return { ...shifted, l }; }
    const later = monthShiftOf(n);
    if (later) { const from = unshift(later.date); if (dayKind(from) === 'date') return inMonths(from, later.months, 'date'); }
    if (n.k === 'bin') return { ...n, l: unshift(n.l), r: unshift(n.r) };
    if (n.k === 'neg') return { ...n, e: unshift(n.e) };
    return n.k === 'call' ? { ...n, args: n.args.map(unshift) } : n;
  };
  const answersOf = (name) => ctx.typeOf(name)?.answers ?? answerPath(name); // those of one entry, inside `${g}[…]`
  const rows = (name) => ctx.typeOf(name)?.answers ?? `${everyRow(name, ctx)}.answer`;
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
      if (name && ctx.typeOf(name)?.test) { const x = go({ k: 'ref', name }); return x && (n.op === '=' ? `iif(${x}, false, true)` : x); } // yes or nothing
      if (name && (ctx.typeOf(name)?.variable || ctx.typeOf(name)?.path)) { const x = go({ k: 'ref', name }); return x && `(${x}).${test}`; }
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
    const dated = [n.l, n.r].some((m) => DATE_TYPES.includes(typeOfNode(m)) || isDateCall(m) || dayKind(m) || (m.k === 'call' && m.name === 'shift')); // dates are compared as dates
    if (modern && dated && COMPARE.includes(n.op)) {
      const kinds = [n.l, n.r].map((m) => (DATE_TYPES.includes(typeOfNode(m)) ? typeOfNode(m) : m.k === 'call' && m.name === 'shift' ? m.kind : m.k === 'bin' ? dayKind(m) : null));
      const kind = kinds.find(Boolean) ?? 'date';
      if ([n.l, n.r].some((m) => isNumeric(m) || textish(m)) || (kinds[0] && kinds[1] && kinds[0] !== kinds[1])) return null; // a date is neither a number nor text
      if (kind === 'time' && [n.l, n.r].some(isDateCall)) return null;
      // a date-time question compared with a day is compared by its day
      const dayOnly = (m) => isDateCall(m) && m.name !== 'now' || (m.k === 'str' && dateLiteral('date', m.v));
      const dayOf = (m, x) => (kind === 'dateTime' && (DATE_TYPES.includes(typeOfNode(m)) || m.name === 'shift') && [n.l, n.r].some(dayOnly) ? `(${x}).toDate()` : x);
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
    const floor = modern && !ctx.before && floorOf(n);
    if (floor) return call(floor);
    const arg0 = n.args[0];
    if (modern && n.name === 'if' && n.args.length === 3 && isEmptyText(n.args[1]) && isGuard(arg0, n.args[2], ctx.yesNo, ...(ctx.before === 'last' ? [CARRY_LAST, neverEmpty] : ctx.before ? [CARRIED_BEFORE] : [CARRY_EMPTY, neverEmpty]))) return go(n.args[2]);
    if (ctx.yesNo && n.name === 'if' && n.args[1]?.v === 'yes' && n.args[2]?.v === 'no' && isBoolean(arg0)) return go(arg0);
    const q0 = arg0?.k === 'ref' ? ctx.typeOf(arg0.name) : undefined;
    // these read the answers of a question (or all rows of a repeat), not one value
    if (n.name === 'selected' && n.args.length === 2 && q0) {
      if (inRepeat(arg0.name) || (modern && q0.type !== 'choice' && !TEXT_TYPES.includes(q0.type))) return null;
      const v = modern && numberLiteral(n.args[1]) !== null ? quote(numberLiteral(n.args[1])) : go(n.args[1]);
      if (!v) return null;
      if (q0.picks) return `(${q0.picks === 'valueInteger' ? v.replace(/^'(-?\d+)'$/, '$1') : v} in ${answersOf(arg0.name)}.${q0.picks})`; // options that are plain values
      return modern && q0.type !== 'choice' ? `(${v} in ${answersOf(arg0.name)}.first().${q0.uri ? 'valueUri' : 'valueString'}.split(' '))` : `(${v} in ${answersOf(arg0.name)}.valueCoding.code)`;
    }
    if (n.name === 'count-selected' && n.args.length === 1 && q0) return inRepeat(arg0.name) || (modern && q0.type !== 'choice') ? null : `${answersOf(arg0.name)}.valueCoding.count()`;
    if (n.name === 'count-non-empty' && n.args.length === 1 && q0) return q0.type === 'group' || (q0.repeats && q0.shape !== 'entries') || (q0.path && !q0.answers) || (inRepeat(arg0.name) && q0.shape !== 'entries' && (ctx.noRepeatRefs || ctx.repeatChain?.length)) ? null : `${rows(arg0.name)}.count()`;
    if (n.name === 'count' && n.args.length === 1 && arg0.k === 'where') {
      const q = ctx.typeOf(arg0.e.name);
      if (q?.type === 'group') {
        const each = q.repeats && !inRepeat(arg0.e.name) && isBoolean(arg0.test) ? toFhirPath(arg0.test, rowContext(arg0.e.name, ctx)) : null;
        return each && `${everyRow(arg0.e.name, ctx)}.where(${each}).count()`;
      }
      if (q?.inRepeat && !q.repeats && !q.shape && !ctx.repeatChain?.length && !ctx.noRepeatRefs) {
        const each = isBoolean(arg0.test) && !asksBlank(arg0.test) ? toFhirPath(arg0.test, answerContext(arg0.e.name, ctx)) : null;
        return each && `${everyRow(arg0.e.name, ctx)}.answer.where(${each}).count()`;
      }
      const test = q?.shape === 'entries' && !refusesRepeat(q.around ? { ...q, chain: q.around, inRepeat: !!q.around.length } : q, ctx) && isBoolean(arg0.test) && !asksBlank(arg0.test) ? toFhirPath(arg0.test, answerContext(arg0.e.name, ctx)) : null;
      return test && `${everyRow(arg0.e.name, ctx)}.answer.where(${test}).count()`;
    }
    if (n.name === 'count' && n.args.length === 1 && q0?.answers) return null; // one, answered or not
    if (n.name === 'count' && n.args.length === 1 && q0) return q0.type === 'group' ? `${everyRow(arg0.name, ctx)}.count()` : modern && (q0.repeats || q0.shape === 'entries') ? null : `${rows(arg0.name)}.count()`;
    if (Object.hasOwn(AGG, n.name) && n.args.length === 1 && q0) {
      if (!NUMBER_TYPES.has(q0.type)) return null;
      const all = `${rows(arg0.name)}.value${q0.quantity ? 'Quantity.value' : q0.type === 'integer' ? 'Integer' : 'Decimal'}`;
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
      case 'if': return a.length !== 3 ? null : `iif(${a[0]}, ${modern && isEmptyText(n.args[1]) && (ctx.blanks || isGuardTest(arg0)) ? '{}' : a[1]}, ${ctx.blanks && isEmptyText(n.args[2]) ? '{}' : a[2]})`;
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
      case 'shift': return `(${a[0]} ${n.args[1].k === 'neg' ? '-' : '+'} ${n.args[1].k === 'neg' ? n.args[1].e.v : n.args[1].v} ${n.args[2].v})`;
      case 'matches': return a.length === 2 ? `(${a[0]}).matches(${a[1]})` : null;
      case 'regex': { // ODK reads the whole text, matches() looks anywhere in it
        if (a.length !== 2) return null;
        if (!modern || ctx.before || ctx.earlier) return `(${a[0]}).matches(${a[1]})`;
        if (n.args[1].k !== 'str') return !textish(n.args[1]) ? null : `(${a[0]}).matches('^(?:' & ${a[1]} & ')$')`;
        const whole = patternOfWhole(n.args[1].v);
        return whole === null ? null : `(${a[0]}).matches(${quote(whole)})`;
      }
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
        if (!modern) return null;
        if (dayKind(n.args[0]) === 'dateTime' && !ctx.before) return `(${a[0]}).toDate()`;
        return ['bin', 'ref'].includes(n.args[0].k) && dayKind(n.args[0]) === 'date' ? a[0] : null; // date(${d} + 10)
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
        return ctx.functions && Object.hasOwn(ctx.functions, n.name) ? ctx.functions[n.name](a, n.args) : null;
    }
  };
  return ast ? go(modern ? unshift(readClock(ast, (m) => ctx.typeOf(selfName(m)))) : ast) : null;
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
        if (n.name === 'shift') return n.kind;
        if (n.name === 'if') return kind(n.args[n.args[1]?.k === 'str' && n.args[1].v === '' ? 2 : 1]); // '' is "no value", not a text
        if (n.name === 'coalesce' || n.name === 'once') return kind(n.args[0]);
        if (TEXT_RESULT.has(n.name)) return 'string';
        return NUM_CALLS.has(n.name) || ['true', 'false', 'not', 'selected', 'regex', 'matches', 'starts-with', 'ends-with', 'contains'].includes(n.name) ? 'decimal' : null; // a function it does not know may return text
      case 'bin': { // a date plus or minus days is a date; the difference of two dates is a number of days
        const dated = [kind(n.l), kind(n.r)].filter((t) => t === 'date' || t === 'dateTime');
        return (n.op === '+' || n.op === '-') && dated.length === 1 ? dated[0] : 'decimal';
      }
      case 'num': case 'neg': return 'decimal';
      default: return null;
    }
  };
  return ast ? kind(readClock(ast, (m) => (m.k === 'ref' ? typeOf(m.name) : undefined))) : null;
}
