// ── A FHIRPath formula as the text of an XLSForm cell ──
// formulaFromFhirPath(expression, fp, ctx) → text | null; ctx: see treeFromFhirPath
import { treeFromFhirPath, asCondition, kindOf } from '../formula/from-fhirpath.js';
import { printExpr } from '../formula/print-xpath.js';
import { isTrue, guarded, yesNoValue } from '../formula/truth.js';
import { bin, call, num, str, step, literal, no } from '../formula/ast.js';
import { spellClock } from '../formula/clock.js';
import { wholePattern } from '../formula/pattern.js';

const MAX_CELL = 32000; // a spreadsheet cell holds no more

/** ODK refuses `${a} != ''` over the entries of a repeat, and counts the empty ones: the answered are counted instead. */
function overEntries(x, ctx) {
  const deep = (n) => overEntries(n, ctx);
  const isEntries = (n) => n?.k === 'ref' && ctx.typeOf(n.name)?.shape === 'entries' && n.name !== (ctx.own ?? ctx.self);
  if (x.k === 'neg') return { ...x, e: deep(x.e) };
  if (x.k === 'call') return x.name === 'count' && isEntries(x.args[0]) ? call('count-non-empty', x.args[0]) : { ...x, args: x.args.map(deep) };
  if (x.k !== 'bin') return x;
  if ((x.op === '=' || x.op === '!=') && isEntries(x.l) && x.r.k === 'str' && x.r.v === '') return bin(x.op === '=' ? '=' : '>', call('count-non-empty', x.l), num(0));
  return { ...x, l: deep(x.l), r: deep(x.r) };
}

/** An acknowledge holds OK where another yes/no answer holds yes. */
function acknowledged(x, ctx) {
  const deep = (n) => acknowledged(n, ctx);
  if (x.k === 'neg') return { ...x, e: deep(x.e) };
  if (x.k === 'where') return { ...x, test: deep(x.test) };
  if (x.k === 'call') return { ...x, args: x.args.map(deep) };
  if (x.k !== 'bin') return x;
  const isYes = x.l.k === 'ref' && x.r.k === 'str' && x.r.v === 'yes' && ctx.typeOf(x.l.name)?.ack;
  return isYes ? { ...x, r: str('OK') } : { ...x, l: deep(x.l), r: deep(x.r) };
}

/** `text.matches('pattern')` as regex(), which reads the whole text. */
const matching = (ctx) => (node, read) => {
  const s = step(node);
  if (s?.name !== 'matches' || s.args?.length !== 1) return null;
  const x = read(s.base);
  const pattern = wholePattern(literal(s.args[0]), { lines: kindOf(x, ctx) === 'text' });
  return call('regex', x, pattern === null ? no() : str(pattern));
};

/** ctx.condition: the text is a `relevant` or a constraint, which only asks whether the FHIRPath is true.
 *  A calculated condition is written as 'yes' / 'no', the way the form keeps a yes/no answer; ctx.result.boolean says so. */
export function formulaFromFhirPath(expression, fp, ctx) {
  if (!fp || typeof expression !== 'string') return null;
  try {
    const { tree, textual, ...is } = treeFromFhirPath(expression, fp, { ...ctx, odk: true, more: matching(ctx) });
    const condition = !!ctx.condition;
    const boolean = !condition && is.boolean;
    const text = printExpr(acknowledged(overEntries(spellClock(condition ? isTrue(asCondition(tree, ctx)) : boolean ? yesNoValue(tree) : guarded(tree), (x) => kindOf(x, ctx)), ctx), ctx));
    if (text.length > MAX_CELL) return null;
    if (!condition && ctx.result) Object.assign(ctx.result, { boolean, textual });
    return text;
  } catch { return null; }
}
