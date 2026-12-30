// ── Undo / Redo control ───────────────────────────────────────────────────────
// Wires undo/redo buttons and Ctrl+Z / Ctrl+Y keyboard shortcuts.
// Initialises the history module with the required build/import/render functions.
import { copyBaseline, copyMemory, subOwner } from '../fhir/entries.js';
import * as history from './history.js';
import { buildFHIRObject } from '../fhir/export.js';
import { importFHIR } from '../fhir/import.js';
import { AppEvents, EventState } from '../events.js';
import { FHIR } from '../fhir/urls/fhir.js';

// Extensions that decide what an answer may be; a note or a style does not.
const ANSWER_EXTENSIONS = [FHIR.unit, FHIR.calculatedExpression, FHIR.initialExpression, FHIR.answerExpression];

// What each question accepts, by linkId (labels and translations do not count). A group's rows are compared question by question instead.
export function answerShapes(items = [], out = new Map()) {
  for (const it of items) {
    const answerExtensions = (it.extension || []).filter(e => ANSWER_EXTENSIONS.includes(e.url));
    out.set(it.linkId, JSON.stringify(it.type === 'group'
      ? [it.type, it.repeats]
      : [it.type, it.repeats, it.initial, it.answerOption, it.answerValueSet, answerExtensions], (k, v) => (k === 'display' || k.startsWith('_') ? undefined : v)));
    answerShapes(it.item, out);
  }
  return out;
}

// Drop the answers of questions the restore changed, inside repeating-group rows too.
export function _unchanged(values, before, after) {
  const kept = copyMemory(values, copyBaseline(values, {}), row => _unchanged(row, before, after));
  for (const [key, rows] of Object.entries(values)) {
    const owner = subOwner(key); // the sub-answers of a repeating question share its fate
    const id = owner ?? key;
    if (before.has(id) && before.get(id) !== after.get(id)) continue; // not in `before`: a deleted question coming back
    const isGroup = owner !== null || after.get(id)?.startsWith('["group"');
    kept[key] = isGroup ? (Array.isArray(rows) ? rows : [rows]).map(row => _unchanged(row || {}, before, after)) : rows;
  }
  return kept;
}

// Restoring a snapshot re-imports the form; answers of questions it leaves as they were stay.
function _restore(questJson) {
  const store = EventState.get(AppEvents.APP_CONTEXT_READY)?.answerStore;
  const values = store?.toValueMap();
  const codings = store?.codings;
  const before = answerShapes(buildFHIRObject().item);
  if (importFHIR(questJson) === false) return false;
  if (store) {
    store.merge(_unchanged(values, before, answerShapes(buildFHIRObject().item)));
    store.codings = codings;
  }
  return true;
}

export class UndoRedo {
  constructor() {
    this._undoBtn = document.querySelector('[data-mount="undo-btn"]');
    this._redoBtn = document.querySelector('[data-mount="redo-btn"]');

    history.init({
      buildFn:  buildFHIRObject,
      importFn: _restore,
      onChange: () => this._sync(),
      version: {
        get: () => EventState.get(AppEvents.APP_CONTEXT_READY)?.questDoc?.meta?.fhirTarget ?? 'R4',
        set: versionId => document.dispatchEvent(new CustomEvent(AppEvents.FHIR_VERSION_CHANGED, { detail: { versionId } })),
      },
    });

    this._bind();
    this._sync();
  }

  _sync() {
    this._undoBtn.disabled = !history.canUndo();
    this._redoBtn.disabled = !history.canRedo();
  }

  _bind() {
    this._undoBtn.addEventListener('click', () => { history.undo(); this._sync(); });
    this._redoBtn.addEventListener('click', () => { history.redo(); this._sync(); });

    document.addEventListener('keydown', e => {
      // Leave native text undo to editable fields, and don't rewrite the form behind an open modal.
      if (e.target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
      if ([...document.querySelectorAll('.modal-backdrop')].some(b => b.style.display !== 'none')) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault(); history.undo(); this._sync();
      } else if (
        ((e.ctrlKey || e.metaKey) && e.key === 'y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault(); history.redo(); this._sync();
      }
    });
  }
}
