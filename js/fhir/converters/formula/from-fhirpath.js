// ── FHIRPath → the expression tree: { k: 'ref' | 'str' | 'num' | 'neg' | 'call' | 'bin', … } ──
// The function names of the tree are those of XPath; parse-xpath.js reads the same tree back from text.
// ctx: { typeOf, repeatChain, variables: Map(name → type), questions(), own: the computed question,
//        definitions?: Map(name → FHIRPath) of variables to be spelled out in place, blankCompares?: a comparison with a missing value may hold (see leaks() in truth.js),
//        odk?: times are kept as numbers and entries of a repeat can be counted (see clock.js), more?(node, read): the tree of what only one format has a function for, or null }
import { questionOf, entryQuestionOf, groupOf, refusesRepeat } from './questions.js';
import { isBoolean } from './to-fhirpath.js';
import { ref, str, num, bin, call, EMPTY, VALUE, CODED, NUMBER_TYPES, bare, kids, nameOf, functionOf, step, literal, unquote, no } from './ast.js';
import { FOLDS, YES, answerWhere, wholeAnswer, answersOf, answersAmong, questionsOf, scoredAnswers, narrow, weights, oneNumberOf } from './collections.js';
import { shiftMonths, shiftDays, daysBetween } from './calendar.js';
import { secondsOf } from './clock.js';
import { TO_UPPER, TO_LOWER } from './case-map.js';
import { quotedId } from './text.js';
import { total, needs, isTrue, guarded } from './truth.js';
import { FHIR } from '../../urls/fhir.js';

const MATH = { abs: 'abs', sqrt: 'sqrt', ceiling: 'ceiling', floor: 'floor', truncate: 'int', exp: 'exp', ln: 'log' };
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

/** The set in `where($this in ('a' | 'b'))`, else null. */
function membersOf(node) {
  const test = bare(node);
  return test?.type === 'MembershipExpression' && test.text === 'in' && bare(kids(test)[0])?.type === 'ThisInvocation' ? kids(test)[1] : null;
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
  const all = (scored ? scoredAnswers(s.base, ctx) : null) ?? listOf(s.base, ctx) ?? (s.name === 'extension' || s.name === 'where' || scored ? multiAnswers(s.base, ctx, true) : null);
  if (!all) return null;
  const list = s.name === 'valueCoding' || s.name === 'code' ? all.filter((e) => !e.free) : all;
  if (s.name === 'code' && list.some((e) => !e.coded)) no(); // a typed answer has no code
  // a code is text, whatever its question holds
  if (!s.args && s.name === 'code') return list.map((e) => (e.value.k === 'ref' ? { ...e, value: { ...e.value, textual: true } } : e));
  if (!s.args) return s.name === 'extension' || VALUE.test(s.name) ? list : no();
  if (s.name === 'extension') return literal(s.args[0]) === FHIR.ordinalValue ? weights(list) : no();
  const kept = s.name === 'where' ? membersOf(s.args[0]) : null;
  if (kept) return narrow(list, { name: 'intersect', args: [kept] });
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
  return q?.options?.length && (q.repeats || anyChoice) ? answersOf(q).filter((e) => !e.free) : null;
}

/** An answer of one question, under .first() / .value* / .code → its type entry, else null. `single`: it went through .first(). */
function answerOf(node, ctx) {
  let n = bare(node);
  let last; // the member read last
  let ofUnit = false;
  let ofReference = false;
  let coded = false;
  let single = false;
  let steps = 0; // of the value: the number of a quantity is two, `.value.value`
  while (n?.type === 'InvocationExpression') {
    const inEntry = ctx.entry ? entryQuestionOf(n, ctx) : null;
    const id = inEntry ?? underThis(n, ctx) ?? questionOf(n, ctx);
    if (id !== null) {
      const known = ctx.typeOf(id);
      const q = inEntry === null ? known : { ...known, inRepeat: false };
      const part = q?.parts?.[last];
      if (!part && (ofUnit || (ofReference && !q?.reference))) return null;
      return part ? { id: part, coded: false, single, steps: 1, q: ctx.typeOf(part), part: true } : { id, coded, single, steps, q, ofReference };
    }
    const [base, inv] = kids(n);
    if (ctx.self && bare(base)?.type === 'ThisInvocation' && VALUE.test(nameOf(inv))) return ofUnit ? null : { id: ctx.self, coded, single, steps: steps + 1, q: ctx.typeOf(ctx.self) };
    if (inv.type === 'MemberInvocation') {
      const member = nameOf(inv);
      last ??= member;
      if (member === 'code') coded = true;
      else if (member === 'unit') ofUnit = true;
      else if (member === 'reference') ofReference = true;
      else if (!VALUE.test(member)) return null;
      else steps += 1;
    } else {
      const f = functionOf(inv);
      const union = f.name === 'select' && f.args.length === 1 ? bare(f.args[0]) : null;
      const numbers = union?.type === 'UnionExpression' && kids(union).every((k) => VALUE.test(nameOf(k) || ''));
      if (!(f.name === 'first' && !f.args.length) && !numbers) return null;
      single ||= f.name === 'first';
    }
    n = bare(base);
  }
  return null;
}

