// que-6: a display item is not required.
import { ItemInvariant, itemInvariants } from './item-invariant.js';

class DisplayNotRequired extends ItemInvariant {
  field = 'required';
  forbids(node) { return node.itemType === 'display' && node.mandatory === true; }
  message() { return 'Display items cannot be required — R4 invariant que-6. The required flag will be omitted from the export.'; }
}

itemInvariants.register(new DisplayNotRequired());
