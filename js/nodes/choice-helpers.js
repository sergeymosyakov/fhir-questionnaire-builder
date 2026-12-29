// ── ChoiceNode helpers ────────────────────────────────────────────────────────
// Pure option-resolution and choiceColumn rendering helpers shared by
// ChoiceNode / RadioNode / OpenChoiceNode (js/nodes/choice-node.js).
import { rawOptsToPairs } from '../utils.js';
import { fhirModel } from '../fhir/fhir-model.js';
import { createMedia } from './media-element.js';
import { splitCodes, joinCodes } from '../fhir/checklist-codec.js';

// The node's own answer options as [{code, display}].
export function _nodeOpts(node) {
  return rawOptsToPairs(node._rawAnswerOptions);
}

// Options from the answer-source expression (answerExpression / candidateExpression) against the FHIRPath context;
// without one: the expanded external value set (_vsCache, [] until expandAll ran), else the node's own options.
export function _evalAnswerOpts(node, fpCtx, qr = fpCtx?.qr) {
  return toggledOpts(node, sourceOpts(node, fpCtx), fpCtx, qr);
}

export function sourceOpts(node, fpCtx) {
  const expr = node._answerExpression || node._candidateExpression;
  if (!expr) {
    if (node._answerValueSet && !node._answerValueSet.startsWith('#')) {
      return node._vsCache ?? [];
    }
    return _nodeOpts(node);
  }
  if (!fpCtx || !fpCtx.fp || !fpCtx.qr) return _nodeOpts(node);
  return _evalExpr(node, expr, fpCtx);
}

// The code an answer option is known by (the value of a toggle's `option`, or of an answerOption).
const optionCode = (v) => { // as rawOptsToPairs reads an option: a coding by its code, else its display
  if (v.valueCoding) return String(v.valueCoding.code || v.valueCoding.display || '');
  for (const k of ['valueString', 'valueInteger', 'valueDate', 'valueTime']) if (v[k] !== undefined) return String(v[k]);
  return String(v.valueReference?.reference ?? v.valueReference ?? '');
};

/** The stored answer of a choice question with the codes that are no longer offered taken out; undefined when none is left. Free text (open-choice) and any answer that is not a plain code string are kept. */
export function keepOffered(node, value, opts) {
  if (typeof value !== 'string' || value === '' || node.itemType === 'open-choice') return value; // free text is no option
  const offered = new Set(opts.map((o) => String(o.code)));
  if (node.itemType === 'checklist') {
    const codes = splitCodes(value);
    const kept = codes.filter((c) => offered.has(c));
    return kept.length === codes.length ? value : kept.length ? joinCodes(kept) : undefined;
  }
  return offered.has(value) ? value : undefined;
}

// answerOptionsToggleExpression: an option is offered only while the expression of its toggle is true (an expression that fails does not hide it).
function toggledOpts(node, opts, fpCtx, qr) {
  const toggles = node._optionToggles;
  if (!toggles?.length || !fpCtx?.fp || !qr) return opts;
  const hidden = new Set();
  for (const { options, expression } of toggles) {
    let on;
    try { on = fpCtx.fp.evaluate(qr, expression.expression, { ...fpCtx.env, resource: qr }, fhirModel())[0] === true; } catch { on = true; }
    if (!on) for (const o of options) hidden.add(optionCode(o));
  }
  return hidden.size ? opts.filter((o) => !hidden.has(String(o.code))) : opts;
}

// Swap each option's display for its translation in the active language (key: linkId__code); codes stay untouched.
export function translateOpts(node, opts, rc) {
  const store = rc?.activeLanguage && rc.translations?.[rc.activeLanguage]?.opts;
  if (!store) return opts;
  return opts.map((o) => {
    const key = `${baseRowId(node.id)}__${o.code}`;
    const t = Object.hasOwn(store, key) ? store[key] : '';
    return t ? { ...o, display: t } : o;
  });
}

// Repeating single-select dedup (shared by vanilla + React render layers).
// getValue is injected (rc.getValue / answerStore.get) — no state import here.

// Codes chosen by the OTHER rows of a repeating item (excludes ownId).
export function siblingSelectedCodes(baseId, ownId, getValue) {
  const n = Number(getValue(baseId + '$$n')) || 0;
  const set = new Set();
  for (let j = 0; j <= n; j++) {
    const rowId = j === 0 ? baseId : baseId + '$$' + j;
    if (rowId === ownId) continue;
    const v = getValue(rowId);
    if (v) set.add(v);
  }
  return set;
}

// Drop options already picked by sibling rows; always keep this row's own value.
export function filterSiblingSelected(opts, ownValue, siblingSet) {
  if (!siblingSet || !siblingSet.size) return opts;
  return opts.filter(o => o.code === ownValue || !siblingSet.has(o.code));
}

// Strip the repeat row-address suffix (`$$3`) to get the base linkId.
export function baseRowId(id) {
  return String(id).replace(/\$\$\d+$/, '');
}

