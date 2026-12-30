// Fits the answers of a response to the ones already in the form: what the response does not mention stays.
import { entriesKey, hasEntries, holdsTyped, isBlank, isGroupEntries, isSubEntries, realignEntries, realignRows, rebase, rowsKey, subKey } from './entries.js';
import { initialRows } from './open-choice-value.js';
import { matchAnswers } from './same-answer.js';
import { splitCodes } from './checklist-codec.js';

/** Sub-answer maps read from an answer whose value could not be read: it has a value, only not one we know. */
export const unreadValue = new WeakSet();

const own = (map, key) => (map && Object.hasOwn(map, key) ? map[key] : undefined);
// By position: a row nobody touched is a hole, read as undefined.
const rowsOf = (map, key) => { const rows = own(map, key) ?? []; return Array.isArray(rows) ? Array.from(rows) : [rows]; };

// The nodes answered in one map: those of an entry have a map of their own.
const inScope = (nodes) => (nodes || []).flatMap((n) => [n, ...(hasEntries(n) ? [] : inScope(n.children))]);

// A quantity without its number is not an answer yet.
const isHalfFilled = (v) => typeof v === 'object' && (v.incomplete || ('value' in v && isBlank(v.value)));

const answersOf = (n, map) => {
  const rows = rowsOf(map, n.id).filter((v) => !isBlank(v) && !isHalfFilled(v));
  return n.itemType === 'checklist' ? rows.flatMap((v) => (typeof v === 'string' ? splitCodes(v) : [v])) : rows;
};

/** Whether an answer map holds any answer to `nodes`. */
export const isAnswered = (nodes, map) => inScope(nodes).some((n) => {
  if (isGroupEntries(n)) return rowsOf(map, n.id).some((m) => isAnswered(n.children, m));
  return answersOf(n, map).length > 0 || (isSubEntries(n) && rowsOf(map, subKey(n.id)).some((m) => isAnswered(n.children, m)));
});

const answeredEntries = (n, map) => rowsOf(map, n.id).filter((entry) => isAnswered(n.children, entry));
const isDefault = (n, map) => rowsKey(rowsOf(map, n.id), n) === rowsKey(initialRows(n), n);

// How many answers the stored entry `a` and the new one `b` share, or -1 when both answer something differently.
function agreement(a, b, nodes) {
  let shared = 0;
  for (const n of inScope(nodes)) {
    if (isGroupEntries(n)) { shared += pairEntries(answeredEntries(n, a), answeredEntries(n, b), n.children).filter((at) => at >= 0).length; continue; }
    if (n.type === 'group' || n._calculatedExpr) continue; // a calculated value is worked out again
    const [x, y] = [answersOf(n, a), answersOf(n, b)];
    if (!x.length || !y.length) continue;
    const given = !isDefault(n, a); // a default nobody changed neither links two entries nor tells them apart
    if (x.length !== y.length || matchAnswers(x, y).includes(-1)) {
      if (given) return -1;
      continue;
    }
    if (given) shared++;
    if (!isSubEntries(n)) continue;
    const kept = realignEntries(rowsOf(a, n.id), rowsOf(b, n.id), rowsOf(a, subKey(n.id)));
    for (const [i, map] of rowsOf(b, subKey(n.id)).entries()) {
      const inside = agreement(kept[i], map, n.children);
      if (inside < 0) return -1;
      shared += inside;
    }
  }
  return shared;
}

// For each new entry the index of the stored one it continues, or -1. Entries have no key, so a pair needs a shared
// answer and no contradiction, and is taken only when it cannot be mistaken for another.
function pairEntries(before, after, nodes) {
  const score = after.map((b) => before.map((a) => agreement(a, b, nodes)));
  const found = after.map(() => -1);
  const onlyBest = (scores) => {
    const top = Math.max(0, ...scores);
    return top > 0 && scores.filter((s) => s === top).length === 1 ? scores.indexOf(top) : -1;
  };
  const free = (i, j) => (found[i] < 0 && !found.includes(j) ? score[i][j] : -1);
  for (let again = true; again;) {
    again = false;
    after.forEach((_, i) => {
      const j = onlyBest(before.map((_a, at) => free(i, at)));
      if (j >= 0 && onlyBest(after.map((_b, at) => free(at, j))) === i) { found[i] = j; again = true; }
    });
  }
  // as many entries as before that do not tell themselves apart: the same list in the same order
  if (before.length === after.length) after.forEach((_, i) => { if (free(i, i) > 0) found[i] = i; });
  return found;
}

