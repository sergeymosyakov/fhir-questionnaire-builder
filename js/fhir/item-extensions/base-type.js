// questionnaire-baseType: the FHIR type a profiled item stands for.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class BaseType extends ItemExtension {
  urls = [FHIR.baseType];
  read([ext], node) { if (ext.valueCode) node._baseType = ext.valueCode; }
  write(node) { return node._baseType ? [{ url: FHIR.baseType, valueCode: node._baseType }] : []; }
}

itemExtensions.register(new BaseType());
