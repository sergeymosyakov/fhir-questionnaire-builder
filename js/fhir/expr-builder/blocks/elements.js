// The elements of the response that meet a condition: %resource.repeat(item).where(<condition>) — whether any exists, none does, or how many.
import { registerBlock } from './registry.js';
import { ELEMENT_SCOPE } from './element-scope.js';

export const ELEMENTS = 'elements';
export const ELEMENTS_REDUCE = { exists: 'any element meets', empty: 'no element meets', count: 'the number of elements that meet' };

export const elements = (condition, reduce = 'exists') => ({ kind: ELEMENTS, condition, reduce });

registerBlock({
  kind: ELEMENTS,
  emit: (b, { emit }) => `%resource.repeat(item).where(${emit(b.condition)}).${b.reduce}()`,
  describe: (b, { describe }) => {
    const condition = describe(b.condition);
    return condition == null ? null : `${ELEMENTS_REDUCE[b.reduce]} the condition: ${condition}`;
  },
  parsePath: ({ head, steps }, { isResourceTerm, isBareName, toBlock, within }) => {
    if (!isResourceTerm(head) || steps.length !== 3 || steps.some((s) => s.kind !== 'func')) return null;
    const [repeat, where, reduce] = steps;
    if (repeat.name !== 'repeat' || repeat.args.length !== 1 || !isBareName(repeat.args[0], 'item')) return null;
    if (where.name !== 'where' || where.args.length !== 1 || !Object.hasOwn(ELEMENTS_REDUCE, reduce.name) || reduce.args.length) return null;
    const condition = within(ELEMENT_SCOPE, () => toBlock(where.args[0]));
    return condition ? elements(condition, reduce.name) : null;
  },
});
