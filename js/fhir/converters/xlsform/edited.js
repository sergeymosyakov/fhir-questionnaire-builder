// ── An edited workbook that carries its original: converted, then filled from the original where nothing was edited ──
import { fromFHIR } from './from-fhir.js';
import { parseXlsform } from './parse.js';
import { toFHIR } from './to-fhir.js';
import { questionnaireOf } from '../stored-original.js';
import { mergeOriginal } from '../merge-original.js';

/** `converted` is toFHIR(parsed); → it, with what the file could not hold taken back from the stored original. */
export function withOriginal(parsed, converted, { title, fhirpath, issues = [] } = {}) {
  const original = parsed.original && questionnaireOf(parsed.original.json);
  if (!original) return converted;
  try {
    const baseline = toFHIR(parseXlsform(fromFHIR(original, { fhirpath })), { title }); // what an unedited file converts to
    return mergeOriginal(original, baseline, converted, issues);
  } catch {
    issues.push({ severity: 'warning', nodeId: '', message: 'The original questionnaire stored in the file could not be compared with it: the file is converted as it is.' });
    return converted;
  }
}
