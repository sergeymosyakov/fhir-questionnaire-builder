// ── Tree evaluation: enableWhen visibility ───────────────────────────────────────
// ctx: { answerStore, fp, qr, envVars } — the answers read, fhirpath + QuestionnaireResponse + variable env
// (fp, qr and envVars are needed only for enableWhenExpression)
import { fhirModel } from './fhir/fhir-model.js';
import { scopedQR } from './fhir/form-checks.js';
import { splitCodes } from './fhir/checklist-codec.js';
import { isCoded } from './fhir/open-choice-value.js';
import { carriesAnswer } from './fhir/qr-builder.js';
import { hasEntries, isSubEntries, entriesKey, entryCount, countEntries, subKey, answerRow } from './fhir/entries.js';

// Marks every node in a subtree as visible-but-disabled.
export function markAllDisabled(nodes, results) {
  for (const ch of nodes) {
    results.push({ node: ch, visible: true, ok: true, disabled: true });
    if (ch.children?.length) markAllDisabled(ch.children, results);
  }
}

function timeToSeconds(t) {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?$/.exec(t);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0) : NaN;
}

function compareNumbers(a, b, op) {
  switch (op) {
    case '=':  return a === b;
    case '!=': return a !== b;
    case '>':  return a > b;
    case '<':  return a < b;
    case '>=': return a >= b;
    case '<=': return a <= b;
  }
  return false;
}

// Compare a single value against one enableWhen condition.
// Exported so that base-node.js can reuse it for the condition audit tooltip.
// One ticked box, already decoded: compareValue must not split it again (a code may hold a comma).
class TickedCode {
  constructor(code) { this.code = code; }
  toJSON() { return this.code; }
}

export function compareValue(val, ew) {
  if (ew.operator === 'exists') {
    const hasVal = val !== undefined && val !== null && val !== '' && !val.incomplete; // a quantity entered in part is no answer
    return ew.answerBoolean !== false ? hasVal : !hasVal;
  }
  // Quantity answers: current value is a { value, unit } object; compare numerically
  // on the value, and (for =/≠) also match the unit code when the condition sets one.
  if (ew.answerQuantity !== undefined) {
    const q = ew.answerQuantity || {};
    const curRaw  = val && typeof val === 'object' ? val.value : val;
    const curNum  = curRaw === '' || curRaw === null || curRaw === undefined ? NaN : Number(curRaw); // unanswered is not 0
    const ansNum  = Number(q.value);
    const curUnit = val && typeof val === 'object' ? (val.unit || '') : '';
    const ansUnit = q.code || q.unit || '';
    const unitOk  = !ansUnit || String(curUnit) === String(ansUnit);
    switch (ew.operator) {
      case '=':  return curNum === ansNum && unitOk;
      case '!=': return !(curNum === ansNum && unitOk);
      case '>':  return curNum >  ansNum;
      case '<':  return curNum <  ansNum;
      case '>=': return curNum >= ansNum;
      case '<=': return curNum <= ansNum;
    }
    return false;
  }
  // A picked option compares by its code; a ticked one is already a single code, not an encoded list
  const ticked = val instanceof TickedCode;
  if (isCoded(val)) val = val.code;
  const temporalKey = ['answerDate', 'answerDateTime', 'answerTime'].find(k => ew[k] !== undefined);
  if (temporalKey) {
    const toNum = temporalKey === 'answerTime' ? timeToSeconds : Date.parse;
    const cur = val !== undefined && val !== null && val !== '' ? toNum(String(val)) : NaN;
    const ans = toNum(String(ew[temporalKey]));
    if (Number.isNaN(cur) || Number.isNaN(ans)) return ew.operator === '!=';
    return compareNumbers(cur, ans, ew.operator);
  }
  if (ew.answerReference !== undefined) {
    const cur = val && typeof val === 'object' ? val.reference : val;
    const same = (cur ?? '') === (ew.answerReference?.reference ?? '');
    if (ew.operator === '=')  return same;
    if (ew.operator === '!=') return !same;
    return false;
  }
  let answer;
  if      (ew.answerBoolean  !== undefined) answer = ew.answerBoolean;
  else if (ew.answerString   !== undefined) answer = ew.answerString;
  else if (ew.answerInteger  !== undefined) answer = ew.answerInteger;
  else if (ew.answerDecimal  !== undefined) answer = ew.answerDecimal;
  else if (ew.answerCoding)                 answer = ew.answerCoding.code || ew.answerCoding.display || '';
  else return false;
  // Numeric conditions compare numbers, so 1.0 equals 1
  if (typeof answer === 'number') {
    const cur = val === undefined || val === null || val === '' ? NaN : Number(val);
    if (Number.isNaN(cur)) return ew.operator === '!=';
    return compareNumbers(cur, answer, ew.operator);
  }
  // Coerce for consistent comparison (user values may be booleans or strings)
  const coerced = String(answer);
  let current = val !== undefined && val !== null ? String(val) : '';
  // A checklist keeps its selections in one encoded string: compare decoded codes, any selection may satisfy
  if (ew.answerCoding && !ticked && typeof val === 'string') {
    const codes = splitCodes(val);
    if (codes.length === 1) current = codes[0];
    else if (codes.length > 1 && current !== coerced) return codes.some(c => compareText(c, coerced, ew.operator));
  }
  return compareText(current, coerced, ew.operator);
}

