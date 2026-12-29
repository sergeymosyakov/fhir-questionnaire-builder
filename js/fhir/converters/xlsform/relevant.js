// ── FHIRPath condition → XLSForm `relevant`, only where it gives the same answer ──
// relevantFromFhirPath(expression, fp, ctx) → text | null.
// ctx: { typeOf(linkId) → { type, repeats, ack, codes, chain, parents }, repeatChain }
// Anything not surely the same is refused.
import { refusesRepeat } from './expr.js';

// A condition is kept as a pair: when FHIRPath says true, and when it says false. An unanswered question makes it
// neither, so a negation swaps the two instead of wrapping the text in not().
const cmp = (l, op, r) => ({ k: 'cmp', l, op, r });
const text = (s) => ({ k: 'text', s });
const and = (a, b) => (a && b ? { k: 'and', args: [a, b] } : null);
const or = (a, b) => (a && b ? { k: 'or', args: [a, b] } : null);
const not = (a) => (!a ? null : a.k === 'cmp' && (a.op === '=' || a.op === '!=') ? cmp(a.l, a.op === '=' ? '!=' : '=', a.r) : text(`not(${render(a)})`));
const pair = (t, f) => (t ? { t, f } : null);

function render(n, inside) {
  if (n.k === 'text') return n.s;
  if (n.k === 'cmp') return `${n.l} ${n.op} ${n.r}`;
  const s = n.args.map((a) => render(a, n.k)).join(` ${n.k} `);
  return inside && inside !== n.k ? `(${s})` : s;
}

const kids = (n) => n?.children || [];
// the node without the wrappers that change nothing: the entire expression, a term, brackets
const bare = (n) => (n && ['EntireExpression', 'TermExpression', 'ParenthesizedTerm'].includes(n.type) && kids(n).length === 1 ? bare(kids(n)[0]) : n);
const nameOf = (n) => (n?.type === 'Identifier' ? n.text : kids(n).map(nameOf).find(Boolean));
/** A name standing alone (`item`, `linkId`), not the start of a path or a call. */
function word(node) {
  const n = bare(node);
  const m = n?.type === 'InvocationTerm' ? kids(n)[0] : null;
  return m?.type === 'MemberInvocation' ? nameOf(m) : null;
}

/** `base.member` or `base.fn(args)` → { base, name, args | null }, else null. */
function step(node) {
  const n = bare(node);
  if (n?.type !== 'InvocationExpression') return null;
  const [base, inv] = kids(n);
  if (inv.type === 'MemberInvocation') return { base, name: nameOf(inv), args: null };
  if (inv.type !== 'FunctionInvocation') return null;
  const fn = kids(inv)[0];
  return { base, name: nameOf(fn), args: kids(kids(fn).find((c) => c.type === 'ParamList')) };
}

function literalOf(node) {
  let n = bare(node), sign = '';
  if (n?.type === 'PolarityExpression' && n.text === '-') { sign = '-'; n = bare(kids(n)[0]); }
  if (n?.type === 'InvocationTerm') {
    const inv = kids(n)[0];
    const fn = inv?.type === 'FunctionInvocation' ? kids(inv)[0] : null;
    return !sign && fn && nameOf(fn) === 'today' && kids(fn).length === 1 ? { type: 'today' } : null;
  }
  const l = n?.type === 'LiteralTerm' ? kids(n)[0] : null;
  if (l?.type === 'NumberLiteral') return { type: 'number', v: sign + l.text };
  if (sign || !l) return null;
  if (l.type === 'BooleanLiteral') return { type: 'boolean', v: l.text === 'true' };
  if (l.type === 'DateLiteral' || l.type === 'DateTimeLiteral') return /^@\d{4}-\d{2}-\d{2}$/.test(l.text) ? { type: 'date', v: l.text.slice(1) } : null;
  if (l.type !== 'StringLiteral') return null;
  const v = l.text.slice(1, -1);
  return v.includes('\\') && /\\(?!['\\])/.test(v) ? null : { type: 'string', v: v.replace(/\\(['\\])/g, '$1') };
}

// XPath has no escape inside a string: the other quote is used
const quoted = (s) => (!s.includes("'") ? `'${s}'` : !s.includes('"') ? `"${s}"` : null);

