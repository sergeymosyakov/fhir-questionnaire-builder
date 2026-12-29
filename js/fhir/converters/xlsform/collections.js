// ── Several answers at once (filters, multi-select codes, scores): a list of values, each present under a condition ──
// An entry is { when, value } in the expression object of expr.js; count, sum, exists and join fold the list into one formula.
import { linkIdOf } from './relevant.js';
import { ref, str, num, bin, call, EMPTY, bare, kids, nameOf, step, literal, no } from './formula-ast.js';

const YES = call('true');
const all = (a, b) => (a === YES ? b : b === YES ? a : bin('and', a, b));
const any = (list) => (list.length ? list.reduce((l, r) => bin('or', l, r)) : call('false'));
const pick = (when, value, other) => (when === YES ? value : call('if', when, value, other));
const plus = (list) => (list.length ? list.reduce((l, r) => bin('+', l, r)) : num(0));

export const FOLDS = {
  count: (list) => plus(list.map((e) => pick(e.when, num(1), num(0)))),
  // FHIRPath's sum of nothing is nothing, not 0: `present` says when there is one (see formula.js)
  sum: (list) => ({ ...plus(list.map((e) => pick(e.when, e.value, num(0)))), present: any(list.map((e) => e.when)) }),
  exists: (list) => any(list.map((e) => e.when)),
  empty: (list) => call('not', any(list.map((e) => e.when))),
  join: (list, sep) => (list.length ? call('substr', call('concat', ...list.map((e) => pick(e.when, call('concat', str(sep), e.value), EMPTY))), num(sep.length)) : EMPTY),
};

const isSelected = (q, code) => (q.repeats ? call('selected', ref(q.linkId), str(code)) : bin('=', ref(q.linkId), str(code)));

/** The answers of one question. */
export function answersOf(q) {
  if (q.options?.length) return q.options.map((o) => ({ when: isSelected(q, o.code), value: str(o.code), weight: o.weight }));
  return [{ when: bin('!=', ref(q.linkId), EMPTY), value: ref(q.linkId) }];
}

const literals = (node) => {
  const n = bare(node);
  if (n?.type === 'UnionExpression') return kids(n).flatMap(literals);
  const l = literal(n);
  return l === undefined ? no() : [l];
};

const COMPARE = { '=': '=', '!=': '!=', '<': '<', '>': '>', '<=': '<=', '>=': '>=' };

/** `answer.where(value… op literal).exists()` of one question. */
function answerTest(node, q) {
  const s = step(node);
  if (s?.name !== 'exists' || s.args?.length) return null;
  const w = step(s.base);
  if (w?.name !== 'where' || w.args?.length !== 1) return null;
  const a = step(w.base);
  if (nameOf(bare(w.base)) !== 'answer' && a?.name !== 'answer') return null;
  const test = bare(w.args[0]);
  if (!COMPARE[test?.text]) no();
  const value = literal(kids(test)[1]);
  if (value === undefined) no();
  if (q.options?.length) {
    if (typeof value === 'number') return false; // a choice holds no number
    const hit = q.options.filter((o) => (test.text === '=' ? o.code === String(value) : test.text === '!=' ? o.code !== String(value) : no()));
    return any(hit.map((o) => isSelected(q, o.code)));
  }
  if (typeof value !== 'number') return all(bin('!=', ref(q.linkId), EMPTY), bin(test.text, ref(q.linkId), str(String(value))));
  return all(bin('!=', ref(q.linkId), EMPTY), bin(test.text, ref(q.linkId), num(value)));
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

const isRepeatItem = (node) => {
  const s = step(node);
  return s?.name === 'repeat' && s.args?.length === 1 && nameOf(s.args[0]) === 'item';
};

/** `%resource.repeat(item).where(…)` → the questions it takes, each with its condition, else null. */
export function questionsOf(node, ctx) {
  const s = step(node);
  if (s?.name !== 'where' || s.args?.length !== 1 || !isRepeatItem(s.base) || linkIdOf(s) !== null) return null;
  return ctx.questions().flatMap((q) => {
    const when = predicate(s.args[0], q);
    return when === false ? [] : [{ q, when: when === true ? YES : when }];
  });
}

/** `%resource.repeat(item).answer(.value)` → every answer of the form that has a score, for weight() and ordinal(); else null. */
export function scoredAnswers(node, ctx) {
  let s = step(node);
  if (s && !s.args && (s.name === 'value' || s.name === 'valueCoding')) s = step(s.base);
  if (s?.name !== 'answer' || s.args || !isRepeatItem(s.base)) return null;
  const root = bare(step(s.base).base);
  if (!root?.type?.startsWith('ExternalConstant') || nameOf(root) !== 'resource') return null;
  const scored = ctx.questions().filter((q) => q.options?.some((o) => o.weight !== undefined));
  // repeat(item) does not go below an answer, and one formula cannot add up the entries of a repeat
  const reached = scored.filter((q) => ctx.typeOf(q.linkId)?.parents?.every((p) => ctx.typeOf(p)?.type === 'group'));
  if (reached.some((q) => ctx.typeOf(q.linkId)?.inRepeat)) no();
  return reached.flatMap(answersOf);
}

/** The entries `questions.answer` holds. */
export const answersAmong = (questions) => questions.flatMap(({ q, when }) => answersOf(q).map((e) => ({ ...e, when: all(when, e.when) })));

/** `exclude`, `intersect`, `distinct` and the ordinal value of each entry. */
export function narrow(list, { name, args }) {
  if (name === 'exclude' || name === 'intersect') {
    const codes = literals(args[0]).map(String);
    return list.filter((e) => codes.includes(e.value.v) === (name === 'intersect'));
  }
  if (name === 'distinct') return new Set(list.map((e) => e.value.v)).size === list.length ? list : no();
  return null;
}

export const weights = (list) => list.filter((e) => e.weight !== undefined).map((e) => ({ when: e.when, value: num(e.weight) }));
export { YES };
