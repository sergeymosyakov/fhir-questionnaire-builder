// Cells, variables, cycles and document properties of an exported or edited workbook.
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { loadFhirpath } from './helpers/fhirpath-node.js';
import { fromFHIR, toSheets } from '../js/fhir/converters/xlsform/from-fhir.js';
import { toFHIR } from '../js/fhir/converters/xlsform/to-fhir.js';
import { parseXlsform } from '../js/fhir/converters/xlsform/parse.js';
import { withOriginal } from '../js/fhir/converters/xlsform/edited.js';
import { readWorkbook, writeWorkbook, readProperties } from '../js/fhir/converters/xlsform/xlsx.js';
import { parseExpr } from '../js/fhir/converters/formula/parse-xpath.js';
import { toFhirPath } from '../js/fhir/converters/formula/to-fhirpath.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const fhirpath = loadFhirpath();
const A = (id, v = 'value') => `%resource.item.where(linkId='${id}').answer.${v}`;
const expr = (url, expression) => ({ url, valueExpression: { language: 'text/fhirpath', expression } });
const form = (item, more = {}) => ({ resourceType: 'Questionnaire', status: 'active', title: 'T', item, ...more });
const int = (linkId, more = {}) => ({ linkId, type: 'integer', text: linkId, ...more });
const computed = (linkId, expression, type = 'integer') => ({ linkId, type, text: linkId, readOnly: true, extension: [expr(FHIR.calculatedExpression, expression)] });
const coded = (linkId, options, more = {}) => ({ linkId, type: 'choice', text: linkId, answerOption: options, ...more });

/** Exports, lets `edit` change the sheets, imports without the original. */
function reload(q, edit = () => {}, { original = false } = {}) {
  const bytes = fromFHIR(q, { fhirpath, embedOriginal: original });
  const sheets = readWorkbook(bytes);
  const rows = (name) => sheets.find((s) => s.name === name).rows;
  const cell = (row, column, value, sheet = 'survey') => {
    const table = rows(sheet);
    let at = table[0].indexOf(column);
    if (at < 0) at = table[0].push(column) - 1;
    const line = table.find((r) => r[table[0].indexOf('name')] === row);
    if (value !== undefined) line[at] = value;
    return line[at] ?? '';
  };
  edit({ cell, rows });
  const parsed = parseXlsform(writeWorkbook(sheets, original === 'no-properties' ? [] : readProperties(bytes)));
  const issues = [];
  let back = toFHIR(parsed, { issues });
  if (original) back = withOriginal(parsed, back, { fhirpath, issues });
  return { q: back, item: (id) => back.item.find((i) => i.linkId === id), messages: issues.map((i) => i.message), cell };
}
const sheetRows = (q) => {
  const issues = [];
  const { survey } = toSheets(q, { fhirpath, issues });
  const [head, ...rows] = survey;
  return { row: (name) => Object.fromEntries(head.map((h, i) => [h, rows.find((r) => r[head.indexOf('name')] === name)?.[i] ?? ''])), messages: issues.map((i) => i.message) };
};

