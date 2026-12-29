// @vitest-environment jsdom
// What ODK and KoboToolbox need before they open an exported form.
import { describe, it, expect } from 'vitest';
import { parseXlsform, toFHIR, fromFHIR } from '../js/fhir/converters/xlsform/index.js';
import { toSheets } from '../js/fhir/converters/xlsform/from-fhir.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const sheetsOf = (item) => {
  const issues = [];
  const out = toSheets({ resourceType: 'Questionnaire', title: 'T', item }, { issues });
  const [head, ...rows] = out.survey;
  return { rows: rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] || '']))), messages: issues.map((i) => i.message) };
};
const text = (linkId, extra = {}) => ({ linkId, type: 'string', text: linkId, ...extra });
const when = (question, operator, extra) => ({ enableWhen: [{ question, operator, ...extra }] });

describe('XLSForm export: names', () => {
  it('renames a linkId XLSForm rejects, everywhere it is named', () => {
    const { rows, messages } = sheetsOf([text('1.1'), text('a b'), text('q_1.1'), text('next', when('1.1', '=', { answerString: 'x' })), text('other', when('a b', 'exists', { answerBoolean: true }))]);
    expect(rows.map((r) => r.name)).toEqual(['q_1.1_2', 'a_b', 'q_1.1', 'next', 'other']);
    expect(rows[3].relevant).toBe("${q_1.1_2} = 'x'");
    expect(rows[4].relevant).toBe("${a_b} != ''");
    expect(messages).toContain('"1.1" is not a name XLSForm accepts, so it is exported as "q_1.1_2".');
  });

  it('renames both rows of a group', () => {
    const { rows } = sheetsOf([{ linkId: '2 g', type: 'group', text: 'G', item: [text('a')] }]);
    expect(rows.map((r) => [r.type, r.name])).toEqual([['begin group', 'q_2_g'], ['text', 'a'], ['end group', 'q_2_g']]);
  });
});

