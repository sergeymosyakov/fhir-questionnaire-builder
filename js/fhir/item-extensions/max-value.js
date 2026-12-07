// questionnaire-maxValue: the highest number or date an answer may have.
import { itemExtensions } from './item-extension.js';
import { BoundExtension } from './bound-extension.js';
import { FHIR } from '../urls/fhir.js';

class MaxValue extends BoundExtension {
  urls = [FHIR.maxValue];
  prop = '_maxValue';
  typeProp = '_maxValueType';
  rawProp = '_maxValueRaw';
}

itemExtensions.register(new MaxValue());
