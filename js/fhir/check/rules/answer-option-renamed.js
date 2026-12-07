// An older field name, written the R4 way.
import { DifferenceRule, differenceRules } from '../difference-rule.js';

class AnswerOptionRenamed extends DifferenceRule {
  kinds = ['added'];
  reason = 'an older field name, written the R4 way';
  matches({ last, owner }) { return last === 'answerOption' && Boolean(owner?.option); }
}

differenceRules.register(new AnswerOptionRenamed());
