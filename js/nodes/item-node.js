import { uiStr } from '../preview/render-ctx.js';
// Abstract base for all question item nodes (type: 'item').
// Concrete subclasses set `this.itemType` and may add type-specific defaults.
// Optional FHIR-imported properties set after construction (all item types):
//   _readOnly, _prefix, _definition, _codes, _hidden, _designNote,
//   _renderXhtml, _renderStyle, _supportLinks, _disabledDisplay,
//   _enableWhenText, _unknownExtensions, _answerValueSet, _rawAnswerOptions,
//   _initialValue, _initialValues, _initialSelected, _helpText
import { BaseNode, applyRenderStyle } from './base-node.js';
import { parseOptions } from '../utils.js';
import { createMedia } from './media-element.js';
import { answerText, isCoded } from '../fhir/open-choice-value.js';
import { sourceOpts, translateOpts, _getColDisplayLabel } from './choice-helpers.js';
import { splitCodes } from '../fhir/checklist-codec.js';
import { addLimitNote } from './limit-note.js';
import { judgedRows } from '../fhir/form-checks.js';
import { isSubEntries, entriesKey } from '../fhir/entries.js';
import { pruneEntryIcons } from './group-icons.js';

export class ItemNode extends BaseNode {
  constructor(data = {}) {
    super(data);
    this.type           = 'item';
    this.repeats         = data.repeats         ?? false;
    this.constraint      = data.constraint      ?? [];
    this.children        = data.children        ?? [];
    this.logicWithParent = data.logicWithParent ?? 'AND';
    // _rawAnswerOptions is the only stored answer-options field. `options`
    // ("code=label,code=label") is accepted here only as construction shorthand.
    if (data._rawAnswerOptions) {
      this._rawAnswerOptions = data._rawAnswerOptions;
    } else if (data.options) {
      this._rawAnswerOptions = parseOptions(data.options).map(({ code, display }) => ({ valueCoding: { code, display } }));
    }
  }

  /** Abort own listeners and recursively destroy children. */
  destroy() {
    super.destroy();
    this.children.forEach(c => c.destroy());
  }

  /** Build the interactive preview control element for this node.
   *  Overridden by every concrete subclass.
   *  @param {object} ctx  — { getValue, setValue, onChange, _reCalc }
   *  @returns {HTMLElement} wrapper span */
  buildControl(_ctx) {
    throw new Error(`buildControl() not implemented on ${this.constructor.name} (itemType: ${this.itemType})`);
  }

  /** Whether this item type supports repeats. Overridden by CheckboxNode and DisplayNode. */
  supportsRepeat() { return true; }

  /**
   * Whether repeats is intrinsic to the control (always true, not user-toggleable).
   * Checklist (multi-select check-box) expresses multiple answers via its own
   * checkboxes, so it is inherently repeats:true. Overridden by ChecklistNode.
   */
  impliesRepeats() { return false; }

  // ── Sub-item children (FHIR R4: non-group items may have item[]) ──────────
  _renderChildren(res, target, rc) {
    if (this._previewCollapsed) return;
    if (!this.children.length) return;
    if (isSubEntries(this)) {
      // a repeating question shows its sub-items under each answer; a locked one has no answer rows to put them under
      if (this._lockedNow(res)) for (let i = 0; i <= (rc.getValue(this.id + '$$n') || 0); i++) this._appendEntry(target, rc, rc.instancePath || [], i, res.locked);
      return;
    }
    const nested = document.createElement('div');
    nested.className = 'preview-nested';
    nested.dataset.entryOf = this.id; // a repeating checkbox is rebuilt too
    this._appendChildRows(nested, rc);
    if (nested.childElementCount > 0) target.appendChild(nested);
  }
  // The sub-items of one answer, evaluated and rendered in that answer's scope.
  _appendEntry(target, rc, parentPath, idx, locked) {
    const nested = document.createElement('div');
    nested.className = 'preview-nested rg-inst';
    nested.dataset.entryOf = this.id;
    const path = [...parentPath, { id: entriesKey(this), idx }];
    const saved = { map: rc.resultMap, visible: rc.visible, path: rc.instancePath };
    try {
      rc.instancePath = path;
      const results = rc.evalChildren(this.children, path, locked);
      rc.resultMap = new Map(results.map(r => [r.node.id, r]));
      rc.visible   = results;
      this._appendChildRows(nested, rc);
    } finally {
      rc.resultMap = saved.map; rc.visible = saved.visible; rc.instancePath = saved.path;
    }
    if (nested.childElementCount > 0) target.appendChild(nested);
  }

