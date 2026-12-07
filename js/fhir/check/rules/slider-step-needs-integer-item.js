// R4 and R4B: the slider step is only allowed on an integer item.
import { DifferenceRule, differenceRules, urlTail } from '../difference-rule.js';

class SliderStepNeedsIntegerItem extends DifferenceRule {
  kinds = ['removed'];
  category = 'rule';
  reason = 'R4 and R4B: the slider step is only valid on an integer item';
  matches({ ext, owner, version }) {
    return urlTail(ext) === 'questionnaire-sliderStepValue' && (version === 'R4' || version === 'R4B') && owner?.type !== 'integer';
  }
}

differenceRules.register(new SliderStepNeedsIntegerItem());
