// ── Functions of REDCap that the shared expression tree does not know: as FHIRPath, and read back from it ──
import { ref, num, bin, call, bare, kids, step, functionOf, literal, signature, NUMBER_TYPES } from '../formula/ast.js';
import { needs, guarded, total } from '../formula/truth.js';
import { varRef } from '../formula/text.js';

const scale = (digits) => `(10).power(${digits})`;
// roundup/rounddown(x, n): round(8) first, so that 4.35 * 100 = 434.99999999999994 is 435; away from the last digit as REDCap's floor and ceil
const toDigits = (rounder) => ([x, digits]) => (digits === '0' ? `(${x}).${rounder}()` : `(((${x}) * ${scale(digits)}).round(8).${rounder}() / ${scale(digits)})`);
const list = (args) => args.map((x) => `(${x})`).reduce((l, r) => `${l}.combine(${r})`); // a blank adds nothing, as in REDCap
const part = (from, length) => ([x]) => `(${x}).toString().substring(${from}, ${length}).toInteger()`;
const ADDED = '$this + $total';
const pick = (sign) => `iif($total.empty() or $this ${sign} $total, $this, $total)`;
const extreme = (sign) => (args) => `${list(args)}.aggregate(${pick(sign)})`;

export const FUNCTIONS = {
  nothing: () => '{}',
  'yes-no-number': (_, [question]) => varRef(question.name, 'boolean'),
  roundup: toDigits('ceiling'),
  rounddown: toDigits('floor'),
  'log-of': ([x, base]) => `(${x}).log(${base})`,
  trimmed: ([x]) => `(${x}).trim()`,
  last: ([x, n]) => `iif((${x}).length() >= ${n}, (${x}).substring((${x}).length() - ${n}), ${x})`,
  'replace-text': ([x, from, to]) => `(${x}).replace(${from}, ${to})`,
  year: part(0, 4), month: part(5, 2), day: part(8, 2),
  'sum-of': (args) => `${list(args)}.aggregate(${ADDED}, 0)`,
  'min-of': extreme('<'),
  'max-of': extreme('>'),
  'mean-of': (args) => `(${list(args)}.aggregate(${ADDED}, 0) / ${list(args)}.count())`,
};

const operands = (node) => { const s = step(node); return s?.name === 'combine' && s.args?.length === 1 ? [...operands(s.base), ...operands(s.args[0])] : [node]; };
const either = (tests) => tests.reduce((l, r) => bin('or', l, r));

/** The tree of a FHIRPath these functions make, or null: it may have been edited around them. */
export function readFunction(node, read, { parse, typeOf }) {
  const n = bare(node);
  const is = (one, text) => signature(one) === signature(parse(text));
  const sumOf = (one) => { const s = step(one); return s?.name === 'aggregate' && s.args?.length === 2 && literal(s.args[1]) === 0 && is(s.args[0], ADDED) && step(s.base)?.name === 'combine' ? s.base : null; };
  // the numbers among the operands; blank when all of them are
  const fold = (name, base) => {
    const args = operands(base).map(read);
    const there = args.map(needs);
    const known = there.some((tests) => !tests.length) || name === 'sum-of';
    const made = call(name, ...args.map(guarded));
    return known ? total(made) : { ...made, present: total(either(there.map((tests) => tests.reduce((l, r) => bin('and', l, r))))) };
  };
  if (n?.type === 'MultiplicativeExpression' && n.text === '/') {
    const [sum, count] = [sumOf(kids(n)[0]), step(kids(n)[1])];
    return sum && count?.name === 'count' && count.args && signature(count.base) === signature(sum) ? fold('mean-of', sum) : null;
  }
  if (n?.type === 'FunctionInvocation') { // a text shorter than n is all of right(x, n)
    const f = functionOf(n);
    const [test, long, short] = f.name === 'iif' ? f.args : [];
    const [part, size] = [short && step(long), bare(test)];
    if (part?.name !== 'substring' || size?.type !== 'InequalityExpression' || size.text !== '>=' || signature(part.base) !== signature(short)) return null;
    const count = literal(kids(size)[1]);
    const from = bare(part.args?.[0]);
    const lengths = [kids(size)[0], kids(from)[0]].map(step);
    return from?.text === '-' && count > 0 && literal(kids(from)[1]) === count && lengths.every((l) => l?.name === 'length' && signature(l.base) === signature(short))
      ? { ...call('last', read(short), num(count)), textual: true, strict: true } : null;
  }
  const s = step(n);
  if (!s?.args) return null;
  if (sumOf(n)) return fold('sum-of', s.base);
  if (s.name === 'aggregate' && s.args.length === 1) {
    for (const [name, sign] of [['min-of', '<'], ['max-of', '>']]) if (is(s.args[0], pick(sign))) return fold(name, s.base);
  }
  if (s.name === 'log' && s.args.length === 1 && literal(s.args[0]) !== 10) return call('log-of', read(s.base), read(s.args[0]));
  if (s.name === 'toDecimal' && !s.args.length) { // the number a code or text stands for
    let base = s.base;
    for (const name of ['trim', 'toString']) { const inner = step(base); if (inner?.name === name) base = inner.base; }
    const x = read(base);
    const isNumber = (y) => y.k === 'num' || y.k === 'neg' || (y.k === 'call' && y.name === 'if' && y.args.slice(1).every(isNumber)); // a ticked option counts 1 or 0
    return isNumber(x) ? x : x.k === 'ref' && !NUMBER_TYPES.has(typeOf(x.name)?.type) ? call('number', ref(x.name)) : null;
  }
  if (s.name === 'trim' && !s.args.length) return { ...call('trimmed', read(s.base)), textual: true, strict: true };
  if (s.name === 'replace' && s.args.length === 2) return { ...call('replace-text', read(s.base), ...s.args.map(read)), textual: true, strict: true };
  if (s.name === 'substring' && s.args.length === 1) { // substring(length() - n): the last n
    const from = bare(s.args[0]);
    const [length, count] = from?.type === 'AdditiveExpression' && from.text === '-' ? [step(kids(from)[0]), literal(kids(from)[1])] : [];
    if (length?.name !== 'length' || !(count > 0) || signature(length.base) !== signature(s.base)) return null;
    const text = read(s.base);
    return { ...call('last', text, num(count)), textual: true, present: total(bin('>=', call('string-length', text), num(count))) };
  }
  return null;
}

