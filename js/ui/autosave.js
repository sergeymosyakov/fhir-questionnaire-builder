// ── Autosave ──────────────────────────────────────────────────────────────────
// Saves the current questionnaire to a per-questionnaire storage slot.
// Key = Questionnaire.url  OR  identifier[fhir-qb.app/editor].value (auto-gen).
//
// API:
//   init()               — read the enabled flag and start the interval
//   getMostRecentDraft() → { meta, key } | null
//   getDraftData(key)    → parsedJson | null
//   clearDraft()         — remove current questionnaire's slot

import * as storage from '../storage/storage.js';
import { buildFHIRObject, buildFHIRObjectVersioned } from '../fhir/export.js';
import { showWarn } from './toast.js';
import { AppEvents } from '../events.js';
import { contentKey, EDITOR_SYSTEM } from '../fhir/content-key.js';

const KEY_PREFIX     = 'autosave:';
const META_PREFIX    = 'autosave-meta:';
const LS_ENABLED_KEY = 'autosave-enabled';
const INTERVAL_MS    = 15_000;

let _questMeta = null;
let _warned    = false; // one notice per run of failed writes
let _timer     = null;
let _enabled   = true; // initialised from storage in init()

if (typeof document !== 'undefined') {
  document.addEventListener(AppEvents.APP_CONTEXT_READY,
    e => { if (e.detail?.questDoc) _questMeta = e.detail.questDoc.meta; });
}

export function isEnabled() { return _enabled; }
export function setEnabled(val) {
  _enabled = !!val;
  storage.setItem(LS_ENABLED_KEY, String(_enabled));
}

/** Compute the autosave slot key for the current questionnaire.
 *  Auto-generates an editor identifier if the questionnaire has no url. */
function _getKey(q) {
  if (q.url) return q.url;
  const existing = (_questMeta._rawIdentifier || []).find(i => i.system === EDITOR_SYSTEM);
  if (existing?.value) return existing.value;
  // Auto-generate — stored in questMeta so it will be included in exports
  const value = crypto.randomUUID();
  _questMeta._rawIdentifier.push({ system: EDITOR_SYSTEM, value });
  return value;
}

let _baseline = null; // the form as last loaded or written: an unchanged one must not replace a newer draft

const _content = q => contentKey(q, { dateIsGenerated: !_questMeta?.date });
const _build = () => buildFHIRObjectVersioned(_questMeta?.fhirTarget || 'R4');

function _markUnchanged() {
  try { _baseline = _content(_build()); } catch { _baseline = null; }
}

if (typeof document !== 'undefined') {
  // Detail-less = undo/redo, which is a change like any other
  document.addEventListener(AppEvents.QUESTIONNAIRE_LOADED, e => { if (e.detail) _markUnchanged(); });
  document.addEventListener(AppEvents.QUESTIONNAIRE_CLEARED, _markUnchanged);
}

let _inflight = null; // an async adapter must not interleave two saves, and a clear waits for the write in flight

function _save() {
  if (_inflight) return _inflight;
  _inflight = _write().finally(() => { _inflight = null; });
  return _inflight;
}

async function _write() {
  if (!_enabled || !_questMeta) return;
  let storing = false;
  try {
    let q = _build();
    if (!q.item || q.item.length === 0) return;
    const content = _content(q);
    if (content === _baseline) return;
    const key = _getKey(q);
    if (!q.url) q = _build(); // the draft must carry the identifier it is filed under
    storing = true;
    await storage.setItem(KEY_PREFIX  + key, JSON.stringify(q));
    await storage.setItem(META_PREFIX + key, JSON.stringify({
      savedAt: new Date().toISOString(),
      title:   q.title || 'Untitled',
      key,
    }));
    _baseline = content;
    _warned = false;
    document.dispatchEvent(new CustomEvent(AppEvents.AUTOSAVE_SAVED, { detail: { date: new Date() } }));
  } catch (_) { // no AUTOSAVE_SAVED, so the UI never claims a save that failed
    if (!_warned) showWarn(`Autosave failed${storing ? ': the browser storage may be full' : ''}. Save a copy of the questionnaire to a file.`);
    _warned = true;
  }
}

/** Write pending changes now, before the page is left. */
export function flush() { return _save(); }

/** Start autosave interval. Call once after app is ready. */
export async function init() {
  _enabled   = await storage.getItem(LS_ENABLED_KEY) !== 'false';
  // One-time cleanup of old single-slot keys from previous version
  storage.removeItem('autosave-draft');
  storage.removeItem('autosave-meta');
  if (_timer) clearInterval(_timer);
  _timer = setInterval(_save, INTERVAL_MS);
  document.dispatchEvent(new CustomEvent(AppEvents.AUTOSAVE_INIT_DONE, { detail: { enabled: _enabled } }));
}

/** Return { meta, key } for the most recently saved draft across all slots,
 *  or null if no drafts exist. */
export async function getMostRecentDraft() {
  let best = null;
  for (const lsKey of await storage.keys()) {
    if (!lsKey.startsWith(META_PREFIX)) continue;
    try {
      const meta = JSON.parse(await storage.getItem(lsKey));
      if (!best || meta.savedAt > best.meta.savedAt) best = { meta, key: meta.key };
    } catch (_) { /* malformed meta — skip */ }
  }
  return best;
}

/** Return a saved questionnaire as a parsed object, or null. */
export async function getDraftData(key) {
  try {
    const raw = await storage.getItem(KEY_PREFIX + key);
    return raw ? JSON.parse(raw) : null;
  } catch (_) { return null; }
}

/** Remove the current questionnaire's autosave slot. */
export function clearDraft() {
  if (!_questMeta) return;
  try {
    const q = buildFHIRObject();
    const key = q.url
      || (_questMeta._rawIdentifier || []).find(i => i.system === EDITOR_SYSTEM)?.value;
    if (!key) return;
    const done = _inflight ?? Promise.resolve();
    return done.then(() => {
      storage.removeItem(KEY_PREFIX  + key);
      storage.removeItem(META_PREFIX + key);
    });
  } catch (_) { /* key may not exist */ }
}

// Self-wire: clear draft when QuestionnaireLoader resets
document.addEventListener(AppEvents.AUTOSAVE_CLEAR_DRAFT, () => clearDraft());
// Self-wire: settings-menu dispatches AUTOSAVE_TOGGLED; apply and persist.
document.addEventListener(AppEvents.AUTOSAVE_TOGGLED, e => setEnabled(e.detail.enabled));
