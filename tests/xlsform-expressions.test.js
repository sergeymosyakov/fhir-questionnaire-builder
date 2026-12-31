// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import fhirpath from 'fhirpath';
import { writeWorkbook, rowsToObjects } from '../js/fhir/converters/xlsform/xlsx.js';
import { parseXlsform, toFHIR } from '../js/fhir/converters/xlsform/index.js';
import { buildQR } from '../js/fhir/qr-builder.js';
import { entryQR } from '../js/fhir/calc.js';
import { toSheets } from '../js/fhir/converters/xlsform/from-fhir.js';
import { calculatesText } from '../js/fhir/converters/xlsform/types.js';
import { parseExpr } from '../js/fhir/converters/formula/parse-xpath.js';
import { toFhirPath, isBoolean, resultType } from '../js/fhir/converters/formula/to-fhirpath.js';
import { toEnableWhen, isExpression, requiredKey } from '../js/fhir/converters/xlsform/expr.js';

const types = { age: { type: 'integer' }, w: { type: 'decimal' }, name: { type: 'string' }, sex: { type: 'choice' }, code: { type: 'choice' }, numtext: { type: 'string' }, flagq: { type: 'boolean' }, mc: { type: 'choice', repeats: true }, d: { type: 'date' }, e: { type: 'date' }, dt: { type: 'dateTime' }, nick: { type: 'string' }, sym: { type: 'choice', repeats: true }, meds: { type: 'group' }, dose: { type: 'integer' }, ok: { type: 'boolean', ack: true } };
const ctx = { typeOf: (n) => types[n], self: 'name' };
const qr = { resourceType: 'QuestionnaireResponse', item: [
  { linkId: 'age', answer: [{ valueInteger: 20 }] },
  { linkId: 'name', answer: [{ valueString: '  Ann   Lee ' }] },
  { linkId: 'sex', answer: [{ valueCoding: { code: 'f' } }] },
  { linkId: 'code', answer: [{ valueCoding: { code: '1' } }] },
  { linkId: 'd', answer: [{ valueDate: '2020-01-02' }] },
  { linkId: 'e', answer: [{ valueDate: '2020-03-01' }] },
  { linkId: 'dt', answer: [{ valueDateTime: '2020-01-02T10:30:00Z' }] },
  { linkId: 'numtext', answer: [{ valueString: ' 12 ' }] },
  { linkId: 'sym', answer: [{ valueCoding: { code: 'cough' } }, { valueCoding: { code: 'fever' } }] },
  { linkId: 'meds', item: [{ linkId: 'dose', answer: [{ valueInteger: 3 }] }] },
  { linkId: 'meds', item: [{ linkId: 'dose', answer: [{ valueInteger: 4 }] }] },
] };
const run = (xpath) => {
  const fp = toFhirPath(parseExpr(xpath), ctx);
  expect(fp, xpath).toBeTruthy();
  return fhirpath.evaluate(qr, fp, { resource: qr });
};

describe('XLSForm expressions evaluate as FHIRPath', () => {
  it.each([
    ["concat('n=', ${age})", ['n=20']],
    ['substr(normalize-space(${name}), 0, 3)', ['Ann']],
    ["starts-with(normalize-space(${name}), 'Ann')", [true]],
    ["ends-with(${sex}, 'f')", [true]],
    ["contains(${name}, 'Lee')", [true]],
    ['string-length(${age})', [2]],
    ["coalesce(${nick}, 'z')", ['z']],
    ['count-selected(${sym})', [2]],
    ["selected(${sym}, 'fever')", [true]],
    ['count(${meds})', [2]],
    ['sum(${dose})', [7]],
    ['max(${dose})', [4]],
    ['min(${dose})', [3]],
    ["${age} > 1 and ${age} < 5 or ${age} = 20", [true]],
    ["${sex} != 'm'", [true]],
  ])('%s', (xpath, expected) => {
    expect(run(xpath)).toEqual(expected);
  });

  it('an unanswered text question is "" in XLSForm: != holds, = "" holds', () => {
    const c = ctx;
    expect(fhirpath.evaluate(qr, toFhirPath(parseExpr("${nick} != 'x'"), c), { resource: qr })).toEqual([true]);
    expect(fhirpath.evaluate(qr, toFhirPath(parseExpr("${nick} = ''"), c), { resource: qr })).toEqual([true]);
    expect(fhirpath.evaluate(qr, toFhirPath(parseExpr("${name} != ''"), c), { resource: qr })).toEqual([true]);
  });

  it('what has no FHIRPath form stays text', () => {
    for (const x of ['decimal-date-time(${age})', 'format-date(today(), "%Y")', 'sum(${name})', '${ok} = "OK"', "${sym} = 'a'", 'toString(${age})', 'constructor(${age})']) {
      expect(toFhirPath(parseExpr(x), ctx), x).toBeNull();
    }
  });

  it('a number is read as text by the text functions', () => {
    expect(run('string-length(${age})')).toEqual([2]);
    expect(run("contains(${age}, '2')")).toEqual([true]);
  });

  it('isExpression tells a call or reference from a plain value', () => {
    expect(isExpression(parseExpr('now()'))).toBe(true);
    expect(isExpression(parseExpr('${age} + 1'))).toBe(true);
    expect(isExpression(parseExpr('5'))).toBe(false);
    expect(isExpression(parseExpr("'abc'"))).toBe(false);
  });
});

const SURVEY_HEAD = ['type', 'name', 'label', 'required', 'relevant', 'calculation', 'default', 'repeat_count'];
const book = (rows) => writeWorkbook([{ name: 'survey', rows: [SURVEY_HEAD, ...rows] }, { name: 'choices', rows: [['list_name', 'name', 'label'], ['yn', 'y', 'Yes'], ['yn', 'n', 'No']] }, { name: 'settings', rows: [['form_title'], ['T']] }]);
const conv = (rows) => { const issues = []; const q = toFHIR(parseXlsform(book(rows)), { issues }); return { q, issues }; };
const find = (items, id) => { for (const i of items) { if (i.linkId === id) return i; const f = i.item && find(i.item, id); if (f) return f; } };
const ext = (item, tail) => item.extension?.find((e) => e.url.endsWith(tail));
const survey = (q) => rowsToObjects(toSheets(q, {}).survey).rows;
const row = (q, n) => survey(q).find((r) => r.name === n);

describe('relevant that enableWhen cannot hold becomes enableWhenExpression', () => {
  const { q, issues } = conv([
    ['integer', 'age', 'Age'], ['text', 'a', 'A'], ['text', 'b', 'B'],
    ['text', 'mix', 'Mixed', '', '${age} < 5 or ${age} > 60 and ${a} != ""'],
    ['text', 'two', 'Two refs', '', '${a} = ${b}'],
    ['text', 'len', 'Len', '', 'string-length(${a}) > 2'],
    ['text', 'bad', 'Bad', '', 'decimal-date-time(${age}) > 2'],
  ]);
  it('the condition is a FHIRPath expression and the original text is kept', () => {
    for (const id of ['mix', 'two', 'len']) {
      expect(find(q.item, id).enableWhen, id).toBeUndefined();
      expect(ext(find(q.item, id), 'enableWhenExpression').valueExpression.language).toBe('text/fhirpath');
    }
    expect(issues.filter((i) => i.nodeId === 'mix')).toEqual([]);
  });
  it('a condition with no FHIRPath form still warns and shows the question', () => {
    expect(ext(find(q.item, 'bad'), 'enableWhenExpression')).toBeUndefined();
    expect(issues.some((i) => i.nodeId === 'bad' && /always shown/.test(i.message))).toBe(true);
    expect(row(q, 'bad').relevant).toBe('decimal-date-time(${age}) > 2');
  });
  it('the exporter writes the original condition back while the expression is unchanged', () => {
    expect(row(q, 'mix').relevant).toBe('${age} < 5 or ${age} > 60 and ${a} != ""');
    expect(row(q, 'two').relevant).toBe('${a} = ${b}');
  });
  it('an edited expression is not written back as the old text, and says so', () => {
    const edited = JSON.parse(JSON.stringify(q));
    ext(find(edited.item, 'mix'), 'enableWhenExpression').valueExpression.expression = 'true';
    const out = []; const r = rowsToObjects(toSheets(edited, { issues: out }).survey).rows.find((x) => x.name === 'mix');
    expect(r.relevant ?? '').toBe('');
    expect(out.some((i) => i.nodeId === 'mix' && /enableWhenExpression/.test(i.message))).toBe(true);
  });
});

