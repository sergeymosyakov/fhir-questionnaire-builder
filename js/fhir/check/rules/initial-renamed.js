// An older field name, written the R4 way.
import { DifferenceRule, differenceRules, isObj } from '../difference-rule.js';

class InitialRenamed extends DifferenceRule {
  kinds = ['added'];
  reason = 'an older field name, written the R4 way';
  matches({ last, owner }) { return last === 'initial' && isObj(owner) && Object.keys(owner).some((k) => k.startsWith('initial')); }
}

differenceRules.register(new InitialRenamed());
