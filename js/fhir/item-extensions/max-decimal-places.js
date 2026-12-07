// maxDecimalPlaces: the most digits after the decimal point.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class MaxDecimalPlaces extends ItemExtension {
  urls = [FHIR.maxDecimalPlaces];
  consumed(e) { return e.valueInteger !== undefined; }
  canWrite(node) { return node._maxDecimalPlaces !== undefined; }
  read([ext], node) { if (ext.valueInteger !== undefined) node._maxDecimalPlaces = ext.valueInteger; }
  write(node) { return [{ url: FHIR.maxDecimalPlaces, valueInteger: node._maxDecimalPlaces }]; }
}

itemExtensions.register(new MaxDecimalPlaces());
