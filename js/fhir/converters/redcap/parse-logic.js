// ── REDCap logic (branching logic, calc fields, @CALCTEXT, @CALCDATE) → the expression tree, and from it FHIRPath ──
import { ref, str, num, bin, call, EMPTY, no, NUMBER_TYPES } from '../formula/ast.js';
import { FUNCTIONS } from './functions.js';
import { toFhirPath, DATE_TYPES } from '../formula/to-fhirpath.js';
import { TO_UPPER, TO_LOWER } from '../formula/case-map.js';
import { transpileCalc, legacyTranspileCalc, canTranspile } from './calc-transpiler.js';

const TOKEN = /\s*(?:\[([a-z][a-z0-9_]*)(?:\(([^()[\]]+)\))?\]|('[^']*'|"[^"]*")|(\d+(?:\.\d+)?|\.\d+)|(<=|>=|<>|!=|[=<>+\-*/^(),])|([A-Za-z_]\w*))/y;
const WORD = { and: 'and', AND: 'and', or: 'or', OR: 'or' };

function tokens(text) {
  const out = [];
  const src = text.trimEnd();
  for (let pos = 0; pos < src.length;) {
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(src);
    if (!m) no();
    pos = TOKEN.lastIndex;
    if (m[1]) out.push({ t: 'field', name: m[1], code: m[2] });
    else if (m[3]) out.push({ t: 'str', v: m[3].slice(1, -1) });
    else if (m[4]) out.push({ t: 'num', v: m[4].startsWith('.') ? `0${m[4]}` : m[4] });
    else out.push(m[5] ? { t: 'op', v: m[5] === '<>' ? '!=' : m[5] } : Object.hasOwn(WORD, m[6]) ? { t: 'op', v: WORD[m[6]] } : { t: 'name', v: m[6].toLowerCase() });
  }
  return out;
}

const COMPARE = ['=', '!=', '<', '>', '<=', '>='];
const lower = (x) => (x.k === 'str' ? str(x.v.toLowerCase()) : call('translate', x, str(TO_LOWER[0]), str(TO_LOWER[1])));
const isBlank = (x) => x.k === 'str' && x.v === '';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const number = (x) => (x?.k === 'num' ? Number(x.v) : x?.k === 'neg' && x.e.k === 'num' ? -Number(x.e.v) : null);
const DATE_PARTS = new Set(['year', 'month', 'day']);
const FOLDS = new Set(['sum', 'mean', 'min', 'max', 'median']);
const PER_DAY = { h: 24, m: 1440, s: 86400 }; // of two dates without a time

/** REDCap text → tree; throws Refused for what the builder has no words for. typeOf(name) → { type, repeats } */
export function parseLogic(text, typeOf) {
  const toks = tokens(text);
  let i = 0;
  const isOp = (...ops) => toks[i]?.t === 'op' && ops.includes(toks[i].v);
  const expect = (v) => { if (!isOp(v)) no(); i++; };
  const typed = (x) => (x.k === 'ref' ? typeOf(x.name)?.type : x.k === 'call' && x.name === 'date' ? 'date' : undefined);

  // a yes/no field is 1 or 0 to REDCap; the tree keeps it apart, as the builder does
  const asValue = (x) => (x.k === 'box' ? call('if', x.test, num(1), num(0)) : isTest(x) ? call('if', x, num(1), num(0)) : typed(x) === 'boolean' ? (typeOf(x.name).variable ? call('if', bin('=', x, str('yes')), num(1), num(0)) : call('yes-no-number', x)) : x);
  const isTest = (x) => (x.k === 'bin' && (COMPARE.includes(x.op) || x.op === 'and' || x.op === 'or')) || (x.k === 'call' && ['not', 'selected', 'contains', 'starts-with', 'ends-with', 'true', 'false'].includes(x.name));
  const reads = (x, types) => types.includes(typed(x));
  const asTest = (x) => (x.k === 'box' ? x.test : typed(x) === 'boolean' ? bin('=', x, str('yes')) : isTest(x) ? x : no());

  const chain = (next, ops, make) => () => { let l = next(); while (isOp(...ops)) { const op = toks[i++].v; l = make(op, l, next()); } return l; };
  const math = (op, l, r) => bin(op === '/' ? 'div' : op, asValue(l), asValue(r));

  function dated(x, other) {
    if (x.k !== 'str') return x;
    if (/^\d{4}-\d{2}-\d{2}$/.test(x.v) && typed(other) === 'date') return call('date', x);
    const moment = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})(:\d{2})?$/.exec(x.v);
    return moment && typed(other) === 'dateTime' ? str(`${moment[1]}T${moment[2]}${moment[3] ?? ':00'}`) : x;
  }

  // "Other" of a choice is no option here: chosen, it means that the field for the free answer has one
  const typedOther = (name, op) => bin(op, ref(typeOf(name).otherField), EMPTY);

  function compare(op, l, r) {
    for (const [a, b, turned] of [[l, r, false], [r, l, true]]) {
      const free = a.k === 'ref' && typeOf(a.name)?.otherField && (op === '=' || op === '!=') && (b.k === 'num' || b.k === 'str');
      if (free && String(b.v) === typeOf(a.name).otherCode) return typedOther(a.name, op === '=' ? '!=' : '=');
      if (free && isBlank(b)) return bin(op === '=' ? 'and' : 'or', bin(op, a, EMPTY), typedOther(a.name, op));
      const [test, to] = [a.k === 'box' ? a.test : null, String(b.v)];
      if (test && (op === '=' || op === '!=') && (b.k === 'num' || b.k === 'str') && (to === '1' || to === '0')) return (op === '=') === (to === '1') ? test : call('not', test);
      if (typed(a) === 'boolean' && (op === '=' || op === '!=') && (b.k === 'num' || b.k === 'str')) return bin(op, a, isBlank(b) ? b : to === '1' || to === '0' ? str(to === '1' ? 'yes' : 'no') : no());
      const exact = a.k === 'call' && a.name === 'replace-text' && isBlank(a.args[2]) && same(a.args[0], b); // replace_text(x, 'ab', '') <> x
      if (exact && (op === '=' || op === '!=')) return op === '!=' ? call('contains', b, a.args[1]) : call('not', call('contains', b, a.args[1]));
      if (a.k === 'moments' && number(b) === 0) return turned ? bin(op, a.between[0], a.between[1]) : bin(op, a.between[1], a.between[0]);
      if (a.between && number(b) !== null && Number.isInteger(number(b))) { // datediff(a, b, 'd', true) > n: b is more than n days after a
        const [from, to2] = a.between;
        const n = number(b);
        const day = n ? bin('+', from, num(n)) : from;
        return turned ? bin(op, day, to2) : bin(op, to2, day);
      }
    }
    const worded = (x, other) => (x.k === 'ref' && typed(x) === 'date' && ['string', 'text'].includes(typed(other)) ? call('format-date', x, str('%Y-%m-%d')) : dated(asValue(x), other)); // a date and a text compare as texts
    const made = bin(op, worded(l, r), worded(r, l));
    // two blank fields are the same to REDCap; the builder reads a missing text as '' too, but not a number or a date
    return made.l.k === 'ref' && made.r.k === 'ref' && (op === '=' || op === '!=') && [l, r].some((x) => reads(x, [...NUMBER_TYPES, ...DATE_TYPES, 'boolean'])) ? { ...made, twoFields: true } : made;
  }

  const asDate = (x) => {
    if (x.k === 'str' && (x.v === 'today' || x.v === 'now')) return call(x.v);
    if (x.k === 'str') return /^\d{4}-\d{2}-\d{2}$/.test(x.v) ? call('date', x) : no();
    return ['date', 'dateTime'].includes(typed(x)) ? x : no();
  };

  function datediff([from, to, unit, ...rest]) {
    if (rest.length && rest[0].k === 'str' && /^(ymd|mdy|dmy)$/.test(rest[0].v)) rest.shift(); // the format older projects name
    const signed = rest.length === 1 && rest[0].k === 'call' && rest[0].name === 'true';
    if (rest.length > 1 || (rest.length && !signed && rest[0].name !== 'false') || unit?.k !== 'str') no();
    const [a, b] = [asDate(from), asDate(to)];
    const day = (x) => typed(x) === 'date' || x.name === 'today';
    const moment = (x) => typed(x) === 'dateTime' || x.name === 'now';
    if (moment(a) && moment(b) && signed) return { k: 'moments', between: [a, b] }; // only their order can be said
    if (!day(a) || !day(b)) no();
    const days = signed ? bin('-', b, a) : call('abs', bin('-', b, a));
    if (unit.v === 'd') return signed ? { ...days, between: [a, b] } : days;
    if (unit.v === 'y') return bin('div', days, num('365.2425'));
    if (unit.v === 'M') return bin('div', days, num('30.44'));
    return Object.hasOwn(PER_DAY, unit.v) ? bin('*', days, num(PER_DAY[unit.v])) : no();
  }

  function func(name, raw) {
    if (name === 'if') {
      if (raw.length !== 3) no();
      const test = asTest(raw[0]);
      const guards = (x) => (x.k === 'bin' && (x.op === 'or' ? guards(x.l) && guards(x.r) : x.op === '=' && (isBlank(x.r) || number(x.r) === 0)));
      const branch = (x) => (isBlank(x) ? call('nothing') : asValue(x));
      return call('if', test, isBlank(raw[1]) && guards(test) ? EMPTY : branch(raw[1]), branch(raw[2]));
    }
    if (name === 'datediff') return datediff(raw);
    if (name === 'isblankormissingcode' && raw.length === 1) return bin('=', raw[0], EMPTY);
    if (DATE_PARTS.has(name) && raw.length === 1) return call(name, asDate(raw[0]));
    const args = raw.map(asValue);
    const [a, b, c] = args;
    const count = (...n) => { if (!n.includes(args.length)) no(); };
    if (FOLDS.has(name)) return args.length ? call(`${name}-of`, ...args) : no();
    switch (name) {
      case 'true': case 'false': count(0); return call(name);
      case 'round': case 'roundup': case 'rounddown': count(1, 2); return call(name, a, b ?? num(0));
      case 'sqrt': case 'abs': case 'floor': case 'ceiling': count(1); return call(name, a);
      case 'ceil': count(1); return call('ceiling', a);
      case 'exponential': case 'exp': count(1); return call('exp', a);
      case 'log10': count(1); return call('log10', a);
      case 'log': count(1, 2); return !b ? call('log', a) : number(b) === 10 ? call('log10', a) : call('log-of', a, b);
      case 'mod': count(2); return bin('mod', a, b);
      case 'concat': return args.length ? call('concat', ...args) : no();
      case 'upper': case 'lower': { count(1); const [from, to] = name === 'upper' ? TO_UPPER : TO_LOWER; return call('translate', a, str(from), str(to)); }
      case 'length': count(1); return call('string-length', a);
      case 'trim': count(1); return call('trimmed', a);
      case 'left': { count(2); const n = number(b); return n > 0 && Number.isInteger(n) ? call('substr', a, num(0), num(n)) : no(); }
      case 'mid': { count(3); const [from, n] = [number(b), number(c)]; return from > 0 && n > 0 && Number.isInteger(from) && Number.isInteger(n) ? call('substr', a, num(from - 1), num(from - 1 + n)) : no(); }
      case 'right': {
        count(2);
        const all = b.k === 'bin' && b.op === '-' && b.l.k === 'call' && b.l.name === 'string-length' && same(b.l.args[0], a) ? number(b.r) : null;
        return all > 0 ? call('substr', a, num(all)) : number(b) > 0 && Number.isInteger(number(b)) ? call('last', a, b) : no();
      }
      case 'contains': count(2); return call('contains', lower(a), lower(b));
      case 'not_contain': count(2); return call('not', call('contains', lower(a), lower(b)));
      case 'starts_with': case 'ends_with': count(2); return call(name.replace('_', '-'), lower(a), lower(b));
      case 'replace_text': count(3); return call('replace-text', a, b, c);
      default: return no();
    }
  }

  function primary() {
    const t = toks[i++];
    if (!t) no();
    if (t.t === 'num') return num(t.v);
    if (t.t === 'str') return str(t.v);
    if (t.t === 'field') {
      const q = typeOf(t.name) ?? no();
      if (t.code !== undefined && q.repeats && q.otherField && t.code === q.otherCode) return { k: 'box', test: typedOther(t.name, '!=') };
      if (t.code !== undefined) return q.repeats ? { k: 'box', test: call('selected', ref(t.name), str(t.code)) } : no();
      return q.repeats ? no() : ref(t.name);
    }
    if (t.t === 'op' && t.v === '(') { const x = or(); expect(')'); return x; }
    if (t.t === 'op' && t.v === '-') return { k: 'neg', e: asValue(power()) };
    if (t.t === 'op' && t.v === '+') return power();
    if (t.t !== 'name') no();
    if ((t.v === 'true' || t.v === 'false') && !isOp('(')) return call(t.v);
    expect('(');
    const args = [];
    if (!isOp(')')) { args.push(or()); while (isOp(',')) { i++; args.push(or()); } }
    expect(')');
    return func(t.v, args);
  }
  const power = () => { let l = primary(); while (isOp('^')) { i++; l = call('pow', asValue(l), asValue(primary())); } return l; };
  const mul = chain(power, ['*', '/'], math);
  const add = chain(mul, ['+', '-'], math);
  const rel = chain(add, COMPARE, compare);
  const and = chain(rel, ['and'], (op, l, r) => bin(op, asTest(l), asTest(r)));
  const or = chain(and, ['or'], (op, l, r) => bin(op, asTest(l), asTest(r)));

  const tree = or();
  if (i !== toks.length) no();
  return { tree: settle(tree), asTest, asValue };
}

