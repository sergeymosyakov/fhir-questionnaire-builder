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

/** The sub-answer maps for the rows `after`: each stays with the answer it was given for, not with its position. */
export function realignEntries(before, after, maps) {
  const found = matchAnswers(before, after);
  return found.map((at, i) => maps[at < 0 && isBlank(before[i]) && !found.includes(i) ? i : at] || {});
}

/** Whether somebody answered one of `nodes` in this answer map: defaults and computed values do not count.
 *  A question with an initial expression holds either; `orInitialExpr` counts it as answered. */
export const answeredByHand = (nodes, map, orInitialExpr = false) => (nodes || []).some((n) => {
  const rows = n.type === 'group' ? [] : [map[n.id]].flat();
  if (!n._calculatedExpr && (orInitialExpr || !n._initialExpr) && !rows.every(isBlank) && rowsKey(rows) !== rowsKey(initialRows(n))) return true;
  return hasEntries(n) ? (map[entriesKey(n)] || []).some(m => m && answeredByHand(n.children, m, orInitialExpr)) : answeredByHand(n.children, map, orInitialExpr);
});
