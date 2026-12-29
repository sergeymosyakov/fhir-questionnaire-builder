import { formatRegistry } from '../format-registry.js';
import { ORIGINAL_OPTION } from '../converters/stored-original.js';
import { fromFHIR, xlsformCompatValidator } from '../converters/xlsform/index.js';

formatRegistry.register({
  id:               'xlsform',
  label:            'XLSForm — ODK / KoboToolbox (.xlsx)',
  isBuilderVersion: false,
  metaVersion:      null,
  ext:              'xlsx',
  mimeType:         'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  reportTitle:      'XLSForm Export — Compatibility Report',
  validatorFilter:  v => !v.fhirOnly,
  /** Returns .xlsx bytes from a base FHIR R4 Questionnaire object. */
  options: [{
    ...ORIGINAL_OPTION,
    checked: true,
    tip: 'The whole FHIR questionnaire is stored inside the file. Loading the file here gives it back whole; after edits, what XLSForm cannot hold is taken from it where nothing was edited.',
    legend: 'So that loading this file here gives back what XLSForm cannot hold, wherever you did not edit it. Whoever gets the file can read the whole questionnaire, design notes included.',
  }],
  build(baseQ, opts) { return fromFHIR(baseQ, opts); },
  onBeforeReport() { xlsformCompatValidator.enabled = true; },
  onAfterExport()  { xlsformCompatValidator.enabled = false; },
  onCancel()       { xlsformCompatValidator.enabled = false; },
});
