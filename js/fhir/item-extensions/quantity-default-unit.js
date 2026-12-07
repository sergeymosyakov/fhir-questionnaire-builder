// A quantity's single default unit is written as a unitOption, because R4 requires unitOption or unitValueSet on a quantity.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';
import { UCUM_URL } from '../urls/ucum.js';

class QuantityDefaultUnit extends ItemExtension {
  urls = [FHIR.unitOption];
  canRead() { return false; } // read back as the item's unit option list
  canWrite(node) { return node.itemType === 'quantity' && !!node.quantityUnit && !node._unitOptions?.length; }
  write(node) { return [{ url: FHIR.unitOption, valueCoding: { system: UCUM_URL.system, code: node.quantityUnit } }]; }
}

itemExtensions.register(new QuantityDefaultUnit());
