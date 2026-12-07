// sdc-questionnaire-enableWhenExpression: a FHIRPath condition for showing the item.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class EnableWhenExpression extends ItemExtension {
  urls = [FHIR.enableWhenExpression];
  read([ext], node) { if (ext.valueExpression) node.enableWhenExpression = ext.valueExpression.expression || ''; }
  write(node) { return node.enableWhenExpression ? [{ url: FHIR.enableWhenExpression, valueExpression: { language: 'text/fhirpath', expression: node.enableWhenExpression } }] : []; }
}

itemExtensions.register(new EnableWhenExpression());
