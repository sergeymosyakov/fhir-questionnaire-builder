// ordinalValue: the number an option scores (on the option, or on its valueCoding in older files).
import { OptionExtension, optionExtensions } from './option-extension.js';
import { FHIR } from '../../urls/fhir.js';

class OrdinalValue extends OptionExtension {
  urls = [FHIR.ordinalValue];
  prop = '_optionOrdinals';
  alsoOnCoding = true;
  take(ext) { return ext.valueDecimal; }
  has(value) { return value !== undefined; }
  entry(value) { return { url: FHIR.ordinalValue, valueDecimal: value }; }
}

optionExtensions.register(new OrdinalValue());
