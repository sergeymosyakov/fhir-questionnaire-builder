// ── FHIRPath calculatedExpression evaluation ──────────────────────────────────
// Evaluates all readOnly calc nodes in the tree and writes results to values[].

import { hasEntries, entriesKey, subOwner, answerRow, isGroupEntries, subKey, isSubEntries, continuedRows, setBaseline, rowsKey } from './entries.js';
import { initialRows } from './open-choice-value.js';
import { buildDepGraph, detectCycles, topoOrder } from './dep-graph.js';
import { buildAnswer, buildQR, buildSubItems } from './qr-builder.js';
import { fhirModel } from './fhir-model.js';
import { joinCodes } from './checklist-codec.js';

// FHIRPath words this one for programmers; a form author needs to know what to change.
const why = (e) => (/asynchronous function "weight"/.test(e.message)
  ? 'weight() / ordinal() found no score in this form for a chosen code: give its option a weight (itemWeight) or list the code in a contained code system'
  : e.message);

// Pre-compute questionnaire-level SDC variables into an environment object.
// Variables are evaluated in order; later ones may reference earlier ones via %name.
export function buildVarEnv(variables, qr, fp, questionnaire) {
  const env = questionnaire ? { questionnaire } : {}; // %questionnaire: weight() and ordinal() look the scores up in it
  for (const v of variables) {
    if (!v.name || !v.expression) continue;
    try {
      const result = fp.evaluate(qr, v.expression, { resource: qr, ...env, whole: qr }, fhirModel());
      env[v.name] = Array.isArray(result) && result.length === 1 ? result[0] : result;
    } catch (_e) { /* skip variables whose expression fails */ }
  }
  return env;
}

/** Variable environment plus `%whole`, the whole response (a rule inside a repeat sees only its entry through %resource); the name is reserved. */
export const withWhole = (env, qr) => ({ ...env, whole: qr });

// Flatten a tree of nodes into { id → node }.
function indexNodes(nodes, map = new Map()) {
  for (const node of nodes) {
    map.set(node.id, node);
    if (node.children?.length) indexNodes(node.children, map);
  }
  return map;
}

// Flatten a FHIR Questionnaire item tree into { linkId → fhirItem }, walking
// both nested item[] and answer[].item[].
function indexFhirItems(items, map = new Map()) {
  for (const it of items || []) {
    if (it.linkId) map.set(it.linkId, it);
    if (Array.isArray(it.item)) indexFhirItems(it.item, map);
    if (Array.isArray(it.answer)) {
      for (const a of it.answer) if (Array.isArray(a.item)) indexFhirItems(a.item, map);
    }
  }
  return map;
}

// Flatten a QuestionnaireResponse item tree into { linkId → qrItem } (references
// into the live QR so updates propagate to subsequent FHIRPath evaluations).
function indexQrItems(items, map = new Map()) {
  for (const it of items || []) {
    if (it.linkId) map.set(it.linkId, it);
    if (Array.isArray(it.item)) indexQrItems(it.item, map);
    if (Array.isArray(it.answer)) {
      for (const a of it.answer) if (Array.isArray(a.item)) indexQrItems(a.item, map);
    }
  }
  return map;
}

// Repeating groups above each node, outermost first: id → [groupId, …] (only nodes that sit inside one).
function repeatAncestors(nodes, split, above = [], map = new Map()) {
  for (const n of nodes) {
    if (above.length) map.set(n.id, above);
    if (n.children?.length) repeatAncestors(n.children, split, split(n) ? [...above, entriesKey(n)] : above, map);
  }
  return map;
}

// Every combination of entries of the nested repeating groups: [{ path: [{ id, idx }], scope }], scope = that entry's answer map.
function entriesOf(values, groupIds) {
  let found = [{ path: [], scope: values }];
  for (const g of groupIds) {
    found = found.flatMap(({ path, scope }) => {
      let arr = Object.hasOwn(scope, g) ? scope[g] : undefined;
      const owner = subOwner(g);
      // every value of a question has an entry, also one nobody touched: there is always a first row on screen
      if (owner) {
        const rows = [scope[owner]].flat().length;
        arr = scope[g] = Array.from({ length: Math.max(1, rows) }, (_, i) => arr?.[i] || {});
      }
      if (!Array.isArray(arr)) return [];
      return arr.flatMap((inst, idx) => (inst && typeof inst === 'object' && !Array.isArray(inst) ? [{ path: [...path, { id: g, idx }], scope: inst }] : []));
    });
  }
  return found;
}

