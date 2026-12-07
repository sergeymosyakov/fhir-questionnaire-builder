// "all" means nothing with a single condition.
import { DifferenceRule, differenceRules } from '../difference-rule.js';

class SingleConditionBehavior extends DifferenceRule {
  kinds = ['removed'];
  reason = '"all" means nothing with a single condition';
  matches({ last, entry, owner }) { return last === 'enableBehavior' && entry.before === 'all' && (owner?.enableWhen?.length ?? 0) <= 1; }
}

differenceRules.register(new SingleConditionBehavior());
