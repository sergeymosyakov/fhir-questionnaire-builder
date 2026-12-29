import { StatesSection } from './base-section.js';
import { STATES_SECTIONS } from './registry.js';

class ReadOnlySection extends StatesSection {
  initPending(node) {
    return { draftReadOnly: !!node._readOnly, draftReadOnlyExpr: node._readOnlyExpr || '' };
  }

  build(pending, node) {
    const row = document.createElement('div');
    row.className = 'states-modal-check-row';

    const chk = document.createElement('input');
    chk.type             = 'checkbox';
    chk.id               = 'statesReadOnly';
    chk.dataset.testid   = 'states-readonly-chk';
    chk.checked          = pending.draftReadOnly;
    chk.addEventListener('change', () => { pending.draftReadOnly = chk.checked; });

    const lbl = document.createElement('label');
    lbl.htmlFor          = 'statesReadOnly';
    lbl.className        = 'states-modal-chk-label';
    lbl.textContent      = 'Read-only';
    lbl.dataset.tipTitle = 'item.readOnly';
    const group = node?.type === 'group';
    lbl.dataset.tipBody  = group
      ? 'Prevents the user from editing anything in this group: every question beneath it, and its repeating entries.'
      : 'Prevents the user from editing this field. Typically combined with a calculatedExpression that writes the value programmatically.';
    lbl.dataset.tipFhir  = 'Questionnaire.item.readOnly';
    lbl.dataset.tipSpec  = group ? 'R5' : 'R4';

    const hint = document.createElement('span');
    hint.className   = 'states-modal-chk-hint';
    hint.textContent = group
      ? 'Locks every question in the group \u2014 user cannot edit them.'
      : 'Value set programmatically \u2014 user cannot edit. Typically combined with a calculatedExpression.';

    row.appendChild(chk);
    row.appendChild(lbl);
    row.appendChild(hint);

    const exprRow = document.createElement('div');
    exprRow.className = 'states-modal-check-row';
    const exprLbl = document.createElement('label');
    exprLbl.className        = 'states-modal-chk-label';
    exprLbl.textContent      = 'Read-only when';
    exprLbl.dataset.tipTitle = 'Read-only condition';
    exprLbl.dataset.tipBody  = 'A FHIRPath condition: while it is true the field cannot be edited (and shows its value), otherwise it can. Use it for a field that is locked by another answer.';
    exprLbl.dataset.tipFhir  = 'Questionnaire.item._readOnly.extension[cqf-expression]';
    exprLbl.dataset.tipSpec  = 'SDC';
    const exprInp = document.createElement('textarea');
    exprInp.rows = 1;
    exprInp.className = 'states-modal-expr-inp';
    exprInp.dataset.testid = 'states-readonly-expr';
    exprInp.placeholder = "FHIRPath, e.g. %resource.repeat(item).where(linkId='age').answer.first().valueInteger < 18";
    exprInp.setAttribute('aria-label', 'Read-only condition (FHIRPath)');
    exprInp.value = pending.draftReadOnlyExpr;
    exprInp.addEventListener('input', () => { pending.draftReadOnlyExpr = exprInp.value; });
    exprRow.append(exprLbl, exprInp);
    const wrap = document.createElement('div');
    wrap.append(row, exprRow);
    return wrap;
  }

  commit(pending, node) {
    node._readOnly = pending.draftReadOnly || undefined;
    node._readOnlyExpr = pending.draftReadOnlyExpr.trim() || undefined;
  }

  buildPatch(pending) {
    return { _readOnly: pending.draftReadOnly || null, _readOnlyExpr: pending.draftReadOnlyExpr.trim() || null };
  }
}

STATES_SECTIONS.push(new ReadOnlySection());
