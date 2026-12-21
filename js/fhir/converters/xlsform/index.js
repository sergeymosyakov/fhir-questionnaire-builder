// ── XLSForm converter — entry point & self-registration ──
//   parseXlsform(bytes) → { survey, choices, settings } · validateXlsform(parsed) → Issue[]
//   toFHIR(parsed, opts) → Questionnaire · fromFHIR(questionnaire) → .xlsx bytes
export { parseXlsform }    from './parse.js';
export { validateXlsform } from './validate.js';
export { toFHIR }          from './to-fhir.js';
export { fromFHIR }        from './from-fhir.js';

import { validatorRegistry }     from '../../validators/registry.js';
import { XLSFormCompatValidator } from '../../validators/xlsform-compat.js';

export const xlsformCompatValidator = new XLSFormCompatValidator();
validatorRegistry.register(xlsformCompatValidator);
