// ── Questionnaire variables ⇄ XLSForm calculate rows, marked by the column fhir_variable ──
import { FHIR } from '../../urls/fhir.js';
import { formulaFromFhirPath } from './formula.js';
import { KEPT, keptText } from './kept.js';

export const VARIABLE_COLUMN = 'fhir_variable';

const kindOf = (expression) => (/^\s*'/.test(expression) ? 'string' : 'decimal');

/** The questionnaire's variables that XLSForm can calculate, each after the ones it reads. */
export function variableRows(q, fp, ctx) {
  const types = new Map();
  const rows = [];
  const skipped = [];
  for (const e of q.extension || []) {
    const v = e.url === FHIR.variable ? e.valueExpression : null;
    if (!v?.name || !v.expression) continue;
    const taken = ctx.typeOf(v.name) || types.has(v.name);
    const result = {};
    const calculation = taken || (v.language && v.language !== 'text/fhirpath') ? null : formulaFromFhirPath(v.expression, fp, { ...ctx, variables: types, result });
    if (!calculation) { skipped.push(v.name); continue; }
    types.set(v.name, result.boolean ? 'boolean' : kindOf(v.expression));
    rows.push({ type: 'calculate', name: v.name, calculation, [VARIABLE_COLUMN]: 'yes', [KEPT.calculation]: keptText(calculation, { expression: v.expression }), ...(result.boolean ? { fhir_type: 'boolean' } : {}) });
  }
  return { types, rows, skipped };
}
