// Every version: questionnaire-sliderStepValue is a whole number.
import { ItemRule, itemRules, findExtension } from '../item-rule.js';
import { FHIR } from '../../urls/fhir.js';

const wholeStep = (step) => Math.max(1, Math.round(step));

class SliderStepIsWhole extends ItemRule {
  versions = ['R4', 'R4B', 'R5'];
  warning(node, version) {
    const dropped = version !== 'R5' && node.itemType !== 'integer'; // the on-integer rule omits it instead
    return node._sliderStep !== undefined && !Number.isInteger(node._sliderStep) && !dropped
      ? `Slider step value ${node._sliderStep} is a decimal — questionnaire-sliderStepValue only allows a whole number in every FHIR version. The step will be rounded to ${wholeStep(node._sliderStep)} on export.`
      : null;
  }
  enforce(item) {
    const ext = findExtension(item, FHIR.sliderStepValue);
    if (ext?.valueDecimal === undefined) return;
    ext.valueInteger = wholeStep(ext.valueDecimal);
    delete ext.valueDecimal;
  }
}

itemRules.register(new SliderStepIsWhole());
