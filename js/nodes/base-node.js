// ── BaseNode ──────────────────────────────────────────────────────────────────
// Common properties shared by every node (group and all item types).
// Subclasses must set `this.type` and optionally `this.itemType`.
import { nextId } from '../id.js';
import * as explainModal from '../ui/modals/explain-modal.js';
import { uiStr } from '../preview/render-ctx.js';
import { AppEvents, EventState } from '../events.js';
import { defaultBus } from '../core/events/bus.js';
import { sanitizeHtml } from '../core/html-sanitizer.js';
import { renderMarkdownInline } from '../core/markdown.js';
import { compareValue, visibilityExpression } from '../eval.js';
import { isDescendant, isUnsafeKey } from '../utils.js';
import { parseRenderStyle } from '../fhir/render-style.js';
import { describeExpression } from '../fhir/expr-builder/describe-expression.js';
import { helpKeyOf } from '../fhir/converters/help-item.js';
// Structured enableWhen breakdown: each condition with expected/actual + pass.
// Shared by the tooltip audit string and the click-to-explain modal.
export function buildEnableWhenRows(enableWhen, enableBehavior, getAll) {
  if (!getAll) return null;
  const logic = enableBehavior === 'any' ? 'ANY' : 'ALL';
  const rows = enableWhen.map(ew => {
    const all = getAll(ew.question);
    const actual = all.length === 0 ? '(no answer)' : all.map(v => JSON.stringify(v)).join(', ');
    const expected = ew.operator === 'exists'
      ? (ew.answerBoolean !== false ? 'exists' : 'not exists')
      : JSON.stringify(
          ew.answerBoolean  !== undefined ? ew.answerBoolean  :
          ew.answerString   !== undefined ? ew.answerString   :
          ew.answerInteger  !== undefined ? ew.answerInteger  :
          ew.answerDecimal  !== undefined ? ew.answerDecimal  :
          ew.answerCoding   !== undefined ? (ew.answerCoding.code || ew.answerCoding.display) : '?'
        );
    const ok = all.length === 0 ? compareValue(undefined, ew) : all.some(v => compareValue(v, ew));
    return { ok, text: `[${ew.question}] ${ew.operator} ${expected}  \u2192  actual: ${actual}` };
  });
  return { logic, rows };
}

// Build a multi-line condition audit string for the enableWhen tooltip.
function buildEnableWhenAudit(enableWhen, enableBehavior, getAll) {
  const data = buildEnableWhenRows(enableWhen, enableBehavior, getAll);
  if (!data) return null;
  const lines = data.rows.map(r => `${r.ok ? '\u2713' : '\u2717'} ${r.text}`);
  return `Enable when (${data.logic}):\n` + lines.join('\n');
}

// Shared wrapper factory used by every buildControl() implementation.
export function createWrap() {
  const wrap = document.createElement('span');
  wrap.className = 'ctrl-wrap';
  return wrap;
}

// A descendant item is "relevant" to a container's aggregate pass/fail icon only
// when it carries an enforceable rule (or is a quantity left half-filled); otherwise the
// "ALL/ANY items" badge and the child AND/OR separators are meaningless and suppressed.
export function isRelevantItem(node, rc, path) {
  return rc.hasEnforceableRule(node) || (node.itemType === 'quantity' && !rc.calcFormOk(node, path));
}

// Safe allowlist for node._renderStyle lives in the shared js/fhir/render-style.js parser.
export function applyRenderStyle(el, raw) {
  const style = parseRenderStyle(raw);
  for (const prop of Object.keys(style)) {
    el.style.setProperty(prop, style[prop]);
  }
}

// drawings, formulas, styles and any element not on this list may paint outside their line
const NEEDS_CLIPPING = /<(?!\/|(?:p|b|i|u|s|em|strong|a|br|span|div|ul|ol|li|sub|sup|code|pre|small|mark|del|h[1-6])\b)|style=/i;

export class BaseNode {
  /** Shared collapse state for all nodes with children (group and item). */
  static _collapseMap = new Map();

  constructor(data = {}) {
    this.id                   = data.id   ?? nextId();
    this.title                = data.title ?? '';
    this.enableWhen           = data.enableWhen           ?? [];
    this.enableBehavior       = data.enableBehavior       ?? 'all';
    this.enableWhenExpression = data.enableWhenExpression ?? '';
    this.mandatory            = data.mandatory            ?? false;
    this._previewCollapsed    = false;
    if (typeof document !== 'undefined') {
      this._ac = new AbortController();
      // COPY_TO_NODES is a builder-only (app) event — always on the page bus.
      document.addEventListener(AppEvents.COPY_TO_NODES, e => {
        const { ids, patch, nodeType } = e.detail;
        if (!ids.includes(this.id)) return;
        if (nodeType && this.type !== nodeType) return; // type mismatch — skip
        this.applyPatch(patch);
      }, { signal: this._ac.signal });
    }
  }

  // Preview-scoped listeners live on the render session bus (not `document`) so
  // embedded widgets on their own bus stay isolated. Wired lazily on first render
  // via renderPreview(); idempotent.
  _ensureBusListeners(rc) {
    if (this._busWired || !this._ac) return;
    this._busWired = true;
    const bus = rc?.bus || defaultBus;
    this._bus = bus; // used by render-path dispatchers (e.g. collapse toggle)
    bus.on(AppEvents.REFRESH_CALC_BADGES, () => { this._refreshCalcBadge?.(); this._syncExprError(rc, true); }, { signal: this._ac.signal });
    bus.on(AppEvents.BUILDER_NAVIGATE, e => {
      if (!this._previewCollapsed) return;
      if (!isDescendant(e.detail.id, this)) return;
      this._previewCollapsed = false;
    }, { signal: this._ac.signal });
    bus.on(AppEvents.COLLAPSE_ALL_PREVIEW, () => { this._previewCollapsed = true;  }, { signal: this._ac.signal });
    bus.on(AppEvents.EXPAND_ALL_PREVIEW,   () => { this._previewCollapsed = false; }, { signal: this._ac.signal });
    this._initPreviewNavListener(bus);
  }

