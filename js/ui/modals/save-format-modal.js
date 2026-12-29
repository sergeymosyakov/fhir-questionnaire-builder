import { Modal } from './modal-base.js';
// ── Save / Export format picker modal ────────────────────────────────────────
// Opened from Save menu → "Questionnaire as…". User picks the export format
// (FHIR R4/R4B/R5 JSON, REDCap CSV, …) and clicks Export.
// Format list is driven entirely by formatRegistry — no hardcoded list.
//
// data-testid: saveFormatModal, saveFormatModalTitle, saveFormatModalClose,
//              saveFormatModalBody, saveFormatModalCancel, saveFormatModalApply,
//              save-format-select, save-option-<id>, save-legend-<id>

import { createCustomSelect } from '../custom-select.js';
import { buildFHIRObject } from '../../fhir/export.js';
import { downloadJSON } from '../../fhir/download.js';
import { formatRegistry } from '../../fhir/format-registry.js';
import * as validateModal from './validate-modal.js';
import { showPrompt, showError } from '../toast.js';
import { AppEvents } from '../../events.js';

const LS_KEY = 'fhirqb-save-format';

function _savedFormat() {
  try {
    const v = localStorage.getItem(LS_KEY);
    // Migrate old 'fhir' key → current FHIR target version
    if (!v || v === 'fhir') return null;
    return v;
  } catch { return null; }
}
function _saveFormat(v) {
  try { localStorage.setItem(LS_KEY, v); } catch { /* ignore */ }
}

class SaveFormatModal extends Modal {
  getName() { return 'saveFormatModal'; }

  constructor() {
    super({ applyLabel: 'Export', cancelLabel: 'Cancel', maxWidth: '400px' });
    this._deps   = null;
    this._onDone = null;
    this._format = 'R4'; // resolved from LS / getFhirTarget on open()

    const row = document.createElement('div');
    row.className = 'lf-format-row';

    const lbl = document.createElement('label');
    lbl.className   = 'lf-format-label';
    lbl.textContent = 'Format';

    this._sel = createCustomSelect({
      items:    formatRegistry.getAll().map(f => ({ value: f.id, label: f.label })),
      value:    this._format,
      testid:   'save-format-select',
      onChange: v => {
        // Cancel any side effects of the previously selected format (e.g. REDCap
        // compat validator gets disabled if user switches away from REDCap).
        const prev = formatRegistry.get(this._format);
        if (prev?.onCancel) prev.onCancel();
        this._format = v;
        _saveFormat(v);
        this._renderOptions();
      },
    });

    row.append(lbl, this._sel.el);
    this._options = document.createElement('div');
    this.body.appendChild(row);
    this.body.appendChild(this._options);
    this._checked = {}; // format id → option id → ticked, for this opening of the dialog
  }

  _renderOptions() {
    this._options.textContent = '';
    const checked = (this._checked[this._format] ??= {}); // ODM and XLSForm share an option id, not its default
    for (const o of formatRegistry.get(this._format)?.options ?? []) {
      const label = document.createElement('label');
      label.className = 'lf-format-option';
      label.dataset.tipTitle = o.label;
      label.dataset.tipBody = o.tip;
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.dataset.testid = `save-option-${o.id}`;
      checked[o.id] ??= !!o.checked;
      box.checked = checked[o.id];
      box.onchange = () => { checked[o.id] = box.checked; };
      label.append(box, document.createTextNode(` ${o.label}`));
      this._options.appendChild(label);
      if (!o.legend) continue;
      const legend = document.createElement('p');
      legend.className = 'lf-format-legend';
      legend.dataset.testid = `save-legend-${o.id}`;
      legend.id = `save-legend-${this._format}-${o.id}`;
      box.setAttribute('aria-describedby', legend.id);
      legend.textContent = o.legend;
      this._options.appendChild(legend);
    }
  }

