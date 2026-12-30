// ── FHIRPath formula → the XLSForm expression object of expr.js → XLSForm text ──
// The import reads the text back with parseExpr + toFhirPath, so both directions share one object.
// formulaFromFhirPath(expression, fp, ctx) → text | null. ctx: { typeOf, repeatChain, variables: Map(name → type), own: the computed question }
import { questionOf } from './relevant.js';
import { refusesRepeat, isBoolean } from './expr.js';
import { ref, str, num, bin, call, EMPTY, VALUE, CODED, bare, kids, nameOf, functionOf, step, literal, no } from './formula-ast.js';
import { FOLDS, YES, answersOf, answersAmong, questionsOf, scoredAnswers, narrow, weights, oneNumberOf } from './collections.js';
import { shiftMonths, shiftDays } from './calendar.js';
import { LOWER, UPPER } from './case-map.js';
import { total, needs, isTrue, guarded, yesNoValue } from './truth.js';
import { FHIR } from '../../urls/fhir.js';

const OPS = { '+': '+', '-': '-', '*': '*', '/': 'div', mod: 'mod', '=': '=', '!=': '!=', '<': '<', '>': '>', '<=': '<=', '>=': '>=', and: 'and', or: 'or' };

/** `$this.item.where(linkId='x').answer` inside `answer.select(…)` → 'x' */
function underThis(node, ctx) {
  if (!ctx.self) return null;
  const answer = step(node);
  const where = answer?.name === 'answer' && !answer.args ? step(answer.base) : null;
  const item = where?.name === 'where' ? step(where.base) : null;
  return item?.name === 'item' && bare(item.base)?.type === 'ThisInvocation' && literal(kids(bare(where.args[0]))[1]) !== undefined
    ? literal(kids(bare(where.args[0]))[1]) : null;
}

/** The list a node stands for (see collections.js), or null when it is one value. */
function listOf(node, ctx) {
  const n = bare(node);
  if (n?.type === 'UnionExpression') return null;
  const s = step(n);
  if (!s) return null;
  if (s.name === 'answer') {
    const questions = questionsOf(s.base, ctx);
    return questions && answersAmong(questions);
  }
  const own = s.name === 'valueCoding' || s.name === 'code' ? multiAnswers(n, ctx) : null;
  if (own) return own;
  const scored = s.name === 'weight' || s.name === 'ordinal';
  const list = (scored ? scoredAnswers(s.base, ctx) : null) ?? listOf(s.base, ctx) ?? (s.name === 'extension' || s.name === 'where' || scored ? multiAnswers(s.base, ctx, true) : null);
  if (!list) return null;
  if (s.name === 'code' && list.some((e) => !e.coded)) no(); // a typed answer has no code
  // a code is text, whatever its question holds
  if (!s.args && s.name === 'code') return list.map((e) => (e.value.k === 'ref' ? { ...e, value: { ...e.value, textual: true } } : e));
  if (!s.args) return s.name === 'extension' || VALUE.test(s.name) ? list : no();
  if (s.name === 'extension') return literal(s.args[0]) === FHIR.ordinalValue ? weights(list) : no();
  if (s.name === 'where') { const test = bare(s.args[0]); return nameOf(kids(test)[0]) === 'url' && literal(kids(test)[1]) === FHIR.ordinalValue ? weights(list) : no(); }
  if (scored && !s.args.length) return weights(list);
  return narrow(list, s); // any other function folds the list: see fn()
}

/** `answer.valueCoding(.code)` of a multi-select (with `any`, of a single choice too). */
function multiAnswers(node, ctx, anyChoice = false) {
  const answer = answerOf(node, ctx);
  if (!answer || !answer.q) return null;
  const q = ctx.questions().find((x) => x.linkId === answer.id);
  if (refusesRepeat(answer.q, ctx)) no();
  return q?.options?.length && (q.repeats || anyChoice) ? answersOf(q) : null;
}

/** An answer of one question, under .first() / .value* / .code → its type entry, else null. */
function answerOf(node, ctx) {
  let n = bare(node);
  let coded = false;
  while (n?.type === 'InvocationExpression') {
    const id = underThis(n, ctx) ?? questionOf(n, ctx);
    if (id !== null) return { id, coded, q: ctx.typeOf(id) };
    const [base, inv] = kids(n);
    if (ctx.self && bare(base)?.type === 'ThisInvocation' && VALUE.test(nameOf(inv))) return { id: ctx.self, coded, q: ctx.typeOf(ctx.self) };
    if (inv.type === 'MemberInvocation') {
      const member = nameOf(inv);
      if (member === 'code') coded = true;
      else if (!VALUE.test(member)) return null;
    } else {
      const f = functionOf(inv);
      const union = f.name === 'select' && f.args.length === 1 ? bare(f.args[0]) : null;
      const numbers = union?.type === 'UnionExpression' && kids(union).every((k) => VALUE.test(nameOf(k) || ''));
      if (!(f.name === 'first' && !f.args.length) && !numbers) return null;
    }
    n = bare(base);
  }
  return null;
}

