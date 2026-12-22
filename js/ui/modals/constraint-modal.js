// ── Constraint edit modal ─────────────────────────────────────────────────────
import { MODAL_REGISTRY } from './modal-registry.js';
import { Modal } from './modal-base.js';
import * as explainModal from './explain-modal.js';
import { AppEvents, EventState } from '../../events.js';
import { getFhirpath } from '../../core/fhirpath.js';
import { createCustomSelect } from '../custom-select.js';
import { nodePickerModal } from './node-picker-modal.js';

let _previewCtx = null;
if (typeof document !== 'undefined') {
  document.addEventListener(AppEvents.FHIRPATH_CTX_UPDATED, e => { _previewCtx = e.detail; });
}

class ConstraintModal extends Modal {
  getName() { return 'constraintModal'; }
  constructor() {
    super();
    this._pending = null;
    MODAL_REGISTRY.set('constraint', this);

    this._copyToBtn = document.createElement('button');
    this._copyToBtn.type = 'button';
    this._copyToBtn.className = 'modal-btn modal-btn--copy-to';
    this._copyToBtn.textContent = 'Copy to\u2026';
    this._copyToBtn.dataset.testid = 'constraint-copy-to-btn';
    this._copyToBtn.addEventListener('click', () => this._openCopyTo());
    this.footer.insertBefore(this._copyToBtn, this.footer.firstChild);
  }

  open(node, constraintLink, setActive) {
    if (!Array.isArray(node.constraint)) node.constraint = [];
    const draft = JSON.parse(JSON.stringify(node.constraint));
    for (const c of draft) c.__was = c.key; // the key the rule had when the dialog opened: its translations follow a rename
    this._pending = { node, constraintLink, setActive, draft };
    this.setTitle('Constraints', node.title || node.id || 'Item');
    this.body.innerHTML = '';
    this._renderBody(draft);
    super.open();
  }

  _buildPayload() {
    return { constraint: JSON.parse(JSON.stringify(this._pending.draft)).map(({ __was, ...c }) => c) };
  }

  _openCopyTo() {
    if (!this._pending) return;
    const patch = this._buildPayload();
    const { node, draft } = this._pending;
    nodePickerModal.open(node.id, (ids) => {
      this._copyMessageTranslations(node, draft, ids);
      document.dispatchEvent(new CustomEvent(AppEvents.COPY_TO_NODES, {
        detail: { ids, patch, nodeType: 'item' },
      }));
      document.dispatchEvent(new CustomEvent(AppEvents.CALC_RECALC_REQUESTED));
      document.dispatchEvent(new CustomEvent(AppEvents.BUILDER_RERENDER));
    }, 'item', EventState.get(AppEvents.APP_CONTEXT_READY)?.questDoc?.tree ?? []);
  }

  _apply() {
    if (!this._pending) return;
    const { node, draft, constraintLink, setActive } = this._pending;
    const kept = draft.map(({ __was, ...c }) => c);
    this._moveMessageTranslations(node, draft);
    node.applyPatch({ constraint: kept });
    setActive(constraintLink, draft.length > 0);
    document.dispatchEvent(new CustomEvent(AppEvents.CALC_RECALC_REQUESTED));
    this._cancel();
  }

  // Copy to…: the targets get the rules and, with them, the translated messages (those of their own old rules are dropped, as their rules are replaced)
  _copyMessageTranslations(source, draft, ids) {
    const questDoc = EventState.get(AppEvents.APP_CONTEXT_READY)?.questDoc;
    const find = (nodes, id) => { for (const n of nodes || []) { if (n.id === id) return n; const f = find(n.children, id); if (f) return f; } return null; };
    for (const store of Object.values(questDoc?.translations || {})) {
      if (!store.msgs) continue;
      const mine = draft.filter(c => c.key && c.__was && Object.hasOwn(store.msgs, source.id + '__' + c.__was)).map(c => [c.key, store.msgs[source.id + '__' + c.__was]]);
      for (const id of ids) {
        for (const old of find(questDoc.tree, id)?.constraint || []) delete store.msgs[id + '__' + old.key];
        for (const [key, text] of mine) store.msgs[id + '__' + key] = text;
      }
    }
  }

