import { describe, it, expect } from 'vitest';
import { parseExpression } from '../js/fhir/expr-builder/parse.js';
import { emit } from '../js/fhir/expr-builder/emit.js';
import { BlockKind } from '../js/fhir/expr-builder/model.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fp = loadFhirpath();
const A = "%resource.item.where(linkId='a')";
const roundTrip = (s) => emit(parseExpression(s, fp));

describe('expression parse -> emit keeps what was written', () => {
  it.each([
    `${A}.valueInteger`,
    `${A}.valueInteger + 1`,
    `${A}.exists()`,
    `${A}.valueString = 'x'`,
    `${A}.item.where(linkId='b').valueInteger`,
  ])('a path without .answer is not turned into an answer reference: %s', (s) => {
    expect(parseExpression(s, fp).kind).not.toBe(BlockKind.ITEM_REF);
    expect(roundTrip(s)).toBe(s);
  });

  it.each([
    `${A}.answer.valueDecimal > 1.50`,
    `${A}.answer.valueDecimal = 1.0`,
    `${A}.answer.valueDecimal * 0.10`,
    `${A}.answer.valueDecimal + 0.1000000000000000055511151231257827`,
  ])('a number keeps its spelling (decimal precision): %s', (s) => {
    expect(roundTrip(s)).toBe(s);
  });

  it('a canonical number stays a plain literal block', () => {
    const b = parseExpression(`${A}.answer.valueInteger > 1.5`, fp);
    expect(b.right).toEqual({ kind: BlockKind.LITERAL, dataType: 'number', value: 1.5 });
  });

  it('editing the value of a number written as 1.0 drops its old spelling', () => {
    const b = parseExpression(`${A}.answer.valueDecimal = 1.0`, fp);
    expect(emit({ ...b, right: { ...b.right, value: 2 } })).toBe(`${A}.answer.valueDecimal = 2`);
  });

  it('answer references still parse', () => {
    expect(parseExpression(`${A}.answer.valueInteger`, fp).kind).toBe(BlockKind.ITEM_REF);
  });
});
