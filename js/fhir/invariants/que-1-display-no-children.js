// que-1: a display item has no nested items, so any it holds (imported from a file that has them) cannot be exported.
import { ItemInvariant, itemInvariants } from './item-invariant.js';

class DisplayNoChildren extends ItemInvariant {
  field = 'children';
  forbids(node) { return node.itemType === 'display' && node.children?.length > 0; }
  message() { return 'A display item cannot have nested items (FHIR que-1) — its child items will be omitted from the export.'; }
}

itemInvariants.register(new DisplayNoChildren());
