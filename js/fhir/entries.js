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

// The answers somebody set in an entry, emptied ones and defaults chosen again included.
const TOUCHED = Symbol('touched');
export function touch(map, id) { map[TOUCHED] = { ...map[TOUCHED], [id]: true }; }

// Which values the sub-answers of one row belong to: { typed, seen, shrunk, back }.
// typed: the value they were typed for (null: there was none); seen: values the row had with them afterwards;
// shrunk: the value it has now is only what is left of one being erased; back: how they returned from memory, 'typed' or 'seen'.
const OWNER = Symbol('owner');
/** Called when a sub-answer is typed into the row of `value`. */
export function ownBy(map, value) { map[OWNER] = { typed: isBlank(value) ? null : value }; }
/** The user gave the row another value: its sub-answers go with it. */
export function disown(map) { if (map) delete map[OWNER]; }
/** The sub-answers were sent without a value, or with one nobody could read: they are not laid over those that come back for a value. */
export function ownByNone(map) { map[OWNER] = { ownerless: true }; }

const PICKED = new Set(['select', 'radio']);
const plain = (v) => String(v !== null && typeof v === 'object' ? v.value ?? v.code ?? v.reference ?? v.name ?? '' : v ?? '');
const isCode = (v) => v !== null && typeof v === 'object' && v.code !== undefined && v.value === undefined;
const grew = (from, to) => !isCode(from) && !isCode(to) && plain(to).length > plain(from).length && plain(to).includes(plain(from));
const same = (a, b) => matchAnswers([a], [b])[0] === 0;

// The sub-answers of a row whose value changed in place from `from` to `to`.
function followed(map, from, to, spelled) {
  if (isBlank(from) || isBlank(to)) return map;
  const { typed, seen = [], shrunk } = map[OWNER] ?? {};
  if (same(from, to)) return typed === null ? { ...map, [OWNER]: { typed: from } } : map; // it stayed while others changed: the value is complete
  if (typed === null && spelled(from, to)) return map; // still being typed: the value they were waiting for
  const settled = isBlank(typed) ? { typed: from, seen } : { typed, seen: shrunk || spelled(from, to) || same(typed, from) ? seen : [...seen, from].slice(-20) };
  return { ...map, [OWNER]: { ...settled, shrunk: spelled(to, from) } };
}
// Sub-answers back from memory do not go on to a value being typed over the one they came back for.
const stays = (map, from, to, spelled) => { const back = map[OWNER]?.back; return back === 'seen' || (back === 'typed' && spelled(from, to)); };

// Sub-answers whose value an expression no longer gives, kept with the first entry map in case it comes back; never exported: [{ value, map, at }].
const MEMORY = Symbol('memory');
const withoutMemory = (map) => { if (!map?.[MEMORY]) return map; const { [MEMORY]: _, ...rest } = map; return rest; };
const memoryOf = (maps) => (maps ?? []).flatMap((m) => m?.[MEMORY] ?? []);
/** Takes entry `idx` out; what it remembered for other values stays with the first one left. */
export function takeOutEntry(maps, idx) {
  const [out] = maps.splice(idx, 1);
  if (out?.[MEMORY]) maps[0] = { ...maps[0], [MEMORY]: [...out[MEMORY], ...memoryOf([maps[0]])] };
}
const owned = (g) => { const typed = g.map[OWNER]?.typed; return isBlank(typed) ? g.value : typed; };
const ownedLater = (g) => { const { typed, seen = [], shrunk } = g.map[OWNER] ?? {}; return isBlank(typed) ? [] : [...seen, ...(shrunk ? [] : [g.value])]; };

