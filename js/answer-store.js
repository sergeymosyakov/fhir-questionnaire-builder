// ── AnswerStore — preview answer session ──────────────────────────────────────
// Facade over the current form answer values for the active preview session.
//
// Storage is a TREE: `data = { [linkId]: [row0, row1, …] }`. Every linkId maps to
// an array of answer rows; repeat rows are plain array elements (no `$$` keys are
// ever stored). A single-answer field is simply an array of length 1.
//
// Rows are addressed with a small string dialect so the control/event layer stays
// repeat-agnostic:
//   'id'      → row 0
//   'id$$i'   → row i
//   'id$$n'   → the extra-row count (array length − 1)
// The facade decodes this dialect; the stored data itself never contains `$$`.
//
// Writes go through AppEvents (ANSWER_SET, ANSWER_DELETE, ANSWERS_CLEAR) or the
// facade methods — both funnel through a single internal path. Pure utilities
// (buildQR, importQRAnswers, validate) receive a tree snapshot `{id: [rows]}` via
// toValueMap() and write results back via merge() / replaceAll(); no external code
// touches the raw backing object directly.
import { AppEvents } from './events.js';
import { defaultBus } from './core/events/bus.js';
import { makeCodingResolver } from './fhir/coding-resolver.js';
import { allEntries, disown, keepBaseline, ownBy, subKey, subOwner, takeOutEntry, touch } from './fhir/entries.js';

// linkIds are untrusted object keys: read own props only, never assign '__proto__'.
const own = (obj, k) => (Object.hasOwn(obj, k) ? obj[k] : undefined);

export class AnswerStore {
  /** Internal tree { linkId: [row0, row1, …] } — access only via facade methods.
   *  A repeating group's linkId holds an array of INSTANCE MAPS ({ childId: [...] }),
   *  addressed by an instance path (array of { id, idx }). */
  data = {};

  /** Codings (system/display) carried by a loaded response, for value sets that are not expanded: { linkId: { code: {...} } } */
  codings = Object.create(null);

  /** Decode a row-address key into { base, kind: 'row'|'count', index }. */
  static _parse(key) {
    const m = /^(.+)\$\$(\d+|n)$/.exec(key);
    if (!m) return { base: key, kind: 'row', index: 0 };
    if (m[2] === 'n') return { base: m[1], kind: 'count' };
    return { base: m[1], kind: 'row', index: Number(m[2]) };
  }

  /** Resolve the answer map for an instance path (root when empty/undefined); null if missing. */
  _scope(path) {
    let cur = this.data;
    for (const seg of path || []) {
      const arr = own(cur, seg.id);
      const inst = Array.isArray(arr) ? arr[seg.idx] : undefined;
      if (!inst || typeof inst !== 'object') return null;
      cur = inst;
    }
    return cur;
  }

  /** Resolve the answer map for a path, creating missing instance maps along the way. */
  _scopeOrCreate(path) {
    let cur = this.data;
    for (const seg of path || []) {
      if (seg.id === '__proto__') return null;
      let arr = own(cur, seg.id);
      if (!Array.isArray(arr)) arr = cur[seg.id] = [];
      if (!arr[seg.idx] || typeof arr[seg.idx] !== 'object') arr[seg.idx] = {};
      cur = arr[seg.idx];
    }
    return cur;
  }

  // Inside an entry of its own sub-items a question means that entry's value: the row, in the scope around the entries.
  _own(key, path) {
    const at = (path || []).findIndex(s => s.id === subKey(key));
    return at < 0 ? null : { idx: path[at].idx, above: path.slice(0, at) };
  }

  /** Return the answer for a row-address ('id' → row 0, 'id$$i' → row i, 'id$$n' → count). */
  get(key, path) {
    const entry = this._own(key, path);
    if (entry) return this.get(entry.idx ? `${key}$$${entry.idx}` : key, entry.above);
    const scope = this._scope(path);
    if (!scope) return undefined;
    const p = AnswerStore._parse(key);
    const arr = own(scope, p.base);
    if (p.kind === 'count') return Array.isArray(arr) ? Math.max(0, arr.length - 1) : 0;
    return Array.isArray(arr) ? arr[p.index] : undefined;
  }

  /** Return all defined answer rows for a linkId. */
  getAll(id, path) {
    if (this._own(id, path)) return [this.get(id, path)].filter(v => v !== undefined);
    const scope = this._scope(path);
    const arr = scope && own(scope, id);
    return Array.isArray(arr) ? arr.filter(v => v !== undefined) : [];
  }

