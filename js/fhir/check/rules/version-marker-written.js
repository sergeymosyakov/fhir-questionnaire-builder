// The builder records the FHIR version it wrote, as an extension on the Questionnaire.
import { DifferenceRule, differenceRules, urlTail } from '../difference-rule.js';

class VersionMarkerWritten extends DifferenceRule {
  kinds = ['added'];
  reason = 'the builder records the FHIR version it wrote';
  matches({ ext, path }) { return urlTail(ext) === 'builder-target-version' && path.startsWith('extension['); }
}

differenceRules.register(new VersionMarkerWritten());
