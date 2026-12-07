// questionnaire-unitValueSet: the ValueSet of units a quantity may use.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

const NUMERIC = new Set(['quantity', 'decimal', 'integer']);

class UnitValueSet extends ItemExtension {
  urls = [FHIR.unitValueSet];
  canRead(node) { return NUMERIC.has(node.itemType); }
  canWrite(node) { return node.itemType === 'quantity' && !!node._unitValueSet; }
  read([ext], node) { if (ext.valueCanonical) node._unitValueSet = ext.valueCanonical; }
  write(node) { return [{ url: FHIR.unitValueSet, valueCanonical: node._unitValueSet }]; }
}

itemExtensions.register(new UnitValueSet());
