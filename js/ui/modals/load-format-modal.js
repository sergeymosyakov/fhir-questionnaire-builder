// ── Load from file — Format picker modal ─────────────────────────────────────
// The user picks the source format, then "Choose file…" opens that format's file input.
// The formats are the handlers registered in js/ui/load-formats/; this dialog knows none of them by name.
//
// data-testid: loadFormatModal, loadFormatModalTitle, loadFormatModalClose,
//              loadFormatModalBody, loadFormatModalCancel, loadFormatModalApply,
//              load-format-select, and the testid of each format's file input

import { Modal } from './modal-base.js';
import { createCustomSelect } from '../custom-select.js';
import { loadFormats } from '../load-formats/index.js';
import { AppEvents } from '../../events.js';

const LS_KEY = 'fhirqb-load-format';
const FALLBACK = 'fhir';

function _savedFormat() {
  let saved = null;
  try { saved = localStorage.getItem(LS_KEY); } catch { /* ignore */ }
  return loadFormats.get(saved) ? saved : FALLBACK;
}
function _saveFormat(v) {
  try { localStorage.setItem(LS_KEY, v); } catch { /* ignore */ }
}

class LoadFormatModal extends Modal {
  getName() { return 'loadFormatModal'; }

  constructor() {
    super({ applyLabel: 'Choose file\u2026', cancelLabel: 'Cancel', maxWidth: '400px' });
    this._onLoaded     = null;
    this._defaultOnLoaded = (data, fileName) => {
      document.dispatchEvent(new CustomEvent(AppEvents.QUESTIONNAIRE_LOAD_REQUESTED, {
        detail: { data, fileName },
      }));
    };
    this._format       = _savedFormat();

    // ── Body ──────────────────────────────────────────────────────────────────
    const row = document.createElement('div');
    row.className = 'lf-format-row';

    const lbl = document.createElement('label');
    lbl.className  = 'lf-format-label';
    lbl.textContent = 'Format';

    this._sel = createCustomSelect({
      items:    loadFormats.all().map(f => ({ value: f.id, label: f.label })),
      value:    this._format,
      testid:   'load-format-select',
      onChange: v => { this._format = v; _saveFormat(v); },
    });

    row.append(lbl, this._sel.el);
    this.body.appendChild(row);

    // ── Hidden file inputs: one per format ────────────────────────────────────
    this._inputs = new Map(loadFormats.all().map(f => [f.id, this._makeInput(f)]));
    document.body.append(...this._inputs.values());
  }

  _makeInput(format) {
    const inp = document.createElement('input');
    inp.type  = 'file';
    inp.accept = format.accept;
    inp.style.display = 'none';
    inp.dataset.testid = format.testid;
    inp.addEventListener('change', () => this._onFile(format, inp));
    return inp;
  }

  /** Open the modal. `onLoaded(fhirJson, fileName)` is called after successful parse. */
  open(onLoaded) {
    this._onLoaded = onLoaded;
    this._sel.setValue(_savedFormat());
    this._format = _savedFormat();
    this.setTitle('Load from file');
    super.open();
  }

  _apply() {
    const input = this._inputs.get(this._format) ?? this._inputs.get(FALLBACK);
    input.value = '';
    input.click();
  }

  _cancel() {
    this.close();
  }

  async _onFile(format, input) {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    this.close();
    await format.run(file, (questionnaire, fileName) => (this._onLoaded ?? this._defaultOnLoaded)(questionnaire, fileName));
  }
}

export const loadFormatModal = new LoadFormatModal();
