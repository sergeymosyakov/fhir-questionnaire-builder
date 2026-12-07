// rendering-xhtml: the item text as XHTML (an extension of item.text).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class RenderingXhtml extends ItemExtension {
  urls = [FHIR.renderingXhtml];
  target = '_text';
  read([ext], node) { node._renderXhtml = ext.valueString || ''; }
  write(node) { return node._renderXhtml ? [{ url: FHIR.renderingXhtml, valueString: node._renderXhtml }] : []; }
}

itemExtensions.register(new RenderingXhtml());
