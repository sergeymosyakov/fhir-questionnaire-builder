// An older item type, written the R4 way.
import { DifferenceRule, differenceRules } from '../difference-rule.js';

class OlderItemType extends DifferenceRule {
  kinds = ['changed'];
  reason = 'an older item type, written the R4 way';
  matches({ last, entry }) { return last === 'type' && entry.before === 'coding'; }
}

differenceRules.register(new OlderItemType());
