// A text field of the element tested against a text: linkId.startsWith('phq'), text.contains('pain').
import { registerBlock } from './registry.js';
import { ELEMENT_SCOPE } from './element-scope.js';
import { ELEMENT_FIELDS, elementField } from './element-field.js';
import { literal, BlockKind } from '../model.js';

export const ELEMENT_MATCH = 'elementMatch';
export const ELEMENT_MATCHES = { startsWith: 'starts with', endsWith: 'ends with', contains: 'contains' };

export const elementMatch = (field, fn, value) => ({ kind: ELEMENT_MATCH, field: elementField(field), fn, value });

registerBlock({
  kind: ELEMENT_MATCH,
  atomic: true, // a single test, read without brackets inside and / or
  emit: (b, { emit }) => `${b.field.field}.${b.fn}(${emit(literal('string', b.value))})`,
  describe: (b, { describe }) => `${describe(b.field)} ${ELEMENT_MATCHES[b.fn]} "${b.value}"`,
  parsePath: ({ head, steps }, { scope, isBareName, toBlock }) => {
    const step = steps[0];
    if (scope() !== ELEMENT_SCOPE || steps.length !== 1 || step.kind !== 'func' || !Object.hasOwn(ELEMENT_MATCHES, step.name) || step.args.length !== 1) return null;
    const field = ELEMENT_FIELDS.find((f) => isBareName(head, f));
    const value = field && toBlock(step.args[0]);
    return value?.kind === BlockKind.LITERAL && value.dataType === 'string' ? elementMatch(field, step.name, value.value) : null;
  },
});
