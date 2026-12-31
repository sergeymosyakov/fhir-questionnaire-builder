// ── Right panel: reactive preview form ─────────────────────────────────────────
import { holidayGreetingHtml } from './ui/holiday-greeting.js';
import { entryCount, entriesKey, isSubEntries, hasEntries } from './fhir/entries.js';
import { _rc as _defaultRc, withLatestCtx, usablePending } from './preview/render-ctx.js';
import { BaseNode } from './nodes/index.js';
import { GroupNode } from './nodes/group-node.js';
import { _evalAnswerOpts, keepOffered } from './nodes/choice-helpers.js';
import { AppEvents, EventState } from './events.js';
import { highlightJson } from './utils.js';
import { evaluateNode, locksNow, occursOf, pruneDisabled, settleEnablement, hasConditions, offSignature, answersRead } from './eval.js';
import { buildQR } from './fhir/qr-builder.js';
import { evalCalcNodes, buildVarEnv, evalInitialExprNodes, buildCalcCache, entryQR, answersSnapshot, withWhole } from './fhir/calc.js';
import { buildFHIRObject } from './fhir/export.js';
import { titlesOf } from './fhir/expr-builder/describe-expression.js';
import { calcFormOk, isMandatory, evalConstraints, hasEnforceableRule, showsCheckIcon, scopedQR, saysSomething } from './fhir/form-checks.js';
import { importQRAnswers } from './fhir/qr-import.js';
import { mergeCodings } from './fhir/coding-resolver.js';
import { populateFromServer, populateSummary } from './fhir/sdc-populate.js';
import { exploreLinksHtml } from './ui/explore-links.js';
import { structureMapPopulate } from './fhir/sdc-structuremap-populate.js';
import { resolveCqlInitialValues } from './fhir/sdc-cql-eval.js';
import { getResourceByReference } from './fhir/fhir-search.js';
import { serverConfig, CONFIG_KEYS } from './fhir/server-config.js';
import { ensureLoggedIn } from './fhir/oauth-client.js';
import { startScheduler } from './fhir/oauth-scheduler.js';
import { defaultSession } from './core/session.js';
import { getFhirpath } from './core/fhirpath.js';

import './ui/modals/explain-modal.js';

const fhirpath = getFhirpath();

function _yield() {
  if (typeof document !== 'undefined' && document.hidden) {
    return new Promise(resolve => setTimeout(resolve, 0));
  }
  return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

const hashOf = (str) => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return h; };

// Which field of which rendered row has the focus: a rebuild replaces the elements, so it is found again by place.
const rowsOf = (lform, id) => [...lform.querySelectorAll(['data-preview-id', 'data-gtable-id'].map(a => `[${a}="${CSS.escape(id)}"]`).join(','))];

function focusSnapshot(lform) {
  const active = document.activeElement;
  const row = active && lform.contains(active) ? active.closest('[data-preview-id], [data-gtable-id]') : null;
  if (!row) return null;
  const previewId = row.dataset.previewId ?? row.dataset.gtableId;
  return {
    previewId,
    nth:        rowsOf(lform, previewId).indexOf(row), // repeat entries share the id
    trigger:    active.classList?.contains('sc-trigger'), // a custom select has no input to find again
    inputIndex: [...row.querySelectorAll('input, textarea, select')].indexOf(active),
    selStart:   active.selectionStart,
    selEnd:     active.selectionEnd,
  };
}

function restoreFocus(lform, info) {
  const row = info && rowsOf(lform, info.previewId)[info.nth];
  if (!row) return;
  if (info.trigger) { row.querySelector('.sc-trigger')?.focus(); return; }
  const el = row.querySelectorAll('input, textarea, select')[info.inputIndex];
  if (!el) return;
  el.dataset.restoring = '1';
  el.focus();
  delete el.dataset.restoring;
  try { el.setSelectionRange(info.selStart, info.selEnd); } catch { /* not all inputs support setSelectionRange */ }
}

