// questionnaire-signatureRequired: the signature types an item needs (0..*).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

// the imported concept (text, further codings) while its first coding is unchanged
function conceptOf({ system, code, display, concept }) {
  const first = concept?.coding?.[0];
  if (first && (first.system || '') === system && (first.code || '') === code && (first.display || '') === display) return JSON.parse(JSON.stringify(concept));
  return { coding: [Object.fromEntries(Object.entries({ system, code, display }).filter(([, v]) => v))] };
}

class SignatureRequired extends ItemExtension {
  repeats = true;
  urls = [FHIR.signatureRequired];
  canRead(node) { return node.type !== 'group'; }
  canWrite(node) { return !!node._signatureRequired?.length; }
  // a concept with no coding is not listed in the builder: it stays in pass-through
  consumed(e) { return !!e.valueCodeableConcept?.coding?.[0]; }
  read(matches, node) {
    const sigs = matches.filter((e) => this.consumed(e)).map((e) => {
      const c = e.valueCodeableConcept.coding[0];
      return { system: c.system || '', code: c.code || '', display: c.display || '', concept: JSON.parse(JSON.stringify(e.valueCodeableConcept)) };
    });
    if (sigs.length) node._signatureRequired = sigs;
  }
  write(node) {
    return node._signatureRequired.map((sig) => ({ url: FHIR.signatureRequired, valueCodeableConcept: conceptOf(sig) }));
  }
}

itemExtensions.register(new SignatureRequired());