  _renderDimmedChildren(res, c, rc)   { this._renderNestedChildren(res, c,         rc); }
  _renderDisabledChildren(res, c, rc) { this._renderNestedChildren(res, c,         rc); }

  // ── Condition icon logic for items ────────────────────────────────────────
  _evalCondition(res, rc) {
    const { ctx, cEnv } = rc;
    const constraintPass = this.constraint?.length
      ? rc.evalConstraints(this, ctx.fp, rc.qrAt(rc.instancePath), cEnv) : true;
    const formOk = rc.calcFormOk(this);
    const hasCondition = this.itemType !== 'display' && rc.showsCheckIcon(this); // shares its rule list with the group aggregate
    const displayOk = res.ok && formOk && constraintPass;
    return { hasCondition, displayOk };
  }

  // ── Label: XHTML or plain text ────────────────────────────────────────────
  _buildLabel(_res, rc) {
    const el = document.createElement('span');
    el.className = 'item-label';
    this._applyLabelContent(el, rc);
    return el;
  }

  // Read-only now: marked read-only, or its read-only condition (cqf-expression) holds for the answers as they stand.
  _lockedNow(res) { return !!this._readOnly || !!res?.readOnly; }

  // ── Row content: label + badges + control ─────────────────────────────────
  _buildRowContent(row, res, rc) {
    const isPatient = rc.previewMode === 'patient';

    // Cell mode (inside gtable): skip label and design-mode badges, render control only.
    if (rc.cellMode) {
      this._buildControl(row, res, rc);
      this._buildReadOnlyValue(row, res, rc);
      this._buildCalcBadge(row, res, rc);
      return;
    }
    const label = this._buildLabel(res, rc);
    if (this._renderStyle) applyRenderStyle(label, this._renderStyle);

    // Required star goes inside the label; optional badge goes outside after.
    let optionalBadge = null;
    if (this.itemType !== 'display' && !this._lockedNow(res)) {
      if (this.mandatory === false) {
        if (!isPatient) {
          optionalBadge = document.createElement('span');
          optionalBadge.className = 'preview-optional-badge';
          optionalBadge.dataset.testid = 'preview-optional-badge';
          optionalBadge.textContent = 'optional';
          optionalBadge.dataset.tipTitle = 'Optional field';
          optionalBadge.dataset.tipBody = 'This field is not required \u2014 the questionnaire response is valid without an answer.';
          optionalBadge.dataset.tipFhir = 'item.required: false';
          optionalBadge.dataset.tipSpec = 'R4';
        }
      } else {
        const star = document.createElement('span');
        star.className = 'preview-required-star';
        star.dataset.testid = 'preview-required-star';
        star.textContent = '*';
        star.dataset.tipTitle = 'Required field';
        star.dataset.tipBody  = 'This item is marked as required (item.required = true) and must be answered.';
        star.dataset.tipFhir  = 'Questionnaire.item.required';
        star.dataset.tipSpec  = 'R4';
        label.appendChild(star);
      }
    }

    // .item-body wraps label + badges + control so CSS can stack them on mobile
    // (display: contents on desktop keeps current flex-row layout unchanged).
    const body = document.createElement('div');
    body.className = 'item-body';
    body.appendChild(label);
    if (this._helpText) body.appendChild(this._buildAttachedHelp(rc));
    if (optionalBadge) body.appendChild(optionalBadge);
    this._buildSupportLinks(body, rc);
    this._buildVisHint(body, rc);
    this._buildConstraintBadge(body, rc);
    this._buildReadOnlyBadge(body, res, rc);
    this._buildInitialBadge(body, rc);
    this._buildItemMedia(body);
    this._buildControl(body, res, rc);
    this._buildReadOnlyValue(body, res, rc);
    this._buildCalcBadge(body, res, rc);
    row.appendChild(body);
    // Collapse toggle inserts itself as row.firstChild (before the icon strip).
    this._buildPreviewCollapseToggle(row);
  }

