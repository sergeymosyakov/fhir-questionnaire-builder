// False is the default and is not written.
import { DifferenceRule, differenceRules } from '../difference-rule.js';

class DefaultNotWritten extends DifferenceRule {
  kinds = ['removed'];
  reason = 'false is the default and is not written';
  matches({ last, entry }) { return (last === 'required' || last === 'repeats') && entry.before === false; }
}

differenceRules.register(new DefaultNotWritten());
