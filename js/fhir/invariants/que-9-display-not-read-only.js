// que-9: a display item is not read-only.
import { ItemInvariant, itemInvariants } from './item-invariant.js';

class DisplayNotReadOnly extends ItemInvariant {
  field = 'readOnly';
  forbids(node) { return node.itemType === 'display' && (!!node._readOnly || !!node._readOnlyExpr); }
  message() { return 'Display items cannot have readOnly — R4 invariant que-9. The readOnly flag will be omitted from the export.'; }
}

itemInvariants.register(new DisplayNotReadOnly());
