// questionnaire-referenceProfile: profiles the target of a reference must follow (0..*).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class ReferenceProfile extends ItemExtension {
  repeats = true;
  urls = [FHIR.referenceProfile];
  canRead(node) { return node.itemType === 'reference'; }
  canWrite(node) { return node.itemType === 'reference' && !!node._referenceProfiles?.length; }
  read(matches, node) { node._referenceProfiles = matches.map((e) => e.valueCanonical).filter(Boolean); }
  write(node) { return node._referenceProfiles.map((url) => ({ url: FHIR.referenceProfile, valueCanonical: url })); }
}

itemExtensions.register(new ReferenceProfile());
