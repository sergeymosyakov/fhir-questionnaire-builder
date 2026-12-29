// @vitest-environment jsdom
// Variables that are constants, or read without a declaration, are questions in XLSForm and variables again on import.
import { describe, it, expect } from 'vitest';
import { toSheets, fromFHIR } from '../js/fhir/converters/xlsform/from-fhir.js';
import { toFHIR } from '../js/fhir/converters/xlsform/to-fhir.js';
import { parseXlsform } from '../js/fhir/converters/xlsform/parse.js';
import { rowsToObjects } from '../js/fhir/converters/xlsform/xlsx.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fp = loadFhirpath();
const VAR = 'http://hl7.org/fhir/StructureDefinition/variable';
const SHOW = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression';
const variable = (name, expression) => ({ url: VAR, valueExpression: { name, language: 'text/fhirpath', expression } });
const shown = (expression) => ({ linkId: 'a', text: 'A', type: 'string', extension: [{ url: SHOW, valueExpression: { language: 'text/fhirpath', expression } }] });
const form = (variables, expression = "%x = 'y'") => ({ resourceType: 'Questionnaire', status: 'draft', extension: variables, item: [shown(expression)] });
const rows = (q) => {
  const sheet = toSheets(q, { fhirpath: fp }).survey;
  return rowsToObjects(sheet).rows;
};
const trip = (q) => toFHIR(parseXlsform(fromFHIR(q, { fhirpath: fp })));
const variablesOf = (q) => (q.extension || []).filter((e) => e.url === VAR).map((e) => `${e.valueExpression.name}=${e.valueExpression.expression}`);

describe('constant variables as XLSForm questions', () => {
  it.each([
    ['weightKg', '16.5', 'decimal', '16.5'],
    ['count', '-2', 'decimal', '-2'],
    ['kind', "'type2'", 'text', 'type2'],
    ['since', '@2020-01-31', 'date', '2020-01-31'],
    ['note', "''", 'text', ''],
  ])('%s = %s is a %s question', (name, expression, type, value) => {
    const q = form([variable(name, expression)]);
    const row = rows(q).find((r) => r.name === name);
    expect([row.type, row.default || '', row.fhir_variable]).toEqual([type, value, 'external']);
    const back = trip(q);
    expect(variablesOf(back)).toEqual([`${name}=${expression}`]);
    expect(back.item.map((i) => i.linkId)).toEqual(['a']);
  });

  it('a true/false variable is a yes/no question', () => {
    const q = form([variable('smoker', 'false')], '%smoker = true');
    const row = rows(q).find((r) => r.name === 'smoker');
    expect(row.type).toMatch(/^select_one /);
    expect(row.default).toBe('no');
    expect(rows(q).find((r) => r.name === 'a').relevant).toBe("${smoker} = 'yes'");
    expect(variablesOf(trip(q))).toEqual(['smoker=false']);
  });

  it('a computed variable stays a calculation', () => {
    const q = form([variable('w', '80'), variable('double', '%w * 2')], '%double > 1');
    expect(rows(q).find((r) => r.name === 'double').type).toBe('calculate');
    expect(variablesOf(trip(q))).toEqual(['w=80', 'double=%w * 2']);
  });

  it('a default changed in the file changes the variable', () => {
    const sheets = toSheets(form([variable('w', '80'), variable('s', "'a'")]), { fhirpath: fp });
    const [head, ...body] = sheets.survey;
    const at = (column) => head.indexOf(column);
    for (const r of body) if (r[at('name')] === 'w') r[at('default')] = '90'; else if (r[at('name')] === 's') r[at('default')] = "o'b";
    const parsed = { survey: rowsToObjects(sheets.survey), choices: rowsToObjects(sheets.choices), settings: {} };
    expect(variablesOf(toFHIR(parsed))).toEqual(['w=90', "s='o\\'b'"]);
  });
});

describe('a variable the form reads without declaring it', () => {
  it.each([
    ["%sex = 'female'", 'text'],
    ['%years > 18', 'decimal'],
    ['%ok = true', 'select_one'],
  ])('%s is an empty question, and no declaration appears on import', (expression, type) => {
    const q = form([], expression);
    const row = rows(q).find((r) => r.fhir_variable === 'external');
    expect(row.type.split(' ')[0]).toBe(type);
    expect(row.default || '').toBe('');
    const back = trip(q);
    expect(variablesOf(back)).toEqual([]);
    expect(back.item[0].extension.find((e) => e.url === SHOW).valueExpression.expression).toBe(expression);
  });

  it.each(["%patient.birthDate.exists()", "%resource.item.exists() and '%not' = 'x'"])('%s asks nothing', (expression) => {
    expect(rows(form([], expression)).filter((r) => r.fhir_variable)).toEqual([]);
  });
});
