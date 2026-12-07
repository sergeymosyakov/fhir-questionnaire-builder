// The item's original FHIR type, when the builder shows it as another.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class FhirType extends ItemExtension {
  urls = [FHIR.fhirType];
  read([ext], node) { if (ext.valueString || ext.valueCode) node._fhirType = ext.valueString || ext.valueCode; }
  write(node) { return node._fhirType ? [{ url: FHIR.fhirType, valueString: node._fhirType }] : []; }
}

itemExtensions.register(new FhirType());
