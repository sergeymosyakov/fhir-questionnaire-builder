// questionnaire-minOccurs: the fewest rows of a repeating item.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class MinOccurs extends ItemExtension {
  urls = [FHIR.minOccurs];
  // R4 invariant (que-minoccurs-1): not on a display item, and only with required=true
  canWrite(node) { return node.repeats && node._minOccurs !== undefined && node.itemType !== 'display' && node.mandatory === true; }
  // the rule above, said before the export leaves it out
  warning(node) {
    return node.repeats && node._minOccurs !== undefined && node.mandatory !== true
      ? 'Min answers (questionnaire-minOccurs) is set but the item is not marked required — R4 context invariant requires required=true. The extension will be omitted from the export.'
      : null;
  }
  read([ext], node) { if (ext.valueInteger !== undefined) node._minOccurs = ext.valueInteger; }
  write(node) { return [{ url: FHIR.minOccurs, valueInteger: node._minOccurs }]; }
}

itemExtensions.register(new MinOccurs());
