// questionnaire-usageMode: when the item is relevant (capture, display, …).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class UsageMode extends ItemExtension {
  urls = [FHIR.usageMode];
  read([ext], node) { if (ext.valueCode) node._usageMode = ext.valueCode; }
  write(node) { return node._usageMode ? [{ url: FHIR.usageMode, valueCode: node._usageMode }] : []; }
}

itemExtensions.register(new UsageMode());
