import { splitCodes } from './checklist-codec.js';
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
const isEmpty = (v) => isBlank(v) || (typeof v === 'object' && !v.incomplete && 'value' in v && isBlank(v.value)); // a cleared quantity keeps its unit
/** The answered rows of `node` as one comparable text ('[]' when there is none); a checklist is the same in whatever order it was ticked. */
export const rowsKey = (v, node) => JSON.stringify([v].flat().filter(x => !isBlank(x))
  .map(x => (node?.itemType === 'checklist' && typeof x === 'string' ? splitCodes(x).sort() : x)));

/** For each row of `after`, the row of `before` whose sub-answers it takes over, or -1: the one with the same answer, whatever its position. */
export function continuedRows(before, after) {
  if (JSON.stringify(before) === JSON.stringify(after)) return after.map((_, i) => i);
  const found = matchAnswers(before, after);
  const taken = new Set(found);
  return found.map((at, i) => (at < 0 && !taken.has(i) && i < before.length && isBlank(before[i]) ? i : at));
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

// Sub-answers whose value an expression no longer gives, kept with the first entry map in case it comes back; never exported.
// gone: [{ value, map, at }]; paused: { rows, maps } as they were when the expression came out empty.
const MEMORY = Symbol('memory');
const withoutMemory = (map) => { if (!map?.[MEMORY]) return map; const { [MEMORY]: _, ...rest } = map; return rest; };
const memoryMaps = (memory) => (memory ? [...memory.gone.map((g) => g.map), ...(memory.paused?.maps ?? [])] : []);
/** The entry maps of a repeating item and the ones remembered with them. */
export const allEntries = (maps) => [maps || []].flat().flatMap((m) => (m && typeof m === 'object' ? [m, ...allEntries(memoryMaps(m[MEMORY]))] : []));
/** For a copy made key by key; `each` copies a remembered map. */
export function copyMemory(from, to, each) {
  const memory = from[MEMORY];
  const paused = memory?.paused && { ...memory.paused, maps: memory.paused.maps.map((m) => m && each(m)) };
  if (memory) to[MEMORY] = { gone: memory.gone.map((g) => ({ ...g, map: each(g.map) })), paused };
  return to;
}
/** Answers a response brought were not typed: they are the new baseline where there was one. */
export function rebase(map, brought) {
  for (const id of Object.keys(brought)) if (map[BASELINE]?.[id]) setBaseline(map, id, brought[id]);
  return map;
}
function typedOver(map, node) {
  const was = map[BASELINE]?.[node.id];
  const now = answered(map[node.id]);
  return !!was && rowsKey(was, node) !== rowsKey(now, node) && (was.length !== now.length || matchAnswers(was, now).includes(-1));
}

// The same for the question itself, without its sub-items.
function givenByHand(n, map, orInitialExpr) {
  const rows = n.type === 'group' ? [] : [map[n.id]].flat();
  const unknown = orInitialExpr && !n._calculatedExpr && !map[BASELINE]?.[n.id]; // nobody noted what the expression gave
  const computed = !unknown && (n._calculatedExpr || n._initialExpr);
  return !rows.every(isEmpty) && rowsKey(rows, n) !== rowsKey(initialRows(n), n) && (!computed || typedOver(map, n));
}

/** Whether somebody answered one of `nodes` in this answer map: defaults and computed values do not count.
 *  A question with an initial expression holds either; `orInitialExpr` counts it as answered. */
export const answeredByHand = (nodes, map, orInitialExpr = false) => (nodes || []).some((n) => {
  if (givenByHand(n, map, orInitialExpr)) return true;
  return hasEntries(n) ? (map[entriesKey(n)] || []).some(m => m && answeredByHand(n.children, m, orInitialExpr)) : answeredByHand(n.children, map, orInitialExpr);
});

const someAnswer = (nodes, map, test) => (nodes || []).some((n) => test(n, map)
  || (hasEntries(n) ? allEntries(map[entriesKey(n)]).some((m) => someAnswer(n.children, m, test)) : someAnswer(n.children, map, test)));
/** The same as `answeredByHand`, with the answers remembered in nested repeats. */
export const holdsTyped = (nodes, map) => someAnswer(nodes, map, (n, m) => givenByHand(n, m, true));
const holdsAnswer = (nodes, map) => someAnswer(nodes, map, (n, m) => n.type !== 'group' && !n._calculatedExpr && ![m[n.id]].flat().every(isEmpty));

const pausedRows = (memory) => (memory?.paused ? memory.paused.rows.map((value, at) => ({ value, map: memory.paused.maps[at] || {}, at })) : []);

// Rows typed into a nested repeating question, with those of `map` after them: only the same value joins two rows, so no sub-answer changes its owner.
function joinRows(n, map, typed) {
  const key = subKey(n.id);
  const given = !!n._calculatedExpr || givenByHand(n, typed, true);
  const read = (from) => Array.from({ length: Math.max(from[n.id]?.length || 0, from[key]?.length || 0) }, (_, i) => ({ value: from[n.id]?.[i], map: withoutMemory(from[key]?.[i]) || {} }));
  const memoryOf = (from) => from[key]?.find((m) => m?.[MEMORY])?.[MEMORY];
  const was = read(map);
  const now = read(typed).map((r) => (given || holdsTyped(n.children, r.map) ? r : { value: undefined, map: {} })); // a default nobody used is no row
  // what was remembered beside the typed rows belongs to the earlier row of the same value, if there is one
  const kept = memoryOf(map);
  const earlier = [...was, ...(kept?.gone ?? []).map((g) => ({ ...g })), ...pausedRows(kept)];
  const late = memoryOf(typed);
  const lateRows = [...pausedRows(late), ...(late?.gone ?? [])].filter((r) => !isBlank(r.value) || holdsAnswer(n.children, r.map));
  const owners = matchAnswers(earlier.map((r) => r.value), lateRows.map((r) => r.value)).map((at, i) => (isBlank(lateRows[i].value) ? -1 : at));
  lateRows.forEach((r, i) => { if (owners[i] >= 0) earlier[owners[i]].map = withTyped(n.children, earlier[owners[i]].map, r.map); });
  const pairs = matchAnswers(was.map((r) => r.value), now.map((r) => r.value)).map((at, i) => (isBlank(now[i].value) ? -1 : at));
  now.forEach((r, i) => { if (pairs[i] < 0 && was[i] && !pairs.includes(i) && (isBlank(r.value) || isBlank(was[i].value))) pairs[i] = i; });
  const others = was.filter((_, i) => !pairs.includes(i));
  const gone = [...lateRows.filter((_, i) => owners[i] < 0), ...(n._calculatedExpr ? others : []), ...earlier.slice(was.length)]; // a calculation says itself which rows there are
  const rows = [
    ...now.map((r, i) => (pairs[i] < 0 ? r : { value: isBlank(r.value) ? was[pairs[i]].value : r.value, map: withTyped(n.children, was[pairs[i]].map, r.map) })),
    ...(n._calculatedExpr ? [] : others),
  ].filter((r, i) => i === 0 || !isBlank(r.value) || holdsAnswer(n.children, r.map));
  if (gone.length && rows.length) rows[0].map = { ...rows[0].map, [MEMORY]: { gone, paused: null } };
  return { [n.id]: rows.map((r) => r.value), [key]: rows.map((r) => r.map) };
}

// `map` with the answers somebody typed into `typed` in place of its own; entries of a nested repeat are added, not mixed.
function withTyped(nodes, map, typed) {
  const out = { ...map };
  const lay = (list) => {
    for (const n of list || []) {
      if (!isSubEntries(n) && givenByHand(n, typed, true)) {
        out[n.id] = typed[n.id];
        if (typed[BASELINE]?.[n.id]) out[BASELINE] = { ...out[BASELINE], [n.id]: typed[BASELINE][n.id] };
      }
      if (!hasEntries(n)) lay(n.children);
      else if (!holdsTyped([n], typed) && !(n._calculatedExpr && isSubEntries(n) && !(typed[n.id] || []).every(isBlank))) continue;
      else if (isGroupEntries(n)) out[n.id] = [...typed[n.id].filter((m) => m && holdsTyped(n.children, m)), ...(map[n.id] || [])];
      else {
        Object.assign(out, joinRows(n, map, typed));
        if (typed[BASELINE]?.[n.id]) out[BASELINE] = { ...out[BASELINE], [n.id]: typed[BASELINE][n.id] };
      }
    }
  };
  lay(nodes);
  return out;
}

/** The sub-answer maps of a repeating question once `after` is in place of `before`: they stay with the value they were given for.
 *  `computed`: rows of a calculation, where a new value in the place of one that is gone is that row recalculated -
 *  with as many rows as before, or with more when none kept its value.
 *  `remember`: an expression gives the rows, so what finds no row now is kept until its value returns.
 *  `dropped`: whether typed sub-answers found no row. */
export function realignRows(node, before, maps, after, { computed = false, remember = false } = {}) {
  const rows = Array.from({ length: Math.max(before.length, maps.length) }, (_, i) => before[i]);
  if (JSON.stringify(rows) === JSON.stringify(after)) return { maps: after.map((_, i) => maps[i] || {}), dropped: false };
  const now = { rows, maps: rows.map((_, i) => withoutMemory(maps[i]) || {}) };
  const memories = remember ? maps.map((m) => m?.[MEMORY]).filter(Boolean) : [];
  let gone = memories.flatMap((m) => m.gone);
  let paused = memories.find((m) => m.paused)?.paused ?? null;
  let lost = [];
  const lose = (from, kept) => from.rows.forEach((value, at) => {
    if (!kept(at) && holdsAnswer(node.children, from.maps[at] || {})) lost.push({ value, map: from.maps[at], at });
  });
  const wasBlank = rows.every(isBlank);
  if (paused && !wasBlank) { lose(paused, () => false); gone = [...lost, ...gone]; lost = []; paused = null; }

  let out;
  if (after.every(isBlank)) {
    out = after.map((_, i) => (isBlank(rows[i]) && now.maps[i]) || {});
    if (wasBlank) lose(now, (at) => at < after.length);
    else if (remember) paused = now;
    else lose(now, (at) => isBlank(rows[at]) && at < after.length);
  } else {
    const former = paused ?? now;
    const from = matchAnswers(former.rows, after);
    const open = after.flatMap((v, i) => (from[i] < 0 && !isBlank(v) ? [i] : []));
    const back = new Map();
    matchAnswers(gone.map((g) => g.value), open.map((i) => after[i])).forEach((at, k) => { if (at >= 0) back.set(open[k], gone[at]); });
    const taken = new Set(from);
    const sameRow = computed && (former.rows.length === after.length || (after.length > former.rows.length && !back.size && from.every((at) => at < 0)));
    after.forEach((v, i) => {
      if (from[i] >= 0 || back.has(i)) return;
      if (!taken.has(i) && i < former.rows.length && (isBlank(former.rows[i]) || (sameRow && !isBlank(v)))) { from[i] = i; return; }
      const waiting = gone.find((g) => isBlank(g.value) && g.at === i); // typed in a row that had no value yet
      if (waiting) back.set(i, waiting);
    });
    const used = new Set(from);
    const laidOver = (i) => isBlank(rows[i]) && (paused || back.has(i)); // typed while the row had no value: it goes to the value that came back
    out = after.map((_, i) => {
      const map = former.maps[from[i]] ?? back.get(i)?.map ?? {};
      return laidOver(i) ? withTyped(node.children, map, now.maps[i] || {}) : map;
    });
    lose(former, (at) => used.has(at) || (former === now && back.has(at) && laidOver(at)));
    if (paused) lose(now, (at) => at < after.length);
    const restored = new Set(back.values());
    gone = gone.filter((g) => !restored.has(g));
    paused = null;
  }
  gone = [...lost, ...gone];
  if (remember && (gone.length || paused)) out[0] = { ...out[0], [MEMORY]: { gone, paused } };
  return { maps: out, dropped: lost.some((l) => holdsTyped(node.children, l.map)) };
}
