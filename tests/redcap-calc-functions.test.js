// REDCap calc functions evaluated against a response: min/max of any number of arguments, roundup/rounddown with digits.
import { describe, it, expect } from 'vitest';
import { transpileCalc } from '../js/fhir/converters/redcap/calc-transpiler.js';
import { parseCSV } from '../js/fhir/converters/redcap/parse-csv.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';
import { fhirModel } from '../js/fhir/fhir-model.js';

const fp = loadFhirpath();
const qr = { resourceType: 'QuestionnaireResponse', item: [
  { linkId: 'a', answer: [{ valueDecimal: 3 }] },
  { linkId: 'b', answer: [{ valueDecimal: 1 }] },
  { linkId: 'c', answer: [{ valueDecimal: 2 }] },
  { linkId: 'x', answer: [{ valueDecimal: 3.14159 }] },
  { linkId: 'p', answer: [{ valueDecimal: 4.35 }] },
] };
const run = (formula) => fp.evaluate(qr, transpileCalc(formula), { resource: qr }, fhirModel())[0];

describe('REDCap calc functions', () => {
  it('min and max take every argument', () => {
    expect(run('min([a], [b], [c])')).toBe(1);
    expect(run('max([a], [b], [c])')).toBe(3);
    expect(run('max([b], [c], [a], 10)')).toBe(10);
  });

  it('an unanswered operand is ignored whatever its position', () => {
    expect(run('min([a], [zz])')).toBe(3);
    expect(run('min([zz], [a])')).toBe(3);
    expect(run('max([a], [b], [zz])')).toBe(3);
  });

  it('stays small for many arguments', () => {
    const args = Array.from({ length: 20 }, (_, i) => `[a] + ${i}`).join(', ');
    const size = n => transpileCalc(`min(${Array.from({ length: n }, (_, i) => `[a] + ${i}`).join(', ')})`).length;
    expect(size(40)).toBeLessThan(size(20) * 2.2); // linear in the argument count, not exponential
    expect(run(`min(${args})`)).toBe(3);
  });

  it('roundup and rounddown honour the number of digits', () => {
    expect(run('roundup([x], 2)')).toBeCloseTo(3.15, 10);
    expect(run('rounddown([x], 2)')).toBeCloseTo(3.14, 10);
    expect(run('rounddown([p], 2)')).toBeCloseTo(4.35, 10); // 4.35 * 100 is 434.99999999999994 in binary
    expect(run('roundup([x], 0)')).toBe(4);
    expect(run('rounddown([x])')).toBe(3);
  });
});

describe('REDCap CSV with multi-line cells', () => {
  it('keeps a line break inside a quoted label in one row', () => {
    const csv = 'Variable / Field Name,Form Name,Section Header,Field Type,Field Label\n"a",f,,text,"line1\nline2"\nb,f,,text,B\n';
    const rows = parseCSV(csv);
    expect(rows.map((r) => r.variable)).toEqual(['a', 'b']);
    expect(rows[0].fieldLabel).toBe('line1\nline2');
  });
});

describe('REDCap CSV quote handling', () => {
  const H = 'Variable / Field Name,Form Name,Section Header,Field Type,Field Label\n';

  it('a stray quote in an unquoted cell does not swallow the following rows', () => {
    const rows = parseCSV(H + 'a,f,,text,5" tall\nb,f,,text,B\nc,f,,text,C\n');
    expect(rows.map((r) => r.variable)).toEqual(['a', 'b', 'c']);
  });

  it('an unterminated opening quote does not swallow the following rows', () => {
    const rows = parseCSV(H + 'a,f,,text,"oops\nb,f,,text,B\nc,f,,text,C\n');
    expect(rows.map((r) => r.variable)).toEqual(['a', 'b', 'c']);
  });

  it('keeps CRLF and escaped quotes inside a multi-line cell', () => {
    const rows = parseCSV(H.replaceAll('\n', '\r\n') + 'a,f,,text,"say ""hi""\r\nbye"\r\nb,f,,text,B\r\n');
    expect(rows.map((r) => r.variable)).toEqual(['a', 'b']);
    expect(rows[0].fieldLabel).toBe('say "hi"\nbye');
  });
});
