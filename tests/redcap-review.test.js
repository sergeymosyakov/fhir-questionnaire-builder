// REDCap import and export: conditions, formulas and names that used to be lost or broken.
import { describe, it, expect } from 'vitest';
import fhirpath from 'fhirpath';
import { parseCSV } from '../js/fhir/converters/redcap/parse-csv.js';
import { toFHIR } from '../js/fhir/converters/redcap/to-fhir.js';
import { fromFHIR } from '../js/fhir/converters/redcap/from-fhir.js';
import { transpileCalc, legacyTranspileCalc, canTranspile } from '../js/fhir/converters/redcap/calc-transpiler.js';
import { REDCapCompatValidator } from '../js/fhir/validators/redcap-compat.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const HEAD = 'Variable / Field Name,Form Name,Section Header,Field Type,Field Label,"Choices, Calculations, OR Slider Labels",Branching Logic (Show field only if...),Text Validation Type OR Show Slider Number';
const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const row = (name, type, { choices = '', branch = '', valid = '' } = {}) => [name, 'f', '', type, name, choices, branch, valid].map(cell).join(',');
const load = (...rows) => {
  const issues = [];
  const q = toFHIR(parseCSV([HEAD, ...rows].join('\n')), { issues });
  return { q, issues, item: (id) => q.item[0].item.find((i) => i.linkId === id) };
};
const exported = (q) => parseCSV(fromFHIR(q));
const report = async (q) => (await new REDCapCompatValidator()._run(q)).map((i) => i.message).join('\n');
const CHOICES = '1, Yes | 2, No | -1, Unknown';

describe('REDCap branching logic follows the type of the question it reads', () => {
  it.each([
    ['yesno', "[a] = '1'", { answerBoolean: true }],
    ['yesno', "[a] <> '0'", { answerBoolean: false }],
    ['radio', '[a] = 2', { answerCoding: { code: '2' } }],
    ['text', "[a] = 'x'", { answerString: 'x' }],
  ])('%s: %s', (type, branch, answer) => {
    const { item, q, issues } = load(row('a', type, { choices: type === 'radio' ? CHOICES : '' }), row('b', 'text', { branch }));
    expect(item('b').enableWhen[0]).toMatchObject(answer);
    expect(issues).toEqual([]);
    expect(exported(q)[1].branchingLogic).toBe(branch);
  });

  it('reads a negative checkbox code', () => {
    const { item, q } = load(row('a', 'checkbox', { choices: CHOICES }), row('b', 'text', { branch: "[a(-1)] = '1'" }));
    expect(item('b').enableWhen).toEqual([{ question: 'a', operator: '=', answerCoding: { code: '-1' } }]);
    expect(exported(q)[1].branchingLogic).toBe("[a(-1)] = '1'");
  });

  it.each(['[a] = [c]', "[nobody] = '1'", "[a] = '1' and ([c] = '1' or [a] <> '')", "datediff([c],'today','y') > 5", "[a] > 'x'"])('reports and keeps what it cannot apply: %s', (branch) => {
    const { item, q, issues } = load(row('a', 'radio', { choices: CHOICES }), row('c', 'text'), row('b', 'text', { branch }));
    expect(item('b').enableWhen).toBeUndefined();
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain('always shown');
    expect(exported(q)[2].branchingLogic).toBe(branch);
  });
});

describe('REDCap formulas', () => {
  const run = (expression, answers) => fhirpath.evaluate({}, expression, {
    resource: { resourceType: 'QuestionnaireResponse', item: Object.entries(answers).map(([linkId, value]) => ({ linkId, answer: [value] })) },
  });

  it('raises to a power inside parentheses', () => {
    const formula = '[w]*10000/([h]^2)';
    expect(run(transpileCalc(formula), { w: { valueDecimal: 80 }, h: { valueDecimal: 200 } }).map(Number)).toEqual([20]);
    expect(run(transpileCalc('2^[n] + round([n],0)^2'), { n: { valueInteger: 3 } }).map(Number)).toEqual([17]);
  });

  it('counts radio codes and yes/no answers', () => {
    const { item } = load(row('a', 'radio', { choices: CHOICES }), row('b', 'yesno'), row('s', 'calc', { choices: "sum([a],[b]) + if([a]='2', 10, 0)" }));
    const expression = item('s').extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression.expression;
    expect(run(expression, { a: { valueCoding: { code: '2' } }, b: { valueBoolean: true } }).map(Number)).toEqual([13]);
  });

  it.each(["datediff([a],'today','y')", '[record-name] + 1', '[a(1)] + [a(2)]', 'contains([a], 3)'])('reports what has no FHIRPath form: %s', (formula) => {
    expect(canTranspile(formula)).toBe(false);
    const { item, q, issues } = load(row('a', 'text'), row('s', 'calc', { choices: formula }));
    expect(item('s').extension.some((e) => e.url === FHIR.calculatedExpression)).toBe(false);
    expect(issues[0].message).toContain('nothing is calculated');
    expect(exported(q)[1].choices).toBe(formula);
  });
});