function compareText(current, coerced, operator) {
  switch (operator) {
    case '=':  return current === coerced;
    case '!=': return current !== coerced;
    case '>':  return Number(current) > Number(coerced);
    case '<':  return Number(current) < Number(coerced);
    case '>=': return Number(current) >= Number(coerced);
    case '<=': return Number(current) <= Number(coerced);
  }
  return false;
}

// Evaluate one enableWhen condition against current form values.
// For repeating items: condition is met if ANY answer satisfies it (FHIR R4 spec).
// `path` scopes the read to the current repeating-group instance; falls back to
// the root scope when the referenced field is not present in the instance.
// The entries of `ref` a condition at `path` reads: its own entry of each repeat it shares with `ref`, every entry of the others.
function scopesOf(ref, path, ctx) {
  let scopes = [[]];
  for (const key of (ctx.repeats ||= repeatsAbove(ctx.tree)).get(ref) || []) {
    const seg = (path || []).find(s => s.id === key);
    scopes = scopes.flatMap(p => (seg ? [[...p, seg]] : Array.from({ length: countEntries(key, ctx.answerStore, p) }, (_, idx) => [...p, { id: key, idx }])));
  }
  return scopes;
}

export const checklistIds = (nodes, out = new Set()) => {
  for (const n of nodes || []) { if (n.itemType === 'checklist') out.add(n.id); checklistIds(n.children, out); }
  return out;
};

export function answersRead(ref, path, ctx) {
  const store = ctx.answerStore; // always the caller's store: a widget never reads the app's
  const lists = (ctx.lists ||= checklistIds(ctx.tree));
  // a check-box keeps its selections in one string: each is an answer of its own
  const each = (all) => (lists.has(ref) ? all.flatMap(v => (typeof v === 'string' && v ? splitCodes(v).map(c => new TickedCode(c)) : [v])) : all);
  if (!ctx.tree) {
    const all = store.getAll(ref, path);
    return each(all.length === 0 && path?.length ? store.getAll(ref) : all);
  }
  const own = (path || []).find(s => s.id === subKey(ref)); // inside its own entry a question means that answer
  return each(scopesOf(ref, path, ctx)
    .filter(p => !isOff(ref, p, ctx)) // a switched-off question has no answer
    .flatMap(p => store.getAll(ref, own ? [...p, own] : p)));
}

function checkOneEnableWhen(ew, path, ctx) {
  const all = answersRead(ew.question, path, ctx);
  if (all.length === 0) return compareValue(undefined, ew);
  return all.some(v => compareValue(v, ew));
}

