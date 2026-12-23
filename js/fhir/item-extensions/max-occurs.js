// questionnaire-maxOccurs: the most rows of a repeating item; its value may be a FHIRPath (cqf-expression on valueInteger).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';
import { cqfExpressionOf, cqfExpressionExt } from '../cqf-expression.js';

class MaxOccurs extends ItemExtension {
  urls = [FHIR.maxOccurs];
  canWrite(node) { return node.repeats && (node._maxOccurs !== undefined || !!node._maxOccursExpr); }
  read([ext], node) {
    if (ext.valueInteger !== undefined) node._maxOccurs = ext.valueInteger;
    node._maxOccursExpr = cqfExpressionOf(ext._valueInteger) || undefined;
  }
  write(node) {
    return [{
      url: FHIR.maxOccurs,
      ...(node._maxOccurs !== undefined ? { valueInteger: node._maxOccurs } : {}),
      ...(node._maxOccursExpr ? { _valueInteger: { extension: [cqfExpressionExt(node._maxOccursExpr)] } } : {}),
    }];
  }
}

itemExtensions.register(new MaxOccurs());