/** `where(linkId='x')` → 'x' */
export function linkIdOf(s) {
  const eq = s?.name === 'where' && s.args?.length === 1 ? bare(s.args[0]) : null;
  if (eq?.type !== 'EqualityExpression' || eq.text !== '=' || word(kids(eq)[0]) !== 'linkId') return null;
  const l = literalOf(kids(eq)[1]);
  return l?.type === 'string' ? l.v : null;
}

/** `%resource…answer` → the linkId of the question, or null. */
export function questionOf(node, ctx) {
  const last = step(node);
  if (last?.name !== 'answer' || last.args) return null;
  const where = step(last.base);
  const id = linkIdOf(where);
  if (id === null) return null;
  const parents = ctx.typeOf(id)?.parents;
  if (!parents) return null;
  let source = step(where.base);
  if (source?.name === 'repeat') {
    // repeat(item) goes down through groups, not into the items below an answer
    if (source.args?.length !== 1 || word(source.args[0]) !== 'item' || !isResource(source.base)) return null;
    return parents.every((p) => ctx.typeOf(p)?.type === 'group') ? id : null;
  }
  // `%resource.item.where(a).item.where(b)`, with `.answer.item` below a question: the chain has to be the real one
  const path = [id];
  for (;;) {
    if (source?.name !== 'item' || source.args) return null;
    let base = source.base;
    const answer = step(base);
    const viaAnswer = answer?.name === 'answer' && !answer.args;
    if (viaAnswer) base = answer.base;
    if (isResource(base)) { if (viaAnswer) return null; break; }
    const up = step(base);
    const upId = linkIdOf(up);
    if (upId === null || (ctx.typeOf(upId)?.type === 'group') === viaAnswer) return null;
    path.unshift(upId);
    source = step(up.base);
  }
  return [...parents, id].join('\u0000') === path.join('\u0000') ? id : null;
}

const isResource = (node) => { const n = bare(node); return n?.type === 'ExternalConstantTerm' && nameOf(n) === 'resource'; };

const VALUE_FIELDS = new Set(['value', 'valueString', 'valueUri', 'valueInteger', 'valueDecimal', 'valueDate', 'valueDateTime', 'valueTime', 'valueBoolean', 'valueCoding']);

/** An answer of one question, with the wrappers the importers write around it → { id, field, code, first, trimmed, asNumber, asText } */
function operand(node, ctx) {
  const n = bare(node);
  const id = questionOf(n, ctx);
  if (id !== null) return { id };
  const s = step(n);
  if (!s) return null;
  if (s.name === 'first' && s.args?.length === 0) {
    const joined = step(s.base); // x.combine('').first(): a missing text reads as ''
    if (joined?.name === 'combine' && joined.args?.length === 1 && literalOf(joined.args[0])?.v === '') {
      const x = operand(joined.base, ctx);
      return x && !x.asNumber && !x.trimmed ? { ...x, first: true, asText: true } : null;
    }
    const x = operand(s.base, ctx);
    return x && { ...x, first: true };
  }
  const x = operand(s.base, ctx);
  if (!x || x.asNumber) return null; // a number is the end of the path
  if ((x.asText || x.trimmed) && s.name !== 'toDecimal' && !(x.asText && s.name === 'trim')) return null; // the '' of a missing text has no members
  if (s.name === 'code' && !s.args) return x.code ? null : x.field === 'valueCoding' || x.field === 'value' ? { ...x, code: true } : null;
  if (!s.args) return !x.field && VALUE_FIELDS.has(s.name) ? { ...x, field: s.name } : null;
  if (s.name === 'select' && s.args.length === 1 && !x.field && bare(s.args[0])?.type === 'UnionExpression'
    && kids(bare(s.args[0])).map(word).sort().join() === 'valueDecimal,valueInteger') return { ...x, field: 'number' };
  if (s.args.length) return null;
  if (s.name === 'trim') return { ...x, trimmed: true };
  if (s.name === 'toDecimal') return { ...x, asNumber: true, asText: false }; // no text is no number: unanswered again
  if (s.name === 'toDate') return x.field && ctx.typeOf(x.id)?.type === 'date' ? x : null; // of the value: the answer itself converts to nothing
  return null;
}

