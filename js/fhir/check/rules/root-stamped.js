// Stamped by every export.
import { DifferenceRule, differenceRules } from '../difference-rule.js';

const ROOT_STAMPED = new Set(['id', 'title', 'date', 'text', 'meta', 'extension']); // what every export writes on the Questionnaire

class RootStamped extends DifferenceRule {
  kinds = ['added'];
  reason = 'stamped by every export';
  matches({ path }) { return ROOT_STAMPED.has(path) || path === 'meta.lastUpdated'; }
}

differenceRules.register(new RootStamped());
