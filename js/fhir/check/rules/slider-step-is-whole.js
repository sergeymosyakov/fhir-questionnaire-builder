// Every version: the slider step is a whole number, so a decimal step becomes its rounded value.
import { DifferenceRule, differenceRules } from '../difference-rule.js';

class SliderStepIsWhole extends DifferenceRule {
  kinds = ['removed', 'added'];
  category = 'rule';
  reason = 'the slider step is a whole number';
  matches({ kind, path, last, entry, owner }) {
    if (!/sliderStepValue/.test(path)) return false;
    if (kind === 'removed') return last === 'valueDecimal';
    return last === 'valueInteger' && entry.after === Math.max(1, Math.round(owner?.valueDecimal));
  }
}

differenceRules.register(new SliderStepIsWhole());
