// ── A FHIRPath formula as the text of an XLSForm cell ──
// formulaFromFhirPath(expression, fp, ctx) → text | null; ctx: see treeFromFhirPath
import { treeFromFhirPath, asCondition } from '../formula/from-fhirpath.js';
import { printExpr } from '../formula/print-xpath.js';
import { isTrue, guarded, yesNoValue } from '../formula/truth.js';

const MAX_CELL = 32000; // a spreadsheet cell holds no more

/** ctx.condition: the text is a `relevant` or a constraint, which only asks whether the FHIRPath is true.
 *  A calculated condition is written as 'yes' / 'no', the way the form keeps a yes/no answer; ctx.result.boolean says so. */
export function formulaFromFhirPath(expression, fp, ctx) {
  if (!fp || typeof expression !== 'string') return null;
  try {
    const { tree, textual, ...is } = treeFromFhirPath(expression, fp, ctx);
    const condition = !!ctx.condition;
    const boolean = !condition && is.boolean;
    const text = printExpr(condition ? isTrue(asCondition(tree, ctx)) : boolean ? yesNoValue(tree) : guarded(tree));
    if (text.length > MAX_CELL) return null;
    if (!condition && ctx.result) Object.assign(ctx.result, { boolean, textual });
    return text;
  } catch { return null; }
}
