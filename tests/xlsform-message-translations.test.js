// @vitest-environment jsdom
// constraint_message::<language> and required_message::<language> are translations of the rule's message, and come back from them.
import { describe, it, expect } from 'vitest';
import { writeWorkbook } from '../js/fhir/converters/xlsform/xlsx.js';
import { parseXlsform, toFHIR } from '../js/fhir/converters/xlsform/index.js';
import { toSheets } from '../js/fhir/converters/xlsform/from-fhir.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const HEAD = ['type', 'name', 'label', 'required', 'required_message', 'required_message::French (fr)', 'constraint', 'constraint_message', 'constraint_message::French (fr)'];
const book = (rows) => parseXlsform(writeWorkbook([{ name: 'survey', rows: [HEAD, ...rows] }, { name: 'choices', rows: [['list_name', 'name', 'label']] }, { name: 'settings', rows: [['form_title'], ['T']] }]));
const conv = (rows) => { const issues = []; return { q: toFHIR(book(rows), { issues }), issues }; };
const find = (items, id) => items.find((i) => i.linkId === id);
const rules = (item) => item.extension.filter((e) => e.url === FHIR.constraint);
const human = (rule) => rule.extension.find((x) => x.url === 'human');
const trOf = (h) => Object.fromEntries((h._valueString?.extension || []).map((e) => [e.extension[0].valueCode, e.extension[1].valueString]));
const objs = (rows) => rows.slice(1).map((r) => Object.fromEntries(rows[0].map((h, i) => [h, r[i]])));
const back = (q, issues = []) => objs(toSheets(q, { issues }).survey);
const ROWS = [
  ['integer', 'age', 'Age', '', '', '', '. < 120', 'Too old', 'Trop âgé'],
  ['integer', 'n', 'N', '${age} > 5', 'Answer this', 'Répondez', '', '', ''],
  ['text', 'plain', 'Plain', 'yes', 'Required!', 'Obligatoire !', '', '', ''],
];

describe('import', () => {
  it('the French message of a constraint is a translation of its message', () => {
    const { q } = conv(ROWS);
    const r = rules(find(q.item, 'age'))[0];
    expect(human(r).valueString).toBe('Too old');
    expect(trOf(human(r))).toEqual({ fr: 'Trop âgé' });
  });
  it('so is the message of a conditional required', () => {
    const { q } = conv(ROWS);
    expect(trOf(human(rules(find(q.item, 'n'))[0]))).toEqual({ fr: 'Répondez' });
  });
  it('a plain required has no rule to hold a message: its translation stays a kept column', () => {
    const { q } = conv(ROWS);
    expect(find(q.item, 'plain').extension.some((e) => e.url === FHIR.constraint)).toBe(false);
    expect(back(q).find((r) => r.name === 'plain')['required_message::French (fr)']).toBe('Obligatoire !');
  });
});

describe('export', () => {
  it('an unedited form comes back as it was', () => {
    const { q } = conv(ROWS);
    const out = back(q);
    expect(out.find((r) => r.name === 'age')).toMatchObject({ constraint: '. < 120', constraint_message: 'Too old', 'constraint_message::French (fr)': 'Trop âgé' });
    expect(out.find((r) => r.name === 'n')).toMatchObject({ required: '${age} > 5', required_message: 'Answer this', 'required_message::French (fr)': 'Répondez' });
  });
  it('a translation edited in the builder is written', () => {
    const { q } = conv(ROWS);
    human(rules(find(q.item, 'age'))[0])._valueString.extension[0].extension[1].valueString = 'Âge dépassé';
    expect(back(q).find((r) => r.name === 'age')['constraint_message::French (fr)']).toBe('Âge dépassé');
  });
  it('a translation removed in the builder is no longer a column', () => {
    const { q } = conv(ROWS);
    delete human(rules(find(q.item, 'age'))[0])._valueString;
    expect(back(q).find((r) => r.name === 'age')['constraint_message::French (fr)']).toBeUndefined();
  });
  it('a language added in the builder is a new column named by its code', () => {
    const { q } = conv(ROWS);
    human(rules(find(q.item, 'age'))[0])._valueString.extension.push({ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'de' }, { url: 'content', valueString: 'Zu alt' }] });
    expect(back(q).find((r) => r.name === 'age')['constraint_message::de']).toBe('Zu alt');
  });
  it('a message translation of a question with no condition is not written as a column of the rule it does not have', () => {
    const { q } = conv([['text', 'a', 'A', '', '', '', '', 'Orphan', 'Orpheline']]);
    expect(find(q.item, 'a').extension?.some((e) => e.url === FHIR.constraint)).toBeFalsy();
    expect(back(q).find((r) => r.name === 'a')['constraint_message::French (fr)']).toBe('Orpheline'); // kept as it was
  });
});
