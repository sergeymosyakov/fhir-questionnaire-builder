// ── Undo / redo history ───────────────────────────────────────────────────────
// Listens to AppEvents.RESPONSE_CHANGED (inline edits) and AppEvents.REINIT_FORM
// (add/delete/move nodes) — debounced 400ms + requestIdleCallback.
// Snapshots = FHIR JSON strings; restored via importFn(parsed).
// Stack resets automatically on questionnaire-loaded / questionnaire-cleared.
//
// API:
//   init({ buildFn, importFn, onChange, version })  version = { get(), set(v) }: the FHIR target, part of every step
//   undo() / redo()
//   canUndo() / canRedo()  → boolean
import { AppEvents, EventState } from '../events.js';
import { contentKey } from '../fhir/content-key.js';

const MAX         = 50;
const DEBOUNCE_MS = 400;
const _ric        = cb => (window.requestIdleCallback ?? (fn => setTimeout(fn, 0)))(cb);

let _buildFn   = null;
let _importFn  = null;
let _onChange  = null;
let _version   = null;
let _versions  = [];   // FHIR target of each entry
let _stack     = [];   // JSON strings, oldest first
let _keys      = [];   // contentKey of the form each entry stands for
let _cursor    = -1;   // index of current state
let _timer     = null;
let _pending   = false;   // debounce ticking → undo/redo disabled
let _restoring = false;   // import in progress → suppress scheduling

// ── Public state ──────────────────────────────────────────────────────────────
export const canUndo = () => !_pending && _cursor > 0;
export const canRedo = () => !_pending && _cursor < _stack.length - 1;

function _notify() { _onChange?.(); }

// ── Stack management ──────────────────────────────────────────────────────────
function _keyOf(q) {
  const meta = EventState.get(AppEvents.APP_CONTEXT_READY)?.questDoc?.meta;
  return contentKey(q, { dateIsGenerated: !meta?.date });
}

function _push(q) {
  _stack = _stack.slice(0, _cursor + 1);
  _keys  = _keys.slice(0, _cursor + 1);
  _versions = _versions.slice(0, _cursor + 1);
  _versions.push(_version?.get());
  _stack.push(JSON.stringify(q));
  _keys.push(_keyOf(q));
  if (_stack.length > MAX) { _stack.shift(); _keys.shift(); _versions.shift(); }
  _cursor = _stack.length - 1;
  _notify();
}

function _takeSnapshot() {
  if (!_buildFn || _restoring) return;
  const q = _buildFn();
  if (_keyOf(q) !== _keys[_cursor] || _version?.get() !== _versions[_cursor]) _push(q); // answering in the preview changes nothing to undo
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
export function init({ buildFn, importFn, onChange, version }) {
  _version  = version ?? null;
  _buildFn  = buildFn;
  _importFn = importFn;
  _onChange = onChange ?? null;

  // Take an initial snapshot so the first real change has something to undo to
  _ric(() => { _push(_buildFn()); });

  // Reset stack when a new questionnaire is loaded (not during undo/redo)
  document.addEventListener(AppEvents.QUESTIONNAIRE_LOADED, () => {
    if (_restoring) return;
    clearTimeout(_timer);
    _pending = false;
    _stack   = [];
    _cursor  = -1;
    _ric(() => { _push(_buildFn()); });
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
  document.addEventListener(AppEvents.REINIT_FORM, e => { if (!e.detail?.silent) _schedule(); });

  // Track edits of questionnaire properties and translations
  document.addEventListener(AppEvents.QUESTIONNAIRE_META_CHANGED, () => _schedule());
  document.addEventListener(AppEvents.LANGUAGE_CHANGED, () => _schedule());
  document.addEventListener(AppEvents.FHIR_VERSION_CHANGED, e => { if (e.detail?.source === 'user') _schedule(); });
}

// ── Undo / Redo ───────────────────────────────────────────────────────────────
// An edit that announced no change still gets its own step, so restoring a snapshot cannot drop it.
function _record() {
  if (!_pending && _cursor >= 0) _takeSnapshot();
}

export function undo() {
  _record();
  if (!canUndo()) return;
  _restoring = true;
  try {
    if (_importFn(JSON.parse(_stack[_cursor - 1])) === false) return; // refused (importFHIR reports invalid input as false): nothing was restored
    _cursor--; // only after a successful import
    _version?.set(_versions[_cursor]);
    _keys[_cursor] = _keyOf(_buildFn()); // a re-import may word the same form differently: that is no new edit
    document.dispatchEvent(new CustomEvent(AppEvents.QUESTIONNAIRE_LOADED));
  } finally {
    _restoring = false;
  }
  _notify();
}

export function redo() {
  _record();
  if (!canRedo()) return;
  _restoring = true;
  try {
    if (_importFn(JSON.parse(_stack[_cursor + 1])) === false) return;
    _cursor++;
    _version?.set(_versions[_cursor]);
    _keys[_cursor] = _keyOf(_buildFn());
    document.dispatchEvent(new CustomEvent(AppEvents.QUESTIONNAIRE_LOADED));
  } finally {
    _restoring = false;
  }
  _notify();
}
