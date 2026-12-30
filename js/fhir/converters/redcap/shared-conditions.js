// ── Conditions of groups: REDCap has them on fields only ──
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';
import { isHiddenExt } from './action-tags.js';

const LOGIC = APP_URL.redcapNs + 'branching-logic';
const isExpression = (e) => e?.url === FHIR.enableWhenExpression;
export const expressionOf = (item) => item.extension?.find(isExpression)?.valueExpression?.expression;
const isAll = (item) => item.enableWhen.length === 1 || item.enableBehavior !== 'any';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** An item with the conditions of the groups (and questions) it lies in: { parts } joined with "and", each { enableWhen, enableBehavior } or { expression, language }. */
export function conditionsOf(item, above = []) {
  const parts = [];
  for (const it of [...above, item]) {
    if (it.enableWhen?.length) {
      const last = parts.at(-1);
      if (last?.enableWhen && isAll(last) && isAll(it)) {
        last.enableWhen.push(...it.enableWhen.filter((w) => !last.enableWhen.some((x) => same(x, w))));
        last.enableBehavior = 'all';
      } else parts.push({ enableWhen: [...it.enableWhen], enableBehavior: it.enableBehavior, of: it });
    }
    const expression = expressionOf(it);
    if (expression && !parts.some((p) => p.expression === expression)) parts.push({ expression, of: it });
  }
  return parts;
}

/** What every field of a section or form has in common says it of the group: REDCap hides a header with all its fields. One field alone keeps its own. */
export function liftShared(items) {
  for (const group of items) if (group.type === 'group') { liftShared(group.item ?? []); liftGroup(group); }
}

const without = (item, test) => { item.extension = item.extension.filter((e) => !test(e)); if (!item.extension.length) delete item.extension; };
/** The same for one group. */
export function liftGroup(group) {
  const inside = group.item ?? [];
  if (inside.length < 2) return;
  const expression = expressionOf(inside[0]);
  const plain = (i) => !i.enableWhen?.length;
  if (expression && inside.every((i) => plain(i) && expressionOf(i) === expression)) {
    (group.extension ??= []).push(...inside[0].extension.filter((e) => isExpression(e) || e.url === LOGIC));
    for (const i of inside) without(i, isExpression);
  } else if (inside.every((i) => i.enableWhen?.length && isAll(i))) {
    let shared = 0;
    while (inside.every((i) => i.enableWhen[shared] && same(i.enableWhen[shared], inside[0].enableWhen[shared]))) shared++;
    if (shared) {
      Object.assign(group, { enableWhen: inside[0].enableWhen.slice(0, shared), enableBehavior: 'all' });
      for (const i of inside) { i.enableWhen = i.enableWhen.slice(shared); if (!i.enableWhen.length) { delete i.enableWhen; delete i.enableBehavior; } }
    }
  }
  if (inside.every((i) => i.extension?.some(isHiddenExt))) {
    (group.extension ??= []).push({ url: FHIR.hidden, valueBoolean: true });
    for (const i of inside) without(i, isHiddenExt);
  }
}
