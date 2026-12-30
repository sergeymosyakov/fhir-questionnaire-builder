// @vitest-environment jsdom
// choice_filter (a condition read with the columns of each option) becomes answerOptionsToggleExpression, and the filter text comes back.
import { describe, it, expect } from 'vitest';
import fhirpath from 'fhirpath';
import { writeWorkbook } from '../js/fhir/converters/xlsform/xlsx.js';
import { parseXlsform, toFHIR } from '../js/fhir/converters/xlsform/index.js';
import { toSheets } from '../js/fhir/converters/xlsform/from-fhir.js';
import { parseExpr } from '../js/fhir/converters/formula/parse-xpath.js';
import { bindColumns, choiceToggles } from '../js/fhir/converters/xlsform/expr.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const types = { region: { type: 'choice' }, pre: { type: 'string' }, min: { type: 'integer' }, count: { type: 'integer', repeats: false } };
const ctx = { typeOf: (n) => types[n] };
const rowsOf = (...r) => r.map(([name, region, extra]) => ({ name, region, ...(extra ? { extra } : {}) }));

describe('parsing a filter with column names', () => {
  it('a bare name is a column only when asked for', () => {
    expect(parseExpr('region = ${region}')).toBeNull();
    expect(parseExpr('region = ${region}', { columns: true })).toMatchObject({ k: 'bin', op: '=', l: { k: 'col', name: 'region' } });
  });
  it('binds each column to the value of the option row', () => {
    const ast = parseExpr('region = ${region} and level > min', { columns: true });
    expect(bindColumns(ast, { region: 'north', min: '3', level: '5' })).toMatchObject({ op: 'and', l: { r: { k: 'ref' } }, r: { op: '>', r: { k: 'str', v: '3' } } });
    expect(bindColumns(parseExpr('region = ${region}', { columns: true }), { region: 'north' }).l).toEqual({ k: 'str', v: 'north' });
    expect(bindColumns(parseExpr('x > 0', { columns: true }), { x: '-2' }).l).toEqual({ k: 'str', v: '-2' }); // a cell is text, as in XLSForm
    expect(bindColumns(parseExpr('x > 0', { columns: true }), { x: '' }).l).toEqual({ k: 'str', v: '' });
  });
  it('a column that does not exist makes it null, also inside a call', () => {
    expect(bindColumns(parseExpr('nope = 1', { columns: true }), { region: 'a' })).toBeNull();
    expect(bindColumns(parseExpr('starts-with(name, ${pre})', { columns: true }), { region: 'a' })).toBeNull();
  });
});

describe('toggles of a filter', () => {
  it('one toggle per distinct condition, with the codes it covers', () => {
    const t = choiceToggles('region = ${region}', rowsOf(['n1', 'north'], ['n2', 'north'], ['s1', 'south']), ctx);
    expect(t.map((x) => x.codes)).toEqual([['n1', 'n2'], ['s1']]);
    expect(new Set(t.map((x) => x.expression)).size).toBe(2);
  });
  it.each([['not a condition', 'region'], ['a function with no form', 'decimal-date-time(region) > 2'], ['an unknown question', "region = ${nope}"], ['an unknown column', 'zone = ${region}']])('is null for %s', (_n, text) => {
    expect(choiceToggles(text, rowsOf(['a', 'x']), ctx)).toBeNull();
  });
  it('is null when one option cannot be read (a missing column)', () => {
    expect(choiceToggles('extra = ${region}', [{ name: 'a', region: 'x', extra: 'x' }, { name: 'b', region: 'y' }], ctx)).toBeNull();
  });
  it('an expression is true for the answer of its options and not for another', () => {
    const [north, south] = choiceToggles('region = ${region}', rowsOf(['n1', 'north'], ['s1', 'south']), ctx);
    const qr = (code) => ({ resourceType: 'QuestionnaireResponse', item: code ? [{ linkId: 'region', answer: [{ valueCoding: { code } }] }] : [] });
    const run = (t, code) => fhirpath.evaluate(qr(code), t.expression, { resource: qr(code) });
    expect(run(north, 'north')).toEqual([true]);
    expect(run(north, 'south')).toEqual([false]);
    expect(run(south, 'south')).toEqual([true]);
    expect(run(north, null)).toEqual([false]); // nothing chosen yet: the options of a region are not offered
  });
  it('codes that look like numbers are told apart as text: 1 and 01 are two conditions, each evaluating', () => {
    const t = choiceToggles('region = ${region}', rowsOf(['a', '1'], ['b', '01'], ['c', '2'], ['d', '']), ctx);
    expect(t.map((x) => x.codes)).toEqual([['a'], ['b'], ['c'], ['d']]);
    const qr = (code) => ({ resourceType: 'QuestionnaireResponse', item: code ? [{ linkId: 'region', answer: [{ valueCoding: { code } }] }] : [] });
    const on = (code) => t.filter((x) => fhirpath.evaluate(qr(code), x.expression, { resource: qr(code) })[0] === true).flatMap((x) => x.codes);
    expect(on('1')).toEqual(['a']);
    expect(on('01')).toEqual(['b']);
    expect(on('2')).toEqual(['c']);
    expect(on(null)).toEqual(['d']); // nothing chosen: an option with an empty cell is offered, as in XLSForm
  });
  it('a filter on a function of the option name', () => {
    const t = choiceToggles('starts-with(name, ${pre})', rowsOf(['abc', ''], ['xyz', '']), ctx);
    expect(t).toHaveLength(2);
    const qr = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'pre', answer: [{ valueString: 'ab' }] }] };
    expect(t.map((x) => fhirpath.evaluate(qr, x.expression, { resource: qr })[0])).toEqual([true, false]);
  });
});

