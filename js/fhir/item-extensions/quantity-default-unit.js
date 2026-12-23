// A quantity's single default unit is written as a unitOption, because R4 requires unitOption or unitValueSet on a quantity.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';
import { unitCodingOf } from './unit.js';

class QuantityDefaultUnit extends ItemExtension {
  repeats = true;
  urls = [FHIR.unitOption];
  supersedes = [FHIR.unit];
  canRead() { return false; } // read back as the item's unit option list
  canWrite(node) { return node.itemType === 'quantity' && !!node.quantityUnit && !node._unitOptions?.length; }
  write(node) { return [{ url: FHIR.unitOption, valueCoding: unitCodingOf(node) }]; }
}

itemExtensions.register(new QuantityDefaultUnit());
