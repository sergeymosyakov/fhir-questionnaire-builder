import { formatRegistry } from '../format-registry.js';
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
  build(baseQ) { return fromFHIR(baseQ); },
  onBeforeReport() { xlsformCompatValidator.enabled = true; },
  onAfterExport()  { xlsformCompatValidator.enabled = false; },
  onCancel()       { xlsformCompatValidator.enabled = false; },
});