// The answer tree with every repeating group on `path` reduced to the one entry, so expressions see only that entry.
function scopeValues(values, path) {
  const root = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Array.isArray(v) ? v : [v]])); // a calc outside the group stored a bare value
  let cur = root;
  for (const { id, idx } of path) {
    const entry = { ...cur[id]?.[idx] };
    cur[id] = [entry];
    const owner = subOwner(id);
    if (owner && cur[owner]) cur[owner] = [cur[owner][idx]];
    cur = entry;
  }
  return root;
}

/** Copy of an answer map that later edits to the store cannot reach (arrays and plain objects copied, leaves shared). */
export const answersSnapshot = (v) => {
  if (Array.isArray(v)) return v.map(answersSnapshot);
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, answersSnapshot(x)]));
  return v;
};

/** QuestionnaireResponse holding only the entry at `path` of each repeating group on it. */
export const entryQR = (base, values, resolve, path, prune = (qr) => qr) => prune(buildQR(base, scopeValues(values, path), resolve, { itemText: true }), path);

function findQrItem(items, id) {
  for (const it of items || []) {
    if (it.linkId === id) return it;
    const sub = findQrItem(it.item ?? it.answer?.[0]?.item, id);
    if (sub) return sub;
  }
  return null;
}

function findQrItems(items, id) {
  const out = [];
  for (const it of items || []) {
    if (it.linkId === id) out.push(it);
    else out.push(...findQrItems(it.item ?? it.answer?.[0]?.item, id));
  }
  return out;
}

// The QR item for `id` inside the entry at `path` of the full response.
function qrItemAt(qr, path, id) {
  let items = qr.item;
  for (const { id: g, idx } of path) {
    const owner = subOwner(g);
    const entry = owner
      ? findQrItems(items, owner)[0]?.answer?.find((a, i) => (answerRow.get(a) ?? i) === idx)
      : findQrItems(items, g).find((it, i) => (answerRow.get(it) ?? i) === idx);
    if (!entry) return null;
    items = entry.item;
  }
  return findQrItem(items, id);
}

// Writes a computed value (one, or one per row) into a QR item. `from`: the earlier row whose nested answers each row keeps (default: the same).
// Returns whether a new row got sub-items: switched-off ones among them have to be pruned.
function writeAnswer(qrItem, fhirItem, value, from) {
  const earlier = new Map((qrItem.answer || []).map((a, i) => [answerRow.get(a) ?? i, a.item]));
  let grew = false;
  const answers = [value].flat().flatMap((v, i) => {
    const answer = buildAnswer(fhirItem, v);
    if (!answer) return [];
    // a new row gets its sub-items unanswered: a calculation of the same pass may answer them
    const kept = earlier.get(from ? from[i] : i);
    const item = kept ?? buildSubItems(fhirItem, { itemText: true });
    if (item.length) answer.item = item;
    if (!kept && item.length) grew = true;
    answerRow.set(answer, i);
    return [answer];
  });
  if (answers.length) qrItem.answer = answers;
  else delete qrItem.answer;
  return grew;
}

// Other rows are about to be written: sub-answers stay with the value they were given for. Returns the earlier row of each.
function realignSubEntries(node, map, value, computed = false) {
  const key = subKey(node.id);
  if (!isSubEntries(node) || !map[key]) return undefined;
  const from = continuedRows([map[node.id]].flat(), [value].flat(), computed);
  const maps = map[key];
  map[key] = from.map((at) => maps[at] || {});
  return from;
}

// A repeating question gets one row per result; anything else takes what coerceResult makes of them.
function rowsResult(node, found) {
  const result = !Array.isArray(found) ? found : found.filter((v) => typeof v !== 'number' || Number.isFinite(v)); // the logarithm of 0 is no answer
  const many = node.repeats && node.itemType !== 'checklist' && node.itemType !== 'checkbox' && result.length > 1;
  return many ? result.map(v => resultScalar(node, v)) : coerceResult(node, result);
}

const CHOICE_TYPES = new Set(['select', 'radio', 'open-choice', 'checklist']);

