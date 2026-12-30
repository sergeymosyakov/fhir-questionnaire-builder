// Calculations XLSForm has no operator for: sums over aggregate(), weights of one choice, date + days, upper / lower.
import { describe, it, expect } from 'vitest';
import { loadFhirpath } from './helpers/fhirpath-node.js';
import { toSheets } from '../js/fhir/converters/xlsform/from-fhir.js';
import { toFhirPath, parseExpr } from '../js/fhir/converters/xlsform/expr.js';
import { LOWER, UPPER } from '../js/fhir/converters/xlsform/case-map.js';

const fp = loadFhirpath();
const SDC = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-';
const A = (id) => `%resource.repeat(item).where(linkId='${id}').answer.value`;
const q = (linkId, type, more = {}) => ({ linkId, type, text: linkId, ...more });
const calc = (linkId, type, expression) => q(linkId, type, { readOnly: true, extension: [{ url: `${SDC}calculatedExpression`, valueExpression: { language: 'text/fhirpath', expression } }] });
const scored = (linkId, more = {}) => q(linkId, 'choice', { ...more, answerOption: [['a', 1], ['b', 5]].map(([code, w]) => ({ valueCoding: { code }, extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/itemWeight', valueDecimal: w }] })) });
const inputs = [q('d', 'date'), q('t', 'dateTime'), q('s', 'string'), q('n', 'integer'), q('m', 'integer'), scored('x'), scored('y'), scored('many', { repeats: true }),
  q('g', 'group', { repeats: true, item: [q('a', 'integer')] })];

/** The calculation cell of `expression` and what the export reports. */
function written(expression, type = 'decimal', items = inputs) {
  const issues = [];
  const { survey } = toSheets({ resourceType: 'Questionnaire', status: 'draft', item: [...items, calc('c', type, expression)] }, { issues, fhirpath: fp });
  const [head, ...rows] = survey;
  return { cell: rows.find((r) => r[head.indexOf('name')] === 'c')[head.indexOf('calculation')] || '', reports: issues.map((i) => i.message) };
}

describe('aggregate() as a sum', () => {
  const sum = '.aggregate($this + $total, 0)';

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

  it.each([
    ['another start', `${A('n')}.aggregate($this + $total, 1)`],
    ['another operation', `${A('n')}.aggregate($this * $total, 0)`],
    ['no start', `${A('n')}.aggregate($this + $total)`],
    ['text answers', `${A('s')}${sum}`],
  ])('writes nothing for %s', (_, expression) => {
    expect(written(expression).cell).toBe('');
  });
});

describe('weights of a single choice', () => {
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

describe('a date plus days', () => {
  it.each([
    ['days', `${A('d')} + 10 days`, "if(${d} = '', '', date(${d} + 10))"],
    ['weeks', `${A('d')} + 2 weeks`, "if(${d} = '', '', date(${d} + 14))"],
    ['one day back', `${A('d')} - 1 day`, "if(${d} = '', '', date(${d} - 1))"],
    ['today', 'today() + 1 day', 'date(today() + 1)'],
  ])('writes %s', (_, expression, cell) => {
    expect(written(expression, 'date').cell).toBe(cell);
  });

  it('writes nothing for a date-time, which date() would cut to its day', () => {
    expect(written(`${A('t')} + 10 days`, 'dateTime').cell).toBe('');
  });
});

describe('upper() and lower()', () => {
  it('writes translate() and says what it leaves alone', () => {
    const { cell, reports } = written(`${A('s')}.upper()`, 'string');
    expect(cell).toBe(`if(\${s} = '', '', translate(\${s}, '${LOWER}', '${UPPER}'))`);
    expect(reports.filter((m) => m.includes('translate()'))).toHaveLength(1);
    expect(written(`${A('s')}.lower()`, 'string').cell).toContain(`'${UPPER}', '${LOWER}'`);
  });

  it('says nothing about letters when no translate() is written', () => {
    expect(written(`${A('s')}.length()`, 'integer').reports.filter((m) => m.includes('translate()'))).toHaveLength(0);
  });

  it('maps every letter to exactly one other letter', () => {
    expect(LOWER.length).toBe(UPPER.length);
    expect(LOWER.toUpperCase()).toBe(UPPER);
    expect(UPPER.toLowerCase()).toBe(LOWER);
  });

  it('writes nothing for a number', () => {
    expect(written(`${A('n')}.upper()`, 'string').cell).toBe('');
  });
});

describe('the same XPath read from a workbook', () => {
  const typeOf = (name) => ({ d: { type: 'date' }, t: { type: 'dateTime' }, s: { type: 'string' } })[name];
  const read = (cell) => toFhirPath(parseExpr(cell), { typeOf });

  it('reads date(date + days) as a date', () => {
    expect(read('date(${d} + 10)')).toBe(`(${A('d')}.first().toDate() + 10 days)`.replace(A('d') + '.first().toDate()', "%resource.repeat(item).where(linkId='d').answer.first().valueDate.toDate()"));
  });

  it('keeps date() of a date-time unconverted', () => {
    expect(read('date(${t} + 10)')).toBeNull();
  });

  it('reads translate() over the two alphabets as a change of case, and nothing else', () => {
    expect(read(`translate(\${s}, '${LOWER}', '${UPPER}')`)).toMatch(/\.upper\(\)$/);
    expect(read(`translate(\${s}, '${UPPER}', '${LOWER}')`)).toMatch(/\.lower\(\)$/);
    expect(read("translate(${s}, 'abc', 'xyz')")).toBeNull();
  });
});
