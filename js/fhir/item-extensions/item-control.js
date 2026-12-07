// questionnaire-itemControl: how the item is shown (radio buttons, check boxes, slider, a group's table, …).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

/** The control code on a FHIR item, which decides the builder's item type before the node exists. */
export const itemControlCode = (fhirItem) => (fhirItem.extension || []).find((e) => e.url === FHIR.itemControl)?.valueCodeableConcept?.coding?.[0]?.code;

const coded = (code) => [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code }] } }];

class ItemControl extends ItemExtension {
  urls = [FHIR.itemControl];
  // radio-button and check-box are the item types themselves
  read(matches, node, fhirItem) {
    const code = itemControlCode(fhirItem);
    if (node.type === 'group' ? code : code && code !== 'radio-button' && code !== 'check-box') node._itemControl = code;
  }
  write(node) {
    if (node.itemType === 'radio') return coded(node._itemControl === 'atable' ? 'atable' : 'radio-button');
    if (node.itemType === 'checklist') return coded(node._itemControl === 'atable' ? 'atable' : 'check-box');
    return node._itemControl ? coded(node._itemControl) : [];
  }
}

itemExtensions.register(new ItemControl());