// One FHIRPath result element as the value its answer control stores (Coding → code,
// Quantity → { value, unit }, Reference → { reference }); String(object) would give "[object Object]".
function resultScalar(node, v) {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'object') {
    // a number answering a quantity takes the question's unit
    if (node.itemType === 'quantity' && typeof v === 'number') return { value: String(v), unit: node.quantityUnit || '' };
    return String(v);
  }
  // open-choice: a Coding result is a picked option; a plain string stays free text
  if (node.itemType === 'open-choice' && v.code !== undefined) {
    return { code: String(v.code), ...(v.display ? { display: String(v.display) } : {}), ...(v.system ? { system: String(v.system) } : {}) };
  }
  if (node.itemType === 'reference') {
    return { reference: String(v.reference ?? ''), ...(v.display ? { display: String(v.display) } : {}) };
  }
  if (node.itemType === 'quantity') {
    return { value: v.value, unit: v.code || v.unit || '', ...(v.system && v.code ? { system: v.system, code: v.code } : {}) };
  }
  // A Coding answers choice items by code; a Quantity answers numeric/text items by value
  if (CHOICE_TYPES.has(node.itemType) && v.code !== undefined) return String(v.code);
  if (v.value !== undefined) return String(v.value);
  return v.code !== undefined ? String(v.code) : '';
}

// Coerce a raw FHIRPath result into the value stored in values[] for a node.
function coerceResult(node, result) {
  if (node.itemType === 'checkbox') {
    return result[0] === true || result[0] === 'true';
  }
  if (!Array.isArray(result)) return '';
  if (node.itemType === 'reference' || node.itemType === 'quantity' || node.itemType === 'open-choice') {
    return result.length ? resultScalar(node, result[0]) : '';
  }
  const scalars = result.map(v => resultScalar(node, v));
  // a checklist keeps all selections in one encoded row; a single answer takes the first result
  return node.itemType === 'checklist' ? joinCodes(scalars) : (scalars[0] ?? '');
}

// The rows of a calculated repeating question come before the calculations inside them, unless they are made from those or wait for a circle.
function calcOrder(nodes, variables = []) {
  const graph = buildDepGraph(nodes, variables);
  const reads = (from, to, seen = new Set()) => [...(graph.edges.get(from) || [])].some((id) => id === to || (!seen.has(id) && reads(id, to, seen.add(id))));
  const all = [...indexNodes(nodes).values()];
  const circles = [...new Set(detectCycles(graph).flat())];
  const waits = (id) => circles.some((c) => c === id || reads(id, c));
  for (const row of all.filter((n) => n._calculatedExpr && isSubEntries(n) && !waits(n.id))) {
    for (const { id, _calculatedExpr } of indexNodes(row.children).values()) {
      if (_calculatedExpr && !reads(row.id, id)) graph.edges.get(id).add(row.id);
    }
  }
  return topoOrder(graph).order;
}

// Evaluate all readOnly calculatedExpression nodes and write results to values[].
//
// Nodes are evaluated in topological dependency order so that calc chains
// (A → B → C) resolve correctly regardless of their order in the tree. When the
// raw Questionnaire `base` is supplied, each computed value is written back into
// the QuestionnaireResponse so dependent expressions read the fresh value within
// the same pass. Circular dependencies are evaluated best-effort in tree order.
//
// Pass a `cachedCtx` object (built by `buildCalcCache`) to avoid rebuilding the
// dependency graph and node index on every call — those are stable as long as
// the questionnaire structure doesn't change.
// `subEntries: false` = the values passed to evalCalcNodes hold no answers (Check my form), so sub-items of a repeating question are computed at the root.
export function buildCalcCache(nodes, variables = [], { subEntries = true } = {}) {
  return {
    nodeMap: indexNodes(nodes),
    order:   calcOrder(nodes, variables),
    repeatAnc: repeatAncestors(nodes, subEntries ? hasEntries : isGroupEntries),
  };
}