function read(node, ctx) {
  const n = bare(node);
  if (n?.type === 'ThisInvocation') return ctx.thisValue ?? no();
  const list = listOf(n, ctx);
  if (list) {
    if (list.length === 1) return list[0].when === YES ? list[0].value : call('if', list[0].when, list[0].value, EMPTY);
    return list.length && oneNumberOf(list) ? FOLDS.sum(list) : no(); // the weight of the one chosen option
  }
  const answer = answerOf(n, ctx);
  if (answer) {
    if (!answer.q || refusesRepeat(answer.q, ctx) || answer.q.repeats || answer.id === ctx.own) no();
    if (answer.coded && !CODED.has(answer.q.type)) no(); // a typed answer has no code
    return answer.coded ? { ...ref(answer.id), textual: true } : ref(answer.id); // a code is text
  }
  const two = () => kids(n).map((c) => read(c, ctx));
  switch (n?.type) {
    case 'NumberLiteral': return num(n.text);
    case 'StringLiteral': return str(n.text.slice(1, -1).replace(/\\(.)/g, '$1'));
    case 'BooleanLiteral': return call(n.text);
    case 'NullLiteral': return EMPTY;
    case 'DateLiteral': return /^@\d{4}-\d{2}-\d{2}$/.test(n.text) ? call('date', str(n.text.slice(1))) : no();
    case 'PolarityExpression': return n.text === '-' ? { k: 'neg', e: read(kids(n)[0], ctx) } : read(kids(n)[0], ctx);
    case 'AdditiveExpression': {
      const shifted = shiftMonths(n, (x) => read(x, ctx)) ?? shiftDays(n, (x) => read(x, ctx), (x) => isDate(x, ctx));
      if (shifted) return shifted;
      const [l, r] = two();
      if (n.text === '&') return call('concat', l, r);
      // XPath `+` adds numbers only; unlike `&`, FHIRPath gives nothing when a side is missing
      if (n.text === '+' && (textual(l, ctx) || textual(r, ctx))) return { ...call('concat', l, r), strict: true };
      return bin(OPS[n.text], l, r); }
    case 'MultiplicativeExpression': case 'InequalityExpression': case 'EqualityExpression': case 'AndExpression': case 'OrExpression': {
      if (!OPS[n.text]) no();
      let [l, r] = two();
      [l, r] = [yesNo(l, r, ctx), yesNo(r, l, ctx)];
      if (n.text === 'and' || n.text === 'or') return bin(OPS[n.text], truth(l, ctx), truth(r, ctx));
      return bin(OPS[n.text], l, r);
    }
    case 'MembershipExpression': {
      const [item, list] = kids(n);
      const many = answerOf(list, ctx);
      if (n.text !== 'in' || !many?.coded || refusesRepeat(many.q, ctx)) no();
      return total(many.q.repeats ? call('selected', ref(many.id), read(item, ctx)) : bin('=', ref(many.id), read(item, ctx)));
    }
    case 'ExternalConstant': case 'Identifier': return variable(nameOf(n) ?? n.text, ctx);
    case 'FunctionInvocation': return fn(null, functionOf(n), ctx);
    case 'InvocationExpression': {
      const [base, inv] = kids(n);
      if (inv.type === 'MemberInvocation') return VALUE.test(nameOf(inv)) ? read(base, ctx) : no();
      return fn(base, functionOf(inv), ctx);
    }
    default: return no();
  }
}

const variable = (name, ctx) => (ctx.variables?.has(name) ? ref(name) : no());

const typeOfRef = (a, ctx) => (a.k === 'ref' ? ctx.variables?.get(a.name) ?? ctx.typeOf(a.name)?.type : null);
// XLSForm keeps a yes/no answer as 'yes' / 'no'
const yesNo = (a, other, ctx) => (a.k === 'call' && (a.name === 'true' || a.name === 'false') && typeOfRef(other, ctx) === 'boolean' ? str(a.name === 'true' ? 'yes' : 'no') : a);
const truth = (a, ctx) => (typeOfRef(a, ctx) === 'boolean' ? bin('=', a, str('yes')) : a);