describe('repeat_count', () => {
  const { q, issues } = conv([
    ['begin repeat', 'fixed', 'Fixed', '', '', '', '', '3'], ['text', 'x', 'X'], ['end repeat'],
    ['begin repeat', 'req', 'Required', 'yes', '', '', '', '2'], ['text', 'y', 'Y'], ['end repeat'],
    ['integer', 'n', 'N'],
    ['begin repeat', 'calc', 'Calculated', '', '', '', '', '${n}'], ['text', 'z', 'Z'], ['end repeat'],
  ]);
  it('a number is min = max and the group is required, as R4 needs for minOccurs', () => {
    const g = find(q.item, 'fixed');
    expect(ext(g, 'questionnaire-minOccurs').valueInteger).toBe(3);
    expect(ext(g, 'questionnaire-maxOccurs').valueInteger).toBe(3);
    expect(g.required).toBe(true);
  });
  it('a required column the sheet had is not mistaken for the implied one', () => {
    expect(ext(find(q.item, 'req'), 'xlsform/required_implied')).toBeUndefined();
    expect(row(q, 'req').required).toBe('yes');
  });
  it('the export writes the number back and not the implied required', () => {
    expect(row(q, 'fixed').repeat_count).toBe('3');
    expect(row(q, 'fixed').required ?? '').toBe('');
  });
  it('a count that changed in the builder is written as it now is', () => {
    const e = JSON.parse(JSON.stringify(q));
    for (const t of ['questionnaire-minOccurs', 'questionnaire-maxOccurs']) ext(find(e.item, 'fixed'), t).valueInteger = 5;
    expect(row(e, 'fixed').repeat_count).toBe('5');
    ext(find(e.item, 'fixed'), 'questionnaire-maxOccurs').valueInteger = 9;
    expect(row(e, 'fixed').repeat_count ?? '').toBe('');
  });
  it('a calculated count is a FHIRPath on minOccurs and maxOccurs (cqf-expression), and the group is required', () => {
    const g = find(q.item, 'calc');
    const of = (url) => g.extension.find((e) => e.url.endsWith(url))?._valueInteger?.extension?.[0]?.valueExpression?.expression;
    expect(of('questionnaire-minOccurs')).toBeTruthy();
    expect(of('questionnaire-minOccurs')).toBe(of('questionnaire-maxOccurs'));
    expect(ext(g, 'questionnaire-minOccurs').valueInteger).toBeUndefined();
    expect(g.required).toBe(true);
    expect(issues.some((i) => i.nodeId === 'calc' && /number of entries follows the answer/.test(i.message))).toBe(true);
  });
  it('the export writes the calculated count back and not the implied required; a changed expression drops it', () => {
    expect(row(q, 'calc').repeat_count).toBe('${n}');
    expect(row(q, 'calc').required ?? '').toBe('');
    const e = JSON.parse(JSON.stringify(q));
    find(e.item, 'calc').extension.find((x) => x.url.endsWith('questionnaire-maxOccurs'))._valueInteger.extension[0].valueExpression.expression = '5';
    expect(row(e, 'calc').repeat_count ?? '').toBe('');
  });
  it('a number set beside the expression is a change: repeat_count is not written back', () => {
    const e = JSON.parse(JSON.stringify(q));
    find(e.item, 'calc').extension.find((x) => x.url.endsWith('questionnaire-minOccurs')).valueInteger = 3;
    expect(row(e, 'calc').repeat_count ?? '').toBe('');
  });
  it('the compatibility report does not flag a calculated count the export writes back', async () => {
    const { XLSFormCompatValidator } = await import('../js/fhir/validators/xlsform-compat.js');
    const v = new XLSFormCompatValidator();
    expect((await v._run(q)).filter((i) => i.nodeId === 'calc')).toEqual([]);
    const e = JSON.parse(JSON.stringify(q));
    find(e.item, 'calc').extension.find((x) => x.url.endsWith('questionnaire-maxOccurs'))._valueInteger.extension[0].valueExpression.expression = '5';
    expect((await v._run(e)).some((i) => i.nodeId === 'calc' && /maxOccurs|minOccurs/.test(i.message))).toBe(true);
  });
  it('a count that cannot be told (text, a question inside the repeat, a conditional required) is kept as text and said', () => {
    const { q: other, issues: notes } = conv([
      ['integer', 'm', 'M'],
      ['begin repeat', 'a', 'A', '', '', '', '', "concat(${m}, 'x')"], ['integer', 'k', 'K'], ['end repeat'],
      ['begin repeat', 'b', 'B', '', '', '', '', '${k2}'], ['integer', 'k2', 'K2'], ['end repeat'],
      ['begin repeat', 'c', 'C', '${m} > 1', '', '', '', '${m}'], ['text', 'z', 'Z'], ['end repeat'],
    ]);
    for (const id of ['a', 'b', 'c']) {
      expect(find(other.item, id).extension?.some((e) => e.url.endsWith('questionnaire-maxOccurs'))).toBeFalsy();
      expect(notes.some((i) => i.nodeId === id && /kept but not applied/.test(i.message))).toBe(true);
    }
  });
});

describe('default that is an expression', () => {
  const { q, issues } = conv([
    ['integer', 'n', 'N', '', '', '', '7'],
    ['integer', 'm', 'M', '', '', '', '${n} + 1'],
    ['datetime', 'at', 'At', '', '', '', 'now()'],
    ['integer', 'bad', 'Bad', '', '', '', 'abc'],
  ]);
  it('becomes initialExpression and the original text is written back', () => {
    expect(find(q.item, 'm').initial).toBeUndefined();
    expect(ext(find(q.item, 'm'), 'initialExpression').valueExpression.expression).toContain('.answer.first()');
    expect(ext(find(q.item, 'at'), 'initialExpression').valueExpression.expression).toBe('now()');
    expect(row(q, 'm').default).toBe('${n} + 1');
    expect(row(q, 'at').default).toBe('now()');
    expect(row(q, 'n').default).toBe('7');
  });
  it('a default that is neither a value nor an expression is kept and said', () => {
    expect(issues.some((i) => i.nodeId === 'bad' && /not applied/.test(i.message))).toBe(true);
    expect(row(q, 'bad').default).toBe('abc');
  });
  it('a default removed in the builder stays removed; an edited expression is not replaced by the old text', () => {
    const e = JSON.parse(JSON.stringify(q));
    for (const id of ['bad', 'm']) {
      const it = find(e.item, id);
      it.extension = it.extension.filter((x) => !x.url.endsWith('initialExpression'));
    }
    expect(row(e, 'bad').default).toBe('abc'); // never converted: still kept
    expect(row(e, 'm').default ?? '').toBe('');
    const e2 = JSON.parse(JSON.stringify(q));
    ext(find(e2.item, 'm'), 'initialExpression').valueExpression.expression = '1';
    const out = [];
    expect(rowsToObjects(toSheets(e2, { issues: out }).survey).rows.find((x) => x.name === 'm').default ?? '').toBe('');
    expect(out.some((i) => i.nodeId === 'm' && /initial expression/.test(i.message))).toBe(true);
  });
});

describe('the export report', () => {
  it('a fixed number of entries is exported for a group and a question, other limits are reported', async () => {
    const { XLSFormCompatValidator } = await import('../js/fhir/validators/xlsform-compat.js');
    const v = new XLSFormCompatValidator(); v.enabled = true;
    const occ = (min, max) => ({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'g', type: 'group', repeats: true, required: true, text: 'G', item: [{ linkId: 'x', type: 'string', text: 'X' }],
      extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-minOccurs', valueInteger: min }, { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-maxOccurs', valueInteger: max }] }] });
    expect((await v._run(occ(2, 2), [], {})).filter((i) => i.nodeId === 'g')).toEqual([]);
    expect((await v._run(occ(1, 3), [], {})).filter((i) => i.nodeId === 'g' && /Occurs/.test(i.message))).toHaveLength(2);
    const notGroup = occ(2, 2); notGroup.item[0].type = 'string'; delete notGroup.item[0].item;
    expect((await v._run(notGroup, [], {})).filter((i) => i.nodeId === 'g' && /Occurs/.test(i.message))).toEqual([]);
    const notRepeat = occ(2, 2); notRepeat.item[0].repeats = false;
    expect((await v._run(notRepeat, [], {})).filter((i) => i.nodeId === 'g' && /Occurs/.test(i.message))).toHaveLength(2);
  });
});

