// The FHIR version does not allow displayCategory on this item (R4: not on a display item, R4B: only on a display item).
import { DifferenceRule, differenceRules, urlTail } from '../difference-rule.js';

class DisplayCategoryByVersion extends DifferenceRule {
  kinds = ['removed'];
  category = 'rule';
  reason = 'this FHIR version does not allow displayCategory on this item';
  matches({ ext, owner, version }) {
    if (urlTail(ext) !== 'questionnaire-displayCategory') return false;
    return (version === 'R4' && owner?.type === 'display') || (version === 'R4B' && owner?.type !== 'display');
  }
}

differenceRules.register(new DisplayCategoryByVersion());
