// The label of a code (its display, or the text of a CodeableConcept) is not kept.
import { DifferenceRule, differenceRules, isObj } from '../difference-rule.js';

class CodeLabelNotKept extends DifferenceRule {
  kinds = ['removed'];
  reason = 'the label of a code is not kept';
  matches({ last, owner }) {
    if (!isObj(owner)) return false;
    return (last === 'display' && typeof owner.code === 'string') || (last === 'text' && Array.isArray(owner.coding));
  }
}

differenceRules.register(new CodeLabelNotKept());
