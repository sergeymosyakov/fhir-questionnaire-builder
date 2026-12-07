// An item extension that carries one FHIRPath (or other language) expression in a node property.
import { ItemExtension } from './item-extension.js';

export class ExpressionExtension extends ItemExtension {
  /** Node property holding the expression text, and the one holding a language that is not FHIRPath. */
  prop = '';
  langProp = '';

  read([ext], node) {
    if (!ext.valueExpression) return;
    node[this.prop] = ext.valueExpression.expression || '';
    // a language other than FHIRPath (CQL, a FHIR query) is kept, or export would relabel it
    if (ext.valueExpression.language && ext.valueExpression.language !== 'text/fhirpath') node[this.langProp] = ext.valueExpression.language;
  }

  write(node) {
    return node[this.prop] ? [{ url: this.urls[0], valueExpression: { language: node[this.langProp] || 'text/fhirpath', expression: node[this.prop] } }] : [];
  }
}
