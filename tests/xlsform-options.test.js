// @vitest-environment jsdom
// Exclusive options, computed choice lists and presentation settings reach XLSForm and come back.
import { describe, it, expect } from 'vitest';
import { toSheets, fromFHIR } from '../js/fhir/converters/xlsform/from-fhir.js';
import { toFHIR } from '../js/fhir/converters/xlsform/to-fhir.js';
import { parseXlsform } from '../js/fhir/converters/xlsform/parse.js';
import { rowsToObjects } from '../js/fhir/converters/xlsform/xlsx.js';
import { FHIR } from '../js/fhir/urls/fhir.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fp = loadFhirpath();
const form = (...item) => ({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'n', text: 'N', type: 'integer' }, ...item] });
const row = (q, name) => rowsToObjects(toSheets(q, { fhirpath: fp }).survey).rows.find((r) => r.name === name);
const back = (q) => toFHIR(parseXlsform(fromFHIR(q, { fhirpath: fp }))).item[1];
const own = (item) => (item.extension || []).filter((e) => !e.url.includes('xlsform'));
const coding = (code, extension) => ({ valueCoding: { code, display: code.toUpperCase() }, ...(extension ? { extension } : {}) });
const control = (code) => ({ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code }] } });

it('an exclusive option is a constraint of the select_multiple, and comes back on the option', () => {
  const q = form({ linkId: 'a', text: 'A', type: 'choice', repeats: true, answerOption: [coding('x'), coding('none', [{ url: FHIR.optionExclusive, valueBoolean: true }])] });
  expect(row(q, 'a').constraint).toBe("not(selected(., 'none') and count-selected(.) > 1)");
  expect(back(q).answerOption).toEqual(q.item[1].answerOption);
  expect(own(back(q))).toEqual([]);
});

it('an option prefix is shown in the label and taken out again', () => {
  const q = form({ linkId: 'a', text: 'A', type: 'choice', answerOption: [coding('x', [{ url: FHIR.optionPrefix, valueString: 'a)' }])] });
  const sheets = toSheets(q, { fhirpath: fp });
  expect(sheets.choices[1].join('|')).toContain('a)\u00a0X');
  expect(back(q).answerOption).toEqual(q.item[1].answerOption);
});

describe('an answerExpression over literals', () => {
  const expression = "iif(%resource.repeat(item).where(linkId='n').answer.valueInteger > 3, 'high' | 'mid', 'low')";
  const q = form({ linkId: 'a', text: 'A', type: 'choice', extension: [{ url: FHIR.answerExpression, valueExpression: { language: 'text/fhirpath', expression } }] });

  it('offers every literal and filters by the conditions', () => {
    const made = row(q, 'a');
    expect(made.type).toMatch(/^select_one /);
    expect(made.choice_filter).toBe("(name = 'high' and (${n} > 3)) or (name = 'mid' and (${n} > 3)) or (name = 'low' and not(${n} > 3))");
  });
  it('comes back as the expression', () => {
    const item = back(q);
    expect(item.answerOption).toBeUndefined();
    expect(own(item)).toEqual(q.item[1].extension);
  });
});

it.each([
  ['a horizontal list', { url: FHIR.choiceOrientation, valueCode: 'horizontal' }, 'columns-pack'],
  ['columns', { url: FHIR.columnCount, valueInteger: 3 }, 'columns-3'],
  ['an autocomplete', control('autocomplete'), 'minimal'],
])('%s is an appearance and the setting comes back', (_, extension, appearance) => {
  const q = form({ linkId: 'a', text: 'A', type: 'choice', answerOption: [coding('x')], extension: [extension] });
  expect(row(q, 'a').appearance).toBe(appearance);
  expect(own(back(q))).toEqual([extension]);
});

it('a unit is the hint, and no help appears on import', () => {
  const unit = { url: FHIR.unit, valueCoding: { code: 'kg', display: 'kg' } };
  const q = form({ linkId: 'a', text: 'A', type: 'decimal', extension: [unit] });
  expect(row(q, 'a').hint).toBe('kg');
  expect(own(back(q))).toEqual([unit]);
  expect(back(q).item).toBeUndefined();
});