  /** Abort all document listeners owned by this node. */
  destroy() { this._ac?.abort(); this._navAbort?.abort(); this._cardAc?.abort(); this._staleAcs?.forEach(ac => ac.abort()); }

  // Only the language of a copied expression travels: the target keeps its own name, description and reference.
  _setExpressionLanguage({ of, language }) {
    const meta = this.enableWhenExpressionMeta;
    const same = !!of && meta?.of === of;
    if (language) this.enableWhenExpressionMeta = { ...(same ? meta : { name: meta?.name }), of, language };
    else if (same && meta.language) this.enableWhenExpressionMeta = { ...meta, language: undefined };
  }

  /**
   * Apply a patch object to this node.
   * null value = delete the key from node; any other value = assign to node.
   */
  applyPatch(patch) {
    if (patch._helpText === null && this._helpText) this._dropHelpTranslations();
    for (const [key, val] of Object.entries(patch)) {
      if (isUnsafeKey(key)) continue;
      if (key === '_expressionLanguage') this._setExpressionLanguage(val);
      else if (val === null) delete this[key];
      else this[key] = val;
    }
  }

  // ── Builder service injection ─────────────────────────────────────────────
  // Nodes must not import application state or services directly.
  // confirmDelete  → dispatch NODE_DELETE_REQUESTED → BuilderPanel handles it
  // triggerCalcRecalc → dispatch AppEvents.CALC_RECALC_REQUESTED
  // formatSeg     → import numberingService from js/builder/numbering-service.js
  // copyNode/paste → dispatch NODE_COPY/PASTE_*_REQUESTED → CopyPaste handles it
  // sanitising / markdown → js/core/html-sanitizer.js, js/core/markdown.js
  // leftPanelBody → document.querySelector('.left-panel-body') (stable DOM element)

  /** True when CopyPaste has something in the clipboard. Updated via CLIPBOARD_CHANGED event. */
  static _hasClipboard = false;

  // Subscribe once at module load: track clipboard state reactively.
  // Used by buildBuilder() to set initial visibility of paste buttons.
  static {
    if (typeof document !== 'undefined') {
      document.addEventListener(AppEvents.CLIPBOARD_CHANGED, e => {
        BaseNode._hasClipboard = e.detail.hasClip;
      });
    }
  }

  /** Dispatch a preview:response-changed event so PreviewForm re-renders.
   *  @param {import('../core/events/bus.js').EventBus} [bus] session bus (falls back to page bus) */
  static notifyChanged(bus) {
    (bus || defaultBus).dispatch(AppEvents.RESPONSE_CHANGED);
  }

  // ── Static dispatcher ────────────────────────────────────────────────────
  // Every node has its correct class prototype throughout its lifecycle:
  //   - fhirItemToNode uses createItemNode/createGroupNode (correct class)
  //   - answer-type-modal.js calls Object.setPrototypeOf on type-change
  // So node.renderPreview() always dispatches to the right implementation.
  static dispatch(res, container, rc) {
    if (!res) return;
    res.node.renderPreview(res, container, rc);
  }

  // ── Preview rendering entry point ─────────────────────────────────────────
  // Called by BaseNode.dispatch(). rc = _rc from render-ctx.js.
  renderPreview(res, container, rc) {
    this._ensureBusListeners(rc);
    if (!res.visible && !res.showDimmed) return;
    const isPatient = rc.previewMode === 'patient';
    if (res.hidden && (isPatient || !rc.viewPrefs.showHiddenItems)) return;

    // Cell mode: item is inside a gtable cell — skip the full row pipeline,
    // render a minimal wrapper with just the control (no label/badges/navBtn).
    // Groups always use the normal path so they can decide their own layout.
    if (rc.cellMode && this.type === 'item') {
      if (!res.visible) return; // dimmed items are invisible in table cells
      const row = this._makePreviewRow('lform-item gtable-cell-item');
      res._iconEl = null;
      this._buildRowContent(row, res, rc);
      container.appendChild(row);
      return;
    }

    // questionnaire-usageMode: filter items based on preview mode
    if (this._usageMode) {
      const m = this._usageMode;
      const hiddenInPatient = m === 'display' || m === 'display-non-empty';
      if (isPatient && hiddenInPatient) return;           // patient view: hide display-only items
      if (!isPatient && hiddenInPatient) res._usageModeHidden = true;  // builder: mark for hidden styling
    }

    if (!res.visible && res.showDimmed) {
      if (!isPatient) this._renderDimmed(res, container, rc);
      return;
    }
    if (res.disabled)                   { this._renderDisabled(res, container, rc); return; }

    const row   = this._createBaseRow(res, rc);
    this._buildRowContent(row, res, rc);
    const target = this._appendRow(row, res, container);
    this._syncExprError(rc);
    this._renderChildren(res, target, rc);
  }

  // A calculated/initial expression that failed is shown on its field instead of being swallowed.
  // First render marks the row just built; a refresh re-syncs every rendered copy (repeating rows).
  _syncExprError(rc, allRows = false) {
    const msg = rc?.lastCtx?.exprErrors?.get(this.id);
    if (!msg && !this._exprMarked) return;
    const rows = allRows
      ? (rc.root || document).querySelectorAll(`[data-preview-id="${this.id.replace(/["\\]/g, '\\$&')}"]`)
      : [this._previewEl].filter(Boolean);
    for (const row of rows) {
      let mark = row.querySelector(':scope > .expr-error');
      const plain = !['lform-waiting', 'lform-disabled', 'gtable-cell-item'].some(c => row.classList.contains(c)); // dimmed, disabled and cell rows stay silent
      if (!msg || !plain) { mark?.remove(); row.classList.remove('lform-item--expr-error'); continue; }
      if (!mark) {
        mark = document.createElement('div');
        mark.className = 'expr-error';
        mark.dataset.testid = 'expr-error';
        mark.setAttribute('role', 'alert');
        row.appendChild(mark);
      }
      row.classList.add('lform-item--expr-error');
      const text = '\u26A0 Expression failed: ' + msg;
      if (mark.textContent !== text) mark.textContent = text; // rewriting identical text would re-announce the alert
    }
    this._exprMarked = !!msg;
  }