const isDate = (x, ctx) => typeOfRef(x, ctx) === 'date' || (x.k === 'call' && (x.name === 'today' || x.name === 'date' || (x.name === 'if' && x.args.slice(1).some((a) => a !== EMPTY && isDate(a, ctx)))));
const NUMBERS = new Set(['integer', 'decimal']);
// `.aggregate($this + $total, 0)`: a sum that is 0 for nothing
const isSum = (args) => {
  const plus = bare(args[0]);
  return args.length === 2 && literal(args[1]) === 0 && plus?.type === 'AdditiveExpression' && plus.text === '+'
    && kids(plus).map((k) => bare(k)?.type).sort().join() === 'ThisInvocation,TotalInvocation';
};

const TEXTUAL = new Set(['string', 'text', 'url']);
// a choice adds up where its options hold numbers
const textRef = (a, ctx) => { const type = typeOfRef(a, ctx); return CODED.has(type) ? !!ctx.typeOf(a.name)?.textOptions : TEXTUAL.has(type); };
const textual = (x, ctx) => x.k === 'str' || !!x.textual || textRef(x, ctx) || (x.k === 'call' && (['concat', 'substr', 'string', 'translate'].includes(x.name) || (x.name === 'if' && x.args.slice(1).some((a) => a !== EMPTY && textual(a, ctx)))));
// XPath int() cuts a fraction off; FHIRPath toInteger() of one is empty
const whole = (x, ctx) => typeOfRef(x, ctx) === 'integer' || (x.k === 'call' && x.name === 'substr') || (x.k === 'num' && !x.v.includes('.')) || (x.k === 'neg' && whole(x.e, ctx))
  || (x.k === 'bin' && x.op !== 'div' && whole(x.l, ctx) && whole(x.r, ctx));
const toInteger = (x, ctx) => (whole(x, ctx) ? call('int', x) : call('if', bin('=', call('int', x), x), call('int', x), EMPTY));

/** `(list | literal).first()`: the first of the list, else the literal. */
function firstOr(node, ctx) {
  const n = bare(node);
  if (n?.type !== 'UnionExpression') return null;
  const [a, b] = kids(n);
  const list = listOf(a, ctx);
  const other = literal(b);
  if (!list || typeof other !== 'number') return null;
  return list.reduceRight((rest, e) => call('if', e.when, e.value, rest), num(other));
}

