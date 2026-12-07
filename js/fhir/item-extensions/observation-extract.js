// sdc-questionnaire-observationExtract: the item (or group) is turned into an Observation on extraction.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class ObservationExtract extends ItemExtension {
  urls = [FHIR.observationExtract];
  canWrite(node) { return node._observationExtract != null && node.itemType !== 'display'; }
  read([ext], node) {
    node._observationExtract = ext.valueBoolean !== false;
    if (ext.valueCode) node._observationExtractCode = ext.valueCode;
  }
  write(node) {
    // a relationship code (component/member/derived/independent) is kept as written; otherwise the boolean flag
    return [node._observationExtract === true && node._observationExtractCode
      ? { url: FHIR.observationExtract, valueCode: node._observationExtractCode }
      : { url: FHIR.observationExtract, valueBoolean: node._observationExtract !== false }];
  }
}

itemExtensions.register(new ObservationExtract());
