// R4B: questionnaire-displayCategory is allowed only on a display item.
import { ItemRule, itemRules, dropExtension } from '../item-rule.js';
import { FHIR } from '../../urls/fhir.js';

class DisplayCategoryOnlyOnDisplay extends ItemRule {
  versions = ['R4B'];
  warning(node) {
    return node._displayCategory && node.itemType !== 'display'
      ? 'questionnaire-displayCategory is allowed only on a display item in R4B (R5 allows it on any item). It will be omitted from the export.'
      : null;
  }
  enforce(item) { if (item.type !== 'display') dropExtension(item, FHIR.displayCategory); }
}

itemRules.register(new DisplayCategoryOnlyOnDisplay());
