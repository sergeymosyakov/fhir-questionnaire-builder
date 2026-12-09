// A text field of the element a condition inside `repeat(item).where(…)` looks at: its linkId or its text.
import { registerBlock } from './registry.js';
import { ELEMENT_SCOPE } from './element-scope.js';

export const ELEMENT_FIELD = 'elementField';
export const ELEMENT_FIELDS = ['linkId', 'text'];

export const elementField = (field) => ({ kind: ELEMENT_FIELD, field });

registerBlock({
  kind: ELEMENT_FIELD,
  atomic: true,
  emit: (b) => b.field,
  describe: (b) => `the ${b.field === 'linkId' ? 'linkId' : 'question text'} of the element`,
  parseTerm: (term, { scope, isBareName }) => {
    if (scope() !== ELEMENT_SCOPE) return null;
    const field = ELEMENT_FIELDS.find((f) => isBareName(term, f));
    return field ? elementField(field) : null;
  },
});