  _buildConstraintBadge(row, rc) {
    if (!this.constraint?.length) return;
    const isPatient = rc.previewMode === 'patient';
    if (isPatient) return;
    const { ctx, cEnv } = rc;
    const constraintOk = rc.evalConstraints(this, ctx.fp, rc.qrAt(rc.instancePath), cEnv);
    const cb = document.createElement('span');
    cb.className = 'preview-constraint-badge' + (constraintOk ? '' : ' preview-constraint-badge--fail');
    const msgs = this.constraint.filter(c => c.severity === 'error').map(c => this.constraintMessage(c, rc) || c.expression || c.key).filter(Boolean);
    this._constraintBadge = cb;
    this._constraintTip = msgs.length ? msgs.join('\n') : 'questionnaire-constraint on this item';
    this._paintConstraintBadge(constraintOk);
    cb.dataset.tipFhir  = 'Questionnaire.item.extension[questionnaire-constraint]';
    cb.dataset.tipSpec  = 'R4';
    const firstExpr = this.constraint.find(c => c.expression?.trim())?.expression;
    if (firstExpr && rc.showExplain) {
      cb.classList.add('preview-condition-hint--explain');
      this._constraintTip += '\n\nClick to explain.';
      cb.dataset.tipBody = this._constraintTip;
      const path = rc.instancePath;
      BaseNode.asButton(cb, () => this._explain(firstExpr, rc, path));
    }
    row.appendChild(cb);
  }

  _paintConstraintBadge(ok) {
    const cb = this._constraintBadge;
    cb.classList.toggle('preview-constraint-badge--fail', !ok);
    cb.textContent = ok ? '\u26A0\uFE0F constraint' : '\u2718 constraint';
    cb.dataset.tipTitle = ok ? 'Has constraint' : 'Constraint: FAIL';
    cb.dataset.tipBody = this._constraintTip;
  }

  /** The constraint badge follows the answers without a rebuild (the fast render path only changes values). */
  refreshConstraintBadge(rc) {
    if (!this._constraintBadge?.isConnected) return;
    this._paintConstraintBadge(rc.evalConstraints(this, rc.ctx.fp, rc.qrAt(rc.instancePath), rc.cEnv));
  }

  _buildReadOnlyBadge(row, res, rc) {
    if (rc.previewMode === 'patient') return;
    if (!this._lockedNow(res) || this._calculatedExpr) return;
    const rb = document.createElement('span');
    rb.className = 'preview-meta-badge';
    rb.textContent = '\uD83D\uDD12 read-only';
    rb.dataset.tipTitle = 'Read-only field';
    const byGroup = !this._readOnly && !!res.locked;
    const byCondition = !this._readOnly && !res.locked && !!this._readOnlyExpr;
    rb.dataset.tipBody  = byCondition ? 'This field is read-only while its read-only condition holds: ' + this._readOnlyExpr : 'This field is marked readOnly in the FHIR Questionnaire. It cannot be edited by the user.';
    if (byGroup) rb.dataset.tipBody = 'This field is read-only because a group it belongs to is read-only.';
    rb.dataset.tipFhir  = byCondition ? 'Questionnaire.item._readOnly.extension[cqf-expression]' : 'Questionnaire.item.readOnly';
    rb.dataset.tipSpec  = byCondition ? 'SDC' : byGroup ? 'R5' : 'R4';
    row.appendChild(rb);
  }