// Evaluate a FHIRPath answer-source expression (answerExpression /
// candidateExpression) and map each result item to a {code, display} option.
// Falls back to the node's static options when the result is empty or errors.
function _evalExpr(node, expr, fpCtx) {
  try {
    const raw = fpCtx.fp.evaluate(fpCtx.qr, expr, fpCtx.env || {}, fhirModel());
    if (!raw || !raw.length) return _nodeOpts(node);
    return raw.map(v => {
      if (v === null || v === undefined) return null;
      if (typeof v === 'string')  return { code: v, display: v };
      if (typeof v === 'number')  return { code: String(v), display: String(v) };
      if (typeof v === 'boolean') return { code: String(v), display: v ? 'Yes' : 'No' };
      if (typeof v === 'object') {
        if (v.code  !== undefined) return { code: String(v.code),  display: v.display || String(v.code) };
        if (v.value !== undefined) return { code: String(v.value), display: v.display || String(v.value) };
      }
      return { code: String(v), display: String(v) };
    }).filter(Boolean);
  } catch {
    return _nodeOpts(node);
  }
}

// ── choiceColumn helpers ──────────────────────────────────────────────────────
// Resolve a choiceColumn path against a raw answer option or {code, display}.
// For valueCoding options the path addresses Coding properties (code, display, system).
export function _resolveColValue(rawOpt, code, display, path) {
  if (rawOpt) {
    const obj = rawOpt.valueCoding || rawOpt.valueReference || rawOpt;
    if (obj && obj[path] !== undefined) return String(obj[path]);
  }
  // Fallback: match path to the {code, display} pair
  if (path === 'code')    return code;
  if (path === 'display') return display || '';
  return '';
}

// Find the raw answerOption that corresponds to a given code value.
export function _findRawOpt(node, code) {
  if (!node._rawAnswerOptions) return null;
  return node._rawAnswerOptions.find(o => {
    const c = o.valueCoding || o.valueReference;
    if (c && (c.code === code || c.reference === code)) return true;
    if (o.valueString === code) return true;
    if (o.valueInteger !== undefined && String(o.valueInteger) === code) return true;
    if (o.valueDate === code) return true;
    if (o.valueTime === code) return true;
    return false;
  }) || null;
}

// Get the display text using the forDisplay column if choiceColumns is set.
export function _getColDisplayLabel(node, code, displayFallback) {
  if (!node._choiceColumns || !node._choiceColumns.length) return displayFallback;
  const fdCol = node._choiceColumns.find(c => c.forDisplay);
  if (!fdCol) return displayFallback;
  const rawOpt = _findRawOpt(node, code);
  const val = _resolveColValue(rawOpt, code, displayFallback, fdCol.path);
  return val || displayFallback;
}

// Build a multi-column header row.
export function _buildColHeader(columns) {
  const row = document.createElement('div');
  row.className = 'oc-col-header';
  for (const col of columns) {
    const cell = document.createElement('span');
    cell.className = 'oc-col-cell';
    cell.textContent = col.label || col.path;
    if (col.width) cell.style.width = col.width.value + (col.width.unit || col.width.code || '%');
    row.appendChild(cell);
  }
  return row;
}

// Build a multi-column option row.
export function _buildColRow(columns, rawOpt, code, display) {
  const row = document.createElement('div');
  row.className = 'oc-opt oc-col-row';
  for (const col of columns) {
    const cell = document.createElement('span');
    cell.className = 'oc-col-cell';
    cell.textContent = _resolveColValue(rawOpt, code, display, col.path);
    if (col.width) cell.style.width = col.width.value + (col.width.unit || col.width.code || '%');
    row.appendChild(cell);
  }
  return row;
}

// Renders answer options as an HL7 itemControl=atable ("Answer Table" — one row
// for the question, permitted answers as columns): a <table> whose header cells
// are the option displays and whose single body row holds one input per column.
// buildInput(code, index) creates & wires that column's radio/checkbox; the
// change-handling logic (single-select vs. exclusive multi-select) stays with
// the caller. Option prefixes/ordinals/weight/media extras are not shown in this
// compact layout — a deliberate scope limit (they target the vertical list view).
export function _buildAtableControl(opts, buildInput) {
  const table = document.createElement('table');
  table.className = 'atable-item';
  table.dataset.testid = 'atable-item';

  const headRow = document.createElement('tr');
  const bodyRow = document.createElement('tr');
  opts.forEach(({ code, display }, i) => {
    const th = document.createElement('th');
    th.className = 'atable-th';
    th.textContent = display;
    headRow.appendChild(th);

    const td = document.createElement('td');
    td.className = 'atable-td';
    td.appendChild(buildInput(code, i));
    bodyRow.appendChild(td);
  });

  const thead = document.createElement('thead');
  thead.appendChild(headRow);
  const tbody = document.createElement('tbody');
  tbody.appendChild(bodyRow);
  table.append(thead, tbody);
  return table;
}

/** Append weight badge and answerMedia image/audio/video to a choice label. */
export function _appendOptionExtras(lbl, node, code) {
  if (node._optionWeights && node._optionWeights[code] !== undefined) {
    const w = document.createElement('span');
    w.className = 'option-weight';
    w.textContent = '\u00A0[w:' + node._optionWeights[code] + ']';
    w.dataset.tipTitle = 'Item weight';
    w.dataset.tipBody  = 'Scoring weight for this answer option (itemWeight).';
    w.dataset.tipFhir  = 'answerOption.extension[itemWeight].valueDecimal';
    w.dataset.tipSpec  = 'SDC';
    lbl.appendChild(w);
  }
  if (node._answerMedias && node._answerMedias[code]) {
    const att = node._answerMedias[code];
    const el = createMedia(att, 'preview-answer-media');
    if (el) lbl.appendChild(el);
  }
}
