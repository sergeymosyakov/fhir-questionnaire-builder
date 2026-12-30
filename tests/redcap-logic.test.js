// Conditions and calculations of the builder as REDCap logic and back: the same answers give the same result on both sides.
import { describe, it, expect } from 'vitest';
import { loadFhirpath } from './helpers/fhirpath-node.js';
import { redcap } from './helpers/redcap-eval.js';
import { fhirModel } from '../js/fhir/fhir-model.js';
import { parseCSV } from '../js/fhir/converters/redcap/parse-csv.js';
import { toFHIR } from '../js/fhir/converters/redcap/to-fhir.js';
import { fromFHIR } from '../js/fhir/converters/redcap/from-fhir.js';
import { REDCapCompatValidator } from '../js/fhir/validators/redcap-compat.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const fp = loadFhirpath();
const TODAY = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const A = (id, value = 'value') => `%resource.repeat(item).where(linkId='${id}').answer.${value}`;
const coded = (code, weight) => ({ valueCoding: { code, display: code }, ...(weight === undefined ? {} : { extension: [{ url: FHIR.itemWeight, valueDecimal: weight }] }) });
const FORM = [
  { linkId: 'a', type: 'integer' }, { linkId: 'b', type: 'integer' }, { linkId: 'x', type: 'decimal' }, { linkId: 's', type: 'string' }, { linkId: 'u', type: 'string' },
  { linkId: 'd', type: 'date' }, { linkId: 'e', type: 'date' }, { linkId: 'y', type: 'boolean' },
  { linkId: 'r', type: 'choice', answerOption: [coded('f', 1), coded('m', 5)] }, { linkId: 'k', type: 'choice', repeats: true, answerOption: [coded('1', 2), coded('2', 3)] },
].map((i) => ({ text: i.linkId, ...i }));
const KEY = { a: 'valueInteger', b: 'valueInteger', x: 'valueDecimal', s: 'valueString', u: 'valueString', d: 'valueDate', e: 'valueDate', y: 'valueBoolean' };
const ANSWERS = [{}, { a: 1 }, { b: 1 }, { a: 9, b: 2 }, { a: 2, b: 9 }, { a: 0, b: 0 }, { a: -3, b: 2 }, { x: 1.25 }, { x: -1.5, a: 1 }, { s: 'Abc' }, { s: 'abc', u: 'ABC' }, { s: 'x-ab', u: 'x' },
  { d: '2020-02-29' }, { d: '2020-01-01', e: '2020-01-11' }, { d: TODAY }, { d: '1900-01-01', e: '2099-12-31' }, { y: true }, { y: false, a: 9 }, { r: 'f' }, { r: 'm', a: 9 }, { k: ['1'] }, { k: ['1', '2'], r: 'f' }];
const responseOf = (answers) => ({ resourceType: 'QuestionnaireResponse', item: Object.entries(answers).map(([linkId, v]) => ({ linkId, answer: [v].flat().map((one) => (KEY[linkId] ? { [KEY[linkId]]: one } : { valueCoding: { code: one, display: one } })) })) });
const fieldsOf = (answers) => Object.fromEntries(Object.entries(answers).flatMap(([id, v]) => (Array.isArray(v) ? v.map((c) => [`${id}(${c})`, '1']) : [[id, v === true ? '1' : v === false ? '0' : v]])));
const evaluate = (expression, answers, q = { resourceType: 'Questionnaire', item: FORM }) => { const qr = responseOf(answers); return fp.evaluate(qr, expression, { resource: qr, questionnaire: q }, fhirModel()).map((v) => (v?.toJSON ? v.toJSON() : v)); };
const ext = (url, expression) => [{ url, valueExpression: { language: 'text/fhirpath', expression } }];
const form = (item, extension) => ({ resourceType: 'Questionnaire', status: 'draft', ...(extension ? { extension } : {}), item: [...structuredClone(FORM), { linkId: 'c', text: 'c', ...item }] });
const row = (csv, id = 'c') => parseCSV(csv).find((r) => r.variable === id);
const back = (csv, id = 'c') => { const issues = []; const q = toFHIR(parseCSV(csv), { issues }); return { item: q.item.flatMap((g) => g.item).find((i) => i.linkId === id), issues, q }; };
const expressionOf = (item, url) => item.extension?.find((e) => e.url === url)?.valueExpression?.expression;
const MODES = ['zero', 'none'].map((blank) => ({ blank, today: TODAY }));

