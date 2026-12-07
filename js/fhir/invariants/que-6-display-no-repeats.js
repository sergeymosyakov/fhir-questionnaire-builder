// que-6: a display item does not repeat.
import { ItemInvariant, itemInvariants } from './item-invariant.js';

class DisplayNoRepeats extends ItemInvariant {
  field = 'repeats';
  forbids(node) { return node.itemType === 'display' && !!node.repeats; }
  message() { return 'Display items cannot have repeats — R4 invariant que-6. The repeats flag will be omitted from the export.'; }
}

itemInvariants.register(new DisplayNoRepeats());