const flat = (x, op) => (x.k === 'bin' && x.op === op ? [...flat(x.l, op), ...flat(x.r, op)] : [x]);
/** The fields that `test` finds blank ('=') or answered ('!='). */
const blanks = (test, op, joiner) => flat(test, joiner).filter((x) => x.k === 'bin' && x.op === op && x.l.k === 'ref' && isBlank(x.r)).map((x) => x.l.name);

/** `[a] = [b]` spelled out for two blank fields, unless one is known to have an answer. */
function settle(x, known = []) {
  if (x.k === 'neg') return { ...x, e: settle(x.e, known) };
  if (x.k === 'box') return x;
  if (x.k === 'call') return x.name === 'if' && x.args[1] === EMPTY ? { ...x, args: [settle(x.args[0], known), EMPTY, settle(x.args[2], [...known, ...blanks(x.args[0], '=', 'or')])] } : { ...x, args: x.args.map((a) => (a === EMPTY ? a : settle(a, known))) };
  if (x.k !== 'bin') return x;
  const sure = x.op === 'and' ? [...known, ...blanks(x, '!=', 'and')] : known;
  const { twoFields, ...y } = { ...x, l: settle(x.l, sure), r: x.r === EMPTY ? EMPTY : settle(x.r, sure) };
  if (!twoFields || known.includes(x.l.name) || known.includes(x.r.name)) return y;
  const [l, r] = [bin(x.op, x.l, EMPTY), bin(x.op, x.r, EMPTY)];
  return x.op === '=' ? bin('or', y, bin('and', l, r)) : bin('and', y, bin('or', l, r));
}

