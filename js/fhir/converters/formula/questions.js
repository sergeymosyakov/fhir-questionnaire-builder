// ── Which question a FHIRPath names: `%resource…where(linkId='x').answer` → 'x' ──
import { FHIR } from '../../urls/fhir.js';
import { no } from './ast.js';

// A question inside a repeat is read per entry only from a row that sits in the same repeat (or deeper): from anywhere else it would be ambiguous.
export const refusesRepeat = (q, ctx) => !!q?.inRepeat && (!!ctx.noRepeatRefs || (!!ctx.repeatChain && !(Array.isArray(q.chain) && q.chain.every((g, i) => ctx.repeatChain[i] === g))));

// stricter than those of ast.js: a member of a constant and a name in backticks are not looked through
export const kids = (n) => n?.children || [];
// the node without the wrappers that change nothing: the entire expression, a term, brackets
export const bare = (n) => (n && ['EntireExpression', 'TermExpression', 'ParenthesizedTerm'].includes(n.type) && kids(n).length === 1 ? bare(kids(n)[0]) : n);
export const nameOf = (n) => (n?.type === 'Identifier' ? n.text : kids(n).map(nameOf).find(Boolean));
/** A name standing alone (`item`, `linkId`), not the start of a path or a call. */
export function word(node) {
  const n = bare(node);
  const m = n?.type === 'InvocationTerm' ? kids(n)[0] : null;
  return m?.type === 'MemberInvocation' ? nameOf(m) : null;
}

/** `base.member` or `base.fn(args)` → { base, name, args | null }, else null. */
export function step(node) {
  const n = bare(node);
  if (n?.type !== 'InvocationExpression') return null;
  const [base, inv] = kids(n);
  if (inv.type === 'MemberInvocation') return { base, name: nameOf(inv), args: null };
  if (inv.type !== 'FunctionInvocation') return null;
  const fn = kids(inv)[0];
  return { base, name: nameOf(fn), args: kids(kids(fn).find((c) => c.type === 'ParamList')) };
}