// The expression that takes part in visibility: none when blank, or when it is not FHIRPath and rules decide.
export function visibilityExpression(node) {
  const expr = node.enableWhenExpression;
  if (!expr?.trim()) return '';
  const meta = node.enableWhenExpressionMeta;
  return node.enableWhen?.length && meta?.language && meta.of === expr ? '' : expr;
}

// Evaluate node visibility: enableWhen[] (standard R4, against values[]) and enableWhenExpression (SDC, FHIRPath);
// with both present both have to hold, with neither the node is visible. Beside rules, an expression that fails to run is set aside.
function isNodeVisible(node, ctx, path) {
  if (node.enableWhen && node.enableWhen.length) {
    const checks = node.enableWhen.map(ew => checkOneEnableWhen(ew, path, ctx));
    if (!(node.enableBehavior === 'any' ? checks.some(Boolean) : checks.every(Boolean))) return false;
  }
  const expression = visibilityExpression(node);
  if (expression && ctx.fp && ctx.qr) {
    try {
      const qr = scopedQR(ctx, path);
      const env = { resource: qr, ...(ctx.envVars || {}) };
      const result = ctx.fp.evaluate(qr, expression, env, fhirModel());
      return result[0] === true;
    } catch (e) {
      console.warn(`enableWhenExpression of "${node.id}" failed to evaluate:`, e.message);
      return !!node.enableWhen?.length;
    }
  }
  return true;
}

// ── Which questions are switched off ──
// One key per question and repeat entry, so a condition is read once however long the chain behind it is.
const instanceKey = (id, path) => `${path.map(s => `${s.id}#${s.idx}`).join('/')}:${id}`;
const sortedKeys = (set) => [...set].sort().join();

// linkId → the entry keys above it
function repeatsAbove(nodes, above = [], out = new Map()) {
  for (const n of nodes) {
    if (!out.has(n.id)) out.set(n.id, above);
    if (n.children?.length) repeatsAbove(n.children, hasEntries(n) ? [...above, entriesKey(n)] : above, out);
  }
  return out;
}

function isOff(id, path, ctx) {
  if (!ctx.off?.size) return false;
  const own = (ctx.repeats.get(id) || []).map(g => (path || []).find(s => s.id === g)).filter(Boolean);
  return ctx.off.has(instanceKey(id, own));
}

export const hasConditions = (nodes) => (nodes || []).some(n => n.enableWhen?.length || n.enableWhenExpression || hasConditions(n.children));
const countConditions = (nodes) => (nodes || []).reduce((sum, n) => sum + (n.enableWhen?.length || n.enableWhenExpression ? 1 : 0) + countConditions(n.children), 0);

/**
 * The evaluation context in which the switched-off questions have settled: their answers count neither for
 * conditions nor in the response expressions read. A question hidden by extension is not switched off.
 * @param {Function} response  path → a fresh response (the whole one for [], else that repeat entry)
 * @param {Function} variables response → variable environment
 */
export function settleEnablement(tree, answerStore, { fp, response, variables }) {
  const off = new Set();
  const ctx = { tree, answerStore, fp, off, repeats: repeatsAbove(tree), envVars: {}, qr: null };
  const conditional = hasConditions(tree);
  const mark = (nodes, path, parentOff) => {
    for (const node of nodes) {
      if (node._hidden) continue;
      const on = !parentOff && isNodeVisible(node, ctx, path);
      if (on) off.delete(instanceKey(node.id, path));
      else off.add(instanceKey(node.id, path));
      if (!node.children?.length) continue;
      if (!hasEntries(node)) { mark(node.children, path, !on); continue; }
      const count = entryCount(node, answerStore, path);
      for (let idx = 0; idx < count; idx++) mark(node.children, [...path, { id: entriesKey(node), idx }], !on);
    }
  };
  // a chain settles one link per pass at worst; conditions that contradict each other never do
  const passes = countConditions(tree) + 2;
  const seen = [];
  const read = () => {
    if (fp) {
      ctx.qr = pruneDisabled(response([]), ctx);
      ctx.envVars = variables(ctx.qr);
      const entries = new Map();
      ctx.qrFor = (path) => {
        const key = JSON.stringify(path);
        if (!entries.has(key)) entries.set(key, pruneDisabled(response(path), ctx, path));
        return entries.get(key);
      };
    }
  };
  for (let pass = 0; pass < passes; pass++) {
    const before = sortedKeys(off);
    read();
    if (!conditional) break;
    mark(tree, [], false);
    const after = sortedKeys(off);
    if (after === before) break;
    const again = seen.findIndex(s => s.signature === after);
    if (again >= 0) { // conditions that contradict each other: only what is off in every round stays off
      const rounds = seen.slice(again);
      for (const key of [...off]) if (!rounds.every(r => r.keys.has(key))) off.delete(key);
      read();
      break;
    }
    seen.push({ signature: after, keys: new Set(off) });
  }
  return ctx;
}

