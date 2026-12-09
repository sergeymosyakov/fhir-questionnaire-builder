// The answer of the element a condition inside `repeat(item).where(…)` looks at, as a whole: `answer.exists()` asks whether it has one.
import { registerBlock } from './registry.js';
import { ELEMENT_SCOPE } from './element-scope.js';

export const ELEMENT_ANSWER = 'elementAnswer';

export const elementAnswer = () => ({ kind: ELEMENT_ANSWER });

registerBlock({
  kind: ELEMENT_ANSWER,
  atomic: true,
  emit: () => 'answer',
  describe: () => 'the answer',
  describeExists: (b, negate) => `the element ${negate ? 'has no answer' : 'has an answer'}`,
  parseTerm: (term, { scope, isBareName }) => (scope() === ELEMENT_SCOPE && isBareName(term, 'answer') ? elementAnswer() : null),
});