function fn(base, { name, args }, ctx) {
  const rest = () => args.map((a) => read(a, ctx));
  if (base) {
    if (name === 'first' && !args.length) { const x = firstOr(base, ctx); if (x) return x; }
    const questions = questionsOf(base, ctx);
    if (questions && (name === 'count' || name === 'exists' || name === 'empty')) return FOLDS[name](questions.map((e) => ({ when: e.when, value: EMPTY })));
    const list = listOf(base, ctx);
    if (list && name === 'aggregate') {
      if (!isSum(args) || !list.every((e) => e.value.k === 'num' || e.value.k === 'neg' || NUMBERS.has(typeOfRef(e.value, ctx)))) no();
      return FOLDS.added(list);
    }
    if (list && name === 'join') return FOLDS.join(list, args.length ? literal(args[0]) : '');
    if (list && ['count', 'sum', 'exists', 'empty'].includes(name) && !args.length) return FOLDS[name](list);
    if (list && ['exclude', 'intersect', 'distinct'].includes(name)) no(); // a list of several values is no answer
  }
  if (!base) {
    if (name === 'iif' && (args.length === 2 || args.length === 3)) {
      const [c, a, b] = rest();
      return call('if', isTrue(truth(c, ctx)), truth(a, ctx), b ? truth(b, ctx) : EMPTY);
    }
    if ((name === 'today' || name === 'now') && !args.length) return call(name);
    return no();
  }
  const answer = answerOf(base, ctx);
  const adds = name === 'aggregate' && isSum(args);
  if (answer && name !== 'sum' && !adds && (refusesRepeat(answer.q, ctx) || answer.id === ctx.own)) no();
  if (answer && adds) {
    if (answer.id === ctx.own || answer.q?.repeats || !NUMBERS.has(answer.q?.type)) no();
    return total(answer.q.inRepeat ? call('sum', ref(answer.id)) : call('if', bin('=', ref(answer.id), EMPTY), num(0), ref(answer.id)));
  }
  if (answer && answer.q?.repeats && name === 'count' && !args.length) return total(call('count-selected', ref(answer.id)));
  if (answer && name === 'exists' && !args.length) return total(bin('!=', ref(answer.id), EMPTY));
  if (answer && name === 'empty' && !args.length) return total(bin('=', ref(answer.id), EMPTY));
  if (answer && name === 'sum' && !args.length) return answer.q?.inRepeat ? call('sum', ref(answer.id)) : ref(answer.id);
  if (name === 'first' && !args.length) return read(base, ctx);
  if (name === 'select' && args.length === 1 && answer && !answer.q?.repeats) return read(args[0], { ...ctx, self: answer.id });
  const x = read(base, ctx);
  if (name === 'where' && args.length === 1) { // `(a - b).where($this >= 0)`: the value, when it passes
    const test = isTrue(truth(read(args[0], { ...ctx, thisValue: x }), ctx));
    return call('if', test, x, EMPTY);
  }
  if (name === 'substring' && (args.length === 1 || args.length === 2)) {
    const [from, length] = args.map(literal);
    return Number.isInteger(from) && (length === undefined || Number.isInteger(length)) ? call('substr', x, num(from), ...(length === undefined ? [] : [num(from + length)])) : no();
  }
  if ((name === 'upper' || name === 'lower') && !args.length) {
    if (!textual(x, ctx)) no();
    const [from, to] = name === 'upper' ? [LOWER, UPPER] : [UPPER, LOWER];
    return { ...call('translate', x, str(from), str(to)), strict: true };
  }
  if (name === 'not' && !args.length) return call('not', truth(x, ctx));
  if ((name === 'exists' || name === 'empty') && !args.length) {
    const there = needs(x).reduce((l, r) => (l ? bin('and', l, r) : r), null) ?? call('true');
    return total(name === 'exists' ? there : call('not', there));
  }
  if (name === 'round' && args.length <= 1) return call('round', x, ...(args.length ? rest() : [num(0)]));
  if (name === 'power' && args.length === 1) return call('pow', x, ...rest());
  if (name === 'toString' && !args.length) return call('string', x);
  if (name === 'toInteger' && !args.length) return toInteger(x, ctx);
  if (name === 'length' && !args.length) return call('string-length', x);
  if (name === 'startsWith' && args.length === 1) return call('starts-with', x, ...rest());
  if (name === 'contains' && args.length === 1) return call('contains', x, ...rest());
  return no();
}

const LEVEL = { or: 1, and: 2, '=': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, div: 6, mod: 6 };
const quote = (v) => (!v.includes("'") ? `'${v}'` : !v.includes('"') ? `"${v}"` : no());

export function printExpr(a, outer = 0, right = false) {
  switch (a.k) {
    case 'ref': return `\${${a.name}}`;
    case 'str': return quote(a.v);
    case 'num': return a.v;
    case 'neg': return `-${printExpr(a.e, 7)}`;
    case 'call': return `${a.name}(${a.args.map((x) => printExpr(x)).join(', ')})`;
    default: {
      const level = LEVEL[a.op];
      const text = `${printExpr(a.l, level)} ${a.op} ${printExpr(a.r, level, true)}`;
      return level < outer || (level === outer && right) ? `(${text})` : text;
    }
  }
}

/** A boolean result: a comparison or test, or a choice between such. */
const logical = (x) => isBoolean(x) || (x.k === 'call' && x.name === 'if' && x.args.slice(1).every((v) => v === EMPTY || logical(v)) && x.args.slice(1).some((v) => v !== EMPTY));

const MAX_CELL = 32000; // a spreadsheet cell holds no more

/** ctx.condition: the text is a `relevant` or a constraint, which only asks whether the FHIRPath is true.
 *  A calculated condition is written as 'yes' / 'no', the way the form keeps a yes/no answer; ctx.result.boolean says so. */
export function formulaFromFhirPath(expression, fp, ctx) {
  if (!fp || typeof expression !== 'string') return null;
  try {
    const whole = read(fp.parse(expression.replace(/^\s*item\./, '%resource.item.')), ctx); // a form variable may start at the response
    const condition = !!ctx.condition;
    const boolean = !condition && logical(whole);
    const text = printExpr(condition ? isTrue(truth(whole, ctx)) : boolean ? yesNoValue(whole) : guarded(whole));
    if (text.length > MAX_CELL) return null;
    if (!condition && ctx.result) Object.assign(ctx.result, { boolean, textual: textual(whole, ctx) });
    return text;
  } catch { return null; }
}
