// ── Several answers at once (filters, multi-select codes, scores): a list of values, each present under a condition ──
// An entry is { when, value } in nodes of the expression tree; count, sum, exists and join fold the list into one formula.
import { linkIdOf, isEveryNode, isEveryItem } from './questions.js';
import { ref, str, num, bin, call, EMPTY, VALUE, CODED, bare, kids, nameOf, step, literal, no } from './ast.js';
import { total } from './truth.js';

const YES = call('true');
const all = (a, b) => (a === YES ? b : b === YES ? a : bin('and', a, b));
const any = (list) => (list.length ? list.reduce((l, r) => bin('or', l, r)) : call('false'));
const pick = (when, value, other) => (when === YES ? value : call('if', when, value, other));
const plus = (list) => (list.length ? list.reduce((l, r) => bin('+', l, r)) : num(0));

export const FOLDS = {
  count: (list) => total(plus(list.map((e) => pick(e.when, num(1), num(0))))),
  // FHIRPath's sum of nothing is nothing, not 0: `present` says when there is one (see needs() in truth.js)
  sum: (list) => ({ ...plus(list.map((e) => pick(e.when, e.value, num(0)))), present: total(any(list.map((e) => e.when))) }),
  // `.aggregate($this + $total, 0)`: unlike sum(), 0 for nothing
  added: (list) => total(plus(list.map((e) => pick(e.when, e.value, num(0))))),
  exists: (list) => total(any(list.map((e) => e.when))),
  empty: (list) => total(call('not', any(list.map((e) => e.when)))),
  // like sum: the join of nothing is nothing, not ''
  join: (list, sep) => (list.length ? { ...call('substr', call('concat', ...list.map((e) => pick(e.when, call('concat', str(sep), e.value), EMPTY))), num(sep.length)), present: total(any(list.map((e) => e.when))) } : EMPTY),
};

const isSelected = (q, code) => (q.repeats ? call('selected', ref(q.linkId), str(code)) : bin('=', ref(q.linkId), str(code)));

/** The answers of one question. `q.free`: { code, name } of the option that stands for a free answer and of the field that holds it. */
export function answersOf(q) {
  if (q.options?.length) {
    const picked = q.options.map((o) => ({ when: total(isSelected(q, o.code)), value: str(o.code), weight: o.weight, coded: true, one: q.repeats ? undefined : q.linkId }));
    return q.free ? [...picked, { when: total(isSelected(q, q.free.code)), value: ref(q.free.name), coded: false, free: true }] : picked;
  }
  return [{ when: total(bin('!=', ref(q.linkId), EMPTY)), value: ref(q.linkId), coded: CODED.has(q.type) }];
}

const literals = (node) => {
  const n = bare(node);
  if (n?.type === 'UnionExpression') return kids(n).flatMap(literals);
  const l = literal(n);
  return l === undefined ? no() : [l];
};

const COMPARE = { '=': '=', '!=': '!=', '<': '<', '>': '>', '<=': '<=', '>=': '>=' };

const NUMERIC = new Set(['integer', 'decimal', 'quantity']);
// the value[x] an answer of a question has; a choice may hold any, one with coded options a Coding
const HELD = { integer: 'Integer', decimal: 'Decimal', string: 'String', text: 'String', boolean: 'Boolean', date: 'Date', dateTime: 'DateTime', time: 'Time', url: 'Uri', quantity: 'Quantity', reference: 'Reference' };
const named = (q, suffix) => (q.options?.length ? suffix === 'Coding' : CODED.has(q.type) || HELD[q.type] === suffix);
/** Is a node `answer`, or the value every answer of this question has (`answer.valueInteger`, `answer.valueCoding.code`)? */
export function wholeAnswer(node, q) {
  let s = step(node);
  const code = s?.name === 'code' && !s.args;
  if (code) s = step(s.base);
  if (!s || s.args) return false;
  if (s.name === 'answer') return !code;
  if (step(s.base)?.name !== 'answer') return false;
  if (q.type === 'choice') return s.name === 'valueCoding' && q.codes.length > 0 && q.codes.every(Boolean);
  return !code && (s.name === 'value' || s.name === `value${HELD[q.type]}`);
}
// can the answer of a question of this type be equal to such a literal at all?
const holds = (type, value) => CODED.has(type) || (typeof value === 'boolean' ? type === 'boolean' : typeof value === 'number' ? NUMERIC.has(type) : !NUMERIC.has(type) && type !== 'boolean');

/** `answer.where(value… op literal).exists()` of one question. */
function answerTest(node, q) {
  const s = step(node);
  return s?.name === 'exists' && !s.args?.length ? answerWhere(s.base, q) : null;
}
/** `answer.where(value… op literal)`: does an answer of the question pass? */
export function answerWhere(node, q) {
  const w = step(node);
  if (w?.name !== 'where' || w.args?.length !== 1) return null;
  const a = step(w.base);
  if (nameOf(bare(w.base)) !== 'answer' && a?.name !== 'answer') return null;
  const test = bare(w.args[0]);
  if (!COMPARE[test?.text]) no();
  const value = literal(kids(test)[1]);
  if (value === undefined) no();
  const path = step(kids(test)[0]);
  const code = path?.name === 'code' && VALUE.test(nameOf(path.base) ?? '');
  const step0 = code ? nameOf(path.base) : path ? null : nameOf(bare(kids(test)[0]));
  if (!VALUE.test(step0 ?? '')) no(); // display, system and the like are not in the form
  if (step0 !== 'value' && !named(q, step0.slice('value'.length))) return false; // `valueInteger` of a string answer is empty
  if (q.free && !code) no(); // the free answer is in a field of its own
  const equality = test.text === '=' || test.text === '!=';
  const answered = total(bin('!=', ref(q.linkId), EMPTY));
  const never = () => (test.text === '!=' ? answered : equality ? false : no()); // what no answer of this question equals
  if (q.options?.length) {
    if (!code || typeof value !== 'string') return never();
    if (!equality) no();
    return total(any(q.options.filter((o) => (o.code === value) === (test.text === '=')).map((o) => isSelected(q, o.code))));
  }
  if ((code && !CODED.has(q.type)) || !holds(q.type, value)) return never();
  if (typeof value === 'boolean' && !equality) no();
  const literalNode = typeof value === 'number' ? num(value) : str(typeof value === 'boolean' ? (value ? 'yes' : 'no') : value);
  return total(all(answered, bin(test.text, ref(q.linkId), literalNode)));
}

