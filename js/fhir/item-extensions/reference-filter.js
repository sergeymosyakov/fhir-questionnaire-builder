// questionnaire-referenceFilter: a FHIRPath filter for the references an item accepts.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class ReferenceFilter extends ItemExtension {
  urls = [FHIR.referenceFilter];
  canRead(node) { return node.itemType === 'reference'; }
  canWrite(node) { return node.itemType === 'reference' && !!node._referenceFilter; }
  read([ext], node) { if (ext.valueString) node._referenceFilter = ext.valueString; }
  write(node) { return [{ url: FHIR.referenceFilter, valueString: node._referenceFilter }]; }
}

itemExtensions.register(new ReferenceFilter());
