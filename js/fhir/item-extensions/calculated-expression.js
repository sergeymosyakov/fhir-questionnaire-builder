// sdc-questionnaire-calculatedExpression: the value is computed (a group can carry one too).
import { itemExtensions } from './item-extension.js';
import { ExpressionExtension } from './expression-extension.js';
import { FHIR } from '../urls/fhir.js';

class CalculatedExpression extends ExpressionExtension {
  urls = [FHIR.calculatedExpression];
  prop = '_calculatedExpr';
  langProp = '_calculatedExprLanguage';
}

itemExtensions.register(new CalculatedExpression());
