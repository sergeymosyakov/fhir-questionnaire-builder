// ── Validation Modal UI ───────────────────────────────────────────────────────
// show(title, mode, { questJson, tree, values, onExport?, validatorFilter? }) — open and run validators
//   mode: 'export' → run all validators first; if 0 issues call onExport silently (no modal)
//                    if issues → open modal with pre-resolved results
//         'import' / 'validate' → open modal with spinners; fill as each resolves
//
// validatorFilter: optional (validator) => boolean — called after the enabled check;
//   use to exclude validators that are irrelevant for the export format
//   (e.g. external FHIR server validator is meaningless for REDCap CSV output).
//
// Validators with `advisory: true` (see validators/base.js) are excluded outside
// 'validate' mode via the same filter composition — they never block export/import.
//
// Validators control themselves via VALIDATOR_TOGGLE events (see validators/base.js).
// Disabled validators return [] automatically — no filtering needed here.
//
// Each validator gets its own section with a loading spinner (import/validate mode)
// or pre-filled results (export mode).
import { Modal } from './modal-base.js';
import { AppEvents, EventState } from '../../events.js';
import { validatorRegistry } from '../../fhir/validators/registry.js';

class ValidateModal extends Modal {
  getName() { return 'validateModal'; }
  constructor() {
    super({ cancelLabel: null, applyLabel: null });
    this._onExport = null;
    this._onDismiss = null;
  }

  close() {
    const dismiss = this._onDismiss;
    this._onDismiss = null;
    this._run = null;
    super.close();
    dismiss?.();
  }

  /**
   * @param {string} title
   * @param {'export'|'import'|'validate'} mode
   * @param {{ questJson?, tree?, values?, onExport?, extraIssues?, validatorFilter?, onDismiss? }} opts
   */
  show(title, mode, { questJson = null, tree = [], values = {}, onExport = null, extraIssues = [], validatorFilter = null, onDismiss = null } = {}) {
    this._onExport = onExport;
    this._onDismiss = onDismiss;
    this._run = null;
    // Advisory validators (e.g. audit) only run in the explicit 'validate' mode —
    // composed the same way as validatorFilter, no per-validator special-casing here.
    const _modeFilter = mode === 'validate' ? null : (v => !v.advisory);
    const _filter = v => v.enabled
      && (!_modeFilter || _modeFilter(v))
      && (!validatorFilter || validatorFilter(v));

    if (mode === 'export') {
      // Run all validators first (disabled ones return [] automatically).
      // Only open the modal if there are actual issues to show.
      const activeValidators = validatorRegistry.getAll().filter(_filter);
      const exportRun = (this._run = {});
      Promise.all(activeValidators.map(v =>
        v.run(questJson, tree, values)
          .then(issues => ({ validator: v, issues, error: null }))
          .catch(error => ({ validator: v, issues: [], error }))
      )).then(results => {
        if (this._run !== exportRun) return;
        const allIssues = results.flatMap(r => r.issues);
        // a validator that failed to run is not a pass: show it instead of exporting silently
        if (allIssues.length === 0 && extraIssues.length === 0 && !results.some(r => r.error)) {
          this._onDismiss = null;
          onExport?.();
          return;
        }
        // Issues found — open modal with pre-resolved data (no spinners)
        this._openPrefilled(title, mode, results, extraIssues);
      });
      return;
    }

    // import / validate modes: open immediately with spinners, fill as each resolves
    const validators = validatorRegistry.getAll().filter(_filter);
    this.title.textContent = title;
    this.body.innerHTML = '';
    this.footer.innerHTML = '';

    if (validators.length === 0 && extraIssues.length === 0) {
      this._renderEmpty();
      this._renderFooter(mode, false);
      super.open();
      return;
    }

    const sectionEls = validators.map(v => this._renderSection(v.name, v.type, v.id));

    if (extraIssues.length > 0) {
      const extraSection = this._renderSection('Response check', 'local', 'response-check');
      const spinner = extraSection.querySelector('[data-role="spinner"]');
      if (spinner) spinner.remove();
      this._fillSection(extraSection, extraIssues, null);
    }

    this._renderFooter(mode, null /* loading */);
    super.open();

    let hasErrors = extraIssues.some(i => i.severity === 'error');
    let hasIssues = extraIssues.length > 0;
    let done = 0;
    if (validators.length === 0) this._updateFooter(mode, hasErrors, hasIssues);
    const run = (this._run = {}); // a reopened modal drops the results of the earlier run
    validators.forEach((v, i) => {
      v.run(questJson, tree, values)
        .then(issues => {
          if (this._run !== run) return;
          if (issues.length > 0) hasIssues = true;
          if (issues.some(iss => iss.severity === 'error')) hasErrors = true;
          this._fillSection(sectionEls[i], issues, null);
        })
        .catch(err => {
          if (this._run !== run) return;
          // A validator that failed to run is not "All good" — flag it so the
          // title/footer stay honest instead of appending "— All good".
          hasErrors = true;
          hasIssues = true;
          this._fillSection(sectionEls[i], [], err);
        })
        .finally(() => {
          if (this._run !== run) return;
          done++;
          if (done === validators.length) this._updateFooter(mode, hasErrors, hasIssues);
        });
    });
  }

