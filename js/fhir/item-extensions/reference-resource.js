// questionnaire-referenceResource: the resource type a reference item may point to.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class ReferenceResource extends ItemExtension {
  urls = [FHIR.referenceResource];
  canRead(node) { return node.itemType === 'reference'; }
  canWrite(node) { return node.itemType === 'reference' && !!node.referenceResource; }
  read([ext], node) { if (ext.valueCode) node.referenceResource = ext.valueCode; }
  write(node) { return [{ url: FHIR.referenceResource, valueCode: node.referenceResource }]; }
}

itemExtensions.register(new ReferenceResource());
