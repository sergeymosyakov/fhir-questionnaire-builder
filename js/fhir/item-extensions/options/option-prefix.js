// questionnaire-optionPrefix: a prefix shown before an option ('A.', '1.').
import { OptionExtension, optionExtensions } from './option-extension.js';
import { FHIR } from '../../urls/fhir.js';

class OptionPrefix extends OptionExtension {
  urls = [FHIR.optionPrefix];
  prop = '_optionPrefixes';
  take(ext) { return ext.valueString || undefined; }
  has(value) { return !!value; }
  entry(value) { return { url: FHIR.optionPrefix, valueString: value }; }
}

optionExtensions.register(new OptionPrefix());
