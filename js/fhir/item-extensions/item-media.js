// sdc-questionnaire-itemMedia: an image, audio or video attached to the question.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class ItemMedia extends ItemExtension {
  urls = [FHIR.itemMedia];
  canRead(node) { return node.type !== 'group'; }
  read([ext], node) { if (ext.valueAttachment) node._itemMedia = ext.valueAttachment; }
  write(node) { return node._itemMedia ? [{ url: FHIR.itemMedia, valueAttachment: node._itemMedia }] : []; }
}

itemExtensions.register(new ItemMedia());
