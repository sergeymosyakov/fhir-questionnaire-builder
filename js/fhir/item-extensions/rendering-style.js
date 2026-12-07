// rendering-style: CSS for the item text (an extension of item.text).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class RenderingStyle extends ItemExtension {
  urls = [FHIR.renderingStyle];
  target = '_text';
  read([ext], node) { node._renderStyle = ext.valueString || ''; }
  write(node) { return node._renderStyle ? [{ url: FHIR.renderingStyle, valueString: node._renderStyle }] : []; }
}

itemExtensions.register(new RenderingStyle());
