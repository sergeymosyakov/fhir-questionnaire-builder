// sdc-questionnaire-initialExpression: the starting value is computed.
import { itemExtensions } from './item-extension.js';
import { ExpressionExtension } from './expression-extension.js';
import { FHIR } from '../urls/fhir.js';

class InitialExpression extends ExpressionExtension {
  urls = [FHIR.initialExpression];
  prop = '_initialExpr';
  langProp = '_initialExprLanguage';
}

itemExtensions.register(new InitialExpression());