/** A `where()` over every item, decided for one question: true, false, or a condition on its answer. */
function predicate(node, q) {
  const n = bare(node);
  if (n?.type === 'AndExpression' || n?.type === 'OrExpression') {
    if (n.text !== 'and' && n.text !== 'or') no();
    const settles = n.text === 'or'; // the value that decides alone: the other side is then not read
    const a = predicate(kids(n)[0], q);
    if (a === settles) return a;
    const b = predicate(kids(n)[1], q);
    if (b === settles) return b;
    return a === !settles ? b : b === !settles ? a : bin(n.text, a, b);
  }
  if (n?.type === 'MembershipExpression' && n.text === 'in' && nameOf(kids(n)[0]) === 'linkId') return literals(kids(n)[1]).includes(q.linkId);
  if (n?.type === 'EqualityExpression' && n.text === '=' && nameOf(kids(n)[0]) === 'linkId') return literal(kids(n)[1]) === q.linkId;
  const s = step(n);
  if (s?.name === 'startsWith' && nameOf(s.base) === 'linkId') return q.linkId.startsWith(literal(s.args[0]));
  if (s?.name === 'contains' && nameOf(s.base) === 'text') return String(q.text ?? '').includes(literal(s.args[0]));
  return answerTest(n, q) ?? no();
}

// `%resource.repeat(item)`, or `descendants()` where only items can be meant: by their linkId, or by `where(linkId.exists())`
const namesItems = (test) => { const t = bare(test); return t?.type === 'MembershipExpression' && nameOf(bare(kids(t)[0])) === 'linkId'; };
const isRepeatItem = (node, test) => {
  const s = step(node);
  if (s?.name === 'repeat') return s.args?.length === 1 && nameOf(s.args[0]) === 'item';
  return isEveryNode(s) ? !!test && namesItems(test) : isEveryItem(s);
};

/** `%resource.repeat(item).where(…)` → the questions it takes, each with its condition, else null. */
export function questionsOf(node, ctx) {
  const s = step(node);
  if (s?.name !== 'where' || s.args?.length !== 1 || !isRepeatItem(s.base, s.args[0]) || linkIdOf(s) !== null) return null;
  return reachable(ctx, ctx.questions().flatMap((q) => {
    if (q.linkId === ctx.own) return []; // a computed value does not count itself
    const when = predicate(s.args[0], q);
    return when === false ? [] : [{ q, when: when === true ? YES : when }];
  }), (e) => e.q.linkId);
}

/** The questions a fold takes, when one formula can read them: no entries of a repeat. */
function reachable(ctx, list, idOf) {
  if (list.some((e) => ctx.typeOf(idOf(e))?.inRepeat)) no();
  return list;
}

/** `%resource.repeat(item).answer(.value)` → every answer of the form that has a score, for weight() and ordinal(); else null. */
export function scoredAnswers(node, ctx) {
  let s = step(node);
  if (s && !s.args && (s.name === 'value' || s.name === 'valueCoding')) s = step(s.base);
  if (s?.name !== 'answer' || s.args || !isRepeatItem(s.base)) return null;
  const root = bare(step(s.base).base);
  if (!root?.type?.startsWith('ExternalConstant') || nameOf(root) !== 'resource') return null;
  const scored = ctx.questions().filter((q) => q.linkId !== ctx.own && q.options?.some((o) => o.weight !== undefined));
  // repeat(item) does not go below an answer
  const reached = scored.filter((q) => ctx.typeOf(q.linkId)?.parents?.every((p) => ctx.typeOf(p)?.type === 'group'));
  return reachable(ctx, reached, (q) => q.linkId).flatMap(answersOf);
}

/** The entries `questions.answer` holds. */
export const answersAmong = (questions) => questions.flatMap(({ q, when }) => answersOf(q).map((e) => ({ ...e, when: all(when, e.when) })));

/** `exclude`, `intersect` (also `where($this in …)`), `distinct` and the ordinal value of each entry. */
export function narrow(list, { name, args }) {
  if ((name === 'exclude' || name === 'intersect' || name === 'distinct') && list.some((e) => e.value.k !== 'str')) no(); // typed answers are not known here
  if (name === 'exclude' || name === 'intersect') {
    const codes = literals(args[0]).map(String);
    return list.filter((e) => codes.includes(e.value.v) === (name === 'intersect'));
  }
  if (name === 'distinct') return new Set(list.map((e) => e.value.v)).size === list.length ? list : no();
  return null;
}

export const weights = (list) => list.filter((e) => e.weight !== undefined).map((e) => ({ when: e.when, value: num(e.weight), one: e.one }));
/** Numbers of which at most one is there: the options of one single-choice question. */
export const oneNumberOf = (list) => list.every((e) => e.one && e.one === list[0].one && (e.value.k === 'num' || e.value.k === 'neg'));
export { YES };