describe('the converter', () => {
  const wb = () => parseXlsform(writeWorkbook([
    { name: 'survey', rows: [['type', 'name', 'label', 'choice_filter'], ['select_one region', 'region', 'Region'], ['select_one city', 'city', 'City', 'region = ${region}'], ['select_one city', 'plain', 'No filter'], ['select_one city', 'bad', 'Bad', 'zone = ${region}']] },
    { name: 'choices', rows: [['list_name', 'name', 'label', 'region'], ['region', 'north', 'North'], ['region', 'south', 'South'], ['city', 'n1', 'N One', 'north'], ['city', 'n2', 'N Two', 'north'], ['city', 's1', 'S One', 'south']] },
    { name: 'settings', rows: [['form_title'], ['T']] },
  ]));
  const issues = [];
  const q = toFHIR(wb(), { issues });
  const find = (id) => q.item.find((i) => i.linkId === id);
  const toggles = (item) => (item.extension || []).filter((e) => e.url === FHIR.answerOptionsToggleExpression);

  it('a question with a filter gets one toggle per condition', () => {
    const t = toggles(find('city'));
    expect(t).toHaveLength(2);
    expect(t[0].extension.filter((e) => e.url === 'option').map((e) => e.valueCoding)).toEqual([{ code: 'n1', display: 'N One' }, { code: 'n2', display: 'N Two' }]);
    expect(t[0].extension.find((e) => e.url === 'expression').valueExpression.language).toBe('text/fhirpath');
  });
  it('a question without a filter, or a filter that cannot be converted, gets none, and the second is reported', () => {
    expect(toggles(find('plain'))).toEqual([]);
    expect(toggles(find('bad'))).toEqual([]);
    expect(issues.some((i) => i.nodeId === 'bad' && i.severity === 'warning' && /choice_filter/.test(i.message))).toBe(true);
    expect(issues.some((i) => i.nodeId === 'city' && i.severity === 'info' && /choice_filter/.test(i.message))).toBe(true);
    expect(issues.some((i) => i.nodeId === 'city' && i.severity === 'warning')).toBe(false);
  });
  it('the filter text comes back on export, and the option columns with it', () => {
    const out = toSheets(q, {});
    const head = out.survey[0];
    const row = (name) => Object.fromEntries(head.map((h, i) => [h, out.survey.find((r) => r[1] === name)[i]]));
    expect(row('city').choice_filter).toBe('region = ${region}');
    expect(row('plain').choice_filter ?? '').toBe('');
    expect(out.choices[0]).toContain('region');
    expect(out.choices.filter((r) => r[0] === 'city').map((r) => r[out.choices[0].indexOf('region')])).toEqual(['north', 'north', 'south']);
  });
  it('the compatibility report: toggles of an imported filter go back as its text, other toggles are said to be dropped', async () => {
    const { XLSFormCompatValidator } = await import('../js/fhir/validators/xlsform-compat.js');
    const v = new XLSFormCompatValidator();
    v.enabled = true;
    expect((await v._run(q, [], {})).filter((i) => /answerOptionsToggleExpression/.test(i.message))).toEqual([]);
    const native = { resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'c', type: 'choice', text: 'C', answerOption: [{ valueCoding: { code: 'a' } }], extension: [{ url: FHIR.answerOptionsToggleExpression, extension: [{ url: 'option', valueCoding: { code: 'a' } }, { url: 'expression', valueExpression: { expression: 'true' } }] }] }] };
    expect((await v._run(native, [], {})).some((i) => i.nodeId === 'c' && /answerOptionsToggleExpression/.test(i.message))).toBe(true);
  });
  it('changed toggles: the filter is no longer written, the report says so', async () => {
    const edited = JSON.parse(JSON.stringify(q));
    const city = edited.item.find((i) => i.linkId === 'city');
    city.extension.find((e) => e.url === FHIR.answerOptionsToggleExpression).extension.find((x) => x.url === 'expression').valueExpression.expression = 'true';
    const issues = [];
    const out = toSheets(edited, { issues });
    const at = out.survey[0].indexOf('choice_filter');
    expect(at < 0 || out.survey.find((r) => r[1] === 'city')[at] === '').toBe(true);
    expect(issues.some((i) => i.nodeId === 'city' && /toggles .* changed .* choice_filter is not exported/.test(i.message))).toBe(true);
    const { XLSFormCompatValidator } = await import('../js/fhir/validators/xlsform-compat.js');
    const v = new XLSFormCompatValidator();
    v.enabled = true;
    expect((await v._run(edited, [], {})).some((i) => i.nodeId === 'city' && /answerOptionsToggleExpression/.test(i.message))).toBe(true);
  });
  it('a filter that could not be converted is still written back as its text', () => {
    const out = toSheets(q, {});
    const at = out.survey[0].indexOf('choice_filter');
    expect(out.survey.find((r) => r[1] === 'bad')[at]).toBe('zone = ${region}');
  });
  it('the compatibility check no longer says the filter is not applied', async () => {
    const { validateXlsform } = await import('../js/fhir/converters/xlsform/validate.js');
    expect(validateXlsform(wb()).some((i) => /not applied/.test(i.message))).toBe(false);
  });
});