describe('empty answers and operand types follow XLSForm', () => {
  it.each([
    ['not(${age} = 5)', [true]],
    ['not(${nick} = 5)', [true]],
    ["not(${nick} > 3)", [true]],
    ["string-length(${nick}) = 0", [true]],
    ["normalize-space(${nick}) = ''", [true]],
    ["substr(${name}, ${age} - 18, ${age} - 16)", ['An']],
    ['string-length(${age} + 1) = 2', [true]],
    ["starts-with(${age} * 2, '4')", [true]],
    ['-${age} + 30', [10]],
    ['${d} < today()', [true]],
    ['${code} = 1', [true]],
    ['${numtext} > 3', [true]],
    ['${numtext} > "9"', [true]],
    ['${code} >= "1"', [true]],
    ['${age} > ".5"', [true]],
    ['-${code} < 0', [true]],
    ['-${name} < 0', []],
    ["if(${age} > 100, 'a', ${nick}) = ''", [true]],
    ['selected(${sym}, 1)', [false]],
  ])('%s', (xpath, expected) => {
    expect(run(xpath)).toEqual(expected);
  });
  it('a number as a text function argument and a computed one are read as text', () => {
    expect(run('string-length(.)')).toEqual([12]);
    expect(run("regex(${age}, '^2.*')")).toEqual([true]);
  });
  it.each([
    ['${d} + 7', ['2020-01-09']],
    ['${d} - 3', ['2019-12-30']],
    ['${d} + 60', ['2020-03-02']], // 2020 is a leap year
    ['${d} + (-3)', ['2019-12-30']],
    ['${e} - ${d}', [59]],
    ['${d} - ${e}', [-59]],
    ['${d} + 7 > ${e}', [false]],
    ['${d} + 59 = ${e}', [true]],
    ['${e} - ${d} > 30', [true]],
    ['${d} + 7 < ${e} - 1', [true]],
    ['if(${e} - ${d} > 30, 1, 0)', [1]],
  ])('a date plus or minus whole days, and the days between dates: %s', (xpath, expected) => {
    expect(run(xpath).map((v) => (typeof v === 'boolean' || typeof v === 'number' ? v : String(v)))).toEqual(expected);
  });
  it('days from today() count calendar days', () => {
    const now = new Date(); // today() is the local date, whatever the time zone of the machine
    const local = (offset) => { const x = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
    const days = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(2020, 0, 2)) / 86400000);
    expect(run('today() - ${d}')).toEqual([days]);
    expect(String(run('today() + 7')[0])).toBe(local(7));
    expect(run('${d} < today() - 5')).toEqual([true]);
  });
  const onDates = (xpath, answers) => { // an answer set of its own: date answers by linkId
    const r = { resourceType: 'QuestionnaireResponse', item: Object.entries(answers).map(([linkId, a]) => ({ linkId, answer: [a] })) };
    const fp = toFhirPath(parseExpr(xpath), { typeOf: (n) => types[n] });
    expect(fp, xpath).toBeTruthy();
    return fhirpath.evaluate(r, fp, { resource: r }).map((v) => (typeof v === 'boolean' || typeof v === 'number' ? v : String(v)));
  };
  it('counts days exactly across leap days and century years', () => {
    expect(onDates('${e} - ${d}', { d: { valueDate: '1900-02-27' }, e: { valueDate: '1900-03-01' } })).toEqual([2]); // 1900 is not a leap year
    expect(onDates('${e} - ${d}', { d: { valueDate: '2000-02-27' }, e: { valueDate: '2000-03-01' } })).toEqual([3]); // 2000 is
    expect(onDates('${e} - ${d}', { d: { valueDate: '2099-12-30' }, e: { valueDate: '2100-03-01' } })).toEqual([61]); // 2100 is not
    expect(onDates('${d} + 1', { d: { valueDate: '2100-02-28' } })).toEqual(['2100-03-01']);
    expect(onDates('${d} + 366', { d: { valueDate: '2024-01-01' } })).toEqual(['2025-01-01']);
  });
  it('adds days to a date-time and to now()', () => {
    expect(onDates('${dt} + 1 > ${dt}', { dt: { valueDateTime: '2020-01-02T10:30:00Z' } })).toEqual([true]);
    expect(onDates("${dt} + 1 < '2020-01-05T00:00:00Z'", { dt: { valueDateTime: '2020-01-02T10:30:00Z' } })).toEqual([true]);
    expect(onDates("${d} + 7 > '2020-01-01'", { d: { valueDate: '2020-01-02' } })).toEqual([true]);
    expect(toFhirPath(parseExpr('now() + 1'), ctx)).toMatch(/^\(now\(\) \+ 1 days\)$/);
  });
  it('chains of day additions, and what must not chain', () => {
    expect(onDates('${d} + 7 - 2', { d: { valueDate: '2020-01-02' } })).toEqual(['2020-01-07']);
    for (const x of ['(${d} + 7) * 2', '7 - (${d} + 1)', '${t} + 7', '${d} - ${dt}', '${d} + 99999999999999999999999']) expect(toFhirPath(parseExpr(x), { typeOf: (n) => ({ ...types, t: { type: 'time' } })[n] }), x).toBeNull();
  });
  it('a date answer inside a repeat is not added to from outside that repeat', () => {
    const typeOf = (n) => ({ rd: { type: 'date', inRepeat: true, chain: ['g'] } })[n];
    expect(toFhirPath(parseExpr('${rd} + 7'), { typeOf, repeatChain: [] })).toBeNull();
    expect(toFhirPath(parseExpr('${rd} - today()'), { typeOf, repeatChain: [] })).toBeNull();
    expect(toFhirPath(parseExpr('${rd} + 7'), { typeOf, repeatChain: ['g'] })).toContain('+ 7 days');
  });
  it('a calculate row that adds days is a date question', () => {
    const { q } = conv([['date', 'visit', 'Visit'], ['calculate', 'next', 'Next', '', '', '${visit} + 14']]);
    expect(find(q.item, 'next').type).toBe('date');
    expect(ext(find(q.item, 'next'), 'calculatedExpression').valueExpression.expression).toContain('+ 14 days');
  });
  it('an empty date gives an empty result, not a number', () => {
    const empty = { ...qr, item: qr.item.filter((i) => i.linkId !== 'e') };
    const fp = toFhirPath(parseExpr('${e} - ${d}'), ctx);
    expect(fhirpath.evaluate(empty, fp, { resource: empty })).toEqual([]);
  });
  it('what the days arithmetic cannot say stays text', () => {
    for (const x of ['${d} + ${age}', '${d} + 1.5', '${d} * 2', '${dt} - ${d}', '${d} + ${e}', '7 - ${d}', 'today() * 2']) expect(toFhirPath(parseExpr(x), ctx), x).toBeNull();
  });
  it('a date plus days is a date to the converter, the difference of two dates a number', () => {
    const typeOf = (n) => types[n];
    expect(resultType(parseExpr('${d} + 7'), typeOf)).toBe('date');
    expect(resultType(parseExpr('${e} - ${d}'), typeOf)).toBe('decimal');
  });
  it('isBoolean tells a condition from a value', () => {
    for (const x of ['${age} > 1', 'not(${age} = 2)', "selected(${sym}, 'a')", '${a} = 1 or ${b} = 2']) expect(isBoolean(parseExpr(x)), x).toBe(true);
    for (const x of ['${age}', 'string-length(${name})', '${age} + 0', 'if(${age} > 1, 1, 0)']) expect(isBoolean(parseExpr(x)), x).toBe(false);
  });
  it('a reference inside a repeat is read only from the same repeat or one inside it', () => {
    const typeOf = (n) => ({ a: { type: 'integer', inRepeat: true, chain: ['g'] }, b: { type: 'integer', inRepeat: true, chain: ['g', 'h'] }, c: { type: 'integer', inRepeat: true, chain: ['k'] }, y: { type: 'integer' } })[n];
    const fp = (x, repeatChain) => toFhirPath(parseExpr(x), { typeOf, repeatChain });
    expect(fp('${a} > 1', ['g'])).not.toBeNull();
    expect(fp('${a} > 1', ['g', 'h'])).not.toBeNull(); // a repeat inside it reads the outer entry
    expect(fp('${b} > 1', ['g', 'h'])).not.toBeNull();
    expect(fp('${b} > 1', ['g'])).toBeNull();          // an inner repeat's answer from the outer entry: which one?
    expect(fp('${a} > 1', [])).toBeNull();
    expect(fp('${a} > 1', ['k'])).toBeNull();
    expect(fp('${c} > 1', ['g'])).toBeNull();
    expect(fp('${y} > 1', ['g'])).not.toBeNull();
    expect(fp('${a} > 1', undefined)).not.toBeNull(); // no chain given: calculations and constraints are not restricted
    expect(toFhirPath(parseExpr('${n} > 1'), { typeOf: () => ({ type: 'integer', inRepeat: true }), repeatChain: ['g'] })).toBeNull(); // a question that says nothing of its repeat is not guessed
  });
  it('a reference inside a repeat can be refused for form-wide expressions', () => {
    const c = { typeOf: (n) => ({ x: { type: 'integer', inRepeat: true }, y: { type: 'integer' } })[n], noRepeatRefs: true };
    expect(toFhirPath(parseExpr('${x} > 1'), c)).toBeNull();
    expect(toFhirPath(parseExpr('${y} > 1'), c)).not.toBeNull();
    expect(toFhirPath(parseExpr('sum(${x})'), c)).not.toBeNull();
  });
});

