// Times, date-times, patterns and counted entries in formulas: ODK puts numbers in order only and reads a pattern over the whole text.
// @vitest-environment jsdom
// What the texts mean in ODK itself is checked by scripts/odk (the forms "clocks" and "counts").
import { describe, it, expect } from 'vitest';
import { loadFhirpath } from './helpers/fhirpath-node.js';
import { fhirModel } from '../js/core/fhirpath.js';
import { toSheets, fromFHIR } from '../js/fhir/converters/xlsform/from-fhir.js';
import { toFHIR } from '../js/fhir/converters/xlsform/to-fhir.js';
import { parseXlsform } from '../js/fhir/converters/xlsform/parse.js';
import { writeWorkbook } from '../js/fhir/converters/xlsform/xlsx.js';
import { formulaFromFhirPath } from '../js/fhir/converters/xlsform/formula.js';
import { toEnableWhen, requiredWhenPath, requiredKey } from '../js/fhir/converters/xlsform/expr.js';
import { toFhirPath, resultType } from '../js/fhir/converters/formula/to-fhirpath.js';
import { parseExpr } from '../js/fhir/converters/formula/parse-xpath.js';
import { questionTypes, listQuestions } from '../js/fhir/converters/formula/questions.js';
import { wholePattern, patternOfWhole } from '../js/fhir/converters/formula/pattern.js';
import { FHIR } from '../js/fhir/urls/fhir.js';
import { APP_URL } from '../js/fhir/urls/app.js';

const fp = loadFhirpath();
const q = (linkId, type, more = {}) => ({ linkId, type, text: linkId, ...more });
const codes = ['a', 'b'].map((code) => ({ valueCoding: { code } }));
const ITEMS = [
  q('g', 'group', { repeats: true, item: [q('a', 'integer'), q('s', 'string'), q('sub', 'group', { item: [q('at', 'time')] }), q('in', 'group', { repeats: true, item: [q('deep', 'integer')] })] }),
  q('dt', 'dateTime'), q('ot', 'dateTime'), q('d', 'date'), q('tm', 'time'), q('b', 'boolean'), q('t', 'string'), q('l', 'text'), q('n', 'integer'),
  q('c', 'choice', { answerOption: codes }), q('m', 'choice', { repeats: true, answerOption: codes }),
];
const types = questionTypes(ITEMS);
const ctx = { typeOf: (id) => types.get(id), questions: () => listQuestions(ITEMS), repeatChain: [] };
const A = (id, value) => `%resource.repeat(item).where(linkId='${id}').answer${value ? `.first().value${value}` : ''}`;
const E = (id) => `%resource.descendants().where(linkId='${id}')`;
const [dt, ot, tm] = [A('dt', 'DateTime'), A('ot', 'DateTime'), A('tm', 'Time')];
const condition = (e, more) => formulaFromFhirPath(e, fp, { ...ctx, condition: true, ...more });
const value = (e, more) => formulaFromFhirPath(e, fp, { ...ctx, ...more });
const read = (cell, more) => toFhirPath(parseExpr(cell), { ...ctx, ...more });
const run = (e, answers) => { const qr = { resourceType: 'QuestionnaireResponse', item: answers }; return fp.evaluate(qr, e, { resource: qr }, fhirModel()); };
const answer = (linkId, v) => ({ linkId, answer: [v] });

