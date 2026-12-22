// @vitest-environment jsdom
// XLSForm translation columns (label::French (fr), hint::..., choices label::...) are FHIR translations, and come back from them.
import { describe, it, expect } from 'vitest';
import { writeWorkbook } from '../js/fhir/converters/xlsform/xlsx.js';
import { parseXlsform, toFHIR } from '../js/fhir/converters/xlsform/index.js';
import { toSheets } from '../js/fhir/converters/xlsform/from-fhir.js';
import { langCode, langColumn } from '../js/fhir/converters/xlsform/lang.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const SURVEY = ['type', 'name', 'label', 'label::French (fr)', 'label::Klingon', 'hint', 'hint::French (fr)'];
const CHOICES = ['list_name', 'name', 'label', 'label::French (fr)'];
const sheets = (survey, choices, settings = [['form_title', 'default_language'], ['T', 'English (en)']]) => parseXlsform(writeWorkbook([
  { name: 'survey', rows: [SURVEY, ...survey] }, { name: 'choices', rows: [CHOICES, ...choices] }, { name: 'settings', rows: settings },
]));
const FORM = () => {
  const issues = [];
  const q = toFHIR(sheets(
    [['text', 'name', 'Your name', 'Votre nom', 'nuqneH', 'As on your ID', "Comme sur votre pièce d'identité"], ['begin group', 'g', 'Group', 'Groupe'], ['select_one yn', 'ok', 'Fine?', 'Ça va ?'], ['end group']],
    [['yn', 'y', 'Yes', 'Oui'], ['yn', 'n', 'No', 'Non']],
  ), { issues });
  return { q, issues };
};
const find = (items, id) => { for (const i of items) { if (i.linkId === id) return i; const f = i.item && find(i.item, id); if (f) return f; } };
const tr = (ext) => Object.fromEntries((ext || []).filter((e) => e.url === FHIR.translation).map((e) => [e.extension.find((x) => x.url === 'lang').valueCode, e.extension.find((x) => x.url === 'content').valueString]));
const objs = (rows) => ({ header: rows[0], rows: rows.slice(1).map((r) => Object.fromEntries(rows[0].map((h, i) => [h, r[i]]))) }); // headers as written
const back = (q, issues = []) => objs(toSheets(q, { issues }).survey);
const backChoices = (q) => objs(toSheets(q, {}).choices);

describe('language codes', () => {
  it.each([['French (fr)', 'fr'], ['fr', 'fr'], ['pt-BR', 'pt-BR'], ['English', 'en'], ['Français (fr-CA)', 'fr-CA'], ['Klingon', null], ['', null]])('%s', (name, code) => {
    expect(langCode(name)).toBe(code);
  });
  it('splits a column into its base, language name and code', () => {
    expect(langColumn('label::French (fr)')).toEqual({ base: 'label', suffix: 'French (fr)', code: 'fr' });
    expect(langColumn('label')).toBeNull();
  });
});

describe('import: other languages are translations', () => {
  const { q, issues } = FORM();
  it('a question, a group and a note carry the label in each language', () => {
    expect(tr(find(q.item, 'name')._text?.extension)).toEqual({ fr: 'Votre nom' });
    expect(tr(find(q.item, 'g')._text?.extension)).toEqual({ fr: 'Groupe' });
    expect(tr(find(q.item, 'ok')._text?.extension)).toEqual({ fr: 'Ça va ?' });
  });
  it('the hint is translated on its help text', () => {
    expect(tr(find(q.item, 'name-help')._text?.extension)).toEqual({ fr: "Comme sur votre pièce d'identité" });
  });
  it('an option carries the label of each language', () => {
    const ok = find(q.item, 'ok');
    expect(ok.answerOption.map((o) => tr(o._valueCoding?._display?.extension))).toEqual([{ fr: 'Oui' }, { fr: 'Non' }]);
  });
  it('a language with no code stays a kept column, not a translation', () => {
    expect(Object.keys(tr(find(q.item, 'name')._text?.extension))).not.toContain('klingon');
    expect(back(q).rows.find((r) => r.name === 'name')['label::Klingon']).toBe('nuqneH');
  });
  it('two columns of one language: the first is the translation, the second stays a kept column with its own text', () => {
    const wb = parseXlsform(writeWorkbook([{ name: 'survey', rows: [['type', 'name', 'label', 'label::French (fr)', 'label::fr'], ['text', 'a', 'Hi', 'Salut A', 'Salut B']] }, { name: 'choices', rows: [['list_name', 'name', 'label']] }, { name: 'settings', rows: [['form_title'], ['T']] }]));
    const dup = toFHIR(wb, {});
    expect(tr(dup.item[0]._text.extension)).toEqual({ fr: 'Salut A' });
    const row = back(dup).rows[0];
    expect(row['label::French (fr)']).toBe('Salut A');
    expect(row['label::fr']).toBe('Salut B');
  });
  it('a column named like an Object.prototype key is no language and keeps its text', () => {
    const wb = parseXlsform(writeWorkbook([{ name: 'survey', rows: [['type', 'name', 'label', 'label::constructor', 'label::__proto__'], ['text', 'a', 'Hi', 'Foo', 'Bar']] }, { name: 'choices', rows: [['list_name', 'name', 'label']] }, { name: 'settings', rows: [['form_title'], ['T']] }]));
    const q2 = toFHIR(wb, {});
    expect(q2.item[0]._text).toBeUndefined();
    const row = back(q2).rows[0];
    expect(row['label::constructor']).toBe('Foo');
    expect(row['label::__proto__']).toBe('Bar');
  });
  it('says the other languages are translations', () => {
    expect(issues.some((i) => /translations/.test(i.message))).toBe(true);
  });
});