  _buildInitialBadge(row, rc) {
    if (rc.previewMode === 'patient') return;
    if (this._initialValue === undefined || this._initialValue === '') return;
    const ib = document.createElement('span');
    ib.className = 'preview-meta-badge preview-meta-badge--init';
    ib.textContent = '\u21BA default';
    ib.dataset.tipTitle = 'Has default value';
    ib.dataset.tipBody  = 'Pre-filled from Questionnaire.item.initial[]. User can change it unless the field is readOnly.';
    ib.dataset.tipFhir  = 'Questionnaire.item.initial[]';
    ib.dataset.tipSpec  = 'R4';
    row.appendChild(ib);
  }

  // Render itemMedia (image / audio / video) inline before the control.
  _buildItemMedia(row) {
    if (!this._itemMedia?.url) return;
    const att = this._itemMedia;
    const el = createMedia(att, 'preview-item-media');
    if (!el) return;
    el.dataset.testid = 'preview-item-media';
    row.appendChild(el);
  }

  // Build interactive control (or repeat controls).
  _buildControl(row, res, rc) {
    if (!this._lockedNow(res)) this._buildEditable(row, res, rc);
    if (rc.previewMode === 'patient' && this._previewEl) { // a locked answer can fail too
      this._previewEl.classList.toggle('lform-item--invalid', !rc.calcFormOk(this));
    }
  }

  _buildEditable(row, res, rc) {
    // Multi-select controls (checkbox / checklist) express repeats via their own
    // multiple selection — supportsRepeat() is false for them, so no "Add another".
    if (this.repeats && this.supportsRepeat()) {
      row.appendChild(this._buildRepeatContainer(res._iconEl, () => rc.updateGroupIcons(), rc));
    } else {
      const el = rc.buildControl(this, res._iconEl, () => rc.updateGroupIcons());
      row.appendChild(el);
      if (this._calculatedExpr) this._wireCalcControlRefresh(el, rc);
    }
  }

  // Keeps a non-readOnly calculated control's live value in sync on
  // REFRESH_CALC_BADGES, mirroring _buildCalcBadge's read-only refresh path
  // (otherwise typing elsewhere recomputes the value but never touches the DOM).
  _wireCalcControlRefresh(el, rc) {
    const field = el?.querySelector?.('input, select, textarea');
    if (!field && !this._syncCalcValue) return;
    const { _syncCalcValue: syncCalc, _syncOpenChoice: syncOpen } = this; // of the control just built; the next entry replaces them on the node
    this._addCalcRefresher(el, rc, (v) => {
      if (field) field.value = answerText(v);
      syncCalc?.();
      syncOpen?.();
    });
  }

  // Each rendered copy of a calculated item (one per repeating-group entry) refreshes from its own entry's value.
  _addCalcRefresher(el, rc, update, value = () => rc.getValue(this.id)) {
    const path = (rc.instancePath || []).slice();
    const read = () => {
      const keep = rc.instancePath;
      rc.instancePath = path;
      try { return value(); } finally { rc.instancePath = keep; }
    };
    (this._calcRefreshers ||= []).push({ el, run: () => update(read()) });
    this._refreshCalcBadge = () => {
      this._calcRefreshers = this._calcRefreshers.filter(r => r.el.isConnected);
      this._calcRefreshers.forEach(r => r.run());
    };
  }

