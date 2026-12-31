// Fits the answers of a response to the ones already in the form: what the response does not mention stays.
import { awaitsValue, disown, entriesKey, hasEntries, holdsTyped, isBlank, isGroupEntries, isSubEntries, ownByNone, realignEntries, realignRows, rebase, rowsKey, subKey, takeOutEntry, typedForNone } from './entries.js';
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

function keepEntries(n, brought, stored, report) {
  const entries = brought[n.id];
  if (!entries.some((map) => isAnswered(n.children, map))) { delete brought[n.id]; return; } // an outline says nothing about the entries there
  const before = answeredEntries(n, stored);
  const pairs = pairEntries(before, entries, n.children);
  brought[n.id] = entries.map((map, i) => (pairs[i] < 0 ? map : merged(map, before[pairs[i]], n.children, report)));
  const continued = new Set(pairs.map((at) => before[at]));
  if (rowsOf(stored, n.id).some((map) => map && !continued.has(map) && holdsTyped(n.children, map))) report.replaced.add(nameOf(n));
}

const nameOf = (n) => n.title || n.id;

// The rows for the answers of a response, each beside the stored row it stands for. One whose value could not be read leaves the stored value as it is;
// its sub-answers were given for another value, so they go only into a row without a value, and only while nobody typed sub-answers that wait for theirs.
function fitRows(n, answers, before, storedMaps, leftOut) {
  const taken = matchAnswers(before, answers.map((a) => a.value));
  const waiting = awaitsValue(n, before, storedMaps);
  const rows = answers.map(({ value, map }, i) => {
    if (value !== undefined) return { value, map };
    const kept = !isBlank(before[i]) && !taken.includes(i);
    const holds = isAnswered(n.children, map);
    if (!unreadValue.has(map)) return { value: kept ? before[i] : undefined, map, kept, ownerless: !kept };
    const row = storedMaps[i] || {};
    const taking = holds && !kept && !waiting;
    if (holds && !taking) leftOut.add(nameOf(n));
    if (kept) return { value: before[i], map: {}, kept };
    return { value: undefined, map: taking ? map : {}, ownerless: taking, drop: !taking && !(isBlank(before[i]) && isAnswered(n.children, row)) };
  });
  if (answers.every((a) => a.value === undefined)) for (let i = rows.length; i < before.length; i++) rows.push({ value: before[i], map: {}, kept: true }); // nothing said about the other values
  return rows;
}

function keepRows(n, brought, stored, report) {
  const key = subKey(n.id);
  const storedMaps = rowsOf(stored, key);
  const before = Array.from({ length: Math.max(rowsOf(stored, n.id).length, storedMaps.length) }, (_, i) => rowsOf(stored, n.id)[i]);
  const answers = brought[n.id].map((value, i) => ({ value, map: brought[key][i] }));
  const rows = fitRows(n, answers, before, storedMaps, report.leftOut);
  const nothingRead = answers.every((a) => a.value === undefined && unreadValue.has(a.map));
  if (nothingRead && !rows.some((r) => isAnswered(n.children, r.map))) { delete brought[n.id]; delete brought[key]; return; }
  const after = rows.map((r) => r.value);
  const kept = realignRows(n, before, storedMaps, after, { remember: !!(n._calculatedExpr || n._initialExpr), inPlace: (i) => rows[i].kept });
  if (kept.dropped && !n._calculatedExpr) report.replaced.add(nameOf(n));
  brought[n.id] = after;
  const ownerless = rows.map((r, i) => r.ownerless && !typedForNone(n, kept.maps[i], r.map)); // before merged() fills in what was sent without a value
  brought[key] = rows.map((r, i) => merged(r.map, kept.maps[i], n.children, report));
  ownerless.forEach((none, i) => { if (none) ownByNone(brought[key][i]); });
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].drop && !isAnswered(n.children, kept.maps[i])) { after.splice(i, 1); takeOutEntry(brought[key], i); }
}

function merged(brought, stored, nodes, report) {
  keepUnmentioned(brought, stored, nodes, report);
  const map = rebase({ ...stored, ...brought }, brought);
  if (isAnswered(nodes, brought)) disown(map); // sent for the value the row has now
  return map;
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

/** Adds to the maps read from a response what it does not mention; `report` collects the repeating groups and questions
 *  whose typed entries or sub-answers go (`replaced`), and those with sent sub-answers that were not taken (`leftOut`). */
export function keepUnmentioned(brought, stored, nodes, report) {
  for (const n of inScope(nodes)) {
    if (!hasEntries(n) || !own(brought, n.id) || !(own(stored, n.id) || own(stored, entriesKey(n)))) continue;
    if (isGroupEntries(n)) keepEntries(n, brought, stored, report);
    else keepRows(n, brought, stored, report);
  }
}
