// Calculations XLSForm has no operator for: sums, weights of one choice, date + days, upper / lower, text built with `&`.
import { describe, it, expect } from 'vitest';
import { loadFhirpath } from './helpers/fhirpath-node.js';
import { fhirModel } from '../js/core/fhirpath.js';
import { toSheets } from '../js/fhir/converters/xlsform/from-fhir.js';
import { toFhirPath } from '../js/fhir/converters/formula/to-fhirpath.js';
import { parseExpr } from '../js/fhir/converters/formula/parse-xpath.js';
import { dayNumber } from '../js/fhir/expr-builder/gallery/date-math.js';
import { TO_UPPER, TO_LOWER, caseChange } from '../js/fhir/converters/formula/case-map.js';

const fp = loadFhirpath();
const MODEL = fhirModel();
const SDC = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-';
const A = (id) => `%resource.repeat(item).where(linkId='${id}').answer.value`;
const q = (linkId, type, more = {}) => ({ linkId, type, text: linkId, ...more });
const calc = (linkId, type, expression) => q(linkId, type, { readOnly: true, extension: [{ url: `${SDC}calculatedExpression`, valueExpression: { language: 'text/fhirpath', expression } }] });
const scored = (linkId, more = {}) => q(linkId, 'choice', { ...more, answerOption: [['a', 1], ['b', 5]].map(([code, w]) => ({ valueCoding: { code }, extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/itemWeight', valueDecimal: w }] })) });
const coded = (linkId, codes) => q(linkId, 'choice', { answerOption: codes.map((code) => ({ valueCoding: { code } })) });
const inputs = [q('d', 'date'), q('e', 'date'), q('t', 'dateTime'), q('tm', 'time'), q('s', 'string'), q('n', 'integer'), q('m', 'integer'), scored('x'), scored('y'), scored('many', { repeats: true }), coded('level', ['1', '2', '3']), coded('mixed', ['1', '10']),
  q('if', 'string'), q('half', 'choice', { answerOption: [{ valueCoding: { code: 'yes' }, extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/itemWeight', valueDecimal: 1 }] }, { valueCoding: { code: 'no' } }] }),
  q('day', 'choice', { answerOption: [{ valueDate: '2024-01-31' }] }), q('r', 'integer', { repeats: true }),
  q('neg', 'choice', { answerOption: [['a', -1], ['b', 5]].map(([code, w]) => ({ valueCoding: { code }, extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/itemWeight', valueDecimal: w }] })) }),
  q('g', 'group', { repeats: true, item: [q('a', 'integer')] })];

/** The calculation cell of `expression` and what the export reports. */
function written(expression, type = 'decimal', items = inputs) {
  const issues = [];
  const { survey } = toSheets({ resourceType: 'Questionnaire', status: 'draft', item: [...items, calc('c', type, expression)] }, { issues, fhirpath: fp });
  const [head, ...rows] = survey;
  return { cell: rows.find((r) => r[head.indexOf('name')] === 'c')[head.indexOf('calculation')] || '', reports: issues.map((i) => i.message) };
}

/** The day number of an XPath date, as the export counts it. */
const count = (x) => `round(decimal-date-time(${x}) - decimal-date-time(date('1970-01-01')))`;

describe('aggregate() as a sum', () => {
  const sum = '.aggregate($this + $total, 0)';

  it('leaves the top of a calculation empty where nothing is chosen', () => {
    expect(written(`iif(${A('n')} > 1, 1, {})`).cell).toBe("if(${n} > 1, 1, '')");
  });

  it('adds the entries of a repeat', () => {
    expect(written(A('a') + sum).cell).toBe('sum(${a})');
  });

  it('gives 0, not nothing, for one unanswered question', () => {
    expect(written(A('n') + sum).cell).toBe("if(${n} = '', 0, ${n})");
  });

  it('gives 0, not nothing, for several questions without answers', () => {
    const many = `%resource.repeat(item).where(linkId='n' or linkId='m').answer.value${sum}`;
    expect(written(many).cell).toBe("if(${n} != '', ${n}, 0) + if(${m} != '', ${m}, 0)");
  });

  it('reads `$total + $this` the same way', () => {
    expect(written(`${A('a')}.aggregate($total + $this, 0)`).cell).toBe('sum(${a})');
  });

  const list = (test) => `%resource.repeat(item).where(${test}).answer.value`;

  it('adds the weights of a list', () => {
    expect(written(`${A('neg')}.weight()${sum}`).cell).toBe("if(${neg} = 'a', -1, 0) + if(${neg} = 'b', 5, 0)");
  });

  it.each([
    ['another start', `${A('n')}.aggregate($this + $total, 1)`],
    ['another operation', `${A('n')}.aggregate($this * $total, 0)`],
    ['another sign', `${A('n')}.aggregate($this - $total, 0)`],
    ['the same value twice', `${A('n')}.aggregate($this + $this, 0)`],
    ['another function with these arguments', `${A('n')}.trace($this + $total, 0)`],
    ['another start over a list', `${list("linkId='n' or linkId='m'")}.aggregate($this + $total, 1)`],
    ['no start', `${A('n')}.aggregate($this + $total)`],
    ['text answers', `${A('s')}${sum}`],
    ['a list with a text in it', `${list("linkId='n' or linkId='s'")}${sum}`],
    ['the question itself', `${A('c')}${sum}`],
  ])('writes nothing for %s', (_, expression) => {
    expect(written(expression).cell).toBe('');
  });
});

describe('weights of a single choice', () => {
  it('adds a negative one', () => {
    expect(written(`${A('neg')}.weight() + ${A('neg')}.weight()`).cell).toContain("if(${neg} = 'a', -1, 0)");
  });

  it.each([
    ['the codes of one choice, which are texts', `%resource.repeat(item).where(linkId='x' or linkId='zz').answer.value`],
    ['a list with nothing in it', `%resource.repeat(item).where(linkId='zz').answer.value`],
  ])('writes nothing for %s', (_, expression) => {
    expect(written(expression).cell).toBe('');
  });

  it('adds two of them', () => {
    const { cell } = written(`${A('x')}.weight() + ${A('y')}.weight()`);
    expect(cell).toContain("if(${x} = 'b', 5, 0)");
    expect(cell).toContain("if(${y} = 'b', 5, 0)");
    expect(cell.startsWith("if(not(")).toBe(true); // nothing while one of the two is unanswered
  });

  it('writes nothing for the weights of a multiple choice, which are several values', () => {
    expect(written(`${A('many')}.weight() + ${A('y')}.weight()`).cell).toBe('');
  });

  it('writes nothing for the weights of two questions read as one value', () => {
    expect(written(`%resource.repeat(item).where(linkId='x' or linkId='y').answer.value.weight()`).cell).toBe('');
  });
});

describe('sums of the entries of a repeat', () => {
  const sum = '.aggregate($this + $total, 0)';

  it('leaves sum() blank for no entries, as FHIRPath does', () => {
    expect(written(`${A('a')}.sum()`).cell).toBe("if(join('', ${a}) = '', '', sum(${a}))");
  });

  it.each([
    ['aggregate() of the first entry', `${A('a')}.first()${sum}`],
    ['sum() of the first entry', `${A('a')}.first().sum()`],
    ['aggregate() of the first answer', `%resource.repeat(item).where(linkId='a').answer.first().value${sum}`],
    ['the code of a number', `${A('n')}.code${sum}`],
  ])('writes nothing for %s', (_, expression) => {
    expect(written(expression).cell).toBe('');
  });
});

describe('a condition on a score', () => {
  it('does not count an unanswered score as 0 through round()', () => {
    const { cell } = written(`iif(${A('x')}.weight().round() < 5, 1, 2)`);
    expect(cell.startsWith("if((${x} = 'a' or ${x} = 'b') and round(")).toBe(true);
  });
});

describe('text built with &', () => {
  it.each([
    ['a score', `'S: ' & ${A('x')}.weight()`, "concat('S: ', if(not(${x} = 'a' or ${x} = 'b'), '', if(${x} = 'a', 1, 0) + if(${x} = 'b', 5, 0)))"],
    ['a sum of two answers', `'S: ' & (${A('n')} + ${A('m')})`, "concat('S: ', if(${n} = '' or ${m} = '', '', ${n} + ${m}))"],
    ['an answer as it is', `'S: ' & ${A('n')}`, "concat('S: ', ${n})"],
    ['the sum of one weight', `'S: ' & ${A('half')}.weight().sum()`, "concat('S: ', if(not(${half} = 'yes'), '', if(${half} = 'yes', 1, 0)))"],
    ['a question named if', `'S: ' & ${A('if')}`, "concat('S: ', ${if})"],
    ['a date', `'Due ' & ${A('d')}`, "concat('Due ', format-date(${d}, '%Y-%m-%d'))"],
    ['a shifted date', `'Due ' & (${A('d')} + 1 day).toString()`, `concat('Due ', format-date(if(\${d} = '', '', date(${count('${d}')} + 1)), '%Y-%m-%d'))`],
  ])('writes %s so that a missing value stays blank', (_, expression, cell) => {
    expect(written(expression, 'string').cell).toBe(cell);
  });
});

describe('comparing texts', () => {
  it.each([
    ['a text answer', `${A('s')} > 'b'`],
    ['an upper-case one', `${A('s')}.upper() < 'B'`],
    ['codes of different lengths', `${A('mixed')}.code > '9'`],
    ['a code and a longer number', `${A('level')}.code > '10'`],
    ['a part of a date and a text', `${A('d')}.toString().substring(0, 4) > ${A('s')}`],
    ['an odd part of a date', `${A('d')}.toString().substring(0, 6) > '202601'`],
  ])('writes nothing for %s, which XPath would compare as a number', (_, expression) => {
    expect(written(expression, 'boolean').cell).toBe('');
  });
});

describe('comparing digits of one length', () => {
  it.each([
    ['a code', `${A('level')}.code >= '2'`, "${level} >= '2'"],
    ['the year of a date', `${A('d')}.toString().substring(0, 4) > '2019'`, "substr(format-date(${d}, '%Y-%m-%d'), 0, 4) > '2019'"],
    ['a part of a text', `${A('s')}.substring(0, 4) < '2000'`, "substr(${s}, 0, 4) < '2000'"],
    ['a choice between texts', `iif(${A('n')} > 1, ${A('level')}.code, '0') >= '3'`, ">= '3'"],
  ])('writes %s', (_, expression, part) => {
    expect(written(expression, 'boolean').cell).toContain(part);
  });
});

describe('a condition of the author that looks like the guard of a shifted date', () => {
  it.each(['1 month', '1 day', '1 day + 1 month'])('still asks for the date itself, plus %s', (shift) => {
    const { cell } = written(`iif(${A('d')}.empty(), {}, ${A('e')}) + ${shift}`, 'date');
    expect(cell.startsWith("if(if(${d} = '', '', ${e}) = '', '', date(")).toBe(true);
  });
});

describe('a date plus days', () => {
  const shifted = (name, days) => `date(${count(`\${${name}}`)} ${days})`;

  it.each([
    ['days', `${A('d')} + 10 days`, `if(\${d} = '', '', ${shifted('d', '+ 10')})`],
    ['weeks', `${A('d')} + 2 weeks`, `if(\${d} = '', '', ${shifted('d', '+ 14')})`],
    ['one day back', `${A('d')} - 1 day`, `if(\${d} = '', '', ${shifted('d', '- 1')})`],
    ['today', 'today() + 1 day', `if(today() = '', '', date(${count('today()')} + 1))`],
    ['days twice, under one guard', `${A('d')} + 1 day + 2 days`, `if(\${d} = '', '', date(${count(shifted('d', '+ 1'))} + 2))`],
    ['a UCUM day', `${A('d')} + 3 'd'`, `if(\${d} = '', '', ${shifted('d', '+ 3')})`],
    ['UCUM weeks', `${A('d')} - 2 'wk'`, `if(\${d} = '', '', ${shifted('d', '- 14')})`],
    ['a date literal', '@2026-01-01 + 1 day', `if(date('2026-01-01') = '', '', date(${count("date('2026-01-01')")} + 1))`],
    ['after toDate()', `%resource.repeat(item).where(linkId='d').answer.first().valueDate.toDate() + 1 day`, `if(\${d} = '', '', ${shifted('d', '+ 1')})`],
  ])('writes %s', (_, expression, cell) => {
    expect(written(expression, 'date').cell).toBe(cell);
  });

  it.each([
    ['months after days', `${A('d')} - 1 day + 1 year`],
    ['days after months', `${A('d')} + 1 month + 1 day`],
  ])('keeps one guard on the first date for %s', (_, expression) => {
    const { cell } = written(expression, 'date');
    expect(cell.startsWith("if(${d} = '', '', date(")).toBe(true);
    expect(cell.split("if(${d} = ''")).toHaveLength(2);
  });

  it.each([
    ['a choice between a date and a date-time', `iif(${A('n')} > 1, ${A('d')}, ${A('t')}) + 1 day`],
    ['a time plus a day', `${A('tm')} + 1 day`],
    ['months after months, spelled out many times over', `${A('t')} + 1 month + 1 month`],
  ])('writes nothing for %s', (_, expression) => {
    expect(written(expression, 'dateTime').cell).toBe('');
  });

  it.each([
    ['a quantity after `&`', `${A('d')} & 1 day`],
    ['part of a day', `${A('d')} + 1.5 days`],
    ['hours', `${A('d')} + 1 hour`],
  ])('writes nothing for %s', (_, expression) => {
    expect(written(expression, 'date').cell).toBe('');
  });

  it('adds months to a choice between dates', () => {
    expect(written(`${A('day')} + 1 month`, 'date').cell).toContain("format-date(${day}, '%m')");
  });

  it('moves now() by months and keeps its time', () => {
    const { cell } = written('now() + 1 month', 'dateTime');
    expect(cell.startsWith('date-time(concat(format-date(')).toBe(true);
    expect(cell.endsWith("format-date-time(now(), 'T%H:%M:%S')))")).toBe(true);
  });

  it('shifts a date or nothing', () => {
    expect(written(`iif(${A('n')} > 1, ${A('d')}, {}) + 1 day`, 'date').cell).toContain('decimal-date-time(');
  });

  it('shifts a choice between two dates', () => {
    expect(written(`iif(${A('n')} > 1, ${A('d')}, ${A('e')}) + 1 day`, 'date').cell).toContain('decimal-date-time(');
  });
});

describe('upper() and lower()', () => {
  const [from, to] = TO_UPPER;

  it('writes translate() and says what it leaves alone', () => {
    const { cell, reports } = written(`${A('s')}.upper()`, 'string');
    expect(cell).toBe(`if(\${s} = '', '', translate(\${s}, '${from}', '${to}'))`);
    expect(reports.filter((m) => m.includes('translate()'))).toEqual([expect.stringContaining('(ß to SS) stays as it is, lower() writes a Σ at the end of a word as σ')]);
    expect(written(`${A('s')}.lower()`, 'string').cell).toContain(`'${TO_LOWER[0]}', '${TO_LOWER[1]}'`);
  });

  it('says nothing about letters when no translate() is written', () => {
    expect(written(`${A('s')}.length()`, 'integer').reports.filter((m) => m.includes('translate()'))).toHaveLength(0);
  });

  it('holds every letter that has a single other case', () => {
    for (const [table, change] of [[TO_UPPER, (c) => c.toUpperCase()], [TO_LOWER, (c) => c.toLowerCase()]]) {
      const single = Array.from({ length: 0x10000 }, (_, i) => String.fromCharCode(i)).filter((c) => change(c) !== c && change(c).length === 1);
      expect([...table[0]]).toEqual(single);
      expect([...table[1]]).toEqual(single.map(change));
    }
    for (const letter of 'aяґșςÿә') expect(TO_UPPER[0]).toContain(letter);
    expect(TO_UPPER[0]).not.toContain('ß');
  });

  it('knows its own tables, not a shorter translate()', () => {
    expect(caseChange(...TO_UPPER)).toBe('upper');
    expect(caseChange(...TO_LOWER)).toBe('lower');
    expect(caseChange('abc', 'ABC')).toBeNull();
    expect(caseChange(TO_UPPER[0], TO_UPPER[0])).toBeNull();
  });

  it('changes the case twice over', () => {
    expect(written(`${A('s')}.upper().lower()`, 'string').cell).toContain('translate(translate(');
  });

  it('writes nothing with an argument', () => {
    expect(written(`${A('s')}.upper('x')`, 'string').cell).toBe('');
  });

  it('writes nothing for a number', () => {
    expect(written(`${A('n')}.upper()`, 'string').cell).toBe('');
  });
});

describe('the same XPath read from a workbook', () => {
  const types = { d: { type: 'date' }, t: { type: 'dateTime' }, s: { type: 'string' }, n: { type: 'integer' }, a: { type: 'integer', inRepeat: true, chain: ['g'] } };
  const read = (cell) => toFhirPath(parseExpr(cell), { typeOf: (name) => types[name] });
  const date = "%resource.repeat(item).where(linkId='d').answer.first().valueDate.toDate()";

  it.each([
    ['date(date + days)', 'date(${d} + 10)', `(${date} + 10 days)`],
    ['the guarded form', `if(\${d} = '', '', date(${count('${d}')} - 1))`, `(${date} - 1 days)`],
    ['a chain under one guard', `if(\${d} = '', '', date(${count(`date(${count('${d}')} + 1)`)} + 2))`, `((${date} + 1 days) + 2 days)`],
    ['a date written as text', "format-date(${d}, '%Y-%m-%d')", `(${date}).toString()`],
  ])('reads %s', (_, cell, expression) => {
    expect(read(cell)).toBe(expression);
  });

  it.each([
    ['a shift of a date-time', `if(\${t} = '', '', date(${count('${t}')} + 1))`],
    ['another date format', "format-date(${d}, '%d.%m.%Y')"],
    ['another translate()', "translate(${s}, 'abc', 'xyz')"],
    ['translate() with two arguments', "translate(${s}, 'abc')"],
    ['date() with two arguments', 'date(${d} + 1, 2)'],
  ])('keeps %s unconverted', (_, cell) => {
    expect(read(cell)).toBeNull();
  });

  it('reads date() of a date as the date', () => {
    expect(read('date(${d})')).toBe(read('${d}'));
  });

  it('reads translate() over the two tables as a change of case', () => {
    expect(read(`translate(\${s}, '${TO_UPPER[0]}', '${TO_UPPER[1]}')`)).toMatch(/\.upper\(\)$/);
    expect(read(`translate(\${s}, '${TO_LOWER[0]}', '${TO_LOWER[1]}')`)).toMatch(/\.lower\(\)$/);
  });

  it('reads translate() of a number as the case of its text', () => {
    expect(read(`translate(\${n}, '${TO_UPPER[0]}', '${TO_UPPER[1]}')`)).toContain('.toString()).upper()');
  });

  it('keeps a translate() between tables of unequal length', () => {
    expect(caseChange(TO_UPPER[0], `${TO_UPPER[1]}x`)).toBeNull();
    expect(caseChange(TO_UPPER[0], undefined)).toBeNull();
  });

  it('reads the result of translate() as a text in a comparison', () => {
    expect(read(`translate(\${s}, '${TO_UPPER[0]}', '${TO_UPPER[1]}') = ''`)).toContain(".combine('').first()");
  });
});

describe('an exported formula read back from a workbook without the kept FHIRPath', () => {
  const types = { d: { type: 'date' }, e: { type: 'date' }, n: { type: 'integer' }, s: { type: 'string' }, a: { type: 'integer', inRepeat: true, chain: ['g'] } };
  const key = { d: 'valueDate', e: 'valueDate', n: 'valueInteger', s: 'valueString' };
  const response = ({ a = [], ...one }) => ({ resourceType: 'QuestionnaireResponse', item: [
    ...Object.entries(one).map(([linkId, v]) => ({ linkId, answer: [{ [key[linkId]]: v }] })),
    ...a.map((v) => ({ linkId: 'g', item: [{ linkId: 'a', ...(v === null ? {} : { answer: [{ valueInteger: v }] }) }] }))] });
  const answers = [{}, { a: [null] }, { a: [0] }, { a: [2, 1], n: 3 }, { a: [4, 5], n: 1, d: '2026-01-31', e: '2024-02-29', s: 'ab' }, { n: 0, e: '2020-01-01' }];
  const value = (qr, expression) => { const v = fp.evaluate(qr, expression, { resource: qr }, MODEL)[0]; return v === undefined ? '' : v === true ? 'yes' : v === false ? 'no' : String(v); };

  it.each([
    ['decimal', `${A('a')}.sum()`],
    ['decimal', `${A('a')}.sum() + ${A('n')}`],
    ['decimal', `iif(${A('a')}.sum() > 5, 1, 2)`],
    ['decimal', `iif(${A('n')} > 0, ${A('a')}.sum(), ${A('n')}) + 1`],
    ['boolean', `${A('a')}.sum() > 5`],
    ['boolean', `${A('a')}.sum() > 5 or ${A('n')} > 1`],
    ['boolean', `${A('a')}.sum() != 3`],
    ['boolean', `${A('a')}.sum().exists()`],
    ['boolean', `${A('s')} = 'ab'`],
    ['boolean', `${A('s')} != 'ab'`],
    ['boolean', `${A('n')} != 3`],
    ['boolean', `${A('s')}.upper() = 'AB'`],
    ['boolean', `${A('d')}.toString() = '2026-01-31'`],
    ['boolean', `${A('d')} + 1 day != ${A('e')}`],
    ['string', `'T ' & ${A('a')}.sum().toString()`],
    ['date', `iif(${A('n')} > 1, ${A('d')}, ${A('e')}) + 1 day`],
    ['string', `iif(${A('n')} > 1, ${A('d')}, ${A('e')}).toString()`],
    ['string', `'D ' & iif(${A('n')} > 1, ${A('d')}, ${A('e')}).toString()`],
  ])('gives the same %s as %s', (type, expression) => {
    const { cell } = written(expression, type);
    const back = toFhirPath(parseExpr(cell), { typeOf: (name) => types[name], yesNo: type === 'boolean' });
    expect(back).not.toBeNull();
    for (const a of answers) expect([a, value(response(a), back)]).toEqual([a, value(response(a), expression)]);
  });

  it.each([
    ["if(join('', ${a}) = '', '', sum(${a}) != 3)", ''],
    ["if(join('', ${a}) = '', '', if(sum(${a}) > 5, 'yes', 'no'))", ''],
    ["if(format-date(${d}, '%Y-%m-%d') = '', 'none', 'set')", 'none'],
  ])('reads %s for no answers as ODK does', (cell, expected) => {
    expect(value(response({}), toFhirPath(parseExpr(cell), { typeOf: (name) => types[name] }))).toBe(expected);
  });

  it('reads a show condition on the sum of a repeat', () => {
    const back = toFhirPath(parseExpr("join('', ${a}) != '' and sum(${a}) > 5"), { typeOf: (name) => types[name] });
    expect(answers.map((a) => value(response(a), back))).toEqual(['no', 'no', 'no', 'no', 'yes', 'no']);
  });
});

describe('what the imports of the builder write is written back', () => {
  it.each([
    [`(${A('s')}).combine('').first() & '!'`, "concat(${s}, '!')"],
    [`((${A('s')}).combine('').first()).length()`, 'string-length(${s})'],
    [`iif((${A('n')} > 5) ~ true, 1, 0)`, 'if(${n} > 5, 1, 0)'],
    [`iif(((${A('n')} > 5) ~ true).not(), 1, 0)`, 'if(not(${n} > 5), 1, 0)'],
  ])('%s', (expression, cell) => expect(written(expression).cell).toBe(cell));

  it('a calculation is not read as a text that may be missing', () => {
    expect(written(`(${A('n')} + 1).combine('').first()`).cell).toBe('');
  });
});

describe('mathematics and days between dates', () => {
  it.each([
    [`${A('n')}.abs()`, "if(${n} = '', '', abs(${n}))"],
    [`${A('n')}.sqrt()`, "if(${n} = '' or ${n} < 0, '', sqrt(${n}))"],
    [`${A('n')}.ln()`, "if(${n} = '' or ${n} <= 0, '', log(${n}))"],
    [`${A('n')}.floor()`, "if(${n} = '', '', if(${n} < int(${n}), int(${n}) - 1, int(${n})))"],
    [`${A('n')} div 7`, "if(${n} = '', '', int(${n} div 7))"],
    [`${dayNumber('today()')} - ${dayNumber(A('d'))}`, "if(${d} = '', '', today() - ${d})"],
  ])('%s', (expression, cell) => expect(written(expression).cell).toBe(cell));

  const typeOf = (name) => ({ type: name === 's' ? 'string' : 'decimal' });
  const read = (xpath) => toFhirPath(parseExpr(xpath), { typeOf });
  it('floor and ceiling are read back as such, and the guard of a root comes off', () => {
    expect(read('if(${n} < int(${n}), int(${n}) - 1, int(${n}))')).toMatch(/\.floor\(\)$/);
    expect(read('if(${n} > int(${n}), int(${n}) + 1, int(${n}))')).toMatch(/\.ceiling\(\)$/);
    expect(read("if(${n} = '' or ${n} < 0, '', sqrt(${n}))")).not.toContain('iif');
  });
  it('the guard of a logarithm stays: FHIRPath has NaN there', () => expect(read("if(${n} <= 0, '', log(${n}))")).toMatch(/^iif\(/));
  it('only the guard the export writes becomes "no value"', () => {
    expect(read("if(string-length(${s}) <= 2, '', ${s})")).toContain(", '',");
    expect(read("if(${s} = '' or string-length(${s}) <= 2, '', concat(${s}, substr(${s}, 2)))")).toContain(', {},');
  });
});

describe('values kept in a set', () => {
  const codes = (kept, fold = "join(', ')") => `%resource.descendants().where(linkId='many').answer.valueCoding.code.${kept}.${fold}`;
  it.each(["join(', ')", 'count()', 'exists()'])('where($this in …) is written as intersect(…) is: %s', (fold) => {
    const { cell, reports } = written(codes("where($this in ('a' | 'z'))", fold), 'string');
    expect(cell).toContain("selected(${many}, 'a')");
    expect(cell).not.toContain("'b'");
    expect(cell).toBe(written(codes("intersect('a' | 'z')", fold), 'string').cell);
    expect(reports).toEqual([]);
  });
  it('another member test is not taken for it', () => {
    expect(written(codes("where('a' in $this)"), 'string').cell).toBe('');
  });
});

describe('formulas of the Expression Builder about the entries of a group', () => {
  const EVERY = '%resource.descendants().where(linkId.exists())';
  it.each([
    [`${EVERY}.where(linkId = 'g').count()`, 'count(${g})'],
    ["%resource.descendants().where(linkId='a').answer.valueInteger.count()", 'count-non-empty(${a})'],
    [`${EVERY}.where(linkId = 's' and answer.exists()).count()`, null],
  ])('%s is exported as with repeat(item)', (expression, cell) => {
    const now = written(expression, 'integer');
    const earlier = written(expression.replace(EVERY, '%resource.repeat(item)').replace('descendants()', 'repeat(item)'), 'integer');
    expect(now).toEqual(earlier);
    if (cell) expect(now).toEqual({ cell, reports: [] });
  });

  const group = q('g2', 'group', { repeats: true, item: [coded('level2', ['1', '2']), q('word', 'text'), q('free', 'open-choice', { answerOption: [{ valueCoding: { code: 'x' } }] }), q('named', 'choice', { answerOption: [{ valueCoding: { display: 'No code' } }] })] });
  const count = (path) => written(`%resource.descendants().where(linkId='${path.replace('.', "').answer.")}.count()`, 'integer', [...inputs, group]).cell;
  it.each([['level2.valueCoding.code', 'level2'], ['level2.valueCoding', 'level2'], ['word.valueString', 'word'], ['a.value', 'a']])('counts the answers by their own value: %s', (path, name) => {
    expect(count(path)).toBe(`count-non-empty(\${${name}})`);
  });
  it.each(['a.valueString', 'word.valueInteger', 'level2.valueCoding.display', 'free.valueCoding.code', 'free.valueString', 'named.valueCoding.code', 'level2.valueString.code'])('does not count %s, which not every answer has', (path) => {
    expect(count(path)).toBe('');
  });
});

describe('formulas about other elements than those of the whole form', () => {
  const sum = (from) => written(`${from}.answer.valueInteger.sum()`, 'integer').cell;
  it('reads the answers of the form', () => {
    for (const items of ["descendants().where(linkId in ('n' | 'm'))", "repeat(item).where(linkId in ('n' | 'm'))", "descendants().where(linkId.exists()).where(linkId in ('n' | 'm'))"]) expect(sum(`%resource.${items}`), items).toContain('${n}');
  });
  it.each([
    "%resource.item.where(linkId='g').descendants().where(linkId in ('n' | 'm'))",
    "%resource.item.where(linkId='g').descendants().where(linkId.exists()).where(linkId in ('n' | 'm'))",
    "%resource.descendants().where(text in ('n' | 'm'))",
    "%resource.descendants().where(answer.exists())",
    "%resource.descendants().where(text.exists()).where(linkId in ('n' | 'm'))",
    "%resource.descendants().where(linkId.empty()).where(linkId in ('n' | 'm'))",
    "%resource.descendants().where(linkId.exists(true)).where(linkId in ('n' | 'm'))",
    "%resource.repeat(answer).where(linkId in ('n' | 'm'))",
  ])('does not take %s for them', (from) => expect(sum(from)).toBe(''));
  it('nor for the entries of a group', () => {
    expect(written("%resource.descendants().where(text.exists()).where(linkId = 'g').count()", 'integer').cell).toBe('');
    expect(written("%resource.item.descendants().where(linkId = 'g').count()", 'integer').cell).toBe('');
  });
});
