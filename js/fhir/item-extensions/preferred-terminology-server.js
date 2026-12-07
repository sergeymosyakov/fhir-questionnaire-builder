// sdc-questionnaire-preferredTerminologyServer: the terminology server to use for this item.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class PreferredTerminologyServer extends ItemExtension {
  urls = [FHIR.preferredTerminologyServer, FHIR.preferredTerminologyServerSdc];
  read([ext], node) { if (ext.valueUrl) node._preferredTermServer = ext.valueUrl; }
  write(node) { return node._preferredTermServer ? [{ url: FHIR.preferredTerminologyServer, valueUrl: node._preferredTermServer }] : []; }
}

itemExtensions.register(new PreferredTerminologyServer());