describe('a condition inside a repeat is read per entry', () => {
  const { q } = conv([
    ['begin repeat', 'meds', 'Meds', '', '', '', '', '2'], ['integer', 'dose', 'Dose'], ['text', 'note', 'Note'],
    ['text', 'why', 'Why', '', '${dose} > 50 or string-length(${note}) > 3 and ${dose} < 0'],
    ['begin repeat', 'times', 'Times', '', '', '', '', '2'], ['text', 'inner', 'Inner', '', '${dose} > 5 or string-length(${note}) > 3'], ['end repeat'],
    ['end repeat'],
  ]);
  const expr = (id) => ext(find(q.item, id), 'enableWhenExpression')?.valueExpression.expression;
  const on = (id, entry) => { // the expression on the response reduced to one entry, as the preview evaluates it
    const meds = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'meds', item: entry.map((a) => ({ linkId: a[0], answer: [a[1]] })) }] };
    return fhirpath.evaluate(meds, expr(id), { resource: meds });
  };
  it('is an expression for a row of that repeat, and for a repeat inside it', () => {
    expect(expr('why')).toContain("linkId='dose'");
    expect(expr('inner')).toContain("linkId='dose'");
  });
  it('reads its own entry: 60 shows it, 5 does not', () => {
    const entry = (dose) => [['dose', { valueInteger: dose }], ['note', { valueString: 'ab' }]];
    expect(on('why', entry(60))).toEqual([true]);
    expect(on('why', entry(5))).toEqual([false]);
  });
  it('is still exported when an end group row closes a repeat', () => { // the tree and the chain close the same group
    const { q: odd } = conv([
      ['begin repeat', 'r', 'R', '', '', '', '', '2'], ['integer', 'in_r', 'In'], ['end group'],
      ['text', 'after', 'After', '', '${in_r} > 1 or ${in_r} < 0 and string-length(${in_r}) > 0'],
    ]);
    expect(ext(find(odd.item, 'after'), 'enableWhenExpression')).toBeUndefined(); // outside the repeat
    expect(row(odd, 'after').relevant).toBe('${in_r} > 1 or ${in_r} < 0 and string-length(${in_r}) > 0');
  });
  it('is exported back as the condition text', () => {
    expect(row(q, 'why').relevant).toBe('${dose} > 50 or string-length(${note}) > 3 and ${dose} < 0');
    expect(row(q, 'inner').relevant).toBe('${dose} > 5 or string-length(${note}) > 3');
  });
});

