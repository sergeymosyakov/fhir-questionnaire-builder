// ── Application event name registry ──────────────────────────────────────────
// Single source of truth for all CustomEvent names used across the codebase.
// Import AppEvents and use its properties instead of raw string literals.
//
// Payload documentation:
//   QUESTIONNAIRE_LOADED         detail: { fileName? }
//   BUILDER_NAVIGATE             detail: { id }       — preview row → builder node
//   BUILDER_NAVIGATE_TO          detail: { nodeId }   — scroll builder node into view
//   PREVIEW_NAVIGATE_TO          detail: { id }       — scroll & flash preview row for node
//   VIEW_PREF_CHANGE             detail: { key, value }
//   PREVIEW_MODE_CHANGE          detail: { mode }
//   QR_LOADED                    detail: { status, subject, author, id, language, metaVersionId, metaSource, metaProfile, metaTag, metaSecurity }
//   SHOW_JSON                    detail: { title, data }
//   RENUMBER_PROGRESS            detail: { done, total }
//   QUESTIONNAIRE_RESET          (no detail) — the questionnaire loader resets the document

import { defaultBus, createEventState } from './core/events/bus.js';

export const AppEvents = Object.freeze({
  // ── Questionnaire lifecycle ───────────────────────────────────────────────
  QUESTIONNAIRE_LOADED:          'questionnaire-loaded',
  QUESTIONNAIRE_CLEARED:         'questionnaire-cleared',
  QUESTIONNAIRE_NEW:             'questionnaire-new',
  QUESTIONNAIRE_CLEAR_REQUESTED: 'questionnaire-clear-requested',
  QUESTIONNAIRE_RESET:           'questionnaire-reset',
  QUESTIONNAIRE_META_CHANGED:    'questionnaire-meta-changed',
  // Dispatched before opening a load dialog when tree may have unsaved items.
  // detail: { resolve: (proceed: boolean) => void }
  // The listener resolves true to proceed, false to cancel.
  QUESTIONNAIRE_LOAD_CONFIRM_REQUESTED: 'questionnaire-load-confirm-requested',

  // detail: { data: object, fileName: string }
  QUESTIONNAIRE_LOAD_REQUESTED:  'questionnaire-load-requested',
  // Dispatched once at app startup to register questDoc + answerStore singletons.
  // detail: { questDoc, answerStore } — does NOT trigger UI visibility changes.
  APP_CONTEXT_READY:             'app:context-ready',

  // ── Builder ───────────────────────────────────────────────────────────────
  BUILDER_RERENDER:     'builder:rerender',
  ITEM_TYPE_CHANGE_REQUESTED: 'item:type-change-requested',
  BUILDER_NAVIGATE:     'builder:navigate',
  BUILDER_NAVIGATE_TO:  'builder:navigate-to',
  BUILDER_EXPAND_ALL:   'builder:expand-all',
  BUILDER_COLLAPSE_ALL: 'builder:collapse-all',
  BUILDER_VIEW_MODE_CHANGE: 'builder:view-mode-change',
  // detail: { leftExpanded: boolean } — narrow-screen builder/preview toggle.
  PANEL_VISIBILITY_CHANGE: 'builder:panel-visibility-change',
  // detail: { visible: boolean } — toggle id/prefix meta row on builder nodes.
  // Stateful: EventState caches the last value so late subscribers read it.
  BUILDER_META_ROW_CHANGE: 'builder:meta-row-change',

  // ── Preview / form ────────────────────────────────────────────────────────
  PREVIEW_NAVIGATE_TO: 'preview:navigate-to',
  REINIT_FORM:         'reinit-form',
  SHOW_JSON:           'show-json',
  VIEW_PREF_CHANGE:    'view-pref-change',
  PREVIEW_MODE_CHANGE: 'preview-mode-change',
  // Dispatched by any preview control when the user changes a response value.
  // PreviewForm listens and triggers a re-render via _asyncRender.
  RESPONSE_CHANGED:    'preview:response-changed',
  PREVIEW_RENDER_DONE: 'preview:render-done',

  // ── SDC server operations ─────────────────────────────────────────────────
  // detail: { patientRef: string } — e.g. 'Patient/123'
  SDC_POPULATE_REQUESTED:  'sdc:populate-requested',
  DEF_EXTRACT_REQUESTED:   'sdc:def-extract-requested',
  STRUCTUREMAP_EXTRACT_REQUESTED: 'sdc:structuremap-extract-requested',
  // detail: { patientRef: string } — e.g. 'Patient/123'
  STRUCTUREMAP_POPULATE_REQUESTED: 'sdc:structuremap-populate-requested',
  BUILDER_RENDER_DONE:  'builder:render-done',

  // detail: { serverKey: 'FHIR_BASE' | 'SDC_SERVER' } — the background renewal
  // scheduler can no longer silently renew this server's session (issue #63).
  OAUTH_LOGIN_REQUIRED: 'oauth:login-required',

  // ── Patient / QR ─────────────────────────────────────────────────────────
  PATIENT_CTX_APPLIED: 'patient-ctx-applied',
  QR_LOADED:           'qr-loaded',

  // ── Cloud ──────────────────────────────────────────────────────────────────
  CLOUD_SAVE_REQUESTED:  'cloud-save-requested',
  CLOUD_LOAD_REQUESTED:  'cloud-load-requested',

  // ── UI utilities ───────────────────────────────────────────────────────────
  CLOSE_DROPDOWNS:       'close-dropdowns',

  // ── Translation ────────────────────────────────────────────────────────────
  // detail: { lang: string } — BCP-47 code, e.g. 'es', 'fr', '' = source lang
  LANGUAGE_CHANGED:    'language-changed',
  TRANSLATE_REQUESTED: 'translate-requested',
  FHIRPATH_TESTER_REQUESTED: 'fhirpath-tester-requested',
  CHECK_FORM_REQUESTED: 'check-form-requested',
  // Standalone check page: detail { text } / { message } / { report }
  CHECK_RESET:           'check-reset', // clear the report and the inputs: back to "what do you want to do?"
  CHECK_MODE_CHANGED:    'check-mode-changed', // { mode: 'check' | 'compare' }
  CHECK_REPORT_SHOWN:    'check-report-shown', // { mode } — the report is on the page (after a successful render)
  CHECK_SOURCE_PROVIDED: 'check-source-provided',
  CHECK_PROGRESS:        'check-progress', // { done, total }
  CHECK_FAILED:          'check-failed',
  CHECK_REPORT_READY:    'check-report-ready',
  // Comparison with a reference file: { reference, current, tryGenerated } / { done, total } / { message } / { report }
  COMPARE_SOURCES_PROVIDED: 'compare-sources-provided',
  COMPARE_PROGRESS:         'compare-progress',
  COMPARE_FAILED:           'compare-failed',
  COMPARE_REPORT_READY:     'compare-report-ready',

  // ── Builder utilities ──────────────────────────────────────────────────────
  // Dispatched by nodes/modals when they change FHIR data that requires
  // FHIRPath calc expressions to be re-evaluated.  BuilderPanel listens and
  // runs evalCalcNodes + dispatches RESPONSE_CHANGED.
  CALC_RECALC_REQUESTED: 'calc-recalc-requested',
  REFRESH_EXPR_ICONS:    'refresh-expr-icons',
  REFRESH_CALC_BADGES:   'refresh-calc-badges',
  COLLAPSE_ALL_PREVIEW:  'collapse-all-preview',
  EXPAND_ALL_PREVIEW:    'expand-all-preview',

  // ── Renumber ──────────────────────────────────────────────────────────────
  // detail: { format: 'numbers'|'roman'|'letters' }
  // Dispatched by RenumberControl when the user changes the prefix format.
  // NumberingService listens and updates its internal format.
  RENUMBER_FORMAT_CHANGED: 'renumber-format-changed',

  // ── Renumber progress ─────────────────────────────────────────────────────
  RENUMBER_PROGRESS:   'renumber-progress',
  RENUMBER_DONE:       'renumber-done',

  // ── Validators ────────────────────────────────────────────────────────────
  // detail: { id: string, enabled: boolean }
  // 'id' matches Validator#id — dispatched by UI toggles; validators listen and set this.enabled
  VALIDATOR_TOGGLE:    'validator-toggle',

  // ── Tooltip & autosave settings ──────────────────────────────────────────
  // Dispatched by tooltip.init() after reading persisted state.
  TIPS_INIT_DONE:       'tips-init-done',
  // Dispatched by settings-menu tips checkbox; tooltip.js listens and calls setEnabled().
  TIPS_TOGGLED:         'tips-toggled',
  // Dispatched by autosave.init() after reading persisted state.
  AUTOSAVE_INIT_DONE:   'autosave-init-done',
  // Dispatched by settings-menu autosave checkbox; autosave.js listens and calls setEnabled().
  AUTOSAVE_TOGGLED:     'autosave-toggled',
  // Dispatched by autosave._save() each time a draft is persisted. detail: { date: Date }
  AUTOSAVE_SAVED:       'autosave-saved',
  // Dispatched by settings-menu Validate button; validate-modal.js listens and shows the report.
  VALIDATE_REQUESTED:   'validate-requested',
  // Asks the UI to show a validation report. detail: { title, mode, ...options of validate-modal show() }
  VALIDATION_REPORT_REQUESTED: 'validation-report-requested',
  // Asks the UI to tell the user something. detail: { message, type: 'error' | 'warn' | 'info' }
  NOTIFY_REQUESTED:     'notify-requested',
  // Progress overlay: PROGRESS_SHOW detail: { label }; PROGRESS_HIDE needs none.
  PROGRESS_SHOW:        'progress-show',
  PROGRESS_HIDE:        'progress-hide',
  // Before a load replaces the open questionnaire. detail: { resolve, handled } — the listener sets handled and calls resolve('proceed' | 'cancel').
  LOAD_REPLACE_CONFIRM_REQUESTED: 'load-replace-confirm-requested',

  // ── Node actions ──────────────────────────────────────────────────────────
  // Dispatched by node delete buttons; BuilderPanel listens and handles
  // confirm + findAndRemove + rerender.  detail: { id: string, label: string }
  NODE_DELETE_REQUESTED:       'node:delete-requested',
  // Dispatched by node copy/paste buttons; CopyPaste listens.
  // detail: { id: string }
  NODE_COPY_REQUESTED:         'node:copy-requested',
  NODE_PASTE_AFTER_REQUESTED:  'node:paste-after-requested',
  NODE_PASTE_BEFORE_REQUESTED: 'node:paste-before-requested',
  // Dispatched by the Add menu "Root group" item; BuilderPanel listens.
  ROOT_GROUP_ADD_REQUESTED:    'node:root-group-add-requested',
  // Dispatched by the "Insert template…" gear item / Add menu; TemplateInsert listens.
  // detail: { id: string|null } — node to insert into, null = questionnaire root
  NODE_INSERT_TEMPLATE_REQUESTED: 'node:insert-template-requested',
  // Dispatched by CopyPaste after clipboard changes (copy or clear).
  // detail: { hasClip: boolean }
  CLIPBOARD_CHANGED:           'node:clipboard-changed',

  // ── Node patching ─────────────────────────────────────────────────────────
  // detail: { ids: string[], patch: object, nodeType?: 'group'|'item' }
  // Dispatched by modals to copy current settings to other nodes.
  // patch values: null = delete key from node, any other value = assign to node.
  // nodeType: if set, BaseNode skips nodes whose type doesn't match (type safety).
  COPY_TO_NODES: 'copy-to-nodes',
  // ── Answer store ─────────────────────────────────────────────────────────
  // detail: { id: string, value: any }  — set one answer value
  ANSWER_SET:    'answer:set',
  // detail: { id: string }              — delete one answer key
  ANSWER_DELETE: 'answer:delete',
  // (no detail)                          — wipe all answers (import / reset)
  ANSWERS_CLEAR: 'answer:clear',

  // Dispatched after every FHIRPath evaluation cycle.
  // detail: { fp, qr, env } — fhirpath engine, current QR, and variable env.
  FHIRPATH_CTX_UPDATED: 'fhirpath:ctx-updated',

  // Dispatched when a set of SDC variables should be merged into the questionnaire.
  // detail: { variables: [{name: string, expression: string}] }
  // Receiver merges by name (upsert) without touching other variables.
  VARIABLES_APPLY: 'variables:apply',

  // Dispatched by AnswersMenu when the user picks a QR file or sample response.
  // detail: { data: object } — raw QuestionnaireResponse JSON.
  QR_ANSWERS_REQUESTED: 'qr:answers-requested',
  // Dispatched by FileNameDisplay when the displayed file name changes.
  // detail: { name: string } — current name; empty string when cleared.
  FILE_NAME_CHANGED: 'file-name:changed',

  // ── Reset flow coordination ───────────────────────────────────────────────
  // Each event carries detail: { resolve: Function } — the listener calls
  // resolve(result) when the user has responded.
  //
  // CLEAR_CONFIRM_REQUESTED   resolve('clear' | 'export' | 'cancel')
  // EXPORT_PROMPT_REQUESTED   resolve() when export is done or skipped
  // VALIDATE_EXPORT_REQUESTED resolve() when validate modal is dismissed
  // AUTOSAVE_CLEAR_DRAFT      (no resolve) — fire-and-forget
  CLEAR_CONFIRM_REQUESTED:   'reset:clear-confirm-requested',
  EXPORT_PROMPT_REQUESTED:   'reset:export-prompt-requested',
  VALIDATE_EXPORT_REQUESTED: 'reset:validate-export-requested',
  AUTOSAVE_CLEAR_DRAFT:      'reset:autosave-clear-draft',
  // ── FHIR version ─────────────────────────────────────────────────────────
  // detail: { versionId: 'R4'|'R4B'|'R5', fromVersionId?: 'R4'|'R4B'|'R5', source?: 'user' }
  // Dispatched by FhirVersionSelect when the user changes the target FHIR version
  // (source:'user', fromVersionId = previous version), and by
  // questionnaire-loader.js when a loaded file has meta.fhirVersion set (no source).
  // When source:'user' and the tree is non-empty, version-compat checkers run and
  // a warning toast is shown only if any checker produces a message.
  FHIR_VERSION_CHANGED: 'fhir-version-changed',

  // Dispatched by MetadataCard "Edit" button; MetadataModal listens and opens.
  METADATA_EDIT_REQUESTED: 'metadata-edit-requested',
});

// ── Event state cache ─────────────────────────────────────────────────────────
// Stores the last detail for selected events so late subscribers can read the
// current state immediately without waiting for the next dispatch.
//
// Usage: EventState.get(AppEvents.APP_CONTEXT_READY)?.questDoc
//
// Backed by the default page bus (wraps `document`) — see js/core/events/bus.js.
// Only events listed in STATEFUL_EVENTS are cached.
const STATEFUL_EVENTS = new Set([
  AppEvents.APP_CONTEXT_READY,
  AppEvents.QUESTIONNAIRE_LOADED,
  AppEvents.QUESTIONNAIRE_CLEARED,
  AppEvents.QUESTIONNAIRE_NEW,
  AppEvents.FHIR_VERSION_CHANGED,
  AppEvents.PREVIEW_MODE_CHANGE,
  AppEvents.BUILDER_VIEW_MODE_CHANGE,
  AppEvents.PANEL_VISIBILITY_CHANGE,
  AppEvents.BUILDER_META_ROW_CHANGE,
  AppEvents.LANGUAGE_CHANGED,
]);

export const EventState = createEventState(defaultBus, STATEFUL_EVENTS);
export { EventBus, defaultBus } from './core/events/bus.js';
