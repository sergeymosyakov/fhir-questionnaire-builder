// Conditions over the element itself, inside `….where(…)`: read into blocks, written back, described, and evaluating the same.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import fhirpath from 'fhirpath';
import fhirpath_r4_model from 'fhirpath/fhir-context/r4/index.js';
import { parseExpression } from '../js/fhir/expr-builder/parse.js';
import { emit } from '../js/fhir/expr-builder/emit.js';
import { describeBlock } from '../js/fhir/expr-builder/describe.js';
import { BlockKind, literal, compare, logic, exists } from '../js/fhir/expr-builder/model.js';
import { elements, elementField, elementAnswer, elementAnswerIs, elementMatch, ELEMENTS } from '../js/fhir/expr-builder/blocks/index.js';
import { describeExpression, titlesOf } from '../js/fhir/expr-builder/describe-expression.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fp = loadFhirpath();
const parse = (s) => parseExpression(s, fp);
const where = (condition, reduce = 'exists') => `%resource.descendants().where(linkId.exists()).where(${condition}).${reduce}()`;
const evaluate = (qr, expr) => fhirpath.evaluate(qr, expr, { resource: qr }, fhirpath_r4_model);
const qr = { resourceType: 'QuestionnaireResponse', status: 'completed', item: [
  { linkId: 'phq-1', text: 'Little interest', answer: [{ valueInteger: 3 }] },
  { linkId: 'phq-2', text: 'Feeling down', answer: [{ valueInteger: 1 }] },
  { linkId: 'other', text: 'Pain today', answer: [{ valueCoding: { code: 'yes' } }] },
  { linkId: 'blank', text: 'Not answered' },
  { linkId: 'multi', text: 'Several answers', answer: [{ valueInteger: 1 }, { valueInteger: 5 }] },
] };

