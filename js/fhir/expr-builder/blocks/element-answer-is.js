// Any answer of the element meets a test: answer.where(valueInteger > 2).exists(). Written per answer, so an element with several answers
// (a checklist) never fails with "a single value was expected" the way answer.valueInteger > 2 does.
import { registerBlock } from './registry.js';
import { ELEMENT_SCOPE } from './element-scope.js';
import { COMPARE_OPS, BlockKind } from '../model.js';

export const ELEMENT_ANSWER_IS = 'elementAnswerIs';
// What an answer can hold, by the member after `answer.`: the type of the value it is compared with.
export const ANSWER_VALUES = { valueString: 'string', valueInteger: 'number', valueDecimal: 'number', valueBoolean: 'boolean', 'valueCoding.code': 'string' };

export const elementAnswerIs = (value, op, right) => ({ kind: ELEMENT_ANSWER_IS, value, op, right });

// A number beyond what a double holds exactly would be rewritten as another number, so it stays text.
const exact = (n) => (Number.isInteger(n) ? Number.isSafeInteger(n) : Number.isFinite(n) && String(n).replace(/\D/g, '').length <= 15);

const WORDS = { '=': 'is', '!=': 'is not', '>': 'is greater than', '<': 'is less than', '>=': 'is at least', '<=': 'is at most' };
export const ANSWER_TYPE_WORDS = { valueString: 'text', valueInteger: 'whole number', valueDecimal: 'number', valueBoolean: 'yes/no', 'valueCoding.code': 'choice code' };

// A plain chain of members (a, a.b): the names joined by dots, else null.
const memberPath = (node, { kids, identText }) => {
  const names = [];
  let n = node;
  while (n?.type === 'InvocationExpression') {
    const call = kids(n)[1];
    if (call?.type !== 'MemberInvocation') return null;
    names.unshift(identText(call));
    n = kids(n)[0];
  }
  while (['TermExpression', 'InvocationTerm'].includes(n?.type)) n = kids(n).length === 1 ? kids(n)[0] : null;
  if (n?.type !== 'MemberInvocation') return null;
  names.unshift(identText(n));
  return names.join('.');
};

registerBlock({
  kind: ELEMENT_ANSWER_IS,
  atomic: true, // a single test, read without brackets inside and / or
  emit: (b, { emit }) => `answer.where(${b.value} ${b.op} ${emit(b.right)}).exists()`,
  describe: (b, { describe }) => `an answer (${ANSWER_TYPE_WORDS[b.value]}) ${WORDS[b.op]} ${describe(b.right)}`,
  parsePath: ({ head, steps }, ctx) => {
    const { scope, isBareName, toBlock, kids } = ctx;
    const [where, exists] = steps;
    if (scope() !== ELEMENT_SCOPE || steps.length !== 2 || !isBareName(head, 'answer')) return null;
    if (where.kind !== 'func' || where.name !== 'where' || where.args.length !== 1 || exists.kind !== 'func' || exists.name !== 'exists' || exists.args.length) return null;
    const test = where.args[0];
    if (!['EqualityExpression', 'InequalityExpression'].includes(test.type) || !COMPARE_OPS.includes(test.text) || kids(test).length !== 2) return null;
    const value = memberPath(kids(test)[0], ctx);
    const right = toBlock(kids(test)[1]);
    const fits = ANSWER_VALUES[value] && right?.kind === BlockKind.LITERAL && right.dataType === ANSWER_VALUES[value] && (right.dataType !== 'number' || exact(right.value));
    return fits ? elementAnswerIs(value, test.text, right) : null;
  },
});
