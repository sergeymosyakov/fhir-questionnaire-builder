// ── FHIRPath is empty when a value is missing; XPath answers anyway: "true", "false" and the guards are spelled out ──
// Works on the expression tree. A node marked `total` is never empty and is read as it stands.
import { ref, num, bin, call, EMPTY, blankGuard } from './ast.js';

const ARITHMETIC = new Set(['+', '-', '*', 'div', 'mod']);
const COMPARE = new Set(['=', '!=', '<', '>', '<=', '>=']);
// functions that have no value when an argument has none
const THROUGH = new Set(['round', 'pow', 'int', 'string', 'substr', 'string-length', 'number', 'abs', 'sqrt', 'floor', 'ceiling', 'exp', 'log', 'log10', 'log-of']);
const TEXT_PART = new Set(['substr', 'translate', 'string', 'trimmed', 'replace-text']); // of a missing text: '' too
const LOGS = new Set(['log', 'log10', 'log-of']);
const TESTS = new Set(['starts-with', 'contains', 'regex']);

export const total = (node) => ({ ...node, total: true });
const compares = (x) => x.k === 'bin' && COMPARE.has(x.op);
const joins = (x) => x.k === 'bin' && (x.op === 'and' || x.op === 'or');
const through = (x) => x.k === 'call' && (x.strict || THROUGH.has(x.name));
const andAll = (list) => {
  const seen = new Map(list.map((x) => [JSON.stringify(x), x]));
  return [...seen.values()].reduce((l, r) => (l ? bin('and', l, r) : r), null) ?? call('true');
};
const divides = (x) => (x.op === 'div' || x.op === 'mod') && !(x.r.k === 'num' && Number(x.r.v) !== 0);

/** Where a function has no value although its argument has one: the root of a negative number, a part after the end of a text. */
function outside(x) {
  if (x.k !== 'call') return null;
  if (x.name === 'sqrt') return bin('<', x.args[0], num(0));
  if (LOGS.has(x.name)) return bin('<=', x.args[0], num(0));
  return x.name === 'substr' && x.mayEnd ? bin('<=', call('string-length', x.args[0]), x.args[1]) : null;
}
const inside = (x) => { const out = outside(x); return out ? [total(bin(out.op === '<' ? '>=' : '>', out.l, out.r))] : []; };

/** What has to hold for `x` to have a value; [] when it always has one. */
export function needs(x) {
  if (x.present) return [x.present];
  if (x === EMPTY) return [total(call('false'))];
  if (x.total) return [];
  if (x.k === 'ref') return [total(bin('!=', ref(x.name), EMPTY))];
  if (x.k === 'neg') return needs(x.e);
  if (x.k === 'bin' && ARITHMETIC.has(x.op)) return [...needs(x.l), ...needs(x.r), ...(divides(x) ? [total(bin('!=', x.r, num(0)))] : [])];
  // a condition is a value too: a comparison inside another, `.exists()` of one
  if (compares(x)) return [...needs(x.l), ...needs(x.r)];
  if (joins(x)) return unknowable(x) ? [total(bin('or', isTrue(x), isFalse(x)))] : [];
  if (x.k === 'call' && x.name === 'not') return needs(x.args[0]);
  if (through(x) || (x.k === 'call' && TESTS.has(x.name))) return [...x.args.flatMap(needs), ...inside(x)];
  if (x.k === 'call' && x.name === 'if') {
    const [c, a, b] = x.args;
    if (a === EMPTY) return [total(andAll([call('not', isTrue(c)), ...needs(b)]))];
    const [first, second] = [needs(a), needs(b)];
    if (!first.length && !second.length) return [];
    const when = isTrue(c);
    if (b === EMPTY) return [total(andAll([when, ...first]))];
    return [total(bin('or', andAll([when, ...first]), andAll([call('not', when), ...second])))];
  }
  return [];
}

// does the XPath comparison pass on a missing value? "" = "", "" != "a", 0 = 0 for the length of nothing
const zeroes = (x) => !!x.present || (x.k === 'call' && x.name === 'string-length') || (through(x) && x.args.some(zeroes)) || (x.k === 'call' && x.name === 'if' && x.args.slice(1).some(zeroes)) || (x.k === 'bin' && (divides(x) || zeroes(x.l) || zeroes(x.r))) || (x.k === 'neg' && zeroes(x.e));
const literal = (x) => x.k === 'num' || (x.k === 'str' && x.v !== '');
// `explicit`: the format may take a missing value for 0 or "" (REDCap does in some versions), so only `ref = literal` is safe
const plain = (x) => x.k === 'ref' || literal(x);
const leaks = (x) => (x.explicit && !(x.op === '=' && plain(x.l) && plain(x.r))) || x.op === '!=' || (x.op === '=' && !literal(x.l) && !literal(x.r)) || zeroes(x.l) || zeroes(x.r);

