// R4 que-3: a display item has no code.
import { DifferenceRule, differenceRules } from '../difference-rule.js';

class DisplayItemHasNoCode extends DifferenceRule {
  kinds = ['removed'];
  category = 'rule';
  reason = 'R4 que-3: a display item has no code';
  matches({ last, owner }) { return last === 'code' && owner?.type === 'display'; }
}

differenceRules.register(new DisplayItemHasNoCode());
