// FHIR R4 JSON (.json).
import * as progress from '../progress.js';
import { LoadFormat, loadFormats } from './load-format.js';

class FhirJson extends LoadFormat {
  id = 'fhir';
  label = 'FHIR R4 JSON (.json)';
  accept = '.json,application/json';
  testid = 'fhir-file-input';
  failure = 'Parse error: ';
  busy(fileName) { return 'Loading ' + fileName + '\u2026'; }

  async load(file) { return { questionnaire: JSON.parse(await file.text()) }; }
  done() { progress.update(0, 1); } // whoever opens the questionnaire hides the bar
}

loadFormats.register(new FhirJson());
