// rendering-markdown: the item text as Markdown (an extension of item.text).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class RenderingMarkdown extends ItemExtension {
  urls = [FHIR.renderingMarkdown];
  target = '_text';
  read([ext], node) { node._renderMarkdown = ext.valueMarkdown || ext.valueString || ''; }
  write(node) { return node._renderMarkdown ? [{ url: FHIR.renderingMarkdown, valueMarkdown: node._renderMarkdown }] : []; }
}

itemExtensions.register(new RenderingMarkdown());