const NUMBER_FIELDS = { integer: ['valueInteger'], decimal: ['valueDecimal'] };
const TEXT_TYPES = new Set(['string', 'text', 'url']);
const isCoded = (q) => q.type === 'choice' && !!q.codes?.length && q.codes.every(Boolean);
const isNumberText = (s) => /^\s*-?\d+(\.\d+)?\s*$/.test(s);
const readable = (id, q, ctx) => !!q && !/[{}]/.test(id) && !['group', 'display'].includes(q.type) && !refusesRepeat(q, ctx);

const ordering = (op) => !['=', '!='].includes(op);

/** `answer op literal` → pair, or null when XLSForm would read it differently. */
function comparison(x, op, lit, ctx) {
  const q = ctx.typeOf(x.id);
  if (!readable(x.id, q, ctx) || q.repeats) return null;
  // a number is read from a choice code only, and only when every code is one; white space is dropped only on the way there
  if (x.asNumber ? !(isCoded(q) && q.codes.every(isNumberText)) : x.trimmed) return null;
  if ((x.code && q.type !== 'choice') || (x.asText && (ordering(op) || !(TEXT_TYPES.has(q.type) || q.type === 'choice')))) return null;
  const ref = '${' + x.id + '}';
  const field = (...allowed) => !x.field || x.field === 'value' || allowed.includes(x.field);
  let r = null;
  if (q.type === 'integer' || q.type === 'decimal') {
    if (lit.type === 'number' && x.field && field('number', ...NUMBER_FIELDS[q.type]) && !x.code) r = lit.v;
  } else if (q.type === 'date') {
    if (x.field && field('valueDate')) r = lit.type === 'date' ? `date('${lit.v}')` : lit.type === 'today' ? 'today()' : null;
  } else if (TEXT_TYPES.has(q.type)) {
    if (x.field && field(q.type === 'url' ? 'valueUri' : 'valueString') && !ordering(op) && lit.type === 'string' && (lit.v !== '' || x.asText)) r = quoted(lit.v);
  } else if (q.type === 'choice') {
    const value = isCoded(q) && x.code; // other kinds of options are stored in ways a code does not tell
    if (value && x.asNumber && lit.type === 'number') r = lit.v;
    else if (value && !x.asNumber && !ordering(op) && lit.type === 'string' && (lit.v !== '' || x.asText)) r = quoted(lit.v);
  } else if (q.type === 'boolean') {
    if (x.field && field('valueBoolean') && !ordering(op) && lit.type === 'boolean') {
      const want = op === '=' ? lit.v : !lit.v;
      if (q.ack) return want ? pair(cmp(ref, '=', "'OK'"), null) : null; // an acknowledge is never "no"
      return pair(cmp(ref, '=', want ? "'yes'" : "'no'"), cmp(ref, '=', want ? "'no'" : "'yes'"));
    }
  }
  if (r === null) return null;
  if (r === "''" || x.asText) return pair(cmp(ref, op, r), cmp(ref, op === '=' ? '!=' : '=', r));
  // unanswered: neither true nor false, so `!=` and the false side of `=` also ask for an answer
  const differs = and(cmp(ref, '!=', "''"), cmp(ref, '!=', r));
  const INVERSE = { '<': '>=', '>=': '<', '>': '<=', '<=': '>' };
  if (op === '=') return pair(cmp(ref, '=', r), differs);
  if (op === '!=') return pair(differs, cmp(ref, '=', r));
  return pair(cmp(ref, op, r), cmp(ref, INVERSE[op], r));
}

/** `'code' in answer.valueCoding.code` */
function membership(node, ctx) {
  const [left, right] = kids(node);
  const lit = literalOf(left);
  const x = operand(right, ctx);
  const q = x && ctx.typeOf(x.id);
  if (lit?.type !== 'string' || !lit.v || !x?.code || x.asNumber || x.trimmed || (x.first && q.repeats) || !readable(x.id, q, ctx) || !isCoded(q)) return null;
  const v = quoted(lit.v);
  if (!v) return null;
  const is = q.repeats ? text(`selected(\${${x.id}}, ${v})`) : cmp('${' + x.id + '}', '=', v);
  return pair(is, not(is)); // nothing is in an empty answer: false, not unknown
}