  // Render N+1 repeat rows with add/remove buttons.
  _buildRepeatContainer(iconEl, onAfterChange, rc) {
    const id     = this.id;
    const rowKey = i => i === 0 ? id : id + '$$' + i;
    const n      = rc.getValue(id + '$$n') || 0;
    // Click handlers run after render, when rc.instancePath is back to the root: pin the instance this container was built for
    const path   = rc.instancePath ? [...rc.instancePath] : [];
    const scoped = fn => { const saved = rc.instancePath; rc.instancePath = path; try { return fn(); } finally { rc.instancePath = saved; } };

    const wrap = document.createElement('div');
    wrap.className = 'repeat-wrap';
    const entries = isSubEntries(this) && !this._previewCollapsed;
    if (isSubEntries(this)) pruneEntryIcons(rc, entriesKey(this), path);

    for (let i = 0; i <= n; i++) {
      const rk       = rowKey(i);
      const fakeNode = i === 0 ? this : Object.assign(Object.create(Object.getPrototypeOf(this)), this, { id: rk });
      const rowEl    = document.createElement('div');
      rowEl.className = 'repeat-row';

      const control = rc.buildControl(fakeNode, i === 0 ? iconEl : null, onAfterChange);
      rowEl.appendChild(control);
      if (i === 0 && this._calculatedExpr) this._wireCalcControlRefresh(control, rc); // only the first row holds the calculated value

      if (n > 0) {
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'repeat-remove-btn';
        rm.textContent = '\xD7';
        rm.dataset.tipTitle = 'Remove this answer';
        rm.dataset.testid = 'repeat-remove-btn';
        const _i = i;
        rm.onclick = () => {
          scoped(() => {
            if (isSubEntries(this)) rc.removeInstance(entriesKey(this), _i, path); // its sub-answers go with it
            for (let j = _i; j < n; j++) rc.set(rowKey(j), rc.getValue(rowKey(j + 1)), { moved: true });
            rc.remove(rowKey(n));
            rc.set(id + '$$n', n - 1);
          });
          BaseNode.notifyChanged(rc.bus);
        };
        rowEl.appendChild(rm);
      }

      wrap.appendChild(rowEl);
      if (entries) this._appendEntry(wrap, rc, path, i);
    }

    const maxOccurs = rc.occursOf(this, rc.instancePath || []).max;
    const atMax = maxOccurs !== undefined && (n + 1) >= maxOccurs;

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'repeat-add-btn';
    addBtn.textContent = uiStr('add_another', rc);
    addBtn.dataset.testid = 'repeat-add-btn';
    if (atMax) {
      addBtn.disabled = true;
      addBtn.dataset.tipTitle = 'Maximum ' + maxOccurs + ' answer' + (maxOccurs === 1 ? '' : 's') + ' reached';
    }
    addBtn.onclick = () => { if (!atMax) { scoped(() => rc.set(id + '$$n', n + 1)); BaseNode.notifyChanged(rc.bus); } };
    wrap.appendChild(addBtn);

    return wrap;
  }

  _buildReadOnlyValue(row, res, rc) {
    if (!this._lockedNow(res) || this._calculatedExpr) return;
    const values = this._answers(rc);
    const vb = document.createElement('span');
    vb.className = 'preview-readonly-value';
    vb.dataset.testid = 'preview-readonly-value';
    vb.textContent = this._answersText(values, rc);
    row.appendChild(vb);
    addLimitNote(this, row, () => judgedRows(this, values, rc.getValue), { required: !res.hidden });
  }

  // Every answer of the question where it is being rendered, one per repeat row.
  _answers(rc) {
    const more = this.repeats ? Number(rc.getValue(this.id + '$$n')) || 0 : 0;
    return Array.from({ length: more + 1 }, (_, i) => rc.getValue(i ? this.id + '$$' + i : this.id));
  }

  _answersText(values, rc) {
    return values.map((v) => this._answerLabel(v, rc)).filter(Boolean).join(', ') || '\u2014';
  }

  // An answer shown as text, as the control would show it: an option by its label, a boolean as Yes / No.
  _answerLabel(v, rc) {
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (v?.identifier?.value && !v.reference) return v.display || 'identifier ' + v.identifier.value;
    const coded = isCoded(v);
    if (!coded && (typeof v !== 'string' || !v || this.itemType === 'open-choice')) return answerText(v); // free text stays as typed
    if (coded) return this._optionLabel(String(v.code), rc, v);
    const codes = this.itemType === 'checklist' ? splitCodes(v) : [v];
    return codes.map((code) => this._optionLabel(code, rc)).join(', ');
  }