describe('REDCap: ordering conditions and codes that are not numbers', () => {
  it.each([['radio', "[a] > '1'", 'answerCoding'], ['radio', '[a] >= 2', 'answerCoding'], ['text', '[a] >= 18', 'answerDecimal']])('%s: %s stays applied', (type, branch, key) => {
    const { item, issues } = load(row('a', type, { choices: type === 'radio' ? CHOICES : '' }), row('b', 'text', { branch }));
    expect(item('b').enableWhen[0]).toHaveProperty(key);
    expect(issues).toEqual([]);
  });

  it('keeps an ordering condition on a yes/no field', () => {
    const { item, issues } = load(row('y', 'yesno'), row('b', 'text', { branch: '[y] > 0' }));
    expect(item('b').enableWhen).toHaveLength(1);
    expect(issues).toEqual([]);
  });

  it('compares a letter code written first', () => {
    const { item } = load(row('s', 'radio', { choices: 'f, Female | m, Male' }), row('r', 'calc', { choices: "if('f'=[s], 1, 2)" }));
    const expression = item('r').extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression.expression;
    const resource = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 's', answer: [{ valueCoding: { code: 'f' } }] }] };
    expect(fhirpath.evaluate({}, expression, { resource }).map(Number)).toEqual([1]);
  });

  it('compares a letter code as text, and accepts AND in capitals', () => {
    const { item } = load(row('s', 'radio', { choices: 'f, Female | m, Male' }), row('r', 'calc', { choices: "if([s]='f' AND [s]<>'m', 1, 2)" }));
    const expression = item('r').extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression.expression;
    const resource = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 's', answer: [{ valueCoding: { code: 'f' } }] }] };
    expect(fhirpath.evaluate({}, expression, { resource }).map(Number)).toEqual([1]);
  });
});

describe('REDCap export of a questionnaire imported by an earlier version', () => {
  it.each(["if([a]='1', 10, 0)", 'round([w]/(([h]/100)^2),1)', '2^sqrt([w])', '[w]^if([w]>1,2,3)'])('writes the formula back: %s', (formula) => {
    const { q, item } = load(row('a', 'yesno'), row('w', 'text'), row('h', 'text'), row('s', 'calc', { choices: formula }));
    item('s').extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression.expression = legacyTranspileCalc(formula);
    expect(exported(q)[3].choices).toBe(formula);
  });

  it('writes a comparison of two fields back', () => {
    const { q, item } = load(row('a', 'text'), row('c', 'text'), row('b', 'text', { branch: '[a] = [c]' }));
    item('b').extension = item('b').extension.filter((e) => !e.url.endsWith('branching-kept'));
    item('b').enableWhen = [{ question: 'a', operator: '=', answerCoding: { code: '[c]' } }];
    expect(exported(q)[2].branchingLogic).toBe('[a] = [c]');
  });

  it('writes an edit made next to a comparison of two fields', () => {
    const { q, item } = load(row('a', 'text'), row('c', 'text'), row('y', 'text'), row('b', 'text', { branch: "[a] = [c] AND [y] = '1'" }));
    item('b').extension = item('b').extension.filter((e) => !e.url.endsWith('branching-kept'));
    item('b').enableWhen = [{ question: 'a', operator: '=', answerCoding: { code: '[c]' } }, { question: 'y', operator: '=', answerCoding: { code: '0' } }];
    expect(exported(q)[3].branchingLogic).toBe("([a] = [c]) AND ([y] = '0')");
  });

  it('leaves a field of another event unquoted', () => {
    const { q, item } = load(row('a', 'text'), row('b', 'text', { branch: "[a] = [ev_arm_1][c]" }));
    item('b').extension = item('b').extension.filter((e) => !e.url.endsWith('branching-kept'));
    item('b').enableWhen = [{ question: 'a', operator: '!=', answerCoding: { code: '[ev_arm_1][c]' } }];
    expect(exported(q)[1].branchingLogic).toBe('[a] <> [ev_arm_1][c]');
  });

  it('does not bring back a condition removed in the builder', () => {
    const { q, item } = load(row('y', 'yesno'), row('b', 'text', { branch: "[y] = '1'" }));
    delete item('b').enableWhen;
    q.item[0].item.shift();
    expect(exported(q)[0].branchingLogic).toBe('');
  });
});

