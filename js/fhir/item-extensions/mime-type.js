// questionnaire-mimeType: the MIME types an attachment may have (0..*).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class MimeType extends ItemExtension {
  repeats = true;
  urls = [FHIR.mimeType];
  canRead(node) { return node.type !== 'group'; }
  canWrite(node) { return !!node._mimeTypes?.length; }
  read(matches, node) {
    const types = matches.filter((e) => e.valueCode).map((e) => e.valueCode);
    if (types.length) node._mimeTypes = types;
  }
  write(node) { return node._mimeTypes.filter(Boolean).map((mime) => ({ url: FHIR.mimeType, valueCode: mime })); }
}

itemExtensions.register(new MimeType());
