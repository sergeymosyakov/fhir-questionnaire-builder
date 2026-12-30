import { formatRegistry } from '../format-registry.js';
import { ORIGINAL_OPTION } from '../converters/stored-original.js';
import { fromFHIR, redcapCompatValidator } from '../converters/redcap/index.js';

formatRegistry.register({
  id:               'redcap',
  label:            'REDCap CSV \u2014 Data Dictionary (.csv)',
  isBuilderVersion: false,
  metaVersion:      null,
  ext:              'csv',
  mimeType:         'text/csv;charset=utf-8;',
  reportTitle:      'REDCap Export — Compatibility Report',
  // Exclude FHIR-server validators: they validate FHIR spec conformance, which
  // is irrelevant when the output is a REDCap CSV. Only local + redcap-compat run.
  validatorFilter:  v => !v.fhirOnly,
  options: [{
    ...ORIGINAL_OPTION,
    checked: true,
    tip: 'The whole FHIR questionnaire is stored in the annotation of the first field. Loading the file here gives it back whole; after edits in REDCap, what was not edited is taken from it.',
    legend: 'So that loading this file here gives back what REDCap cannot hold, wherever you did not edit it. Whoever gets the file can read the whole questionnaire, design notes included.',
  }],
  /** Returns a CSV string from a base FHIR R4 Questionnaire object. */
  build(baseQ, opts) { return fromFHIR(baseQ, opts); },
  onBeforeReport() { redcapCompatValidator.enabled = true; },
  onAfterExport()  { redcapCompatValidator.enabled = false; },
  onCancel()       { redcapCompatValidator.enabled = false; },
});
