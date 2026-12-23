// ── The Questionnaire of a parsed ODM file: the original it carries while the file is untouched, else converted ──
import { toFHIR } from './to-fhir.js';

const isItems = (items) => items === undefined || (Array.isArray(items) && items.every((i) => typeof i?.linkId === 'string' && isItems(i.item)));

function questionnaireOf(text) {
  try {
    const q = JSON.parse(text);
    return q?.resourceType === 'Questionnaire' && isItems(q.item) ? q : null;
  } catch { return null; }
}

/** readOdm(model, { title?, issues? }) → Questionnaire. `title` names a converted form; a restored one keeps its own. */
export function readOdm(odm, { title, issues = [] } = {}) {
  const note = (severity, message) => issues.push({ severity, nodeId: '', message });
  if (odm.original) {
    const original = questionnaireOf(odm.original.json);
    if (original && odm.original.untouched) {
      note('info', 'The file was not edited since it was exported: the original questionnaire stored in it is used.');
      return original;
    }
    note('warning', original
      ? 'The file was edited since it was exported, so the original questionnaire stored in it is not used: the file is converted as it is, and what ODM cannot hold is not there.'
      : 'The original questionnaire stored in the file is damaged: the file is converted as it is.');
  }
  return toFHIR(odm, { title, issues });
}
