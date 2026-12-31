import { describe, it, expect } from 'vitest';
import { parseExpr } from '../js/fhir/converters/formula/parse-xpath.js';
import { toEnableWhen } from '../js/fhir/converters/xlsform/expr.js';
import { toFhirPath } from '../js/fhir/converters/formula/to-fhirpath.js';

const types = { age: { type: 'integer' }, sex: { type: 'choice' }, name: { type: 'string' }, flag: { type: 'boolean' }, sym: { type: 'choice', repeats: true }, dob: { type: 'date' }, w: { type: 'decimal' } };
const ctx = { typeOf: (n) => types[n], self: 'age' };
const ew = (s) => toEnableWhen(parseExpr(s), ctx);

describe('XLSForm parseExpr', () => {
  it('parses references, strings, numbers, calls and precedence', () => {
    expect(parseExpr("${a} + ${b} * 2")).toMatchObject({ k: 'bin', op: '+', r: { k: 'bin', op: '*' } });
    expect(parseExpr("selected(${a}, 'x')")).toMatchObject({ k: 'call', name: 'selected' });
    expect(parseExpr("'it''s'")).toEqual({ k: 'str', v: "it's" });
  });
  it('returns null for text it cannot read', () => {
    expect(parseExpr('')).toBeNull();
    expect(parseExpr('${a} =')).toBeNull();
    expect(parseExpr('${a} ?? 1')).toBeNull();
    expect(parseExpr('(${a}')).toBeNull();
  });
});

describe('XLSForm → enableWhen', () => {
  it('numeric and string comparisons use the answer type of the question', () => {
    expect(ew('${age} >= 18').enableWhen).toEqual([{ question: 'age', operator: '>=', answerInteger: 18 }]);
    expect(ew("${name} = 'Ann'").enableWhen).toEqual([{ question: 'name', operator: '=', answerString: 'Ann' }]);
    expect(ew('18 <= ${age}').enableWhen[0]).toMatchObject({ operator: '>=', answerInteger: 18 });
  });
  it('select answers become codings; selected() and not() work', () => {
    expect(ew("${sex} = 'f'").enableWhen[0]).toEqual({ question: 'sex', operator: '=', answerCoding: { code: 'f' } });
    expect(ew("selected(${sym}, 'cough')").enableWhen[0]).toMatchObject({ question: 'sym', operator: '=', answerCoding: { code: 'cough' } });
    expect(ew("not(selected(${sym}, 'cough'))")).toBeNull(); // several answers: "not any other" would read differently, FHIRPath holds it
  });
  it("!= '' and = '' mean answered / not answered", () => {
    expect(ew("${name} != ''").enableWhen[0]).toEqual({ question: 'name', operator: 'exists', answerBoolean: true });
    expect(ew("${name} = ''").enableWhen[0]).toEqual({ question: 'name', operator: 'exists', answerBoolean: false });
  });
  it('all-and and all-or lists set the behaviour; mixing them gives up', () => {
    expect(ew('${age} > 1 and ${age} < 9').enableBehavior).toBe('all');
    expect(ew('${age} < 1 or ${age} > 9').enableBehavior).toBe('any');
    expect(ew('${age} < 1 or ${age} > 3 and ${age} < 9')).toBeNull();
  });
  it('gives up on unknown questions, arithmetic and functions it cannot map', () => {
    expect(ew('${nope} = 1')).toBeNull();
    expect(ew('${age} + 1 > 3')).toBeNull();
    expect(ew('string-length(${name}) > 3')).toBeNull();
  });
});

describe('XLSForm → FHIRPath', () => {
  const fp = (s) => toFhirPath(parseExpr(s), ctx);
  it('arithmetic over numeric answers', () => {
    expect(fp('${age} * 2')).toContain("(%resource.repeat(item).where(linkId='age')");
    expect(fp('${age} div 2')).toContain(' / 2)');
  });
  it('functions', () => {
    expect(fp('round(${w} * 2, 1)')).toContain('.round(1)');
    expect(fp("if(${age} > 18, 'adult', 'minor')")).toMatch(/^iif\(/);
    expect(fp('today()')).toBe('today()');
    expect(fp("regex(${name}, '^a')")).toContain(".matches('^a$')"); // the whole text, as ODK reads a pattern
  });
  it('. is the question itself', () => {
    expect(fp('. > 0')).toContain("linkId='age'");
  });
  it('gives up on what it cannot map', () => {
    expect(fp('${nope} + 1')).toBeNull();
    expect(fp('decimal-date-time(${dob})')).toBeNull();
  });
});
