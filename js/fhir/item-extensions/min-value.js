// questionnaire-minValue: the lowest number or date an answer may have.
import { itemExtensions } from './item-extension.js';
import { BoundExtension } from './bound-extension.js';
import { FHIR } from '../urls/fhir.js';

class MinValue extends BoundExtension {
  urls = [FHIR.minValue];
  prop = '_minValue';
  typeProp = '_minValueType';
  rawProp = '_minValueRaw';
}

itemExtensions.register(new MinValue());
