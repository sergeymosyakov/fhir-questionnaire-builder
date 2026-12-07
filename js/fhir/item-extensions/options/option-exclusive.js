// questionnaire-optionExclusive: choosing this option clears the others ("None of the above").
import { OptionExtension, optionExtensions } from './option-extension.js';
import { FHIR } from '../../urls/fhir.js';

class OptionExclusive extends OptionExtension {
  urls = [FHIR.optionExclusive];
  prop = '_optionExclusives';
  take(ext) { return ext.valueBoolean ? true : undefined; }
  has(value) { return !!value; }
  entry() { return { url: FHIR.optionExclusive, valueBoolean: true }; }
}

optionExtensions.register(new OptionExclusive());