// Takes the items of switched-off questions out of a response (in place): FHIR keeps disabled items out of it.
// `entry` = the path an entry response was built for (it holds one entry of each repeating group on it).
export function pruneDisabled(qr, ctx, entry = []) {
  if (!ctx?.off?.size || !qr?.item) return qr;
  const walk = (items, nodes, path) => {
    for (const node of nodes) {
      const found = items.filter(i => i.linkId === node.id);
      if (!found.length) continue;
      if (ctx.off.has(instanceKey(node.id, path))) {
        for (const item of found) items.splice(items.indexOf(item), 1);
        continue;
      }
      if (!node.children?.length) continue;
      const under = (i) => {
        if (!hasEntries(node)) return path;
        const on = entry.find(s => s.id === entriesKey(node));
        return [...path, { id: entriesKey(node), idx: on ? on.idx : i }];
      };
      if (node.type === 'group') {
        found.forEach((item, i) => {
          if (!item.item) return;
          walk(item.item, node.children, under(i));
          if (!item.item.length) delete item.item; // FHIR JSON has no empty arrays
        });
        continue;
      }
      for (const item of found) {
        const answers = item.answer || [];
        answers.forEach((answer, i) => {
          if (!answer.item) return;
          walk(answer.item, node.children, under(answerRow.get(answer) ?? i));
          if (!answer.item.length) delete answer.item;
        });
        // a question whose only content was a switched-off sub-item is unanswered, not answered with nothing
        item.answer = answers.filter(a => Object.keys(a).some(k => k.startsWith('value')) || a.item?.some(carriesAnswer));
        if (!item.answer.length) delete item.answer;
      }
    }
  };
  walk(qr.item, ctx.tree, []);
  return qr;
}

export const offSignature = (ctx) => (ctx?.off ? sortedKeys(ctx.off) : '');

// A read-only condition (cqf-expression on readOnly): true while its FHIRPath is true. Not true (empty, error) means editable.
function isReadOnlyNow(node, ctx, path) {
  if (!node._readOnlyExpr || node._readOnly || node.itemType === 'display' || !ctx.fp || !ctx.qr) return false;
  try {
    const qr = scopedQR(ctx, path);
    return ctx.fp.evaluate(qr, node._readOnlyExpr, { resource: qr, ...(ctx.envVars || {}) }, fhirModel())[0] === true;
  } catch (e) {
    console.warn(`The read-only condition of "${node.id}" failed to evaluate:`, e.message);
    return false;
  }
}

// The most entries a calculated limit may ask for: a larger number would render that many rows at once.
export const OCCURS_CAP = 100;

// The fewest and most entries of a repeating item now: a limit that is a FHIRPath (cqf-expression on minOccurs / maxOccurs)
// is worked out from the answers (a non-negative whole number, else the written value is used).
export function occursOf(node, ctx, path) {
  const dynamic = (expr) => {
    if (!expr || !ctx?.fp || !ctx.qr) return undefined;
    try {
      const qr = scopedQR(ctx, path);
      const v = ctx.fp.evaluate(qr, expr, { resource: qr, ...(ctx.envVars || {}) }, fhirModel())[0];
      return Number.isInteger(v) && v >= 0 ? Math.min(v, OCCURS_CAP) : undefined;
    } catch (e) {
      console.warn(`A limit of "${node.id}" failed to evaluate:`, e.message);
      return undefined;
    }
  };
  return { min: dynamic(node._minOccursExpr) ?? node._minOccurs, max: dynamic(node._maxOccursExpr) ?? node._maxOccurs };
}

