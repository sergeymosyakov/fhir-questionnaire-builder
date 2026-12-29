// @vitest-environment jsdom
// CQL of a library inside the form: written as XLSForm formulas, the patient fields asked as questions.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { loadFhirpath } from './helpers/fhirpath-node.js';
import { toSheets, fromFHIR } from '../js/fhir/converters/xlsform/from-fhir.js';
import { toFHIR } from '../js/fhir/converters/xlsform/to-fhir.js';
import { parseXlsform } from '../js/fhir/converters/xlsform/parse.js';
import { withOriginal } from '../js/fhir/converters/xlsform/edited.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const fhirpath = loadFhirpath();
const patient = (path) => ({ type: 'Property', path, source: { type: 'ExpressionRef', name: 'Patient' } });
const lit = (type, value) => ({ type: 'Literal', valueType: `{urn:hl7-org:elm-types:r1}${type}`, value });
const AGE = { type: 'CalculateAge', precision: 'Year', operand: patient('birthDate.value') };
const DEFINES = {
  Age: AGE,
  Adult: { type: 'GreaterOrEqual', operand: [{ type: 'ExpressionRef', name: 'Age' }, lit('Integer', '18')] },
  Group: { type: 'If', condition: { type: 'ExpressionRef', name: 'Adult' }, then: lit('String', 'adult'), else: lit('String', 'child') },
  Female: { type: 'Equal', operand: [{ type: 'FunctionRef', libraryName: 'FHIRHelpers', name: 'ToString', operand: [patient('gender')] }, lit('String', 'female')] },
  Records: { type: 'Exists', operand: { type: 'Retrieve', dataType: '{http://hl7.org/fhir}Observation' } },
  Loop: { type: 'ExpressionRef', name: 'Loop' },
  Either: { type: 'Or', operand: [{ type: 'ExpressionRef', name: 'Adult' }, { type: 'ExpressionRef', name: 'Female' }] },
  Minor: { type: 'Not', operand: { type: 'ExpressionRef', name: 'Adult' } },
  AtToday: { type: 'CalculateAgeAt', precision: 'Year', operand: [patient('birthDate.value'), { type: 'ToDate', operand: { type: 'Now' } }] },
  LastYear: { type: 'CalculateAgeAt', precision: 'Year', operand: [patient('birthDate.value'), { type: 'Subtract', operand: [{ type: 'Today' }, { type: 'Quantity', value: 1, unit: 'year' }] }] },
  Joined: { type: 'Add', operand: [lit('String', 'a'), patient('gender')] },
  Digits: { type: 'Add', operand: [{ type: 'ToString', operand: lit('Integer', '1') }, { type: 'ToString', operand: { type: 'ExpressionRef', name: 'Age' } }] },
  Cast: { type: 'Add', operand: [{ type: 'As', asType: '{urn:hl7-org:elm-types:r1}String', operand: lit('String', '1') }, { type: 'FunctionRef', libraryName: 'FHIRHelpers', name: 'ToString', operand: [patient('birthDate.value')] }] },
  AtNow: { type: 'CalculateAgeAt', precision: 'Year', operand: [patient('birthDate.value'), { type: 'ToDateTime', operand: { type: 'Today' } }] },
};
const library = { resourceType: 'Library', id: 'lib', content: [{ contentType: 'application/elm+json',
  data: Buffer.from(JSON.stringify({ library: { statements: { def: Object.entries(DEFINES).map(([name, expression]) => ({ name, expression })) } } })).toString('base64') }] };
const value = (url, expression) => ({ url, valueExpression: { language: 'text/cql-identifier', expression } });
const form = (items) => ({ resourceType: 'Questionnaire', title: 'CQL', contained: [library], extension: [{ url: FHIR.cqfLibrary, valueCanonical: '#lib' }], item: items });

function sheets(items) {
  const issues = [];
  const { survey } = toSheets(form(items), { fhirpath, issues });
  const rows = survey.slice(1).map((r) => Object.fromEntries(survey[0].map((h, i) => [h, r[i]])));
  return { issues, rows, row: (name) => rows.find((r) => r.name === name) };
}
const computed = (linkId, define, type = 'integer') => ({ linkId, type, text: linkId, readOnly: true, extension: [value(FHIR.initialExpression, define)] });