export class PreviewForm {
  /** @param {{ session?, rc?, progress?, notify?, chrome?, previewMode? }} [opts] injected per instance; the defaults serve the app itself */
  constructor(opts = {}) {
    // Session (questDoc + answerStore + bus) — injectable; defaults to the app session.
    this._session = opts.session || defaultSession;
    this._bus = this._session.bus;
    this._rc = opts.rc || _defaultRc;
    this._rc.bus = this._bus; // nodes wire preview-scoped listeners on this session bus
    // No-op defaults keep a headless widget free of app-shell modules (overlay, toast, search, status badge, language menu).
    this._progress = opts.progress || { show() {}, hide() {} };
    this._notify = opts.notify || { error() {}, info() {} };
    this._holidayGreeting = !!opts.holidayGreeting; // the app only: never inside a host's form through the widget
    this._chrome = { search: { refresh() {} }, statusBadge: { update() {} }, languageMenu: { rebuild() {} }, ...(opts.chrome || {}) };
    // Primary render mount — injectable; defaults to the app's preview-lform.
    this._mountEl = opts.mountEl || null;
    // Optional JSON-view element (widget provides its own; app uses the shell one).
    this._jsonEl = opts.jsonEl || null;
    const _rc = this._rc;
    this._tree            = null;
    this._answerStore     = null;
    this._rawFhir         = null;
    this._questVariables  = null;
    this._calcFormOk      = null;

    this._viewPrefs     = opts.viewPrefs || { showLinkId: true, showPrefix: true, showBadges: true, showHiddenItems: true };
    this._previewMode   = opts.previewMode || 'preview';
    this._lastCtx       = { fp: null, qr: null, env: {}, exprErrors: new Map() };
    this._initWritten   = new Map(); // what the initial expressions last wrote, per linkId
    this._initialised   = false;     // true once the initial values are in the answers
    this._initErrors    = new Map(); // failed initial expressions, shown next to the calc ones
    this._renderVersion = 0;
    this._renderTimer    = null;   // debounce handle for RESPONSE_CHANGED
    this._calcCache      = null;   // { nodeMap, order } — cached dep-graph, invalidated on REINIT_FORM
    this._pendingCtx     = null;   // result of last _reCalc(), consumed by next _asyncRender
    this._entryChanges   = 0;      // entries added or removed so far: a pending context built before one indexes entries that moved
    this._lastVisibleSig = null;   // nodesSig\trepSig fingerprint; fast/partial path when unchanged
    this._lastRepCounts  = null;   // Map<nodeId, length> — used by partial rebuild to detect which row changed
    this._lastRepDataSz  = null;   // Map<nodeId, JSON hash> — detects data changes inside instances (e.g. enableWhen in gtable)
    this._els            = {};

    // ── Wire _rc (shared context for node classes) ──────────────────────────
    _rc.viewPrefs        = this._viewPrefs;
    _rc.lastCtx          = this._lastCtx;
    _rc.buildControl     = (node, iconEl, cb) => this._buildControl(node, iconEl, cb);
    _rc.isMandatory      = isMandatory;
    _rc.evalConstraints  = evalConstraints;
    _rc.qrAt             = function (path) { return scopedQR(this.ctx, path); };
    _rc.hasEnforceableRule = hasEnforceableRule;
    _rc.showsCheckIcon     = showsCheckIcon;

    // ── Data wiring deferred until APP_CONTEXT_READY ─────────────────────────
    const _initData = ({ questDoc, answerStore }) => {
      this._tree          = questDoc.tree;
      this._answerStore   = answerStore;
      this._rawFhir       = questDoc;
      this._questVariables = questDoc.variables;
      this._calcFormOk    = (node, path) => calcFormOk(node, answerStore, path, _rc.ctx ? occursOf(node, _rc.ctx, path).min : node._minOccurs);
      _rc.instancePath    = [];
      _rc.translations    = questDoc.translations;
      _rc.calcFormOk      = (node, path = _rc.instancePath) => this._calcFormOk(node, path);
      _rc.saysSomething   = (node, path = _rc.instancePath) => saysSomething(node, answerStore, path);
      // icons follow the answers as they stand now, not those of the last render
      _rc.updateGroupIcons = () => GroupNode.updateAll(withLatestCtx(_rc, this._pending()));
      _rc.getValue        = id => answerStore.get(id, _rc.instancePath);
      // what a condition here reads, for the explanation of a hidden question
      _rc.getAll          = id => (_rc.ctx ? answersRead(id, _rc.instancePath, _rc.ctx) : answerStore.getAll(id, _rc.instancePath));
      _rc.set             = (id, v, how) => answerStore.set(id, v, _rc.instancePath, how);
      _rc.remove          = id => answerStore.remove(id, _rc.instancePath);
      _rc.instanceCount   = (id, p) => answerStore.instanceCount(id, p);
      _rc.entryCount      = (node, p) => entryCount(node, answerStore, p);
      _rc.addInstance     = (id, p) => { this._entryChanges++; return answerStore.addInstance(id, p); };
      _rc.removeInstance  = (id, i, p) => { this._entryChanges++; answerStore.removeInstance(id, i, p); };
      _rc.occursOf        = (node, p) => occursOf(node, _rc.ctx, p);
      _rc.evalChildren    = (children, p, locked) => {
        const r = [];
        for (const ch of children) evaluateNode(ch, _rc.ctx, r, false, p, locked);
        for (const e of r) e.path = p; // the entry each result belongs to, for per-entry constraints
        return r;
      };
    };
    if (opts.session) {
      // Explicit session (embedded widget): wire data synchronously.
      _initData({ questDoc: this._session.questDoc, answerStore: this._session.answerStore });
    } else {
      const cached = EventState.get(AppEvents.APP_CONTEXT_READY);
      if (cached?.questDoc) _initData(cached);
      else this._bus.on(AppEvents.APP_CONTEXT_READY, e => _initData(e.detail), { once: true });
    }

    // ── Event listeners ─────────────────────────────────────────────────────
    this._bus.on(AppEvents.VIEW_PREF_CHANGE,   e => this._onViewPrefChange(e));
    this._bus.on(AppEvents.PREVIEW_MODE_CHANGE,e => this._onPreviewModeChange(e));
    this._bus.on(AppEvents.ANSWERS_CLEAR,      () => { this._initWritten.clear(); this._initialised = false; });
    this._bus.on(AppEvents.REINIT_FORM,        e => this.reinitForm({ silent: e.detail?.silent }));
    this._bus.on(AppEvents.QUESTIONNAIRE_LOADED, () => {
      this._els.lform?.closest('.right-panel-body')?.scrollTo({ top: 0 });
      // Rebuild unconditionally here (not inside _asyncRender which may be cancelled)
      this._chrome.languageMenu.rebuild(this._rawFhir?.translations);
    });
    this._bus.on(AppEvents.BUILDER_NAVIGATE,   e => {
      this._bus.dispatch(AppEvents.PREVIEW_NAVIGATE_TO, { id: e.detail.id });
    });
    this._bus.on(AppEvents.RESPONSE_CHANGED, () => {
      ++this._renderVersion;
      clearTimeout(this._renderTimer);
      this._renderTimer = setTimeout(() => this._asyncRender(this._renderVersion), 30);
    });
    // Builder-side structural changes (modal apply, type change, expression edit)
    // dispatch CALC_RECALC_REQUESTED. Invalidate all render caches so the next
    // _asyncRender does a full rebuild rather than taking the fast/partial path.
    this._bus.on(AppEvents.CALC_RECALC_REQUESTED, () => {
      this._invalidateRenderCaches();
      this._calcCache      = null;
    });
    // QR answers load does not dispatch REINIT_FORM — reset caches so the next
    // _asyncRender takes the full-rebuild path and re-renders all controls.
    this._bus.on(AppEvents.QR_LOADED, () => {
      this._invalidateRenderCaches();
    });
    this._bus.on(AppEvents.EXPAND_ALL_PREVIEW,   () => { this._invalidateRenderCaches(); this._asyncRender(++this._renderVersion); });
    this._bus.on(AppEvents.COLLAPSE_ALL_PREVIEW, () => { this._invalidateRenderCaches(); this._asyncRender(++this._renderVersion); });
    this._bus.on(AppEvents.SDC_POPULATE_REQUESTED, e => this._populate(e.detail.patientRef));
    this._bus.on(AppEvents.STRUCTUREMAP_POPULATE_REQUESTED, e => this._structureMapPopulate(e.detail.patientRef));
    this._bus.on(AppEvents.LANGUAGE_CHANGED, e => {
      _rc.activeLanguage  = e.detail?.lang ?? '';
      _rc.translations    = this._rawFhir?.translations ?? {};
      this._invalidateRenderCaches();
      this._asyncRender(++this._renderVersion);
    });

    // mount() needs shell wraps created by mountHeaderActions() (app only); the
    // widget mounts manually after setup.
    if (opts.session) {
      // Widget: caller mounts after setup.
    } else if (EventState.get(AppEvents.APP_CONTEXT_READY)) {
      this.mount();
    } else {
      this._bus.on(AppEvents.APP_CONTEXT_READY, () => this.mount(), { once: true });
    }
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  getLastCtx() { return this._lastCtx; }

  /** Bring calculated values and switched-off questions up to date now; the next render reuses the result. */
  recalculate() {
    try { this._reCalc(); } catch (err) { console.error(err); }
  }

  collapseAll() {
    this._bus.dispatch(AppEvents.COLLAPSE_ALL_PREVIEW);
  }

  expandAll() {
    this._bus.dispatch(AppEvents.EXPAND_ALL_PREVIEW);
  }

  /** Stop pending work. Session-bus listeners are released when the session is
   *  dereferenced; this just cancels the debounced render timer. */
  destroy() {
    clearTimeout(this._renderTimer);
    this._destroyed = true;
    this._renderVersion += 1; // a render under way stops at its next step
    this._progress.hide();
  }

  mount() {
    const elements = {
      lform:           this._mountEl || document.querySelector('[data-mount="preview-lform"]'),
      fhirJsonView:    this._jsonEl || document.querySelector('[data-mount="fhir-json-view"]'),
      leftPanelBody:   document.querySelector('[data-mount="left-panel-body"]'),
      viewOptionsWrap: document.querySelector('[data-mount="viewOptionsWrap"]'),
      previewModeWrap: document.querySelector('[data-mount="previewModeWrap"]'),
      searchWrap:      document.querySelector('[data-mount="search-wrap"]'),
    };
    this._els = elements;

    const syncToolbarVisibility = () => {
      const d = this._tree.length > 0 ? '' : 'none';
      if (elements.viewOptionsWrap) elements.viewOptionsWrap.style.display = d;
      if (elements.searchWrap)      elements.searchWrap.style.display      = d;
      if (elements.previewModeWrap) elements.previewModeWrap.style.display = d;
    };
    syncToolbarVisibility();
    this._bus.on(AppEvents.QUESTIONNAIRE_LOADED,  syncToolbarVisibility);
    this._bus.on(AppEvents.QUESTIONNAIRE_NEW,     syncToolbarVisibility);
    this._bus.on(AppEvents.QUESTIONNAIRE_CLEARED, syncToolbarVisibility);
    // Clearing the form empties the tree but (unlike load) doesn't dispatch
    // QUESTIONNAIRE_LOADED — rebuild here so the preview reflects the empty tree.
    this._bus.on(AppEvents.QUESTIONNAIRE_CLEARED, () => {
      this._invalidateRenderCaches();
      this._asyncRender(++this._renderVersion);
    });

    const lform = elements.lform;
    if (lform) {
      lform.classList.toggle('preview--no-badges', !this._viewPrefs.showBadges);
      lform.classList.toggle('preview--no-linkid', !this._viewPrefs.showLinkId);
      lform.classList.toggle('preview--no-prefix', !this._viewPrefs.showPrefix);
      lform.classList.toggle('preview--no-hidden', !this._viewPrefs.showHiddenItems);
      lform.classList.toggle('patient-view', this._previewMode === 'patient');
      lform.style.display = this._previewMode === 'json' ? 'none' : '';
    }
    if (elements.fhirJsonView) {
      elements.fhirJsonView.style.display = this._previewMode === 'json' ? '' : 'none';
    }

    // Initial render (shows placeholder when tree is empty)
    this._asyncRender(++this._renderVersion);
  }

  async reinitForm(opts) {
    try { await this._reinitForm(opts); } catch (err) { this._progress.hide(); console.error(err); this._notify.error(`The preview could not be built: ${err.message}`); }
  }

  async _reinitForm({ silent = false } = {}) {
    if (!fhirpath) return;
    const progress = this._progress;
    const say = (msg) => { if (!silent && !this._destroyed) progress.show(msg); };
    // Questionnaire structure changed — all cached state is stale.
    this._calcCache      = null;
    this._pendingCtx     = null;
    this._invalidateRenderCaches();
    say('Building questionnaire response\u2026');
    await _yield();
    const base = { resourceType: 'Questionnaire', item: [] };
    const qr = buildQR(base, this._answerStore.toValueMap(), this._answerStore.codingResolver(this._tree));
    say('Evaluating variables…');
    await _yield();
    const questJson = buildFHIRObject(this._session.questDoc);
    const envVars = withWhole(buildVarEnv(this._questVariables, qr, fhirpath, questJson), qr);
    say('Evaluating CQL expressions…');
    await _yield();
    const initErrors = new Map();
    const cqlValues = await resolveCqlInitialValues(questJson, this._tree, envVars, initErrors);
    say('Applying initial values…');
    await _yield();
    const initMap = this._answerStore.toValueMap();
    evalInitialExprNodes(this._tree, qr, fhirpath, initMap, envVars, cqlValues, initErrors, this._initWritten);
    this._initErrors = initErrors;
    this._answerStore.merge(initMap);
    this._initialised = true;
    say('Refreshing preview\u2026');
    await _yield();
    this._invalidateRenderCaches(); // a render started meanwhile holds controls without these values
    this._asyncRender(++this._renderVersion);
  }

  // ── Private ─────────────────────────────────────────────────────────────────

  // The next render rebuilds everything instead of taking the fast/partial path.
  _invalidateRenderCaches() {
    this._lastVisibleSig = null;
    this._lastRepCounts  = null;
    this._lastRepDataSz  = null;
  }

  _onViewPrefChange(e) {
    this._viewPrefs[e.detail.key] = e.detail.value;
    const lform = this._els.lform;
    if (!lform) return;
    const cls = {
      showBadges:      'preview--no-badges',
      showLinkId:      'preview--no-linkid',
      showPrefix:      'preview--no-prefix',
      showHiddenItems: 'preview--no-hidden',
    }[e.detail.key];
    if (cls) lform.classList.toggle(cls, !e.detail.value);
    this._invalidateRenderCaches(); // display mode changed — full rebuild
    this._asyncRender(++this._renderVersion);
  }

  _onPreviewModeChange(e) {
    this._previewMode = e.detail.mode;
    const lform = this._els.lform;
    lform?.classList.toggle('patient-view', this._previewMode === 'patient');
    if (lform) {
      const isJson = this._previewMode === 'json';
      lform.style.display                    = isJson ? 'none' : '';
      if (this._els.fhirJsonView) this._els.fhirJsonView.style.display = isJson ? '' : 'none';
    }
    this._invalidateRenderCaches(); // mode change — full rebuild
    this._asyncRender(++this._renderVersion);
  }

  // Results of every item inside a repeat entry (each carries its entry `path`); the form-level results hold none of them.
  _entryResultsOf(visible) {
    const out = [];
    const walk = (results, parentPath) => {
      for (const r of results) {
        if (!r.repeating) continue;
        const count = entryCount(r.node, this._answerStore, parentPath);
        for (let idx = 0; idx < count; idx++) {
          const path = [...parentPath, { id: entriesKey(r.node), idx }];
          const inside = this._rc.evalChildren(r.node.children, path);
          out.push(...inside);
          walk(inside, path);
        }
      }
    };
    walk(visible, []);
    return out;
  }

  // The stashed context, unless entries were added or removed after it was built
  _pending() { return usablePending(this._pendingCtx, this._entryChanges); }

  // What a field in an entry shows that neither its answers nor its switched-off state tell: offered options and constraint outcome.
  _shownSig(e, ctx, cEnv) {
    const n = e.node;
    const qr = this._rc.qrAt(e.path);
    const options = n._optionToggles?.length || n._answerExpression || n._candidateExpression ? JSON.stringify(_evalAnswerOpts(n, this._lastCtx, qr)) : '';
    const pass = n.constraint?.length ? this._rc.evalConstraints(n, ctx.fp, qr, cEnv) : '';
    return `${options}|${pass}`;
  }

  // The pass/fail icon and the constraint badge of every rendered item, from the answers as they stand (no rebuild).
  _refreshItemMarks(results) {
    const _rc = this._rc;
    for (const r of results) {
      if (!r.visible) continue;
      if (this._previewMode === 'patient' && r.node.type === 'item') r.node._previewEl?.classList.toggle('lform-item--invalid', !_rc.calcFormOk(r.node));
      const iconEl = r.node._iconEl;
      if (!iconEl || !document.contains(iconEl)) continue;
      const { displayOk } = r.node._evalCondition?.(r, _rc) ?? { displayOk: true };
      iconEl.className   = displayOk ? 'icon-ok' : 'icon-fail';
      iconEl.textContent = displayOk ? '\u2713' : '\u2717';
      r.node.refreshConstraintBadge?.(_rc);
    }
  }

  // Group icons and the form badge from the newest evaluation: a keystroke during this render has already produced a newer one than `ctx`.
  _refreshStatus(visible, ctx, statusBadge) {
    const latest = this._pending() ?? ctx;
    GroupNode.updateAll(withLatestCtx(this._rc, this._pending()));
    statusBadge.update({ visible, ctx: latest, entryResults: this._entryResultsOf(visible) });
  }

  // path → the response holding just that repeat entry, from a copy of the answers taken now; built on first use
  _entryQRs(base, prune) {
    const cache = new Map();
    const values = answersSnapshot(this._answerStore.toValueMap());
    const resolve = this._answerStore.codingResolver(this._tree);
    return (path) => {
      const key = JSON.stringify(path);
      if (!cache.has(key)) cache.set(key, entryQR(base, values, resolve, path, prune));
      return cache.get(key);
    };
  }

  // An answer that a toggle no longer offers (the region changed, so the town is gone) is dropped, as XLSForm does; true when one was. Questions inside repeats are left alone.
  _dropHiddenAnswers(ctx) {
    if (this._initialised === false) return false; // toggles would judge answers against values not filled yet
    let dropped = false;
    const walk = (nodes, locked) => {
      for (const n of nodes) {
        // a locked question keeps its answer: it could not be given again
        const lockedHere = locked || locksNow(n, ctx);
        // only a question whose options are its own list: an external value set may not be expanded yet, an expression or a calculation may give the value back
        const own = !n._answerExpression && !n._candidateExpression && !n._calculatedExpr && !lockedHere && !(n._answerValueSet && !n._answerValueSet.startsWith('#'));
        if (own && n._optionToggles?.length && n.type === 'item') {
          const value = this._answerStore.get(n.id);
          const kept = keepOffered(n, value, _evalAnswerOpts(n, this._lastCtx, this._lastCtx.qr));
          if (kept !== value) { if (kept === undefined) this._answerStore.remove(n.id); else this._answerStore.set(n.id, kept); dropped = true; }
        }
        if (n.children?.length && !n.repeats) walk(n.children, n.type === 'group' ? lockedHere : locked);
      }
    };
    walk(this._tree, false);
    return dropped;
  }

  _reCalc(depth = 0) {
    if (fhirpath) {
      const base = buildFHIRObject(this._session.questDoc);
      const resolve = this._answerStore.codingResolver(this._tree);
      // switched-off questions are not in the response the expressions read
      const settle = () => {
        const values = answersSnapshot(this._answerStore.toValueMap());
        return settleEnablement(this._tree, this._answerStore, {
          fp: fhirpath,
          response: (path) => entryQR(base, values, resolve, path),
          variables: (q) => withWhole(buildVarEnv(this._questVariables, q, fhirpath, base), q),
        });
      };
      const enabled = settle();
      const { qr, envVars } = enabled;
      const prune = (q, path) => pruneDisabled(q, enabled, path);
      const asRead = hasConditions(this._tree) ? JSON.stringify(this._answerStore.toValueMap()) : ''; // calculations write straight into repeat entries
      const calcMap = this._answerStore.toValueMap();
      // Reuse cached dep-graph order (stable until questionnaire structure changes).
      if (!this._calcCache) {
        this._calcCache = buildCalcCache(this._tree, this._questVariables);
      }
      const exprErrors = new Map(this._initErrors);
      evalCalcNodes(this._tree, qr, fhirpath, calcMap, envVars, base, this._calcCache, resolve, exprErrors, prune);
      this._lastCtx.exprErrors = exprErrors;
      this._answerStore.merge(calcMap);
      const env = { resource: qr, ...envVars };
      this._lastCtx.fp = fhirpath; this._lastCtx.qr = qr; this._lastCtx.env = env; this._lastCtx.titles = titlesOf(this._tree);
      this._bus.dispatch(AppEvents.FHIRPATH_CTX_UPDATED, { fp: fhirpath, qr, env });
      this._bus.dispatch(AppEvents.REFRESH_EXPR_ICONS);
      // Keeps calc badges/controls current even on the fast render path below,
      // which skips rebuilding controls when the visible node set is unchanged.
      this._bus.dispatch(AppEvents.REFRESH_CALC_BADGES);
      const ctx = { answerStore: this._answerStore, tree: this._tree, off: enabled.off, repeats: enabled.repeats, fp: fhirpath, qr, envVars, qrFor: this._entryQRs(base, prune) };
      // Stash so the next _asyncRender (triggered by RESPONSE_CHANGED) can reuse
      // this result instead of running evalCalcNodes a second time.
      ctx.entryChanges = this._entryChanges;
      // a calculated value may switch questions on or off: then this pass read the wrong answers
      const moved = !!asRead && JSON.stringify(this._answerStore.toValueMap()) !== asRead && offSignature(settle()) !== offSignature(enabled);
      if (depth < 3 && (moved || this._dropHiddenAnswers(ctx))) return this._reCalc(depth + 1); // calculate again
      this._pendingCtx = ctx;
      return ctx;
    }
    return { answerStore: this._answerStore, tree: this._tree, fp: null, qr: null, envVars: {} };
  }

  _buildControl(node, iconEl, onAfterChange) {
    const _rc = this._rc;
    const isPatient = this._previewMode === 'patient';
    const path = _rc.instancePath && _rc.instancePath.length ? _rc.instancePath.slice() : undefined;
    const updateOwnIcon = () => {
      const ok = this._calcFormOk(node, path);
      if (iconEl) {
        iconEl.className   = ok ? 'icon-ok' : 'icon-fail';
        iconEl.textContent = ok ? '\u2713' : '\u2717';
      }
      if (isPatient && node._previewEl) {
        node._previewEl.classList.toggle('lform-item--invalid', !ok);
      }
    };
    const onChange = () => { updateOwnIcon(); if (onAfterChange) onAfterChange(); };
    // _reCalc() itself now dispatches REFRESH_CALC_BADGES — this alias just
    // documents the intent at call sites (see ctx._reCalc usages).
    const reCalcAndRefresh = () => this._reCalc();
    const ctx = {
      getValue: id => this._answerStore.get(id, path),
      setValue: (id, v) => this._bus.dispatch(AppEvents.ANSWER_SET, { id, value: v, path }),
      onChange, _reCalc: reCalcAndRefresh,
      bus: this._bus,
      fhirBase: this._fhirBase(),
      corsProxy: this._session.config?.corsProxy ?? serverConfig.get(CONFIG_KEYS.CORS_PROXY),
      _fpCtx: this._lastCtx,
      instancePath: _rc.instancePath, // the repeat entry this control is built for: its options read that entry's answers
      qrAt: (pth) => _rc.qrAt(pth),
      activeLanguage: _rc.activeLanguage,
      translations: _rc.translations,
      questMeta: this._session.questDoc.meta, // for the questionnaire-level terminology server
      terminology: this._session.terminology,
    };
    const el = node.buildControl(ctx);
    this._applyA11yLabels(el, node);
    // Inline validation errors are assertive live regions so screen readers
    // announce them when they appear/change (a11y).
    if (el && typeof el.querySelectorAll === 'function') {
      el.querySelectorAll('.ctrl-err').forEach(e => {
        e.setAttribute('role', 'alert');
        e.setAttribute('aria-live', 'assertive');
      });
    }
    return el;
  }

  // Give every native form control an accessible name derived from the item
  // title when it lacks one (a11y: WCAG 4.1.2 / label). Controls that already
  // carry aria-label / aria-labelledby or sit inside a <label> are left as-is.
  _applyA11yLabels(controlEl, node) {
    if (!controlEl || typeof controlEl.querySelectorAll !== 'function') return;
    const label = String(node.title || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!label) return;
    controlEl.querySelectorAll('input, select, textarea').forEach(f => {
      if (f.type === 'hidden') return;
      if (f.getAttribute('aria-label') || f.getAttribute('aria-labelledby')) return;
      if (f.id && controlEl.querySelector(`label[for="${f.id}"]`)) return;
      if (typeof f.closest === 'function' && f.closest('label')) return;
      f.setAttribute('aria-label', label);
    });
  }

  async _asyncRender(version) {
    if (this._destroyed) return;
    try { await this._renderAsync(version); } catch (err) { this._progress.hide(); console.error(err); this._notify.error(`The preview could not be rendered: ${err.message}`); }
  }

  async _renderAsync(version) {
    const _rc = this._rc;
    const progress = this._progress;
    const { search, statusBadge, languageMenu } = this._chrome;
    // Reuse the context stashed by the last _reCalc() call (e.g. from a node's
    // _reCalc callback) so we don't run evalCalcNodes a second time per change.
    const ctx = this._pending() || this._reCalc();
    this._pendingCtx = null;
    await _yield();
    if (version !== this._renderVersion) { progress.hide(); return; }

    if (this._tree.length === 0) {
      const lform = this._els.lform;
      if (lform) {
        lform.innerHTML = '';
        const placeholder = document.createElement('div');
        placeholder.className = 'preview-placeholder';
        placeholder.dataset.testid = 'preview-placeholder';
        placeholder.innerHTML =
          (this._holidayGreeting ? holidayGreetingHtml() : '') +
          '<div class="preview-placeholder-icon">\uD83D\uDCCB</div>' +
          '<div class="preview-placeholder-title">No questionnaire loaded</div>' +
          '<div class="preview-placeholder-hint">' +
            'Use <strong>Questionnaires \u25BE</strong> in the toolbar to load a questionnaire:<br>' +
            '<strong>From file\u2026</strong> \u2014 upload a FHIR R4 or STU3 JSON file from your computer,<br>' +
            '<strong>From Library\u2026</strong> \u2014 pick one of the built-in samples,<br>' +
            '<strong>From Cloud\u2026</strong> \u2014 access your saved questionnaires (sign in required).<br>' +
            'Or start from scratch: click <strong>+ Add</strong> in the left panel and choose <strong>Root group</strong> or <strong>From template…</strong>.<br><br>' +
            'New here? Read the <a href="docs.html#/quick-tour" data-testid="preview-placeholder-docs-link">Quick tour</a> \u2014 five minutes, end to end.<br>' +
            'Explore: ' + exploreLinksHtml() + '.' +
          '</div>';
        lform.appendChild(placeholder);
      }
      statusBadge.update({ visible: [], ctx: null });
      progress.hide();
      return;
    }

    const results = [];
    for (const node of this._tree) evaluateNode(node, ctx, results);
    const visible   = results.filter(r => r.visible);
    const resultMap = new Map(results.map(r => [r.node.id, r]));
    const _cEnv     = ctx.envVars || {};

    await _yield();
    if (version !== this._renderVersion) { progress.hide(); return; }

    const lform = this._els.lform;
    if (!lform) { progress.hide(); return; }
    _rc.root = lform; // marks are looked up inside this form only

    // ── Signature: nodesSig (which nodes visible + rendering-relevant properties) ────
    // Include display-affecting properties so any builder-side change forces a full
    // rebuild even when the visible node set is unchanged.
    // the options a question offers when they depend on answers (an answer expression, option toggles): a control is built with them, so a change rebuilds it
    const optSig = visible.filter(r => r.node._optionToggles?.length || r.node._answerExpression || r.node._candidateExpression)
      .map(r => `${r.node.id}:${_evalAnswerOpts(r.node, this._lastCtx, ctx.qr).map(o => o.code).join(',')}`).join('|');
    const nodesSig  = visible.map(r => {
      const n = r.node;
      return `${n.id}|${n.title ?? ''}|${n.itemType ?? ''}|${n.mandatory ?? ''}|${n.logicWithParent ?? ''}|${n._prefix ?? ''}|${n._choiceOrientation ?? ''}|${n._previewCollapsed ? 'c' : 'e'}|${r.readOnly ? 'r' : ''}`; // a read-only condition that flips rebuilds the row
    }).join('\0') + '\0\0' + optSig;
    const repNodes  = results.filter(r => r.visible && r.node.repeats);
    const curCounts = new Map(repNodes.map(r => [r.node.id, this._answerStore.data[r.node.id]?.length ?? 1]));
    // Also track JSON size of instance data so enableWhen changes INSIDE instances
    // (e.g. inside a gtable row) force a partial rebuild rather than a fast path.
    // a field inside a repeat may be locked by an answer outside it, and a repeat may have a calculated number of entries: such a group also follows every answer
    const hasRoExpr = n => !!n._readOnlyExpr || !!n._minOccursExpr || !!n._maxOccursExpr || (n.children || []).some(hasRoExpr);
    // fields inside entries are built with their row, so the row also follows what an outside answer changes in them
    const holdsEntries = n => hasEntries(n) || (n.children || []).some(holdsEntries);
    _rc.ctx = ctx; _rc.cEnv = _cEnv;
    const shownInside = r => (holdsEntries(r.node) ? this._entryResultsOf([r]).map(e => this._shownSig(e, ctx, _cEnv)).join('|') : '');
    // a same-length edit must still change it, and so must a question inside switching on or off
    const offInside = node => [...(ctx.off || [])].filter(k => k.includes(`${entriesKey(node)}#`)).sort().join();
    const dataSzOf  = (id, node) => { const own = this._answerStore.data[id]; const d = isSubEntries(node) ? [own, this._answerStore.data[entriesKey(node)]] : own; const off = offInside(node); return d || off || hasRoExpr(node) ? hashOf(JSON.stringify(d ?? 0) + off + (hasRoExpr(node) ? JSON.stringify(this._answerStore.data) : '')) : 0; };
    const curDataSz = new Map(repNodes.map(r => [r.node.id, `${dataSzOf(r.node.id, r.node)}.${hashOf(shownInside(r))}`]));
    const repSig    = repNodes.map(r => `${curCounts.get(r.node.id)}:${curDataSz.get(r.node.id)}`).join(',');
    const visibleSig = nodesSig + '\t' + repSig;

    const [prevNodesSig = '', prevRepSig = ''] = (this._lastVisibleSig ?? '\t').split('\t');
    const hasDOM = lform.children.length > 0;

    if (nodesSig === prevNodesSig && hasDOM) {
      _rc.ctx = ctx; _rc.resultMap = resultMap; _rc.cEnv = _cEnv;
      _rc.visible = visible;

      if (repSig === prevRepSig) {
        // ── Fast path: only values changed ────────────────────────────────
        // REFRESH_CALC_BADGES already updated badge elements in-place.
        // Refresh validity icons and meta outputs without touching the DOM.
        this._refreshItemMarks(results);
        this._refreshStatus(visible, ctx, statusBadge);
        search.refresh();
        this._updateJsonView();
        progress.hide();
        this._bus.dispatch(AppEvents.PREVIEW_RENDER_DONE);
        return;
      }

      // ── Partial rebuild: only repeat counts changed (+ Add another / × Remove)
      // Rebuild only the rows whose count changed — no lform.innerHTML = '',
      // no scroll save/restore, no flash.
      _rc.previewMode  = this._previewMode;
      _rc.translations = this._rawFhir?.translations ?? {};
      _rc.instancePath = [];

      const focus = focusSnapshot(lform);
      for (const r of repNodes) {
        const curLen  = curCounts.get(r.node.id);
        const prevLen = this._lastRepCounts?.get(r.node.id) ?? 1;
        const curSz   = curDataSz.get(r.node.id);
        const prevSz  = this._lastRepDataSz?.get(r.node.id) ?? `0.${hashOf('')}`;
        if (curLen === prevLen && curSz === prevSz) continue;      // unchanged
        if (r.disabled) continue;                                  // its child rows stand beside it and would be added again

        const oldRow = r.node._previewEl;
        if (!oldRow || !document.contains(oldRow)) continue;      // safety guard

        // a locked repeating question has its sub-items beside the row, one block per answer
        while (oldRow.nextElementSibling?.dataset.entryOf === r.node.id) oldRow.nextElementSibling.remove();

        // Repeating groups render their instances (rg-instances / gtable table) as a
        // SIBLING of the header row in the parent container — not inside the header.
        // Capture this sibling BEFORE the replace so we can remove it afterward,
        // otherwise the old instances div remains in the DOM alongside the new one.
        const oldSibling = oldRow.nextElementSibling;

        const newFrag = document.createDocumentFragment();
        _rc.cellMode = r.node.type === 'item' && !!oldRow.parentElement?.classList.contains('gtable-td');
        BaseNode.dispatch(r, newFrag, _rc);
        _rc.cellMode = false;
        oldRow.replaceWith(newFrag);                               // surgical swap

        // Remove orphaned old instances / gtable sibling left behind by replaceWith.
        if (oldSibling && (
          oldSibling.dataset.rgGroup  === r.node.id ||
          oldSibling.dataset.gtableId === r.node.id
        )) {
          oldSibling.remove();
        }
      }

      this._lastVisibleSig = visibleSig;
      this._lastRepCounts  = curCounts;
      this._lastRepDataSz  = curDataSz;
      if (!lform.contains(document.activeElement)) restoreFocus(lform, focus); // its row was rebuilt
      // Refresh icons across all visible items (a repeat add may change required state)
      this._refreshItemMarks(results);
      this._refreshStatus(visible, ctx, statusBadge);
      search.refresh();
      this._updateJsonView();
      progress.hide();
      this._bus.dispatch(AppEvents.PREVIEW_RENDER_DONE);
      return;
    }

    // ── Full rebuild: visible set changed ─────────────────────────────────────
    this._lastVisibleSig = visibleSig;
    this._lastRepCounts  = curCounts;
    this._lastRepDataSz  = curDataSz;

    const scrollPanel = lform.closest('.right-panel-body');
    const savedScroll = scrollPanel ? scrollPanel.scrollTop : 0;

    const focus = focusSnapshot(lform);

    lform.innerHTML = '';

    const groupIconMap = new Map();
    _rc.ctx = ctx; _rc.resultMap = resultMap; _rc.cEnv = _cEnv;
    _rc.visible = visible; _rc.groupIconMap = groupIconMap;
    _rc.previewMode = this._previewMode;
    _rc.translations = this._rawFhir?.translations ?? {};
    _rc.instancePath = [];

    const frag = document.createDocumentFragment();
    for (const node of this._tree) {
      const res = resultMap.get(node.id);
      if (res) BaseNode.dispatch(res, frag, _rc);
    }
    lform.appendChild(frag);

    if (scrollPanel && savedScroll) scrollPanel.scrollTop = savedScroll;

    restoreFocus(lform, focus);

    this._refreshStatus(visible, ctx, statusBadge);
    search.refresh();
    this._updateJsonView();
    // Rebuild language menu in case translations changed (e.g. after translate modal apply)
    languageMenu.rebuild(this._rawFhir?.translations);
    progress.hide();
    this._bus.dispatch(AppEvents.PREVIEW_RENDER_DONE);
  }

  // The session config wins; only the app's own session falls back to the Settings server (a widget never inherits it).
  _fhirBase() {
    const fromConfig = this._session.config?.fhirBaseUrl;
    if (fromConfig) return fromConfig;
    return this._session === defaultSession ? serverConfig.get(CONFIG_KEYS.FHIR_BASE) : '';
  }

  // A widget host can pass its own token (config.getAuthToken); null means "use the default OAuth resolution". Never cached, so widgets on one page do not share a token.
  async _resolveAuthHeader() {
    if (this._session === defaultSession) return null;
    const getAuthToken = this._session.config?.getAuthToken;
    if (typeof getAuthToken !== 'function') return null;
    const token = await getAuthToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  /** Call $populate on the configured FHIR server and load the resulting answers. */
  async _populate(patientRef) {
    const progress = this._progress;
    const fhirBase = this._fhirBase();
    if (!fhirBase) { this._notify.error('FHIR Base Server not configured.'); return; }

    // Called first (before any other await) so a login popup, if needed,
    // still counts as triggered by the original button click. OAuth is an
    // app-global concern (config + token storage keyed only by FHIR_BASE/
    // SDC_SERVER, backed by the app's own Settings) — a widget session (which
    // may be one of several on the page, each with its own fhirBaseUrl) must
    // never engage it, or instances would read/overwrite each other's tokens.
    if (this._session === defaultSession) {
      const serverKey = serverConfig.get(CONFIG_KEYS.SDC_SERVER) ? 'SDC_SERVER' : 'FHIR_BASE';
      try {
        await ensureLoggedIn(serverKey);
        startScheduler(serverKey);
      } catch (err) {
        if (err.message !== 'login-cancelled') this._notify.error(`Login failed: ${err.message}`);
        return;
      }
    }

    progress.show('Populating from server\u2026');
    try {
      const questJson = buildFHIRObject(this._session.questDoc);
      const authHeader = await this._resolveAuthHeader();
      const qr = await populateFromServer(fhirBase, questJson, patientRef, { authHeader });
      const values = this._answerStore.toValueMap();
      const { loaded, codings, replaced, leftOut } = importQRAnswers(qr, values, this._tree);
      if (loaded) {
        this._answerStore.replaceAll(values, mergeCodings(this._answerStore.codings, codings));
        this._bus.dispatch(AppEvents.REINIT_FORM);
      }
      this._notify.info(populateSummary(loaded, 'from the server', replaced, leftOut));
    } catch (err) {
      this._notify.error(err.message);
    } finally {
      progress.hide();
    }
  }

  /**
   * Run the questionnaire's sourceStructureMap against a resource fetched from
   * the FHIR server (e.g. Patient), producing a QuestionnaireResponse to
   * pre-fill answers — the StructureMap-based alternative to $populate.
   */
  async _structureMapPopulate(patientRef) {
    const progress = this._progress;
    const fhirBase = this._fhirBase();
    if (!fhirBase) { this._notify.error('FHIR Base Server not configured.'); return; }

    // Called first (before any other await) so a login popup, if needed,
    // still counts as triggered by the original button click. See _populate's
    // comment: OAuth is app-global (Settings-backed), so a widget session
    // (possibly one of several, each with its own fhirBaseUrl) skips it.
    if (this._session === defaultSession) {
      try {
        await ensureLoggedIn('FHIR_BASE');
        startScheduler('FHIR_BASE');
      } catch (err) {
        if (err.message !== 'login-cancelled') this._notify.error(`Login failed: ${err.message}`);
        return;
      }
    }

    progress.show('Running StructureMap population\u2026');
    try {
      const questJson = buildFHIRObject(this._session.questDoc);
      const authHeader = await this._resolveAuthHeader();
      const sourceResource = await getResourceByReference(patientRef, { fhirBase, authHeader });
      const { qr, warnings } = structureMapPopulate(questJson, sourceResource);
      if (!qr) { this._notify.error(warnings.join(' ') || 'StructureMap produced no output.'); return; }
      const values = this._answerStore.toValueMap();
      const { loaded, codings, replaced, leftOut } = importQRAnswers(qr, values, this._tree);
      if (loaded) {
        this._answerStore.replaceAll(values, mergeCodings(this._answerStore.codings, codings));
        this._bus.dispatch(AppEvents.REINIT_FORM);
      }
      this._notify.info(populateSummary(loaded, 'via StructureMap', replaced, leftOut));
    } catch (err) {
      this._notify.error(err.message);
    } finally {
      progress.hide();
    }
  }

  _updateJsonView() {
    if (this._previewMode !== 'json') return;
    if (!this._els.fhirJsonView) return;
    const q = buildFHIRObject(this._session.questDoc);
    this._els.fhirJsonView.innerHTML = highlightJson(JSON.stringify(q, null, 2));
    this._chrome.search.refresh();
  }
}
