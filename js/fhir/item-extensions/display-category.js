// questionnaire-displayCategory: the purpose of a text (instructions, help, …). Which items may carry it depends on the FHIR version.
import { ItemExtension, itemExtensions, dropExtension } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

// The FHIR types of an item that may carry it, by version: R4 any but display, R4B only display, R5 any (R4B and R5 checked against hl7.org).
const ALLOWED = {
  R4:  (type) => type !== 'display',
  R4B: (type) => type === 'display',
  R5:  () => true,
};
const NOTE = {
  R4:  'questionnaire-displayCategory is not allowed on a display item in R4 (R4B allows it only there, R5 on any item). It will be omitted from the export.',
  R4B: 'questionnaire-displayCategory is allowed only on a display item in R4B (R5 allows it on any item). It will be omitted from the export.',
};

class DisplayCategory extends ItemExtension {
  urls = [FHIR.displayCategory];
  canRead(node) { return node.type === 'group' || node.itemType === 'display'; }
  // on any other item the builder has no use for it: it stays in pass-through and goes out as written (the version still decides in enforce())
  consumed(_entry, fhirItem) { return fhirItem.type === 'group' || fhirItem.type === 'display'; }
  canWrite(node) { return !!node._displayCategory; }
  read([ext], node) {
    const code = ext.valueCodeableConcept?.coding?.[0]?.code;
    if (code) node._displayCategory = code;
  }
  write(node) { return [{ url: FHIR.displayCategory, valueCodeableConcept: { coding: [{ system: FHIR.displayCategoryCS, code: node._displayCategory }] } }]; }

  warning(node, version) {
    const type = node.itemType === 'display' ? 'display' : 'other';
    return node._displayCategory && ALLOWED[version] && !ALLOWED[version](type) ? NOTE[version] : null;
  }
  enforce(item, version) { if (ALLOWED[version] && !ALLOWED[version](item.type)) dropExtension(item, FHIR.displayCategory); }
}

itemExtensions.register(new DisplayCategory());
