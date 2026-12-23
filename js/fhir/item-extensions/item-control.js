// questionnaire-itemControl: how the item is shown (radio buttons, check boxes, slider, a group's table, …).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

/** The control code on a FHIR item, which decides the builder's item type before the node exists. */
export const itemControlCode = (fhirItem) => (fhirItem.extension || []).find((e) => e.url === FHIR.itemControl)?.valueCodeableConcept?.coding?.[0]?.code;

const coded = (code) => [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code }] } }];

const PICKERS = new Set(['radio-button', 'check-box']);
const PICKER_TYPES = new Set(['choice', 'open-choice', 'coding', 'group']);
const codeFor = (node) => {
  if (node.itemType === 'radio') return node._itemControl === 'atable' ? 'atable' : 'radio-button';
  if (node.itemType === 'checklist') return node._itemControl === 'atable' ? 'atable' : 'check-box';
  return node._itemControl;
};

class ItemControl extends ItemExtension {
  urls = [FHIR.itemControl];
  // a concept with no code, or radio-button / check-box on a question that offers no choices, stays as written
  consumed(e, fhirItem) {
    const code = e.valueCodeableConcept?.coding?.[0]?.code;
    return !!code && (!PICKERS.has(code) || PICKER_TYPES.has(fhirItem.type));
  }
  // radio-button and check-box are the item types themselves
  read([ext], node, fhirItem) {
    const code = itemControlCode(fhirItem);
    if (code) node._itemControlConcept = JSON.parse(JSON.stringify(ext.valueCodeableConcept));
    if (node.type === 'group' ? code : code && code !== 'radio-button' && code !== 'check-box') node._itemControl = code;
  }
  write(node) {
    const code = codeFor(node);
    if (!code) return [];
    // the imported concept (other codings, system, display) while its first code is still the one chosen
    const kept = node._itemControlConcept;
    return kept?.coding?.[0]?.code === code ? [{ url: FHIR.itemControl, valueCodeableConcept: JSON.parse(JSON.stringify(kept)) }] : coded(code);
  }
}

itemExtensions.register(new ItemControl());