function presence(target, negate, ctx) {
  const x = operand(target, ctx);
  const q = x && ctx.typeOf(x.id);
  // only the answer itself, or the value its type holds, exists when the question is answered; an unticked acknowledge is an answer here and none in XLSForm
  if (!x || !readable(x.id, q, ctx) || q.ack || x.asNumber || x.asText || x.trimmed) return null;
  const own = q.type === 'url' ? 'valueUri' : `value${q.type === 'text' ? 'String' : q.type[0].toUpperCase() + q.type.slice(1)}`;
  if (x.code || x.field === 'valueCoding') { if (!isCoded(q)) return null; }
  else if (x.field === 'number' ? !NUMBER_FIELDS[q.type] : x.field && x.field !== 'value' && x.field !== own) return null;
  const some = cmp('${' + x.id + '}', '!=', "''");
  return negate ? pair(not(some), some) : pair(some, not(some));
}

const SWAPPED = { '<': '>', '>': '<', '<=': '>=', '>=': '<=', '=': '=', '!=': '!=' };

function compare(node, ctx) {
  const [l, r] = kids(node);
  if (!Object.hasOwn(SWAPPED, node.text)) return null;
  const right = literalOf(r);
  if (right) { const x = operand(l, ctx); return x && comparison(x, node.text, right, ctx); }
  const left = literalOf(l);
  const x = left && operand(r, ctx);
  return x ? comparison(x, SWAPPED[node.text], left, ctx) : null;
}

function condition(node, ctx) {
  const n = bare(node);
  switch (n?.type) {
    case 'AndExpression': case 'OrExpression': {
      const [a, b] = kids(n).map((c) => condition(c, ctx));
      if (!a || !b || !['and', 'or'].includes(n.text)) return null; // xor has no XPath form
      const [join, dual] = n.text === 'and' ? [and, or] : [or, and];
      return pair(join(a.t, b.t), dual(a.f, b.f));
    }
    case 'EqualityExpression': case 'InequalityExpression': {
      if (n.text !== '~') return compare(n, ctx);
      const [x, y] = [condition(kids(n)[0], ctx), literalOf(kids(n)[1])]; // `c ~ true`: c is true; unknown counts as not
      return x && y?.v === true ? pair(x.t, not(x.t)) : null;
    }
    case 'MembershipExpression': return n.text === 'in' ? membership(n, ctx) : null;
    case 'InvocationExpression': return invocation(n, ctx);
    case 'InvocationTerm': return top(n, ctx);
    default: return null;
  }
}

function invocation(n, ctx) {
  const s = step(n);
  if (s?.name === 'not' && s.args?.length === 0) {
    const x = condition(s.base, ctx);
    return x && pair(x.f, x.t);
  }
  if ((s?.name === 'exists' || s?.name === 'empty') && s.args?.length === 0) return presence(s.base, s.name === 'empty', ctx);
  // a yes/no answer on its own
  const x = operand(n, ctx);
  return x && ctx.typeOf(x.id)?.type === 'boolean' ? comparison(x, '=', { type: 'boolean', v: true }, ctx) : null;
}

/** `iif(c, false, true)`: "c is not true", which also holds while c is unknown. */
function top(node, ctx) {
  const n = bare(node);
  const inv = n?.type === 'InvocationTerm' && kids(n)[0]?.type === 'FunctionInvocation' ? kids(kids(n)[0])[0] : null;
  if (!inv) return n?.type === 'InvocationTerm' ? null : condition(n, ctx);
  const args = kids(kids(inv).find((c) => c.type === 'ParamList'));
  if (nameOf(inv) !== 'iif' || args.length !== 3 || literalOf(args[1])?.v !== false || literalOf(args[2])?.v !== true) return null;
  const x = top(args[0], ctx);
  return x && pair(not(x.t), x.t);
}

export function relevantFromFhirPath(expression, fp, ctx) {
  if (!fp || typeof expression !== 'string') return null;
  let tree;
  try { tree = fp.parse(expression); } catch { return null; }
  const found = top(tree, ctx);
  return found ? render(found.t) : null;
}