function keepEntries(n, brought, stored, replaced) {
  const entries = brought[n.id];
  if (!entries.some((map) => isAnswered(n.children, map))) { delete brought[n.id]; return; } // an outline says nothing about the entries there
  const before = answeredEntries(n, stored);
  const pairs = pairEntries(before, entries, n.children);
  brought[n.id] = entries.map((map, i) => (pairs[i] < 0 ? map : merged(map, before[pairs[i]], n.children, replaced)));
  const continued = new Set(pairs.map((at) => before[at]));
  if (rowsOf(stored, n.id).some((map) => map && !continued.has(map) && holdsTyped(n.children, map))) replaced.add(n.title || n.id);
}

// An answer whose value could not be read leaves its row as it is; the others stay in step with their maps.
function dropUnread(before, after, maps, typedAt) {
  const unread = (i) => after[i] === undefined && unreadValue.has(maps[i]);
  const taken = matchAnswers(before, after);
  const rows = after.flatMap((value, i) => {
    if (!unread(i)) return [{ value, map: maps[i] }];
    return isBlank(before[i]) ? (typedAt(i) ? [{ value: undefined, map: {} }] : []) : taken.includes(i) ? [] : [{ value: before[i], map: {} }];
  });
  return { after: rows.map((r) => r.value), maps: rows.map((r) => r.map) };
}

function keepRows(n, brought, stored, replaced) {
  const key = subKey(n.id);
  const storedMaps = rowsOf(stored, key);
  const before = Array.from({ length: Math.max(rowsOf(stored, n.id).length, storedMaps.length) }, (_, i) => rowsOf(stored, n.id)[i]);
  if (brought[n.id].every((v, i) => v === undefined && unreadValue.has(brought[key][i]))) { delete brought[n.id]; delete brought[key]; return; }
  const { after, maps } = dropUnread(before, brought[n.id], brought[key], (i) => isAnswered(n.children, storedMaps[i] || {}));
  const subItemsOnly = after.every((v) => v === undefined);
  // an answer with sub-items only says nothing about the value of its row
  const taken = matchAnswers(before, after);
  after.forEach((v, i) => { if (v === undefined && !isBlank(before[i]) && !taken.includes(i)) after[i] = before[i]; });
  if (subItemsOnly) for (let i = after.length; i < before.length; i++) { after.push(before[i]); maps.push({}); }
  const kept = realignRows(n, before, storedMaps, after, { remember: !!(n._calculatedExpr || n._initialExpr) });
  if (kept.dropped && !n._calculatedExpr) replaced.add(n.title || n.id);
  brought[n.id] = after;
  brought[key] = maps.map((map, i) => merged(map, kept.maps[i], n.children, replaced));
}

function merged(brought, stored, nodes, replaced) {
  keepUnmentioned(brought, stored, nodes, replaced);
  return rebase({ ...stored, ...brought }, brought);
}

/** Takes out the answers that could not be read and hold nothing else, wherever nothing typed was in their place. */
export function dropEmptyUnread(map, nodes) {
  for (const n of inScope(nodes)) {
    if (!hasEntries(n)) continue;
    const key = entriesKey(n);
    const maps = own(map, key);
    if (!maps) continue;
    if (isSubEntries(n)) {
      const empty = maps.map((m) => !!m && unreadValue.has(m) && !isAnswered(n.children, m));
      if (empty.includes(true)) {
        map[n.id] = map[n.id].filter((_, i) => !empty[i]);
        map[key] = maps.filter((_, i) => !empty[i]);
        if (!map[n.id].length) { delete map[n.id]; delete map[key]; continue; }
      }
    }
    map[key].forEach((m) => m && dropEmptyUnread(m, n.children));
  }
}

/** Adds to the maps read from a response what it does not mention; `replaced` collects the repeating groups and questions whose typed entries or sub-answers go. */
export function keepUnmentioned(brought, stored, nodes, replaced) {
  for (const n of inScope(nodes)) {
    if (!hasEntries(n) || !own(brought, n.id) || !(own(stored, n.id) || own(stored, entriesKey(n)))) continue;
    if (isGroupEntries(n)) keepEntries(n, brought, stored, replaced);
    else keepRows(n, brought, stored, replaced);
  }
}