describe('a condition written as branching logic', () => {
  it.each([
    `${A('a')} > ${A('b')}`, `${A('a')} < 5`, `(${A('a')} > 5).not()`, `(${A('a')} > 5 or ${A('b')} = 2).not()`, `${A('a')} > 5 or (${A('a')} = 1 and ${A('b')}.empty())`,
    `${A('a')} + ${A('b')} > 5`, `${A('a')} * 2 - ${A('b')} <= 0`, `${A('a')} = 0`, `${A('a')} != 1`, `${A('a')} = ${A('b')}`, `${A('a')}.exists()`, `${A('a')}.empty() and ${A('b')}.exists()`,
    `${A('s')} = 'abc'`, `${A('s')}.contains('ab')`, `${A('s')}.contains('ab').not()`, `${A('s')}.contains('-')`, `${A('s')}.lower().contains('ab')`, `${A('s')}.startsWith('ab')`, `${A('s')}.length() > 3`, `${A('s')} = ${A('u')}`,
    `${A('y')} = true`, `${A('y')}`, `${A('y')}.not()`, `${A('y')} = false or ${A('a')} > 5`,
    `${A('r', 'valueCoding.code')} = 'f'`, `${A('r', 'valueCoding.code')} != 'f'`, `${A('r')}.weight() > 2`,
    `'1' in ${A('k', 'valueCoding.code')}`, `('1' in ${A('k', 'valueCoding.code')}).not()`, `${A('k')}.count() > 1`, `${A('k')}.exists()`, `${A('k')}.empty()`,
    `${A('d')} < @2020-01-11`, `${A('d')} = @2020-02-29`, `${A('d')} < ${A('e')}`, `${A('d')} + 10 days = ${A('e')}`, `${A('d')} <= today()`, `${A('d')} > today() - 7 days`,
    `iif(${A('y')}, ${A('a')} > 5, ${A('a')} < 5)`,
    `(${A('s')}).combine('').first() = (${A('u')}).combine('').first()`, `((${A('s')}).combine('').first()).length() < 3`, `(${A('a')} > 5 or ${A('y')}) ~ true`, `((${A('r', 'valueCoding.code')}).combine('').first() = 'm' ~ true).not()`,
  ])('%s', (expression) => {
    const csv = fromFHIR(form({ type: 'string', extension: ext(FHIR.enableWhenExpression, expression) }));
    const logic = row(csv).branchingLogic;
    expect(logic).not.toBe('');
    const { item, issues } = back(csv);
    expect(issues).toEqual([]);
    for (const answers of ANSWERS) {
      const wanted = evaluate(expression, answers)[0] === true;
      for (const mode of MODES) expect(redcap(logic, fieldsOf(answers), mode), `${logic} ${JSON.stringify(answers)} ${mode.blank}`).toBe(wanted);
      const again = expressionOf(item, FHIR.enableWhenExpression);
      if (again) expect(evaluate(again, answers)[0] === true, `${again} ${JSON.stringify(answers)}`).toBe(wanted);
    }
    expect(fromFHIR(back(csv).q).split('\r\n').at(-2).includes(logic.replace(/"/g, '""'))).toBe(true);
  });
});

describe('a calculation written for a calc field or @CALCTEXT', () => {
  it.each([
    ['integer', `${A('a')} + ${A('b')}`], ['decimal', `(${A('a')} / ${A('b')}).round(2)`], ['integer', `${A('a')} mod ${A('b')}`], ['decimal', `${A('a')} - (${A('b')} - ${A('x')})`], ['decimal', `0 - ${A('a')} * 2`],
    ['decimal', `${A('a')}.power(2)`], ['integer', `${A('s')}.length()`], ['integer', `${A('k')}.count()`], ['decimal', `${A('r')}.weight()`], ['decimal', `${A('k')}.weight().sum()`],
    ['integer', `iif(${A('a')} > 5, 1, 0)`], ['integer', `iif(${A('a')} > 5, 1)`], ['integer', `today().toString().substring(0, 4).toInteger() - 2000`],
    ['boolean', `${A('a')} > 5`], ['boolean', `${A('a')} > 5 or ${A('b')} > 5`],
    ['string', `iif(${A('a')} > 5, 'high', 'low')`], ['string', `${A('s')} & '-' & ${A('u')}`], ['string', `${A('s')} + ${A('u')}`], ['string', `${A('s')}.upper()`], ['string', `${A('s')}.substring(1, 2)`], ['string', `${A('s')}.substring(1)`],
    ['string', `${A('d')}.toString()`], ['text', `iif(${A('y')}, 'yes', 'no')`],
  ])('%s: %s', (type, expression) => {
    const csv = fromFHIR(form({ type, readOnly: true, extension: ext(FHIR.calculatedExpression, expression) }));
    const r = row(csv);
    const tagged = /^@CALCTEXT\((.*)\)$/.exec(r.annotation)?.[1];
    const formula = tagged ?? r.choices;
    expect([r.fieldType, !!formula]).toEqual([tagged ? 'text' : 'calc', true]);
    const { item, issues } = back(csv);
    expect(issues).toEqual([]);
    expect(item.type).toBe(type === 'text' ? 'string' : type);
    const seen = (v) => (v === undefined || v === '' ? '' : v === true ? 1 : v === false ? 0 : typeof v === 'string' && !tagged ? Number(v) : v);
    for (const answers of ANSWERS) {
      const wanted = seen(evaluate(expression, answers)[0]);
      const why = `${formula} ${JSON.stringify(answers)}`;
      const near = (got) => (typeof wanted === 'number' && got !== '' ? expect(Number(got), why).toBeCloseTo(wanted, 6) : expect(got, why).toBe(wanted));
      for (const mode of MODES) near(seen(redcap(formula, fieldsOf(answers), mode)));
      near(seen(evaluate(expressionOf(item, FHIR.calculatedExpression), answers)[0]));
    }
  });

  it.each([[`${A('d')} + 10 days`, "@CALCDATE([d], 10, 'd')"], [`${A('d')} - 2 weeks`, "@CALCDATE([d], -14, 'd')"], [`${A('d')} + 1 week + 1 day`, "@CALCDATE([d], 8, 'd')"], ['today() + 7 days', "@CALCDATE('today', 7, 'd')"]])('a date: %s', (expression, tag) => {
    const csv = fromFHIR(form({ type: 'date', extension: ext(FHIR.calculatedExpression, expression) }));
    expect([row(csv).fieldType, row(csv).textValidation, row(csv).annotation]).toEqual(['text', 'date_ymd', tag]);
    const { item } = back(csv);
    for (const answers of ANSWERS) expect(evaluate(expressionOf(item, FHIR.calculatedExpression), answers).map(String)).toEqual(evaluate(expression, answers).map(String));
  });

  it('spells out a variable of the form', () => {
    const variable = { url: FHIR.variable, valueExpression: { name: 'twice', language: 'text/fhirpath', expression: `${A('a')} * 2` } };
    expect(row(fromFHIR(form({ type: 'integer', extension: ext(FHIR.calculatedExpression, '%twice + 1') }, [variable]))).choices).toBe("if([a] = '', '', [a] * 2 + 1)");
    const own = { url: FHIR.variable, valueExpression: { name: 'loop', language: 'text/fhirpath', expression: '%loop + 1' } };
    expect(row(fromFHIR(form({ type: 'integer', extension: ext(FHIR.calculatedExpression, '%loop') }, [own]))).fieldType).toBe('text');
  });

  it('asks for a variable that is an input, and reads the field back as the variable', async () => {
    const variable = (name, expression) => ({ url: FHIR.variable, valueExpression: { name, language: 'text/fhirpath', expression } });
    const declared = [variable('ageYears', '30'), variable('smoker', 'false'), variable('from', '@2020-01-01'), variable('note', "''"), variable('score', '{}')];
    const q = form({ type: 'integer', extension: [...ext(FHIR.calculatedExpression, `%ageYears * 2 + ${A('a')}`), ...ext(FHIR.enableWhenExpression, "%smoker = true or %weight > 5 or %ageYears >= 18 or %score.exists()")] }, declared);
    const csv = fromFHIR(q);
    const rows = parseCSV(csv);
    expect(rows.at(-1).form).toBe('Variables');
    expect(row(csv).choices).toBe("if([ageyears] = '' or [a] = '', '', [ageyears] * 2 + [a])");
    expect([row(csv, 'ageyears').annotation, row(csv, 'weight').annotation, row(csv, 'smoker').fieldType]).toEqual(['@FHIR-VARIABLE="ageYears" @DEFAULT="30"', '@FHIR-EXTERNAL="weight"', 'yesno']);
    const { item, q: again } = back(csv);
    expect(again.extension).toEqual(declared);
    expect(again.item.some((g) => g.text === 'Variables')).toBe(false);
    expect(expressionOf(item, FHIR.calculatedExpression)).toContain('%ageYears * 2');
    for (const name of ['%smoker = true', '%weight > 5', '(%score).exists()']) expect(expressionOf(item, FHIR.enableWhenExpression)).toContain(name);
    expect(fromFHIR(again)).toBe(csv);
    expect((await new REDCapCompatValidator()._run(q)).filter((i) => i.message.includes('is asked for as a field')).length).toBe(6);
  });

  it.each([['date', `${A('d')} + 1 month`], ['decimal', `${A('s')}.matches('a')`], ['string', "'it''s \"[a]\"'"], ['integer', '%patient.age']])('says so when REDCap has no words for it, and leaves the field to be typed: %s %s', async (type, expression) => {
    const q = form({ type, readOnly: true, extension: ext(FHIR.calculatedExpression, expression) });
    const r = row(fromFHIR(q));
    expect([r.fieldType, r.choices, r.annotation]).toEqual(['text', '', '']);
    expect((await new REDCapCompatValidator()._run(q)).map((i) => i.message).join()).toContain(expression);
  });
});

const HEAD = 'Variable / Field Name,Form Name,Section Header,Field Type,Field Label,"Choices, Calculations, OR Slider Labels",Text Validation Type OR Show Slider Number,Branching Logic (Show field only if...),Field Annotation';
const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const BASE = [['a', 'text', '', 'integer'], ['b', 'text', '', 'integer'], ['x', 'text', '', 'number'], ['s', 'text'], ['u', 'text'], ['d', 'text', '', 'date_ymd'], ['e', 'text', '', 'date_ymd'], ['y', 'yesno'], ['r', 'radio', 'f, F | m, M'], ['k', 'checkbox', '1, One | 2, Two']];
const csvOf = (...rows) => [HEAD, ...[...BASE, ...rows].map(([name, type, choices, valid, logic, note, section]) => [name, 'f', section, type, name, choices, valid, logic, note].map(cell).join(','))].join('\n');

describe('logic written in REDCap', () => {
  it.each([
    ["[a] = '1' and ([b] = '1' or [s] <> '')", [{ a: 1 }, false], [{ a: 1, b: 1 }, true], [{ a: 1, s: 'z' }, true]],
    ['[a] = [b]', [{ a: 1, b: 1 }, true], [{ a: 1, b: 2 }, false]],
    ["datediff([d], [e], 'd', true) > 5", [{ d: '2020-01-01', e: '2020-01-11' }, true], [{ d: '2020-01-01', e: '2020-01-06' }, false], [{ e: '2020-01-11', d: '2020-01-20' }, false], [{}, false]],
    ["datediff([d], 'today', 'y') >= 18", [{ d: '1990-01-01' }, true], [{ d: TODAY }, false]],
    ["[k(1)] <> '1'", [{}, true], [{ k: ['2'] }, true], [{ k: ['1'] }, false]],
    ['sum([k(1)], [k(2)]) >= 2', [{ k: ['1', '2'] }, true], [{ k: ['1'] }, false]],
    ["contains([s], 'AB') or not_contain([u], 'q')", [{ s: 'xab', u: 'q' }, true], [{ s: 'x', u: 'Q' }, false]],
    ["([r] = 'f' AND [y] = '1') OR [a] > 5", [{ r: 'f', y: true }, true], [{ r: 'f' }, false], [{ a: 9 }, true]],
  ])('condition %s', (logic, ...cases) => {
    const { item, issues, q } = back(csvOf(['c', 'text', '', '', logic]));
    expect(issues).toEqual([]);
    const expression = expressionOf(item, FHIR.enableWhenExpression);
    for (const [answers, wanted] of cases) expect(evaluate(expression, answers)[0] === true, JSON.stringify(answers)).toBe(wanted);
    expect(row(fromFHIR(q)).branchingLogic).toBe(logic);
  });

  it.each([
    ['sum([a], [b], 1)', { a: 2 }, 3], ['sum([a], [b])', { a: 2, b: 2 }, 4], ['mean([a], [b], [x])', { a: 2, b: 2, x: 5 }, 3], ['mean([a], [b])', { a: 4 }, 4], ['max([a], [b])', { b: 4 }, 4], ['min([a], [b], 7)', { a: 9, b: 8 }, 7],
    ["rounddown(datediff([d], '2020-06-01', 'y'), 0)", { d: '2000-07-01' }, 19], ["datediff([d], [e], 'd')", { d: '2020-01-11', e: '2020-01-01' }, 10], ["datediff([d], [e], 'd', 'ymd', true)", { d: '2020-01-11', e: '2020-01-01' }, -10],
    ["if([a] = '', '', [a] * 2)", { a: 3 }, 6], ["if([a] = '', '', [a] * 2)", {}, undefined], ["if([a] > 5, 10, '')", { a: 1 }, undefined], ["[k(1)] * 10 + [k(2)]", { k: ['1'] }, 10], ['([a])^(2) + (2)^([b])', { a: 3, b: 3 }, 17],
    ['year([d])', { d: '2020-02-29' }, 2020], ['roundup([x], 1)', { x: 1.21 }, 1.3], ['[y] * 3', { y: true }, 3], ['mod([a], 4)', { a: 9 }, 1], ['length(trim([s]))', { s: ' ab ' }, 2], ['if([y], 1, 0)', { y: true }, 1],
  ])('formula %s', (formula, answers, wanted) => {
    const { item, issues, q } = back(csvOf(['c', 'calc', formula]));
    expect(issues).toEqual([]);
    const [got] = evaluate(expressionOf(item, FHIR.calculatedExpression), answers);
    expect(got === undefined ? got : Number(got)).toBe(wanted);
    expect([item.readOnly, row(fromFHIR(q)).choices]).toEqual([true, formula]);
  });

  it.each([["@CALCTEXT(concat(upper(left([s], 1)), mid([s], 2, 2), '.'))", { s: 'abcd' }, 'Abc.'], ["@HIDDEN @CALCTEXT(if([a] > 5, 'high (over 5)', 'low')) checked", { a: 9 }, 'high (over 5)'], ["@CALCTEXT(right([s], 2))", { s: 'abcd' }, 'cd'], ["@CALCTEXT(replace_text([s], 'b', 'X'))", { s: 'abc' }, 'aXc']])('text %s', (note, answers, wanted) => {
    const { item, issues, q } = back(csvOf(['c', 'text', '', '', '', note]));
    expect(issues).toEqual([]);
    expect(evaluate(expressionOf(item, FHIR.calculatedExpression), answers)).toEqual([wanted]);
    expect(row(fromFHIR(q)).annotation).toBe(note);
  });

  it('a @CALCTEXT changed in the builder replaces the old one and leaves the rest of the annotation', () => {
    const { item, q } = back(csvOf(['c', 'text', '', '', '', "note @CALCTEXT(if([a] > 5, 'x', 'y')) more"]));
    item.extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression.expression = `${A('s')} & '!'`;
    expect(row(fromFHIR(q)).annotation).toBe("note @CALCTEXT(concat([s], '!')) more");
    item.extension = item.extension.filter((e) => e.url !== FHIR.calculatedExpression);
    delete item.readOnly;
    expect(row(fromFHIR(q)).annotation).toBe('note more');
  });

  it('a formula rewritten in REDCap to any number is a decimal again', () => {
    const types = [['[a] + 1', 'integer', 'integer'], ['[a] / 2', 'integer', 'decimal'], ['if([a] > 5, 1, 0)', 'boolean', 'boolean'], ['if([a] > 5, 2, 0)', 'boolean', 'decimal']];
    for (const [formula, tag, type] of types) expect(back(csvOf(['c', 'calc', formula, '', '', `@FHIR-TYPE="${tag}"`])).item.type, formula).toBe(type);
  });

  it('a formula or condition removed in the builder does not come back', () => {
    const { item, q } = back(csvOf(['c', 'calc', "datediff([d], [e], 'd')", '', '[a] = [b]']));
    item.extension = item.extension.filter((e) => e.url !== FHIR.calculatedExpression && e.url !== FHIR.enableWhenExpression);
    expect([row(fromFHIR(q)).choices, row(fromFHIR(q)).branchingLogic]).toEqual(['', '']);
  });

  it('what an earlier version kept without applying it is still written', () => {
    const { item, q } = back(csvOf(['c', 'calc', "datediff([d], [e], 'd')", '', '[a] = [b]'], ['t', 'text', '', '', '', "@CALCTEXT([s])"]));
    const t = q.item[0].item.find((i) => i.linkId === 't');
    for (const i of [item, t]) { i.extension = i.extension.filter((e) => e.url.includes('redcap') && !e.url.endsWith('applied')); delete i.readOnly; }
    item.extension.push({ url: item.extension[0].url.replace(/[^/]+$/, 'branching-kept'), valueBoolean: true });
    const csv = fromFHIR(q);
    expect([row(csv).choices, row(csv).branchingLogic, row(csv, 't').annotation]).toEqual(["datediff([d], [e], 'd')", '[a] = [b]', '@CALCTEXT([s])']);
  });
});

describe('settings of a group', () => {
  const when = (question, n) => ({ enableWhen: [{ question, operator: '>', answerInteger: n }] });
  const text = (linkId, more) => ({ linkId, text: linkId, type: 'string', ...more });
  const grouped = (group, ...item) => ({ resourceType: 'Questionnaire', item: [...structuredClone(FORM), { linkId: 'form', text: 'form', type: 'group', item: [{ linkId: 'g', text: 'Section', type: 'group', item, ...group }] }] });

  it('a condition of a group is written on each of its fields, joined with their own', () => {
    const csv = fromFHIR(grouped(when('a', 5), text('p'), text('q', when('b', 2)), text('z', { extension: ext(FHIR.enableWhenExpression, `${A('a')} > ${A('b')} or ${A('y')}`) })));
    expect(row(csv, 'p').branchingLogic).toBe('[a] > 5');
    expect(row(csv, 'q').branchingLogic).toBe('([a] > 5) AND ([b] > 2)');
    expect(row(csv, 'z').branchingLogic).toBe("([a] > 5) and (([a] <> '' and [b] <> '' and [a] > [b]) or [y] = '1')");
  });

  it('what all fields of a section share comes back on the section, and is written the same again', () => {
    const csv = fromFHIR(grouped(when('a', 5), text('p'), text('q', when('b', 2))));
    const q = toFHIR(parseCSV(csv));
    const [section] = q.item.find((g) => g.text === 'form').item;
    expect([section.enableWhen, section.item.map((i) => i.enableWhen?.length)]).toEqual([[{ question: 'a', operator: '>', answerInteger: 5 }], [undefined, 1]]);
    expect(fromFHIR(q)).toBe(csv);
  });

  it('hidden and read-only groups say so on their fields', () => {
    const csv = fromFHIR(grouped({ readOnly: true, extension: [{ url: FHIR.hidden, valueBoolean: true }] }, text('p'), text('q', { type: 'integer' })));
    expect([row(csv, 'p').annotation, row(csv, 'q').annotation]).toEqual(['@HIDDEN @READONLY', '@HIDDEN @READONLY']);
    expect(fromFHIR(toFHIR(parseCSV(csv)))).toBe(csv);
  });

  it('a group condition it cannot say is named, the fields keep their own', async () => {
    const q = grouped({ extension: ext(FHIR.enableWhenExpression, `${A('s')}.matches('a')`) }, text('p', when('a', 5)));
    expect(row(fromFHIR(q), 'p').branchingLogic).toBe('[a] > 5');
    expect((await new REDCapCompatValidator()._run(q)).find((i) => i.nodeId === 'g').message).toContain('matches');
  });
});
