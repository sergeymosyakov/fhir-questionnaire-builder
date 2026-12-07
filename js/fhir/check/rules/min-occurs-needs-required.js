// R4: minOccurs is only valid on a required item.
import { DifferenceRule, differenceRules, urlTail } from '../difference-rule.js';

class MinOccursNeedsRequired extends DifferenceRule {
  kinds = ['removed'];
  category = 'rule';
  reason = 'R4: minOccurs is only valid on a required item';
  matches({ ext, owner }) { return urlTail(ext) === 'questionnaire-minOccurs' && owner?.required !== true; }
}

differenceRules.register(new MinOccursNeedsRequired());