/** The XPath that holds exactly when the FHIRPath is true. */
export function isTrue(x) {
  if (x === EMPTY) return call('false');
  if (x.total) return x;
  if (joins(x)) return bin(x.op, isTrue(x.l), isTrue(x.r));
  if (compares(x)) return leaks(x) ? andAll([...needs(x.l), ...needs(x.r), x]) : x;
  if (x.k === 'call' && x.name === 'not') return isFalse(x.args[0]);
  if (x.k === 'call' && TESTS.has(x.name)) return andAll([...x.args.flatMap(needs), x]);
  if (x.k === 'call' && x.name === 'if') {
    const [c, a, b] = x.args;
    const when = isTrue(c);
    return b === EMPTY ? andAll([when, isTrue(a)]) : bin('or', andAll([when, isTrue(a)]), andAll([call('not', when), isTrue(b)]));
  }
  return x;
}

/** The XPath that holds exactly when the FHIRPath is false (not when it is empty). */
export function isFalse(x) {
  if (x === EMPTY) return call('false');
  if (x.total) return call('not', x);
  if (joins(x)) return bin(x.op === 'and' ? 'or' : 'and', isFalse(x.l), isFalse(x.r));
  if (compares(x)) return andAll([...needs(x.l), ...needs(x.r), call('not', x)]);
  if (x.k === 'call' && x.name === 'not') return isTrue(x.args[0]);
  if (x.k === 'call' && TESTS.has(x.name)) return andAll([...x.args.flatMap(needs), call('not', x)]);
  if (x.k === 'call' && x.name === 'if') {
    const [c, a, b] = x.args;
    const when = isTrue(c);
    return b === EMPTY ? andAll([when, isFalse(a)]) : bin('or', andAll([when, isFalse(a)]), andAll([call('not', when), isFalse(b)]));
  }
  if (x.k === 'call' && (x.name === 'true' || x.name === 'false')) return call(x.name === 'true' ? 'false' : 'true');
  return call('not', x);
}

/** Can the condition be neither true nor false? */
function unknowable(x) {
  if (x === EMPTY) return true;
  if (x.total) return false;
  if (joins(x)) return unknowable(x.l) || unknowable(x.r);
  if (compares(x)) return needs(x.l).length + needs(x.r).length > 0;
  if (x.k === 'call' && x.name === 'not') return unknowable(x.args[0]);
  if (x.k === 'call' && TESTS.has(x.name)) return x.args.flatMap(needs).length > 0;
  if (x.k === 'call' && x.name === 'if') return unknowable(x.args[1]) || unknowable(x.args[2]);
  return false;
}

/** A calculated condition as 'yes' / 'no', and nothing where the FHIRPath is empty. */
export function yesNoValue(x) {
  const yes = call('if', isTrue(x), { k: 'str', v: 'yes' }, { k: 'str', v: 'no' });
  if (!unknowable(x)) return yes;
  // one comparison: empty when a value it reads is
  if (compares(x)) return guardedBy(x, call('if', x, { k: 'str', v: 'yes' }, { k: 'str', v: 'no' }));
  return call('if', isTrue(x), { k: 'str', v: 'yes' }, call('if', isFalse(x), { k: 'str', v: 'no' }, EMPTY));
}

/** A calculated value, empty where the FHIRPath is. */
export function guarded(a) {
  if (a === EMPTY || a.total) return a; // a total value is never empty
  if (a.k === 'call' && a.name === 'if' && !a.present) return call('if', a.args[0], guarded(a.args[1]), guarded(a.args[2]));
  return guardedBy(a, a);
}

// `join('', ${a}) = ''` reads better than not(join() != '')
const missing = (present) => (present.k === 'bin' && present.l.name === 'join' ? bin('=', present.l, EMPTY) : call('not', present));

/** `body`, or nothing when a value `test` reads is missing or it divides by zero. */
function guardedBy(test, body) {
  const refs = new Set();
  const divisors = [];
  const sums = [];
  const outsides = [];
  const walk = (x, joined = false) => { // joined: read by something that has a value for '' as well
    if (x.present) sums.push(x.present);
    else if (x.total) return;
    else if (x.k === 'ref') refs.add(x.name);
    else if (x.k === 'neg') walk(x.e, true);
    else if (blankGuard(x)) { walk(x.args[0].l); walk(x.args[2]); }
    else if (through(x)) {
      x.args.forEach((a) => walk(a, joined || !TEXT_PART.has(x.name)));
      const out = outside(x);
      if (out && (joined || x.name !== 'substr')) outsides.push(out);
    }
    else if (x.k === 'bin' && (ARITHMETIC.has(x.op) || compares(x))) {
      walk(x.l, true); walk(x.r, true);
      if (divides(x)) divisors.push(x.r);
    } else sums.push(...needs(x)); // a choice of values, or a condition read as a value
  };
  walk(test);
  const tests = [...[...refs].map((r) => bin('=', ref(r), EMPTY)), ...sums.map(missing), ...divisors.map((d) => bin('=', d, num(0))), ...outsides];
  return tests.length ? call('if', tests.reduce((l, r) => bin('or', l, r)), EMPTY, body) : body;
}
