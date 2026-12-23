// ── CDISC ODM converter — entry point & self-registration ──
//   parseOdm(text) → model · validateOdm(model) → Issue[]
//   toFHIR(model, opts) → Questionnaire · fromFHIR(questionnaire) → ODM 1.3.2 XML text
export { parseOdm }    from './parse.js';
export { validateOdm } from './validate.js';
export { toFHIR }      from './to-fhir.js';
export { readOdm }     from './read.js';
export { toOdm as fromFHIR } from './from-fhir.js';

import { validatorRegistry } from '../../validators/registry.js';
import { OdmCompatValidator } from '../../validators/odm-compat.js';

export const odmCompatValidator = new OdmCompatValidator();
validatorRegistry.register(odmCompatValidator);
