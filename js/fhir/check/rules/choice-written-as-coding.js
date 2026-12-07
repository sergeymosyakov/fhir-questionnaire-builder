// R5 writes a choice as coding.
import { DifferenceRule, differenceRules } from '../difference-rule.js';

class ChoiceWrittenAsCoding extends DifferenceRule {
  kinds = ['changed'];
  reason = 'R5 writes a choice as coding';
  matches({ last, entry }) { return last === 'type' && (entry.before === 'choice' || entry.before === 'open-choice') && entry.after === 'coding'; }
}

differenceRules.register(new ChoiceWrittenAsCoding());