describe('cells the file reader trims', () => {
  const limited = form([
    { linkId: 'a', type: 'string', text: 'A', maxLength: 5, extension: [{ url: FHIR.minLength, valueInteger: 2 }, { url: FHIR.constraint, extension: [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' }, { url: 'human', valueString: 'Too small ' }, { url: 'expression', valueString: '$this.length() > 1' }] }] },
    { linkId: 'w', type: 'decimal', text: 'W', extension: [{ url: FHIR.unit, valueCoding: { display: 'kg ' } }] },
    coded('c', [{ valueString: 'x', extension: [{ url: FHIR.optionPrefix, valueString: '1. ' }] }]),
  ], { extension: [expr(FHIR.variable, "'; '")] });
  limited.extension[0].valueExpression.name = 'sep';

  it('still match what was kept beside them', () => {
    const { q, item } = reload(limited);
    expect(item('a').maxLength).toBe(5);
    expect(item('a').extension).toEqual(expect.arrayContaining(limited.item[0].extension));
    expect(item('w').extension).toEqual(expect.arrayContaining(limited.item[1].extension));
    expect(item('c').answerOption[0].extension).toEqual(limited.item[2].answerOption[0].extension);
    expect(q.extension.find((e) => e.url === FHIR.variable).valueExpression.expression).toBe("'; '");
  });
});

it('keeps how a yes/no question looks when its list gets a name of its own', () => {
  const q = form([{ linkId: 'b', type: 'boolean', text: 'B', extension: [{ url: FHIR.choiceOrientation, valueCode: 'vertical' }] }]);
  expect(reload(q).item('b').extension).toEqual(expect.arrayContaining(q.item[0].extension));
});

describe('defaults', () => {
  it('imports a hidden choice from a value set with its default', () => {
    const issues = [];
    const q = toFHIR(parseXlsform(writeWorkbook([{ name: 'survey', rows: [['type', 'name', 'default', 'fhir_type'], ['hidden', 'h', 'x', 'choice']] }], [])), { issues });
    expect(q.item[0].initial).toEqual([{ valueCoding: { code: 'x' } }]);
  });

  it.each([
    ['dateTime', '2020-01-01T10:00:00Z', 'valueDateTime'],
    ['dateTime', '2020-02-03', 'valueDateTime'],
    // as the builder's date picker writes it
    ['dateTime', '2020-01-01T10:30:00', 'valueDateTime'],
    ['url', 'http://example.org/a', 'valueUri'],
  ])('takes an edited %s default', (type, value, key) => {
    const q = form([{ linkId: 'd', type, text: 'D', initial: [{ [key]: type === 'url' ? 'http://a.b' : '2019-01-01T00:00:00Z' }] }]);
    expect(reload(q, ({ cell }) => cell('d', 'default', value), { original: true }).item('d').initial).toEqual([{ [key]: value }]);
  });

  it.each(['2020-01-01T10:00', '2020-01-01T10:00Z'])('does not take %s as a date and time of FHIR', (value) => {
    const q = form([{ linkId: 'd', type: 'dateTime', text: 'D' }]);
    expect(reload(q, ({ cell }) => cell('d', 'default', value)).item('d').initial).toBeUndefined();
  });

  it('says that a time without a zone is not FHIR', () => {
    const q = form([{ linkId: 'd', type: 'dateTime', text: 'D' }]);
    expect(reload(q, ({ cell }) => cell('d', 'default', '2020-01-01T10:00:00')).messages.join(' ')).toContain('no time zone');
    expect(reload(q, ({ cell }) => cell('d', 'default', '2020-01-01T10:00:00Z')).messages.join(' ')).not.toContain('no time zone');
  });

  it('does not restore an old default over an edited one that cannot be read', () => {
    const q = form([int('n', { initial: [{ valueInteger: 3 }] })]);
    expect(reload(q, ({ cell }) => cell('n', 'default', 'three'), { original: true }).item('n').initial).toBeUndefined();
  });
});

describe('variables asked as questions', () => {
  const flag = (expression) => form([computed('o', 'iif(%v, 1, 2)')], { extension: [{ url: FHIR.variable, valueExpression: { name: 'v', language: 'text/fhirpath', expression } }] });
  const declared = (q) => q.extension.find((e) => e.url === FHIR.variable)?.valueExpression.expression;

  it.each(['1', 'y', 'true()', 'YES'])('reads %s as yes', (value) => {
    expect(declared(reload(flag('false'), ({ cell }) => cell('v', 'default', value)).q)).toBe('true');
  });

  it('stays declared with no value when the default is cleared or unreadable', () => {
    const cleared = reload(flag('true'), ({ cell }) => cell('v', 'default', ''));
    expect(declared(cleared.q)).toBe('{}');
    const bad = reload(flag('true'), ({ cell }) => cell('v', 'default', 'perhaps'));
    expect(declared(bad.q)).toBe('{}');
    expect(bad.messages.join(' ')).toContain('cannot be read');
    expect(declared(reload(flag('{}')).q)).toBe('{}');
  });

  it.each([
    ['a whole constraint', { extension: [{ url: FHIR.constraint, extension: [{ url: 'key', valueId: 'k' }, { url: 'expression', valueString: '%strict' }] }] }],
    ['an option toggle', { extension: [{ url: FHIR.answerOptionsToggleExpression, extension: [{ url: 'option', valueString: 'x' }, { url: 'expression', valueExpression: { language: 'text/fhirpath', expression: '%strict' } }] }] }],
  ])('are yes/no when used as %s', (_, more) => {
    expect(sheetRows(form([coded('c', [{ valueString: 'x' }], more)])).row('strict').type).toBe('select_one yes_no');
  });
});

describe('text joined with +', () => {
  const variables = (...list) => ({ extension: list.map(([name, expression]) => ({ url: FHIR.variable, valueExpression: { name, language: 'text/fhirpath', expression } })) });
  const text = (id) => ({ linkId: id, type: 'string', text: id });

  it('knows the variables that hold text', () => {
    const q = form([text('f'), computed('o', '%first + %last', 'string')], variables(['first', A('f')], ['last', A('f')]));
    expect(sheetRows(q).row('o').calculation).toContain('concat(');
  });

  it('adds numbers of a choice, and joins its codes', () => {
    const scale = (id) => coded(id, [{ valueInteger: 1 }, { valueInteger: 2 }]);
    const words = (id) => coded(id, [{ valueString: 'a' }]);
    const codes = (id) => coded(id, [{ valueCoding: { code: '1' } }]);
    expect(sheetRows(form([scale('p'), scale('r'), computed('o', `${A('p')} + ${A('r')}`)])).row('o').calculation).not.toContain('concat');
    expect(sheetRows(form([words('p'), words('r'), computed('o', `${A('p')} + ${A('r')}`, 'string')])).row('o').calculation).toContain('concat(');
    expect(sheetRows(form([codes('p'), codes('r'), computed('o', `${A('p', 'valueCoding.code')} + ${A('r', 'valueCoding.code')}`, 'string')])).row('o').calculation).toContain('concat(');
  });
});

describe('values computed from each other', () => {
  const total = '%resource.repeat(item).where(answer.where(valueInteger > 0).exists()).count()';

  it('does not write a cycle, says so, and brings the formulas back', () => {
    const q = form([int('a'), computed('t1', total), computed('t2', total)]);
    const { row, messages } = sheetRows(q);
    expect([row('t1').calculation, row('t2').calculation].join('')).toBe('');
    expect(messages.filter((m) => m.includes('computed from itself'))).toHaveLength(2);
    const back = reload(q);
    expect(back.item('t1').extension).toEqual(q.item[1].extension);
    expect(back.item('t2').extension).toEqual(q.item[2].extension);
  });

  it('finds a cycle through a variable', () => {
    const viaVariable = form([computed('t', '%v + 1')], { extension: [{ url: FHIR.variable, valueExpression: { name: 'v', language: 'text/fhirpath', expression: A('t') } }] });
    expect(sheetRows(viaVariable).messages.filter((m) => m.includes('computed from itself'))).toHaveLength(1);
    expect(reload(viaVariable).q.extension).toEqual(expect.arrayContaining(viaVariable.extension));
  });

  // ODK refuses these too: what hides the question goes, its formula stays
  const shown = (question) => [{ question, operator: '>', answerInteger: 0 }];
  it.each([
    ['a group shown by its own child', [{ linkId: 'g', type: 'group', text: 'G', enableWhen: shown('in'), item: [computed('in', '1 + 1')] }], 'g', 'in'],
    ['a value shown by itself', [int('w'), { ...computed('bmi', `${A('w')} + 1`), enableWhen: [{ question: 'bmi', operator: 'exists', answerBoolean: true }] }], 'bmi', 'bmi'],
    ['two questions shown by each other', [int('a', { enableWhen: shown('b') }), int('b', { enableWhen: shown('a') })], 'a', null],
    ['an expression reading a value computed from the question', [int('b', { extension: [expr(FHIR.enableWhenExpression, `${A('s')} > 0`)] }), computed('s', `${A('b')} + 1`)], 'b', 's'],
  ])('takes the condition out: %s', (_, items, hidden, formula) => {
    const q = form(items);
    const { row, messages } = sheetRows(q);
    expect(row(hidden).relevant).toBeFalsy();
    if (formula) expect(row(formula).calculation).not.toBe('');
    expect(messages.some((m) => m.startsWith(`"${hidden}" is shown or hidden by a value`))).toBe(true);
    const back = reload(q).q.item.find((i) => i.linkId === hidden);
    expect(back.enableWhen).toEqual(q.item.find((i) => i.linkId === hidden).enableWhen);
    expect(back.extension ?? []).toEqual(expect.arrayContaining(q.item.find((i) => i.linkId === hidden).extension ?? []));
  });

  it('gives a question without text a label once its formula is taken out', () => {
    const total = '%resource.repeat(item).where(answer.where(valueInteger > 0).exists()).count()';
    const q = form([int('a'), { ...computed('t1', total), text: undefined }, computed('t2', total)]);
    expect(sheetRows(q).row('t1').label).toBe('t1');
  });

  it('brings back a hidden computed value of a cycle', () => {
    const hidden = (id, expression) => ({ linkId: id, type: 'integer', text: id, extension: [{ url: FHIR.hidden, valueBoolean: true }, expr(FHIR.calculatedExpression, expression)] });
    const q = form([hidden('x', `${A('y')} + 1`), hidden('y', `${A('x')} + 1`)]);
    expect(sheetRows(q).row('x').type).toBe('calculate');
    const back = reload(q);
    for (const [i, id] of ['x', 'y'].entries()) expect(back.item(id).extension).toEqual(expect.arrayContaining(q.item[i].extension));
  });

  it('writes a total over computed subtotals', () => {
    const q = form([int('a'), computed('sub', `${A('a')} + 1`), computed('sum', total)]);
    const { row, messages } = sheetRows(q);
    expect(row('sum').calculation).toContain('${sub}');
    expect(messages.join(' ')).not.toContain('computed from itself');
  });
});

it('still writes the cell an earlier release imported with its guard taken off', () => {
  const cell = "if(${s} = '', '', string-length(${s}))";
  const stored = "((%resource.repeat(item).where(linkId='s').answer.first().valueString).combine('').first()).length()";
  const q = form([{ linkId: 's', type: 'string', text: 's' }, { linkId: 'n', type: 'integer', text: 'n', readOnly: true, extension: [{ url: 'http://fhir-qb.app/xlsform/calculation', valueString: cell }, expr(FHIR.calculatedExpression, stored)] }]);
  expect(sheetRows(q).row('n').calculation).toBe(cell);
});

it.each([
  ["if(${s} = '', '', string-length(${s}))", '{}'],
  ["if(${s} = '', '', substr(${s}, 1))", '{}'],
  ["if(${s} = '', '', round(string-length(${s}), 0))", '{}'],
])('imports %s as nothing for a missing answer', (cell, empty) => {
  const out = toFhirPath(parseExpr(cell), { typeOf: () => ({ type: 'string' }) });
  const [value] = fhirpath.evaluate({}, out, { resource: { resourceType: 'QuestionnaireResponse' } });
  expect(value).toBeUndefined();
  expect(out).toContain(`, ${empty}, `);
});

describe('edits of a row beside its kept data', () => {
  const rule = (human, { key = 'k', severity = 'error', test = '> 0' } = {}) => ({ url: FHIR.constraint, extension: [{ url: 'key', valueId: key }, { url: 'severity', valueCode: severity }, { url: 'human', valueString: human }, { url: 'expression', valueString: `${A('n')} ${test}` }] });
  const limits = [{ url: FHIR.minValue, valueInteger: 1 }, { url: FHIR.maxValue, valueInteger: 9 }];

  it('keeps the limits when only the message was edited', () => {
    const q = form([int('n', { extension: [rule('Old'), ...limits] }), int('m', { extension: limits })]);
    const back = reload(q, ({ cell }) => { cell('n', 'constraint_message', 'New'); cell('m', 'constraint_message', 'Range'); });
    expect(back.item('n').extension).toEqual(expect.arrayContaining(limits));
    expect(back.item('n').extension.find((e) => e.url === FHIR.constraint).extension.find((e) => e.url === 'human').valueString).toBe('New');
    expect(back.item('m').extension).toEqual(expect.arrayContaining(limits));
    expect(sheetRows(back.q).row('m').constraint_message).toBe('Range');
  });

  const human = (item) => item.extension.filter((e) => e.url === FHIR.constraint).map((e) => e.extension.find((x) => x.url === 'human')?.valueString);

  it('puts an edited message into the rule of the cell only', () => {
    const q = form([int('n', { extension: [rule('Old'), rule('Look again', { key: 'w', severity: 'warning', test: '< 40' })] })]);
    expect(human(reload(q, ({ cell }) => cell('n', 'constraint_message', 'New')).item('n'))).toEqual(['New', 'Look again']);
    expect(human(reload(q, ({ cell }) => cell('n', 'constraint_message', '')).item('n'))).toEqual([undefined, 'Look again']);
  });

  it.each([['the first', 'Too small', undefined], ['the second', undefined, 'Too big']])('takes an edited message into the only rule that has one: %s', (_, one, two) => {
    const q = form([int('n', { extension: [rule(one), rule(two, { key: 'u', test: '< 50' })] })]);
    const back = reload(q, ({ cell }) => cell('n', 'constraint_message', 'New'));
    expect(human(back.item('n'))).toEqual([one && 'New', two && 'New']);
    expect(back.messages.join(' ')).not.toContain('several rules');
  });

  it('takes a message typed for the only rule, which had none', () => {
    const q = form([int('n', { extension: [rule(undefined)] })]);
    expect(human(reload(q, ({ cell }) => cell('n', 'constraint_message', 'New')).item('n'))).toEqual(['New']);
  });

  it('follows a renamed row that only the name column knows', () => {
    const calc = { linkId: 'o', type: 'string', text: 'o', extension: [expr(FHIR.calculatedExpression, "%resource.item.where(linkId='a b').answer.value.upper()")] };
    const back = reload(form([{ linkId: 'a b', type: 'string', text: 'A' }, calc]), ({ cell }) => cell('a_b', 'name', 'zz'));
    expect(back.item('o').extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression.expression).toContain("linkId='zz'");
  });

  it('says so when a condition kept without a cell reads a row that is gone', () => {
    const q = form([{ linkId: 'g', type: 'group', text: 'G', enableWhen: [{ question: 'c', operator: 'exists', answerBoolean: true }], item: [int('c')] }]);
    expect(reload(q).messages.join(' ')).not.toContain('which no row is called');
    expect(reload(q, ({ cell }) => cell('c', 'name', 'c2')).messages.join(' ')).toContain('reads "c", which no row is called now');
  });

  it.each(['end group', 'end_group', 'End group'])('follows a group renamed on its begin row only, closed by "%s"', (end) => {
    const calc = { linkId: 'o', type: 'string', text: 'o', extension: [expr(FHIR.calculatedExpression, "%resource.item.where(linkId='g 1').item.where(linkId='a').answer.value.upper()")] };
    const q = form([{ linkId: 'g 1', type: 'group', text: 'G', item: [{ linkId: 'a', type: 'string', text: 'A' }] }, calc]);
    const back = reload(q, ({ rows }) => {
      const t = rows('survey');
      const type = t[0].indexOf('type');
      t.find((r) => r[type] === 'begin group')[t[0].indexOf('name')] = 'sec';
      t.find((r) => r[type] === 'end group')[type] = end;
    });
    expect(back.item('o').extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression.expression).toContain("linkId='sec'");
  });

  it('says once that an expression or a condition kept beside a cell reads a row that is gone', () => {
    const x = { linkId: 'x', type: 'string', text: 'x', extension: [expr(FHIR.enableWhenExpression, "%resource.item.where(linkId='c').answer.value.matches('a+')")] };
    const back = reload(form([{ linkId: 'c', type: 'string', text: 'c' }, x]), ({ cell }) => cell('c', 'name', 'c2'));
    expect(back.messages.filter((m) => m.includes('reads "c", which no row is called now'))).toHaveLength(1);
  });

  it.each(['{}', '5', '[null]', '"a"', '[{"operator":"exists"}]'])('leaves out a kept condition damaged to %s, says so, and the form exports again', (bad) => {
    const rows = [['type', 'name', 'label', 'fhir_relevant'], ['text', 'x', 'X', `{"cell":"","row":"x","enableWhen":${bad}}`]];
    const issues = [];
    const q = toFHIR(parseXlsform(writeWorkbook([{ name: 'survey', rows }], [])), { issues });
    expect(q.item[0].enableWhen).toBeUndefined();
    expect(issues.map((i) => i.message).join(' ')).toContain('cannot be read');
    expect(() => fromFHIR(q, { fhirpath })).not.toThrow();
  });

  it('warns about a condition reading a group renamed on its begin row, when nothing kept says it was renamed', () => {
    const x = { linkId: 'x', type: 'string', text: 'x', extension: [expr(FHIR.enableWhenExpression, "%resource.item.where(linkId='g1').item.where(linkId='a').answer.value.matches('a+')")] };
    const q = form([{ linkId: 'g1', type: 'group', text: 'G', item: [{ linkId: 'a', type: 'string', text: 'A' }] }, x]);
    const back = reload(q, ({ rows }) => { const t = rows('survey'); t.find((r) => r[t[0].indexOf('type')] === 'begin group')[t[0].indexOf('name')] = 'sec'; });
    expect(back.messages.join(' ')).toContain('reads "g1", which no row is called now');
  });

  it('writes a linkId with an apostrophe or a backslash so that the formula still runs, and knows it again', () => {
    for (const linkId of ["patient's age", 'a\\b']) {
      const back = reload(form([int(linkId)]), ({ rows }) => {
        const t = rows('survey');
        const at = t[0].indexOf('constraint') < 0 ? t[0].push('constraint') - 1 : t[0].indexOf('constraint');
        t[1][at] = '. < 130';
      });
      const rule = back.item(linkId).extension.find((e) => e.url.endsWith('/questionnaire-constraint'));
      const text = rule.extension.find((e) => e.url === 'expression').valueString;
      const answered = (v) => ({ resourceType: 'QuestionnaireResponse', item: [{ linkId, answer: [{ valueInteger: v }] }] });
      expect([5, 200].map((v) => fhirpath.evaluate(answered(v), text, { resource: answered(v) })[0])).toEqual([true, false]);
      expect(reload(back.q).messages.join(' ')).not.toContain('has no XLSForm form');
    }
  });

  it('reads a linkId with an apostrophe as one name', () => {
    const x = { linkId: 'x', type: 'string', text: 'x', extension: [expr(FHIR.enableWhenExpression, "%resource.item.where(linkId='it\\'s').answer.value.matches('a+')")] };
    const back = reload(form([{ linkId: "it's", type: 'string', text: 'c' }, x]), ({ cell }) => cell('x', 'label', 'Edited'));
    expect(back.messages.join(' ')).not.toContain('which no row is called');
  });

  it('leaves the messages of several rules alone, and says so', () => {
    const q = form([int('n', { extension: [rule('Positive.'), rule('Under 50.', { key: 'u', test: '< 50' })] })]);
    const back = reload(q, ({ cell }) => cell('n', 'constraint_message', 'Something else'));
    expect(human(back.item('n'))).toEqual(['Positive.', 'Under 50.']);
    expect(back.messages.join(' ')).toContain('stands for several rules');
  });

  it('keeps a message typed on limits through two round trips, and drops it with the limits', () => {
    const first = reload(form([int('n', { extension: limits })]), ({ cell }) => cell('n', 'constraint_message', 'Range')).q;
    const second = reload(first).q;
    expect(sheetRows(second).row('n').constraint_message).toBe('Range');
    second.item[0].extension = second.item[0].extension.filter((e) => e.url.includes('xlsform'));
    expect(sheetRows(second).row('n').constraint_message).toBeFalsy();
  });

  it('follows a renamed row whose linkId the file could not hold', () => {
    const own = { url: FHIR.constraint, extension: [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' }, { url: 'expression', valueString: "%resource.repeat(item).where(linkId='1').answer.value > 0" }] };
    const back = reload(form([int('1', { extension: [own] })]), ({ cell }) => cell('q_1', 'name', 'age'));
    expect(back.item('age').extension.find((e) => e.url === FHIR.constraint).extension.at(-1).valueString).toContain("linkId='age'");
  });

  it('keeps what stands beside the cells of a renamed row', () => {
    const q = form([int('a', { extension: limits }), computed('b', '1 + 1')]);
    const back = reload(q, ({ cell }) => { cell('a', 'name', 'age'); });
    expect(back.item('age').extension).toEqual(expect.arrayContaining(limits));
    expect(back.item('b').extension).toEqual(expect.arrayContaining(q.item[1].extension));
  });

  it('says that a renamed option lost what was kept for its old name', () => {
    const q = form([coded('c', [{ valueString: 'x', extension: [{ url: FHIR.optionExclusive, valueBoolean: true }] }, { valueString: 'y' }], { repeats: true })]);
    const { messages } = reload(q, ({ rows }) => { const t = rows('choices'); t.find((r) => r[t[0].indexOf('name')] === 'x')[t[0].indexOf('name')] = 'z'; });
    expect(messages.join(' ')).toContain('The option "x" is now "z"');
  });

  it('writes an exclusive date option into the constraint', () => {
    const q = form([coded('c', [{ valueDate: '2020-01-01', extension: [{ url: FHIR.optionExclusive, valueBoolean: true }] }, { valueDate: '2021-01-01' }], { repeats: true })]);
    expect(sheetRows(q).row('c').constraint).toContain("selected(., '2020-01-01')");
  });
});

describe('document properties dropped by a program', () => {
  it('do not count as an edit of the form', () => {
    const q = form([int('a')], { description: 'About', publisher: 'Us' });
    const back = reload(q, ({ cell }) => cell('a', 'label', 'A'), { original: 'no-properties' }).q;
    expect(back.description).toBe('About');
    expect(back.publisher).toBe('Us');
  });
});
