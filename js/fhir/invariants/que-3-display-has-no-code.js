// que-3: a display item has no code.
import { ItemInvariant, itemInvariants } from './item-invariant.js';

class DisplayHasNoCode extends ItemInvariant {
  field = 'code';
  forbids(node) { return node.itemType === 'display' && !!node._codes?.length; }
  message() { return 'Display items cannot have item.code[] — R4 invariant que-3. The codes will be omitted from the export.'; }
}

itemInvariants.register(new DisplayHasNoCode());
