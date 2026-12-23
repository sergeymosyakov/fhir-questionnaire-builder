// ── Questionnaire Loader ──────────────────────────────────────────────────────
// Orchestrates FHIR Questionnaire import: parse → render → validate → VS expand.
// Also owns the reset flow (clearing tree + metadata to empty state).
import { notifyError, requestValidationReport, hideProgress, confirmLoadReplace } from '../core/ui-requests.js';
import { importFHIR } from './import.js';
import { validateTree } from './validate.js';
import { GroupNode } from '../nodes/group-node.js';
import { terminologyService } from './terminology-service.js';
import { AppEvents, EventState } from '../events.js';
import { versionRegistry } from './version-registry.js';
// Format registrations are handled by js/fhir/formats/*.js, imported via export.js

export class QuestionnaireLoader {
  constructor() {
    this._questDoc         = null;
    this._tree             = null;
    this._answerStore      = null;
    this._importSeq        = 0;
    this._validateEnabled  = true;

    if (typeof document !== 'undefined') {
      const _init = ({ questDoc, answerStore }) => {
        this._questDoc    = questDoc;
        this._tree        = questDoc.tree;
        this._answerStore = answerStore;
      };
      const cached = EventState.get(AppEvents.APP_CONTEXT_READY);
      if (cached?.questDoc) { _init(cached); }
      else { document.addEventListener(AppEvents.APP_CONTEXT_READY, e => _init(e.detail), { once: true }); }
      document.addEventListener(AppEvents.VALIDATOR_TOGGLE, e => {
        if (e.detail?.id === 'local') this._validateEnabled = e.detail.enabled;
      });
      document.addEventListener(AppEvents.QUESTIONNAIRE_CLEAR_REQUESTED, () => this.confirmAndReset());
      document.addEventListener(AppEvents.QUESTIONNAIRE_RESET, () => this.reset());
      // Detail-less = undo/redo re-imported the form: its ValueSet options must be expanded again
      document.addEventListener(AppEvents.QUESTIONNAIRE_LOADED, e => {
        // A load still waiting to report its failures reports them from the new run
        if (!e.detail) this._expandValueSets(++this._importSeq, this._questDoc.rawFhir, { quiet: !this._unreported });
      });
      document.addEventListener(AppEvents.QUESTIONNAIRE_LOAD_CONFIRM_REQUESTED, async e => {
        const result = await this.confirmBeforeLoad();
        e.detail.resolve(result === 'proceed');
      });
      document.addEventListener(AppEvents.QUESTIONNAIRE_LOAD_REQUESTED, async e => {
        const { data, fileName } = e.detail;
        // Note: caller may have already confirmed (e.g. library open after confirm).
        // We do NOT call confirmBeforeLoad here — the menu already did it.
        this.load(data, fileName);
      });
    }
  }

  /** Hard reset: destroy tree, clear all state, dispatch QUESTIONNAIRE_CLEARED. */
  reset() {
    this._importSeq++; // a ValueSet expansion still in flight belongs to the form that was cleared
    document.dispatchEvent(new CustomEvent(AppEvents.AUTOSAVE_CLEAR_DRAFT)); // before reset: the draft key comes from the doc
    this._questDoc.reset();
    document.dispatchEvent(new CustomEvent(AppEvents.ANSWERS_CLEAR));
    document.dispatchEvent(new CustomEvent(AppEvents.BUILDER_RERENDER));
    document.dispatchEvent(new CustomEvent(AppEvents.QUESTIONNAIRE_CLEARED));
  }

  /**
   * Full confirm-before-clear flow (replaces _clearForm in app.js):
   * - If tree is empty → reset immediately.
   * - Else show confirm dialog → export-if-needed → reset.
   */
  async confirmAndReset() {
    if (this._tree.length === 0) { this.reset(); return; }

    const choice = await new Promise(resolve =>
      document.dispatchEvent(new CustomEvent(AppEvents.CLEAR_CONFIRM_REQUESTED, { detail: { resolve } }))
    );
    if (choice === 'cancel') return;
    if (choice === 'export') {
      await new Promise(resolve =>
        document.dispatchEvent(new CustomEvent(AppEvents.VALIDATE_EXPORT_REQUESTED, {
          detail: { resolve, questDoc: this._questDoc, answerStore: this._answerStore }
        }))
      );
      await new Promise(resolve =>
        document.dispatchEvent(new CustomEvent(AppEvents.EXPORT_PROMPT_REQUESTED, { detail: { resolve } }))
      );
    }
    this.reset();
  }

  /** Returns 'proceed' | 'cancel'. Shows confirm dialog when tree is non-empty. */
  confirmBeforeLoad() {
    if (this._tree.length === 0) return Promise.resolve('proceed');
    return confirmLoadReplace();
  }

  /** Full import pipeline: parse → render tree → validate → expand ValueSets. */
  async load(data, fileName) {
    try {
      if (importFHIR(data) === false) return;
      // Auto-detect FHIR version: builder-target-version extension first, then
      // feature-based heuristics (see formatRegistry.detectVersion); default R4
      const _importedVersion = versionRegistry.detectVersion(data);
      if (this._questDoc.meta.fhirTarget !== _importedVersion) {
        this._questDoc.meta.fhirTarget = _importedVersion;
        document.dispatchEvent(new CustomEvent(AppEvents.FHIR_VERSION_CHANGED, {
          detail: { versionId: _importedVersion },
        }));
      }
      GroupNode.resetCollapsedFromTree(this._tree);
      document.dispatchEvent(new CustomEvent(AppEvents.REINIT_FORM));
      document.dispatchEvent(new CustomEvent(AppEvents.QUESTIONNAIRE_LOADED, {
        detail: { fileName: fileName || '', questDoc: this._questDoc, answerStore: this._answerStore },
      }));

      // Show import report only when local validator finds errors and validate is enabled.
      // Warnings are non-blocking — users can review them via Tools → Validate.
      if (this._validateEnabled && validateTree(this._tree, this._answerStore.toValueMap(), { name: data?.name }).some(i => i.severity === 'error')) {
        requestValidationReport('Import — Validation Report', 'import', { questJson: data, tree: this._tree, values: this._answerStore.toValueMap() });
      }
      this._expandValueSets(++this._importSeq, data);
    } catch (err) {
      notifyError('Import error: ' + err.message);
    } finally {
      hideProgress();
    }
  }

  // ── Private ────────────────────────────────────────────────────────────────

  async _expandValueSets(seq, questJson, { quiet = false } = {}) {
    if (!quiet) this._unreported = true;
    let failures;
    try { failures = await terminologyService.expandAll(this._tree, this._questDoc.meta); } catch (e) { if (this._importSeq === seq) notifyError('ValueSet expansion failed: ' + e.message); return; }
    if (this._importSeq !== seq) return;
    this._unreported = false;
    if (failures.length && !quiet) {
      requestValidationReport('ValueSet Expansion Errors', 'import', { questJson, tree: this._tree, values: this._answerStore.toValueMap() });
    }
    document.dispatchEvent(new CustomEvent(AppEvents.REINIT_FORM, { detail: { silent: true } }));
  }
}
