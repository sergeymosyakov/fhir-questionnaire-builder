// ── FHIRPath formula → the XLSForm expression object of expr.js → XLSForm text ──
// The import reads the text back with parseExpr + toFhirPath, so both directions share one object.
// formulaFromFhirPath(expression, fp, ctx) → text | null. ctx: { typeOf, repeatChain, variables: Map(name → type) }
import { questionOf } from './relevant.js';
import { refusesRepeat, isBoolean } from './expr.js';
import { ref, str, num, bin, call, EMPTY, bare, kids, nameOf, functionOf, step, literal, no } from './formula-ast.js';
import { FOLDS, YES, answersOf, answersAmong, questionsOf, scoredAnswers, narrow, weights } from './collections.js';
import { shiftMonths } from './calendar.js';
import { FHIR } from '../../urls/fhir.js';

const OPS = { '+': '+', '-': '-', '*': '*', '/': 'div', mod: 'mod', '=': '=', '!=': '!=', '<': '<', '>': '>', '<=': '<=', '>=': '>=', and: 'and', or: 'or' };
const VALUE = /^value([A-Z]\w*)?$/;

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
  if (!s.args) return s.name === 'code' || s.name === 'extension' || VALUE.test(s.name) ? list : no();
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
  if (list) return list.length === 1 ? (list[0].when === YES ? list[0].value : call('if', list[0].when, list[0].value, EMPTY)) : no();
  const answer = answerOf(n, ctx);
  if (answer) {
    if (!answer.q || refusesRepeat(answer.q, ctx) || answer.q.repeats) no();
    return ref(answer.id);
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
      const shifted = shiftMonths(n, (x) => read(x, ctx));
      if (shifted) return shifted;
      const [l, r] = two(); return n.text === '&' ? call('concat', l, r) : bin(OPS[n.text], l, r); }
    case 'MultiplicativeExpression': case 'InequalityExpression': case 'EqualityExpression': case 'AndExpression': case 'OrExpression': {
      if (!OPS[n.text]) no();
      let [l, r] = two();
      [l, r] = [yesNo(l, r, ctx), yesNo(r, l, ctx)];
      if (n.text === 'and' || n.text === 'or') return bin(OPS[n.text], truth(l, ctx), truth(r, ctx));
      const made = bin(OPS[n.text], l, r);
      // a condition has no guard around it: a comparison with a sum of nothing is not true
      return ctx.condition && PASSES.has(made.op) ? [l, r].reduce((e, side) => (side.present ? bin('and', side.present, e) : e), made) : made;
    }
    case 'MembershipExpression': {
      const [item, list] = kids(n);
      const many = answerOf(list, ctx);
      if (n.text !== 'in' || !many?.coded || refusesRepeat(many.q, ctx)) no();
      return many.q.repeats ? call('selected', ref(many.id), read(item, ctx)) : bin('=', ref(many.id), read(item, ctx));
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
    if (list && name === 'join') return FOLDS.join(list, args.length ? literal(args[0]) : '');
    if (list && ['count', 'sum', 'exists', 'empty'].includes(name) && !args.length) return FOLDS[name](list);
    if (list && ['exclude', 'intersect', 'distinct'].includes(name)) no(); // a list of several values is no answer
  }
  if (!base) {
    if (name === 'iif' && (args.length === 2 || args.length === 3)) {
      const [c, a, b] = rest();
      return call('if', truth(c, ctx), a, b ?? EMPTY);
    }
    if ((name === 'today' || name === 'now') && !args.length) return call(name);
    return no();
  }
  const answer = answerOf(base, ctx);
  if (answer && answer.q?.repeats && name === 'count' && !args.length) return call('count-selected', ref(answer.id));
  if (answer && name === 'exists' && !args.length) return bin('!=', ref(answer.id), EMPTY);
  if (answer && name === 'empty' && !args.length) return bin('=', ref(answer.id), EMPTY);
  if (answer && name === 'sum' && !args.length) return answer.q?.inRepeat ? call('sum', ref(answer.id)) : ref(answer.id);
  if (name === 'first' && !args.length) return read(base, ctx);
  if (name === 'select' && args.length === 1 && answer && !answer.q?.repeats) return read(args[0], { ...ctx, self: answer.id });
  const x = read(base, ctx);
  if (name === 'where' && args.length === 1) { // `(a - b).where($this >= 0)`: the value, when it passes
    const test = truth(read(args[0], { ...ctx, thisValue: x }), ctx);
    return call('if', test, x, EMPTY);
  }
  if (name === 'substring' && (args.length === 1 || args.length === 2)) {
    const [from, length] = args.map(literal);
    return Number.isInteger(from) && (length === undefined || Number.isInteger(length)) ? call('substr', x, num(from), ...(length === undefined ? [] : [num(from + length)])) : no();
  }
  if (name === 'not' && !args.length) return call('not', truth(x, ctx));
  if (name === 'exists' && !args.length) return bin('!=', x, EMPTY);
  if (name === 'round' && args.length <= 1) return call('round', x, ...(args.length ? rest() : [num(0)]));
  if (name === 'power' && args.length === 1) return call('pow', x, ...rest());
  if (name === 'toString' && !args.length) return call('string', x);
  if (name === 'toInteger' && !args.length) return call('int', x);
  if (name === 'length' && !args.length) return call('string-length', x);
  if (name === 'startsWith' && args.length === 1) return call('starts-with', x, ...rest());
  if (name === 'contains' && args.length === 1) return call('contains', x, ...rest());
  return no();
}

