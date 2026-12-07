// questionnaire-unit: the default unit of a number or quantity.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';
import { UCUM_URL } from '../urls/ucum.js';

const NUMERIC = new Set(['quantity', 'decimal', 'integer']);

class Unit extends ItemExtension {
  urls = [FHIR.unit];
  canRead(node) { return NUMERIC.has(node.itemType); }
  // R4: only valid on integer and decimal (invariant type='integer' or type='decimal')
  canWrite(node) { return (node.itemType === 'integer' || node.itemType === 'decimal') && !!node.quantityUnit; }
  read([ext], node) { if (ext.valueCoding?.code) node.quantityUnit = ext.valueCoding.code; }
  write(node) { return [{ url: FHIR.unit, valueCoding: { system: UCUM_URL.system, code: node.quantityUnit } }]; }
}

itemExtensions.register(new Unit());