const NUMERIC_ARGS = new Set(['sum-of', 'min-of', 'max-of', 'mean-of', 'roundup', 'rounddown', 'log-of']);
// a choice counts as the number its code is
const counted = (x, typeOf) => {
  if (x.k === 'bin') return { ...x, l: counted(x.l, typeOf), r: counted(x.r, typeOf) };
  if (x.k === 'neg') return { ...x, e: counted(x.e, typeOf) };
  if (x.k !== 'call') return x;
  const args = x.args.map((a) => counted(a, typeOf));
  return { ...x, args: NUMERIC_ARGS.has(x.name) ? args.map((a) => (a.k === 'ref' && !NUMBER_TYPES.has(typeOf(a.name)?.type) ? (DATE_TYPES.includes(typeOf(a.name)?.type) ? no() : call('number', a)) : a)) : args };
};

const written = (tree, typeOf, more) => toFhirPath(counted(tree, typeOf), { typeOf, functions: FUNCTIONS, ...more });

/** Branching logic → FHIRPath, or null. */
export function conditionToFhirPath(text, typeOf) {
  try { const { tree, asTest } = parseLogic(text, typeOf); return written(asTest(tree), typeOf); } catch { return null; }
}

/** The formula of a calc field or of @CALCTEXT → FHIRPath, or null. */
function formulaToFhirPath(text, typeOf) {
  try { const { tree, asValue } = parseLogic(text, typeOf); return written(asValue(tree), typeOf); } catch { return null; }
}