/** The field a format keeps a part of an answer in (types with `parts`: the unit of a quantity, the free answer of a choice), or null. */
const partOf = (node, ctx) => { const a = answerOf(node, ctx); return a?.part && a.id !== ctx.own && !refusesRepeat(a.q, ctx) ? ref(a.id) : null; };

function read(node, ctx) {
  const n = bare(node);
  if (n?.type === 'ThisInvocation') return ctx.thisValue ?? no();
  const part = partOf(n, ctx);
  if (part) return part;
  const more = ctx.more?.(n, (x) => read(x, ctx));
  if (more) return more;
  const asked = ctx.odk ? step(n) : null;
  const among = asked?.args?.length === 0 && ['count', 'exists', 'empty'].includes(asked.name) ? ofSome(asked.base, asked.name, ctx) : null;
  if (among) return among;
  const list = listOf(n, ctx);
  if (list) {
    if (list.length === 1) return list[0].when === YES ? list[0].value : call('if', list[0].when, list[0].value, EMPTY);
    return list.length && oneNumberOf(list) ? FOLDS.sum(list) : no(); // the weight of the one chosen option
  }
  const answer = answerOf(n, ctx);
  if (answer) {
    if (!answer.q || refusesRepeat(answer.q, ctx) || answer.q.repeats || answer.id === ctx.own) no();
    if (answer.coded && !CODED.has(answer.q.type)) no(); // a typed answer has no code
    if (answer.q.quantity && answer.steps !== 2) no(); // the quantity itself, with its unit
    if (answer.q.reference && !answer.ofReference) no();
    return answer.coded ? { ...ref(answer.id), textual: true } : ref(answer.id); // a code is text
  }
  const two = () => kids(n).map((c) => read(c, ctx));
  switch (n?.type) {
    case 'NumberLiteral': return num(n.text);
    case 'StringLiteral': return str(unquote(n.text));
    case 'BooleanLiteral': return call(n.text);
    case 'NullLiteral': return EMPTY;
    case 'DateLiteral': return /^@\d{4}-\d{2}-\d{2}$/.test(n.text) ? call('date', str(n.text.slice(1))) : no();
    case 'TimeLiteral': return ctx.odk && secondsOf(n.text.slice(2)) !== null ? call('time', str(n.text.slice(2))) : no();
    case 'DateTimeLiteral': return ctx.odk && MOMENT.test(n.text) ? call('date-time', str(n.text.slice(1))) : no();
    case 'PolarityExpression': return n.text === '-' ? { k: 'neg', e: read(kids(n)[0], ctx) } : read(kids(n)[0], ctx);
    case 'AdditiveExpression': {
      const value = (x) => read(x, ctx);
      const moved = ctx.odk ? shiftClock(n, value, ctx) : null;
      if (moved) return moved;
      const shifted = shiftMonths(n, value, (x) => hasTime(x, ctx)) ?? shiftDays(n, value, (x) => isDate(x, ctx)) ?? daysBetween(n, value, (x) => isDate(x, ctx), ctx.parse);
      if (shifted) return shifted;
      const [l, r] = two();
      if (n.text === '&') return call('concat', asText(l, ctx), asText(r, ctx));
      // XPath `+` adds numbers only; unlike `&`, FHIRPath gives nothing when a side is missing
      if (n.text === '+' && (textual(l, ctx) || textual(r, ctx))) return { ...call('concat', l, r), strict: true };
      return bin(OPS[n.text], l, r); }
    case 'MultiplicativeExpression': case 'InequalityExpression': case 'EqualityExpression': case 'AndExpression': case 'OrExpression': {
      if (n.text === '~') { // `condition ~ true`, as the ODM import writes one: never empty
        const [test, constant] = kids(n);
        return literal(constant) === true ? total(isTrue(truth(read(test, ctx), ctx))) : no();
      }
      if (n.text === 'div') return call('int', bin('div', ...two()));
      if (!OPS[n.text]) no();
      let [l, r] = two();
      if (n.type === 'InequalityExpression' && !ordered(l, r, ctx)) no();
      if (ctx.odk) { const days = byDay(n.text, l, r, ctx); if (days) return days; }
      if (n.text === 'and' || n.text === 'or') return bin(OPS[n.text], truth(l, ctx), truth(r, ctx));
      // a yes/no answer beside a test is a test too
      if (isBoolean(l) && l.args?.length !== 0) r = truth(r, ctx); else if (isBoolean(r) && r.args?.length !== 0) l = truth(l, ctx);
      [l, r] = [yesNo(l, r, ctx), yesNo(r, l, ctx)];
      return ctx.blankCompares ? { ...bin(OPS[n.text], l, r), explicit: true } : bin(OPS[n.text], l, r);
    }
    case 'MembershipExpression': {
      const [item, list] = kids(n);
      const many = answerOf(list, ctx);
      if (n.text === 'in' && many?.q?.repeats && many.q.codes?.length && !many.coded && !many.single && many.steps === 1) { const code = read(item, ctx); return total(call('selected', ref(many.id), code.k === 'num' ? str(String(code.v)) : code)); } // options that are plain values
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

function variable(name, ctx) {
  if (ctx.variables?.has(name)) return ref(name);
  const definition = ctx.definitions?.get(name);
  if (!definition || ctx.within?.includes(name)) return no();
  // a variable is worked out over the whole response, a formula in a repeat per entry
  if (ctx.repeatChain?.length && ctx.questions().some((q) => ctx.typeOf(q.linkId)?.inRepeat && definition.includes(`'${quotedId(q.linkId)}'`))) return no();
  return read(ctx.parse(definition), { ...ctx, thisValue: undefined, self: undefined, within: [...(ctx.within ?? []), name] });
}

const typeOfRef = (a, ctx) => (a.k === 'ref' ? ctx.variables?.get(a.name) ?? ctx.typeOf(a.name)?.type : null);
// XLSForm keeps a yes/no answer as 'yes' / 'no'
const yesNo = (a, other, ctx) => (a.k === 'call' && (a.name === 'true' || a.name === 'false') && typeOfRef(other, ctx) === 'boolean' ? str(a.name === 'true' ? 'yes' : 'no') : a);
const truth = (a, ctx) => (typeOfRef(a, ctx) === 'boolean' ? bin('=', a, str('yes')) : a);

/** 'date', 'dateTime', 'time' or the type of the question, of what a node gives; undefined when that is not known. */
export function kindOf(x, ctx) {
  if (isDate(x, ctx)) return 'date';
  if (x.k === 'ref') return typeOfRef(x, ctx);
  if (x.k !== 'call') return undefined;
  if (x.name === 'now' || x.name === 'date-time') return 'dateTime';
  if (x.name === 'time') return 'time';
  if (x.name === 'shift') return kindOf(x.args[0], ctx);
  const kinds = x.name === 'if' ? new Set(branches(x).map((a) => kindOf(a, ctx))) : [];
  return kinds.size === 1 ? [...kinds][0] : undefined;
}
const MOMENT = /^@\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/;
const SPAN = /^(\d+)\s*(?:'?(year|month|week|day|hour|minute|second)s?'?|'(wk|d|h|min|s)')$/;
const UNITS = { year: [12, 'months'], month: [1, 'months'], week: [7, 'days'], wk: [7, 'days'], day: [1, 'days'], d: [1, 'days'], hour: [3600, 'seconds'], h: [3600, 'seconds'], minute: [60, 'seconds'], min: [60, 'seconds'], second: [1, 'seconds'], s: [1, 'seconds'] };
/** A time or date-time ± a quantity of time → call('shift', …), else null. */
function shiftClock(n, value, ctx) {
  const span = SPAN.exec(bare(kids(n)[1])?.type === 'QuantityLiteral' ? bare(kids(n)[1]).text : '');
  if (!span || (n.text !== '+' && n.text !== '-')) return null;
  const from = value(kids(n)[0]);
  const kind = kindOf(from, ctx);
  if (kind !== 'dateTime' && kind !== 'time') return null;
  const [size, unit] = UNITS[span[2] ?? span[3]];
  if (kind === 'time' && unit !== 'seconds') no(); // a time has no days
  if (JSON.stringify(from).includes(unit === 'seconds' ? '"v":"months"' : '"name":"shift","args"')) no(); // what is moved by the calendar is spelled out many times over
  const count = Number(span[1]) * size;
  if (!count) return from;
  return { ...call('shift', from, num(n.text === '-' ? -count : count), str(unit)), strict: true };
}
/** A date-time beside a day: FHIRPath tells them apart by the day, and has no answer on that very day; null for other values. */
function byDay(op, l, r, ctx) {
  const kinds = [kindOf(l, ctx), kindOf(r, ctx)];
  if (!kinds.includes('dateTime') || !kinds.includes('date')) return null;
  const [a, b] = [l, r].map((x, i) => (kinds[i] === 'date' ? x : { ...call('date', x), strict: true }));
  const present = total([...needs(a), ...needs(b), bin('!=', a, b)].reduce((x, y) => bin('and', x, y)));
  return bin(op, { ...a, present }, b);
}

const branches = (x) => x.args.slice(1).filter((a) => a !== EMPTY);
const isDate = (x, ctx) => typeOfRef(x, ctx) === 'date' || (x.k === 'call' && (x.name === 'today' || x.name === 'date'
  || (x.name === 'if' && branches(x).length > 0 && branches(x).every((a) => isDate(a, ctx)))));
const hasTime = (x, ctx) => ['dateTime', 'time'].includes(typeOfRef(x, ctx)) || (x.k === 'call' && (x.name === 'now' || (x.name === 'if' && branches(x).some((a) => hasTime(a, ctx)))));
// JavaRosa adds a time to a date inside a text in some time zones
const dateText = (x) => ({ ...call('format-date', x, str('%Y-%m-%d')), strict: true });
const datedText = (x, ctx) => x.k === 'call' && (x.name === 'format-date' || (x.name === 'string' && (isDate(x.args[0], ctx) || hasTime(x.args[0], ctx)))); // always 10 characters or more
/** An operand of `&`, which reads a missing value as '': XPath alone would show NaN or a score of 0. */
function asText(x, ctx) {
  if (x.k === 'call' && x.name === 'if' && !x.guard && !x.total && !x.present) return call('if', x.args[0], ...x.args.slice(1).map((a) => asText(a, ctx)));
  if (isDate(x, ctx)) return dateText(x);
  return x.k === 'str' || x.k === 'ref' || (x.k === 'call' && x.name === 'format-date') ? x : guarded(x);
}
// `.aggregate($this + $total, 0)`: a sum that is 0 for nothing
const isSum = (args) => {
  const plus = bare(args[0]);
  return args.length === 2 && literal(args[1]) === 0 && plus?.type === 'AdditiveExpression' && plus.text === '+'
    && kids(plus).map((k) => bare(k)?.type).sort().join() === 'ThisInvocation,TotalInvocation';
};

const TEXTUAL = new Set(['string', 'text', 'url']);
const OWN_TYPE = { date: 'toDate', dateTime: 'toDateTime', time: 'toTime' };
// a choice adds up where its options hold numbers
const textRef = (a, ctx) => { const type = typeOfRef(a, ctx); return CODED.has(type) ? !!ctx.typeOf(a.name)?.textOptions : TEXTUAL.has(type); };
const textual = (x, ctx) => x.k === 'str' || !!x.textual || textRef(x, ctx) || (x.k === 'call' && (['concat', 'substr', 'string', 'translate', 'format-date'].includes(x.name) || (x.name === 'if' && x.args.slice(1).some((a) => a !== EMPTY && textual(a, ctx)))));
const numeric = (x, ctx) => x.k === 'num' || x.k === 'neg' || NUMBER_TYPES.has(typeOfRef(x, ctx)) || (x.k === 'bin' && ['+', '-', '*', 'div', 'mod'].includes(x.op));
/** How many digits a text always has; 0 when it may hold anything else or differ in length, null when that is not known. */
function digits(x, ctx) {
  const width = (texts) => (texts.every((v) => /^\d+$/.test(v) && v.length === texts[0].length) ? texts[0].length : 0);
  if (x.k === 'str') return width([x.v]);
  if (x.k === 'ref') {
    const codes = x.textual && ctx.questions().find((q) => q.linkId === x.name)?.options?.map((o) => String(o.code));
    return codes?.length ? width(codes) : null;
  }
  if (x.k !== 'call') return null;
  if (x.name === 'translate') return 0;
  if (x.name !== 'substr' || x.args[0].name !== 'format-date') return null;
  const [from, to] = x.args.slice(1).map((a) => Number(a.v));
  return ['0-4', '5-7', '8-10'].includes(`${from}-${to}`) ? to - from : 0;
}
/** XPath puts numbers in order, not texts: digits of one length come out the same either way. */
function ordered(l, r, ctx) {
  if (!(textual(l, ctx) || textual(r, ctx)) || numeric(l, ctx) || numeric(r, ctx)) return true;
  const [a, b] = [digits(l, ctx), digits(r, ctx)];
  if (l.k !== 'str' && r.k !== 'str') return !!a && a === b;
  return a !== 0 && b !== 0 && (a ?? b) === (b ?? a); // compared with digits: only a known difference refuses it
}
// XPath int() cuts a fraction off; FHIRPath toInteger() of one is empty
const whole = (x, ctx) => typeOfRef(x, ctx) === 'integer' || (x.k === 'call' && x.name === 'substr') || (x.k === 'num' && !x.v.includes('.')) || (x.k === 'neg' && whole(x.e, ctx))
  || (x.k === 'bin' && x.op !== 'div' && whole(x.l, ctx) && whole(x.r, ctx));
const toInteger = (x, ctx) => (whole(x, ctx) ? call('int', x) : call('if', bin('=', call('int', x), x), call('int', x), EMPTY));

// a text that is '' to XPath where the answer is missing: a question, or a part or the case of one
const BLANK_TEXT = new Set(['string', 'substr', 'translate', 'format-date', 'trimmed', 'replace-text', 'last']);
const blankText = (x, ctx) => (x.k === 'ref' && textual(x, ctx)) || (x.k === 'call' && BLANK_TEXT.has(x.name) && (blankText(x.args[0], ctx) || (x.name !== 'translate' && x.args[0].k === 'ref')))
  || (x.k === 'call' && x.name === 'if' && x.args.slice(1).every((a) => a === EMPTY || blankText(a, ctx)));
/** `(text).combine('').first()`: the text, or '' when there is none, as the import of XPath writes a text. */
function textOr(node, ctx) {
  const s = step(node);
  if (s?.name !== 'combine' || s.args?.length !== 1 || literal(s.args[0]) !== '') return null;
  const x = read(s.base, ctx);
  return blankText(x, ctx) || x.total ? total({ ...x, textual: true }) : no();
}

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

const counted = (list, name, by = 'count') => total(name === 'count' ? call(by, list) : bin(name === 'exists' ? '>' : '=', call(by, list), num(0)));
/** The entries of a repeating group, those a `where()` keeps too → `g` or `g[test]`, else null. */
function entriesOf(node, ctx) {
  const plain = groupOf(node, ctx);
  const s = plain === null ? step(node) : null;
  const id = plain ?? (s?.name === 'where' && s.args?.length === 1 ? groupOf(s.base, ctx) : null);
  if (id === null || id === undefined) return null;
  const q = ctx.typeOf(id);
  // `${g}` inside a repeat names the entries of that repeat alone
  if (!q.repeats || q.inRepeat || ctx.repeatChain?.length || ctx.noRepeatRefs) no();
  if (plain !== null) return ref(id);
  return { k: 'where', e: ref(id), test: isTrue(truth(read(s.args[0], { ...ctx, entry: id, within: [...(ctx.within ?? []), id], self: undefined, thisValue: undefined }), ctx)) };
}
/** `answer.where(value > 2)` of one question → { test } or, for the entries of a repeat, { list }; else null. */
function oneAnswerWhere(node, ctx) {
  const s = step(node);
  if (s?.name !== 'where' || s.args?.length !== 1 || step(s.base)?.name !== 'answer') return null;
  const answer = answerOf(s.base, ctx);
  const q = answer && ctx.questions().find((x) => x.linkId === answer.id);
  if (!q || answer.id === ctx.own || answer.q.shape || answer.q.quantity || answer.q.reference) return null;
  const inRepeat = !!answer.q.inRepeat;
  if (inRepeat && (q.repeats || ctx.repeatChain?.length || ctx.noRepeatRefs)) no();
  const test = answerWhere(node, q) || no();
  return inRepeat ? { list: { k: 'where', e: ref(q.linkId), test: ownEntry(test, q.linkId) } } : { test };
}
/** count(), exists() and empty() over the entries of a repeat or over the answers that pass a test; null for another base. */
function ofSome(base, name, ctx) {
  const group = entriesOf(base, ctx);
  if (group) return counted(group, name);
  const found = oneAnswerWhere(base, ctx);
  if (found?.list) return counted(found.list, name);
  if (found) return name === 'count' ? no() : name === 'exists' ? found.test : total(call('not', found.test));
  const answer = answerOf(base, ctx);
  const each = answer?.q?.inRepeat && !answer.q.shape && !answer.q.repeats && !answer.single && wholeAnswer(base, answer.q) && !ctx.repeatChain?.length && !ctx.noRepeatRefs;
  return each ? counted(ref(answer.id), name, 'count-non-empty') : null;
}
const ownEntry = (x, name) => (x.k === 'ref' ? (x.name === name ? { k: 'self' } : x) : x.k === 'bin' ? { ...x, l: ownEntry(x.l, name), r: ownEntry(x.r, name) } : x.k === 'call' ? { ...x, args: x.args.map((a) => ownEntry(a, name)) } : x);

function fn(base, { name, args }, ctx) {
  const rest = () => args.map((a) => read(a, ctx));
  if (base && !partOf(base, ctx)) {
    if (name === 'first' && !args.length) { const x = textOr(base, ctx) ?? firstOr(base, ctx); if (x) return x; }
    const questions = questionsOf(base, ctx);
    if (questions && (name === 'count' || name === 'exists' || name === 'empty')) return FOLDS[name](questions.map((e) => ({ when: e.when, value: EMPTY })));
    const list = listOf(base, ctx);
    if (list && name === 'aggregate') {
      if (!isSum(args) || !list.every((e) => e.value.k === 'num' || e.value.k === 'neg' || NUMBER_TYPES.has(typeOfRef(e.value, ctx)))) no();
      return FOLDS.added(list);
    }
    if (list && name === 'join') return FOLDS.join(list, args.length ? literal(args[0]) : '');
    if (list && ['count', 'sum', 'exists', 'empty'].includes(name) && !args.length) return FOLDS[name](list);
    if (list && ['exclude', 'intersect', 'distinct'].includes(name)) no(); // a list of several values is no answer
  }
  if (!base) {
    if (name === 'iif' && (args.length === 2 || args.length === 3)) {
      const [c, a, b] = rest();
      return call('if', total(isTrue(truth(c, ctx))), truth(a, ctx), b ? truth(b, ctx) : EMPTY);
    }
    if ((name === 'today' || name === 'now') && !args.length) return call(name);
    return no();
  }
  const answer = answerOf(base, ctx);
  const adds = name === 'aggregate' && isSum(args);
  // each answer is an entry in the file, so what counts them reads them all
  if (answer?.q?.shape === 'entries' && answer.id !== ctx.own && !answer.single && !args.length && ['count', 'exists', 'empty'].includes(name)) {
    const there = bin('!=', ref(answer.id), EMPTY);
    return total(name === 'count' ? call('count', ref(answer.id)) : name === 'exists' ? there : call('not', there));
  }
  if (answer && name !== 'sum' && !adds && (refusesRepeat(answer.q, ctx) || answer.id === ctx.own)) no();
  if (answer && (name === 'sum' || adds)) {
    if (answer.single && refusesRepeat(answer.q, ctx)) no(); // first() of all entries is one of them, `${a}` adds every one
    if (answer.coded && !CODED.has(answer.q?.type)) no(); // a typed answer has no code
  }
  if (answer && adds) {
    if (answer.id === ctx.own || answer.q?.repeats || !NUMBER_TYPES.has(answer.q?.type)) no();
    return total(answer.q.inRepeat ? call('sum', ref(answer.id)) : call('if', bin('=', ref(answer.id), EMPTY), num(0), ref(answer.id)));
  }
  if (answer && answer.q?.repeats && name === 'count' && !args.length) return total(call('count-selected', ref(answer.id)));
  if (answer && name === 'exists' && !args.length) return total(bin('!=', ref(answer.id), EMPTY));
  if (answer && name === 'empty' && !args.length) return total(bin('=', ref(answer.id), EMPTY));
  if (answer && name === 'sum' && !args.length) {
    if (!answer.q?.inRepeat) return ref(answer.id);
    // XPath's sum of no entries is 0, FHIRPath's is nothing
    return { ...call('sum', ref(answer.id)), present: total(bin('!=', call('join', str(''), ref(answer.id)), EMPTY)) };
  }
  if (name === 'first' && !args.length) return read(base, ctx);
  if (name === 'select' && args.length === 1 && answer && !answer.q?.repeats) return read(args[0], { ...ctx, self: answer.id });
  const x = read(base, ctx);
  if (name === 'where' && args.length === 1) { // `(a - b).where($this >= 0)`: the value, when it passes
    const test = isTrue(truth(read(args[0], { ...ctx, thisValue: x }), ctx));
    return call('if', test, x, EMPTY);
  }
  if (name === 'substring' && (args.length === 1 || args.length === 2)) {
    const [from, length] = args.map(literal);
    return Number.isInteger(from) && (args.length === 1 || Number.isInteger(length)) ? { ...call('substr', x, num(from), ...(length === undefined ? [] : [num(from + length)])), ...(from > 0 && !datedText(x, ctx) ? { mayEnd: true } : {}) } : no();
  }
  if ((name === 'upper' || name === 'lower') && !args.length) {
    if (!textual(x, ctx)) no();
    const [from, to] = name === 'upper' ? TO_UPPER : TO_LOWER;
    return { ...call('translate', x, str(from), str(to)), strict: true };
  }
  if (!args.length && OWN_TYPE[isDate(x, ctx) ? 'date' : typeOfRef(x, ctx)] === name) return x; // `.toDate()` of a date
  if (name === 'not' && !args.length) return call('not', truth(x, ctx));
  if ((name === 'exists' || name === 'empty') && !args.length) {
    const there = needs(x).reduce((l, r) => (l ? bin('and', l, r) : r), null) ?? call('true');
    return total(name === 'exists' ? there : call('not', there));
  }
  if (name === 'round' && args.length <= 1) return call('round', x, ...(args.length ? rest() : [num(0)]));
  if (Object.hasOwn(MATH, name) && !args.length) return textual(x, ctx) ? no() : call(MATH[name], x);
  if (name === 'log' && args.length === 1) return literal(args[0]) === 10 && !textual(x, ctx) ? call('log10', x) : no();
  if (name === 'power' && args.length === 1) return call('pow', x, ...rest());
  if (name === 'toString' && !args.length) return isDate(x, ctx) ? dateText(x) : call('string', x);
  if (name === 'toInteger' && !args.length) return toInteger(x, ctx);
  if (name === 'length' && !args.length) return call('string-length', x);
  if (name === 'startsWith' && args.length === 1) return call('starts-with', x, ...rest());
  if (name === 'contains' && args.length === 1) return call('contains', x, ...rest());
  return no();
}

/** A boolean result: a comparison or test, or a choice between such. */
const logical = (x) => isBoolean(x) || (x.k === 'call' && x.name === 'if' && x.args.slice(1).every((v) => v === EMPTY || logical(v)) && x.args.slice(1).some((v) => v !== EMPTY));

/** { tree, boolean (it yields true or false), textual }; throws Refused for what the tree cannot say. */
export function treeFromFhirPath(expression, fp, ctx) {
  const parse = (text) => fp.parse(text.replace(/^\s*item\./, '%resource.item.')); // a form variable may start at the response
  const tree = read(parse(expression), { ...ctx, parse });
  return { tree, boolean: logical(tree), textual: textual(tree, ctx) };
}

/** The tree as a condition: a yes/no question is compared with 'yes'. */
export const asCondition = truth;
