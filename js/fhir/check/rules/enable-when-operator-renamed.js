// An older field name, written the R4 way.
import { DifferenceRule, differenceRules } from '../difference-rule.js';

class EnableWhenOperatorRenamed extends DifferenceRule {
  kinds = ['added'];
  reason = 'an older field name, written the R4 way';
  matches({ last, owner }) { return (last === 'operator' || last === 'answerBoolean') && owner?.hasAnswer !== undefined; }
}

differenceRules.register(new EnableWhenOperatorRenamed());
