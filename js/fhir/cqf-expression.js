// The FHIRPath of a cqf-expression carried by a primitive (`_readOnly`, `_valueInteger`), or ''.
import { FHIR } from './urls/fhir.js';

export function cqfExpressionOf(primitive) {
  const e = (primitive?.extension || []).find(x => x.url === FHIR.cqfExpression)?.valueExpression;
  return e && (!e.language || /fhirpath/i.test(e.language)) && typeof e.expression === 'string' ? e.expression.trim() : '';
}

/** The extension that puts a FHIRPath on a primitive (readOnly, an occurs value). */
export const cqfExpressionExt = (expression) => ({ url: FHIR.cqfExpression, valueExpression: { language: 'text/fhirpath', expression } });
