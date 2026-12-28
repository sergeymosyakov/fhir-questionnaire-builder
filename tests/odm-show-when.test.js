// @vitest-environment jsdom
// Show When rules in an ODM file: dates and times, "not equal" without an answer, and rules ODM text cannot say.
import { describe, it, expect } from 'vitest';
import { parseOdm, toFHIR, fromFHIR, validateOdm } from '../js/fhir/converters/odm/index.js';
import { compareValue } from '../js/eval.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fp = loadFhirpath();
const form = (type, rules, behavior) => ({ resourceType: 'Questionnaire', status: 'draft', title: 'T', item: [{ linkId: 'g', type: 'group', text: 'G', item: [
  { linkId: 'd', type, text: 'D', ...(type === 'choice' ? { answerOption: [{ valueCoding: { code: 'x' } }, { valueCoding: { code: 'y' } }] } : {}) },
  { linkId: 'a', type: 'string', text: 'A', enableWhen: rules, ...(behavior ? { enableBehavior: behavior } : {}) },
] }] });
const rule = (operator, key, value) => ({ question: 'd', operator, [key]: value });
const find = (items, id) => { for (const i of items) { if (i.linkId === id) return i; const f = i.item && find(i.item, id); if (f) return f; } };

// is "a" shown after a trip through ODM, for each answer of "d" (undefined: no answer)
function shown(q, key, answers) {
  const issues = [];
  const back = toFHIR(parseOdm(fromFHIR(q, { issues })), { issues });
  const a = find(back.item, 'I.a');
  const expression = a.extension?.find((e) => e.url.endsWith('enableWhenExpression'))?.valueExpression.expression;
  expect(expression, issues.map((i) => i.message).join(' ')).toBeTruthy();
  return answers.map((v) => {
    const qr = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'I.d', answer: v === undefined ? [] : [{ [key]: v }] }] };
    return fp.evaluate(qr, expression, { resource: qr })[0] === true;
  });
}

describe('dates and times', () => {
  it.each([
    ['date', 'answerDate', 'valueDate', '2020-01-01', ['2019-12-31', '2020-01-01', '2020-01-02']],
    ['dateTime', 'answerDateTime', 'valueDateTime', '2020-01-01T10:00:00Z', ['2020-01-01T09:00:00Z', '2020-01-01T13:00:00+03:00', '2020-01-01T11:00:00Z']],
    ['time', 'answerTime', 'valueTime', '10:00:00', ['09:00:00', '10:00:00', '11:00:00']],
  ])('a %s rule holds in the file and after reading it back', (type, key, valueKey, value, [before, same, after]) => {
    const answers = [undefined, before, same, after];
    expect(shown(form(type, [rule('>', key, value)]), valueKey, answers)).toEqual([false, false, false, true]);
    expect(shown(form(type, [rule('=', key, value)]), valueKey, answers)).toEqual([false, false, true, false]);
    expect(shown(form(type, [rule('!=', key, value)]), valueKey, answers)).toEqual([true, true, false, true]);
  });
});

describe('values as the builder stores them', () => {
  it('writes a date-time picked in the builder (no time zone) and one with an offset', () => {
    for (const value of ['2020-01-01T10:00:00', '2020-01-01T10:00:00+03:00']) {
      expect(fromFHIR(form('dateTime', [rule('=', 'answerDateTime', value)]))).toContain(`I.d = '${value}'`);
    }
    expect(shown(form('dateTime', [rule('>', 'answerDateTime', '2020-01-01T10:00:00')]), 'valueDateTime', ['2020-01-01T09:00:00', '2020-01-01T11:00:00'])).toEqual([false, true]);
  });
  it.each([
    ['integer', 'answerInteger', 5, 'valueInteger', 5, 6],
    ['decimal', 'answerDecimal', 1.5, 'valueDecimal', 1.5, 2],
    ['string', 'answerString', 'x', 'valueString', 'x', 'y'],
    ['choice', 'answerCoding', { code: 'x' }, 'valueCoding', { code: 'x' }, { code: 'y' }],
  ])('"not equal" on %s shows the question without an answer, as the builder does', (type, key, value, valueKey, same, other) => {
    expect(compareValue(undefined, rule('!=', key, value))).toBe(true);
    expect(shown(form(type, [rule('!=', key, value)]), valueKey, [undefined, same, other])).toEqual([true, false, true]);
  });
});

describe('a rule ODM text cannot say', () => {
  it.each([
    ['an incomplete date', 'date', rule('=', 'answerDate', '2020-01')],
    ['a day that does not exist', 'date', rule('=', 'answerDate', '2020-02-30')],
    ['a date-time without seconds', 'dateTime', rule('=', 'answerDateTime', '2020-01-01T10:00')],
    ['an hour that does not exist', 'time', rule('=', 'answerTime', '24:00:00')],
    ['a time zone that does not exist', 'dateTime', rule('=', 'answerDateTime', '2020-01-01T10:00:00+99:00')],
    ['a rule without a value', 'date', { question: 'd', operator: '=' }],
    ['a text with both kinds of quotes', 'string', rule('=', 'answerString', `a'b"c`)],
    ['a time without seconds', 'time', rule('=', 'answerTime', '10:00')],
    ['a quantity', 'quantity', rule('=', 'answerQuantity', { value: 1 })],
  ])('%s is reported and leaves no empty condition behind', (_name, type, r) => {
    const issues = [];
    const xml = fromFHIR(form(type, [r]), { issues });
    expect(issues.some((i) => i.nodeId === 'a' && /show-when condition has no ODM form .*a value ODM text cannot say: a quantity/.test(i.message))).toBe(true);
    expect(xml).not.toContain('ConditionDef');
    expect(xml).not.toContain('CollectionExceptionConditionOID');
    expect(validateOdm(parseOdm(xml))).toEqual([]);
  });
  it('keeps the imported condition when a rule added to it cannot be said', () => {
    const q = form('integer', [rule('>', 'answerInteger', 5)]);
    const imported = toFHIR(parseOdm(fromFHIR(q)));
    find(imported.item, 'I.a').enableWhen = [{ question: 'I.d', operator: '=', answerQuantity: { value: 1 } }];
    const xml = fromFHIR(imported);
    expect(xml).toContain('<FormalExpression Context="XPath">not((I.d &gt; 5))</FormalExpression>');
    expect(xml).toContain('CollectionExceptionConditionOID');
  });
});
