// ODM FormalExpression (an XPath subset naming items by OID) → FHIRPath, through the shared expression tree; null when it cannot be told.
import { parseExpr } from '../formula/parse-xpath.js';
import { toFhirPath, isBoolean, resultType } from '../formula/to-fhirpath.js';
import { linkIdsOf, refText, renameLinkIds, tiedTo, untied } from './xpath.js';
import { codeOf, quotedId } from '../formula/text.js';
import { bin, call, no, str, unquote } from '../formula/ast.js';
import { patternFromXPath } from '../formula/pattern.js';
import { compileRegex } from '../../safe-regex.js';
import { FHIR } from '../../urls/fhir.js';

const SCAN = /('(?:[^']|'')*'|"(?:[^"]|"")*"|\$\{[^}]*\})|([A-Za-z_][\w.-]*)(\s*\()?/g;
const XPATH = /^(xpath(\s*\d+(\.\d+)?)?)?$/i; // no Context is read as XPath; Python, SAS and the like are kept as text
const NUMERIC = ['integer', 'decimal'];
const SAME_KIND = (itemType, result) => (NUMERIC.includes(itemType) ? NUMERIC.includes(result) : itemType === result || (itemType === 'text' && result === 'string'));

/** The expression with each item OID (outside quotes) written as ${linkId}. */
export const bindOids = (text, linkIdOf) => text.replace(SCAN, (m, lit, id, call) => (lit ?? (!call && linkIdOf(id) ? `\${${linkIdOf(id)}}` : m)));

const FHIRPATH = /^fhirpath$/i;
export const isXPath = (f) => XPATH.test(f.context);
export const isFhirPath = (f) => FHIRPATH.test(f.context);
/** Formal expressions about the item `from` for its copy `to`; those in other languages that name it are left out. */
export function formalFor(formal, from, to) {
  const ref = refText(to);
  const inXPath = (text) => text.replace(SCAN, (m, lit, id, fn) => (lit === `\${${from}}` || (id === from && !fn) ? ref : m));
  const names = (text) => text.includes(from);
  const xpath = formal.find((f) => XPATH.test(f.context));
  return formal.flatMap((f) => {
    if (FHIRPATH.test(f.context)) {
      const own = untied(f.text, xpath?.text);
      const text = renameLinkIds(own.text, (id) => (id === from ? to : null));
      return [{ ...f, text: !own.marked ? text : tiedTo(!xpath ? null : own.holds && ref ? inXPath(xpath.text) : '', text) }];
    }
    if (!names(f.text)) return [f];
    return XPATH.test(f.context) && ref ? [{ ...f, text: inXPath(f.text) }] : [];
  });
}
/** The first formal expression written in XPath, or undefined. */
export const xpathOf = (def) => (def?.formal || []).find((f) => XPATH.test(f.context));

// `matches` is what XPath 2.0 calls the `regex` of ODK; `raw` is the pattern as the builder's own field reads it
const asRead = (n) => {
  if (n?.k === 'bin') return bin(n.op, asRead(n.l), asRead(n.r));
  if (n?.k === 'neg') return { ...n, e: asRead(n.e) };
  if (n?.k !== 'call') return n;
  const args = n.args.map(asRead);
  const [, pattern] = args;
  if (n.name === 'regex' && pattern?.k === 'str') return call('matches', args[0], { ...pattern, raw: pattern.v });
  if (n.name !== 'matches') return call(n.name, ...args);
  if (args.length !== 2) no(); // flags
  if (pattern.k !== 'str') return call('matches', ...args);
  const made = patternFromXPath(pattern.v) ?? no();
  return call('matches', args[0], { ...str(made.text), raw: made.plain ? pattern.v : undefined });
};

// ctx: { linkIdOf(oid), typeOf(linkId), repeatChain, self? (the item a calculation is for) }
function parsed(def, ctx) {
  const f = xpathOf(def);
  const own = (def?.formal || []).find((x) => FHIRPATH.test(x.context));
  const twin = own && untied(own.text, f?.text); // beside an XPath, the FHIRPath of this builder counts while that XPath is as it was written
  if (own && (!f || twin.holds)) return { fhirpath: twin.text, marked: twin.marked };
  if (!f) return { reason: def?.formal?.length ? `it is written in ${def.formal[0].context || 'an unknown language'}, not XPath or FHIRPath` : 'it has no formal expression' };
  let ast = null;
  try { ast = asRead(parseExpr(bindOids(f.text, ctx.linkIdOf))); } catch { /* a pattern FHIRPath cannot say */ }
  const spare = own && !twin.marked ? own.text : undefined; // another program's pair
  return { ast, spare, reason: 'the expression is outside what can be translated' };
}

/** Does the expression yield true or false: a test, a yes/no answer, or a choice between such? */
const logical = (n, typeOf) => isBoolean(n) || (n.k === 'ref' && typeOf(n.name)?.type === 'boolean')
  || (n.k === 'call' && n.name === 'if' && n.args.length === 3 && n.args.slice(1).every((x) => (x.k === 'str' && x.v === '') || logical(x, typeOf)));
const orSpare = (p, r) => (r.fp || p.spare === undefined ? r : { fp: p.spare });

/** A calculation: FHIRPath for the item `ctx.self`, whose answer type it must match. */
export function methodPath(def, itemType, ctx) {
  const p = parsed(def, ctx);
  if (p.fhirpath) return { fp: p.fhirpath };
  if (!p.ast) return orSpare(p, { reason: p.reason });
  const rt = resultType(p.ast, ctx.typeOf);
  const fits = itemType === 'boolean' ? logical(p.ast, ctx.typeOf) : rt && SAME_KIND(itemType, rt);
  if (!fits) return orSpare(p, { reason: `its result is not a ${itemType}` });
  const fp = toFhirPath(p.ast, { typeOf: ctx.typeOf, self: ctx.self, repeatChain: ctx.repeatChain, blanks: rt !== 'string' });
  return orSpare(p, fp ? { fp } : { reason: 'the expression is outside what can be translated' });
}