describe('XLSForm export of CQL', () => {
  it('asks for the birth date once, before what reads it, and computes the age', () => {
    const { rows, row } = sheets([computed('age', 'Age'), computed('group', 'Group', 'string')]);
    expect(rows.map((r) => r.name)).toEqual(['patient_birthDate', 'age', 'group']);
    expect(rows[0].type).toBe('date');
    expect(row('age').calculation).toContain("if(${patient_birthDate} = '', ''");
    expect(row('group').calculation).toContain("'adult', 'child'");
  });

  it('writes a yes / no define and a condition, and asks for the gender with its list', () => {
    const { row } = sheets([
      computed('adult', 'Adult', 'boolean'),
      { linkId: 'note', type: 'display', text: 'N', extension: [value(FHIR.enableWhenExpression, 'Female')] },
    ]);
    expect(row('adult').calculation).toContain("'yes', 'no'");
    expect(row('note').relevant).toBe("${patient_gender} != '' and ${patient_gender} = 'female'");
    expect(row('patient_gender').type).toBe('select_one patient_gender');
  });

  it('a calculated value in CQL follows the patient, and stays CQL on the way back', () => {
    const item = { linkId: 'age', type: 'integer', text: 'Age', readOnly: true, extension: [value(FHIR.calculatedExpression, 'Age')] };
    const back = toFHIR(parseXlsform(fromFHIR(form([item]), { fhirpath })));
    expect(back.item.map((i) => i.linkId)).toEqual(['age']); // the patient question is for ODK only
    expect(back.item[0].extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression).toEqual({ language: 'text/cql-identifier', expression: 'Age' });
  });

  it('needs one of the patient fields of an `or`, not all of them', () => {
    const { row } = sheets([computed('either', 'Either', 'boolean'), { linkId: 'note', type: 'display', text: 'N', extension: [value(FHIR.enableWhenExpression, 'Either')] }]);
    expect(row('either').calculation).toMatch(/^if\(\$\{patient_birthDate\} = '' and \$\{patient_gender\} = '', '', /);
    expect(row('note').relevant).toMatch(/^\(\$\{patient_birthDate\} != '' or \$\{patient_gender\} != ''\) and /);
  });

  it('a negated test of an unknown age is not true', () => {
    const { row } = sheets([{ linkId: 'note', type: 'display', text: 'N', extension: [value(FHIR.enableWhenExpression, 'Minor')] }]);
    expect(row('note').relevant).toContain("${patient_birthDate} != '' and not(");
  });

  it('reads an age at today as the age', () => {
    for (const define of ['AtToday', 'AtNow']) expect(sheets([computed('x', define)]).row('x').calculation).toBe(sheets([computed('x', 'Age')]).row('x').calculation);
  });

  it('writes a CQL condition beside the enableWhen rules of a question', () => {
    const { row } = sheets([
      { linkId: 'q', type: 'string', text: 'Q' },
      { linkId: 'note', type: 'display', text: 'N', enableWhen: [{ question: 'q', operator: 'exists', answerBoolean: true }], extension: [value(FHIR.enableWhenExpression, 'Female')] },
    ]);
    expect(row('note').relevant).toBe("(${patient_gender} != '' and ${patient_gender} = 'female') and (${q} != '')");
  });

  it('says so when CQL comes back without its library', () => {
    const parsed = parseXlsform(fromFHIR(form([computed('age', 'Age')]), { fhirpath }));
    const issues = [];
    withOriginal(parsed, toFHIR(parsed), { issues });
    expect(issues.map((i) => i.message)).toEqual([expect.stringContaining('the file does not hold their library')]);
  });

  it.each(['Records', 'Loop', 'Missing', 'LastYear', 'Joined', 'Digits', 'Cast'])('%s: what has no formula is kept, named and asks nothing', (define) => {
    const { rows, issues } = sheets([computed('x', define)]);
    expect(rows.map((r) => r.name)).toEqual(['x']);
    expect(rows[0].calculation ?? '').toBe('');
    expect(issues.some((i) => i.nodeId === 'x')).toBe(true);
    const back = toFHIR(parseXlsform(fromFHIR(form([computed('x', define)]), { fhirpath })));
    expect(back.item[0].extension.find((e) => e.url === FHIR.initialExpression).valueExpression.language).toBe('text/cql-identifier');
  });

  it('translates the sample with its library', () => {
    const q = JSON.parse(readFileSync('sampledata/cql-execution-demo.fhir.json', 'utf8'));
    const issues = [];
    const { survey } = toSheets(q, { fhirpath, issues });
    expect(survey.slice(1).map((r) => r[1])).toEqual(['patient_birthDate', 'age-in-months', 'infant-protocol-alert']);
    expect(issues.filter((i) => i.severity !== 'info')).toEqual([]);
  });
});