export function evalCalcNodes(nodes, qr, fp, values, envVars = {}, base = null, cachedCtx = null, resolve = undefined, errors = null, prune = (q) => q) {
  const env = { resource: qr, ...envVars };
  const nodeMap = cachedCtx?.nodeMap || indexNodes(nodes);
  const order   = cachedCtx?.order   || calcOrder(nodes);
  const repeatAnc = cachedCtx?.repeatAnc || repeatAncestors(nodes, hasEntries);

  // Maps used to write computed values back into the live QR (only when base known).
  const fhirMap = base ? indexFhirItems(base.item) : null;
  const qrMap   = fhirMap ? indexQrItems(qr.item) : null;

  for (const id of order) {
    const node = nodeMap.get(id);
    // Evaluated regardless of readOnly — a non-readOnly calc field can be
    // overwritten by the user (validate.js already warns about this).
    if (!node || !node._calculatedExpr) continue;
    // Inside a repeating group the value is computed per entry, from that entry's answers.
    const entries = base && repeatAnc.has(id) ? entriesOf(values, repeatAnc.get(id)) : [];
    if (entries.length) {
      const fhirItem = fhirMap.get(id);
      for (const { path, scope } of entries) {
        try {
          const own = entryQR(base, values, resolve, path, prune); // rebuilt each time so it holds every value written so far
          const value = rowsResult(node, fp.evaluate(own, node._calculatedExpr, { ...env, resource: own }, fhirModel()));
          const from = realignSubEntries(node, scope, value, true);
          scope[id] = [value].flat();
          setBaseline(scope, id, scope[id]);
          if (fhirItem) {
            const mainItem = qrItemAt(qr, path, id);
            if (mainItem && writeAnswer(mainItem, fhirItem, value, from)) prune(qr);
          }
        } catch (e) {
          errors?.set(id, why(e)); // the value stays as it was; the form shows why
        }
      }
      continue;
    }
    try {
      const result = fp.evaluate(qr, node._calculatedExpr, env, fhirModel());
      const value = rowsResult(node, result);
      const from = realignSubEntries(node, values, value, true);
      values[node.id] = value;
      // Propagate into the live QR so downstream calc nodes see the new value.
      if (qrMap && fhirMap) {
        const qrItem = qrMap.get(node.id);
        const fhirItem = fhirMap.get(node.id);
        if (qrItem && fhirItem && writeAnswer(qrItem, fhirItem, value, from)) prune(qr);
      }
    } catch (e) {
      errors?.set(id, why(e));
    }
  }
}

// Evaluate sdc-questionnaire-initialExpression on all nodes and write to values[].
// Called once on form load and on manual re-init (↺ button in Variables panel).
// `cqlValues` (nodeId -> value) carries pre-resolved text/cql-identifier results —
// see js/fhir/sdc-cql-eval.js; CQL execution is async and runs before this (sync) pass.
const hasInitialExpr = (nodes) => nodes.some(n => n._initialExpr || n._initialExprLanguage === 'text/cql-identifier' || hasInitialExpr(n.children || []));

// `written` (linkId → what this pass put there last) keeps it from overwriting an answer the form got from elsewhere:
// typed, loaded or populated. Without it every result is written.
export function evalInitialExprNodes(nodes, qr, fp, values, envVars = {}, cqlValues = {}, errors = null, written = null, entry = '') {
  const put = (node, value) => {
    if (written) {
      const at = entry + node.id;
      const now = rowsKey(values[node.id]);
      const ownRows = written.has(at) ? now === written.get(at)
        : now === '[]' || now === rowsKey(initialRows(node));
      if (!ownRows) return;
      written.set(at, rowsKey(value));
    }
    // nothing to give and nothing there: rows added by hand, and what was typed under them, stay
    if (isSubEntries(node) && rowsKey(value) === '[]' && rowsKey(values[node.id]) === '[]') return;
    realignSubEntries(node, values, value);
    values[node.id] = entry && !Array.isArray(value) ? [value] : value; // an entry map holds rows
    if (entry) setBaseline(values, node.id, value);
  };
  const env = { resource: qr, ...envVars };
  for (const node of nodes) {
    if (node._initialExprLanguage === 'text/cql-identifier') {
      if (Object.hasOwn(cqlValues, node.id)) put(node, cqlValues[node.id]);
    } else if (node._initialExpr) {
      try {
        const result = fp.evaluate(qr, node._initialExpr, env, fhirModel());
        put(node, rowsResult(node, result));
      } catch (e) {
        errors?.set(node.id, why(e));
      }
    }
    if (!node.children?.length) continue;
    if (!hasEntries(node)) {
      evalInitialExprNodes(node.children, qr, fp, values, envVars, cqlValues, errors, written, entry);
    } else if (hasInitialExpr(node.children)) {
      const key = entriesKey(node);
      const count = Math.max(1, (node.type === 'group' ? values[key] : [values[node.id]].flat())?.length || 0);
      values[key] = Array.from({ length: count }, (_, i) => ({ ...values[key]?.[i] }));
      values[key].forEach((map, i) => evalInitialExprNodes(node.children, qr, fp, map, envVars, cqlValues, errors, written, `${entry}${key}#${i}/`));
    }
  }
}

