// questionnaire-referenceResource: the resource types a reference item may point to (0..*; the builder edits the first).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';
import { referenceTypesOf } from '../reference-types.js';

class ReferenceResource extends ItemExtension {
  repeats = true;
  urls = [FHIR.referenceResource];
  canRead(node) { return node.itemType === 'reference'; }
  canWrite(node) { return node.itemType === 'reference' && !!node.referenceResource; }
  read(matches, node) {
    const [first, ...more] = matches.map((e) => e.valueCode).filter(Boolean);
    if (first) node.referenceResource = first;
    if (more.length) node._moreReferenceResources = more;
  }
  write(node) { return referenceTypesOf(node).map((valueCode) => ({ url: FHIR.referenceResource, valueCode })); }
}

itemExtensions.register(new ReferenceResource());
