// sdc-questionnaire-candidateExpression: suggested answers come from an expression.
import { itemExtensions } from './item-extension.js';
import { ExpressionExtension } from './expression-extension.js';
import { FHIR } from '../urls/fhir.js';

class CandidateExpression extends ExpressionExtension {
  urls = [FHIR.candidateExpression];
  prop = '_candidateExpression';
  langProp = '_candidateExpressionLanguage';
  canRead(node) { return node.type !== 'group'; } // a group's own answer options come from nowhere
}

itemExtensions.register(new CandidateExpression());