describe('XLSForm export: rows ODK can open', () => {
  it('keeps a list name free of characters that break the form, and names apart by more than case', () => {
    const { rows } = sheetsOf([{ linkId: "patient's", type: 'choice', text: 'P', answerOption: [{ valueString: 'a' }] }, text('A 1'), text('a_1')]);
    expect(rows[0].type).toBe('select_one patient_s_list');
    expect(rows.map((r) => r.name)).toEqual(['patient_s', 'A_1_2', 'a_1']);
  });

  it('keeps the default of a hidden value whose formula is not written', () => {
    const extension = [{ url: FHIR.calculatedExpression, valueExpression: { language: 'text/fhirpath', expression: '%unknown.value' } }, { url: FHIR.hidden, valueBoolean: true }];
    const { rows } = sheetsOf([{ linkId: 'k', type: 'integer', readOnly: true, initial: [{ valueInteger: 7 }], extension }]);
    expect(rows[0]).toMatchObject({ type: 'calculate', calculation: '7' });
    expect(rows[0].default || '').toBe('');
  });

  it.each([['decimal', { valueDecimal: 1.5 }], ['date', { valueDate: '2020-01-02' }], ['string', { valueString: "it's" }]])('brings a hidden %s value back with its type and read-only', (type, initial) => {
    const extension = [{ url: FHIR.calculatedExpression, valueExpression: { language: 'text/fhirpath', expression: '%unknown.value' } }, { url: FHIR.hidden, valueBoolean: true }];
    const back = toFHIR(parseXlsform(fromFHIR({ resourceType: 'Questionnaire', title: 'T', item: [{ linkId: 'k', type, readOnly: true, initial: [initial], extension }] })), { issues: [] }).item[0];
    expect([back.type, back.readOnly]).toEqual([type, true]);
  });

  it('labels a question that has no text with its name', () => {
    const { rows, messages } = sheetsOf([{ linkId: 'bare', type: 'string' }]);
    expect(rows[0].label).toBe('bare');
    expect(messages).toContain('"bare" has no text; XLSForm needs one, so its name is written as the label.');
  });

  it('adds no label to a group, which opens without one', () => {
    const { rows } = sheetsOf([{ linkId: 'g', type: 'group', item: [text('v')] }]);
    expect(rows[0]).toMatchObject({ type: 'begin group', label: '' });
  });

  it('uses selected() for text options of a multiple choice too', () => {
    const multi = { linkId: 'm', type: 'choice', text: 'M', repeats: true, answerOption: [{ valueString: 'a' }, { valueString: 'b' }] };
    const { rows } = sheetsOf([multi, text('t', when('m', '=', { answerString: 'a' }))]);
    expect(rows[1].relevant).toBe("selected(${m}, 'a')");
  });

  it('reads the empty formula it writes as no formula', () => {
    const q = toFHIR({ survey: { header: ['type', 'name', 'calculation'], rows: [{ type: 'calculate', name: 'c', calculation: "''" }] }, choices: { header: [], rows: [], names: {} }, settings: {} }, { issues: [] });
    expect(q.item[0].type).toBe('decimal');
    expect(JSON.stringify(q.item[0])).not.toContain('calculatedExpression');
  });

  it.each([["it's", `"it's"`], ['say "x"', `'say "x"'`], [`it's "x"`, `concat('it', "'", 's "x"')`]])('quotes %s as XPath can read it', (value, written) => {
    const { rows } = sheetsOf([text('a'), text('t', when('a', '=', { answerString: value }))]);
    expect(rows[1].relevant).toBe(`\${a} = ${written}`);
  });

  it.each([['decimal', '${a} + 1'], ['date', '${d} + 1'], ['string', "concat(${a}, 'x')"]])('writes a kept %s formula as it is', (type, formula) => {
    const extension = [{ url: 'http://fhir-qb.app/xlsform/default', valueString: formula }, { url: 'http://fhir-qb.app/xlsform/unconverted', valueString: '["default"]' }, { url: FHIR.hidden, valueBoolean: true }, { url: FHIR.calculatedExpression, valueExpression: { language: 'text/fhirpath', expression: '%unknown.value' } }];
    const { rows } = sheetsOf([text('a'), text('d'), { linkId: 'k', type, readOnly: true, extension }]);
    expect(rows[2].calculation).toBe(formula);
  });

  it('gives a computed value without a formula an empty one', () => {
    const calc = { url: FHIR.calculatedExpression, valueExpression: { language: 'text/fhirpath', expression: '%unknown.value' } };
    const hidden = { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-hidden', valueBoolean: true };
    const { rows, messages } = sheetsOf([{ linkId: 'c', type: 'decimal', readOnly: true, extension: [calc, hidden] }]);
    expect(rows[0]).toMatchObject({ type: 'calculate', calculation: "''" });
    expect(messages).toContain('"c" is a computed value with no formula XLSForm can hold; it is exported as an empty one.');
  });

  it('shows a "not equal" question of a multiple choice when another answer differs', () => {
    const multi = { linkId: 'm', type: 'choice', text: 'M', repeats: true, answerOption: [{ valueCoding: { code: 'a' } }, { valueCoding: { code: 'b' } }] };
    const { rows } = sheetsOf([multi, text('t', when('m', '!=', { answerCoding: { code: 'a' } }))]);
    expect(rows[1].relevant).toBe("(not(selected(${m}, 'a')) or count-selected(${m}) > 1)");
  });
});

describe('XLSForm export: a calculation with no formula in a calculate row', () => {
  it.each([['with a default', { initial: [{ valueInteger: 7 }] }], ['without one', {}]])('brings the calculation back, %s', (_, more) => {
    const extension = [{ url: FHIR.calculatedExpression, valueExpression: { language: 'text/fhirpath', expression: '%unknown.value' } }, { url: FHIR.hidden, valueBoolean: true }];
    const back = toFHIR(parseXlsform(fromFHIR({ resourceType: 'Questionnaire', title: 'T', item: [{ linkId: 'k', type: 'integer', readOnly: true, extension, ...more }] })), { issues: [] }).item[0];
    expect(back.extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression.expression).toBe('%unknown.value');
  });
});
