import { formatRegistry } from '../format-registry.js';
import { ORIGINAL_OPTION } from '../converters/stored-original.js';
import { fromFHIR, odmCompatValidator } from '../converters/odm/index.js';

formatRegistry.register({
  id:               'odm',
  label:            'CDISC ODM 1.3 (.xml)',
  isBuilderVersion: false,
  metaVersion:      null,
  ext:              'xml',
  mimeType:         'application/xml',
  reportTitle:      'ODM Export — Compatibility Report',
  validatorFilter:  v => !v.fhirOnly,
  /** Returns ODM XML text from a base FHIR R4 Questionnaire object. */
  options: [{
    ...ORIGINAL_OPTION,
    checked: true,
    tip: 'The whole FHIR questionnaire is stored inside the file. Loading the file here gives it back whole; after edits, what ODM cannot hold is taken from it where nothing was edited.',
    legend: 'So that loading this file here gives back what ODM cannot hold, wherever you did not edit it. Whoever gets the file can read the whole questionnaire, design notes included. The element is not part of the ODM standard: untick this for a system that takes strictly standard files only.',
  }],
  build(baseQ, opts) { return fromFHIR(baseQ, opts); },
  onBeforeReport() { odmCompatValidator.enabled = true; },
  onAfterExport()  { odmCompatValidator.enabled = false; },
  onCancel()       { odmCompatValidator.enabled = false; },
});