// The remembered sub-answers for the rows `open` of `after`: Map(row -> remembered), first those typed for the value, then those it only had.
function recalled(gone, after, open) {
  const back = new Map();
  const left = () => gone.filter((g) => !isBlank(g.value) && ![...back.values()].includes(g));
  const free = () => open.filter((i) => !back.has(i));
  for (const i of open) { const g = left().find((x) => x.at === i && same(owned(x), after[i])); if (g) back.set(i, g); } // equal values keep their order
  const [rest, rows] = [left(), free()];
  matchAnswers(rest.map(owned), rows.map((i) => after[i])).forEach((at, k) => { if (at >= 0) back.set(rows[k], rest[at]); });
  for (const i of free()) { const g = left().find((x) => ownedLater(x).some((v) => same(v, after[i]))); if (g) back.set(i, g); }
  return back;
}
const returned = (g, value) => ({ ...g.map, [OWNER]: { ...g.map[OWNER], typed: owned(g), shrunk: false, back: same(owned(g), value) ? 'typed' : 'seen' } });

/** The entry maps of a repeating item and the ones remembered with them. */
export const allEntries = (maps) => [maps || []].flat().flatMap((m) => (m && typeof m === 'object' ? [m, ...allEntries(memoryOf([m]).map((g) => g.map))] : []));
/** For a copy made key by key, which leaves the symbols behind; `each` copies a remembered map. */
export function copyMarks(from, to, each) {
  for (const mark of [BASELINE, TOUCHED, OWNER]) if (from[mark]) to[mark] = from[mark];
  if (from[MEMORY]) to[MEMORY] = from[MEMORY].map((g) => ({ ...g, map: each(g.map) }));
  return to;
}
// A copy of an entry map that later edits of either do not reach.
const separate = (v) => {
  if (Array.isArray(v)) return v.map(separate);
  return v !== null && typeof v === 'object' ? copyMarks(v, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, separate(x)])), separate) : v;
};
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
/** ... and with what somebody emptied or set to its default. */
const edited = (nodes, map) => someAnswer(nodes, map, (n, m) => givenByHand(n, m, true) || !!m[TOUCHED]?.[n.id]);
/** Whether somebody typed the sub-answers of a row without a value: those a response sent for none, before or now (`sent`), do not count. */
export const typedForNone = (node, map, sent = {}) => !!map && !map[OWNER]?.ownerless
  && someAnswer(node.children, map, (n, m) => !(m === map && Object.hasOwn(sent, n.id) && ![sent[n.id]].flat().some(isEmpty)) && givenByHand(n, m, true));
/** Whether typed sub-answers of `node` wait for a value, in a row or remembered. */
export const awaitsValue = (node, rows, maps) => [...maps.map((map, i) => ({ value: rows[i], map })), ...memoryOf(maps)]
  .some(({ value, map }) => isBlank(value) && typedForNone(node, map));
const holdsAnswer = (nodes, map) => someAnswer(nodes, map, (n, m) => n.type !== 'group' && !n._calculatedExpr && ![m[n.id]].flat().every(isEmpty));

// Rows typed into a nested repeating question, with those of `map` after them: only the same value joins two rows, so no sub-answer changes its owner.
function joinRows(n, map, typed) {
  const key = subKey(n.id);
  const given = !!n._calculatedExpr || givenByHand(n, typed, true);
  const read = (from) => Array.from({ length: Math.max(from[n.id]?.length || 0, from[key]?.length || 0) }, (_, i) => ({ value: from[n.id]?.[i], map: withoutMemory(from[key]?.[i]) || {} }));
  const was = read(map);
  const now = read(typed).map((r) => (given || edited(n.children, r.map) ? r : { value: undefined, map: {} })); // a default nobody used is no row
  // what was remembered beside the typed rows belongs to the earlier row of the same value, if there is one
  const earlier = [...was, ...memoryOf(map[key]).map((g) => ({ ...g }))];
  const late = memoryOf(typed[key]).filter((r) => !isBlank(r.value) || holdsAnswer(n.children, r.map));
  const owners = matchAnswers(earlier.map((r) => ('at' in r ? owned(r) : r.value)), late.map(owned)).map((at, i) => (isBlank(late[i].value) ? -1 : at));
  late.forEach((r, i) => { if (owners[i] >= 0) earlier[owners[i]].map = withTyped(n.children, earlier[owners[i]].map, r.map); });
  const pairs = matchAnswers(was.map((r) => r.value), now.map((r) => r.value)).map((at, i) => (isBlank(now[i].value) ? -1 : at));
  now.forEach((r, i) => { if (pairs[i] < 0 && was[i] && !pairs.includes(i) && (isBlank(r.value) || isBlank(was[i].value))) pairs[i] = i; });
  const others = was.filter((_, i) => !pairs.includes(i));
  const gone = [...late.filter((_, i) => owners[i] < 0), ...(n._calculatedExpr ? others : []), ...earlier.slice(was.length)]; // a calculation says itself which rows there are
  const rows = [
    ...now.map((r, i) => (pairs[i] < 0 ? r : { value: isBlank(r.value) ? was[pairs[i]].value : r.value, map: withTyped(n.children, was[pairs[i]].map, r.map) })),
    ...(n._calculatedExpr ? [] : others),
  ].filter((r, i) => i === 0 || !isBlank(r.value) || holdsAnswer(n.children, r.map));
  if (gone.length && rows.length) rows[0].map = { ...rows[0].map, [MEMORY]: gone };
  return { [n.id]: rows.map((r) => r.value), [key]: rows.map((r) => r.map) };
}

