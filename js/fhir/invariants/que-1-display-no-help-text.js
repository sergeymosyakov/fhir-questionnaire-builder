// que-1: a display item has no nested items, so the help text (a nested display item) never applies to one.
import { ItemInvariant, itemInvariants } from './item-invariant.js';

class DisplayNoHelpText extends ItemInvariant {
  field = 'helpText';
  forbids(node) { return !!node._helpText && node.itemType === 'display'; }
  message() { return 'Help text is not valid on a display item (FHIR que-1 forbids nested items on display items) and will be omitted from the export.'; }
}

itemInvariants.register(new DisplayNoHelpText());