// 1 / 0 (or nothing) at the end of every branch → true / false; null when it holds anything else
function yesNoOf(x) {
  if (x === EMPTY || x.name === 'nothing') return x;
  if (x.k === 'num' && (x.v === '1' || x.v === '0')) return call(x.v === '1' ? 'true' : 'false');
  if (x.k !== 'call' || x.name !== 'if') return null;
  const [a, b] = x.args.slice(1).map(yesNoOf);
  return a && b && { ...x, args: [x.args[0], a, b] };
}

const WHOLE_CALLS = new Set(['string-length', 'yes-no-number', 'year', 'month', 'day', 'nothing']);
const isWhole = (x, typeOf) => x === EMPTY || (x.k === 'num' && !x.v.includes('.')) || (x.k === 'neg' && isWhole(x.e, typeOf)) || (x.k === 'ref' && typeOf(x.name)?.type === 'integer')
  || (x.k === 'bin' && ((x.op !== 'div' && isWhole(x.l, typeOf) && isWhole(x.r, typeOf)) || (x.op === '-' && !!x.between)))
  || (x.k === 'call' && (WHOLE_CALLS.has(x.name) || (/^round/.test(x.name) && number(x.args[1]) === 0) || (['sum-of', 'min-of', 'max-of', 'abs'].includes(x.name) && x.args.every((a) => isWhole(a, typeOf))) || (x.name === 'if' && x.args.slice(1).every((a) => isWhole(a, typeOf)))));

