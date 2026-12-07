// sdc-questionnaire-shortText: an abbreviated label for summaries.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class ShortText extends ItemExtension {
  urls = [FHIR.shortText];
  consumed(e) { return !!e.valueString; }
  read([ext], node) { if (ext.valueString) node._shortText = ext.valueString; }
  write(node) { return node._shortText ? [{ url: FHIR.shortText, valueString: node._shortText }] : []; }
}

itemExtensions.register(new ShortText());