describe('elements that meet a condition', () => {
  it('reads one test of the linkId into blocks and writes it back', () => {
    const b = parse(where("linkId = 'phq-1'"));
    expect(b).toEqual(elements(compare('=', elementField('linkId'), literal('string', 'phq-1')), 'exists'));
    expect(emit(b)).toBe(where("linkId = 'phq-1'"));
  });

  it('reads a condition with and / or, an answer value and a text test', () => {
    const text = where("(linkId.startsWith('phq') and answer.where(valueInteger > 2).exists()) or text.contains('Pain')");
    const b = parse(text);
    expect(b.kind).toBe(ELEMENTS);
    expect(b.condition.kind).toBe(BlockKind.LOGIC);
    expect(b.condition.op).toBe('or');
    expect(b.condition.operands[0]).toEqual(logic('and', [elementMatch('linkId', 'startsWith', 'phq'), elementAnswerIs('valueInteger', '>', literal('number', 2))]));
    expect(emit(b)).toBe(text);
  });

  it('reads a test of any answer into one block, written per answer', () => {
    const b = parse(where('answer.where(valueDecimal < 0.5).exists()'));
    expect(b.condition).toEqual(elementAnswerIs('valueDecimal', '<', literal('number', 0.5)));
    expect(emit(b)).toBe(where('answer.where(valueDecimal < 0.5).exists()'));
  });

  it('writes a text with a quote back so that it reads the same', () => {
    const b = parse(where("text = 'It\\'s'"));
    expect(b.condition).toEqual(compare('=', elementField('text'), literal('string', "It's")));
    expect(parse(emit(b))).toEqual(b);
  });

  it('keeps a number beyond what a double holds exactly as text, rather than writing another number', () => {
    expect(parse(where('answer.where(valueInteger = 9007199254740993).exists()')).kind).toBe(BlockKind.RAW);
    expect(parse(where('answer.where(valueInteger = 9007199254740991).exists()')).kind).toBe(ELEMENTS);
  });

  it('reads "has an answer" and "has no answer"', () => {
    expect(parse(where('answer.exists()')).condition).toEqual(exists(elementAnswer(), false));
    expect(parse(where('answer.empty()')).condition).toEqual(exists(elementAnswer(), true));
  });

  it('reads the three results: any, none, how many', () => {
    expect(parse(where("linkId = 'a'", 'empty')).reduce).toBe('empty');
    expect(parse(where("linkId = 'a'", 'count')).reduce).toBe('count');
    const counted = parse(`${where("linkId = 'a'", 'count')} >= 2`);
    expect(counted.kind).toBe(BlockKind.COMPARE);
    expect(counted.left.kind).toBe(ELEMENTS);
    expect(emit(counted)).toBe(`${where("linkId = 'a'", 'count')} >= 2`);
  });

  it('describes it in plain words', () => {
    expect(describeBlock(parse(where("linkId.startsWith('phq') and answer.where(valueInteger > 2).exists()")))).toBe(
      'any element meets the condition: the linkId of the element starts with "phq" AND an answer (whole number) is greater than 2');
    expect(describeBlock(parse(where('answer.exists()', 'count')))).toBe('the number of elements that meet the condition: the element has an answer');
  });

  it('keeps what it does not model as text, never rewriting it', () => {
    for (const text of [where("linkId = 'a' and nonsense()"), where('answer.valueInteger.sum() > 2'), where('answer.value'), where('answer.valueInteger > 2'), where("answer.where(valueDate > '2020-01-01').exists()")]) {
      expect(parse(text).kind).toBe(BlockKind.RAW);
    }
  });

  it('knows the element names only inside the condition', () => {
    expect(parse("linkId = 'a'").kind).toBe(BlockKind.RAW);
    expect(parse('answer.exists()').kind).not.toBe(ELEMENTS);
    expect(parse("%resource.item.where(linkId='a').answer.valueBoolean").kind).toBe(BlockKind.ITEM_REF);
  });

  it('still reads the question pipeline it read before', () => {
    expect(parse("%resource.repeat(item).where(linkId='a').answer.valueInteger.count()").kind).toBe(BlockKind.PIPELINE);
  });

  it.each([
    [where("linkId = 'phq-1'"), true],
    [where("linkId = 'nope'"), false],
    [where("linkId.startsWith('phq') and answer.where(valueInteger > 2).exists()"), true],
    [where("linkId.startsWith('phq') and answer.where(valueInteger > 5).exists()"), false],
    [where("answer.where(valueInteger > 2).exists() or text.contains('Pain')"), true],
    [where("linkId.startsWith('phq') and (answer.where(valueInteger = 1).exists() or text.contains('Pain'))"), true],
    [where('answer.empty()'), true],
    [where("answer.where(valueCoding.code = 'yes').exists()", 'count') + ' = 1', true],
    [where("linkId = 'multi' and answer.where(valueInteger = 5).exists()"), true], // an element with several answers: no "single value expected"
    [where('answer.where(valueInteger > 3).exists()', 'count') + ' = 1', true],
    [where("text = 'It\\'s'"), false],
  ])('writes %s back so that it gives the same result', (text, expected) => {
    expect(evaluate(qr, text)[0]).toBe(expected);
    const again = emit(parse(text));
    expect(evaluate(qr, again)[0]).toBe(expected);
  });
});

describe('a rule in plain words (the preview shows it instead of the FHIRPath)', () => {
  const sample = JSON.parse(fs.readFileSync('sampledata/expression-builder-showcase.fhir.json', 'utf8'));
  const note = sample.item.find((g) => g.linkId === 'checkin').item.find((i) => i.linkId === 'followup-note');
  const rule = note.extension.find((e) => e.valueExpression).valueExpression.expression;

  it('puts the showcase Show When in words, with the titles of the questions it names', () => {
    const titles = titlesOf(sample.item.map((g) => ({ id: g.linkId, title: g.text, children: (g.item || []).map((i) => ({ id: i.linkId, title: i.text })) })));
    const words = describeExpression(rule, fp, titles);
    expect(words).toContain('any element meets the condition');
    expect(words).toContain('starts with "mood-"');
    expect(words).toContain('Do you smoke?');
  });

  it('says nothing for an expression it cannot put in words, and for no engine', () => {
    expect(describeExpression("foo(bar) and 'x'", fp)).toBeNull();
    expect(describeExpression(rule, null)).toBeNull();
    expect(describeExpression('', fp)).toBeNull();
  });

  it('reads the titles of a tree of nodes, nested', () => {
    expect(titlesOf([{ id: 'g', title: 'Group', children: [{ id: 'q', title: 'Question' }] }])).toEqual({ g: 'Group', q: 'Question' });
  });
});
