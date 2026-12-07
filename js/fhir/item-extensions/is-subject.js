// sdc-questionnaire-isSubject: the item whose answer identifies the subject of the response.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class IsSubject extends ItemExtension {
  urls = [FHIR.isSubject];
  canRead(node) { return node.type !== 'group'; }
  canWrite(node) { return !!node._isSubject && node.type === 'item' && node.itemType !== 'display'; }
  read([ext], node) { if (ext.valueBoolean === true) node._isSubject = true; }
  write() { return [{ url: FHIR.isSubject, valueBoolean: true }]; }
}

itemExtensions.register(new IsSubject());
