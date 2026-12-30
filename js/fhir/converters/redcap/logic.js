// ── A FHIRPath of the builder as REDCap logic ──
// ctx: what logicPrinter() and treeFromFhirPath() read (see contextOf in export-context.js); null: REDCap cannot say it
import { treeFromFhirPath, asCondition } from '../formula/from-fhirpath.js';
import { isTrue, guarded, yesNoValue } from '../formula/truth.js';
import { getFhirpath } from '../../../core/fhirpath.js';
import { logicPrinter, asOneZero } from './print-logic.js';
import { readFunction } from './functions.js';

function translate(expression, ctx, own, write) {
  const fp = getFhirpath();
  if (!fp || typeof expression !== 'string') return null;
  const more = (node, read) => readFunction(node, read, { parse: (text) => fp.parse(text), typeOf: ctx.typeOf });
  try { return write(treeFromFhirPath(expression, fp, { ...ctx, own, more, blankCompares: true }), logicPrinter(ctx)); } catch { return null; }
}

/** holds false: when the condition does not hold, or has no result. */
export const conditionFromFhirPath = (expression, ctx, own, holds = true) => translate(expression, ctx, own, ({ tree }, print) => print.condition(isTrue(asCondition(tree, ctx)), holds));

const NUMBERS = new Set(['integer', 'decimal']);
const TEXTS = new Set(['string', 'text']);

/** A calculated value: { calc } for a calc field, { tag } for a text field that calculates itself, or null. */
export const calculationFromFhirPath = (expression, type, ctx, own) => translate(expression, ctx, own, ({ tree, boolean }, print) => {
  if (type === 'boolean') return boolean ? { calc: print.value(asOneZero(yesNoValue(tree))) } : null;
  if (type === 'date') {
    const date = print.dateOf(tree);
    return date && !date.time ? { tag: `@CALCDATE(${date.text}, ${date.days}, 'd')` } : null;
  }
  if (boolean) return null;
  if (NUMBERS.has(type)) return { calc: print.value(guarded(tree)) };
  return TEXTS.has(type) ? { tag: `@CALCTEXT(${print.value(guarded(tree))})` } : null;
});
