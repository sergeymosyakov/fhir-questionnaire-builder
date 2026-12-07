// sdc-questionnaire-openLabel: the label of the free-text choice of an open-choice item.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class OpenLabel extends ItemExtension {
  urls = [FHIR.openLabel];
  canRead(node) { return node.itemType === 'open-choice'; }
  canWrite(node) { return node.itemType === 'open-choice' && !!node._openLabel; }
  read([ext], node) { if (ext.valueString) node._openLabel = ext.valueString; }
  write(node) { return node._openLabel ? [{ url: FHIR.openLabel, valueString: node._openLabel }] : []; }
}

itemExtensions.register(new OpenLabel());