/** Does every bracket opened in it close in it? */
function closes(fp) {
  let depth = 0;
  for (const c of codeOf(fp)) if (c === '(') depth += 1; else if (c === ')' && (depth -= 1) < 0) return false;
  return depth === 0;
}

/** A collection exception: FHIRPath that is true while the item is shown (the item is not collected while the condition is true). */
export function conditionPath(def, ctx) {
  const p = parsed(def, ctx);
  const holding = (fp) => ({ fp: `((${fp}) ~ true).not()` }); // an empty condition does not exclude
  // the show-when expression inside the exception is the one to come back
  const inner = p.fhirpath && /^\(\(([^]*)\) ~ true\)\.not\(\)$/.exec(p.fhirpath)?.[1].trim();
  if (inner && closes(inner)) return { fp: inner };
  if (p.fhirpath) return holding(p.fhirpath);
  const fp = p.ast && isBoolean(p.ast) && toFhirPath(p.ast, { typeOf: ctx.typeOf, repeatChain: ctx.repeatChain });
  if (fp || p.spare !== undefined) return holding(fp || p.spare);
  return { reason: p.ast && !isBoolean(p.ast) ? 'it is not a true/false condition' : p.reason };
}

/** The answers of the question `linkId`. */
export const rows = (linkId) => `%resource.repeat(item).where(linkId='${quotedId(linkId)}').answer`;

/** Questions whose text a pattern or a minimum length is about, and where their answer is. */
export const LIMITED = new Map([['string', 'valueString'], ['text', 'valueString'], ['url', 'valueUri']]);
/** A limit { url, value } as the rule it is; an empty answer passes. */
export const limitPath = (linkId, type, { url, value }) => `${rows(linkId)}.empty() or ${rows(linkId)}.first().${LIMITED.get(type)}.${url === FHIR.regex ? `matches('${quotedId(value)}')` : `length() >= ${value}`}`;

const isBlank = (n) => n.k === 'str' && n.v === '';
const isSelf = (n, self) => n.k === 'self' || (n.k === 'ref' && n.name === self);
/** `x = '' or test` about the question itself → test, else null. */
const pastBlank = (n, self) => (n.k === 'bin' && n.op === 'or' && n.l.k === 'bin' && n.l.op === '=' && isSelf(n.l.l, self) && isBlank(n.l.r) ? n.r : null);

function limitOfTree(tree, { self, type }) {
  if (!LIMITED.has(type)) return undefined;
  const test = pastBlank(tree, self) ?? tree;
  if (test.k === 'call' && test.name === 'matches' && test.args.length === 2 && isSelf(test.args[0], self) && compileRegex(test.args[1].raw)) return { url: FHIR.regex, value: test.args[1].raw };
  const atLeast = test.k === 'bin' && test.op === '>=' && test.l.k === 'call' && test.l.name === 'string-length' && test.l.args.length === 1 && isSelf(test.l.args[0], self);
  return atLeast && test.r.k === 'num' && /^[1-9]\d{0,8}$/.test(test.r.v) ? { url: FHIR.minLength, value: Number(test.r.v) } : undefined;
}
function limitOfPath(fp, { self, type }) {
  if (!LIMITED.has(type)) return undefined;
  const [, length, pattern] = /(?:\.length\(\) >= ([1-9]\d{0,8})|\.matches\(('(?:[^'\\]|\\[^])*')\))$/.exec(fp) ?? [];
  const limit = length ? { url: FHIR.minLength, value: Number(length) } : pattern && { url: FHIR.regex, value: unquote(pattern) };
  return limit && limitPath(self, type, limit) === fp ? limit : undefined;
}

/** A FHIRPath check of another program: ODM checks a value, so none is no error. */
const judged = (fp, self) => (fp.startsWith(`${rows(self)}.empty() or `) ? fp : `${rows(self)}.empty() or (${fp}${fp.includes('//') ? '\n' : ''})`);

/** A check of the item `ctx.self`: { fp: true for a valid answer (an empty one is not judged), limit?: the pattern or minimum length it is }.
 *  ctx.own(linkId): the question a FHIRPath of the file means by the item itself, or null. */
export function checkPath(def, ctx) {
  const p = parsed(def, { ...ctx, linkIdOf: (oid) => ctx.own?.(oid) ?? ctx.linkIdOf(oid) });
  const spare = (r) => { const { fp } = orSpare(p, r); return fp ? { fp: judged(fp, ctx.self) } : r; };
  if (p.fhirpath) {
    const fp = ctx.own && linkIdsOf(p.fhirpath)?.some((id) => ctx.own(id) !== null) ? renameLinkIds(p.fhirpath, ctx.own) : p.fhirpath;
    return { fp: p.marked ? fp : judged(fp, ctx.self), limit: limitOfPath(fp, ctx) };
  }
  if (!p.ast) return spare({ reason: p.reason });
  if (!isBoolean(p.ast)) return spare({ reason: 'it is not a true/false condition' });
  const fp = toFhirPath(p.ast, { typeOf: ctx.typeOf, self: ctx.self, repeatChain: ctx.repeatChain });
  if (!fp) return spare({ reason: 'the expression is outside what can be translated' });
  return { fp: pastBlank(p.ast, ctx.self) ? fp : `${rows(ctx.self)}.empty() or ${fp}`, limit: limitOfTree(p.ast, ctx) };
}