/** Whether a question or group is locked now by its own readOnly or its read-only condition. */
export const locksNow = (node, ctx, path) => !!node._readOnly || isReadOnlyNow(node, ctx, path);

// evaluateNode handles external conditions (enableWhen / enableWhenExpression).
// Form-value checks (calcFormOk) are applied separately in the preview renderer
// so that typing in a control does NOT trigger a full DOM rebuild on each input event.
// _insideHidden: true when a parent node carries questionnaire-hidden=true
export function evaluateNode(node, ctx, results, _insideHidden = false, path = [], locked = false) {
  const lockedHere = locked || (node.type === 'group' && locksNow(node, ctx, path)); // a locked group locks all beneath it
  // questionnaire-hidden: node (and all its descendants) are marked hidden.
  // calculatedExpression still runs; they are excluded from PASS/FAIL validation.
  if (node._hidden || _insideHidden) {
    const isRoot = !!node._hidden && !_insideHidden;
    const readOnly = lockedHere || (node.type === 'item' && isReadOnlyNow(node, ctx, path));
    const hiddenEntry = { node, visible: true, ok: true, hidden: true, hiddenRoot: isRoot, locked: lockedHere, readOnly };
    results.push(hiddenEntry);
    if (node.children?.length) {
      for (const ch of node.children) evaluateNode(ch, ctx, results, true, path, lockedHere);
    }
    return { ok: true, visible: true, hidden: true };
  }

  const visible = isNodeVisible(node, ctx, path);
  if (!visible) {
    const showDimmed = !!(node.enableWhen && node.enableWhen.length) || !!node.enableWhenExpression;
    results.push({ node, visible: false, ok: node.mandatory === false, showDimmed });
    if (showDimmed && node.children?.length) {
      markAllDisabled(node.children, results);
    }
    return { ok: node.mandatory === false, visible: false, showDimmed };
  }

  if (node.type === 'item') {
    results.push({ node, visible: true, ok: true, locked, readOnly: locked || isReadOnlyNow(node, ctx, path) });
    if (isSubEntries(node)) results.at(-1).repeating = true; // its sub-items are evaluated per answer, like a repeating group's
    else if (node.children?.length) {
      for (const ch of node.children) evaluateNode(ch, ctx, results, false, path, locked); // a question's own readOnly stays with it
    }
    return { ok: true, visible: true };
  }

  // Repeating group: children are evaluated & rendered per instance by
  // GroupNode._renderInstances (with the instance path), not in this flat pass.
  if (node.repeats) {
    results.push({ node, visible: true, ok: true, repeating: true, locked: lockedHere, readOnly: lockedHere });
    return { ok: true, visible: true };
  }

  // Group: push placeholder FIRST → group heading appears above children in preview
  const entry = { node, visible: true, ok: true, locked: lockedHere, readOnly: lockedHere };
  results.push(entry);

  const visKids = [];
  for (const ch of node.children) {
    const r = evaluateNode(ch, ctx, results, false, path, lockedHere);
    if (r.visible) visKids.push(r);
  }

  let groupOk;
  if (visKids.length === 0) {
    groupOk = node.mandatory === false || node.children.length > 0; // all of it hidden by conditions: nothing to answer
  } else {
    groupOk = visKids[0].ok;
    for (let i = 1; i < visKids.length; i++) {
      groupOk = node.logicWithParent === 'AND'
        ? groupOk && visKids[i].ok
        : groupOk || visKids[i].ok;
    }
  }
  entry.ok = groupOk;
  return { ok: groupOk, visible: true };
}
