// ── An edited workbook that carries its original: converted, then filled from the original where nothing was edited ──
import { fromFHIR } from './from-fhir.js';
import { parseXlsform } from './parse.js';
import { toFHIR } from './to-fhir.js';
import { questionnaireOf } from '../stored-original.js';
import { readWorkbook } from './xlsx.js';
import { fingerprintOf } from './original.js';
import { mergeOriginal } from '../merge-original.js';
import { resolveContainedLibrary } from '../../sdc-cql-eval.js';
import { FHIR } from '../../urls/fhir.js';

const ours = (properties = []) => properties.some(([name]) => name.startsWith('fhir.'));

// CQL came back with the cells, but its library is in the original only
function lacksLibrary(q) {
  const canonical = q.extension?.find((e) => e.url === FHIR.cqfLibrary)?.valueCanonical;
  if (canonical && (!canonical.startsWith('#') || resolveContainedLibrary(q.contained, canonical))) return false;
  return JSON.stringify(q.item ?? []).includes('"language":"text/cql-identifier"');
}

/** `converted` is toFHIR(parsed); → it, with what the file could not hold taken back from the stored original. */
export function withOriginal(parsed, converted, { title, fhirpath, issues = [] } = {}) {
  const q = merged(parsed, converted, { title, fhirpath, issues });
  if (lacksLibrary(q)) issues.push({ severity: 'warning', nodeId: '', message: 'Expressions of this form are CQL, and the file does not hold their library: add the library to the form for them to be computed.' });
  return q;
}

function merged(parsed, converted, { title, fhirpath, issues }) {
  const original = parsed.original && questionnaireOf(parsed.original.json);
  if (!original) return converted;
  try {
    const bytes = fromFHIR(original, { fhirpath });
    // the comparison holds only against the file as it was exported: an exporter of another version wrote another one
    if (fingerprintOf(readWorkbook(bytes)) !== parsed.original.fingerprint) {
      issues.push({ severity: 'warning', nodeId: '', message: 'The file was exported by another version of the builder, so the original questionnaire stored in it cannot be compared with it: the file is converted as it is, and what this format cannot hold is not there.' });
      return converted;
    }
    const unedited = parseXlsform(bytes);
    const baseline = toFHIR(unedited, { title }); // what an unedited file converts to
    // document properties that are all gone were lost by a program, not edited (see original.js)
    const current = ours(parsed.properties) || !ours(unedited.properties) ? converted : toFHIR({ ...parsed, properties: unedited.properties }, { title });
    return mergeOriginal(original, baseline, current, issues);
  } catch {
    issues.push({ severity: 'warning', nodeId: '', message: 'The original questionnaire stored in the file could not be compared with it: the file is converted as it is.' });
    return converted;
  }
}
