// Conditions and calculations of the builder as REDCap logic and back: the same answers give the same result on both sides.
import { describe, it, expect } from 'vitest';
import { loadFhirpath } from './helpers/fhirpath-node.js';
import { redcap } from './helpers/redcap-eval.js';
import { fhirModel } from '../js/fhir/fhir-model.js';
import { parseCSV } from '../js/fhir/converters/redcap/parse-csv.js';
import { toFHIR } from '../js/fhir/converters/redcap/to-fhir.js';
import { fromFHIR } from '../js/fhir/converters/redcap/from-fhir.js';
import { REDCapCompatValidator } from '../js/fhir/validators/redcap-compat.js';
import { dayNumber } from '../js/fhir/expr-builder/gallery/date-math.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const fp = loadFhirpath();
const TODAY = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const A = (id, value = 'value') => `%resource.repeat(item).where(linkId='${id}').answer.${value}`;
const coded = (code, weight) => ({ valueCoding: { code, display: code }, ...(weight === undefined ? {} : { extension: [{ url: FHIR.itemWeight, valueDecimal: weight }] }) });
const FORM = [
  { linkId: 'a', type: 'integer' }, { linkId: 'b', type: 'integer' }, { linkId: 'x', type: 'decimal' }, { linkId: 's', type: 'string' }, { linkId: 'u', type: 'string' },
  { linkId: 'd', type: 'date' }, { linkId: 'e', type: 'date' }, { linkId: 'y', type: 'boolean' }, { linkId: 't', type: 'dateTime' }, { linkId: 'v', type: 'dateTime' },
  { linkId: 'r', type: 'choice', answerOption: [coded('f', 1), coded('m', 5)] }, { linkId: 'k', type: 'choice', repeats: true, answerOption: [coded('1', 2), coded('2', 3)] }, { linkId: 'h', type: 'choice', repeats: true, answerOption: [coded('LA6111-4'), coded('x y')] },
].map((i) => ({ text: i.linkId, ...i }));
const KEY = { a: 'valueInteger', b: 'valueInteger', x: 'valueDecimal', s: 'valueString', u: 'valueString', d: 'valueDate', e: 'valueDate', y: 'valueBoolean', t: 'valueDateTime', v: 'valueDateTime' };
const ANSWERS = [{}, { a: 1 }, { b: 1 }, { a: 9, b: 2 }, { a: 2, b: 9 }, { a: 0, b: 0 }, { a: -3, b: 2 }, { x: 1.25 }, { x: -1.5, a: 1 }, { s: 'Abc' }, { s: 'abc', u: 'ABC' }, { s: 'x-ab', u: 'x' },
  { d: '2020-02-29' }, { d: '2020-01-01', e: '2020-01-11' }, { d: TODAY }, { d: '1900-01-01', e: '2099-12-31' }, { y: true }, { y: false, a: 9 }, { r: 'f' }, { r: 'm', a: 9 }, { k: ['1'] }, { k: ['1', '2'], r: 'f' }, { h: ['LA6111-4'] }, { h: ['x y'], y: true, b: 2 }, { t: '2020-01-01T10:00:00Z' }, { t: '2020-01-01T10:00:00Z', v: '2020-01-01T12:30:00Z' }, { t: '2999-01-01T00:00:00Z', s: 'a' }, { a: 4, b: -7, x: 7.5, u: 'abc' }];