describe('a conditional required is applied as a rule', () => {
  const rows = [
    ['integer', 'age', 'Age'],
    ['text', 'phone', 'Phone', '${age} >= 18'],
    ['text', 'nick', 'Nick', 'decimal-date-time(${age}) > 2'],
    ['begin repeat', 'meds', 'Meds', '', '', '', '', '2'], ['integer', 'dose', 'Dose'], ['text', 'why', 'Why', '${dose} > 100'], ['end repeat'],
  ];
  const { q, issues } = conv(rows);
  const rule = (id) => find(q.item, id).extension?.find((e) => e.url.endsWith('questionnaire-constraint') && e.extension.some((x) => x.valueId === `xf-required-${id}`));
  const expr = (id) => rule(id).extension.find((x) => x.url === 'expression').valueString;
  const ask = (items, id) => { const r = { resourceType: 'QuestionnaireResponse', item: items }; return fhirpath.evaluate(r, expr(id), { resource: r }); };
  it('the question is not required, a rule says it must be answered while the condition holds', () => {
    expect(find(q.item, 'phone').required).toBeUndefined();
    expect(rule('phone').extension.find((x) => x.url === 'severity').valueCode).toBe('error');
    expect(issues.some((i) => i.nodeId === 'phone' && i.severity === 'info' && /applied as a rule/.test(i.message))).toBe(true);
  });
  it('the rule fails only when the condition holds and the question is empty', () => {
    const age = (v) => (v === undefined ? [] : [{ linkId: 'age', answer: [{ valueInteger: v }] }]);
    const phone = [{ linkId: 'phone', answer: [{ valueString: '555' }] }];
    expect(ask(age(20), 'phone')).toEqual([false]);
    expect(ask([...age(20), ...phone], 'phone')).toEqual([true]);
    expect(ask(age(10), 'phone')).toEqual([true]);
    expect(ask(age(undefined), 'phone')).toEqual([true]);
  });
  it('a condition on an answer of its own repeat is read per entry', () => {
    const entry = (dose, why) => ({ resourceType: 'QuestionnaireResponse', item: [{ linkId: 'meds', item: [{ linkId: 'dose', answer: [{ valueInteger: dose }] }, ...(why ? [{ linkId: 'why', answer: [{ valueString: why }] }] : [])] }] });
    const run = (r) => fhirpath.evaluate(r, expr('why'), { resource: r });
    expect(run(entry(500))).toEqual([false]);
    expect(run(entry(500, 'big'))).toEqual([true]);
    expect(run(entry(5))).toEqual([true]);
  });
  it('a question with a hint is unanswered, for the rule, until it has a value', () => {
    const { q: hinted } = conv([['integer', 'age', 'Age'], ['text', 'kin', 'Next of kin', '${age} < 18']]);
    hinted.item[1].item = [{ linkId: 'kin-help', type: 'display', text: 'Needed for anyone under 18' }];
    const rule2 = hinted.item[1].extension.find((e) => e.url.endsWith('questionnaire-constraint')).extension.find((x) => x.url === 'expression').valueString;
    const ask2 = (values) => { const r = buildQR(hinted, values, undefined, {}); return fhirpath.evaluate(r, rule2, { resource: r }); };
    expect(ask2({ age: [10] })).toEqual([false]);
    expect(ask2({ age: [10], kin: ['Pat'] })).toEqual([true]);
  });
  it('a rule is not made for what cannot be answered: a group, a repeat, a calculated or read-only value', () => {
    const { q: odd, issues: oddIssues } = conv([
      ['integer', 'age', 'Age'],
      ['begin group', 'grp', 'Group', '${age} >= 18'], ['text', 'inside', 'Inside'], ['end group'],
      ['begin repeat', 'rep', 'Repeat', '${age} >= 18', '', '', '', '2'], ['text', 'inrep', 'In'], ['end repeat'],
      ['calculate', 'calc', 'Calc', '${age} >= 18', '', '${age} + 1'],
    ]);
    for (const id of ['grp', 'rep', 'calc']) {
      expect(find(odd.item, id).extension?.some((e) => e.url.endsWith('questionnaire-constraint')), id).toBeFalsy();
      expect(oddIssues.some((i) => i.nodeId === id && i.severity === 'warning' && /required/.test(i.message)), id).toBe(true);
      expect(row(odd, id).required, id).toBe('${age} >= 18'); // kept as text, written back
    }
  });
  it('a condition that is not true/false is not a rule', () => {
    const { q: odd } = conv([['integer', 'age', 'Age'], ['text', 'x', 'X', '${age} + 1']]);
    expect(find(odd.item, 'x').extension?.some((e) => e.url.endsWith('questionnaire-constraint'))).toBeFalsy();
  });
  it('names that differ only in a character the key cannot hold get keys of their own', () => {
    const keys = ['a_b', 'a-b', 'a b', 'x'.repeat(70), `${'x'.repeat(69)}y`].map(requiredKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every((k) => k.length <= 64 && /^[A-Za-z0-9\-.]+$/.test(k))).toBe(true);
    expect(requiredKey('phone')).toBe('xf-required-phone');
  });
  it('a question with its own constraint and a conditional required round-trips both', () => {
    const { q: both } = conv([['integer', 'age', 'Age'], ['integer', 'kids', 'Kids', '${age} >= 18']]);
    const k = find(both.item, 'kids');
    k.extension.push({ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-constraint', extension: [{ url: 'key', valueId: 'xf-kids' }, { url: 'severity', valueCode: 'error' }, { url: 'expression', valueString: "%resource.repeat(item).where(linkId='kids').answer.empty() or true" }] });
    const r = row(both, 'kids');
    expect(r.required).toBe('${age} >= 18');
  });
  it('is read per entry when the repeat has several', () => {
    const base2 = { resourceType: 'Questionnaire', item: [{ linkId: 'meds', type: 'group', repeats: true, item: [{ linkId: 'dose', type: 'integer' }, { linkId: 'why', type: 'string' }] }] };
    const values = { meds: [{ dose: [500] }, { dose: [5], why: ['small'] }, { dose: [900], why: ['big'] }] };
    const e = (i) => entryQR(base2, values, undefined, [{ id: 'meds', idx: i }]);
    const ok = (i) => fhirpath.evaluate(e(i), expr('why'), { resource: e(i) });
    expect([0, 1, 2].map(ok)).toEqual([[false], [true], [true]]); // only entry 1 needs an answer and lacks it
  });
  it('a condition FHIR cannot say stays text and is reported', () => {
    expect(rule('nick')).toBeUndefined();
    expect(issues.some((i) => i.nodeId === 'nick' && i.severity === 'warning' && /required/.test(i.message))).toBe(true);
    expect(row(q, 'nick').required).toBe('decimal-date-time(${age}) > 2');
  });
  it('is exported as the required column again, without a constraint', () => {
    const out = [];
    const sheets = rowsToObjects(toSheets(q, { issues: out }).survey).rows;
    for (const id of ['phone', 'why']) {
      const r = sheets.find((x) => x.name === id);
      expect(r.required, id).toBe(id === 'phone' ? '${age} >= 18' : '${dose} > 100');
      expect(r.constraint ?? '', id).toBe('');
    }
    expect(out.filter((i) => /constraint/i.test(i.message))).toEqual([]);
  });
  it('is not exported as required once the rule was edited: the edited rule has no XLSForm form', () => {
    const edited = JSON.parse(JSON.stringify(q));
    const ex = find(edited.item, 'phone').extension.find((e) => e.extension?.some((x) => x.valueId === 'xf-required-phone')).extension.find((x) => x.url === 'expression');
    ex.valueString = 'true';
    const out = [];
    const r = rowsToObjects(toSheets(edited, { issues: out }).survey).rows.find((x) => x.name === 'phone');
    expect(r.required ?? '').toBe('');
    expect(out.some((i) => /constraint/i.test(i.message))).toBe(true);
  });
  it('a yes in the builder wins over the rule', () => {
    const edited = JSON.parse(JSON.stringify(q));
    find(edited.item, 'phone').required = true;
    const r = rowsToObjects(toSheets(edited, {}).survey).rows.find((x) => x.name === 'phone');
    expect(r.required).toBe('yes');
  });
});

describe('what the import does not convert stays text', () => {
  const { q, issues } = conv([
    ['integer', 'n', 'N'], ['text', 't', 'T'],
    ['begin repeat', 'r', 'R', '', '', '', '', '2'], ['integer', 'in_r', 'In repeat'], ['text', 'after_in', 'After', '', '${in_r} > 1 or ${in_r} < 0 and ${n} = 5'], ['text', 'dflt_in', 'D', '', '', '', '${in_r} + 1'], ['end repeat'],
    ['text', 'out', 'Out', '', '${in_r} > 1 or ${in_r} < 0 and ${n} = 5'],
    ['begin repeat', 'r2', 'R2', '', '', '', '', '2'], ['text', 'other', 'Other', '', '${in_r} > 1 or ${in_r} < 0 and ${n} = 5'], ['end repeat'],
    ['text', 'flat', 'Flat', '', '${t}'],
    ['text', 'num_rel', 'Num', '', 'string-length(${t})'],
    ['text', 'dflt', 'Dflt', '', '', '', '${nope}'],
    ['text', 'literal', 'Literal', '', '', '', 'a plain text'],
    ['begin repeat', 'zero', 'Zero', '', '', '', '', '0'], ['text', 'z1', 'Z'], ['end repeat'],
    ['begin repeat', 'huge', 'Huge', '', '', '', '', '100000'], ['text', 'h1', 'H'], ['end repeat'],
    ['begin repeat', 'cond', 'Cond', '${n} = 1', '', '', '', '2'], ['text', 'c1', 'C'], ['end repeat'],
    ['begin group', 'plain_group', 'Group', '', '', '', '', '3'], ['text', 'g1', 'G'], ['end group'],
  ]);
  it('a condition on an answer of its own repeat becomes an expression that is read per entry', () => {
    const e = ext(find(q.item, 'after_in'), 'enableWhenExpression');
    expect(e?.valueExpression.expression).toContain("linkId='in_r'");
    expect(issues.some((i) => i.nodeId === 'after_in' && /always shown/.test(i.message))).toBe(false);
  });
  it.each(['out', 'other'])('a condition on an answer inside a repeat is kept as text from outside that repeat (%s)', (id) => {
    expect(ext(find(q.item, id), 'enableWhenExpression')).toBeUndefined();
    expect(issues.some((i) => i.nodeId === id && /always shown/.test(i.message))).toBe(true);
    expect(row(q, id).relevant).toBe('${in_r} > 1 or ${in_r} < 0 and ${n} = 5');
  });
  it('a default that reads an answer inside a repeat is still not applied: it is not evaluated per entry', () => {
    expect(find(q.item, 'dflt_in').initial).toBeUndefined();
    expect(ext(find(q.item, 'dflt_in'), 'initialExpression')).toBeUndefined();
    expect(row(q, 'dflt_in').default).toBe('${in_r} + 1');
  });
  it('a condition that is a text or a number, not true/false, is kept as text and said', () => {
    for (const id of ['flat', 'num_rel']) {
      expect(ext(find(q.item, id), 'enableWhenExpression'), id).toBeUndefined();
      expect(issues.some((i) => i.nodeId === id && /always shown/.test(i.message)), id).toBe(true);
    }
  });
  it('a default expression it cannot convert is not shown as an answer; a plain text still is', () => {
    expect(find(q.item, 'dflt').initial).toBeUndefined();
    expect(issues.some((i) => i.nodeId === 'dflt' && /not applied/.test(i.message))).toBe(true);
    expect(row(q, 'dflt').default).toBe('${nope}');
    expect(find(q.item, 'literal').initial).toEqual([{ valueString: 'a plain text' }]);
  });
  it('a repeat_count that is not applied comes back on export', () => {
    for (const [id, count] of [['zero', '0'], ['huge', '100000'], ['cond', '2'], ['plain_group', '3']]) {
      expect(ext(find(q.item, id), 'questionnaire-minOccurs'), id).toBeUndefined();
      expect(row(q, id).repeat_count, id).toBe(count);
    }
    expect(issues.some((i) => i.nodeId === 'zero' && /at least one/.test(i.message))).toBe(true);
    expect(issues.some((i) => i.nodeId === 'huge' && /more than 100/.test(i.message))).toBe(true);
    expect(issues.some((i) => i.nodeId === 'cond' && /condition/.test(i.message))).toBe(true);
    expect(find(q.item, 'cond').required).toBeUndefined();
  });
});

describe('export against stored data', () => {
  it('a constraint stored with the earlier != form is still written back', async () => {
    const legacy = toFhirPath(parseExpr('. != 3'), { typeOf: () => ({ type: 'integer' }), self: 'a', legacy: true });
    expect(legacy).toContain(' != ');
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'a', type: 'integer', text: 'A', extension: [
      { url: 'http://fhir-qb.app/xlsform/constraint', valueString: '. != 3' },
      { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-constraint', extension: [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' }, { url: 'expression', valueString: `%resource.repeat(item).where(linkId='a').answer.empty() or ${legacy}` }] }] }] };
    expect(row(q, 'a').constraint).toBe('. != 3');
  });
  it('a text default is a plain default; today() on a text question is exported without a false warning', () => {
    const { q } = conv([['text', 't', 'T', '', '', '', 'today()']]);
    const out = [];
    expect(rowsToObjects(toSheets(q, { issues: out }).survey).rows.find((r) => r.name === 't').default).toBe('today()');
    expect(out.filter((i) => i.nodeId === 't')).toEqual([]);
  });
  it('an item with both enableWhen and an expression exports both joined: the builder needs both', () => {
    const { q } = conv([['integer', 'a', 'A'], ['text', 'b', 'B', '', '${a} = 1 or ${a} = 2 and ${a} > 0']]);
    find(q.item, 'b').enableWhen = [{ question: 'a', operator: '=', answerInteger: 7 }];
    const out = [];
    expect(rowsToObjects(toSheets(q, { issues: out }).survey).rows.find((x) => x.name === 'b').relevant).toBe('(${a} = 1 or ${a} = 2 and ${a} > 0) and (${a} = 7)');
    expect(out.filter((i) => i.nodeId === 'b')).toEqual([]);
  });
  it('an expression that is not the imported condition is left out and said', () => {
    const { q } = conv([['integer', 'a', 'A'], ['text', 'b', 'B', '', '${a} = 1 or ${a} = 2 and ${a} > 0']]);
    ext(find(q.item, 'b'), 'enableWhenExpression').valueExpression.expression = 'true';
    find(q.item, 'b').enableWhen = [{ question: 'a', operator: '=', answerInteger: 7 }];
    const out = [];
    const r = rowsToObjects(toSheets(q, { issues: out }).survey).rows.find((x) => x.name === 'b');
    expect(r.relevant).toBe('${a} = 7');
    expect(out.some((i) => i.nodeId === 'b' && /only its enableWhen rules are exported/.test(i.message))).toBe(true);
  });
  it('a required column set to no on a repeat with a fixed count gets the implied required, exported as nothing', () => {
    const { q } = conv([['begin repeat', 'g', 'G', 'no', '', '', '', '2'], ['text', 'x', 'X'], ['end repeat']]);
    expect(find(q.item, 'g').required).toBe(true);
    expect(row(q, 'g').required ?? '').toBe('');
  });
});

