// sdc-questionnaire-answerExpression: the permitted answers come from an expression.
import { itemExtensions } from './item-extension.js';
import { ExpressionExtension } from './expression-extension.js';
import { FHIR } from '../urls/fhir.js';

class AnswerExpression extends ExpressionExtension {
  urls = [FHIR.answerExpression];
  prop = '_answerExpression';
  langProp = '_answerExpressionLanguage';
  canRead(node) { return node.type !== 'group'; } // a group's own answer options come from nowhere
}

itemExtensions.register(new AnswerExpression());
