// questionnaire-signatureRequired: the signature types an item needs (0..*).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class SignatureRequired extends ItemExtension {
  urls = [FHIR.signatureRequired];
  canRead(node) { return node.type !== 'group'; }
  canWrite(node) { return !!node._signatureRequired?.length; }
  read(matches, node) {
    node._signatureRequired = matches.filter((e) => e.valueCodeableConcept?.coding?.[0]).map((e) => {
      const c = e.valueCodeableConcept.coding[0];
      return { system: c.system || '', code: c.code || '', display: c.display || '' };
    });
  }
  write(node) {
    return node._signatureRequired.map((sig) => ({ url: FHIR.signatureRequired, valueCodeableConcept: { coding: [Object.fromEntries(Object.entries({ system: sig.system, code: sig.code, display: sig.display }).filter(([, v]) => v))] } }));
  }
}

itemExtensions.register(new SignatureRequired());