// Whether everything answered by hand in `a` is answered in `b` too.
const within = (nodes, a, b) => (nodes || []).every((n) => {
  const own = !givenByHand(n, a, true) || !matchAnswers(answered(b[n.id]), answered(a[n.id])).includes(-1);
  if (!hasEntries(n)) return own && within(n.children, a, b);
  return own && (a[entriesKey(n)] || []).every((m) => !m || !holdsTyped(n.children, m) || (b[entriesKey(n)] || []).some((x) => x && within(n.children, m, x)));
});

// Entries typed into a nested repeating group, then those of `map`: two are one when either says all the other says.
function joinEntries(nodes, stored, typed) {
  const left = new Set(stored);
  const holds = (m) => !!m && holdsTyped(nodes, m);
  const now = typed.filter(holds);
  const pairs = new Map();
  for (const fits of [(a, b) => within(nodes, a, b) && within(nodes, b, a), (a, b) => within(nodes, a, b), (a, b) => within(nodes, b, a)]) {
    for (const m of now) {
      const mate = pairs.has(m) ? null : [...left].find((x) => holds(x) && fits(m, x));
      if (mate) { pairs.set(m, mate); left.delete(mate); }
    }
  }
  return [...now.map((m) => (pairs.has(m) ? withTyped(nodes, pairs.get(m), m) : m)), ...[...left].filter((m) => !now.length || (m && holdsAnswer(nodes, m)))];
}

// Rows typed into a repeating question, then those of `map` that are not among them.
function joinAnswers(typed, stored) {
  const now = answered(typed);
  const again = matchAnswers(answered(stored), now);
  return [...now, ...answered(stored).filter((_, i) => !again.includes(i))];
}