describe('comparing times and date-times', () => {
  it.each([
    [`${tm} > @T10:00:00`, 'round(decimal-time(${tm}) * 86400, 0) > 36000'],
    [`${dt} > @2020-01-01T10:00:00Z`, "decimal-date-time(${dt}) > decimal-date-time('2020-01-01T10:00:00Z')"],
    [`${dt} < ${ot}`, 'decimal-date-time(${dt}) < decimal-date-time(${ot})'],
    [`${dt} > now()`, 'decimal-date-time(${dt}) > decimal-date-time(now())'],
    [`${dt} > @2020-06-15`, "${dt} != '' and date(${dt}) != date('2020-06-15') and date(${dt}) > date('2020-06-15')"],
    [`${dt}.exists()`, "${dt} != ''"],
    [`${dt} != @2020-06-15`, "${dt} != '' and date(${dt}) != date('2020-06-15') and date(${dt}) != date('2020-06-15')"],
  ])('%s', (expression, cell) => { expect(condition(expression)).toBe(cell); });

  it('is read back as a comparison of the answers', () => {
    expect(read(condition(`${tm} > @T10:00:00`))).toBe(`(${A('tm', 'Time')}.toTime() > @T10:00:00)`);
    expect(read(condition(`${dt} < ${ot}`))).toBe(`(${dt}.toDateTime() < ${ot}.toDateTime())`);
    expect(read('decimal-time(${tm}) < 0.5')).toBe(`(${tm}.toTime() < @T12:00:00)`); // as a person writes it
    expect(read("${dt} > date-time('2020-01-01T10:00:00Z')")).toBe(`(${dt}.toDateTime() > @2020-01-01T10:00:00Z)`);
  });
  it.each(['decimal-time(${tm}) < 1.5', 'decimal-time(${t}) < 0.5', 'decimal-time(${dt}) < 0.5', 'decimal-date-time(${t}) > decimal-date-time(now())', 'decimal-date-time(${dt}) > 18000'])('%s has no FHIRPath', (cell) => { expect(read(cell)).toBeNull(); });
  it.each([`${tm} > '10:00:00'`, `${tm} > @T10:00`, `${tm} > ${dt}`])('writes nothing for %s', (expression) => { expect(condition(expression)).toBeNull(); });
});

describe('rules and limits on times', () => {
  const survey = (...items) => { const [head, ...rows] = toSheets({ resourceType: 'Questionnaire', status: 'draft', item: items }, { fhirpath: fp }).survey; return (name, column) => rows.find((r) => r[head.indexOf('name')] === name)[head.indexOf(column)]; };
  it.each([
    ['tm', '>', { answerTime: '10:05:00' }, 'round(decimal-time(${tm}) * 86400, 0) > 36300'],
    ['dt', '>', { answerDateTime: '2020-01-01T00:00:00Z' }, "decimal-date-time(${dt}) > decimal-date-time('2020-01-01T00:00:00Z')"],
    ['dt', '<=', { answerDateTime: '2020-01-01T10:00:00Z' }, "decimal-date-time(${dt}) <= decimal-date-time('2020-01-01T10:00:00Z')"],
  ])('a rule on %s', (question, operator, given, cell) => {
    const rule = { question, operator, ...given };
    expect(survey(q(question, types.get(question).type), q('z', 'string', { enableWhen: [rule] }))('z', 'relevant')).toBe(cell);
    expect(toEnableWhen(parseExpr(cell), ctx).enableWhen).toEqual([rule]);
  });
  it('a day in a rule on a date-time is its midnight in Greenwich', () => {
    expect(survey(q('dt', 'dateTime'), q('z', 'string', { enableWhen: [{ question: 'dt', operator: '>', answerDateTime: '2020-01-01' }] }))('z', 'relevant')).toBe("decimal-date-time(${dt}) > decimal-date-time('2020-01-01T00:00:00Z')");
  });
  it('on answers given several times', () => {
    const cell = survey(q('x', 'time', { repeats: true }), q('z', 'string', { enableWhen: [{ question: 'x', operator: '>', answerTime: '10:00:00' }] }))('z', 'relevant');
    expect(cell).toBe('count(${x}[round(decimal-time(.) * 86400, 0) > 36000]) > 0');
  });
  it.each(['10:00:00.000000', '10:00:00.0', '10:00:00'])('%s is a time', (answerTime) => {
    expect(survey(q('x', 'time'), q('z', 'string', { enableWhen: [{ question: 'x', operator: '>', answerTime }] }))('z', 'relevant')).toBe('round(decimal-time(${x}) * 86400, 0) > 36000');
  });
  it('a part of a second is kept', () => {
    const cell = survey(q('x', 'time'), q('z', 'string', { enableWhen: [{ question: 'x', operator: '>', answerTime: '10:00:00.500' }] }))('z', 'relevant');
    expect(cell).toBe('round(decimal-time(${x}) * 86400, 0) > 36000.5');
    expect(read(cell.replace('{x}', '{tm}'))).toBe(`(${tm}.toTime() > @T10:00:00.500)`);
  });
  it('limits', () => {
    const limited = (type, key, min, max) => survey(q('z', type, { extension: [{ url: FHIR.minValue, [key]: min }, { url: FHIR.maxValue, [key]: max }] }))('z', 'constraint');
    expect(limited('time', 'valueTime', '10:00:00', '12:00:00')).toBe('round(decimal-time(.) * 86400, 0) >= 36000 and round(decimal-time(.) * 86400, 0) <= 43200');
    expect(limited('time', 'valueTime', '10:00:00.500', '12:00:00.500')).toBe(limited('time', 'valueTime', '10:00:00', '12:00:00'));
    expect(limited('dateTime', 'valueDateTime', '2020-01-01T10:00:00Z', '2020-06-15')).toBe("decimal-date-time(.) >= decimal-date-time('2020-01-01T10:00:00Z') and date(.) <= date('2020-06-15')");
    expect(limited('date', 'valueDate', '2020-01-01', '2020-06-15')).toBe(". >= date('2020-01-01') and . <= date('2020-06-15')");
  });
});