  /** Open modal with already-resolved validator results (export mode). */
  _openPrefilled(title, mode, results, extraIssues) {
    this.title.textContent = title;
    this.body.innerHTML = '';
    this.footer.innerHTML = '';

    const allIssues = results.flatMap(r => r.issues);
    const hasErrors = allIssues.some(i => i.severity === 'error') || results.some(r => r.error);
    const hasIssues = allIssues.length > 0 || extraIssues.length > 0 || results.some(r => r.error);

    for (const { validator, issues, error } of results) {
      if (!validator.enabled) continue; // skip disabled validators — they returned [] and don't need a section
      const sectionEl = this._renderSection(validator.name, validator.type, validator.id);
      const spinner = sectionEl.querySelector('[data-role="spinner"]');
      if (spinner) spinner.remove();
      this._fillSection(sectionEl, issues, error);
    }

    if (extraIssues.length > 0) {
      const extraSection = this._renderSection('Response check', 'local', 'response-check');
      const spinner = extraSection.querySelector('[data-role="spinner"]');
      if (spinner) spinner.remove();
      this._fillSection(extraSection, extraIssues, null);
    }

    this._renderFooter(mode, hasErrors, hasIssues);
    super.open();
  }

  _cancel() { this.close(); }

  // ── Section helpers ─────────────────────────────────────────────────────────

  _renderSection(name, type, id) {
    const section = document.createElement('div');
    section.className = 'validate-section';
    section.dataset.testid = 'validate-section-' + id;

    const header = document.createElement('div');
    header.className = 'validate-section-header';

    const nameEl = document.createElement('span');
    nameEl.className = 'validate-section-name';
    nameEl.textContent = name;

    const badge = document.createElement('span');
    badge.className = `validate-section-type validate-section-type--${type}`;
    badge.textContent = type;

    const spinner = document.createElement('span');
    spinner.className = 'validate-spinner';
    spinner.dataset.role = 'spinner';

    header.append(nameEl, badge, spinner);
    section.appendChild(header);

    const body = document.createElement('div');
    body.className = 'validate-section-body';
    body.dataset.role = 'body';
    section.appendChild(body);

    this.body.appendChild(section);
    return section;
  }

  _fillSection(section, issues, error) {
    const spinner = section.querySelector('[data-role="spinner"]');
    const body    = section.querySelector('[data-role="body"]');
    if (spinner) spinner.remove();

    body.innerHTML = '';

    if (error) {
      const errEl = document.createElement('div');
      errEl.className = 'validate-ext-error';
      errEl.textContent = `⚠ ${error.message || error}`;
      body.appendChild(errEl);
      return;
    }

    if (issues.length === 0) {
      const ok = document.createElement('div');
      ok.className = 'validate-ok';
      ok.dataset.testid = 'validate-ok';
      ok.innerHTML = '<span class="validate-ok-icon">✅</span> No issues found.';
      body.appendChild(ok);
      return;
    }

    const errors   = issues.filter(i => i.severity === 'error');
    const warnings = issues.filter(i => i.severity === 'warning');
    const parts = [];
    if (errors.length)   parts.push(`${errors.length} error${errors.length > 1 ? 's' : ''}`);
    if (warnings.length) parts.push(`${warnings.length} warning${warnings.length > 1 ? 's' : ''}`);
    const summary = document.createElement('div');
    summary.className = 'validate-modal-summary';
    summary.textContent = `Found ${parts.join(' and ')}.`;
    body.appendChild(summary);

    for (const issue of issues) {
      body.appendChild(this._renderIssueRow(issue));
    }
  }

