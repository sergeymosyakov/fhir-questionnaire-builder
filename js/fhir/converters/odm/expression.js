// ODM FormalExpression (an XPath subset naming items by OID) → FHIRPath, through the shared expression tree; null when it cannot be told.
import { parseExpr } from '../formula/parse-xpath.js';
import { toFhirPath, isBoolean, resultType } from '../formula/to-fhirpath.js';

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
  const own = !f && (def?.formal || []).find((x) => FHIRPATH.test(x.context)); // written in FHIRPath (as this builder writes its own): used as it is
  if (own) return { fhirpath: own.text };
  if (!f) return { reason: def?.formal?.length ? `it is written in ${def.formal[0].context || 'an unknown language'}, not XPath or FHIRPath` : 'it has no formal expression' };
  const ast = parseExpr(bindOids(f.text, ctx.linkIdOf));
  return ast ? { ast, text: f.text } : { reason: 'the expression is outside what can be translated' };
}

/** A calculation: FHIRPath for the item `ctx.self`, whose answer type it must match. */
export function methodPath(def, itemType, ctx) {
  const p = parsed(def, ctx);
  if (p.fhirpath) return { fp: p.fhirpath };
  if (!p.ast) return p;
  const rt = resultType(p.ast, ctx.typeOf);
  if (!rt || !SAME_KIND(itemType, rt)) return { reason: `its result is not a ${itemType}` };
  const fp = toFhirPath(p.ast, { typeOf: ctx.typeOf, self: ctx.self, repeatChain: ctx.repeatChain });
  return fp ? { fp } : { reason: 'the expression is outside what can be translated' };
}

/** A collection exception: FHIRPath that is true while the item is shown (the item is not collected while the condition is true). */
export function conditionPath(def, ctx) {
  const p = parsed(def, ctx);
  if (p.fhirpath) return { fp: `((${p.fhirpath}) ~ true).not()` };
  if (!p.ast) return p;
  if (!isBoolean(p.ast)) return { reason: 'it is not a true/false condition' };
  const fp = toFhirPath(p.ast, { typeOf: ctx.typeOf, repeatChain: ctx.repeatChain });
  return fp ? { fp: `((${fp}) ~ true).not()` } : { reason: 'the expression is outside what can be translated' }; // an empty condition does not exclude
}
