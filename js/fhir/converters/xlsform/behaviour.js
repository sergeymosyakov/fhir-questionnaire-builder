// ── Constraints and initial expressions of the builder ⇄ XLSForm cells ──
import { FHIR } from '../../urls/fhir.js';
import { formulaFromFhirPath } from './formula.js';
import { keptText, keptFor } from './kept.js';
import { CQL } from './cql.js';

const RULES = [FHIR.constraint, FHIR.minValue, FHIR.maxValue, FHIR.minLength, FHIR.regex, FHIR.maxDecimalPlaces];
export const hasLimits = (item) => (item.extension || []).some((e) => e.url !== FHIR.constraint && RULES.includes(e.url));
const part = (c, url) => c.extension?.find((e) => e.url === url);

/** The blocking FHIRPath rules XLSForm can hold, as constraint text (`.` is the answer), and the messages of those written. */
export function constraintCell(item, rules, fp, ctx) {
  const texts = [];
  const messages = [];
  let unwritten = 0;
  for (const c of rules) {
    const severity = part(c, 'severity')?.valueCode;
    const made = severity && severity !== 'error' ? null : formulaFromFhirPath(part(c, 'expression')?.valueString, fp, { ...ctx, self: item.linkId, condition: true });
    if (!made) { unwritten++; continue; }
    texts.push(made.split(`\${${item.linkId}}`).join('.'));
    if (part(c, 'human')?.valueString) messages.push(part(c, 'human').valueString);
  }
  return { text: texts.length > 1 ? texts.map((t) => `(${t})`).join(' and ') : texts[0] ?? '', message: messages.join(' '), unwritten };
}

/** The rules and limits of a question, kept beside the constraint cell. */
export const keptRules = (item, rules, cell) => keptText(cell, {
  extensions: [...rules, ...(item.extension || []).filter((e) => e.url !== FHIR.constraint && RULES.includes(e.url))],
  maxLength: item.maxLength,
});

/** What an unchanged constraint cell stood for, or null. */
export function restoredRules(json, cell) {
  const kept = keptFor(json, cell);
  if (!kept || !Array.isArray(kept.extensions)) return null;
  return { extensions: kept.extensions.filter((e) => RULES.includes(e?.url)), maxLength: Number.isInteger(kept.maxLength) ? kept.maxLength : undefined };
}

/** An initialExpression as a cell: a read-only question computes it, an editable one starts with it. */
export function initialCell(item, initial, fp, ctx) {
  const fromCql = initial.language === CQL ? ctx.cql?.formula(initial.expression) : null;
  // a CQL value reads patient fields the form asks for, so it follows them: a default is taken once, at opening
  const at = item.readOnly || fromCql ? 'calculation' : 'default';
  const fhirPath = !initial.language || initial.language === 'text/fhirpath';
  const result = {};
  const text = fromCql?.text || (fhirPath && formulaFromFhirPath(initial.expression, fp, { ...ctx, result })) || '';
  return { at, text, boolean: fromCql?.boolean || !!result.boolean, kept: keptText(text, { at, expression: initial.expression, language: initial.language }) };
}

/** What an unchanged cell stood for: { at, expression, language }, or null. */
export function restoredInitial(row, json) {
  for (const at of ['default', 'calculation']) {
    const kept = keptFor(json, row[at] ?? '');
    if (kept?.at === at && typeof kept.expression === 'string') return kept;
  }
  return null;
}
