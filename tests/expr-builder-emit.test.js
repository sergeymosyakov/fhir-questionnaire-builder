import { describe, it, expect } from 'vitest';
import {
  itemRef, variable, literal, compare, logic, arith, exists, aggregate, raw,
  setLiteral, pipeline, mathFn,
} from '../js/fhir/expr-builder/model.js';
import { emit } from '../js/fhir/expr-builder/emit.js';
import { valueAccessor, hasAnswer } from '../js/fhir/expr-builder/value-paths.js';

describe('value-paths', () => {
  it('maps scalar types to their value field', () => {
    expect(valueAccessor('decimal')).toBe('valueDecimal');
    expect(valueAccessor('integer')).toBe('valueInteger');
    expect(valueAccessor('text')).toBe('valueString');
    expect(valueAccessor('boolean')).toBe('valueBoolean');
    expect(valueAccessor('checkbox')).toBe('valueBoolean');
    expect(valueAccessor('date')).toBe('valueDate');
  });

  it('drills coded/quantity/reference to a comparable leaf', () => {
    expect(valueAccessor('select')).toBe('valueCoding.code');
    expect(valueAccessor('radio')).toBe('valueCoding.code');
    expect(valueAccessor('quantity')).toBe('valueQuantity.value');
    expect(valueAccessor('reference')).toBe('valueReference.reference');
  });

  it('can stop before the leaf', () => {
    expect(valueAccessor('select', { leaf: false })).toBe('valueCoding');
    expect(valueAccessor('quantity', { leaf: false })).toBe('valueQuantity');
  });

  it('reports display as answerless', () => {
    expect(hasAnswer('display')).toBe(false);
    expect(valueAccessor('display')).toBeNull();
    expect(hasAnswer('decimal')).toBe(true);
  });
});

describe('emit', () => {
  it('emits an item reference with the exact nested path', () => {
    expect(emit(itemRef(['weight'], 'valueDecimal')))
      .toBe("%resource.item.where(linkId='weight').answer.valueDecimal");
    expect(emit(itemRef(['vitals', 'weight'], 'valueDecimal')))
      .toBe("%resource.item.where(linkId='vitals').item.where(linkId='weight').answer.valueDecimal");
  });

  it('emits a coded leaf accessor', () => {
    expect(emit(itemRef(['cat'], 'valueCoding.code')))
      .toBe("%resource.item.where(linkId='cat').answer.valueCoding.code");
  });

  it('emits variables and literals', () => {
    expect(emit(variable('age'))).toBe('%age');
    expect(emit(literal('number', 30))).toBe('30');
    expect(emit(literal('boolean', true))).toBe('true');
    expect(emit(literal('string', 'fever'))).toBe("'fever'");
  });

  it('emits comparisons and arithmetic', () => {
    expect(emit(compare('>=', itemRef(['w'], 'valueDecimal'), literal('number', 30))))
      .toBe("%resource.item.where(linkId='w').answer.valueDecimal >= 30");
    expect(emit(arith('+', variable('a'), variable('b')))).toBe('%a + %b');
  });

  it('parenthesizes nested arithmetic to preserve grouping', () => {
    // weight / (height * height)
    const bmi = arith('/', itemRef(['weight'], 'valueDecimal'), arith('*', itemRef(['height'], 'valueDecimal'), itemRef(['height'], 'valueDecimal')));
    expect(emit(bmi))
      .toBe("%resource.item.where(linkId='weight').answer.valueDecimal / (%resource.item.where(linkId='height').answer.valueDecimal * %resource.item.where(linkId='height').answer.valueDecimal)");
    // left-associative chain keeps its own grouping explicit
    expect(emit(arith('*', arith('/', variable('a'), variable('b')), variable('c')))).toBe('(%a / %b) * %c');
  });

  it('joins logic operands and parenthesizes nested logic', () => {
    const c1 = compare('>', variable('age'), literal('number', 18));
    const flag = itemRef(['smoker'], 'valueBoolean');
    expect(emit(logic('and', [c1, flag])))
      .toBe("%age > 18 and %resource.item.where(linkId='smoker').answer.valueBoolean");
    const nested = logic('or', [logic('and', [c1, flag]), variable('x')]);
    expect(emit(nested))
      .toBe("(%age > 18 and %resource.item.where(linkId='smoker').answer.valueBoolean) or %x");
  });

  it('emits exists / empty', () => {
    expect(emit(exists(itemRef(['q'], '')))).toBe("%resource.item.where(linkId='q').answer.exists()");
    expect(emit(exists(itemRef(['q'], ''), true))).toBe("%resource.item.where(linkId='q').answer.empty()");
  });

  it('emits aggregates over a repeating item', () => {
    expect(emit(aggregate('count', itemRef(['pain'], ''))))
      .toBe("%resource.item.where(linkId='pain').answer.count()");
    expect(emit(aggregate('sum', itemRef(['pain'], 'valueDecimal'))))
      .toBe("%resource.item.where(linkId='pain').answer.valueDecimal.sum()");
  });

  it('escapes embedded single quotes in linkIds and literals', () => {
    expect(emit(itemRef(["a'b"], 'valueDecimal')))
      .toBe("%resource.item.where(linkId='a\\'b').answer.valueDecimal");
    expect(emit(literal('string', "O'Brien"))).toBe("'O\\'Brien'");
    expect(emit(setLiteral(["x'y", 'z']))).toBe("('x\\'y'|'z')");
    expect(emit(pipeline({ linkId: "it's", accessor: 'valueCoding.code' }, [], { fn: 'join', sep: ", " })))
      .toBe("%resource.descendants().where(linkId='it\\'s').answer.valueCoding.code.join(', ')");
  });

  it('escapes embedded backslashes (before quotes) in literals', () => {
    expect(emit(literal('string', 'a\\b'))).toBe("'a\\\\b'");        // a\b → 'a\\b'
    expect(emit(literal('string', "a\\'b"))).toBe("'a\\\\\\'b'");    // a\'b → 'a\\\'b'
  });

  it('passes raw text through unchanged', () => {
    expect(emit(raw('%weird.stuff().foo'))).toBe('%weird.stuff().foo');
  });

  it('emits a rounded arithmetic result, parenthesizing the target', () => {
    const bmi = arith('/', itemRef(['weight'], 'valueDecimal'), arith('*', itemRef(['height'], 'valueDecimal'), itemRef(['height'], 'valueDecimal')));
    expect(emit(mathFn('round', 1, bmi)))
      .toBe("(%resource.item.where(linkId='weight').answer.valueDecimal / (%resource.item.where(linkId='height').answer.valueDecimal * %resource.item.where(linkId='height').answer.valueDecimal)).round(1)");
  });

  it('emits round() with no precision arg, and other wrap functions with no args', () => {
    expect(emit(mathFn('round', null, itemRef(['age'], 'valueDecimal'))))
      .toBe("%resource.item.where(linkId='age').answer.valueDecimal.round()");
    expect(emit(mathFn('abs', null, itemRef(['delta'], 'valueDecimal'))))
      .toBe("%resource.item.where(linkId='delta').answer.valueDecimal.abs()");
  });

  it('does not parenthesize a simple target for a math-wrap function', () => {
    expect(emit(mathFn('ceiling', null, variable('score')))).toBe('%score.ceiling()');
  });
});
