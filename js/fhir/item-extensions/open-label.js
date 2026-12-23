// sdc-questionnaire-openLabel: the label of the free-text choice of an open-choice item.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

// open-choice also when it is shown as radio buttons or check boxes
const isOpenChoice = (node) => node.itemType === 'open-choice' || !!node._fhirOpenChoice;

class OpenLabel extends ItemExtension {
  urls = [FHIR.openLabel];
  canRead(node) { return isOpenChoice(node); }
  canWrite(node) { return isOpenChoice(node) && !!node._openLabel; }
  read([ext], node) { if (ext.valueString) node._openLabel = ext.valueString; }
  write(node) { return node._openLabel ? [{ url: FHIR.openLabel, valueString: node._openLabel }] : []; }
}

itemExtensions.register(new OpenLabel());
