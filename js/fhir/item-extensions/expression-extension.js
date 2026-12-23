// An item extension that carries one FHIRPath (or other language) expression in a node property.
import { ItemExtension } from './item-extension.js';

export class ExpressionExtension extends ItemExtension {
  /** Node property holding the expression text, and the one holding a language that is not FHIRPath. */
  prop = '';
  langProp = '';

  // an expression given only by reference is not taken: it stays in pass-through
  consumed(e) { return !!e.valueExpression?.expression; }

  read([ext], node) {
    if (!ext.valueExpression?.expression) return;
    const { expression, language, name, description, reference } = ext.valueExpression;
    node[this.prop] = expression;
    // a language other than FHIRPath (CQL, a FHIR query) is kept, or export would relabel it
    const otherLanguage = language && language !== 'text/fhirpath' ? language : undefined;
    if (this.langProp && otherLanguage) node[this.langProp] = otherLanguage;
    const keptLanguage = this.langProp ? undefined : otherLanguage;
    if (name || description || reference || keptLanguage) node[this.prop + 'Meta'] = { of: expression, name, description, reference, language: keptLanguage };
  }

  write(node) {
    const expression = node[this.prop];
    if (!expression) return [];
    const meta = node[this.prop + 'Meta'] || {};
    const same = meta.of === expression; // description, reference and language describe the imported text only
    const value = {
      ...(meta.name ? { name: meta.name } : {}),
      ...(same && meta.description ? { description: meta.description } : {}),
      language: (this.langProp ? node[this.langProp] : same && meta.language) || 'text/fhirpath',
      expression,
      ...(same && meta.reference ? { reference: meta.reference } : {}),
    };
    return [{ url: this.urls[0], valueExpression: value }];
  }
}
