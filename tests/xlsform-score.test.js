// A score summed with weight() / ordinal() is the same sum in the XLSForm calculation.
import { describe, it, expect } from 'vitest';
import { loadFhirpath } from './helpers/fhirpath-node.js';
import { formulaFromFhirPath } from '../js/fhir/converters/xlsform/formula.js';

const fp = loadFhirpath();
const choice = (linkId) => ({ linkId, type: 'choice', repeats: false, options: [{ code: 'x', weight: 2 }, { code: 'y', weight: 5 }] });
const ctx = (types = {}) => ({
  questions: () => [choice('a'), choice('b'), { linkId: 'note', type: 'string', options: [] }],
  typeOf: (id) => types[id] ?? { type: 'choice', parents: [] },
  variables: new Map(),
});
const of = (id) => `if(\${${id}} = 'x', 2, 0) + if(\${${id}} = 'y', 5, 0)`;
const has = (id) => `\${${id}} = 'x' or \${${id}} = 'y'`;
// FHIRPath's sum of no answers is empty, so the formula is too
const summed = (...ids) => `if(not(${ids.map(has).join(' or ')}), '', ${ids.map(of).join(' + ')})`;

describe('XLSForm formula of a score', () => {
  it.each([
    "%resource.repeat(item).where(linkId='a').answer.value.weight().sum()",
    "%resource.repeat(item).where(linkId='a').answer.value.ordinal().sum()",
    "%resource.repeat(item).where(linkId='a').answer.weight().sum()",
  ])('one question: %s', (expression) => expect(formulaFromFhirPath(expression, fp, ctx())).toBe(summed('a')));

  it.each([
    '%resource.repeat(item).answer.value.weight().sum()',
    '%resource.repeat(item).answer.ordinal().sum()',
  ])('the whole form, the questions with scores only: %s', (expression) => {
    expect(formulaFromFhirPath(expression, fp, ctx())).toBe(summed('a', 'b'));
  });

  it('leaves out a question below an answer, which repeat(item) does not reach', () => {
    const types = { b: { type: 'choice', parents: ['a'] } };
    expect(formulaFromFhirPath('%resource.repeat(item).answer.value.weight().sum()', fp, ctx(types))).toBe(summed('a'));
  });

  it('a condition on a score does not hold while nothing is answered', () => {
    const made = formulaFromFhirPath('%resource.repeat(item).answer.value.weight().sum() < 5', fp, { ...ctx(), condition: true });
    expect(made).toBe(`(${has('a')} or ${has('b')}) and ${of('a')} + ${of('b')} < 5`);
  });

  it('refuses a score over a repeat', () => {
    const types = { b: { type: 'choice', parents: [], inRepeat: true } };
    expect(formulaFromFhirPath('%resource.repeat(item).answer.value.weight().sum()', fp, ctx(types))).toBeNull();
  });
});
