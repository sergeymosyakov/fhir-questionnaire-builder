// itemWeight: a scoring weight of an option (on the option, or on its valueCoding in older files).
import { OptionExtension, optionExtensions } from './option-extension.js';
import { FHIR } from '../../urls/fhir.js';

class ItemWeight extends OptionExtension {
  urls = [FHIR.itemWeight];
  prop = '_optionWeights';
  alsoOnCoding = true;
  take(ext) { return ext.valueDecimal; }
  has(value) { return value !== undefined; }
  entry(value) { return { url: FHIR.itemWeight, valueDecimal: value }; }
}

optionExtensions.register(new ItemWeight());