describe('moving times and date-times', () => {
  it.each([
    ['dt', '+ 2 hours', '7200.0001'], ['dt', '- 90 minutes', '5399.9999'], ['dt', "+ 45 's'", '45.0001'],
  ])('%s %s', (_, shift, seconds) => {
    expect(value(`${dt} ${shift}`)).toBe(`if(\${dt} = '', '', date-time(decimal-date-time(\${dt}) ${shift[0]} ${seconds} div 86400))`);
  });
  it.each([
    [`${dt} + 2 hours`, `(${dt}.toDateTime() + 2 hours)`], [`${dt} - 90 minutes`, `(${dt}.toDateTime() - 90 minutes)`], [`${dt} + 2 weeks`, `(${dt}.toDateTime() + 14 days)`], [`${dt} - 3 days`, `(${dt}.toDateTime() - 3 days)`],
    [`${tm} + 30 minutes`, `(${tm}.toTime() + 30 minutes)`], [`${tm} - 1 hour + 5 seconds`, `((${tm}.toTime() - 1 hours) + 5 seconds)`], ['now() - 2 hours', '(now() - 2 hours)'],
  ])('%s comes back', (expression, back) => {
    const cell = value(expression);
    expect(read(cell)).toBe(back);
    expect(resultType(parseExpr(cell), ctx.typeOf)).toBe(expression.includes("'tm'") ? 'time' : 'dateTime');
  });
  it('keeps the time of day when the day is moved', () => {
    expect(value(`${dt} + 3 days`)).toContain("format-date-time(${dt}, 'T%H:%M:%S')");
    expect(value(`${dt} + 1 month`)).toContain("format-date(date(${dt}), '%m')");
  });
  it('reads what a person writes: a part of a day', () => {
    expect(read('date-time(decimal-date-time(${dt}) + 0.5)')).toBe(`(${dt}.toDateTime() + 12 hours)`);
    expect(read('date-time(decimal-date-time(${dt}) + 1 div 7)')).toBeNull(); // no whole number of seconds
  });
  it.each([
    [`${A('d', 'Date')} + 1 month`, '2020-01-31', '2020-02-29'], [`${A('d', 'Date')} - 1 year`, '2020-02-29', '2019-02-28'], [`${A('d', 'Date')} + 1 month + 3 days`, '2020-01-31', '2020-03-03'],
    [`${A('d', 'Date')} + 3 days + 14 months`, '2020-01-31', '2021-04-03'], [`${dt} + 1 month`, '2020-01-31T10:00:00Z', '2020-02-29'], [`${dt} - 2 years`, '2020-02-29T10:00:00Z', '2018-02-28'],
  ])('months and years come back: %s', (expression, from, to) => {
    const back = read(value(expression));
    const given = [expression.includes("'dt'") ? answer('dt', { valueDateTime: from }) : answer('d', { valueDate: from })];
    expect(String(run(back, given)[0]).slice(0, 10)).toBe(to);
    expect(String(run(back, given)[0])).toBe(String(run(expression.replace(`${dt} `, `${dt}.toDateTime() `), given)[0]));
    expect(resultType(parseExpr(value(expression)), ctx.typeOf)).toBe(expression.includes("'dt'") ? 'dateTime' : 'date');
  });
  it('a formula that only looks like a month shift is not read as one', () => {
    expect(read(value(`${A('d', 'Date')} + 1 month`).replace('30, 31', '30, 30'))).toBeNull();
  });
  it.each([`${tm} + 1 day`, `${tm} + 1 month`, `${dt} + 1 hour + 1 month`])('writes nothing for %s', (expression) => { expect(value(expression)).toBeNull(); });
});

