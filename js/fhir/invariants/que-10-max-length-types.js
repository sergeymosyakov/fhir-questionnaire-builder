// que-10: maxLength is only valid on boolean, decimal, integer, string/text, url and open-choice items.
import { ItemInvariant, itemInvariants } from './item-invariant.js';

const ALLOWED = new Set(['checkbox', 'decimal', 'integer', 'number', 'text', 'url', 'open-choice']);

class MaxLengthTypes extends ItemInvariant {
  field = 'maxLength';
  // an open-choice shown as a list (radio, checklist) keeps its FHIR type, so it is allowed too
  forbids(node) {
    const openChoiceList = node._fhirOpenChoice && (node.itemType === 'radio' || node.itemType === 'checklist');
    return node._maxLength !== undefined && node._maxLength !== null && !ALLOWED.has(node.itemType) && !openChoiceList;
  }
  reported(node) { return node.type === 'item' && this.forbids(node); }
  message(node) { return `maxLength is not valid for item type "${node.itemType}" — R4 invariant que-10 only allows it on boolean/decimal/integer/string/text/url/open-choice. The maxLength will be omitted from the export.`; }
}

itemInvariants.register(new MaxLengthTypes());
