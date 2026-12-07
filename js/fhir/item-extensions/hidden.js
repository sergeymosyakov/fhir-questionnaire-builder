// questionnaire-hidden: the item is not shown (older files: sdc-questionnaire-hidden).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class Hidden extends ItemExtension {
  urls = [FHIR.hidden, FHIR.hiddenSdc];
  canWrite(node) { return !!node._hidden; }
  read([ext], node) { if (ext.valueBoolean === true) node._hidden = true; }
  write() { return [{ url: FHIR.hidden, valueBoolean: true }]; }
}

itemExtensions.register(new Hidden());
