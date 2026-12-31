// ── A builder formula as the XPath of an ODM FormalExpression, and the mark that ties the FHIRPath written beside it to that XPath ──
import { treeFromFhirPath, asCondition } from '../formula/from-fhirpath.js';
import { printExpr } from '../formula/print-xpath.js';
import { isTrue, guarded, yesNoValue } from '../formula/truth.js';
import { bin, call, literal, no, step, str, unquote } from '../formula/ast.js';
import { codeOf, quotedId } from '../formula/text.js';
import { questionTypes, listQuestions } from '../formula/questions.js';
import { inputVariables } from '../formula/inputs.js';
import { askBoxes, describeAnswers } from './answers.js';
import { xpathPattern } from '../formula/pattern.js';
import { fingerprintOfValue } from '../stored-original.js';
import { FHIR } from '../../urls/fhir.js';

const MAX_LENGTH = 32000;
const RESERVED = new Set(['and', 'or', 'div', 'mod']);

/** An item in an expression: its OID, or ${OID} where XPath would not read that as one name; null when neither can say it. */
export const refText = (oid) => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(oid) && !RESERVED.has(oid) ? oid : oid.includes('}') ? null : `\${${oid}}`);

export const definitionsOf = (node) => new Map((node.extension || []).map((e) => (e?.url === FHIR.variable ? e.valueExpression : null))
  .filter((v) => v?.name && typeof v.expression === 'string' && (v.language ?? 'text/fhirpath') === 'text/fhirpath').map((v) => [v.name, v.expression]));

/** What formulas know about the questionnaire: its questions, the variables it defines, and the ones it only reads. */
export function formulaContext(q) {
  const types = questionTypes(q.item);
  // declared with no value (`{}`), it is supplied from outside as well
  const inputs = inputVariables({ ...q, extension: q.extension ?? [] }, (name) => types.has(name)).filter((v) => v.source === undefined || v.source.trim() === '{}');
  const asked = new Set(inputs.map((v) => v.name));
  const own = new Map(); // linkId → the variables of the item itself
  const walk = (items) => { for (const i of items || []) { const map = definitionsOf(i); if (map.size) own.set(i.linkId, map); walk(i.item); } };
  walk(q.item);
  const definitions = new Map([...definitionsOf(q)].filter(([name]) => !asked.has(name)));
  const variables = new Map(inputs.map((v) => [v.name, v.kind]));
  const questions = describeAnswers(q.item, types, listQuestions(q.item));
  return {
    /** What a formula of this item may read; `local`: variables of the item and its groups, which hide those of the form. */
    of: (item) => {
      const local = new Map([...(types.get(item.linkId)?.parents ?? []), item.linkId].flatMap((id) => [...(own.get(id) ?? [])]));
      const base = { typeOf: (id) => types.get(id), questions: () => questions, repeatChain: types.get(item.linkId)?.chain ?? [], local };
      return { ...base, definitions: new Map([...definitions, ...local]), variables: new Map([...variables].filter(([name]) => !local.has(name))) };
    },
    inputs, definitions,
    /** How a question with several answers is written (see shapeOf() in answers.js). */
    shapeOf: (linkId) => types.get(linkId)?.shape ?? null,
  };
}

const TRUTH = { yes: 'true', no: 'false' };
const ORDER = new Set(['<', '>', '<=', '>=']);
const truthOf = (x) => (x.k === 'str' && Object.hasOwn(TRUTH, x.v) ? call(TRUTH[x.v]) : x);
/** The tree in the values of an ODM file: a yes/no answer is the text "true" or "false" there, and dates are put in order as dates. */
function asInFile(x, ctx) {
  const deep = (n) => asInFile(n, ctx);
  const boxes = askBoxes(x, ctx.typeOf);
  if (boxes) return boxes;
  if (x.k === 'neg') return { ...x, e: deep(x.e) };
  if (x.k === 'call') return { ...x, name: x.name === 'regex' ? 'matches' : x.name, args: x.args.map(deep) };
  if (x.k !== 'bin') return x;
  const typeOf = (n) => (n.k === 'ref' ? ctx.variables.get(n.name) ?? ctx.typeOf(n.name)?.type : undefined);
  const types = [typeOf(x.l), typeOf(x.r)];
  if (types.includes('boolean')) {
    const plain = (n) => n.k === 'str' || typeOf(n) === 'boolean';
    // beside a choice of values the answer is a test, as they are
    if (!plain(x.l) || !plain(x.r)) return bin(x.op, ...[x.l, x.r].map((n) => (typeOf(n) === 'boolean' ? bin('=', n, str('true')) : deep(truthValue(n)))));
    const text = (n) => (n.k === 'str' && Object.hasOwn(TRUTH, n.v) ? str(TRUTH[n.v]) : n);
    return bin(x.op, text(x.l), text(x.r));
  }
  if (ORDER.has(x.op)) {
    const inOrder = (n) => {
      if (n.k === 'call' && n.name === 'if') return call('if', deep(n.args[0]), ...n.args.slice(1).map(inOrder));
      if (['dateTime', 'time'].includes(typeOf(n))) no(); // XPath has no order for texts
      return typeOf(n) === 'date' ? call('date', n) : deep(n);
    };
    return bin(x.op, inOrder(x.l), inOrder(x.r));
  }
  return bin(x.op, deep(x.l), deep(x.r));
}
/** `if(test, 'yes', 'no')` as the test itself; the 'yes' and 'no' of a longer choice as true() and false(). */
function truthValue(x) {
  if (x.k !== 'call' || x.name !== 'if') return truthOf(x);
  const [test, a, b] = x.args;
  return a.v === 'yes' && b.v === 'no' ? test : call('if', test, truthValue(a), truthValue(b));
}

