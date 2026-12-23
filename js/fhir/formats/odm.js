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
  options: [ORIGINAL_OPTION],
  build(baseQ, opts) { return fromFHIR(baseQ, opts); },
  onBeforeReport() { odmCompatValidator.enabled = true; },
  onAfterExport()  { odmCompatValidator.enabled = false; },
  onCancel()       { odmCompatValidator.enabled = false; },
});
