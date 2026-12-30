// ODM FormalExpression (an XPath subset naming items by OID) → FHIRPath, through the shared expression tree; null when it cannot be told.
import { parseExpr } from '../formula/parse-xpath.js';
import { toFhirPath, isBoolean, resultType } from '../formula/to-fhirpath.js';
import { untied } from './xpath.js';
import { codeOf } from '../formula/text.js';

const SCAN = /('(?:[^']|'')*'|"(?:[^"]|"")*"|\$\{[^}]*\})|([A-Za-z_][\w.-]*)(\s*\()?/g;
const XPATH = /^(xpath(\s*\d+(\.\d+)?)?)?$/i; // no Context is read as XPath; Python, SAS and the like are kept as text
const NUMERIC = ['integer', 'decimal'];
const SAME_KIND = (itemType, result) => (NUMERIC.includes(itemType) ? NUMERIC.includes(result) : itemType === result || (itemType === 'text' && result === 'string'));

/** The expression with each item OID (outside quotes) written as ${linkId}. */
export const bindOids = (text, linkIdOf) => text.replace(SCAN, (m, lit, id, call) => (lit ?? (!call && linkIdOf(id) ? `\${${linkIdOf(id)}}` : m)));

const FHIRPATH = /^fhirpath$/i;
/** The first formal expression written in XPath, or undefined. */
export const xpathOf = (def) => (def?.formal || []).find((f) => XPATH.test(f.context));

// ctx: { linkIdOf(oid), typeOf(linkId), repeatChain, self? (the item a calculation is for) }
function parsed(def, ctx) {
  const f = xpathOf(def);
  const own = (def?.formal || []).find((x) => FHIRPATH.test(x.context));
  const twin = own && untied(own.text, f?.text); // beside an XPath, the FHIRPath of this builder counts while that XPath is as it was written
  if (own && (!f || twin.holds)) return { fhirpath: twin.text };
  if (!f) return { reason: def?.formal?.length ? `it is written in ${def.formal[0].context || 'an unknown language'}, not XPath or FHIRPath` : 'it has no formal expression' };
  const ast = parseExpr(bindOids(f.text, ctx.linkIdOf));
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
