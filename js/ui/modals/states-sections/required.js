import { StatesSection } from './base-section.js';
import { STATES_SECTIONS } from './registry.js';
import { createCustomSelect, toKey, fromKey, REQUIRED_OPTIONS } from './helpers.js';

class RequiredSection extends StatesSection {
  isVisible(node) { return node.itemType !== 'display'; } // que-6: a display item is never required

  initPending(node) {
    return { draftMandatory: node.mandatory };
  }

  build(pending) {
    const row = document.createElement('div');
    row.className = 'states-modal-row';

    const lbl = document.createElement('label');
    lbl.className        = 'states-modal-label';
    lbl.textContent      = 'Required:';
    lbl.dataset.tipTitle = 'item.required';
    lbl.dataset.tipBody  = 'Whether an answer is mandatory. When true, the QuestionnaireResponse is invalid if this item has no answer.';
    lbl.dataset.tipFhir  = 'Questionnaire.item.required';
    lbl.dataset.tipSpec  = 'R4';

    const sel = createCustomSelect({
      items:     REQUIRED_OPTIONS,
      value:     toKey(pending.draftMandatory),
      onChange:  v => { pending.draftMandatory = fromKey(v); },
      className: 'states-modal-sel sc-trigger--full',
      testid:    'states-required-sel',
    });

    row.appendChild(lbl);
    row.appendChild(sel.el);
    return row;
  }

  commit(pending, node) {
    node.mandatory = pending.draftMandatory;
  }

  buildPatch(pending, _node) {
    return { mandatory: pending.draftMandatory };
  }
}

STATES_SECTIONS.push(new RequiredSection());