  // ── Dimmed state (enableWhen condition not yet met) ───────────────────────
  // Only reached in the builder/design preview (patient view removes disabled
  // items earlier). Every disabled item is shown dimmed here regardless of
  // disabledDisplay — the author always sees the full form. The hidden/protected
  // distinction only takes effect in patient view.
  _renderDimmed(res, container, rc) {
    const row = this._makePreviewRow('lform-item lform-waiting' + (rc.showNavBtn ? ' preview-row--pointer' : ''));
    if (rc.showNavBtn) {
      row.dataset.tipTitle = 'Click to navigate to builder node';
      row.addEventListener('click', () => rc.bus.dispatch(AppEvents.BUILDER_NAVIGATE_TO, { nodeId: this.id }));
    }
    const ph = document.createElement('span');
    ph.className = 'preview-icon-ph';
    row.appendChild(ph);
    const label = document.createElement('span');
    label.className = 'preview-label--dim';
    label.textContent = (this.type === 'group' ? 'Group: ' : 'Item: ') + this.title;
    row.appendChild(label);
    const hint = document.createElement('span');
    hint.className = 'preview-condition-hint preview-condition-waiting';
    hint.dataset.testid = 'preview-condition-hint';
    const dimText = this._ruleText(rc) || 'condition not met';
    hint.textContent = '\uD83D\uDD12 ' + dimText;
    const expression = visibilityExpression(this);
    if (this.enableWhen.length && expression) {
      this._bothHint(hint, rc, 'Not met. ');
    } else if (expression) {
      hint.dataset.tipTitle = 'Visibility condition';
      hint.dataset.tipBody  = 'Not met. FHIRPath: ' + this.enableWhenExpression + (rc.showExplain ? '\n\nClick to explain.' : '');
      hint.dataset.tipFhir  = 'Questionnaire.item.extension[sdc-questionnaire-enableWhenExpression].valueExpression';
      hint.dataset.tipSpec  = 'SDC';
      if (rc.showExplain) {
        hint.classList.add('preview-condition-hint--explain');
        const expr = this.enableWhenExpression;
        const path = rc.instancePath;
        BaseNode.asButton(hint, () => this._explain(expr, rc, path));
      }
    } else {
      const audit = buildEnableWhenAudit(this.enableWhen, this.enableBehavior, rc.getAll);
      hint.dataset.tipTitle = 'Visibility condition';
      hint.dataset.tipBody  = audit
        ? audit + '\n\n' + 'This label is auto-generated from the enableWhen condition. To change it \u2014 edit the Show When panel in the builder.'
        : 'Not yet met: ' + dimText + '\n\nThis label is auto-generated from the enableWhen condition. To change it \u2014 edit the Show When panel in the builder.';
      hint.dataset.tipFhir  = 'Questionnaire.item.enableWhen[]';
      hint.dataset.tipSpec  = 'R4';
      this._attachEnableWhenAudit(hint, rc);
    }
    row.appendChild(hint);
    container.appendChild(row);
    this._renderDimmedChildren(res, container, rc);
  }

  // Make a standard-enableWhen condition hint clickable → open a modal explaining
  // why the item is hidden (each condition, expected vs actual). Useful in the
  // embedded widget where there is no builder Show When panel to inspect.
  _attachEnableWhenAudit(hint, rc) {
    if (!rc.showExplain || !this.enableWhen?.length) return;
    hint.classList.add('preview-condition-hint--explain');
    const path = rc.instancePath ? [...rc.instancePath] : []; // the click runs after render, when the path is back at the root
    hint.addEventListener('click', e => {
      e.stopPropagation();
      const saved = rc.instancePath;
      rc.instancePath = path;
      let data;
      try { data = buildEnableWhenRows(this.enableWhen, this.enableBehavior, rc.getAll); } finally { rc.instancePath = saved; }
      if (data) explainModal.showAudit('Visibility condition', data);
    });
  }

  // Override in GroupNode to render children even when dimmed (keeps counts in sync).
  _renderDimmedChildren(_res, _container, _rc) { /* no-op */ }

  // ── Disabled state (group conditionRule not met → N/A) ───────────────────
  _renderDisabled(res, container, rc) {
    if (rc.previewMode === 'patient') return;
    const row = this._makePreviewRow('lform-item lform-disabled' + (rc.showNavBtn ? ' preview-row--pointer' : ''));
    if (rc.showNavBtn) {
      row.addEventListener('click', () => rc.bus.dispatch(AppEvents.BUILDER_NAVIGATE_TO, { nodeId: this.id }));
    }
    const naIcon = document.createElement('span');
    naIcon.className = 'icon-na';
    row.appendChild(naIcon);
    const label = document.createElement('span');
    if (this.type === 'group') label.className = 'group-label';
    label.textContent = (this.type === 'group' ? 'Group: ' : 'Item: ') + this.title;
    row.appendChild(label);
    container.appendChild(row);
    this._renderDisabledChildren(res, container, rc);
  }

  // Override in GroupNode.
  _renderDisabledChildren(_res, _container, _rc) { /* no-op */ }

