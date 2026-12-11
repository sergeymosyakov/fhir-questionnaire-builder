// ── Undo / redo history ───────────────────────────────────────────────────────
// Listens to AppEvents.RESPONSE_CHANGED (inline edits) and AppEvents.REINIT_FORM
// (add/delete/move nodes) — debounced 400ms + requestIdleCallback.
// Snapshots = FHIR JSON strings; restored via importFn(parsed).
// Stack resets automatically on questionnaire-loaded / questionnaire-cleared.
//
// API:
//   init({ buildFn, importFn, onChange })
//   undo() / redo()
//   canUndo() / canRedo()  → boolean
import { AppEvents } from '../events.js';

const MAX         = 50;
const DEBOUNCE_MS = 400;
const _ric        = cb => (window.requestIdleCallback ?? (fn => setTimeout(fn, 0)))(cb);

let _buildFn   = null;
let _importFn  = null;
let _onChange  = null;
let _stack     = [];   // JSON strings, oldest first
let _cursor    = -1;   // index of current state
let _timer     = null;
let _pending   = false;   // debounce ticking → undo/redo disabled
let _restoring = false;   // import in progress → suppress scheduling

// ── Public state ──────────────────────────────────────────────────────────────
export const canUndo = () => !_pending && _cursor > 0;
export const canRedo = () => !_pending && _cursor < _stack.length - 1;

function _notify() { _onChange?.(); }

// ── Stack management ──────────────────────────────────────────────────────────
function _push(json) {
  _stack = _stack.slice(0, _cursor + 1);
  _stack.push(json);
  if (_stack.length > MAX) _stack.shift();
  _cursor = _stack.length - 1;
  _notify();
}

function _takeSnapshot() {
  if (!_buildFn || _restoring) return;
  const json = JSON.stringify(_buildFn());
  if (json !== _stack[_cursor]) _push(json); // answering in the preview changes nothing to undo
  _pending = false;
  _notify();
}

function _schedule() {
  if (_restoring) return;
  _pending = true;
  _notify();
  clearTimeout(_timer);
  _timer = setTimeout(() => _ric(_takeSnapshot), DEBOUNCE_MS);
}

// ── Lifecycle ─────────────────────────────────────────────────────────────────
export function init({ buildFn, importFn, onChange }) {
  _buildFn  = buildFn;
  _importFn = importFn;
  _onChange = onChange ?? null;

  // Take an initial snapshot so the first real change has something to undo to
  _ric(() => { _push(JSON.stringify(_buildFn())); });

  // Reset stack when a new questionnaire is loaded (not during undo/redo)
  document.addEventListener(AppEvents.QUESTIONNAIRE_LOADED, () => {
    if (_restoring) return;
    clearTimeout(_timer);
    _pending = false;
    _stack   = [];
    _cursor  = -1;
    _ric(() => { _push(JSON.stringify(_buildFn())); });
  });

  document.addEventListener(AppEvents.QUESTIONNAIRE_CLEARED, () => {
    if (_restoring) return;
    clearTimeout(_timer);
    _pending = false;
    _stack   = [];
    _cursor  = -1;
    _notify();
  });

  // Track inline edits (title/linkId/prefix oninput, node value changes)
  document.addEventListener(AppEvents.RESPONSE_CHANGED, () => _schedule());

  // Track structural changes (add/delete/move/renumber nodes)
  document.addEventListener(AppEvents.REINIT_FORM, () => _schedule());
}

// ── Undo / Redo ───────────────────────────────────────────────────────────────
export function undo() {
  if (!canUndo()) return;
  _restoring = true;
  try {
    if (_importFn(JSON.parse(_stack[_cursor - 1])) === false) return; // refused (importFHIR reports invalid input as false): nothing was restored
    _cursor--; // only after a successful import
    document.dispatchEvent(new CustomEvent(AppEvents.QUESTIONNAIRE_LOADED));
  } finally {
    _restoring = false;
  }
  _notify();
}

export function redo() {
  if (!canRedo()) return;
  _restoring = true;
  try {
    if (_importFn(JSON.parse(_stack[_cursor + 1])) === false) return;
    _cursor++;
    document.dispatchEvent(new CustomEvent(AppEvents.QUESTIONNAIRE_LOADED));
  } finally {
    _restoring = false;
  }
  _notify();
}
