import { formatRegistry } from '../format-registry.js';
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
    id:    'embedOriginal',
    label: 'Keep the original questionnaire in the file',
    tip:   'The whole FHIR questionnaire is stored inside the ODM file, so that loading the file here gives it back whole, as long as the file was not edited. Whoever receives the file can read all of it, design notes included.',
  }],
  build(baseQ, opts) { return fromFHIR(baseQ, opts); },
  onBeforeReport() { odmCompatValidator.enabled = true; },
  onAfterExport()  { odmCompatValidator.enabled = false; },
  onCancel()       { odmCompatValidator.enabled = false; },
});
