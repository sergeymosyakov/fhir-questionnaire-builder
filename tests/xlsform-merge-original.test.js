// An edited workbook with its original: what XLSForm cannot hold comes back, what was edited stays edited.
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { loadFhirpath } from './helpers/fhirpath-node.js';
import { fromFHIR } from '../js/fhir/converters/xlsform/from-fhir.js';
import { toFHIR } from '../js/fhir/converters/xlsform/to-fhir.js';
import { parseXlsform } from '../js/fhir/converters/xlsform/parse.js';
import { withOriginal } from '../js/fhir/converters/xlsform/edited.js';
import { readWorkbook, writeWorkbook, readProperties } from '../js/fhir/converters/xlsform/xlsx.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const fhirpath = loadFhirpath();
const coding = (code, display) => ({ valueCoding: { system: 'http://loinc.org', code, display } });

const original = () => ({
  resourceType: 'Questionnaire', status: 'active', title: 'T',
  contained: [{ resourceType: 'ValueSet', id: 'yn', url: 'urn:yn', status: 'active', compose: { include: [{ system: 'urn:x', concept: [{ code: 'y', display: 'Yes' }] }] } }],
  extension: [{ url: FHIR.launchContext, extension: [{ url: 'name', valueCoding: { code: 'patient' } }] }],
  modifierExtension: [{ url: 'urn:vendor', valueBoolean: true }],
  item: [
    { linkId: 'smoker', type: 'choice', text: 'Do you smoke?', prefix: '1.', code: [{ system: 'urn:c', code: '72166-2' }], answerValueSet: '#yn', definition: 'urn:def#a', required: false },
    { linkId: 'pet', type: 'choice', text: 'Pet', answerOption: [coding('a', 'Cat'), coding('b', 'Dog')],
      extension: [{ url: FHIR.referenceResource, valueCode: 'Patient' }],
      item: [{ linkId: 'name', type: 'string', text: 'Name of the pet', enableWhen: [{ question: 'pet', operator: 'exists', answerBoolean: true }] }] },
    { linkId: 'age', type: 'integer', text: 'Age', required: true, extension: [{ url: 'urn:unknown', valueString: 'x' }] },
  ],
});

/** Saves with the original, lets `edit` change the sheets, loads as the app does. */
function load(edit) {
  const bytes = fromFHIR(original(), { fhirpath, embedOriginal: true });
  const sheets = readWorkbook(bytes);
  const table = (name) => sheets.find((s) => s.name === name).rows;
  const cell = (sheet, row, column, value) => {
    const rows = table(sheet);
    let at = rows[0].indexOf(column);
    if (at < 0) at = rows[0].push(column) - 1;
    rows.find((r) => r[rows[0].indexOf('name')] === row)[at] = value;
  };
  const drop = (sheet, row) => { const rows = table(sheet); rows.splice(rows.findIndex((r) => r[rows[0].indexOf('name')] === row), 1); };
  edit({ cell, drop, table });
  const parsed = parseXlsform(writeWorkbook(sheets, readProperties(bytes)));
  const issues = [];
  const q = withOriginal(parsed, toFHIR(parsed, {}), { fhirpath, issues });
  const items = new Map();
  const walk = (list) => (list || []).forEach((i) => { items.set(i.linkId, i); walk(i.item); });
  walk(q.item);
  return { q, items, issues };
}

const without = (item) => ({ ...item, extension: item.extension?.filter((e) => !e.url.includes('xlsform')) });

describe('XLSForm: an edited file and its original', () => {
  it('gives the original back when no cell of a question or the form was edited', () => {
    const { q, issues } = load(({ table }) => { const s = table('settings'); s[0].push('style'); s[1].push('pages'); });
    expect(q.item).toEqual(original().item);
    expect(q.contained).toEqual(original().contained);
    expect(q.modifierExtension).toEqual(original().modifierExtension);
    expect(q.extension).toEqual(expect.arrayContaining(original().extension));
    expect(issues).toEqual([]);
  });

  it('keeps an edited label and drops what was said with it, and says so', () => {
    const { items, issues } = load(({ cell }) => cell('survey', 'smoker', 'label', 'Smoking now?'));
    const smoker = items.get('smoker');
    expect(smoker.text).toBe('Smoking now?');
    expect(smoker.prefix).toBeUndefined();
    expect(smoker.code).toEqual(original().item[0].code);
    expect(smoker.definition).toBe('urn:def#a');
    expect(smoker.answerValueSet).toBe('#yn');
    expect(smoker.answerOption).toBeUndefined();
    expect(issues.map((i) => i.message)).toEqual(['"smoker" was edited, so this was not restored from the original: prefix.']);
    expect(without(items.get('age'))).toEqual(without(original().item[2]));
  });

  it('takes the choices of the file once a list was edited', () => {
    const { items } = load(({ table }) => table('choices').find((r) => r.includes('Dog'))[table('choices')[0].indexOf('label')] = 'Hound');
    expect(items.get('pet').answerOption.map((o) => o.valueCoding.display)).toEqual(['Cat', 'Hound']);
    expect(items.get('smoker').answerValueSet).toBe('#yn');
  });

  it('does not bring back a removed condition, required or question', () => {
    const { items } = load(({ cell, drop }) => { cell('survey', 'name', 'relevant', ''); cell('survey', 'age', 'required', ''); drop('survey', 'smoker'); });
    expect(items.get('name').enableWhen).toBeUndefined();
    expect(items.get('age').required).toBeUndefined();
    expect(items.has('smoker')).toBe(false);
  });

  it('keeps an unknown field only with an untouched row, a type-bound one while the type stays', () => {
    const relabelled = load(({ cell }) => { cell('survey', 'age', 'label', 'Your age'); cell('survey', 'pet', 'label', 'A pet'); });
    expect(relabelled.items.get('age').extension?.some((e) => e.url === 'urn:unknown')).toBeFalsy();
    expect(relabelled.items.get('pet').extension).toEqual(expect.arrayContaining(original().item[1].extension));
    const retyped = load(({ cell }) => cell('survey', 'pet', 'type', 'text'));
    expect(retyped.items.get('pet').type).toBe('string');
    expect(retyped.items.get('pet').extension?.some((e) => e.url === FHIR.referenceResource)).toBeFalsy();
    expect(retyped.items.get('pet').answerOption).toBeUndefined();
  });

  it('puts a question nested under a question back, whether or not its parent was edited', () => {
    const { items } = load(({ cell }) => cell('survey', 'pet', 'label', 'A pet'));
    expect(items.get('pet').item.map((i) => i.linkId)).toEqual(['name']);
  });
});
