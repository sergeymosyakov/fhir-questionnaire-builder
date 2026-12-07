// questionnaire-choiceOrientation: choices laid out horizontally or vertically.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class ChoiceOrientation extends ItemExtension {
  urls = [FHIR.choiceOrientation];
  canRead(node) { return node.type !== 'group'; }
  read([ext], node) { if (ext.valueCode) node._choiceOrientation = ext.valueCode; }
  write(node) { return node._choiceOrientation ? [{ url: FHIR.choiceOrientation, valueCode: node._choiceOrientation }] : []; }
}

itemExtensions.register(new ChoiceOrientation());
