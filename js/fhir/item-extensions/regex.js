// questionnaire-regex: a pattern an answer must match.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class Regex extends ItemExtension {
  urls = [FHIR.regex];
  canRead(node) { return node.type !== 'group'; }
  read([ext], node) { if (ext.valueString) node._regex = ext.valueString; }
  write(node) { return node._regex ? [{ url: FHIR.regex, valueString: node._regex }] : []; }
}

itemExtensions.register(new Regex());