  _renderIssueRow(issue) {
    const row = document.createElement('div');
    row.className = 'validate-issue';
    row.dataset.testid = 'validate-issue';

    const badge = document.createElement('span');
    badge.className = `validate-issue-badge validate-badge-${issue.severity}`;
    badge.dataset.testid = 'validate-issue-badge';
    badge.textContent = issue.severity;
    row.appendChild(badge);

    const content = document.createElement('span');
    content.className = 'validate-issue-content';

    const idTag = document.createElement('span');
    idTag.className = 'validate-issue-id';
    idTag.textContent = issue.nodeId;
    content.appendChild(idTag);
    content.appendChild(document.createTextNode(issue.message));
    row.appendChild(content);

    if (issue.nodeId && issue.nodeId !== '(empty)' && issue.nodeId !== '(external)') {
      const navBtn = document.createElement('button');
      navBtn.type = 'button';
      navBtn.className = 'validate-nav-btn';
      navBtn.dataset.testid = 'validate-nav-btn';
      navBtn.dataset.tipTitle = 'Go to node in builder';
      navBtn.textContent = '↗';
      navBtn.setAttribute('aria-label', 'Go to node in builder');
      navBtn.addEventListener('click', () => {
        this.close();
        document.dispatchEvent(new CustomEvent(AppEvents.BUILDER_NAVIGATE_TO, { detail: { nodeId: issue.nodeId } }));
      });
      row.appendChild(navBtn);
    }

    return row;
  }

  _renderEmpty() {
    const ok = document.createElement('div');
    ok.className = 'validate-ok';
    ok.innerHTML = '<span class="validate-ok-icon">✅</span> No validators configured.';
    this.body.appendChild(ok);
  }

  // ── Footer ──────────────────────────────────────────────────────────────────

  _renderFooter(mode, hasErrors, hasIssues = hasErrors) {
    this.footer.innerHTML = '';
    this.footer.dataset.mode = mode;

    if (hasErrors === null) {
      // Still loading — show disabled placeholder
      const loading = document.createElement('span');
      loading.className = 'validate-footer-loading';
      loading.textContent = 'Validating…';
      this.footer.appendChild(loading);
      return;
    }

    if (mode === 'export') {
      const fixBtn = document.createElement('button');
      fixBtn.type = 'button';
      fixBtn.className = 'btn-fhir';
      fixBtn.dataset.testid = 'validate-fix-btn';
      fixBtn.textContent = 'Fix first';
      fixBtn.addEventListener('click', () => this.close());

      const exportBtn = document.createElement('button');
      exportBtn.type = 'button';
      exportBtn.className = 'btn-fhir btn-fhir-export';
      exportBtn.dataset.testid = 'validate-export-btn';
      exportBtn.textContent = hasIssues ? 'Export anyway' : 'Export';
      exportBtn.addEventListener('click', () => { this._onDismiss = null; this.close(); this._onExport?.(); });

      this.footer.append(fixBtn, exportBtn);
    } else {
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'btn-fhir btn-fhir-export';
      okBtn.dataset.testid = 'validate-ok-btn';
      okBtn.textContent = hasErrors ? 'OK' : 'Great!';
      okBtn.addEventListener('click', () => this.close());
      this.footer.appendChild(okBtn);
    }
  }

  _updateFooter(mode, hasErrors, hasIssues = hasErrors) {
    if ((mode === 'validate' || mode === 'import') && !hasErrors) {
      // Append "— All good" to whatever title was passed
      this.title.textContent = this.title.textContent.replace(/\s*—.*$/, '') + ' — All good';
    }
    this._renderFooter(mode, hasErrors, hasIssues);
  }
}

const _modal = new ValidateModal();

/**
 * @param {string} title
 * @param {'export'|'import'} mode
 * @param {{ questJson?, tree?, values?, onExport? }} opts
 */
export const show = (title, mode, opts) => _modal.show(title, mode, opts);

// Self-wire: show validate+export modal when QuestionnaireLoader requests it
if (typeof document !== 'undefined') {
  document.addEventListener(AppEvents.VALIDATE_EXPORT_REQUESTED, e => {
    const { questDoc, answerStore, resolve } = e.detail;
    import('../../fhir/export.js').then(({ buildFHIRObjectVersioned }) => {
      _modal.show('Export \u2014 Validation Report', 'export', {
        questJson: buildFHIRObjectVersioned(questDoc.fhirTarget),
        tree:      questDoc.tree,
        values:    answerStore.toValueMap(),
        onExport:  resolve,
      });
    });
  });

  // Self-wire: loaders ask for a report to be shown
  document.addEventListener(AppEvents.VALIDATION_REPORT_REQUESTED, e => {
    const { title, mode, ...options } = e.detail;
    _modal.show(title, mode, options);
  });

  // Self-wire: settings-menu Validate button dispatches VALIDATE_REQUESTED
  document.addEventListener(AppEvents.VALIDATE_REQUESTED, () => {
    import('../../fhir/export.js').then(({ buildFHIRObjectVersioned }) => {
      const { questDoc, answerStore } = EventState.get(AppEvents.APP_CONTEXT_READY) || {};
      _modal.show('Validate \u2014 Report', 'validate', {
        questJson: buildFHIRObjectVersioned(questDoc.fhirTarget),
        tree:      questDoc.tree,
        values:    answerStore.toValueMap(),
      });
    });
  });
}
