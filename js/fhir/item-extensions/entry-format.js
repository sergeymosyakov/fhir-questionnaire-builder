// entryFormat: a hint of how to type the answer (older files: sdc-questionnaire-entryFormat).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class EntryFormat extends ItemExtension {
  urls = [FHIR.entryFormat, FHIR.entryFormatSdc];
  canRead(node) { return node.type !== 'group'; }
  read([ext], node) { if (ext.valueString) node._entryFormat = ext.valueString; }
  write(node) { return node._entryFormat ? [{ url: FHIR.entryFormat, valueString: node._entryFormat }] : []; }
}

itemExtensions.register(new EntryFormat());
