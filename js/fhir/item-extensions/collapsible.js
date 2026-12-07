// sdc-questionnaire-collapsible: a group the reader can fold.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class Collapsible extends ItemExtension {
  urls = [FHIR.collapsible];
  canRead(node) { return node.type === 'group'; }
  canWrite(node) { return node.type === 'group' && !!node._collapsible; }
  read([ext], node) { if (ext.valueCode) node._collapsible = ext.valueCode; }
  write(node) { return node._collapsible ? [{ url: FHIR.collapsible, valueCode: node._collapsible }] : []; }
}

itemExtensions.register(new Collapsible());
