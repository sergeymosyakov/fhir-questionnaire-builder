// An older field name (option, hasAnswer, initialInteger, …), written the R4 way.
import { DifferenceRule, differenceRules } from '../difference-rule.js';

class OlderFieldName extends DifferenceRule {
  kinds = ['removed'];
  reason = 'an older field name, written the R4 way';
  matches({ last }) { return last === 'option' || last === 'hasAnswer' || /^initial[A-Z]/.test(last); }
}

differenceRules.register(new OlderFieldName());