// `map` with the answers somebody typed into `typed` in place of its own; those of a repeat are added.
function withTyped(nodes, map, typed) {
  const out = { ...map };
  const lay = (list) => {
    for (const n of list || []) {
      if (!isSubEntries(n) && (givenByHand(n, typed, true) || typed[TOUCHED]?.[n.id])) {
        const many = n.repeats && n.supportsRepeat?.() && !n._calculatedExpr;
        out[n.id] = many ? joinAnswers(typed[n.id], map[n.id]) : typed[n.id];
        touch(out, n.id);
        if (typed[BASELINE]?.[n.id]) out[BASELINE] = { ...out[BASELINE], [n.id]: typed[BASELINE][n.id] };
      }
      if (!hasEntries(n)) lay(n.children);
      else if (!edited([n], typed) && !(n._calculatedExpr && isSubEntries(n) && !(typed[n.id] || []).every(isBlank))) continue;
      else if (isGroupEntries(n)) out[n.id] = joinEntries(n.children, map[n.id] || [], typed[n.id] || []);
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
 *  `inPlace(i)`: row i is known to be the same one as before.
 *  `dropped`: whether typed sub-answers found no row. */
export function realignRows(node, before, maps, after, { computed = false, remember = false, inPlace = () => false } = {}) {
  const rows = Array.from({ length: Math.max(before.length, maps.length) }, (_, i) => before[i]);
  if (JSON.stringify(rows) === JSON.stringify(after)) return { maps: after.map((_, i) => maps[i] || {}), dropped: false };
  const now = rows.map((_, i) => withoutMemory(maps[i]) || {});
  const spelled = (a, b) => !PICKED.has(node.itemType) && grew(a, b); // a code picked from a list is never half typed
  const gone = remember ? memoryOf(maps) : [];
  const from = matchAnswers(rows, after).map((at, i) => (!isBlank(after[i]) ? at : i < rows.length && isBlank(rows[i]) ? i : -1)); // rows without a value are the same row only in the same place
  // of rows with equal values each keeps its place while their number is the same; when there are fewer, the one that holds something stays
  after.forEach((v, i) => {
    if ((after.length !== rows.length && !inPlace(i)) || isBlank(v) || from[i] === i || JSON.stringify(rows[i]) !== JSON.stringify(v)) return;
    const holder = from.indexOf(i);
    if (holder >= 0) from[holder] = from[i];
    from[i] = i;
  });
  const spare = after.length >= rows.length ? [] : rows.flatMap((_, at) => (!from.includes(at) && holdsAnswer(node.children, now[at]) ? [at] : []));
  from.forEach((at, i) => {
    const other = at < 0 || inPlace(i) || isBlank(after[i]) || !spare.length || holdsAnswer(node.children, now[at]) ? -1 : spare.findIndex((k) => same(rows[k], after[i]));
    if (other >= 0) from[i] = spare.splice(other, 1)[0];
  });
  const back = recalled(gone, after, after.flatMap((v, i) => (from[i] < 0 && !isBlank(v) ? [i] : [])));
  const taken = new Set(from);
  const sameRow = computed && (rows.length === after.length || (after.length > rows.length && !back.size && from.every((at) => at < 0)));
  after.forEach((v, i) => {
    if (from[i] >= 0 || back.has(i)) return;
    if (!taken.has(i) && i < rows.length && (isBlank(rows[i]) || (sameRow && !isBlank(v) && !stays(now[i], rows[i], v, spelled)))) { from[i] = i; return; }
    const waiting = gone.find((g) => isBlank(g.value) && g.at === i && (isBlank(v) || !g.map[OWNER]?.ownerless)); // typed in a row that had no value yet
    if (waiting) back.set(i, waiting);
  });
  const used = new Set(from);
  // typed while the row had no value, or while its value was still being typed: it goes to the value that came back
  const laidOver = (i) => back.has(i) && !used.has(i) && i < rows.length && !now[i][OWNER]?.ownerless && (isBlank(rows[i]) || (now[i][OWNER]?.typed === null && spelled(rows[i], after[i])));
  const out = after.map((v, i) => {
    if (from[i] >= 0) return followed(now[from[i]] ?? {}, rows[from[i]], v, spelled);
    if (!back.has(i)) return {};
    const map = isBlank(back.get(i).value) ? back.get(i).map : returned(back.get(i), v);
    if (!laidOver(i)) return map;
    const joined = withTyped(node.children, map, now[i]);
    return now[i][OWNER]?.typed === null ? { ...joined, [OWNER]: { typed: v, back: 'typed' } } : joined; // what was typed belongs to this value alone
  });
  const lost = rows.flatMap((value, at) => (used.has(at) || laidOver(at) || !holdsAnswer(node.children, now[at]) ? [] : [{ value, map: now[at], at }]));
  const restored = new Set(back.values());
  // shown again for another value than they were typed for, and changed there: the first value keeps its own
  const first = [...back].filter(([i, g]) => laidOver(i) && now[i][OWNER]?.typed === null && !isBlank(g.value) && !same(owned(g), after[i]))
    .map(([, g]) => ({ ...g, value: owned(g), map: { ...separate(g.map), [OWNER]: { typed: owned(g) } } }));
  const kept = [...lost, ...first, ...gone.filter((g) => !restored.has(g))];
  if (remember && kept.length) out[0] = { ...out[0], [MEMORY]: kept };
  return { maps: out, dropped: lost.some((l) => holdsTyped(node.children, l.map)) };
}
