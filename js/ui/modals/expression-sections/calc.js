import { ExpressionSection } from './base-section.js';
import { EXPR_SECTIONS } from './registry.js';
import { makeSectionBlock } from './helpers.js';

class CalcSection extends ExpressionSection {
  initPending(node) {
    return { calcExpr: node._calculatedExpr || '' };
  }

  build(pending) {
    return makeSectionBlock(
      'Calculated Expression',
      'sdc-questionnaire-calculatedExpression',
      'Evaluated automatically on every preview render. Result is written into the answer field.',
      pending.calcExpr,
      'expr-calc-ta',
      "%resource.item.where(linkId='...')",
      val => { pending.calcExpr = val; },
      { node: pending.node },
    );
  }

  commit(pending, node) {
    const next = pending.calcExpr.trim() || undefined;
    if (next !== node._calculatedExpr) node._calculatedExprLanguage = undefined; // an edited text is FHIRPath; an untouched one keeps its language (CQL)
    node._calculatedExpr = next;
  }

  buildPatch(pending, node) {
    const text = pending.calcExpr.trim();
    const unchanged = text === (node._calculatedExpr || '');
    return { _calculatedExpr: text || null, _calculatedExprLanguage: unchanged ? (node._calculatedExprLanguage ?? null) : null };
  }
}

EXPR_SECTIONS.push(new CalcSection());