/** Is the result of a formula always of this type: a whole number, or 1 / 0 for a yes/no? */
export function holdsType(text, type, typeOf) {
  try {
    const { tree, asValue } = parseLogic(text, typeOf);
    return type === 'boolean' ? !!yesNoOf(asValue(tree)) : type === 'integer' && isWhole(asValue(tree), typeOf);
  } catch { return false; }
}

/** Does a condition always hold or not, given the fields that are answered and the divisors that are not 0? */
function decided(x, known, divisors) {
  if (x.k === 'ref') return known.includes(x.name);
  if (x.k === 'neg') return decided(x.e, known, divisors);
  if (x.k === 'call') return x.name === 'selected' || x.args.every((a) => decided(a, known, divisors));
  if (x.k !== 'bin') return true;
  if ((x.op === '=' || x.op === '!=') && isBlank(x.r)) return true;
  return decided(x.l, known, divisors) && decided(x.r, known, divisors) && (x.op !== 'div' || !!number(x.r) || divisors.some((d) => same(d, x.r)));
}

// `if(c, true, false)` of a decided condition: written 'yes' / 'no', it is read as the condition c itself
function asWords(x, known = [], divisors = []) {
  if (x.args[1] === EMPTY) {
    const zeroes = flat(x.args[0], 'or').filter((t) => t.k === 'bin' && t.op === '=' && number(t.r) === 0).map((t) => t.l);
    return { ...x, args: [x.args[0], EMPTY, x.args[2].name === 'if' ? asWords(x.args[2], blanks(x.args[0], '=', 'or'), zeroes) : x.args[2]] };
  }
  return x.args[1].name === 'true' && x.args[2].name === 'false' && decided(x.args[0], known, divisors) ? call('if', x.args[0], str('yes'), str('no')) : x;
}

function yesNoToFhirPath(text, typeOf) {
  try { const { tree, asValue } = parseLogic(text, typeOf); return written(asWords(yesNoOf(asValue(tree))), typeOf, { yesNo: true }); } catch { return null; }
}

/** The arguments of @CALCDATE(source, n, 'd') → FHIRPath, or null; other units are averages in REDCap, not calendar months. */
function dateToFhirPath(text, typeOf) {
  try {
    const m = /^([^]*),\s*(-?\d+)\s*,\s*(['"])d\3\s*$/.exec(text);
    const { tree } = parseLogic(m[1], typeOf);
    const source = tree.k === 'str' && tree.v === 'today' ? call('today') : typeOf(tree.name)?.type === 'date' ? tree : no();
    return written(Number(m[2]) ? bin('+', source, num(m[2])) : source, typeOf);
  } catch { return null; }
}

// the text transpiler of earlier versions: still reads a field that the dictionary does not have
const kindOf = (typeOf) => (name) => { const type = typeOf(name)?.type; return type === 'choice' || type === 'boolean' ? type : undefined; };
const transpiled = (text, typeOf) => (canTranspile(text) ? transpileCalc(text, kindOf(typeOf)) : null);
const hasUnknownField = (text, typeOf) => !/\]\s*\[/.test(text) && [...text.matchAll(/\[(\w+)[^\]]*\]/g)].some((m) => !typeOf(m[1])); // not a field of another event

/** A formula → FHIRPath, or null. tag: the action tag it was written in, if any; type: 'boolean' for a yes/no result. */
export const formulaOf = (text, tag, typeOf, type) => (type === 'boolean' ? yesNoToFhirPath(text, typeOf) : tag === 'CALCDATE' ? dateToFhirPath(text, typeOf) : formulaToFhirPath(text, typeOf) ?? (tag || !hasUnknownField(text, typeOf) ? null : transpiled(text, typeOf)));

/** Everything this and earlier versions made of a formula: a stored questionnaire still holds it. */
export const formulasOf = (text, tag, typeOf, type) => [formulaOf(text, tag, typeOf, type), formulaOf(text, tag, typeOf), ...(tag ? [] : [transpileCalc(text), transpiled(text, typeOf), legacyTranspileCalc(text)])].filter(Boolean);
