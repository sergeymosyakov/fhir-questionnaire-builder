// questionnaire-unitValueSet: the ValueSet of units a quantity may use.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class UnitValueSet extends ItemExtension {
  urls = [FHIR.unitValueSet];
  canRead(node) { return node.itemType === 'quantity'; }
  canWrite(node) { return node.itemType === 'quantity' && !!node._unitValueSet; }
  read([ext], node) { if (ext.valueCanonical) node._unitValueSet = ext.valueCanonical; }
  write(node) { return [{ url: FHIR.unitValueSet, valueCanonical: node._unitValueSet }]; }
}

itemExtensions.register(new UnitValueSet());