describe('text stored by the first release is still recognised', () => {
  const VAR = (n) => `%resource.repeat(item).where(linkId='${n}').answer.first().select(valueDecimal | valueInteger)`;
  const A = (n, v) => `%resource.repeat(item).where(linkId='${n}').answer.first().${v}`;
  const stored = (type, linkId, texts, exprs) => ({ resourceType: 'Questionnaire', status: 'draft', item: [
    { linkId: 'age', type: 'integer', text: 'Age' },
    { linkId: 'sym', type: 'choice', repeats: true, text: 'Sym', answerOption: [{ valueCoding: { code: '1' } }] },
    { linkId, type, text: 'X', extension: [
      ...Object.entries(texts).map(([k, v]) => ({ url: `http://fhir-qb.app/xlsform/${k}`, valueString: v })),
      ...(exprs.calc ? [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: exprs.calc } }] : []),
      ...(exprs.cons ? [{ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-constraint', extension: [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' }, { url: 'expression', valueString: `${A(linkId, 'x').replace('.first().x', '')}.empty() or ${exprs.cons}` }] }] : []),
    ] }] });
  it.each([
    ['a date constraint', 'date', 'd', { constraint: '. <= today()' }, { cons: `(${A('d', 'valueDate')} <= today())` }, 'constraint', '. <= today()'],
    ['an empty-text constraint', 'string', 'nm', { constraint: ". != ''" }, { cons: `(${A('nm', 'valueString')} != '')` }, 'constraint', ". != ''"],
    ['a text-length constraint', 'string', 'nm', { constraint: 'string-length(.) > 2' }, { cons: `((${A('nm', 'valueString')}).length() > 2)` }, 'constraint', 'string-length(.) > 2'],
    ['a negated calculation', 'integer', 'neg', { calculation: '-${age} + 1' }, { calc: `(-(${VAR('age')}) + 1)` }, 'calculation', '-${age} + 1'],
    ['a selected() with a number', 'string', 'sx', { calculation: 'if(selected(${sym}, 1), 1, 0)' }, { calc: `iif((1 in %resource.repeat(item).where(linkId='sym').answer.valueCoding.code), 1, 0)` }, 'calculation', 'if(selected(${sym}, 1), 1, 0)'],
    ['number() of a text answer', 'string', 'nn', { constraint: 'number(.) > 1' }, { cons: `(${A('nn', 'valueString')} > 1)` }, 'constraint', 'number(.) > 1'],
  ])('%s', (_, type, id, texts, exprs, column, text) => {
    expect(row(stored(type, id, texts, exprs), id)[column]).toBe(text);
  });
});

describe('the second review round', () => {
  const t2 = { ...types, blank: { type: 'integer' }, nick2: { type: 'string' }, inr: { type: 'integer', inRepeat: true }, inrs: { type: 'string', inRepeat: true }, inrm: { type: 'choice', repeats: true, inRepeat: true }, free: { type: 'string' } };
  const c2 = { typeOf: (n) => t2[n], self: 'name' };
  const ev = (x, c = c2) => { const fp = toFhirPath(parseExpr(x), c); expect(fp, x).toBeTruthy(); return fhirpath.evaluate(qr, fp, { resource: qr }); };
  it.each([
    ["coalesce(${nick}, ${nick2}) = ''", [true]],
    ['${nick} != ${nick2}', [false]],
    ['${nick} = ${nick2}', [true]],
    ['string-length(${blank}) = 0', [true]],
    ["contains(${blank}, '')", [true]],
    ["substr(${name}, 30) = ''", [true]],
    ["string(${blank}) = ''", [true]],
    ['not(${nick})', null],
    ['${code} = -1', [false]],
    ['${code} = 1', [true]],
    ['${numtext} > 3', [true]],
    ['${numtext} > "9"', [true]],
    ['${code} >= "1"', [true]],
    ['${age} > ".5"', [true]],
    ['-${code} < 0', [true]],
    ['-${name} < 0', []],
    ["if(${age} > 100, 'a', ${nick}) = ''", [true]],
    ["coalesce(${nick}, ${nick2}) = ''", [true]],
    ['${code} >= 1 and ${code} <= 4', [true]],
    ["${age} = '20'", [true]],
    ["${age} = '7'", [false]],
    ['${nick} = ${age}', []],
    ['int(${nick}) = 0', []],
    ["number('5') = 5", [true]],
    ["number(substr(${name}, 2, 5)) > 1", []],
    ['${age} > 1 and ${age} < 5 or ${age} = 20', [true]],
    ["selected(${free}, 'b')", [false]],
    ['exp(0)', [1]],
    ['log(1)', [0]],
    ["string(${age})", ['20']],
    ['string-length(coalesce(${age}, 0))', [2]],
    ["string-length(${d})", [10]],
    ["substr(${d}, 0, 4)", ['2020']],
  ])('%s', (x, expected) => {
    if (expected === null) { expect(toFhirPath(parseExpr(x), c2), x).toBeNull(); return; }
    expect(ev(x)).toEqual(expected);
  });
  it('number() of a text answer converts it, so a comparison does not throw', () => {
    expect(toFhirPath(parseExpr('number(${nick}) > 1'), c2)).toContain('.toDecimal()');
    expect(ev('number(${nick}) > 1')).toEqual([]);
  });
  it('a choice code is read as a number when compared with one, a text answer as a code list', () => {
    expect(toFhirPath(parseExpr('${code} > 2'), c2)).toContain('.toDecimal()');
    const q2 = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'free', answer: [{ valueString: 'a b' }] }] };
    expect(fhirpath.evaluate(q2, toFhirPath(parseExpr("selected(${free}, 'b')"), c2), { resource: q2 })).toEqual([true]);
  });
  it('dates are compared as dates, not with text, and a number does not become a date', () => {
    expect(toFhirPath(parseExpr('${d} + 7'), c2)).toContain('+ 7 days)'); // days are added with their unit
    expect(toFhirPath(parseExpr('${d} * 7'), c2)).toBeNull();
    expect(toFhirPath(parseExpr("${d} < '2025-01-01'"), c2)).toContain('@2025-01-01');
    expect(toFhirPath(parseExpr("${d} < 'soon'"), c2)).toBeNull();
    expect(toFhirPath(parseExpr('${nick} < ${d}'), c2)).toBeNull();
    expect(ev("${d} < '2025-01-01'")).toEqual([true]);
    expect(toFhirPath(parseExpr("${d} < date('2025-01-01')"), c2)).not.toBeNull();
    expect(toFhirPath(parseExpr("date('2020-01-01') + 30"), c2)).toBe('(@2020-01-01 + 30 days)');
  });
  it('every way of reading an answer in a repeat is refused for a form-wide expression', () => {
    const forms = ["${inrs} != ''", "${inrs} = ''", "'' = ${inrs}", '${inr} > 1', "selected(${inrm}, 'a')", 'count-selected(${inrm}) > 1'];
    for (const f of forms) {
      expect(toFhirPath(parseExpr(f), { ...c2, noRepeatRefs: true }), f).toBeNull();
      expect(toFhirPath(parseExpr(f), c2), `${f} (not gated)`).not.toBeNull();
    }
    expect(toFhirPath(parseExpr('sum(${inr}) > 1'), { ...c2, noRepeatRefs: true })).not.toBeNull(); // an aggregate over the rows is meant to read them all
  });
  it.each([
    ["substr(${name}, 2, 4) > 1", []],
    ['coalesce(${numtext}, 0) > 3', [true]],
    ["number(coalesce(${numtext}, '0')) > 3", [true]],
    ["int(coalesce(${numtext}, '0')) = 12", [true]],
    ['coalesce(${numtext}, 0) = 12', [true]],
    ['number(${numtext}) > 11', [true]],
    ['max(${blank}, 0) >= 0', []],
    ['min(${age}, 5) = 5', [true]],
    ['max(${age}, 50) = 50', [true]],
  ])('%s', (x, expected) => { expect(ev(x)).toEqual(expected); });
  it('not(selected()) on several answers is held by FHIRPath, not enableWhen', () => {
    const te = { typeOf: (n) => ({ m: { type: 'choice', repeats: true } })[n] };
    expect(toEnableWhen(parseExpr("not(selected(${m}, 'a'))"), te)).toBeNull();
    const q2 = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'm', answer: [{ valueCoding: { code: 'a' } }, { valueCoding: { code: 'b' } }] }] };
    expect(fhirpath.evaluate(q2, toFhirPath(parseExpr("not(selected(${m}, 'a'))"), { typeOf: te.typeOf }), { resource: q2 })).toEqual([false]);
  });
  it('enableWhen leaves text questions with an ordering or a number to FHIRPath', () => {
    const te = { typeOf: (n) => ({ s: { type: 'string' }, c: { type: 'choice' } })[n] };
    expect(toEnableWhen(parseExpr('${s} < 5'), te)).toBeNull();
    expect(toEnableWhen(parseExpr('${s} = 1'), te)).toBeNull();
    expect(toEnableWhen(parseExpr("${s} = 'a'"), te)).not.toBeNull();
    expect(toEnableWhen(parseExpr('${c} = 1'), te)).not.toBeNull();
  });
  it('dates: a date-time is compared by its day with a day, a literal must be a real date, a time is not compared with now()', () => {
    const dt = { ...c2, typeOf: (n) => ({ ...t2, dtt: { type: 'dateTime' }, tm: { type: 'time' } })[n] };
    const q3 = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'dtt', answer: [{ valueDateTime: '2021-05-05T09:30:00Z' }] }, { linkId: 'tm', answer: [{ valueTime: '11:00:00' }] }] };
    const ev3 = (x) => fhirpath.evaluate(q3, toFhirPath(parseExpr(x), dt), { resource: q3 });
    expect(ev3("${dtt} >= '2021-05-05'")).toEqual([true]);
    expect(ev3("${dtt} > '2021-05-05'")).toEqual([false]);
    expect(ev3("${dtt} < '2021-05-06'")).toEqual([true]);
    expect(ev3('${dtt} < today()')).toEqual([true]);
    expect(ev3("${tm} > '09:00'")).toEqual([true]);
    for (const x of ["${dtt} > '2021-02-30'", "${tm} > '25:99'", "${dtt} > '2020-01-01T::'", '${tm} > now()', "${tm} < today()", "${d} > if(${age} > 1, '2020-01-01', '2021-01-01')", "${d} = string(${d})"]) expect(toFhirPath(parseExpr(x), dt), x).toBeNull();
  });
  it('enableWhen holds a date only when the literal is a date; padded codes go to FHIRPath', () => {
    const te = { typeOf: (n) => ({ d: { type: 'date' }, dt: { type: 'dateTime' }, c: { type: 'choice', codes: ['01', '02'] }, c2: { type: 'choice', codes: ['1', '2'] } })[n] };
    for (const x of ['${d} > 5', "${dt} = 'abc'", "${d} > '2020-1-1'", "${d} > '2021-02-30'"]) expect(toEnableWhen(parseExpr(x), te), x).toBeNull();
    expect(toEnableWhen(parseExpr("${d} > '2020-01-01'"), te).enableWhen[0]).toMatchObject({ answerDate: '2020-01-01' });
    expect(toEnableWhen(parseExpr('${c} = 1'), te)).toBeNull();
    expect(toEnableWhen(parseExpr('${c2} = 1'), te).enableWhen[0].answerCoding.code).toBe('1');
  });
  it('a calculate is typed by what it returns', () => {
    const tt = (n) => ({ s: { type: 'string' }, c: { type: 'choice' }, n: { type: 'integer' }, d: { type: 'date' } })[n];
    const kind = (x) => resultType(parseExpr(x), tt);
    expect(kind("if(${c} = 'yes', 1, 0)")).toBe('decimal');
    expect(kind("if(selected(${c}, 'a'), 'x', 'y')")).toBe('string');
    expect(kind('${s}')).toBe('string');
    expect(kind('${d}')).toBe('date');
    expect(kind('today()')).toBe('date');
    expect(kind('now()')).toBe('dateTime');
    expect(kind('(substr(${s}, 0, 2))')).toBe('string');
    expect(kind('coalesce(${s}, ${n})')).toBe('string');
    expect(kind('int(substr(${s}, 0, 4))')).toBe('decimal');
  });
  it('a calculate typed by its outermost function', () => {
    for (const x of ['int(substr(${a}, 0, 4))', 'round(string(10))', 'string-length(normalize-space(${a}))', 'number(substr(${a}, 0, 2))']) expect(calculatesText(x), x).toBe(false);
    expect(calculatesText('concat(string-length(${a}), "x")')).toBe(true);
  });
  it('a numeric context refuses what has no number, and a quoted text that is no number', () => {
    for (const x of ['${d} > 5', 'number(${d}) > 1', '${flagq} + 1', '${flagq} > 0', '${age} > "abc"', '${age} + "x"', 'count(${mc}) > 1']) expect(toFhirPath(parseExpr(x), c2), x).toBeNull();
    expect(toFhirPath(parseExpr('${d} < today()'), c2)).not.toBeNull();
  });
  it('enableWhen is not used where an unanswered or textual answer would read differently', () => {
    const te = { typeOf: (n) => ({ age: { type: 'integer' }, sex: { type: 'choice' }, cs: { type: 'string' } })[n] };
    expect(toEnableWhen(parseExpr('not(${age} < 18)'), te)).toBeNull();
    expect(toEnableWhen(parseExpr('not(${age} = 18)'), te)).not.toBeNull();
    expect(toEnableWhen(parseExpr("selected(${cs}, 'b')"), te)).toBeNull();
    expect(toEnableWhen(parseExpr('${sex} = 1.0'), te)).toBeNull();
    expect(toEnableWhen(parseExpr('${sex} = 1'), te).enableWhen[0].answerCoding.code).toBe('1');
  });
  it('a calculate that builds text is typed as text', () => {
    for (const x of ['substr(${a}, 0, 2)', 'string(${a})', 'normalize-space(${a})', "concat('a', ${a})"]) expect(calculatesText(x), x).toBe(true);
    expect(calculatesText('${a} * 2')).toBe(false);
  });
  it('and/or/if need true/false operands: XPath reads 0 and text differently from FHIRPath', () => {
    for (const x of ["${age} or ${nick} = 'x'", "${nick} and ${age} > 1", 'if(${age}, 1, 2)', 'not(${nick})']) expect(toFhirPath(parseExpr(x), c2), x).toBeNull();
    expect(toFhirPath(parseExpr('if(${age} > 1, 1, 2)'), c2)).not.toBeNull();
  });
  it('plain text that looks like a call is a literal, known functions are expressions', () => {
    for (const x of ['Tel(555)', 'Yes (1)', 'Option(s)']) expect(isExpression(parseExpr(x)), x).toBe(false);
    for (const x of ['decimal-date-time(${a})', 'random()', 'uuid()', 'count-non-empty(${a})', 'Tel(${a})']) expect(isExpression(parseExpr(x)), x).toBe(true);
  });
  it('true() and false() are values, not expressions', () => {
    expect(isExpression(parseExpr('true()'))).toBe(false);
    expect(isExpression(parseExpr('now()'))).toBe(true);
  });
});