/** `text.matches('pattern')`, which XPath has since 2.0. */
function matching(node, read) {
  const s = step(node);
  if (s?.name !== 'matches' || s.args?.length !== 1) return null;
  const pattern = literal(s.args[0]);
  return call('regex', read(s.base), str((typeof pattern === 'string' && xpathPattern(pattern)) || no()));
}
/** The language of an XPath text, as its Context. */
export const xpathLanguage = (xpath) => (/\bmatches\(/.test(xpath.replace(/'[^']*'|"[^"]*"/g, '')) ? 'XPath 2.0' : 'XPath');

/** FHIRPath → XPath, or null. `as`: a 'method' gives the value, a 'condition' holds while the FHIRPath is not true (an exception
 *  to collection), a 'check' while it is true. */
export function xpathFromFhirPath(expression, fp, ctx, oidOf, as = 'method') {
  if (!fp || typeof expression !== 'string') return null;
  const ref = (name) => { const oid = ctx.typeOf(name)?.boxes ? no() : oidOf.get(name); return (oid && refText(oid)) || no(); };
  try {
    const { tree, boolean } = treeFromFhirPath(expression, fp, { ...ctx, more: matching });
    const holds = as === 'method' ? null : isTrue(asCondition(tree, ctx));
    const said = as === 'condition' ? call('not', holds) : holds ?? (boolean ? truthValue(yesNoValue(tree)) : guarded(tree));
    const text = printExpr(asInFile(said, ctx), ref);
    return text.length > MAX_LENGTH ? null : text;
  } catch { return null; }
}

const VARIABLE = '%(?:([A-Za-z_]\\w*)|`([^`]+)`)';
/** The variables of `definitions` a FHIRPath reads, through each other too: { name: its FHIRPath }. */
export function variablesRead(expression, definitions, found = {}) {
  for (const [, plain, quoted] of codeOf(expression).matchAll(new RegExp(VARIABLE, 'g'))) {
    const name = plain ?? quoted;
    if (!definitions.has(name) || Object.hasOwn(found, name)) continue;
    found[name] = definitions.get(name);
    variablesRead(found[name], definitions, found);
  }
  return found;
}

/** What stands for an expression that grew too long: it runs nowhere. */
export const TOO_LONG = '%tooLong';
/** The FHIRPath with the variables of `definitions` written out. */
export function spelledOut(expression, definitions, within = []) {
  const out = expression.replace(new RegExp(`'(?:[^'\\\\]|\\\\[^])*'|/\\*[^]*?\\*/|//[^\\n]*|${VARIABLE}`, 'g'), (all, plain, quoted) => {
    const name = plain ?? quoted;
    return !name || within.includes(name) || !definitions.has(name) ? all : `(${spelledOut(definitions.get(name), definitions, [...within, name])}\n)`;
  });
  return out.length > MAX_LENGTH ? TOO_LONG : out;
}

// `linkId = 'a'`, `linkId != 'a'`, `linkId = 'a' or 'b'`, `linkId in ('a' | 'b')`
const LIT = "'(?:[^'\\\\]|\\\\.)*'";
const NAMED = new RegExp(`\\blinkId\\s*(?:(?:!?=|!?~)\\s*${LIT}(?:\\s+or\\s+${LIT})*|in\\s*\\(\\s*${LIT}(?:\\s*\\|\\s*${LIT})*\\s*\\))`, 'g');
/** Every linkId a FHIRPath names, through `rename` (null: stays). */
export const renameLinkIds = (fp, rename) => fp.replace(NAMED, (part) => part.replace(new RegExp(LIT, 'g'), (lit) => { const to = rename(unquote(lit)); return to === null ? lit : `'${quotedId(to)}'`; }));
/** The linkIds a FHIRPath names, or null when it uses them in another way as well. */
export function linkIdsOf(fp) {
  const ids = [];
  const rest = fp.replace(NAMED, (part) => { ids.push(...part.match(new RegExp(LIT, 'g')).map(unquote)); return ' '; });
  // `linkId.exists()` asks for any item: it names none
  return /\blinkId\b(?!\.exists\(\))/.test(codeOf(rest)) ? null : ids;
}

// The same formula in two languages: other programs edit the XPath only, and then the FHIRPath does not count any more
const MARK = /^\/\* (?:as the XPath (\w+)|not in XPath) \*\/\s*/;
const markOf = (xpath) => fingerprintOfValue(xpath.replace(/('[^']*'|"[^"]*")|\s+/g, (_, text) => text ?? ' ').trim()); // white space outside texts does not count
export const tiedTo = (xpath, own) => `/* ${xpath === null ? 'not in XPath' : `as the XPath ${markOf(xpath)}`} */ ${own}`;
/** { text: the FHIRPath without its mark, holds: it still belongs to this XPath, marked } */
export function untied(own, xpath) {
  const mark = MARK.exec(own);
  return { text: own.replace(MARK, ''), marked: !!mark, holds: !!mark && (xpath === undefined || mark[1] === markOf(xpath)) };
}
