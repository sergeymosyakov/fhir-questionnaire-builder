// sdc-questionnaire-columnCount: how many columns the options of a choice question are laid out in.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class ColumnCount extends ItemExtension {
  urls = [FHIR.columnCount];
  canRead(node) { return node.type !== 'group'; }
  canWrite(node) { return Number.isInteger(node._columnCount) && node._columnCount > 1; }
  read([ext], node) {
    const count = ext.valuePositiveInt ?? ext.valueInteger; // older files wrote valueInteger
    if (Number.isInteger(count) && count > 1) node._columnCount = count;
  }
  write(node) { return [{ url: FHIR.columnCount, valuePositiveInt: node._columnCount }]; }
}

itemExtensions.register(new ColumnCount());