// FHIRPath carries an empty value through arithmetic and comparisons; XPath would make it NaN or false
const PASSES = new Set(['+', '-', '*', 'div', 'mod', '<', '>', '<=', '>=', '=', '!=']);
const THROUGH = new Set(['round', 'pow', 'int', 'string', 'substr']);
function guarded(a) {
  if (a.k === 'call' && a.name === 'if') {
    // a yes/no result: an empty comparison is neither yes nor no
    if (a.args[1].v === 'yes' && a.args[2].v === 'no') return guardedBy(a.args[0], a);
    return call('if', a.args[0], guarded(a.args[1]), guarded(a.args[2]));
  }
  return guardedBy(a, a);
}

/** `body`, or nothing when a value `test` reads is missing or it divides by zero. */
function guardedBy(test, body) {
  const refs = new Set();
  const divisors = [];
  const sums = [];
  const walk = (x) => {
    if (x.present) sums.push(x.present);
    else if (x.k === 'ref') refs.add(x.name);
    else if (x.k === 'neg') walk(x.e);
    else if (x.k === 'call' && THROUGH.has(x.name)) x.args.forEach(walk);
    else if (x.k === 'bin' && PASSES.has(x.op) && !(x.r.k === 'str' && x.r.v === '')) {
      walk(x.l); walk(x.r);
      if ((x.op === 'div' || x.op === 'mod') && !(x.r.k === 'num' && Number(x.r.v) !== 0)) divisors.push(x.r);
    }
  };
  walk(test);
  const tests = [...[...refs].map((r) => bin('=', ref(r), EMPTY)), ...sums.map((present) => call('not', present)), ...divisors.map((d) => bin('=', d, num(0)))];
  return tests.length ? call('if', tests.reduce((l, r) => bin('or', l, r)), EMPTY, body) : body;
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

/** ctx.condition: the text is a `relevant`, where an empty value already reads as "not true".
 *  A calculated condition is written as 'yes' / 'no', the way the form keeps a yes/no answer; ctx.result.boolean says so. */
export function formulaFromFhirPath(expression, fp, ctx) {
  if (!fp || typeof expression !== 'string') return null;
  try {
    const whole = read(fp.parse(expression.replace(/^\s*item\./, '%resource.item.')), ctx); // a form variable may start at the response
    if (ctx.condition) return printExpr(truth(whole, ctx));
    const yesNo = isBoolean(whole);
    if (ctx.result) ctx.result.boolean = yesNo;
    return printExpr(guarded(yesNo ? call('if', whole, str('yes'), str('no')) : whole));
  } catch { return null; }
}