export function literalOf(node) {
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

/** `where(linkId='x')` → 'x' */
export function linkIdOf(s) {
  const eq = s?.name === 'where' && s.args?.length === 1 ? bare(s.args[0]) : null;
  if (eq?.type !== 'EqualityExpression' || eq.text !== '=' || word(kids(eq)[0]) !== 'linkId') return null;
  const l = literalOf(kids(eq)[1]);
  return l?.type === 'string' ? l.v : null;
}

// inside `${g}[…]` a name of that group means the entry at hand: ODK has no words there for all entries
const ofEveryEntry = (id, ctx) => !!ctx.within?.some((g) => id === g || ctx.typeOf(id)?.chain?.includes(g));

/** `%resource…answer` → the linkId of the question, or null. */
export function questionOf(node, ctx) {
  const last = step(node);
  if (last?.name !== 'answer' || last.args) return null;
  const where = step(last.base);
  const id = linkIdOf(where);
  if (id === null) return null;
  const parents = ctx.typeOf(id)?.parents;
  if (!parents) return null;
  if (ofEveryEntry(id, ctx)) no();
  let source = step(where.base);
  if (isEverything(source)) return id;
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

/** `%resource…where(linkId='g')` of a repeating group → 'g', else null. */
export function groupOf(node, ctx) {
  const where = step(node);
  const id = linkIdOf(where);
  const q = id === null ? null : ctx.typeOf(id);
  if (q?.type !== 'group') return null;
  if (ofEveryEntry(id, ctx)) no();
  const source = step(where.base);
  if (isEverything(source)) return id;
  if (source?.name === 'repeat') return source.args?.length === 1 && word(source.args[0]) === 'item' && isResource(source.base) && q.parents?.every((p) => ctx.typeOf(p)?.type === 'group') ? id : null;
  // `%resource.item.where(linkId='outer').item`: the groups around it, all of them
  const path = [];
  for (let at = source; ;) {
    if (at?.name !== 'item' || at.args) return null;
    if (isResource(at.base)) return path.join('\u0000') === (q.parents ?? []).join('\u0000') ? id : null;
    const up = step(at.base);
    if (linkIdOf(up) === null) return null;
    path.unshift(linkIdOf(up));
    at = step(up.base);
  }
}

/** `item.where(linkId='a').answer` or `repeat(item).where(linkId='a').answer` read for one entry of the repeat `ctx.entry` → 'a', else null. */
export function entryQuestionOf(node, ctx) {
  const last = step(node);
  if (last?.name !== 'answer' || last.args) return null;
  const where = step(last.base);
  const id = linkIdOf(where);
  const q = id === null ? null : ctx.typeOf(id);
  if (!q?.parents || q.chain?.at(-1) !== ctx.entry) return null;
  const below = q.parents.slice(q.parents.indexOf(ctx.entry) + 1);
  if (!below.every((p) => ctx.typeOf(p)?.type === 'group')) return null;
  const call = bare(where.base);
  const fn = call?.type === 'InvocationTerm' && kids(call)[0]?.type === 'FunctionInvocation' ? kids(kids(call)[0])[0] : null;
  if (fn) { const args = kids(kids(fn).find((c) => c.type === 'ParamList')); return nameOf(fn) === 'repeat' && args.length === 1 && word(args[0]) === 'item' ? id : null; }
  const path = [];
  let source = where.base;
  while (word(source) !== 'item') {
    const s = step(source);
    const up = s?.name === 'item' && !s.args ? step(s.base) : null;
    const upId = linkIdOf(up);
    if (upId === null) return null;
    path.unshift(upId);
    source = up.base;
  }
  return path.join('\u0000') === below.join('\u0000') ? id : null;
}

/** `%resource.descendants()` */
export const isEveryNode = (s) => s?.name === 'descendants' && s.args?.length === 0 && isResource(s.base);
/** `%resource.descendants().where(linkId.exists())`: only what is an item */
export function isEveryItem(s) {
  const has = s?.name === 'where' && s.args?.length === 1 && isEveryNode(step(s.base)) ? step(s.args[0]) : null;
  return has?.name === 'exists' && !has.args?.length && word(has.base) === 'linkId';
}
const isEverything = (s) => isEveryNode(s) || isEveryItem(s);
const isResource = (node) => { const n = bare(node); return n?.type === 'ExternalConstantTerm' && nameOf(n) === 'resource'; };

/** linkId → what a formula has to know of a question; `more(item)` adds what one format knows. */
export function questionTypes(items, more = () => ({})) {
  const types = new Map();
  const walk = (list, chain, parents) => {
    for (const i of list || []) {
      types.set(i.linkId, { type: i.type, repeats: !!i.repeats, inRepeat: chain.length > 0, chain, parents, textOptions: !!i.answerOption?.length && i.answerOption.every((o) => o.valueString !== undefined), codes: (i.answerOption || []).map((o) => String(o.valueCoding?.code ?? '')), ...more(i) });
      walk(i.item, i.type === 'group' && i.repeats ? [...chain, i.linkId] : chain, [...parents, i.linkId]);
    }
  };
  walk(items, [], []);
  return types;
}

const isWeight = (e) => e.url === FHIR.ordinalValue || e.url === FHIR.itemWeight;
/** The score of an answer option, or undefined. */
export const weightOf = (o) => [...(o.valueCoding?.extension || []), ...(o.extension || [])].find(isWeight)?.valueDecimal;
/** Has an answer option anything beside its score? */
export const hasMoreThanWeight = (o) => [...(o.valueCoding?.extension || []), ...(o.extension || [])].some((e, i) => i > 0 || !isWeight(e) || e.valueDecimal === undefined);

/** Every question with what a filter over items can ask about it. */
export function listQuestions(items, out = []) {
  for (const i of items || []) {
    if (i.type !== 'group' && i.type !== 'display') {
      out.push({ linkId: i.linkId, text: i.text, type: i.type, repeats: !!i.repeats,
        options: (i.answerOption || []).filter((o) => o.valueCoding?.code !== undefined).map((o) => ({ code: String(o.valueCoding.code), weight: weightOf(o) })) });
    }
    listQuestions(i.item, out);
  }
  return out;
}