  // The label of one option as this item's control composes it; `stored` is a coded answer, with its own system and display.
  _optionLabel(code, rc, stored) {
    const qr = rc.ctx?.qr;
    const option = sourceOpts(this, { fp: rc.ctx?.fp, qr, env: { ...rc.cEnv, resource: qr } }).find((o) => String(o.code) === code);
    const codings = [...(this._rawAnswerOptions ?? []).map((o) => o.valueCoding), ...(this._vsCache ?? [])]
      .filter((c) => c && String(c.code) === code);
    const exact = codings.find((c) => c.system === stored?.system);
    if (!exact && stored?.system && codings.some((c) => c.system)) return stored.display || code; // same code, another system
    const translated = translateOpts(this, [{ code, display: '' }], rc)[0].display;
    const known = translated || exact?.display || option?.display || stored?.display || this._lookupDisplayCache?.[code];
    if (!known && !option) return code;
    if (this.itemType === 'open-choice') return known || code; // its input shows the label alone
    let label = this.itemType === 'select' ? _getColDisplayLabel(this, code, known || code) : known || code; // only the dropdown reads the display column
    if (this._optionPrefixes?.[code] !== undefined) label = this._optionPrefixes[code] + '\u00A0' + label;
    if (this._optionOrdinals?.[code] !== undefined) label += '\u00A0(' + this._optionOrdinals[code] + ')';
    return label;
  }

  _buildCalcBadge(row, res, rc) {
    if (!this._calculatedExpr || !(this._readOnly || res?.readOnly)) return;
    const designBool = this.itemType === 'checkbox' && rc.previewMode !== 'patient'; // the patient sees a plain value
    const badge = document.createElement('span');
    let current;
    const paint = (values) => {
      current = values;
      if (designBool) {
        badge.className = 'calc-badge ' + (values[0] ? 'calc-true' : 'calc-false') + (rc.showExplain ? ' calc-badge--explain' : '');
        badge.textContent = values[0] ? '\u2713 true' : '\u2717 false';
      } else {
        badge.className = 'preview-calc-value' + (rc.showExplain ? ' preview-calc-value--explain' : '');
        badge.textContent = this._answersText(values, rc);
      }
    };
    badge.dataset.calcId   = this.id;
    badge.dataset.calcType = this.itemType;
    paint(this._answers(rc));
    if (designBool) {
      badge.dataset.tipTitle = 'Calculated value';
      badge.dataset.tipBody  = 'FHIRPath: ' + this._calculatedExpr + (rc.showExplain ? '\n\nClick to explain.' : '');
      badge.dataset.tipFhir  = 'Questionnaire.item.extension[sdc-questionnaire-calculatedExpression].valueExpression';
      badge.dataset.tipSpec  = 'SDC';
      if (rc.showExplain) {
        const expr = this._calculatedExpr;
        const path = rc.instancePath;
        BaseNode.asButton(badge, () => this._explain(expr, rc, path));
      }
    } else {
      this._attachCalcExplain(badge, rc);
    }
    row.appendChild(badge);
    const paintNote = this._readOnly ? null : addLimitNote(this, row, () => current, { required: !res?.hidden }); // its own readOnly is not judged
    // Called on REFRESH_CALC_BADGES without a full DOM rebuild.
    this._addCalcRefresher(badge, rc, (values) => {
      paint(values);
      paintNote?.();
    }, () => this._answers(rc));
  }

  // Make a plain calc value (`.preview-calc-value`, e.g. a numeric BMI) clickable
  // to open the FHIRPath Explain modal — only when the surface enables Explain.
  _attachCalcExplain(badge, rc) {
    if (!rc.showExplain || !this._calculatedExpr) return;
    badge.classList.add('preview-calc-value--explain');
    badge.dataset.tipTitle = 'Calculated value';
    badge.dataset.tipBody  = 'FHIRPath: ' + this._calculatedExpr + '\n\nClick to explain.';
    badge.dataset.tipFhir  = 'Questionnaire.item.extension[sdc-questionnaire-calculatedExpression].valueExpression';
    badge.dataset.tipSpec  = 'SDC';
    const expr = this._calculatedExpr;
    const path = rc.instancePath;
    BaseNode.asButton(badge, () => this._explain(expr, rc, path));
  }

  // Override _appendRow to also disable hidden-item inputs.
  _appendRow(row, res, container) {
    if (res.hidden && this.type === 'item') {
      row.querySelectorAll('input, select, textarea').forEach(el => { el.disabled = true; });
    }
    return super._appendRow(row, res, container);
  }
}
