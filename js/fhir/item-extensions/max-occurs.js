// questionnaire-maxOccurs: the most rows of a repeating item.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class MaxOccurs extends ItemExtension {
  urls = [FHIR.maxOccurs];
  canWrite(node) { return node.repeats && node._maxOccurs !== undefined; }
  read([ext], node) { if (ext.valueInteger !== undefined) node._maxOccurs = ext.valueInteger; }
  write(node) { return [{ url: FHIR.maxOccurs, valueInteger: node._maxOccurs }]; }
}

itemExtensions.register(new MaxOccurs());
