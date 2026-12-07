// questionnaire-sliderStepValue: the step of a slider. A whole number in every version; R4 and R4B allow it only on an integer item.
import { ItemExtension, itemExtensions, dropExtension, findExtension } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

const wholeStep = (step) => Math.max(1, Math.round(step));
const INTEGER_ONLY = new Set(['R4', 'R4B']);

class SliderStepValue extends ItemExtension {
  urls = [FHIR.sliderStepValue];
  canRead(node) { return node.type !== 'group'; }
  canWrite(node) { return node._sliderStep !== undefined; }
  read([ext], node) {
    const v = ext.valueDecimal ?? ext.valueInteger;
    if (v !== undefined) node._sliderStep = v;
  }
  // written as set: the version's rules below round or drop it
  write(node) { return [{ url: FHIR.sliderStepValue, [Number.isInteger(node._sliderStep) ? 'valueInteger' : 'valueDecimal']: node._sliderStep }]; }

  warning(node, version) {
    if (node._sliderStep === undefined) return null;
    if (INTEGER_ONLY.has(version) && node.itemType !== 'integer') return 'questionnaire-sliderStepValue is allowed only on an integer item in R4 and R4B (R5 allows any item). It will be omitted from the export.';
    return Number.isInteger(node._sliderStep) ? null : `Slider step value ${node._sliderStep} is a decimal — questionnaire-sliderStepValue only allows a whole number in every FHIR version. The step will be rounded to ${wholeStep(node._sliderStep)} on export.`;
  }
  enforce(item, version) {
    const ext = findExtension(item, FHIR.sliderStepValue);
    if (!ext) return;
    if (INTEGER_ONLY.has(version) && item.type !== 'integer') { dropExtension(item, FHIR.sliderStepValue); return; }
    if (ext.valueDecimal === undefined) return;
    ext.valueInteger = wholeStep(ext.valueDecimal);
    delete ext.valueDecimal;
  }
}

itemExtensions.register(new SliderStepValue());