describe('answers inside a text', () => {
  it('a yes/no answer is true or false, as FHIRPath says it', () => {
    expect(value(`'Is ' & ${A('b', 'Boolean')}.toString()`)).toBe("concat('Is ', if(${b} = '', '', if(${b} = 'yes', 'true', if(${b} = 'no', 'false', ''))))");
  });
  it('no answer is neither true nor false', () => {
    const cell = condition(`${A('b', 'Boolean')}.toString() = 'false'`);
    expect(cell).toBe("if(${b} = 'yes', 'true', if(${b} = 'no', 'false', '')) = 'false'");
    const back = read(cell);
    expect([[], [answer('b', { valueBoolean: false })], [answer('b', { valueBoolean: true })]].map((given) => run(back, given)[0])).toEqual([false, true, false]);
    expect(back).not.toContain('iif');
  });
  it('an acknowledge holds OK', () => {
    const acknowledged = { typeOf: (id) => (id === 'b' ? { ...types.get('b'), ack: true } : types.get(id)) };
    expect(condition(`${A('b', 'Boolean')}.toString() = 'false'`, acknowledged)).toBe("if(${b} = 'OK', 'true', if(${b} = 'no', 'false', '')) = 'false'");
    expect(condition(`${A('b', 'Boolean')} = true`, acknowledged)).toBe("${b} = 'OK'");
  });
  it('the time of a date-time is taken from a text that has it at midnight too', () => {
    expect(value(`${dt}.toString().substring(11, 5)`)).toContain('format-date-time(');
  });
  it('a date-time has no thousandths', () => {
    expect(value(`${dt}.toString()`)).toContain("format-date-time(${dt}, '%Y-%m-%dT%H:%M:%S')");
    expect(value(`${dt}.toString().substring(0, 10)`)).toBe("if(${dt} = '', '', substr(string(${dt}), 0, 10))");
  });
});

