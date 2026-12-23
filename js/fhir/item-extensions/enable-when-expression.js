// sdc-questionnaire-enableWhenExpression: a FHIRPath condition for showing the item.
import { itemExtensions } from './item-extension.js';
import { ExpressionExtension } from './expression-extension.js';
import { FHIR } from '../urls/fhir.js';

class EnableWhenExpression extends ExpressionExtension {
  urls = [FHIR.enableWhenExpression];
  prop = 'enableWhenExpression';
}

itemExtensions.register(new EnableWhenExpression());
