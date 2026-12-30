import { initialRows } from './open-choice-value.js';
import { matchAnswers } from './same-answer.js';

// ── Entries of repeating items ──
// A repeating group keeps one answer map per entry under its linkId. A repeating question with sub-items keeps its
// values there and the sub-items' answers in maps of the same kind under a key beside it, one per value.
const SUB = '\u0001entries';

export const subKey = (linkId) => linkId + SUB;
/** linkId of the question an entries key belongs to, else null. */
export const subOwner = (key) => (key.endsWith(SUB) ? key.slice(0, -SUB.length) : null);

export const isGroupEntries = (node) => node.type === 'group' && !!node.repeats;
export const isSubEntries = (node) => node.type !== 'group' && !!node.repeats && !!node.children?.length && !!node.supportsRepeat?.();
/** True when the node's children are answered once per entry. */
export const hasEntries = (node) => isGroupEntries(node) || isSubEntries(node);
/** Key of the node's entry maps in the answer tree (also the id of its path segments). */
export const entriesKey = (node) => (node.type === 'group' ? node.id : subKey(node.id));

export function countEntries(key, store, path) {
  const owner = subOwner(key);
  return owner === null ? store.instanceCount(key, path) : (store.get(owner + '$$n', path) || 0) + 1;
}
export const entryCount = (node, store, path) => countEntries(entriesKey(node), store, path);

/** The answer-store row an answer or a repeating group's item of a built response came from: empty ones are left out, so positions shift. */
export const answerRow = new WeakMap();

export const isBlank = (v) => v === undefined || v === null || v === '';
/** The answered rows as one comparable text ('[]' when there is none). */
export const rowsKey = (v) => JSON.stringify([v].flat().filter(x => !isBlank(x)));

/** For each row of `after`, the row of `before` whose sub-answers it takes over, or -1: the one with the same answer, whatever its position.
 *  `computed`: rows of a calculation, where a new value in the place of one that is gone is that row recalculated -
 *  with as many rows as before, or with more when none kept its value. */
export function continuedRows(before, after, computed = false) {
  if (JSON.stringify(before) === JSON.stringify(after)) return after.map((_, i) => i);
  const found = matchAnswers(before, after);
  const taken = new Set(found);
  const recalculated = computed && (before.length === after.length || (after.length > before.length && found.every((at) => at < 0)));
  return found.map((at, i) => (at < 0 && !taken.has(i) && i < before.length && (isBlank(before[i]) || (recalculated && !isBlank(after[i]))) ? i : at));
}

/** The sub-answer maps for the rows `after`. */
export const realignEntries = (before, after, maps) => continuedRows(before, after).map((at) => maps[at] || {});

// What an entry's answers were before anybody typed: written by an expression, or found when the first edit came.
// A symbol key travels with copies of the entry and stays out of its answers.
const BASELINE = Symbol('baseline');
const answered = (rows) => [rows].flat().filter((v) => !isBlank(v));
export function setBaseline(map, id, rows) { map[BASELINE] = { ...map[BASELINE], [id]: answered(rows) }; }
/** Called before an answer is set: an earlier baseline stays. */
export function keepBaseline(map, id) { if (!map[BASELINE]?.[id]) setBaseline(map, id, map[id]); }
/** For a copy made key by key, which leaves the symbol behind. */
export function copyBaseline(from, to) { if (from[BASELINE]) to[BASELINE] = from[BASELINE]; return to; }
/** Answers a response brought were not typed: they are the new baseline where there was one. */
export function rebase(map, brought) {
  for (const id of Object.keys(brought)) if (map[BASELINE]?.[id]) setBaseline(map, id, brought[id]);
  return map;
}
function typedOver(map, id) {
  const was = map[BASELINE]?.[id];
  const now = answered(map[id]);
  return !!was && (was.length !== now.length || matchAnswers(was, now).includes(-1));
}

/** Whether somebody answered one of `nodes` in this answer map: defaults and computed values do not count.
 *  A question with an initial expression holds either; `orInitialExpr` counts it as answered. */
export const answeredByHand = (nodes, map, orInitialExpr = false) => (nodes || []).some((n) => {
  const rows = n.type === 'group' ? [] : [map[n.id]].flat();
  const computed = n._calculatedExpr || (n._initialExpr && !orInitialExpr);
  if (!rows.every(isBlank) && rowsKey(rows) !== rowsKey(initialRows(n)) && (!computed || typedOver(map, n.id))) return true;
  return hasEntries(n) ? (map[entriesKey(n)] || []).some(m => m && answeredByHand(n.children, m, orInitialExpr)) : answeredByHand(n.children, map, orInitialExpr);
});