describe('patterns', () => {
  const TEXTS = ['', 'a', 'ab', 'xabx', 'A1', '12', 'a12b', 'foo-bar', 'a[b', 'a b', 'a.b', '$5', 'aa'];
  it.each(['[0-9]+', '^[0-9]+$', '^ab', 'ab$', 'a|b', '^a|b$', '^(a|b)$', 'a\\.b', '[[]', '\\$\\d', 'a\\$', '^\\S+@\\S+$', '(?=.*\\d).{3}', '\\bab\\b', '(a)\\1', '[\\w-]+', '^$', 'a{', '^.{2,3}$', '[$|]', '\\|'])('%s finds in a whole text what it finds anywhere', (pattern) => {
    const whole = wholePattern(pattern);
    const back = patternOfWhole(whole);
    for (const text of TEXTS) {
      expect([text, new RegExp(`^(?:${whole})$`).test(text)]).toEqual([text, new RegExp(pattern).test(text)]);
      expect([text, new RegExp(back, 'su').test(text)]).toEqual([text, new RegExp(pattern).test(text)]);
    }
  });
  it.each([['[\\s\\S]*a|b', 'xxxb', 'xxa'], ['a|b[\\s\\S]*', 'axxx', 'bxx']])('%s has two sides', (whole, not, yes) => {
    const back = new RegExp(patternOfWhole(whole), 'su');
    expect([back.test(not), back.test(yes)]).toEqual([false, true]);
  });
  it('a pattern made of answers is read over the whole text', () => {
    const back = read("regex(${t}, concat('a', 'b|c'))");
    expect([read('regex(${t}, ${n})'), read('regex(${t}, 5)')]).toEqual([null, null]);
    expect(['ab', 'xab', 'c', 'cx'].map((v) => run(back, [answer('t', { valueString: v })])[0])).toEqual([true, false, true, false]);
  });
  it('a flag that only ODK knows stays with a limit', () => {
    expect(wholePattern('(?i)^ab$', { flags: true })).toBe('(?i)ab');
    expect(wholePattern('(?i)ab')).toBeNull();
    expect(wholePattern(undefined)).toBeNull();
  });
  it('a limit reads . as the builder does: not a line break', () => {
    expect(wholePattern('^.{1,10}$')).toBe('.{1,10}');
    const [head, row] = toSheets({ resourceType: 'Questionnaire', status: 'draft', item: [q('z', 'text', { extension: [{ url: FHIR.regex, valueString: '^.{1,10}$' }] })] }, { fhirpath: fp }).survey;
    expect(row[head.indexOf('constraint')]).toBe("regex(., '.{1,10}')");
  });
  it.each(['(', '[^]', '[a&&b]', '[a\\&\\&b]', '', 'a'.repeat(501)])('%s has no form', (pattern) => { expect(wholePattern(pattern)).toBeNull(); });
  it('of a text of several lines: . is a line break too', () => {
    expect(wholePattern('^a.b\\.[.]$', { lines: true })).toBe('a[\\s\\S]b\\.[.]');
    expect(condition(`${A('l', 'String')}.matches('a.b')`)).toContain('a[\\s\\S]b');
    expect(condition(`${A('t', 'String')}.matches('a.b')`)).toContain('a.b');
  });
  it('matches() and regex()', () => {
    expect(condition(`${A('t', 'String')}.matches('ab+')`)).toBe("${t} != '' and regex(${t}, '[\\s\\S]*ab+[\\s\\S]*')");
    expect(read("regex(${t}, '[0-9]{3}')")).toContain(".matches('^[0-9]{3}$')");
    expect(read("regex(${t}, 'a|b')")).toContain(".matches('^(?:a|b)$')");
    expect(read('regex(${t}, ${l})')).toContain(".matches('^(?:' & ");
    expect(read("regex(${t}, 'a')", { earlier: true })).toContain(".matches('a')"); // as stored by the release before
  });
  const patterned = (pattern) => ({ resourceType: 'Questionnaire', status: 'draft', item: [q('z', 'string', { extension: [{ url: FHIR.regex, valueString: pattern }] })] });
  it('the pattern of a question holds anywhere in ODK too, and comes back as it was', () => {
    const issues = [];
    const { survey: [head, row] } = toSheets(patterned('[0-9]+'), { fhirpath: fp, issues });
    expect(row[head.indexOf('constraint')]).toBe("regex(., '[\\s\\S]*[0-9]+[\\s\\S]*')");
    expect(issues).toEqual([]);
    const back = toFHIR(parseXlsform(fromFHIR(patterned('[0-9]+'), { fhirpath: fp })), {});
    expect(back.item[0].extension.find((e) => e.url === FHIR.regex).valueString).toBe('[0-9]+');
  });
  it('a pattern without a form is kept beside a rule that came with the file', () => {
    const form = toFHIR(parseXlsform(writeWorkbook([{ name: 'survey', rows: [['type', 'name', 'label', 'constraint', 'constraint_message'], ['text', 'z', 'z', ". != 'q'", 'No q']] }, { name: 'choices', rows: [['list_name', 'name', 'label']] }, { name: 'settings', rows: [['form_title', 'form_id'], ['t', 't']] }])), {});
    form.item[0].extension.push({ url: FHIR.regex, valueString: '[^]' });
    const back = toFHIR(parseXlsform(fromFHIR(form, { fhirpath: fp })), {}).item[0].extension;
    expect(back.find((e) => e.url === FHIR.regex)?.valueString).toBe('[^]');
    expect(back.filter((e) => e.url === FHIR.constraint)).toHaveLength(1);
    const [head, row] = toSheets(form, { fhirpath: fp }).survey;
    expect(row[head.indexOf('constraint')]).toBe(". != 'q'");
  });
  it('a pattern without a form is told', () => {
    const issues = [];
    const { survey: [head, row] } = toSheets(patterned('[^]'), { fhirpath: fp, issues });
    expect(row[head.indexOf('constraint')] ?? '').toBe('');
    expect(issues.map((i) => i.message)).toEqual(['The pattern has no XLSForm form; the file keeps it for the import back.']);
  });
});