  /** @param {{ fileName, tree, values }} deps */
  open(deps) {
    this._deps   = deps;
    this._onDone = deps?.onDone ?? null;
    // Cancel any lingering side effects from previous format (e.g. REDCap validator left enabled)
    const prev = formatRegistry.get(this._format);
    if (prev?.onCancel) prev.onCancel();
    // Resolve saved format; migrate old 'fhir' key to current FHIR target
    this._format = _savedFormat() ?? (deps?.fhirTarget ?? 'R4');
    // Ensure the stored id actually exists in the registry (guard after delete)
    if (!formatRegistry.get(this._format)) {
      this._format = deps?.fhirTarget ?? 'R4';
    }
    this._sel.setValue(this._format);
    this._checked = {};
    this._renderOptions();
    this.setTitle('Export Questionnaire');
    super.open();
  }

  _apply() {
    this.close();
    const fmt = formatRegistry.get(this._format);
    if (fmt) this._exportWithFormat(fmt);
    else this._finish();
  }

  _cancel() { this.close(); this._finish(); }

  // Signals the opener exactly once: export done, skipped, or cancelled.
  _finish() {
    const done = this._onDone;
    this._onDone = null;
    this._runPendingCancel();
    done?.();
  }

  _dropPendingCancel() {
    this._abortCancel?.abort();
    this._abortCancel = null;
    this._pendingCancel = null;
  }

  // Runs the format's cleanup hook once and detaches the load/clear listeners.
  _runPendingCancel() {
    const cancel = this._pendingCancel;
    this._dropPendingCancel();
    cancel?.();
  }

  // ── Generic export handler ─────────────────────────────────────────────────
  // Works for any registered format: FHIR JSON variants and CSV formats alike.

  _exportWithFormat(fmt) {
    const { fileName, tree, values } = this._deps;
    const baseQ     = buildFHIRObject();
    const opts      = { ...this._checked[fmt.id] };
    const reportQ   = fmt.isBuilderVersion ? fmt.build(baseQ) : baseQ; // the report judges the file as written, so it knows the version
    const suggested = (fileName || '').trim() || 'questionnaire';

    fmt.onBeforeReport?.();

    validateModal.show(
      fmt.reportTitle ?? 'Export \u2014 Validation Report',
      'export',
      {
        questJson: reportQ,
        tree,
        values,
        validatorFilter: fmt.validatorFilter ?? null,
        onExport: () => {
          fmt.onAfterExport?.();
          let content;
          try { content = fmt.build(baseQ, opts); } catch (err) { showError(`Export failed: ${err.message}`); this._finish(); return; }
          showPrompt('Save as:', suggested + '.' + fmt.ext, name => {
            if (name === null) { this._finish(); return; }
            const trimmed = name.replace(new RegExp(`\\.${fmt.ext}$`, 'i'), '');
            if (fmt.ext === 'json') {
              downloadJSON(content, trimmed + '.json');
            } else {
              const blob = new Blob([content], { type: fmt.mimeType });
              const url  = URL.createObjectURL(blob);
              const a    = document.createElement('a');
              a.href = url;
              a.download = trimmed + '.' + fmt.ext;
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              URL.revokeObjectURL(url);
            }
            document.dispatchEvent(new CustomEvent(AppEvents.FILE_NAME_CHANGED, { detail: { name: trimmed } }));
            this._dropPendingCancel(); // exported: onCancel is for dismissal only
            this._finish();
          });
        },
        onDismiss: () => this._finish(),
      }
    );

    // If the format has cleanup hooks, ensure they run even if the user
    // dismisses the validate modal without exporting.
    this._abortCancel?.abort();
    if (fmt.onCancel) {
      const ac = this._abortCancel = new AbortController();
      const cleanup = () => this._runPendingCancel();
      this._pendingCancel = () => fmt.onCancel();
      document.addEventListener(AppEvents.QUESTIONNAIRE_LOADED,  e => { if (e.detail) cleanup(); }, { signal: ac.signal });
      document.addEventListener(AppEvents.QUESTIONNAIRE_CLEARED, cleanup, { signal: ac.signal });
    }
  }
}

export const saveFormatModal = new SaveFormatModal();
