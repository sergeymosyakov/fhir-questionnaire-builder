// A formula keeps FHIRPath's "nothing" for a missing answer, and is refused where one formula cannot mean the same.
import { describe, it, expect } from 'vitest';
import { loadFhirpath } from './helpers/fhirpath-node.js';
import { formulaFromFhirPath } from '../js/fhir/converters/xlsform/formula.js';

const fp = loadFhirpath();
const QUESTIONS = {
  a: { type: 'integer' }, b: { type: 'integer' }, d: { type: 'decimal' }, s: { type: 'string' }, t: { type: 'string' }, flag: { type: 'boolean' }, day: { type: 'date' },
  c: { type: 'choice', options: [{ code: 'x', weight: 1 }, { code: 'y', weight: 2 }] },
};
const ctx = (more = {}, types = {}) => ({
  questions: () => Object.entries(QUESTIONS).map(([linkId, q]) => ({ linkId, type: q.type, repeats: false, options: q.options ?? [] })),
  typeOf: (id) => (QUESTIONS[id] || types[id] ? { type: QUESTIONS[id]?.type, parents: [], ...types[id] } : undefined),
  variables: new Map(),
  ...more,
});
const A = (id, v = 'value') => `%resource.item.where(linkId='${id}').answer.${v}`;
const a = A('a');
const b = A('b');
const count = (test) => `%resource.repeat(item).where(answer.where(${test}).exists()).count()`;
const made = (expression, more, types) => formulaFromFhirPath(expression, fp, ctx(more, types));
const shown = (expression) => made(expression, { condition: true });

describe('XLSForm formula and a missing answer', () => {
  it.each([
    [`${a} > 1`, '${a} > 1'],
    [`${a} != 1`, "${a} != '' and ${a} != 1"],
    [`${a} = ${b}`, "${a} != '' and ${b} != '' and ${a} = ${b}"],
    [`(${a} > 1).not()`, "${a} != '' and not(${a} > 1)"],
    [`(${a} > 1 or ${b} > 1).not()`, "${a} != '' and not(${a} > 1) and (${b} != '' and not(${b} > 1))"],
    [`${A('s')}.length() < 3`, "${s} != '' and string-length(${s}) < 3"],
    [`${A('s')}.startsWith('a').not()`, "${s} != '' and not(starts-with(${s}, 'a'))"],
  ])('condition %s', (expression, text) => expect(shown(expression)).toBe(text));

  it.each([
    [`${a} > 1 or ${b} > 1`, "if(${a} > 1 or ${b} > 1, 'yes', if(${a} != '' and not(${a} > 1) and (${b} != '' and not(${b} > 1)), 'no', ''))"],
    [`${a}.exists() or ${b}.exists()`, "if(${a} != '' or ${b} != '', 'yes', 'no')"],
    [`iif(${a} > 1, 'yes', 'no')`, "if(${a} > 1, 'yes', 'no')"],
    [`${A('s')} + ${A('t')}`, "if(${s} = '' or ${t} = '', '', concat(${s}, ${t}))"],
    [`${A('s')}.length()`, "if(${s} = '', '', string-length(${s}))"],
    // a condition read as a value, and a choice between values: empty where FHIRPath is
    [`(${a} > 1).exists()`, "if(${a} != '', 'yes', 'no')"],
    [`(${a} > 1).not().exists()`, "if(${a} != '', 'yes', 'no')"],
    [`(${a} > 1) = true`, "if(${a} = '', '', if(${a} > 1 = true(), 'yes', 'no'))"],
    [`(${a} > 1) != false`, "if(${a} = '', '', if(${a} > 1 != false(), 'yes', 'no'))"],
    [`(${a} + ${b}).empty()`, "if(not(${a} != '' and ${b} != ''), 'yes', 'no')"],
    [`${A('flag')} != true`, "if(${flag} = '', '', if(${flag} != 'yes', 'yes', 'no'))"],
  ])('value %s', (expression, text) => expect(made(expression)).toBe(text));

  it('writes a boolean choice between tests as yes and no', () => {
    const result = {};
    expect(made(`iif(${a} > 1, ${b} = 0, false)`, { result })).toContain("'yes'");
    expect(result.boolean).toBe(true);
  });

  it('does not count the question that is computed', () => {
    expect(made(count('valueInteger > 1'), { own: 'b' })).toBe("if(${a} != '' and ${a} > 1, 1, 0)");
    expect(made(`${a} + 1`, { own: 'a' })).toBeNull();
    expect(made(`${a}.exists()`, { own: 'a' })).toBeNull();
    expect(made('%resource.repeat(item).answer.value.weight().sum()', { own: 'c' })).not.toContain('${c}');
  });

  it('refuses a fold over the entries of a repeat; asks whether any has an answer', () => {
    const inside = { a: { inRepeat: true, chain: ['g'] } };
    expect(made(count('valueInteger > 1'), {}, inside)).toBeNull();
    expect(made(`${a}.exists()`, { repeatChain: [] }, inside)).toBe("if(count-non-empty(${a}) > 0, 'yes', 'no')");
    expect(made(`${a}.exists()`, { repeatChain: ['g'] }, inside)).toBe("if(${a} != '', 'yes', 'no')");
  });

  it.each([
    [count("valueString = 'x'"), "if(${s} != '' and ${s} = 'x', 1, 0) + if(${t} != '' and ${t} = 'x', 1, 0)"],
    [count('valueBoolean = true'), "if(${flag} != '' and ${flag} = 'yes', 1, 0)"],
    [count('valueInteger != 2'), "if(${a} != '' and ${a} != 2, 1, 0) + if(${b} != '' and ${b} != 2, 1, 0)"],
    [count("valueCoding.code = 'y'"), "if(${c} = 'y', 1, 0)"],
  ])('counts only the answers a test can hold for: %s', (expression, text) => expect(made(expression)).toBe(text));

  it.each([
    count("value.display = 'X'"),
    `%resource.repeat(item).where(linkId='s').answer.value.exclude('a').count()`,
    `%resource.repeat(item).where(linkId='s').answer.value.code`,
    `${A('day')} + 1 year + 1 month`,
  ])('is not written: %s', (expression) => expect(made(expression)).toBeNull());

  it.each([`${A('d')}.toInteger()`, `(${a} / 2).toInteger()`, `${a}.power(-1).toInteger()`])('writes %s only for a whole value', (expression) => {
    expect(made(expression)).toContain('if(int(');
  });

  it('writes a whole number as before, and no cell a spreadsheet cannot hold', () => {
    expect(made(`${a}.toInteger()`)).toBe("if(${a} = '', '', int(${a}))");
    expect(made(Array.from({ length: 2500 }, () => a).join(' + '))).toBeNull();
  });
});

describe('XLSForm formula of a code', () => {
  it.each(['choice', 'open-choice', 'coding'])('is read from a %s answer', (type) => {
    expect(made(`%resource.item.where(linkId='u').answer.valueCoding.code = 'kg'`, {}, { u: { type } })).toContain("${u} = 'kg'");
  });
});
