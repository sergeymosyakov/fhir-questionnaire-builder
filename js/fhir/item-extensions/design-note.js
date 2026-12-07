// designNote: a note for the form's authors, not shown to the people filling it in.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class DesignNote extends ItemExtension {
  urls = [FHIR.designNote];
  read([ext], node) {
    if (ext.valueMarkdown) node._designNote = ext.valueMarkdown;
    else if (ext.valueString) node._designNote = ext.valueString;
  }
  write(node) { return node._designNote ? [{ url: FHIR.designNote, valueMarkdown: node._designNote }] : []; }
}

itemExtensions.register(new DesignNote());
