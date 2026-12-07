// R4 and R4B: questionnaire-sliderStepValue is allowed only on an integer item.
import { ItemRule, itemRules, dropExtension } from '../item-rule.js';
import { FHIR } from '../../urls/fhir.js';

class SliderStepOnInteger extends ItemRule {
  versions = ['R4', 'R4B'];
  warning(node) {
    return node._sliderStep !== undefined && node.itemType !== 'integer'
      ? 'questionnaire-sliderStepValue is allowed only on an integer item in R4 and R4B (R5 allows any item). It will be omitted from the export.'
      : null;
  }
  enforce(item) { if (item.type !== 'integer') dropExtension(item, FHIR.sliderStepValue); }
}

itemRules.register(new SliderStepOnInteger());
