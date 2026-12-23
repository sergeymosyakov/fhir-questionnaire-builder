// questionnaire-unit: the default unit of a number or quantity.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';
import { UCUM_URL } from '../urls/ucum.js';

const NUMERIC = new Set(['quantity', 'decimal', 'integer']);

/** The imported coding (system, display) while the code is unchanged; a chosen unit is UCUM. */
export const unitCodingOf = (node) => (node._unitCoding?.code === node.quantityUnit ? { ...node._unitCoding } : { system: UCUM_URL.system, code: node.quantityUnit });

class Unit extends ItemExtension {
  urls = [FHIR.unit];
  canRead(node) { return NUMERIC.has(node.itemType); }
  // a quantity with its own unit list has no place for a default: one the list does not repeat stays as written
  consumed(e, fhirItem) {
    const coding = e.valueCoding;
    if (!coding?.code) return false;
    const options = fhirItem.type === 'quantity' ? (fhirItem.extension || []).filter((x) => x.url === FHIR.unitOption) : [];
    return !options.length || options.some((x) => x.valueCoding?.code === coding.code && x.valueCoding?.system === coding.system);
  }
  // R4: only valid on integer and decimal (invariant type='integer' or type='decimal')
  canWrite(node) { return (node.itemType === 'integer' || node.itemType === 'decimal') && !!node.quantityUnit; }
  read([ext], node, fhirItem) {
    if (!this.consumed(ext, fhirItem)) return; // a kept entry is not offered for editing
    node.quantityUnit = ext.valueCoding.code;
    node._unitCoding = { ...ext.valueCoding };
  }
  write(node) { return [{ url: FHIR.unit, valueCoding: unitCodingOf(node) }]; }
}

itemExtensions.register(new Unit());
