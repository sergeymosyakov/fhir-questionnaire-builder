// R4: questionnaire-displayCategory is not allowed on a display item.
import { ItemRule, itemRules, dropExtension } from '../item-rule.js';
import { FHIR } from '../../urls/fhir.js';

class DisplayCategoryNotOnDisplay extends ItemRule {
  versions = ['R4'];
  warning(node) {
    return node._displayCategory && node.itemType === 'display'
      ? 'questionnaire-displayCategory is not allowed on a display item in R4 (R4B allows it only there, R5 on any item). It will be omitted from the export.'
      : null;
  }
  enforce(item) { if (item.type === 'display') dropExtension(item, FHIR.displayCategory); }
}

itemRules.register(new DisplayCategoryNotOnDisplay());
