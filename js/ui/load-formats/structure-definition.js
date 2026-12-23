// FHIR StructureDefinition (.json): generates a draft questionnaire.
import * as progress from '../progress.js';
import { LoadFormat, loadFormats } from './load-format.js';
import { applyStructureDefinition } from '../../fhir/sd-import.js';

class StructureDefinition extends LoadFormat {
  id = 'sd';
  label = 'FHIR StructureDefinition (.json) \u2014 generate draft';
  accept = '.json,application/json';
  testid = 'structuredefinition-file-input';
  failure = 'StructureDefinition generation failed: ';
  busy(fileName) { return 'Generating from ' + fileName + '\u2026'; }

  async load(file) {
    const data = JSON.parse(await file.text());
    progress.hide();
    const questionnaire = applyStructureDefinition(data, file.name.replace(/\.json$/i, ''));
    return questionnaire ? { questionnaire, fileName: file.name } : null;
  }
}

loadFormats.register(new StructureDefinition());