describe('counting', () => {
  const G = `%resource.item.where(linkId='g')`;
  it.each([
    [`${G}.count() > 1`, 'count(${g}) > 1'], [`%resource.repeat(item).where(linkId='g').exists()`, 'count(${g}) > 0'], [`${E('g')}.empty()`, 'count(${g}) = 0'],
    [`${G}.where(item.where(linkId='a').answer.valueInteger > 2).count() = 1`, 'count(${g}[${a} > 2]) = 1'],
    [`${G}.where(item.where(linkId='sub').item.where(linkId='at').answer.valueTime > @T10:00:00).exists()`, 'count(${g}[round(decimal-time(${at}) * 86400, 0) > 36000]) > 0'],
    [`${G}.where(repeat(item).where(linkId='a').answer.valueInteger > ${A('n', 'Integer')}).exists()`, 'count(${g}[${a} > ${n}]) > 0'],
    [`${E('a')}.answer.count() > 1`, 'count-non-empty(${a}) > 1'], [`${E('a')}.answer.where(value > 2).exists()`, "count(${a}[. != '' and . > 2]) > 0"],
    [`${A('c')}.where(valueCoding.code = 'a').exists()`, "${c} = 'a'"], [`${A('m')}.where(valueCoding.code = 'a').empty()`, "not(selected(${m}, 'a'))"],
  ])('%s', (expression, cell) => { expect(condition(expression)).toBe(cell); });

  it.each([
    [`${G}.where(${A('a', 'Integer')} > 2).count()`, {}], // the first entry of all, not this one
    [`${G}.where(item.where(linkId='in').item.where(linkId='deep').answer.valueInteger > 2).count()`, {}], // several answers in one entry
    [`${G}.where(item.where(linkId='sub').item.where(linkId='a').answer.exists()).count()`, {}], // not where the question is
    [`${E('in')}.count()`, {}], [`${E('g')}.count()`, { repeatChain: ['g'] }], [`${A('dt')}.where(value > 2).count()`, {}],
  ])('writes nothing for %s', (expression, more) => { expect(value(expression, more)).toBeNull(); });

  const entry = (...items) => ({ linkId: 'g', item: items });
  const equal = [entry(answer('a', { valueInteger: 5 })), entry(answer('a', { valueInteger: 5 })), entry(answer('a', { valueInteger: 7 })), entry()];
  it.each([['sum(${a})', 17], ['count(${g})', 4], ['count-non-empty(${a})', 3], ['count(${a})', 3], ['count(${g}[${a} > 4])', 3], ['count(${g}[${a} = 5])', 2], ['count(${a}[. = 5])', 2], ["count(${g}[${a} = ''])", 1]])('%s takes every entry, equal ones too', (cell, result) => {
    expect(run(read(cell), equal)).toEqual([result]);
  });
  it.each([
    ["selected(${c}, 'a')", 1], ["selected(${m}, 'a')", 2], ["not(selected(${m}, 'a'))", 1], ["${m} != ''", 2], ['count-selected(${m}) > 1', 1],
    ['sum(${a}) > 5', 1], ['count-non-empty(${a}) > 0', 2], ['max(${a}) > 5', 1],
  ])('${g}[%s] asks each entry, not the whole form', (test, result) => {
    const types = questionTypes([q('g', 'group', { repeats: true, item: [q('a', 'integer'), q('c', 'choice', { answerOption: codes }), q('m', 'choice', { repeats: true, answerOption: codes })] })]);
    const picked = (linkId, ...of) => ({ linkId, answer: of.map((code) => ({ valueCoding: { code } })) });
    const answers = [entry(answer('a', { valueInteger: 5 }), picked('c', 'a'), picked('m', 'a', 'b')), entry(answer('a', { valueInteger: 7 }), picked('c', 'b'), picked('m', 'a')), entry()];
    expect(run(read(`count(\${g}[${test}])`, { typeOf: (id) => types.get(id) }), answers)).toEqual([result]);
  });
  it.each([
    `${G}.where(item.where(linkId='a').answer.valueInteger < ${E('a')}.answer.valueInteger.sum()).count()`, `${G}.where(${E('a')}.answer.count() > 1).count()`,
    `${G}.where(${E('a')}.answer.where(value > 4).exists()).count()`, `${G}.where(item.where(linkId='a').answer.valueInteger > 0 and ${G}.count() > 1).count()`,
  ])('all entries cannot be asked from within one: %s', (expression) => { expect(value(expression)).toBeNull(); });
  it.each([
    [`${E('a')}.count()`, { repeatChain: ['x'] }], [`${E('a')}.count()`, { noRepeatRefs: true }], [`${E('g')}.count()`, { noRepeatRefs: true }], [`${E('a')}.where(value > 2).count()`, { noRepeatRefs: true }], [`${E('a')}.where(value > 2).count()`, { repeatChain: ['x'] }],
    [`%resource.descendants(1).where(linkId='g').count()`, {}], [`%resource.repeat(answer).where(linkId='g').count()`, {}], [`%resource.repeat(item).where(linkId='sub').count()`, {}], [`${G}.where(item(1).where(linkId='a').answer.exists()).count()`, {}],
    [`${G}.where(repeat(answer).where(linkId='a').answer.exists()).count()`, {}], [`${A('m')}.where(value.code = 'a').count()`, {}],
  ])('is not written for %s in %o', (expression, more) => { expect(value(expression, more)).toBeNull(); });
  it.each([['count(${a})', false], ['count-non-empty(${a})', true], ['count(${a}[. > 2])', true], ['count(${a}[. = \'\'])', true], ['count(${sub}[${at} > 2])', true]])('%s is not read for a value fixed when the form opens', (cell, refused) => {
    if (refused) expect(read(cell, { noRepeatRefs: true })).toBeNull(); else expect(read(cell)).not.toBeNull();
  });
  it.each(['count(${a}[. < sum(${a})])', 'count(${g}[count(${g}) > 1])', 'count(${g}[count(${in}) > 1])', 'count(${a}[. > count(${g})])'])('%s is not read', (cell) => { expect(read(cell)).toBeNull(); });
  it('a condition may count another repeat', () => {
    const two = [q('g', 'group', { repeats: true, item: [q('a', 'integer')] }), q('h', 'group', { repeats: true, item: [q('o', 'integer')] })];
    const known = questionTypes(two);
    const more = { typeOf: (id) => known.get(id), questions: () => listQuestions(two) };
    const cell = value(`${G}.where(item.where(linkId='a').answer.valueInteger > %resource.item.where(linkId='h').where(item.where(linkId='o').answer.valueInteger > 0).count()).count()`, more);
    expect(cell).toBe('count(${g}[${a} > count(${h}[${o} > 0])])');
    expect(run(read(cell, more), [...equal, { linkId: 'h', item: [answer('o', { valueInteger: 1 })] }])).toEqual([3]);
    expect(value(`${G}.where(%resource.item.where(linkId='h').where(${E('a')}.answer.count() > 1).exists()).count()`, more)).toBeNull();
    expect(read('count(${g}[count(${h}[${o} > ${a}]) > 0])', more)).toBeNull();
  });
  it('a question given several times is compared with its neighbour', () => {
    const near = new Map([['s', { type: 'string', inRepeat: true, chain: ['g'] }], ['t', { type: 'string', repeats: true, shape: 'entries', inRepeat: true, chain: ['g'], around: ['g'] }]]);
    expect(read('count(${t}[. = ${s}])', { typeOf: (id) => near.get(id), repeatChain: ['g'] })).not.toBeNull();
  });
  it('a workbook made by hand gives the count', () => {
    const back = toFHIR(parseXlsform(writeWorkbook([{ name: 'survey', rows: [['type', 'name', 'label', 'calculation'], ['begin_repeat', 'g', 'g', ''], ['integer', 'a', 'a', ''], ['end_repeat', '', '', ''], ['calculate', 'z', 'z', 'count(${g}[${a} > 2])']] }, { name: 'choices', rows: [['list_name', 'name', 'label']] }, { name: 'settings', rows: [['form_title', 'form_id'], ['t', 't']] }])), {});
    const { expression } = back.item.find((i) => i.linkId === 'z').extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression;
    expect(run(expression, equal)).toEqual([3]);
  });
  it('a question named like a word of the tree can be moved', () => {
    const named = questionTypes([q('shift', 'dateTime'), q('months', 'dateTime')]);
    for (const [id, by] of [['shift', '1 day'], ['months', '2 hours']]) expect(value(`${A(id, 'DateTime')} + ${by}`, { typeOf: (n) => named.get(n) })).not.toBeNull();
  });
  it('is read outside the repeat only', () => {
    expect(read('count(${g}[${a} > 2])', { repeatChain: ['x'] })).not.toBeNull();
    expect(read('count(${a}[. > 2])', { repeatChain: ['g'] })).toBeNull();
    expect(read('count(${in}[${deep} > 2])')).toBeNull();
    expect(read('count(${g}[${deep} > 2])')).toBeNull();
  });

  it.each([['sum(${a}) > 1', 'repeat(item)'], ["regex(${t}, 'ab')", ".matches('ab')"]])('a conditional `required` of the release before stays one: %s', (cell, words) => {
    const stored = requiredWhenPath('z', parseExpr(cell), { ...ctx, earlier: true });
    expect(stored).toContain(words);
    const rule = { url: FHIR.constraint, extension: [{ url: 'key', valueId: requiredKey('z') }, { url: 'severity', valueCode: 'error' }, { url: 'human', valueString: 'Needed' }, { url: 'expression', valueString: stored }] };
    const form = { resourceType: 'Questionnaire', status: 'draft', item: [...ITEMS, q('z', 'string', { extension: [rule, { url: `${APP_URL.xlsformNs}required`, valueString: cell }] })] };
    const [head, ...rows] = toSheets(form, { fhirpath: fp }).survey;
    const z = rows.find((r) => r[head.indexOf('name')] === 'z');
    expect([z[head.indexOf('required')], z[head.indexOf('constraint')] ?? '']).toEqual([cell, '']);
  });
  it('a file of the release before keeps its cell: the FHIRPath it was given is known', () => {
    const cell = 'sum(${a})';
    const stored = read(cell, { earlier: true });
    expect(stored).toContain('%resource.repeat(item)');
    const form = { resourceType: 'Questionnaire', status: 'draft', item: [...ITEMS, q('z', 'decimal', { readOnly: true, extension: [{ url: FHIR.calculatedExpression, valueExpression: { language: 'text/fhirpath', expression: stored } }, { url: `${APP_URL.xlsformNs}calculation`, valueString: cell }] })] };
    const [head, ...rows] = toSheets(form, { fhirpath: fp }).survey;
    expect(rows.find((r) => r[head.indexOf('name')] === 'z')[head.indexOf('calculation')]).toBe(cell);
  });
});
