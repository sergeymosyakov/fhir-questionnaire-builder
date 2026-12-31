// ── Questionnaire variables ⇄ XLSForm calculate rows, marked by the column fhir_variable ──
import { FHIR } from '../../urls/fhir.js';
import { formulaFromFhirPath } from './formula.js';
import { KEPT, keptText } from './kept.js';
import { inputVariables } from '../formula/inputs.js';
import { inputType, EXTERNAL } from './inputs.js';

export const VARIABLE_COLUMN = 'fhir_variable';

/** The input variables as questions, then the computed ones XLSForm can calculate, each after the ones it reads. */
export function variableRows(q, fp, ctx) {
  const types = new Map();
  const rows = [];
  const skipped = [], kept = [];
  const inputs = new Set();
  for (const v of inputVariables(q, ctx.typeOf)) {
    types.set(v.name, v.kind);
    inputs.add(v.name);
    rows.push({ type: inputType(v), name: v.name, label: v.name, default: v.value, [VARIABLE_COLUMN]: EXTERNAL, [KEPT.calculation]: keptText(v.value, { expression: v.source }), ...(v.kind === 'boolean' ? { fhir_type: 'boolean' } : {}) });
  }
  for (const e of q.extension || []) {
    const v = e.url === FHIR.variable ? e.valueExpression : null;
    if (!v?.name || !v.expression || inputs.has(v.name)) continue;
    const taken = ctx.typeOf(v.name) || types.has(v.name);
    const result = {};
    if (taken || (v.language && v.language !== 'text/fhirpath')) { skipped.push(v.name); continue; }
    const calculation = formulaFromFhirPath(v.expression, fp, { ...ctx, variables: types, result });
    if (!calculation) { // an empty row holds it for the import back; no formula may read it
      kept.push(v.name);
      rows.push({ type: 'calculate', name: v.name, calculation: "''", [VARIABLE_COLUMN]: 'yes', [KEPT.calculation]: keptText("''", { expression: v.expression }) });
      continue;
    }
    types.set(v.name, result.boolean ? 'boolean' : result.textual ? 'string' : 'decimal');
    rows.push({ type: 'calculate', name: v.name, calculation, [VARIABLE_COLUMN]: 'yes', [KEPT.calculation]: keptText(calculation, { expression: v.expression }), ...(result.boolean ? { fhir_type: 'boolean' } : {}) });
  }
  return { types, rows, skipped, kept };
}