describe('REDCap export of a questionnaire made in the builder', () => {
  const q = { resourceType: 'Questionnaire', item: [
    { linkId: '1.1', text: 'First', type: 'boolean' },
    { linkId: '/44250-9', text: 'Second', type: 'string', enableWhen: [{ question: '1.1', operator: '=', answerBoolean: true }] },
    { linkId: 'q_1_1', text: 'Taken', type: 'choice', answerOption: [{ valueCoding: { code: 'a,b', display: 'x | y' } }, { valueDate: '2020-01-02' }] },
  ] };

  it('writes valid variable names, also in branching logic, and says so', async () => {
    const rows = exported(q);
    expect(rows.map((r) => r.variable)).toEqual(['q_1_1_2', 'q_44250_9', 'q_1_1']);
    expect(rows[1].branchingLogic).toBe('[q_1_1_2] = 1');
    expect(await report(q)).toContain('it is written as "q_44250_9"');
  });

  it('keeps one option one option and reports the replaced separators', async () => {
    expect(exported(q)[2].choices).toBe('a_b, x / y | 2020-01-02, 2020-01-02');
    expect(await report(q)).toContain('separates choices');
  });

  it('writes a replaced code the same in choices, @DEFAULT and conditions, never twice', () => {
    const coded = { resourceType: 'Questionnaire', item: [
      { linkId: 'c', type: 'choice', answerOption: [{ valueCoding: { code: 'a,b' }, initialSelected: true }, { valueCoding: { code: 'a_b' } }] },
      { linkId: 't', type: 'string', enableWhen: [{ question: 'c', operator: '=', answerCoding: { code: 'a,b' } }] },
      { linkId: 'g', type: 'group', item: [{ linkId: 'g-help', type: 'display', text: 'About the group', extension: [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ code: 'help' }] } }] }] },
    ] };
    const rows = exported(coded);
    expect(rows[0].choices).toBe('a_b_2, a,b | a_b, a_b');
    expect(rows[0].annotation).toContain('@DEFAULT="a_b_2"');
    expect(rows[1].branchingLogic).toBe("[c] = 'a_b_2'");
    expect(rows[2].variable).toBe('g_help');
  });

  it('keeps the labels of plain-text options with separators, and matches them in conditions', () => {
    const plain = { resourceType: 'Questionnaire', item: [
      { linkId: 'c', type: 'choice', answerOption: [{ valueString: 'Yes, daily' }, { valueString: 'No' }] },
      { linkId: 'd', type: 'string', enableWhen: [{ question: 'c', operator: '=', answerString: 'Yes, daily' }] },
    ] };
    const rows = exported(plain);
    expect(rows[0].choices).toBe('Yes_ daily, Yes, daily | No, No');
    expect(rows[1].branchingLogic).toBe("[c] = 'Yes_ daily'");
  });

  it('quotes a text with an apostrophe', () => {
    const quoted = { resourceType: 'Questionnaire', item: [{ linkId: 's', type: 'string' }, { linkId: 't', type: 'string', enableWhen: [{ question: 's', operator: '=', answerString: "O'Brien" }] }] };
    expect(exported(quoted)[1].branchingLogic).toBe('[s] = "O\'Brien"');
  });

  it('reports a field that the section before it takes in, and a url', async () => {
    const nested = { resourceType: 'Questionnaire', item: [{ linkId: 'form', type: 'group', text: 'F', item: [
      { linkId: 'sub', type: 'group', text: 'S', item: [{ linkId: 'a', type: 'string' }] },
      { linkId: 'b', type: 'url', text: 'B' },
    ] }] };
    const text = await report(nested);
    expect(text).toContain('part of the section "S"');
    expect(text).toContain('type "url"');
  });
});
