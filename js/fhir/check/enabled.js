// "Check my form": which questions Show When leaves enabled for a set of answers — the same evaluation the preview uses.
import { evaluateNode, checklistIds } from '../../eval.js';
import { isSubEntries } from '../entries.js';

export const hasCondition = (n) => !!(n.enableWhen?.length || n.enableWhenExpression);

// A read-only answer store over the answers tried plus the values the calculations gave.
function storeOf(values, results) {
  return {
    getAll: (id) => {
      if (Object.hasOwn(values, id)) return values[id].filter((v) => v !== undefined);
      const calc = results[id];
      return calc === undefined || calc === null || calc === '' ? [] : [calc].flat(); // one per row of a repeating calculation
    },
  };
}

/** @returns {{ off: Set<string>, on: Set<string> }} ids of the questions that are disabled / enabled. */
export function enabledState(tree, { values, results, fp, qr, envVars }) {
  const entries = [];
  const ctx = { answerStore: storeOf(values, results), fp, qr, envVars, lists: checklistIds(tree) };
  for (const n of tree) evaluateNode(n, ctx, entries);
  // the answers tried are those of the first entry, so the sub-items of a repeating question are read there
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.repeating && isSubEntries(e.node)) for (const ch of e.node.children) evaluateNode(ch, ctx, entries);
  }
  const off = new Set(entries.filter((e) => !e.visible || e.disabled).map((e) => e.node.id));
  const on = new Set(entries.filter((e) => e.visible && !e.disabled).map((e) => e.node.id));
  return { off, on };
}

const OPERATOR = { exists: 'has an answer' };
// A Show When condition as short text, for the report.
export function describeWhen(node, name) {
  const rows = (node.enableWhen ?? []).map((ew) => {
    const q = ew.answerQuantity;
    const value = ew.answerBoolean ?? ew.answerString ?? ew.answerInteger ?? ew.answerDecimal ?? ew.answerDate ?? ew.answerDateTime ?? ew.answerTime
      ?? ew.answerCoding?.code ?? ew.answerCoding?.display ?? ew.answerReference?.reference ?? (q ? [q.value, q.unit ?? q.code].filter((x) => x != null).join(' ') : '');
    return ew.operator === 'exists' ? `${name(ew.question)} ${ew.answerBoolean === false ? 'has no answer' : OPERATOR.exists}` : `${name(ew.question)} ${ew.operator} ${value}`;
  });
  return rows.join(node.enableBehavior === 'any' ? ' or ' : ' and ');
}
