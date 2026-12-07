// An R4/R4B file carries the R5 answerConstraint in a builder-private extension; it is read back here (written natively, then moved by the version).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { ITEM_ANSWER_CONSTRAINT_EXTENSION_URL } from '../format-registry.js';

class AnswerConstraintExtension extends ItemExtension {
  urls = [ITEM_ANSWER_CONSTRAINT_EXTENSION_URL];
  canRead(node) { return node.type !== 'group'; }
  canWrite() { return false; }
  read([ext], node) { if (ext.valueCode) node._answerConstraint = ext.valueCode; }
}

itemExtensions.register(new AnswerConstraintExtension());
