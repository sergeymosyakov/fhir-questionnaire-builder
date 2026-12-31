// The elements of the response that meet a condition: %resource.descendants().where(linkId.exists()).where(<condition>) — any, none or how many.
import { registerBlock } from './registry.js';
import { ELEMENT_SCOPE } from './element-scope.js';
import { EVERYWHERE, spelledAs } from '../model.js';

export const ELEMENTS = 'elements';
export const ELEMENTS_REDUCE = { exists: 'any element meets', empty: 'no element meets', count: 'the number of elements that meet' };

export const elements = (condition, reduce = 'exists', from = EVERYWHERE) => ({ kind: ELEMENTS, condition, reduce, ...spelledAs(from) });
const EVERY_ELEMENT = `${EVERYWHERE}.where(linkId.exists())`; // a descendant without a linkId is no element

registerBlock({
  kind: ELEMENTS,
  emit: (b, { emit }) => `%resource.${b.spelled ?? EVERY_ELEMENT}.where(${emit(b.condition)}).${b.reduce}()`,
  describe: (b, { describe }) => {
    const condition = describe(b.condition);
    return condition == null ? null : `${ELEMENTS_REDUCE[b.reduce]} the condition: ${condition}`;
  },
  parsePath: ({ head, steps }, { isResourceTerm, everywhereOf, saysLinkId, toBlock, within }) => {
    if (!isResourceTerm(head) || steps.some((s) => s.kind !== 'func')) return null;
    const from = everywhereOf(steps[0]);
    if (!from || (from === EVERYWHERE ? steps.length !== 4 || !saysLinkId(steps[1]) : steps.length !== 3)) return null;
    const [where, reduce] = steps.slice(-2);
    if (where.name !== 'where' || where.args.length !== 1 || !Object.hasOwn(ELEMENTS_REDUCE, reduce.name) || reduce.args.length) return null;
    const condition = within(ELEMENT_SCOPE, () => toBlock(where.args[0]));
    return condition ? elements(condition, reduce.name, from) : null;
  },
});
