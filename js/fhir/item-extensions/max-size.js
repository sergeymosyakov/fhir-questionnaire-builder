// questionnaire-maxSize: the largest attachment, in MB.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class MaxSize extends ItemExtension {
  urls = [FHIR.maxSize];
  canRead(node) { return node.type !== 'group'; }
  read([ext], node) { if (ext.valueDecimal !== undefined) node._maxFileSizeMB = ext.valueDecimal; }
  write(node) { return node._maxFileSizeMB !== undefined && node._maxFileSizeMB !== null ? [{ url: FHIR.maxSize, valueDecimal: node._maxFileSizeMB }] : []; }
}

itemExtensions.register(new MaxSize());
