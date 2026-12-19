import { ExpressionSection } from './base-section.js';
import { EXPR_SECTIONS } from './registry.js';
import { makeSectionBlock } from './helpers.js';

class InitSection extends ExpressionSection {
  initPending(node) {
    return { initExpr: node._initialExpr || '' };
  }

  build(pending) {
    return makeSectionBlock(
      'Initial Expression',
      'sdc-questionnaire-initialExpression',
      'Evaluated once on load and after clicking \u21BA Re-init in the Variables panel.',
      pending.initExpr,
      'expr-init-ta',
      'e.g. %age > 18 or %today',
      val => { pending.initExpr = val; },
      { node: pending.node },
    );
  }

  commit(pending, node) {
    const next = pending.initExpr.trim() || undefined;
    if (next !== node._initialExpr) node._initialExprLanguage = undefined; // an edited text is FHIRPath; an untouched one keeps its language (CQL)
    node._initialExpr = next;
  }

  buildPatch(pending, node) {
    const text = pending.initExpr.trim();
    const unchanged = text === (node._initialExpr || '');
    return { _initialExpr: text || null, _initialExprLanguage: unchanged ? (node._initialExprLanguage ?? null) : null };
  }
}

EXPR_SECTIONS.push(new InitSection());
