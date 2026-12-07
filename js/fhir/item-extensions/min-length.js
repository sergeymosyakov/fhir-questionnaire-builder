// sdc-questionnaire-minLength: the fewest characters an answer may have.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class MinLength extends ItemExtension {
  urls = [FHIR.minLength];
  canRead(node) { return node.type !== 'group'; }
  read([ext], node) { if (ext.valueInteger !== undefined) node._minLength = ext.valueInteger; }
  write(node) { return node._minLength !== undefined && node._minLength !== null ? [{ url: FHIR.minLength, valueInteger: node._minLength }] : []; }
}

itemExtensions.register(new MinLength());