const responseOf = (answers) => ({ resourceType: 'QuestionnaireResponse', item: Object.entries(answers).map(([linkId, v]) => ({ linkId, answer: [v].flat().map((one) => (KEY[linkId] ? { [KEY[linkId]]: one } : { valueCoding: { code: one, display: one } })) })) });
const fieldsOf = (answers) => Object.fromEntries(Object.entries(answers).flatMap(([id, v]) => (Array.isArray(v) ? v.map((c) => [`${id}(${c})`, '1']) : [[id, v === true ? '1' : v === false ? '0' : v]])));
const evaluate = (expression, answers, q = { resourceType: 'Questionnaire', item: FORM }) => { const qr = responseOf(answers); return fp.evaluate(qr, expression, { resource: qr, questionnaire: q }, fhirModel()).map((v) => (v?.toJSON ? v.toJSON() : v)); };
const ext = (url, expression) => [{ url, valueExpression: { language: 'text/fhirpath', expression } }];
const form = (item, extension) => ({ resourceType: 'Questionnaire', status: 'draft', ...(extension ? { extension } : {}), item: [...structuredClone(FORM), { linkId: 'c', text: 'c', ...item }] });
// without the notes of the builder, so that what is read is the logic of REDCap itself; redcap-kept.test.js reads them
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
    `'LA6111-4' in ${A('h', 'valueCoding.code')}`, `'x y' in ${A('h', 'valueCoding.code')} or ${A('h')}.count() > 1`, `${A('t')} < now()`, `${A('t')} < ${A('v')}`, `${A('t')} >= ${A('v')}`,
    `iif(iif(${A('y')}, ${A('a')} > 5, ${A('b')} > 1), true, false)`, `iif(${A('y')}, ${A('a')} > 5, ${A('b')} > 1).not()`, `${A('s')}.substring(1, 2) != 'b'`, `${A('y')}.toString() = 'true'`, `(${A('s')} & ${A('y')}.toString()) = 'true'`,
    `${A('d')}.toString() != ${A('u')}`, `${A('a')}.abs() > 2`, `${A('a')}.sqrt() < 2`, `${A('d')} = ${A('e')}`, `${A('d')} != ${A('e')}`,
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
    ['string', `${A('d')}.toString()`], ['string', `${A('s')} & ${A('y')}.toString()`], ['string', `${A('s')} + ${A('s')}.substring(2)`],
    ['boolean', `${A('s')}.substring(3) != 'x'`], ['integer', `${A('s')}.substring(2).length() + 1`],
    ['boolean', `iif(${A('y')}, true, false)`], ['boolean', `iif(${A('y')} or ${A('a')} > 5, true, false)`], ['boolean', `iif(${A('a')} > 5, true, false)`], ['boolean', `${A('a')} / ${A('b')} > 1`],
    ['decimal', `${A('a')}.abs() + 1`], ['decimal', `${A('a')}.sqrt()`], ['decimal', `(${A('a')} + 4).ln()`], ['decimal', `(${A('a')} + 4).log(10)`], ['decimal', `(${A('a')} + 4).log(2)`], ['decimal', `${A('a')}.exp()`], ['integer', `${A('x')}.floor()`], ['integer', `${A('x')}.ceiling()`], ['integer', `${A('x')}.truncate()`], ['integer', `${A('a')} div 4`],
    ['integer', `${dayNumber(A('e'))} - ${dayNumber(A('d'))}`], ['text', `iif(${A('y')}, 'yes', 'no')`],
  ])('%s: %s', (type, expression) => {
    const csv = fromFHIR(form({ type, readOnly: true, extension: ext(FHIR.calculatedExpression, expression) }));
    const r = row(csv);
    const tagged = /^@CALCTEXT\((.*)\)(?: @FHIR-TYPE="text")?$/.exec(r.annotation)?.[1];
    const formula = tagged ?? r.choices;
    expect([r.fieldType, !!formula]).toEqual([tagged ? 'text' : 'calc', true]);
    const { item, issues } = back(csv);
    expect(issues).toEqual([]);
    expect(item.type).toBe(type);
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
    expect(again.extension.slice(0, -1)).toEqual(declared); // the last one is the title of the import
    expect(again.item.some((g) => g.text === 'Variables')).toBe(false);
    expect(expressionOf(item, FHIR.calculatedExpression)).toContain('%ageYears * 2');
    for (const name of ['%smoker = true', '%weight > 5', '(%score).exists()']) expect(expressionOf(item, FHIR.enableWhenExpression)).toContain(name);
    expect(fromFHIR(again)).toBe(csv);
    const titled = fromFHIR({ ...q, title: 'T' });
    expect(fromFHIR(toFHIR(parseCSV(titled)))).toBe(titled);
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

describe('a REDCap formula edited in the builder is written in REDCap again', () => {
  it.each(["abs([a]-[b])", 'rounddown([a]/[b],0)', 'sqrt([a])', 'floor([a]/2)', 'log([x],10)', 'log([x],2)', 'log([x])', 'exp([x])', 'max([a],[b])', 'min([a],[b],7)', 'mean([a],[b])', 'mean([a],[b]+1)', 'sum([a],[b],1)', 'roundup([a]/3,1)',
    "datediff([d],'today','y')", "datediff([d],[e],'d',true)", 'length(trim([s]))', "length(replace_text([s],'b',''))", 'length(right([s],2))', 'year([d])', '[r]*2', 'mod([a],4)', '[k(1)] + 2'])('%s', (formula) => {
    const { item, q } = back(csvOf(['c', 'calc', formula]));
    const calculated = item.extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression;
    calculated.expression = `(${calculated.expression}) + 1`;
    const text = row(fromFHIR(q)).choices;
    expect(text).not.toBe('');
    for (const answers of ANSWERS.filter(({ r }) => !r)) { // a code that is no number
      const [wanted] = evaluate(calculated.expression, answers);
      for (const mode of MODES) {
        const got = redcap(text, fieldsOf(answers), mode);
        if (wanted === undefined || Number.isNaN(wanted)) expect(got, `${text} ${JSON.stringify(answers)}`).toBe(''); else expect(Number(got), `${text} ${JSON.stringify(answers)}`).toBeCloseTo(Number(wanted), 6);
      }
    }
  });
});

describe('nothing is lost where the builder and REDCap differ', () => {
  const messages = async (q) => (await new REDCapCompatValidator()._run(q)).map((i) => i.message).join('\n');
  const RCEXT = 'http://fhir-qb.app/redcap/';

  it.each([['radio', '1, Yes | 2, No'], ['notes', ''], ['yesno', ''], ['descriptive', ''], ['dropdown', '1, Yes']])('@CALCTEXT on a %s field leaves the field as it is', (type, choices) => {
    const { q, issues } = back(csvOf(['c', type, choices, '', '', '@CALCTEXT([no_field])']));
    expect(issues).toHaveLength(1);
    const again = row(fromFHIR(q));
    expect([again.fieldType, again.choices, again.annotation]).toEqual([type, choices, '@CALCTEXT([no_field])']);
  });

  it('@CALCTEXT of a notes field calculates, and stays a notes field when it is changed', () => {
    const { item, q } = back(csvOf(['c', 'notes', '', '', '', '@CALCTEXT([s])']));
    expect([item.type, row(fromFHIR(q)).fieldType]).toEqual(['text', 'notes']);
    item.extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression.expression = A('u');
    expect([row(fromFHIR(q)).fieldType, row(fromFHIR(q)).annotation]).toEqual(['notes', "@CALCTEXT(if([u] = '', '', [u]))"]);
  });

  it('a formula that cannot be read does not lock the field, and is written again', () => {
    for (const formula of ['[event_1_arm_1][a] + 1', '[k] + 1', 'abs([d])', 'stdev([a], [b])']) {
      const { item, issues, q } = back(csvOf(['c', 'calc', formula]));
      expect([issues.length, item.readOnly, expressionOf(item, FHIR.calculatedExpression), row(fromFHIR(q)).choices]).toEqual([1, undefined, undefined, formula]);
    }
  });

  it('right() of a shorter text is the text', () => {
    const { item, q } = back(csvOf(['c', 'text', '', '', '', '@CALCTEXT(right([s], 2))']));
    const calculated = item.extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression;
    expect(['a', 'abc'].map((s) => evaluate(calculated.expression, { s })[0])).toEqual(['a', 'bc']);
    calculated.expression = `(${calculated.expression}) & '!'`;
    expect(row(fromFHIR(q)).annotation).toBe("@CALCTEXT(concat(if([s] = '', '', right([s], 2)), '!'))");
  });

  it('a @CALCTEXT beside the formula of a calc field stays', () => {
    const { q, issues } = back(csvOf(['c', 'calc', '[a] * 2', '', '', '@CALCTEXT([a] + 1) @HIDDEN']));
    expect([issues.length, row(fromFHIR(q)).choices, row(fromFHIR(q)).annotation]).toEqual([1, '[a] * 2', '@CALCTEXT([a] + 1) @HIDDEN']);
  });

  it('codes with brackets stay as they were in a form from REDCap, since its unread logic names them', () => {
    const { q } = back(csvOf(['w', 'checkbox', '1, One | 3(a), Three'], ['c', 'text', '', '', "[w(3(a))] = '1'"]));
    expect([row(fromFHIR(q), 'w').choices, row(fromFHIR(q)).branchingLogic]).toEqual(['1, One | 3(a), Three', "[w(3(a))] = '1'"]);
  });

  it('says that a formula never calculated here is replaced or cannot be held', async () => {
    const { item, q } = back(csvOf(['c', 'calc', 'stdev([a], [b])']));
    item.type = 'string';
    expect(await messages(q)).toContain('the question is not a decimal number any more');
    item.type = 'decimal';
    item.extension.push(...ext(FHIR.calculatedExpression, `${A('a')} + 1`));
    expect(await messages(q)).toContain('is replaced by the calculation made in the builder: stdev([a], [b])');
    item.extension.at(-1).valueExpression.expression = `${A('s')}.matches('x')`;
    expect(await messages(q)).toContain('is not written any more, since the question has a calculation of the builder: stdev([a], [b])');
    const removed = back(csvOf(['c', 'calc', "datediff([d], [e], 'd')"]));
    removed.item.extension = removed.item.extension.filter((e) => e.url !== FHIR.calculatedExpression);
    expect(await messages(removed.q)).not.toContain('formula');
  });

  it('a condition given to a section keeps the logic of its fields that was never applied', async () => {
    const { q } = back(csvOf(['c', 'text', '', '', "[event_1_arm_1][a] = '1'"], ['c2', 'text']));
    Object.assign(q.item[0], { enableWhen: [{ question: 'b', operator: '>', answerInteger: 5 }] });
    expect([row(fromFHIR(q)).branchingLogic, row(fromFHIR(q), 'c2').branchingLogic]).toEqual(["([b] > 5) and ([event_1_arm_1][a] = '1')", '[b] > 5']);
    expect(await messages(q)).not.toContain('replaced');
  });

  it('a group condition that reads the question it would be written for is reported, not written as null', async () => {
    const q = { resourceType: 'Questionnaire', item: [{ linkId: 'g', text: 'g', type: 'group', extension: ext(FHIR.enableWhenExpression, `${A('p')}.empty()`), item: [{ linkId: 'p', text: 'p', type: 'string', enableWhen: [{ question: 'b', operator: '<', answerInteger: 9 }] }, { linkId: 'b', text: 'b', type: 'integer' }] }] };
    expect(row(fromFHIR(q), 'p').branchingLogic).toBe('[b] < 9');
    expect(await messages(q)).toContain('which reads this question itself');
  });

  it('a calculated yes/no is one for the rows before it too', () => {
    const { item } = back(csvOf(['c', 'text', '', '', "[flag] = '1' and [a] > [b]"], ['flag', 'calc', 'if([a] > 5, 1, 0)', '', '', '@FHIR-TYPE="boolean"']));
    expect(evaluate(`iif(${expressionOf(item, FHIR.enableWhenExpression).replaceAll("where(linkId='flag')", "where(linkId='y')")}, true, false)`, { a: 9, b: 2, y: true })).toEqual([true]);
    expect(back(csvOf(['c', 'text', '', '', "[flag] = '1'"], ['flag', 'calc', 'if([a] > 5, 1, 0)', '', '', '@FHIR-TYPE="boolean"'])).item.enableWhen).toEqual([{ question: 'flag', operator: '=', answerBoolean: true }]);
  });

  it('two blank fields are the same to REDCap', () => {
    for (const [logic, both, one] of [['[d] = [e]', true, false], ['[d] <> [e]', false, true], ["[d] <> '' and [d] = [e]", false, false]]) {
      const expression = expressionOf(back(csvOf(['c', 'text', '', '', logic])).item, FHIR.enableWhenExpression);
      expect([{}, { d: '2020-01-01' }].map((a) => evaluate(expression, a)[0] === true), logic).toEqual([both, one]);
    }
  });

  it('a length that is a question is not cut off a substring', async () => {
    const q = form({ type: 'string', extension: ext(FHIR.calculatedExpression, `${A('s')}.substring(0, ${A('a')})`) });
    expect(row(fromFHIR(q)).annotation).not.toContain('CALCTEXT');
    expect(await messages(q)).toContain('REDCap cannot say the calculation');
  });

  it('codes that are written another way are not searched as text; brackets leave checkbox codes', () => {
    const q = form({ type: 'string', extension: ext(FHIR.enableWhenExpression, "'q(1)' in %resource.repeat(item).where(linkId='w').answer.valueCoding.code") });
    q.item.unshift({ linkId: 'w', text: 'w', type: 'choice', repeats: true, answerOption: [coded('q(1)')] }, { linkId: 'z', text: 'z', type: 'choice', answerOption: [coded('a,b')] });
    expect([row(fromFHIR(q), 'w').choices, row(fromFHIR(q)).branchingLogic]).toEqual(['q_1_, q(1)', "[w(q_1_)] = '1'"]);
    expect(back(fromFHIR(q)).issues).toEqual([]);
    q.item.at(-1).extension = ext(FHIR.enableWhenExpression, `${A('z', 'valueCoding.code')}.contains(',')`);
    expect(row(fromFHIR(q)).branchingLogic).toBe('');
  });

  const variable = (name, expression, more) => ({ url: FHIR.variable, valueExpression: { ...more, name, language: 'text/fhirpath', expression } });
  it('the value of every fixed variable comes back, also one that @DEFAULT cannot hold', async () => {
    const declared = [variable('unit', "'[iU]/L'"), variable('both', "'it\\'s \"q\"'"), variable('lines', "'a\\nb'"), variable('blank', "''"), variable('none', '{}'), variable('named', '5', { description: 'Weight, kg' })];
    const q = form({ type: 'string', extension: ext(FHIR.calculatedExpression, `${A('s')} & %unit & %none`) }, declared);
    const csv = fromFHIR(q);
    expect([row(csv, 'unit').annotation, row(csv, 'named').fieldLabel]).toEqual(['@FHIR-VARIABLE="unit" @FHIR-VALUE="%5BiU%5D%2FL"', 'Weight, kg']);
    expect(back(csv).q.extension.slice(0, -1)).toEqual(declared);
    const report = await messages(q);
    expect(report.match(/holds square brackets/g)).toHaveLength(3);
    expect(report).not.toContain("questionnaire's extensions");
  });

  it('what REDCap users change on the field of a variable is read or named', () => {
    const HEADER = HEAD.replace('Field Annotation', 'Field Annotation,Field Note');
    const read = (label, logic, annotation, valid = 'number') => { const issues = []; const q = toFHIR(parseCSV([HEADER, ['q1', 'f', '', 'text', 'q1', '', '', '', '', ''].map(cell).join(','), ['w', 'Variables', '', 'text', label, '', valid, logic, annotation, ''].map(cell).join(',')].join('\n')), { issues }); return [q.extension?.[0].valueExpression, issues.map((i) => i.message).join()]; };
    expect(read('Body weight', '', '@FHIR-VARIABLE="w" @DEFAULT=".5"')).toEqual([{ description: 'Body weight', name: 'w', language: 'text/fhirpath', expression: '0.5' }, '']);
    const [none, why] = read('w', "[q1] = 'x'", '@FHIR-VARIABLE="w" @DEFAULT="1,5"');
    expect(none.expression).toBe('{}');
    expect(why).toContain('branching logic');
    expect(why).toContain('"1,5" cannot be read');
    expect(read('Body weight', '', '@FHIR-EXTERNAL="w" @DEFAULT="5"')[1]).toContain('label, default');
    expect(read('w', '', '@FHIR-VARIABLE="w" @CALCTEXT([q1])')[1]).toContain('calculation');
    expect(read('w', '', '@FHIR-VARIABLE="w" @DEFAULT=".5"', '')[0].expression).toBe("'.5'");
  });

  it('knows its own extension names', () => expect(back(csvOf(['c', 'calc', '[a] + 1'])).item.extension.some((e) => e.url === `${RCEXT}applied` && e.valueString === 'CALC')).toBe(true));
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