  // ── Base row: nav btn + icon/ph + linkId + hidden badge + prefix ──────────
  _createBaseRow(res, rc) {
    const isPatient = rc.previewMode === 'patient';
    const row = this._makePreviewRow('lform-item');
    if (res.hiddenRoot || res._usageModeHidden) row.classList.add('lform-item--hidden');

    if (!isPatient && rc.showNavBtn) {
      const navBtn = document.createElement('span');
      navBtn.className = 'preview-nav-btn';
      navBtn.dataset.testid = 'preview-nav-btn';
      navBtn.textContent = '\u2197';
      navBtn.dataset.tipTitle = 'Go to builder node';
      navBtn.dataset.tipBody  = 'Scroll and highlight the corresponding node in the builder panel.';
      navBtn.setAttribute('role', 'button');
      navBtn.setAttribute('tabindex', '0');
      navBtn.setAttribute('aria-label', 'Go to builder node');
      const goToBuilder = e => { e.stopPropagation(); rc.bus.dispatch(AppEvents.BUILDER_NAVIGATE_TO, { nodeId: this.id }); };
      navBtn.addEventListener('click', goToBuilder);
      navBtn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goToBuilder(e); } });
      row.appendChild(navBtn);
    }

    const { hasCondition, displayOk } = this._evalCondition(res, rc);
    let iconEl = null;
    if (!isPatient) {
      if (hasCondition && !res.hidden) {
        iconEl = document.createElement('span');
        iconEl.className   = displayOk ? 'icon-ok' : 'icon-fail';
        iconEl.textContent = displayOk ? '\u2713' : '\u2717';
        row.appendChild(iconEl);
      } else {
        const ph = document.createElement('span');
        ph.className = 'preview-icon-ph';
        row.appendChild(ph);
      }
    }
    res._iconEl = iconEl;
    this._iconEl = iconEl;

    if (rc.viewPrefs.showLinkId && !isPatient) row.appendChild(this._buildLinkIdTag(rc));

    if (res.hiddenRoot && !isPatient) {
      const b = document.createElement('span');
      b.className = 'preview-hidden-badge';
      b.textContent = 'HIDDEN';
      b.dataset.tipTitle = 'questionnaire-hidden';
      b.dataset.tipBody  = 'This item is permanently hidden from patients. It still participates in calculatedExpression logic. Controls are disabled in preview.';
      b.dataset.tipFhir  = 'Questionnaire.item.extension[questionnaire-hidden].valueBoolean';
      b.dataset.tipSpec  = 'SDC';
      row.appendChild(b);
    }

    if (this._usageMode && !isPatient) {
      const um = document.createElement('span');
      um.className = 'preview-hidden-badge';
      um.textContent = this._usageMode;
      um.dataset.tipTitle = 'questionnaire-usageMode';
      um.dataset.tipBody  = `Usage mode: "${this._usageMode}". Controls when this item is shown:\n\u2022 capture \u2014 only during data entry\n\u2022 display \u2014 only when displaying completed data\n\u2022 display-non-empty \u2014 display only if answered\n\u2022 capture-display \u2014 both modes\n\u2022 capture-display-non-empty \u2014 capture always, display only if answered`;
      um.dataset.tipFhir  = 'item.extension[questionnaire-usageMode].valueCode';
      um.dataset.tipSpec  = 'R4';
      row.appendChild(um);
    }

    if (this._shortText && !isPatient) {
      const st = document.createElement('span');
      st.className = 'preview-short-text-badge';
      st.textContent = this._shortText;
      st.dataset.tipTitle = 'sdc-questionnaire-shortText';
      st.dataset.tipBody  = `Short Text: "${this._shortText}" — abbreviated label used in summary views.`;
      st.dataset.tipFhir  = 'item.extension[sdc-questionnaire-shortText].valueString';
      st.dataset.tipSpec  = 'SDC';
      row.appendChild(st);
    }

    if (this._signatureRequired?.length) {
      const labels = this._signatureRequired.map(s => s.display || s.code).join(', ');
      const sb = document.createElement('span');
      sb.className = 'preview-meta-badge preview-meta-badge--sig';
      sb.textContent = '\uD83D\uDD0F ' + labels;
      sb.dataset.tipTitle = 'Signature required';
      sb.dataset.tipBody  = 'A digital signature is required for this item.\nType(s): ' + labels;
      sb.dataset.tipFhir  = 'item.extension[questionnaire-signatureRequired].valueCodeableConcept';
      sb.dataset.tipSpec  = 'R4';
      row.appendChild(sb);
    }

    if (this._isSubject && !isPatient) {
      const sub = document.createElement('span');
      sub.className = 'preview-meta-badge preview-meta-badge--subject';
      sub.dataset.testid = 'preview-subject-badge';
      sub.textContent = 'SUBJECT';
      sub.dataset.tipTitle = 'sdc-questionnaire-isSubject';
      sub.dataset.tipBody  = 'This item\u2019s answer identifies the subject of the QuestionnaireResponse (QuestionnaireResponse.subject). Used by SDC servers when generating the response \u2014 has no effect on the patient-facing control.';
      sub.dataset.tipFhir  = 'item.extension[sdc-questionnaire-isSubject].valueBoolean';
      sub.dataset.tipSpec  = 'SDC';
      row.appendChild(sub);
    }

    if (this._prefix && rc.viewPrefs.showPrefix) {
      const pfx = document.createElement('span');
      pfx.className = 'preview-prefix';
      if (this.type === 'group') pfx.classList.add('preview-prefix--group');
      pfx.textContent = this._prefix;
      pfx.dataset.tipTitle = 'Item prefix';
      pfx.dataset.tipBody  = 'Prefix label assigned to this item (item.prefix).';
      pfx.dataset.tipFhir  = 'Questionnaire.item.prefix';
      pfx.dataset.tipSpec  = 'R4';
      row.appendChild(pfx);
    }

    return row;
  }

  // Compute hasCondition / displayOk for the icon. Overridden in GroupNode and ItemNode.
  _evalCondition(_res, _rc) { return { hasCondition: false, displayOk: true }; }

  // True when this container's own children govern its aggregate pass/fail — i.e.
  // it has no calculatedExpression of its own AND has ≥1 enforceable descendant.
  // When false, the AND/OR "ALL/ANY items" badge and the child AND/OR separators
  // carry no meaning and are suppressed.
  _hasChildLogic(rc) {
    if (this._calculatedExpr) return false;
    return rc.visible.some(r =>
      r.node.type === 'item' && !r.disabled && !r.hidden &&
      isDescendant(r.node.id, this) && isRelevantItem(r.node, rc, r.path));
  }

  // Build linkId tag (same structure for all node types).
  _buildLinkIdTag(_rc) {
    const it = this.itemType;
    const valExample = it === 'checkbox' ? 'true / false'
      : it === 'integer'  ? '42 (valueInteger)'
      : it === 'decimal'  ? '3.14 (valueDecimal)'
      : it === 'number'   ? '42'
      : it === 'date'     ? '"2024-01-15"'
      : (it === 'select' || it === 'radio' || it === 'open-choice') ? '"option-code"'
      : it === 'quantity' ? '{ value: 70, unit: "kg" }'
      : '"text value"';
    const tag = document.createElement('span');
    tag.className = 'preview-linkid';
    tag.dataset.testid = 'preview-linkid';
    tag.textContent = this.id;
    tag.dataset.tipTitle = 'linkId: ' + this.id;
    tag.dataset.tipBody  =
      'In visibility rules:  values[\'' + this.id + '\']\n' +
      'Expected value:  ' + valExample +
      (it ? '\nItem type:  ' + it : '') +
      '\nClick to copy linkId to clipboard.';
    tag.dataset.tipFhir = 'Questionnaire.item.linkId';
    tag.dataset.tipSpec  = 'R4';
    tag.addEventListener('click', e => {
      e.stopPropagation();
      navigator.clipboard.writeText(this.id).catch(() => {});
      tag.textContent = '\u2713 copied';
      setTimeout(() => { tag.textContent = this.id; }, 1200);
    });
    return tag;
  }

  // A badge or hint that opens an explanation works as a button, from the keyboard too.
  static asButton(el, run) {
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.addEventListener('click', e => { e.stopPropagation(); run(); });
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); run(); } });
  }

  // Explain `expr` as evaluated at repeat entry `path` (the response and %resource of that entry).
  _explain(expr, rc, path) {
    const { fp } = rc.lastCtx;
    if (!fp) return;
    const qr = rc.qrAt(path);
    explainModal.show(expr, fp, qr, { ...rc.ctx.envVars, resource: qr }); // the variables of the same render as the response
  }

  /** The message of one of this node's constraints in the language shown (its translation, else the message as written). */
  constraintMessage(c, rc) {
    const msgs = rc?.activeLanguage ? rc.translations?.[rc.activeLanguage]?.msgs : null;
    const key = this.id + '__' + c.key;
    return (msgs && Object.hasOwn(msgs, key) && msgs[key]) || c.human; // a blank translation is no translation
  }

  // HTML of a loaded file; anything but plain text formatting is clipped to the label, so it cannot paint over the page
  _setRich(el, html) {
    el.innerHTML = html;
    el.classList?.toggle('rich-clipped', NEEDS_CLIPPING.test(html));
  }

  // Apply XHTML / markdown / plain text to label element.
  // Priority: rendering-xhtml > rendering-markdown > translation > plain text.
  _applyLabelContent(el, rc) {
    const lang = rc?.activeLanguage;
    // Translation stores are plain objects keyed by linkId; never read inherited members
    const own = store => (store && Object.hasOwn(store, this.id) ? store[this.id] : undefined);
    const tr = lang && rc?.translations?.[lang];
    // 1. Translated XHTML (per-language rich text)
    if (own(tr?.xhtml) != null) {
      this._setRich(el, sanitizeHtml(tr.xhtml[this.id]) ?? '');
      return;
    }
    // 2. Translated Markdown (per-language)
    if (own(tr?.markdown) != null) {
      const md = tr.markdown[this.id];
      const html = renderMarkdownInline(md);
      if (html != null) this._setRich(el, html);
      else el.textContent = md;
      return;
    }
    // 3. Translated plain text
    if (own(tr?.items) != null) {
      el.textContent = tr.items[this.id];
      return;
    }
    // 3. Original rendering-xhtml / rendering-markdown / plain title
    const xhtml = this._renderXhtml ? sanitizeHtml(this._renderXhtml) : null;
    const md = xhtml == null && this._renderMarkdown ? renderMarkdownInline(this._renderMarkdown) : null;
    if (xhtml != null) this._setRich(el, xhtml);
    else if (md != null) this._setRich(el, md);
    else el.textContent = this.title;
  }

  get helpKey() { return helpKeyOf(this); }

  /** The help text in the language shown (its translation, else as written). */
  helpText(rc) {
    const items = rc?.activeLanguage ? rc.translations?.[rc.activeLanguage]?.items : null;
    return (items && Object.hasOwn(items, this.helpKey) && items[this.helpKey]) || this._helpText;
  }

  // the translations of a removed help text go with it, else a new text would show them
  _dropHelpTranslations() {
    const questDoc = EventState.get(AppEvents.APP_CONTEXT_READY)?.questDoc;
    const key = this.helpKey;
    const isTaken = nodes => !!nodes?.some(n => n.id === key || (n !== this && n._helpText && n.helpKey === key) || isTaken(n.children));
    if (isTaken(questDoc?.tree)) return; // an item or another help text holds that linkId: the translations are its own
    for (const store of Object.values(questDoc?.translations || {})) delete store.items?.[key];
  }

  _buildAttachedHelp(rc) {
    return this._buildHelpToggle(c => { c.textContent = this.helpText(rc); }, { spaced: true });
  }

  // Build the label element. Overridden in GroupNode, ItemNode, DisplayNode.
  // rc is optional — passed during preview render for translation lookup.
  // item-label marks this as the row's label span for CSS, independent of DOM position.
  _buildLabel(_res, rc) {
    const el = document.createElement('span');
    el.className = 'item-label';
    this._applyLabelContent(el, rc);
    return el;
  }

  // Build support-link icons/buttons. Same logic for all node types.
  _buildSupportLinks(row, rc) {
    if (!this._supportLinks || !this._supportLinks.length) return;
    const validLinks = this._supportLinks.filter(u => u && u.trim());
    const isPatient = rc.previewMode === 'patient';
    for (const url of validLinks) {
      // Block javascript: and other dangerous URI schemes — only allow http(s) and mailto
      if (!/^https?:|^mailto:/i.test(url.trim())) continue;
      if (isPatient) {
        const btn = document.createElement('a');
        btn.className = 'support-link-patient-btn';
        btn.dataset.testid = 'support-link-patient-btn';
        btn.href = url; btn.target = '_blank'; btn.rel = 'noopener noreferrer';
        btn.textContent = uiStr('more_info', rc);
        row.appendChild(btn);
      } else {
        const icon = document.createElement('a');
        icon.className = 'support-link-icon';
        icon.dataset.testid = 'support-link-icon';
        icon.href = url; icon.target = '_blank'; icon.rel = 'noopener noreferrer';
        icon.textContent = '\uD83D\uDD17';
        icon.dataset.tipTitle = 'Support link';
        icon.dataset.tipBody  = url;
        icon.dataset.tipFhir  = 'Questionnaire.item.extension[questionnaire-supportLink]';
        icon.dataset.tipSpec  = 'R4';
        icon.addEventListener('click', e => e.stopPropagation());
        row.appendChild(icon);
      }
    }
  }

  // The Show When rule in words: the text made from enableWhen and the expression put in plain words (else as written).
  _ruleText(rc) {
    const expr = visibilityExpression(this);
    if (!expr) return this._enableWhenText || '';
    const words = describeExpression(expr, rc.lastCtx?.fp, rc.lastCtx?.titles) ?? expr;
    return this.enableWhen.length ? BaseNode.bothText(this._enableWhenText, words) : words;
  }

  // Rules and expression as one sentence; the brackets keep an "or" on either side from reading wrong.
  static bothText(rules, expression) { return `(${rules || 'its enableWhen rules'}) and (${expression})`; }

  // Hint of an item with rules and an expression: the click explains the rules while they fail, else the expression.
  _bothHint(hint, rc, lead) {
    hint.dataset.tipTitle = 'Visibility condition';
    hint.dataset.tipBody  = `${lead}Shown only when both hold; an expression that fails to run is ignored.\nenableWhen: ${this._enableWhenText || 'its enableWhen rules'}\nFHIRPath: ${this.enableWhenExpression}${rc.showExplain ? '\n\nClick to explain.' : ''}`;
    hint.dataset.tipFhir  = 'Questionnaire.item.enableWhen[] + extension[sdc-questionnaire-enableWhenExpression]';
    hint.dataset.tipSpec  = 'R4 · SDC';
    if (!rc.showExplain) return;
    hint.classList.add('preview-condition-hint--explain');
    const path = rc.instancePath ? [...rc.instancePath] : [];
    BaseNode.asButton(hint, () => {
      const saved = rc.instancePath;
      rc.instancePath = path;
      let data;
      try { data = buildEnableWhenRows(this.enableWhen, this.enableBehavior, rc.getAll); } finally { rc.instancePath = saved; }
      if (data && !(data.logic === 'ANY' ? data.rows.some(r => r.ok) : data.rows.every(r => r.ok))) explainModal.showAudit('Visibility condition', data);
      else this._explain(this.enableWhenExpression, rc, path);
    });
  }

  // Shared visibility-condition hint. Used by both GroupNode and ItemNode.
  _buildVisHint(row, rc) {
    const isPatient = rc.previewMode === 'patient';
    const visText = this._ruleText(rc);
    if (!isPatient && visText) {
      const hint = document.createElement('span');
      hint.className = 'preview-condition-hint';
      hint.dataset.testid = 'preview-condition-hint';
      hint.textContent = '\uD83D\uDC41\uFE0F ' + visText;
      const expression = visibilityExpression(this);
      if (this.enableWhen.length && expression) {
        this._bothHint(hint, rc, '');
      } else if (expression) {
        hint.dataset.tipTitle = 'Visibility condition';
        hint.dataset.tipBody  = 'FHIRPath: ' + this.enableWhenExpression + (rc.showExplain ? '\n\nClick to explain.' : '');
        hint.dataset.tipFhir  = 'Questionnaire.item.extension[sdc-questionnaire-enableWhenExpression].valueExpression';
        hint.dataset.tipSpec  = 'SDC';
        if (rc.showExplain) {
          hint.classList.add('preview-condition-hint--explain');
          const expr = this.enableWhenExpression;
          const path = rc.instancePath;
          BaseNode.asButton(hint, () => this._explain(expr, rc, path));
        }
      } else {
        hint.dataset.tipTitle = 'Visibility condition';
        hint.dataset.tipBody  = 'This item is shown only when: ' + visText + '\n\nThis label is auto-generated from the enableWhen condition. To change it \u2014 edit the Show When panel in the builder.';
        hint.dataset.tipFhir  = 'Questionnaire.item.enableWhen[]';
        hint.dataset.tipSpec  = 'R4';
        this._attachEnableWhenAudit(hint, rc);
      }
      row.appendChild(hint);
    }
  }

  // Add label + support links + vis hint. Override in subclasses to add more.
  _buildRowContent(row, res, rc) {
    const label = this._buildLabel(res, rc);
    if (this._renderStyle) applyRenderStyle(label, this._renderStyle);
    const body = document.createElement('div');
    body.className = 'item-body';
    body.appendChild(label);
    if (this._helpText) body.appendChild(this._buildAttachedHelp(rc));
    this._buildSupportLinks(body, rc);
    this._buildVisHint(body, rc);
    row.appendChild(body);
    row._itemBody = body; // stash for subclass badge insertion
  }

  // ── Shared "? Help" toggle + floating popup (questionnaire-itemControl=help) ──
  // Used by DisplayNode's own standalone row (renderContent = its own title, via
  // _applyLabelContent) and by _helpText attached directly to a question/group —
  // collapsed from a nested display+help child on import, see import-item.js.
  // `spaced` adds left margin for the "attached after a label" placement (not
  // wanted when this is the only content in a standalone display item's row).
  _buildHelpToggle(renderContent, { spaced = false } = {}) {
    const wrap = document.createElement('span');
    wrap.className = 'display-help-wrap' + (spaced ? ' display-help-wrap--spaced' : '');
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'display-help-toggle';
    toggle.dataset.testid = 'display-itemcontrol-help-toggle';
    toggle.textContent = '? Help';
    const popup = document.createElement('span');
    popup.className = 'display-help-popup';
    popup.dataset.testid = 'display-itemcontrol-help-content';
    renderContent(popup);

    const position = () => {
      const rect = toggle.getBoundingClientRect();
      const w = popup.offsetWidth || 260;
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - w - 8));
      const h = popup.offsetHeight || 60;
      const above = window.innerHeight - rect.bottom < h + 12;
      popup.style.left = left + 'px';
      popup.style.top  = (above ? rect.top - h - 8 : rect.bottom + 8) + 'px';
    };
    const close = () => {
      popup.classList.remove('display-help-popup--open');
      toggle.classList.remove('display-help-toggle--open');
      document.removeEventListener('click', onDocClick, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
    };
    const onDocClick = e => { if (!popup.contains(e.target) && e.target !== toggle) close(); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    toggle.addEventListener('click', e => {
      e.stopPropagation();
      if (popup.classList.contains('display-help-popup--open')) { close(); return; }
      popup.classList.add('display-help-popup--open');
      toggle.classList.add('display-help-toggle--open');
      requestAnimationFrame(position);
      document.addEventListener('click', onDocClick, true);
      document.addEventListener('keydown', onKey);
      window.addEventListener('scroll', position, true);
      window.addEventListener('resize', position);
    });
    wrap.append(toggle, popup);
    return wrap;
  }

  // Append row to container, handling hidden-group wrapper. Returns actual target element.
  _appendRow(row, res, container) {
    if ((res.hiddenRoot || res._usageModeHidden) && this.type === 'group') {
      const wrap = document.createElement('div');
      wrap.className = 'lform-item--hidden';
      container.appendChild(wrap);
      row.classList.remove('lform-item--hidden');
      wrap.appendChild(row);
      return wrap;
    }
    container.appendChild(row);
    return container;
  }

  // ── Preview collapse toggle (shared by GroupNode and ItemNode-with-children) ─
  // Inserts ▶/▼ as the first child of `row` when this node has children.
  _buildPreviewCollapseToggle(row) {
    if (!this.children?.length) return;
    const collapsed = this._previewCollapsed;
    const toggle = document.createElement('span');
    toggle.className = 'preview-collapse-toggle';
    toggle.setAttribute('role', 'button');
    toggle.setAttribute('tabindex', '0');
    toggle.setAttribute('aria-label', 'Collapse or expand section');
    toggle.setAttribute('aria-expanded', String(!collapsed));
    if (!collapsed) toggle.classList.add('preview-collapse-toggle--open');
    toggle.dataset.tipTitle = collapsed ? 'Expand section' : 'Collapse section';
    const node = this;
    const doToggle = () => {
      node._previewCollapsed = !node._previewCollapsed;
      const bus = node._bus || defaultBus;
      // CALC_RECALC_REQUESTED clears the signature cache so the next render
      // always does a full rebuild — needed because collapsed state of children
      // inside repeating groups is not tracked in nodesSig.
      bus.dispatch(AppEvents.CALC_RECALC_REQUESTED);
      // Fallback RESPONSE_CHANGED ensures a re-render even if CALC handler misses.
      BaseNode.notifyChanged(node._bus);
    };
    toggle.addEventListener('click', e => { e.stopPropagation(); doToggle(); });
    toggle.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); doToggle(); } });
    // Insert toggle as last child of row; CSS positions it absolutely.
    row.appendChild(toggle);
  }

  // Render children with AND/OR separators, skipping separators adjacent to display/info items.
  // Used by both GroupNode and ItemNode (when it has sub-items).
  _appendChildRows(nested, rc) {
    const logic = this.logicWithParent || 'AND';
    // Only draw AND/OR dividers when the AND/OR combination is meaningful — a
    // group whose value is computed by its own expression, or that has no
    // enforceable child, does not combine its children, so no separators.
    const showSep = this._hasChildLogic(rc);
    let lastVisibleIsInfo = true; // treat start-of-list as "info" so first item gets no separator
    for (const ch of this.children) {
      const childRes = rc.resultMap.get(ch.id);
      if (childRes && childRes.hidden && (rc.previewMode === 'patient' || !rc.viewPrefs.showHiddenItems)) continue;
      if (childRes && (childRes.visible || childRes.showDimmed)) {
        const isInfo = ch.itemType === 'display' || (ch.type === 'group' && !ch.children?.length);
        if (showSep && !isInfo && !lastVisibleIsInfo && childRes.visible) {
          const sep = document.createElement('div');
          sep.className = 'logic-separator logic-separator-' + logic.toLowerCase();
          sep.textContent = logic === 'OR'
            ? uiStr('or_separator',  rc)
            : uiStr('and_separator', rc);
          nested.appendChild(sep);
        }
        BaseNode.dispatch(childRes, nested, rc);
        if (childRes.visible) lastVisibleIsInfo = isInfo;
      }
    }
  }

  // Simple nested children render — no separators, no repeating instances.
  // Used by GroupNode (dimmed/disabled paths) and ItemNode (always).
  _renderNestedChildren(_res, container, rc) {
    if (!this.children?.length) return;
    const nested = document.createElement('div');
    nested.className = 'preview-nested';
    for (const ch of this.children) {
      const childRes = rc.resultMap.get(ch.id);
      if (childRes) BaseNode.dispatch(childRes, nested, rc);
    }
    if (nested.childElementCount > 0) container.appendChild(nested);
  }

  // Render children into target. No-op in base; overridden in GroupNode and ItemNode.
  _renderChildren(_res, _target, _rc) { /* no-op */ }

  // ── DnD ownership ─────────────────────────────────────────────────────────
  /** Whether this node can be dragged. Override to return false to lock. */
  isDraggable() { return true; }

  // ── Collapse button (shared by GroupNode and ItemNode-with-children) ──────
  // `div` is the outer node card element; used to find `.node-body` on toggle.
  _buildCollapseBtn(div) {
    const collapsed = BaseNode._collapseMap.get(this.id) || false;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'node-collapse-btn';
    btn.dataset.testid = 'group-collapse-btn';
    btn.setAttribute('aria-label', 'Collapse or expand');
    btn.setAttribute('aria-expanded', String(!collapsed));
    btn.textContent = collapsed ? '\u25B6' : '\u25BC';
    btn.dataset.tipTitle = collapsed ? 'Expand' : 'Collapse';
    btn.onclick = e => {
      e.stopPropagation();
      const isNowCollapsed = !(BaseNode._collapseMap.get(this.id) || false);
      BaseNode._collapseMap.set(this.id, isNowCollapsed);
      btn.textContent = isNowCollapsed ? '\u25B6' : '\u25BC';
      btn.dataset.tipTitle = isNowCollapsed ? 'Expand' : 'Collapse';
      btn.setAttribute('aria-expanded', String(!isNowCollapsed));
      const body = div.querySelector('.node-body');
      if (body) body.style.display = isNowCollapsed ? 'none' : '';
    };
    return btn;
  }

  // ── Builder event dispatch ─────────────────────────────────────────────────
  // Breaks circular imports: index.js and preview-form.js both import nodes,
  // so nodes cannot import back. Events decouple the call direction.

  /**
   * Wire the BUILDER_NAVIGATE_TO event for this node's root builder element.
   * Call once at the start of buildBuilder(), passing the node div.
   * Uses AbortController so each re-render cleanly replaces the previous listener.
   */
  _initNavListener(el) {
    this._navAbort?.abort();
    this._navAbort = new AbortController();
    document.addEventListener(AppEvents.BUILDER_NAVIGATE_TO, e => {
      if (e.detail?.nodeId !== this.id) return;
      const panel = document.querySelector('.left-panel-body');
      if (panel) {
        const top = el.getBoundingClientRect().top
          - panel.getBoundingClientRect().top
          + panel.scrollTop - 10;
        panel.scrollTo({ top, behavior: 'instant' });
      } else {
        el.scrollIntoView({ behavior: 'instant', block: 'start' });
      }
      el.classList.add('node-flash');
      setTimeout(() => el.classList.remove('node-flash'), 1000);
    }, { signal: this._navAbort.signal });
  }

  /** Asks the builder to re-render the tree */
  _dispatchRerender() {
    document.dispatchEvent(new CustomEvent(AppEvents.BUILDER_RERENDER));
  }

  /** Navigates the right-panel preview to this node */
  _dispatchNavigate() {
    document.dispatchEvent(new CustomEvent(AppEvents.BUILDER_NAVIGATE, { detail: { id: this.id } }));
  }

  // ── Preview row factory & scroll-to listener ───────────────────────────────

  /**
   * Create a preview row div, register it as this._previewEl, and return it.
   * All three render paths (_renderDimmed, _renderDisabled, _createBaseRow) go through
   * here so _previewEl always points to the most-recently rendered element.
   */
  _makePreviewRow(className) {
    const row = document.createElement('div');
    row.className = className;
    row.dataset.previewId = this.id;
    this._previewEl = row;
    if (this._scrollAfterRender) {
      this._scrollAfterRender = false;
      // rAF fires after lform.appendChild(frag) so the element is in the live DOM
      requestAnimationFrame(() => this._scrollIntoView());
    }
    return row;
  }

  _scrollIntoView() {
    if (!this._previewEl || !document.contains(this._previewEl)) return;
    this._previewEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    this._previewEl.classList.add('preview-flash');
    setTimeout(() => this._previewEl?.classList.remove('preview-flash'), 1000);
  }

  /**
   * Wire the PREVIEW_NAVIGATE_TO listener for this node instance.
   * Called once from the constructor (with a DOM guard for test environments).
   * If _previewEl is already in DOM — scroll immediately.
   * Otherwise set _scrollAfterRender so _makePreviewRow scrolls after the next render.
   */
  _initPreviewNavListener(bus) {
    bus.on(AppEvents.PREVIEW_NAVIGATE_TO, e => {
      if (e.detail?.id !== this.id) return;
      if (this._previewEl && document.contains(this._previewEl)) {
        this._scrollIntoView();
      } else {
        this._scrollAfterRender = true;
        // Fallback: element may be in a fragment about to be appended
        requestAnimationFrame(() => {
          if (this._scrollAfterRender && this._previewEl && document.contains(this._previewEl)) {
            this._scrollAfterRender = false;
            this._scrollIntoView();
          }
        });
      }
    }, { signal: this._ac.signal });
  }
}
