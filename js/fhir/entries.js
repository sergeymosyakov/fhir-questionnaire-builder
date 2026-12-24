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

/** The answer-store row an answer of a built response came from: empty answers are left out, so positions shift. */
export const answerRow = new WeakMap();
