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
function load(edit, source = original) {
  const bytes = fromFHIR(source(), { fhirpath, embedOriginal: true });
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
  const read = []; // what the conversion itself says
  const q = withOriginal(parsed, toFHIR(parsed, { issues: read }), { fhirpath, issues });
  const items = new Map();
  const walk = (list) => (list || []).forEach((i) => { items.set(i.linkId, i); walk(i.item); });
  walk(q.item);
  return { q, items, issues, read };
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

const help = (linkId, text) => ({ linkId, type: 'display', text, extension: [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: 'http://hl7.org/fhir/questionnaire-item-control', code: 'help' }] } }] });
const variable = (name, expression) => ({ url: FHIR.variable, valueExpression: { name, language: 'text/fhirpath', expression } });
const second = () => ({
  resourceType: 'Questionnaire', status: 'active', title: 'T', _title: { extension: [{ url: 'urn:vendor:translation', valueString: 't' }] },
  extension: [{ url: 'urn:vendor:flag', valueBoolean: true }, variable('a', '1'), variable('b', '2')],
  item: [
    { linkId: 'site', type: 'url', text: 'Site' },
    { linkId: 'note', type: 'string', text: 'Note', initial: [{ valueString: 'n/a' }] },
    { linkId: 'fur', type: 'choice', text: 'Fur', answerOption: [{ ...coding('s', 'Short'), initialSelected: true }, coding('l', 'Long')] },
    { linkId: 'owner', type: 'string', text: 'Owner', item: [help('owner-help', 'Who feeds it'), help('vet', 'The vet')] },
    { linkId: 'kind', type: 'string', text: 'Kind', item: [{ linkId: 'breed', type: 'string', text: 'Breed' }] },
  ],
});

const typed = () => ({
  resourceType: 'Questionnaire', status: 'active', title: 'T',
  item: [
    { linkId: 'site', type: 'url', text: 'Site' },
    { linkId: 'who', type: 'reference', text: 'Who', extension: [{ url: FHIR.referenceResource, valueCode: 'Patient' }] },
    { linkId: 'weight', type: 'quantity', text: 'Weight', initial: [{ valueQuantity: { value: 70, unit: 'kg' } }], extension: [{ url: FHIR.minValue, valueQuantity: { value: 1, unit: 'kg' } }] },
  ],
});

describe('XLSForm: what an edit of the file takes along', () => {
  const loadSecond = (edit, source = second) => load(edit, source);
  const variables = (q) => q.extension.filter((e) => e.url === FHIR.variable).map((e) => e.valueExpression.name);

  it('does not bring back a default that was cleared, typed or chosen', () => {
    const { items } = loadSecond(({ cell }) => { cell('survey', 'note', 'default', ''); cell('survey', 'fur', 'default', ''); });
    expect(items.get('note').initial).toBeUndefined();
    expect(items.get('fur').initial).toBeUndefined();
    expect(items.get('fur').answerOption.some((o) => o.initialSelected)).toBe(false);
  });

  it('keeps a url a url with a new default', () => {
    const { items } = loadSecond(({ cell }) => cell('survey', 'site', 'default', 'x.org'));
    expect(items.get('site').type).toBe('url');
    expect(items.get('site').initial).toEqual([{ valueUri: 'x.org' }]);
  });

  it('keeps a url when the new default is no url, which is not applied', () => {
    const { items } = loadSecond(({ cell }) => cell('survey', 'site', 'default', 'see the intranet'));
    expect([items.get('site').type, items.get('site').initial]).toEqual(['url', undefined]);
  });

  it('keeps the type of a url, reference or quantity that became read-only, and its default', () => {
    const { items } = loadSecond(({ cell }) => { for (const id of ['site', 'who', 'weight']) cell('survey', id, 'read_only', 'yes'); }, typed);
    expect([...items.values()].map((i) => [i.type, i.readOnly])).toEqual([['url', true], ['reference', true], ['quantity', true]]);
    expect(items.get('who').extension).toEqual(expect.arrayContaining(typed().item[1].extension));
    expect(items.get('weight').initial).toEqual(typed().item[2].initial);
  });

  it('keeps the type of the row when the new default is not of it, and says that the default is not applied', () => {
    const { items, read } = loadSecond(({ cell }) => { cell('survey', 'who', 'default', 'Bob'); cell('survey', 'weight', 'default', 'heavy'); }, typed);
    expect(['who', 'weight'].map((id) => [items.get(id).type, items.get(id).initial])).toEqual([['reference', undefined], ['quantity', undefined]]);
    expect(items.get('who').extension.some((e) => e.url === FHIR.referenceResource)).toBe(true);
    for (const id of ['who', 'weight']) expect(read.filter((i) => i.nodeId === id && /is kept but not applied/.test(i.message))).toHaveLength(1);
  });

  it('keeps a urn: extension of the form an extension, and the variables in their order', () => {
    const { q, issues } = loadSecond(({ table }) => { const s = table('settings'); s[1][s[0].indexOf('form_title')] = 'Other'; });
    expect(q.extension).toEqual(expect.arrayContaining([second().extension[0]]));
    expect(Object.keys(q).filter((k) => k.includes(':'))).toEqual([]);
    expect(variables(q)).toEqual(['a', 'b']);
    expect(q.title).toBe('Other');
    expect(issues.map((i) => i.message)).toContain('The form was edited, so this was not restored from the original: _title.');
  });

  it('keeps what was under a question there when a row is added between them', () => {
    const { q, items } = loadSecond(({ table }) => {
      const s = table('survey');
      const at = s.findIndex((r) => r[s[0].indexOf('name')] === 'kind');
      s.splice(at + 1, 0, s[0].map((c) => ({ type: 'text', name: 'added', label: 'Added' })[c] ?? ''));
    });
    expect(items.get('kind').item.map((i) => i.linkId)).toEqual(['breed']);
    expect(q.item.map((i) => i.linkId)).toContain('added');
  });

  it('says which questions were not found by name, and that a second help text stays the file\'s', () => {
    const { issues } = loadSecond(({ cell }) => { cell('survey', 'owner', 'hint', 'Someone else'); cell('survey', 'note', 'name', 'remark'); });
    const messages = issues.map((i) => i.message);
    expect(messages).toContain('Not found in the file by name (renamed or removed), so nothing of the original was restored for: note.');
    expect(messages.find((m) => m.startsWith('"owner"'))).toContain('help text');
  });
});
