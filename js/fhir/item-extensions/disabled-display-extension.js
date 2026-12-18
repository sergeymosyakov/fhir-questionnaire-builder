// An R4/R4B file carries the R5 disabledDisplay in a builder-private extension; it is read back here (written natively, then moved by the version).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { ITEM_DISABLED_DISPLAY_EXTENSION_URL } from '../format-registry.js';

class DisabledDisplayExtension extends ItemExtension {
  urls = [ITEM_DISABLED_DISPLAY_EXTENSION_URL];
  canWrite() { return false; }
  read([ext], node) { if (ext.valueCode) node._disabledDisplay = ext.valueCode; }
}

itemExtensions.register(new DisabledDisplayExtension());