  /** Set a row value by row-address ('id', 'id$$i') or resize by count ('id$$n'); `byForm`: a default, not somebody's answer;
   *  `moved`: the answer of another row, which brings its sub-answers. */
  set(key, v, path, { byForm = false, moved = false } = {}) {
    const scope = this._scopeOrCreate(path);
    const p = AnswerStore._parse(key);
    if (!scope || p.base === '__proto__') return;
    if (path?.length && p.kind === 'row') {
      keepBaseline(scope, p.base);
      if (!byForm) { touch(scope, p.base); this._typedFor(path); }
    }
    const arr = own(scope, p.base) || (scope[p.base] = []);
    if (p.kind === 'count') {
      const len = v + 1;
      if (arr.length > len) arr.length = len;                 // truncate extra rows
      else while (arr.length < len) arr.push(undefined);      // grow with empty rows
      this._trimEntries(scope, p.base, len);
      return;
    }
    arr[p.index] = v;
    if (!moved) disown(own(scope, subKey(p.base))?.[p.index]);
  }

  // Sub-answers are typed for the value their row has now, in every question above.
  _typedFor(path) {
    let scope = this.data;
    for (const { id, idx } of path) {
      const inst = own(scope, id)[idx];
      const owner = subOwner(id);
      if (owner !== null) ownBy(inst, [own(scope, owner)].flat()[idx]);
      scope = inst;
    }
  }

  /** Removes a question's answers from every entry of the repeats above it (`keys` = their entry keys, outermost first). */
  removeInEntries(id, keys) {
    let scopes = [this.data];
    for (const key of keys) scopes = scopes.flatMap(s => allEntries(own(s, key)));
    for (const scope of scopes) delete scope[id];
  }

  /** Remove by row-address: plain 'id' → all rows; 'id$$i' → one row; 'id$$n' → extra rows. */
  remove(key, path) {
    const scope = this._scope(path);
    if (!scope) return;
    const p = AnswerStore._parse(key);
    if (p.kind === 'count') {
      const arr = own(scope, p.base);
      if (arr) arr.length = 1;                                // keep only row 0
      this._trimEntries(scope, p.base, 1);
      return;
    }
    if (key === p.base) { delete scope[p.base]; delete scope[subKey(p.base)]; return; } // plain id → drop all rows
    const arr = own(scope, p.base);
    if (arr) delete arr[p.index];                            // single row → leave hole
  }

  // the sub-answers of rows that are gone go with them
  _trimEntries(scope, id, rows) {
    const entries = own(scope, subKey(id));
    if (entries && entries.length > rows) entries.length = rows;
  }

  // ── Repeating-group instances ──────────────────────────────────────────────

  /** Number of instances of a repeating group at the given path. */
  instanceCount(groupId, path) {
    const scope = this._scope(path);
    const arr = scope && own(scope, groupId);
    return Array.isArray(arr) ? arr.length : 0;
  }

  /** Append a new (empty) instance to a repeating group; returns the new count. */
  addInstance(groupId, path) {
    const scope = this._scopeOrCreate(path);
    if (!scope || groupId === '__proto__') return 0;
    const arr = own(scope, groupId) || (scope[groupId] = []);
    arr.push({});
    return arr.length;
  }

  /** Remove instance `idx` of a repeating group at the given path. */
  removeInstance(groupId, idx, path) {
    const scope = this._scope(path);
    const arr = scope && own(scope, groupId);
    if (Array.isArray(arr)) takeOutEntry(arr, idx);
  }

  /** Remove all answers. */
  clear() { const d = this.data; Object.keys(d).forEach(k => delete d[k]); this.codings = Object.create(null); }

  /** Return a tree snapshot { id: [rows] } for read-only pure consumers. */
  toValueMap() {
    const out = {};
    for (const k of Object.keys(this.data)) out[k] = this.data[k].slice();
    return out;
  }

  /** Merge a tree/scalar map into the current answers (scalars are wrapped as single rows). */
  merge(map) {
    for (const k of Object.keys(map)) {
      if (k === '__proto__') continue;
      this.data[k] = Array.isArray(map[k]) ? map[k].slice() : [map[k]];
    }
  }

  /** Replace all answers with the given map (clear + merge); `codings` are those of the loaded response. */
  replaceAll(map, codings) { this.clear(); this.merge(map); if (codings) this.codings = codings; }

  /** Resolver of system/display for QR export (see coding-resolver.js). */
  codingResolver(tree) { return makeCodingResolver(tree, this.codings); }

  constructor(bus = defaultBus) {
    bus.on(AppEvents.ANSWER_SET,    e => this.set(e.detail.id, e.detail.value, e.detail.path, e.detail));
    bus.on(AppEvents.ANSWER_DELETE, e => (e.detail.within ? this.removeInEntries(e.detail.id, e.detail.within) : this.remove(e.detail.id, e.detail.path)));
    bus.on(AppEvents.ANSWERS_CLEAR, () => this.clear());
  }
}

/** Singleton — the current preview answer session. */
export const answerStore = new AnswerStore();