  // the translated messages follow their rule: moved when its key was renamed (all renames at once, so swaps and chains work), dropped when the rule was removed
  _moveMessageTranslations(node, draft) {
    const translations = EventState.get(AppEvents.APP_CONTEXT_READY)?.questDoc?.translations;
    const at = (key) => node.id + '__' + key;
    const was = new Set(draft.map(c => c.__was).filter(Boolean));
    const gone = (node.constraint || []).map(c => c.key).filter(k => k && !was.has(k));
    const unchanged = new Set(draft.filter(c => c.__was && c.__was === c.key).map(c => c.key));
    const moves = draft.filter(c => c.__was && c.key && c.__was !== c.key && !unchanged.has(c.key)).map(c => [at(c.__was), at(c.key)]);
    for (const store of Object.values(translations || {})) {
      if (!store.msgs) continue;
      const before = { ...store.msgs };
      for (const k of gone) delete store.msgs[at(k)];
      for (const [from] of moves) delete store.msgs[from];
      for (const [from, to] of moves) { if (Object.hasOwn(before, from)) store.msgs[to] = before[from]; else delete store.msgs[to]; }
    }
  }

  _cancel() {
    this._pending = null;
    this.close();
  }

  _renderBody(draft, focus = null) {
    const container = this.body;
    container.innerHTML = '';

    if (draft.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'constraint-empty-msg';
      empty.textContent = 'No constraints. Add one below.';
      container.appendChild(empty);
    }

    draft.forEach((c, idx) => {
      const card = document.createElement('div');
      card.className = 'constraint-card';
      card.dataset.testid = 'constraint-card-' + idx;

      const hdr = document.createElement('div');
      hdr.className = 'constraint-card-hdr';

      const keyLbl = document.createElement('span');
      keyLbl.className   = 'constraint-key';
      keyLbl.textContent = c.key || '(no key)';
      hdr.appendChild(keyLbl);

      const sevSel = createCustomSelect({
        items: [{ value: 'error', label: 'error \u274C' }, { value: 'warning', label: 'warning \u26A0\uFE0F' }],
        value: c.severity || 'error',
        className: 'constraint-sev-sel sc-trigger--sm',
        onChange: v => { c.severity = v; },
      });
      hdr.appendChild(sevSel.el);

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button'; rmBtn.className = 'vis-cond-rm'; rmBtn.textContent = '\u2715';
      rmBtn.dataset.testid = 'constraint-rm-btn-' + idx;
      rmBtn.setAttribute('aria-label', 'Remove constraint');
      rmBtn.onclick = () => { draft.splice(idx, 1); this._renderBody(draft, 'add'); };
      hdr.appendChild(rmBtn);
      sevSel.el.dataset.tipTitle = 'Constraint severity';
      sevSel.el.dataset.tipBody  = '"error" prevents a valid QuestionnaireResponse submission; "warning" allows submission but shows a caution badge.';
      sevSel.el.dataset.tipFhir  = 'Questionnaire.item.extension[questionnaire-constraint].extension[severity].valueCode';
      sevSel.el.dataset.tipSpec  = 'R4';
      card.appendChild(hdr);

      const keyInp = document.createElement('input');
      keyInp.type = 'text'; keyInp.className = 'panel-inp-sm constraint-inp';
      keyInp.placeholder = 'key (e.g. consent-required)';
      keyInp.setAttribute('aria-label', 'Constraint key');
      keyInp.value = c.key || '';
      keyInp.oninput = () => { c.key = keyInp.value; keyLbl.textContent = keyInp.value || '(no key)'; };
      card.appendChild(_lbl('Key:', keyInp, { title: 'Constraint key', body: 'Unique identifier for this constraint. Used in validation messages and the questionnaire-constraint-check FHIRPath evaluator.', fhir: 'questionnaire-constraint.extension[key].valueId', spec: 'R4' }));

      const humanInp = document.createElement('input');
      humanInp.type = 'text'; humanInp.className = 'panel-inp-sm constraint-inp';
      humanInp.placeholder = 'Human-readable message';
      humanInp.setAttribute('aria-label', 'Constraint message');
      humanInp.value = c.human || '';
      humanInp.oninput = () => { c.human = humanInp.value; };
      card.appendChild(_lbl('Message:', humanInp, { title: 'Human-readable message', body: 'Error message shown to the user when the constraint expression evaluates to false.', fhir: 'questionnaire-constraint.extension[human].valueString', spec: 'R4' }));

      const exprInp = document.createElement('textarea');
      exprInp.rows = 3;
      exprInp.className = 'expr-textarea';
      exprInp.placeholder = 'FHIRPath expression (must return true to pass)';
      exprInp.setAttribute('aria-label', 'Constraint expression');
      exprInp.value = c.expression || '';
      const _resize = () => { exprInp.style.height = 'auto'; exprInp.style.height = exprInp.scrollHeight + 'px'; };
      exprInp.addEventListener('input', _resize);
      setTimeout(_resize, 0);
      exprInp.oninput = () => { c.expression = exprInp.value; };

      const explainBtn = document.createElement('button');
      explainBtn.type = 'button';
      explainBtn.className = 'expr-explain-btn';
      explainBtn.textContent = 'Explain';
      explainBtn.dataset.tipTitle = 'Evaluate expression';
      explainBtn.dataset.tipBody  = 'Evaluate the FHIRPath expression and show the result tree';
      explainBtn.onclick = () => {
        const fp = getFhirpath();
        const { qr, env } = _previewCtx || {};
        if (fp && exprInp.value.trim()) explainModal.show(exprInp.value.trim(), fp, qr, env);
      };

      const exprWrap = document.createElement('div');
      exprWrap.className = 'constraint-expr-wrap';
      exprWrap.append(exprInp, explainBtn);
      card.appendChild(_lbl('Expression:', exprWrap, { title: 'Constraint FHIRPath expression', body: 'Must evaluate to true to pass validation. Use %resource to access answers.', fhir: 'questionnaire-constraint.extension[expression].valueString', spec: 'R4' }));

      container.appendChild(card);
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'vis-add-btn vis-add-btn--mt';
    addBtn.dataset.testid = 'constraint-add-btn';
    addBtn.textContent = '+ Add constraint';
    addBtn.onclick = () => {
      draft.push({ key: '', severity: 'error', human: '', expression: '' });
      this._renderBody(draft, 'new');
    };
    container.appendChild(addBtn);

    // the control that had focus was re-rendered away: keep focus inside the dialog, on the new row or the add button
    if (focus === 'new') container.querySelector(`[data-testid="constraint-card-${draft.length - 1}"] .constraint-inp`)?.focus();
    else if (focus === 'add') addBtn.focus();
  }
}

function _lbl(text, input, tip = null) {
  const row = document.createElement('div');
  row.className = 'constraint-field-row';
  const lbl = document.createElement('label');
  lbl.className   = 'constraint-field-lbl';
  lbl.textContent = text;
  if (tip) {
    lbl.dataset.tipTitle = tip.title;
    if (tip.body) lbl.dataset.tipBody = tip.body;
    if (tip.fhir) lbl.dataset.tipFhir = tip.fhir;
    if (tip.spec) lbl.dataset.tipSpec = tip.spec;
  }
  row.append(lbl, input);
  return row;
}

export const constraintModal = typeof document !== 'undefined' ? new ConstraintModal() : null;
