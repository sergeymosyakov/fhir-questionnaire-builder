import { InitialSection } from './base-section.js';
import { INITIAL_SECTIONS } from './registry.js';
import { rawOptsToPairs } from '../../../utils.js';
import { AppEvents } from '../../../events.js';
import { initialAnswerValue, fittingDefault } from '../../../fhir/open-choice-value.js';
import { emitsAnswerOptions } from '../../../fhir/import-helpers.js';
import { createCustomSelect } from '../../custom-select.js';
import { createDatePicker } from '../../date-picker.js';

class InitValueSection extends InitialSection {
  initPending(node) {
    return { draftValue: fittingDefault(node.itemType, node._initialValue) };
  }

  build(pending) {
    const frag = document.createDocumentFragment();

    const hint = document.createElement('div');
    hint.className   = 'panel-hint';
    hint.textContent = 'Pre-filled when the form loads. User can edit unless readOnly.';
    frag.appendChild(hint);

    const itype = pending.node.itemType;

    if (itype === 'display' || itype === 'attachment') {
      const na = document.createElement('div');
      na.className       = 'panel-hint panel-hint--mt';
      na.textContent     = 'Not applicable for this item type.';
      frag.appendChild(na);
      return frag;
    }

    const wrap = document.createElement('div');
    wrap.className = 'panel-sub-section';
    frag.appendChild(wrap);

    const lbl = document.createElement('label');
    lbl.className        = 'initial-modal-label';
    lbl.textContent      = 'Default value:';
    lbl.dataset.tipTitle = 'item.initial';
    lbl.dataset.tipBody  = 'Pre-filled value when the form loads. Exported as item.initial[0].value[x], or as answerOption[].initialSelected when the item has an options list. User can edit unless the item is read-only.';
    lbl.dataset.tipFhir  = 'Questionnaire.item.initial[].value[x]';
    lbl.dataset.tipSpec  = 'R4';
    wrap.appendChild(lbl);

    const setDraft = v => { pending.draftValue = v; };
    if (pending.node._initialValues?.length > 1) {
      const many = document.createElement('div');
      many.className = 'panel-hint';
      many.dataset.testid = 'initial-many-hint';
      many.textContent = `This item has ${pending.node._initialValues.length} default values. Changing the value here replaces them all with one.`;
      wrap.appendChild(many);
    }

    let ctrl;
    if (pending.node._nonChoiceOptions && itype === 'quantity') {
      ctrl = document.createElement('div');
      ctrl.className = 'panel-hint';
      ctrl.dataset.testid = 'initial-quantity-options-hint';
      ctrl.textContent = 'This item has an answer options list, and FHIR allows no other default beside it.';

    } else if (pending.node._nonChoiceOptions) {
      const optSel = createCustomSelect({
        items: [
          { value: '', label: '\u2014 none \u2014' },
          ...rawOptsToPairs(pending.node._rawAnswerOptions).map(({ code, display }) => ({ value: code, label: display })),
        ],
        value:     String(pending.draftValue?.reference ?? pending.draftValue ?? ''),
        className: 'sc-trigger--full',
        testid:    'initial-option-select',
        onChange:  v => setDraft(!v ? undefined : itype === 'reference' ? { reference: v } : v),
      });
      ctrl = optSel.el;

    } else if (itype === 'checkbox') {
      const cbSel = createCustomSelect({
        items: [
          { value: '',      label: '\u2014 none \u2014' },
          { value: 'true',  label: 'Checked (Yes)' },
          { value: 'false', label: 'Unchecked (No)' },
        ],
        value:     pending.draftValue === undefined ? '' : String(pending.draftValue),
        className: 'sc-trigger--full',
        onChange:  v => setDraft(v === '' ? undefined : v === 'true'),
      });
      ctrl = cbSel.el;

    } else if (itype === 'select' || itype === 'radio' || itype === 'open-choice') {
      const optSel = createCustomSelect({
        items: [
          { value: '', label: '\u2014 none \u2014' },
          ...rawOptsToPairs(pending.node._rawAnswerOptions).map(({ code, display }) => ({ value: code, label: display || code })),
        ],
        value:     pending.draftValue || '',
        className: 'sc-trigger--full',
        testid:    'initial-option-select',
        onChange:  v => setDraft(v || undefined),
      });
      ctrl = optSel.el;

    } else if (itype === 'date') {
      const dp = createDatePicker({
        value:    pending.draftValue || '',
        onChange: v => setDraft(v || undefined),
        testid:   'initial-date-input',
        className: 'sc-trigger--full',
      });
      ctrl = dp.el;

    } else if (itype === 'dateTime') {
      const dp = createDatePicker({
        value:    pending.draftValue || '',
        onChange: v => setDraft(v || undefined),
        withTime:  true,
        className: 'sc-trigger--full',
      });
      ctrl = dp.el;

    } else if (itype === 'time') {
      ctrl = document.createElement('input');
      ctrl.type      = 'time';
      ctrl.className = 'panel-inp-sm ctrl-input--time';
      // FHIR time stored as HH:MM:SS — native input uses HH:MM
      ctrl.value = pending.draftValue ? String(pending.draftValue).slice(0, 5) : '';
      ctrl.addEventListener('change', () => {
        setDraft(ctrl.value ? ctrl.value + ':00' : undefined);
      });

    } else if (['number', 'integer', 'decimal', 'quantity'].includes(itype)) {
      ctrl = document.createElement('input');
      ctrl.type      = 'number';
      ctrl.className = 'panel-inp-sm';
      ctrl.dataset.testid = 'initial-number-input';
      if (itype === 'quantity') {
        // the default of a quantity carries its unit
        const was = typeof pending.draftValue === 'object' && pending.draftValue ? pending.draftValue : { unit: pending.node.quantityUnit || '' };
        ctrl.value = was.value ?? '';
        ctrl.oninput = () => setDraft(ctrl.value !== '' ? { ...was, value: ctrl.value } : undefined);
      } else {
        ctrl.value = pending.draftValue !== undefined ? pending.draftValue : '';
        ctrl.oninput = () => setDraft(ctrl.value !== '' ? ctrl.value : undefined);
      }

    } else if (itype === 'text') {
      ctrl = document.createElement('textarea');
      ctrl.className = 'panel-inp-textarea';
      ctrl.dataset.testid = 'initial-value-input';
      ctrl.rows  = 3;
      ctrl.value = pending.draftValue !== undefined ? String(pending.draftValue) : '';
      ctrl.oninput = () => setDraft(ctrl.value || undefined);

    } else {
      // url, reference, open-choice free-text fallback, and other string-like types
      ctrl = document.createElement('input');
      ctrl.type      = 'text';
      ctrl.className = 'panel-inp-sm';
      ctrl.dataset.testid = 'initial-value-input';
      if (itype === 'reference') {
        const was = pending.draftValue;
        ctrl.value = typeof was === 'object' ? (was?.reference ?? '') : (was ?? '');
        // the display and identifier describe the reference they came with
        ctrl.oninput = () => setDraft(!ctrl.value ? undefined : was?.reference === ctrl.value ? was : { reference: ctrl.value });
      } else {
        ctrl.value = pending.draftValue !== undefined ? String(pending.draftValue) : '';
        ctrl.oninput = () => setDraft(ctrl.value || undefined);
      }
    }

    wrap.appendChild(ctrl);
    return frag;
  }

  commit(pending, node) {
    const v = pending.draftValue;
    if (v !== undefined && v !== '') {
      node._initialValue = v;
      delete node._initialValues;
      if (emitsAnswerOptions(node)) node._initialSelected = String(v?.reference ?? v);
      document.dispatchEvent(new CustomEvent(AppEvents.ANSWER_SET, { detail: { id: node.id, value: initialAnswerValue(node, v) } }));
    } else {
      delete node._initialValue;
      delete node._initialValues;
      if (emitsAnswerOptions(node)) node._initialSelected = '';
      document.dispatchEvent(new CustomEvent(AppEvents.ANSWER_DELETE, { detail: { id: node.id } }));
    }
  }
}

INITIAL_SECTIONS.push(new InitValueSection());
