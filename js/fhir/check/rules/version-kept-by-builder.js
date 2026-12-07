// The version is recorded by the builder.
import { DifferenceRule, differenceRules } from '../difference-rule.js';

class VersionKeptByBuilder extends DifferenceRule {
  kinds = ['removed'];
  reason = 'the version is recorded by the builder';
  matches({ path }) { return path === 'meta.fhirVersion'; }
}

differenceRules.register(new VersionKeptByBuilder());