describe('export: the text comes from the translations', () => {
  const col = (rows, name, c) => rows.find((r) => r.name === name)?.[c];
  it('an unedited form comes back with the same columns', () => {
    const { q } = FORM();
    const { rows } = back(q);
    expect(col(rows, 'name', 'label::French (fr)')).toBe('Votre nom');
    expect(col(rows, 'name', 'hint::French (fr)')).toBe("Comme sur votre pièce d'identité");
    expect(col(rows, 'g', 'label::French (fr)')).toBe('Groupe');
    expect(backChoices(q).rows.map((r) => r['label::French (fr)'])).toEqual(['Oui', 'Non']);
  });
  it('a translation edited in the builder is written', () => {
    const { q } = FORM();
    find(q.item, 'name')._text.extension[0].extension[1].valueString = 'Nom complet';
    find(q.item, 'name-help')._text.extension[0].extension[1].valueString = 'Selon votre pièce';
    find(q.item, 'ok').answerOption[0]._valueCoding._display.extension[0].extension[1].valueString = 'Si';
    const rows = back(q).rows;
    expect(col(rows, 'name', 'label::French (fr)')).toBe('Nom complet');
    expect(col(rows, 'name', 'hint::French (fr)')).toBe('Selon votre pièce');
    expect(backChoices(q).rows[0]['label::French (fr)']).toBe('Si');
  });
  it('a language removed in the builder is no longer a column', () => {
    const { q } = FORM();
    delete find(q.item, 'name')._text;
    delete find(q.item, 'name-help')._text;
    delete find(q.item, 'ok').answerOption[0]._valueCoding;
    const rows = back(q).rows;
    expect(back(q).header).not.toContain('hint::French (fr)');
    expect(col(rows, 'name', 'label::French (fr)') ?? '').toBe('');
    expect(col(rows, 'name', 'hint::French (fr)') ?? '').toBe('');
    expect(backChoices(q).rows.map((r) => r['label::French (fr)'])).toEqual(['', 'Non']);
    expect(col(rows, 'name', 'label::Klingon')).toBe('nuqneH'); // a kept column is not a translation
  });
  it('a language added in the builder is a new column named by its code', () => {
    const { q } = FORM();
    find(q.item, 'name')._text.extension.push({ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'de' }, { url: 'content', valueString: 'Ihr Name' }] });
    find(q.item, 'ok').answerOption[1]._valueCoding = { _display: { extension: [{ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'fr' }, { url: 'content', valueString: 'Pas du tout' }, ] }, { url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'de' }, { url: 'content', valueString: 'Nein' }] }] } };
    const rows = back(q).rows;
    expect(col(rows, 'name', 'label::de')).toBe('Ihr Name');
    const choices = backChoices(q).rows;
    expect(choices[1]['label::French (fr)']).toBe('Pas du tout');
    expect(choices[1]['label::de']).toBe('Nein');
  });
  it('a translation into the language that is already shown does not make a second column', () => {
    const { q } = FORM();
    find(q.item, 'name')._text.extension.push({ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'fr' }, { url: 'content', valueString: 'Autre' }] });
    const row = back(q).rows.find((r) => r.name === 'name');
    expect(Object.keys(row).filter((k) => /^label::/.test(k) && /fr/i.test(k))).toEqual(['label::French (fr)']);
  });
  it('a translation into a shown language that is not converted does not make a second column (question and options)', () => {
    const wb = parseXlsform(writeWorkbook([
      { name: 'survey', rows: [['type', 'name', 'label::French (fr)', 'label::English (en)'], ['select_one yn', 'a', 'Bonjour', 'Hello']] },
      { name: 'choices', rows: [['list_name', 'name', 'label::French (fr)', 'label::English (en)'], ['yn', 'y', 'Oui', 'Yes']] },
      { name: 'settings', rows: [['form_title', 'default_language'], ['T', 'French (fr)']] },
    ]));
    const base = toFHIR(wb, {});
    find(base.item, 'a')._text = { extension: [{ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'fr' }, { url: 'content', valueString: 'Salut' }] }] };
    find(base.item, 'a').answerOption[0]._valueCoding = { ...find(base.item, 'a').answerOption[0]._valueCoding, _display: { extension: [{ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'fr' }, { url: 'content', valueString: 'Si' }] }, { url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'en' }, { url: 'content', valueString: 'Yeah' }] }] } };
    const sv = back(base);
    expect(sv.header.filter((h) => /^label::/i.test(h) && /fr/i.test(h))).toEqual(['label::French (fr)']);
    const ch = backChoices(base);
    expect(ch.header.filter((h) => /^label::/i.test(h) && /fr/i.test(h))).toEqual(['label::French (fr)']);
    expect(ch.rows[0]['label::English (en)']).toBe('Yeah'); // the other language follows its translation
  });
  it('a form without translations exports no language column', () => {
    const q = toFHIR(parseXlsform(writeWorkbook([{ name: 'survey', rows: [['type', 'name', 'label'], ['text', 'a', 'A']] }, { name: 'choices', rows: [['list_name', 'name', 'label']] }, { name: 'settings', rows: [['form_title'], ['T']] }])), {});
    const { header } = back(q);
    expect(header.some((h) => h.includes('::'))).toBe(false);
  });
  it('a form made in the builder with translations exports them', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'a', type: 'string', text: 'A', _text: { extension: [{ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'es' }, { url: 'content', valueString: 'Hola' }] }] } }] };
    expect(back(q).rows[0]['label::es']).toBe('Hola');
  });
});