describe('repeat counts that do not survive a round trip are said', () => {
  const rep = (min, max, required = true) => ({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'g', type: 'group', repeats: true, required, text: 'G', item: [{ linkId: 'x', type: 'string', text: 'X' }],
    extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-minOccurs', valueInteger: min }, { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-maxOccurs', valueInteger: max }] }] });
  it('a count outside 1 to 100 is not written as repeat_count', () => {
    expect(row(rep(500, 500), 'g').repeat_count ?? '').toBe('');
    expect(row(rep(0, 0), 'g').repeat_count ?? '').toBe('');
    expect(row(rep(100, 100), 'g').repeat_count).toBe('100');
  });
  it('a fixed count on a group that is not required says it comes back required', () => {
    const out = [];
    toSheets(rep(2, 2, false), { issues: out });
    expect(out.some((i) => i.nodeId === 'g' && /not required/.test(i.message))).toBe(true);
  });
  it('a required that came only from repeat_count is written, with a warning, once the count no longer applies', () => {
    const { q } = conv([['begin repeat', 'g', 'G', '', '', '', '', '3'], ['text', 'x', 'X'], ['end repeat']]);
    for (const t of ['questionnaire-minOccurs', 'questionnaire-maxOccurs']) q.item[0].extension = q.item[0].extension.filter((e) => !e.url.endsWith(t));
    const out = [];
    const r = rowsToObjects(toSheets(q, { issues: out }).survey).rows.find((x) => x.name === 'g');
    expect(r.required).toBe('yes');
    expect(r.repeat_count ?? '').toBe('');
    expect(out.some((i) => i.nodeId === 'g' && /only because of its repeat_count/.test(i.message))).toBe(true);
  });
  it('a default text that never converted does not replace the initial value set in the builder', () => {
    const { q } = conv([['text', 't', 'T', '', '', '', '${nope}']]);
    const it = find(q.item, 't');
    it.initial = [{ valueString: 'hello' }];
    expect(row(q, 't').default).toBe('hello');
    delete it.initial;
    it.extension.push({ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-initialExpression', valueExpression: { language: 'text/fhirpath', expression: '1 + 2' } });
    expect(row(q, 't').default ?? '').toBe('');
  });
  it('an unconverted relevant text does not come back next to an expression added in the builder', () => {
    const { q } = conv([['integer', 'n', 'N'], ['text', 't', 'T', '', 'decimal-date-time(${n}) > 1']]);
    expect(row(q, 't').relevant).toBe('decimal-date-time(${n}) > 1');
    find(q.item, 't').extension.push({ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression', valueExpression: { language: 'text/fhirpath', expression: 'true' } });
    expect(row(q, 't').relevant ?? '').toBe('');
  });
});

describe('third review round', () => {
  it('a default kept by the first release (no version, no marker) still comes back', () => {
    const { q } = conv([['text', 't', 'T', '', '', '', '${nope}']]);
    const old = JSON.parse(JSON.stringify(q));
    old.extension = old.extension.map((e) => (e.url.endsWith('/headers') ? { ...e, valueString: JSON.stringify({ ...JSON.parse(e.valueString), v: undefined }) } : e));
    find(old.item, 't').extension = find(old.item, 't').extension.filter((e) => !e.url.endsWith('/unconverted'));
    expect(row(old, 't').default).toBe('${nope}');
    find(q.item, 't').extension = find(q.item, 't').extension.filter((e) => !e.url.endsWith('/unconverted'));
    expect(row(q, 't').default ?? '').toBe('');
  });
  it('a select default that names no option is kept and stays', () => {
    const { q } = conv([['select_one yn', 's', 'S', '', '', '', 'zz']]);
    expect(row(q, 's').default).toBe('zz');
  });
  it('a stray end repeat does not make later rows count as inside one', () => {
    const { q } = conv([['end repeat'], ['begin repeat', 'r', 'R'], ['integer', 'n', 'N'], ['end repeat'], ['text', 't', 'T', '', 'string-length(${n}) > 1']]);
    expect(ext(find(q.item, 't'), 'enableWhenExpression')).toBeUndefined();
  });
  it('a stored constraint with no severity is written back', () => {
    const fp = toFhirPath(parseExpr('. > 0'), { typeOf: () => ({ type: 'integer' }), self: 'a' });
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'a', type: 'integer', text: 'A', extension: [
      { url: 'http://fhir-qb.app/xlsform/constraint', valueString: '. > 0' },
      { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-constraint', extension: [{ url: 'key', valueId: 'k' }, { url: 'expression', valueString: `%resource.repeat(item).where(linkId='a').answer.empty() or ${fp}` }] }] }] };
    expect(row(q, 'a').constraint).toBe('. > 0');
    q.item[0].extension[1].extension.push({ url: 'severity', valueCode: 'warning' });
    expect(row(q, 'a').constraint ?? '').toBe('');
  });
  it('a plain-text default that looks like a call is applied as text', () => {
    const { q } = conv([['text', 't', 'T', '', '', '', 'Tel(555)']]);
    expect(find(q.item, 't').initial).toEqual([{ valueString: 'Tel(555)' }]);
  });
  it('a normal fixed repeat round trip says nothing; an unticked required or a plain group has its own cases', () => {
    const { q } = conv([['begin repeat', 'g', 'G', '', '', '', '', '2'], ['text', 'x', 'X'], ['end repeat'], ['begin group', 'p', 'P', '', '', '', '', '3'], ['text', 'y', 'Y'], ['end group']]);
    const out = []; toSheets(q, { issues: out });
    expect(out.filter((i) => ['g', 'p'].includes(i.nodeId))).toEqual([]);
    expect(issuesOf(q, 'p')).toEqual([]);
    find(q.item, 'g').required = false;
    const out2 = []; toSheets(q, { issues: out2 });
    expect(out2.filter((i) => i.nodeId === 'g').map((i) => i.message).join()).toMatch(/not required/);
    expect(out2.filter((i) => i.nodeId === 'g').map((i) => i.message).join()).not.toMatch(/only because of its repeat_count/);
  });
});
const issuesOf = (q, id) => { const out = []; toSheets(q, { issues: out }); return out.filter((i) => i.nodeId === id); };

describe('calculate rows get the type of their result', () => {
  it('through the importer', () => {
    const { q } = conv([['select_one yn', 'c', 'C'], ['text', 'nm', 'Name'], ['calculate', 'score', 'Score', '', '', "if(${c} = 'y', 1, 0)"], ['calculate', 'copy', 'Copy', '', '', '${nm}'], ['calculate', 'td', 'Today', '', '', 'today()'], ['calculate', 'yr', 'Year', '', '', 'int(substr(${nm}, 0, 4))']]);
    expect(['score', 'copy', 'td', 'yr'].map((id) => find(q.item, id).type)).toEqual(['decimal', 'string', 'date', 'decimal']);
    expect(row(q, 'copy').calculation).toBe('${nm}');
  });
});

describe('seventh review round', () => {
  it('an unconverted date calculation still exports as a calculate row', () => {
    const { q } = conv([['text', 's', 'S'], ['calculate', 'dd', 'DD', '', '', '', 'x'], ['calculate', 'de', 'DE', '', '', 'date(${s})']]);
    expect(find(q.item, 'de').type).toBe('date');
    expect(row(q, 'de')).toMatchObject({ type: 'calculate', calculation: 'date(${s})' });
  });
  it('a calculate reading one defined later takes its type; an unknown function falls back to the quote rule', () => {
    const { q } = conv([['text', 'c', 'C'], ['calculate', 'a', 'A', '', '', '${b}'], ['calculate', 'b', 'B', '', '', "concat('x', ${c})"], ['calculate', 'f', 'F', '', '', "format-date(today(), '%Y')"], ['calculate', 'g', 'G', '', '', 'pulldata(1)']]);
    expect(['a', 'b', 'f', 'g'].map((id) => find(q.item, id).type)).toEqual(['string', 'string', 'string', 'decimal']);
  });
  it('enableWhen holds a date-time only against a date-time, and writes the value as FHIR wants it', () => {
    const te = { typeOf: (n) => ({ d: { type: 'date' }, dt: { type: 'dateTime' }, t: { type: 'time' } })[n] };
    expect(toEnableWhen(parseExpr("${dt} = '2020-01-01'"), te)).toBeNull();
    expect(toEnableWhen(parseExpr("${dt} > '2020-01-01T10:00:00Z'"), te).enableWhen[0]).toMatchObject({ answerDateTime: '2020-01-01T10:00:00Z' });
    for (const x of ["${dt} > '2020-01-01T10:00:00'", "${dt} > '2020-01-01T10:00'", "${dt} > '2020-01-01T10:00:00+23:59'"]) expect(toEnableWhen(parseExpr(x), te), x).toBeNull();
    expect(toEnableWhen(parseExpr("${t} > '10:30'"), te).enableWhen[0]).toMatchObject({ answerTime: '10:30:00' });
    expect(toEnableWhen(parseExpr("${d} = ' 2020-01-01 '"), te).enableWhen[0]).toMatchObject({ answerDate: '2020-01-01' });
    expect(toEnableWhen(parseExpr("${dt} > '2020-01-01T10:00:00+99:99'"), te)).toBeNull();
    expect(toFhirPath(parseExpr("${dt} > '2020-01-01T10:00:00+99:99'"), { typeOf: te.typeOf })).toBeNull();
  });
});

describe('eighth review round', () => {
  it('a chain of calculates is typed whatever the order, a date plus days is a date, text functions are text', () => {
    const { q } = conv([['calculate', 'x1', 'X1', '', '', '${x2}'], ['calculate', 'x2', 'X2', '', '', '${x3}'], ['calculate', 'x3', 'X3', '', '', 'now()'], ['calculate', 'due', 'Due', '', '', 'today() + 7'], ['calculate', 'id', 'Id', '', '', 'uuid()'], ['calculate', 'o', 'O', '', '', "once(uuid())"], ['calculate', 'j', 'J', '', '', 'substring-before(${id}, "-")']]);
    expect(['x1', 'x2', 'x3', 'due', 'id', 'o', 'j'].map((id) => find(q.item, id).type)).toEqual(['dateTime', 'dateTime', 'dateTime', 'date', 'string', 'string', 'string']);
  });
  it('date() takes a real date only', () => {
    expect(toFhirPath(parseExpr("date('2020-13-45')"), ctx)).toBeNull();
    expect(toFhirPath(parseExpr("date('2020-01-02')"), ctx)).toBe('@2020-01-02');
  });
});

describe('ninth review round', () => {
  it('the difference of two dates is a number, a date plus days a date', () => {
    const tt = (n) => ({ d1: { type: 'date' }, d2: { type: 'date' }, n: { type: 'integer' } })[n];
    const kind = (x) => resultType(parseExpr(x), tt);
    for (const x of ['${d1} - ${d2}', 'today() - ${d1}', '${d1} + ${d2}', "today() - date('2020-01-01')"]) expect(kind(x), x).toBe('decimal');
    for (const x of ['${d1} + 7', 'today() - 5', '${n} + ${d1}']) expect(kind(x), x).toBe('date');
  });
  it('a long chain of calculates is typed all the way', () => {
    const rows = [];
    for (let i = 1; i <= 25; i++) rows.push(['calculate', `c${i}`, `C${i}`, '', '', i === 25 ? 'today()' : '${c' + (i + 1) + '}']);
    const { q } = conv(rows);
    expect(new Set(q.item.map((i) => i.type))).toEqual(new Set(['date']));
  });
});
