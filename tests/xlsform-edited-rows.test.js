// Rows the export adds or cannot express, edited or not: nothing is replaced or dropped without a note.
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { loadFhirpath } from './helpers/fhirpath-node.js';
import { toSheets } from '../js/fhir/converters/xlsform/from-fhir.js';
import { toFHIR } from '../js/fhir/converters/xlsform/to-fhir.js';
import { parseXlsform } from '../js/fhir/converters/xlsform/parse.js';
import { writeWorkbook } from '../js/fhir/converters/xlsform/xlsx.js';
import { inputVariables, inputExpression } from '../js/fhir/converters/formula/inputs.js';
import { XLSFormCompatValidator } from '../js/fhir/validators/xlsform-compat.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const fhirpath = loadFhirpath();
function load(survey, choices = [['list_name', 'name', 'label']]) {
  const issues = [];
  const q = toFHIR(parseXlsform(writeWorkbook([{ name: 'survey', rows: survey }, { name: 'choices', rows: choices }], [])), { issues });
  return { q, issues, messages: issues.map((i) => i.message) };
}
const sheetsOf = (item, more = {}) => {
  const issues = [];
  const { survey } = toSheets({ resourceType: 'Questionnaire', title: 'T', item, ...more }, { fhirpath, issues });
  return { survey, rows: survey.slice(1).map((r) => Object.fromEntries(survey[0].map((h, i) => [h, r[i] || '']))), messages: issues.map((i) => i.message) };
};

describe('XLSForm: a constraint FHIR never held beside a rule of the builder', () => {
  const item = {
    linkId: 'n', type: 'integer', text: 'N',
    extension: [
      { url: 'http://fhir-qb.app/xlsform/constraint', valueString: 'regex(., "[0-9]")' },
      { url: 'http://fhir-qb.app/xlsform/constraint_message', valueString: 'Digits' },
      { url: 'http://fhir-qb.app/xlsform/unconverted', valueString: '["constraint"]' },
      { url: FHIR.constraint, extension: [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' }, { url: 'human', valueString: 'Positive' }, { url: 'expression', valueString: "%resource.repeat(item).where(linkId='n').answer.value > 0" }] },
    ],
  };

  it('asks for both, with both messages, and brings both back', () => {
    const { survey, rows } = sheetsOf([item]);
    expect(rows[0].constraint).toMatch(/^\(regex\(\., "\[0-9\]"\)\) and \(.+\)$/);
    expect(rows[0].constraint_message).toBe('Digits. Positive.');
    const back = load(survey).q.item[0];
    expect(back.extension.find((e) => e.url === FHIR.constraint).extension.find((x) => x.url === 'key').valueId).toBe('k');
    expect(back.extension.find((e) => e.url === 'http://fhir-qb.app/xlsform/constraint').valueString).toBe('regex(., "[0-9]")');
    expect(sheetsOf([back]).rows[0].constraint).toBe(rows[0].constraint);
  });
});

describe('XLSForm: rows made for ODK only', () => {
  const header = ['type', 'name', 'label', 'relevant', 'fhir_variable'];

  it('no question refers to a patient field, and an edit of its row is named', () => {
    const { q, messages } = load([header, ['date', 'patient_birthDate', 'Date of birth', '', 'patient'], ['text', 'x', 'X', "${patient_birthDate} != ''", '']]);
    expect(q.item.map((i) => i.linkId)).toEqual(['x']);
    expect(q.item[0].enableWhen).toBeUndefined();
    expect(messages.some((m) => m.includes('could not be converted'))).toBe(true);
    expect(messages).toContain('Row 2: "patient_birthDate" is a field of the patient, asked as a question in ODK only: what was changed in its row is not taken.');
  });

  it('says nothing of an untouched row, and names an edited variable', () => {
    expect(load([header, ['date', 'patient_birthDate', 'Patient birth date', '', 'patient']]).messages).toEqual([]);
    expect(load([header, ['text', 'site', 'site', '', 'external']]).messages).toEqual([]);
    expect(load([header, ['text', 'site', 'Which site?', '', 'external']]).messages)
      .toEqual(['Row 2: "site" is a variable of the questionnaire, asked as a question in ODK only: what was changed in its row beside the default is not taken.']);
  });
});

describe('XLSForm: hidden questions of other types', () => {
  it.each(['text', 'quantity', 'reference', 'attachment', 'open-choice', 'display'])('%s keeps its type', (type) => {
    const { survey } = sheetsOf([{ linkId: 'h', type, text: 'H', extension: [{ url: FHIR.hidden, valueBoolean: true }] }]);
    expect(load(survey).q.item[0].type).toBe(type);
  });
});

describe('XLSForm: a unit beside a help text', () => {
  it('is named as not shown in ODK', () => {
    const help = { linkId: 'w-help', type: 'display', text: 'Weigh', extension: [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ code: 'help' }] } }] };
    const unit = { url: FHIR.unit, valueCoding: { code: 'kg' } };
    expect(sheetsOf([{ linkId: 'w', type: 'decimal', text: 'W', extension: [unit], item: [help] }]).messages.join()).toContain('does not show the unit');
    expect(sheetsOf([{ linkId: 'w', type: 'decimal', text: 'W', extension: [unit] }]).messages.join()).not.toContain('does not show the unit');
  });
});

describe('XLSForm: the type of a variable asked as a question', () => {
  const calc = (url, expression) => ({ linkId: 'i', type: 'string', extension: [{ url, valueExpression: { language: 'text/fhirpath', expression } }] });
  const kind = (url, expression) => inputVariables({ item: [calc(url, expression)] }, () => false)[0].kind;

  it.each([
    [FHIR.initialExpression, '%v', 'string'],
    [FHIR.calculatedExpression, '(%v)', 'string'],
    [FHIR.enableWhenExpression, '%v', 'boolean'],
    [FHIR.calculatedExpression, 'iif(%v, 1, 2)', 'boolean'],
    [FHIR.calculatedExpression, '%v and true', 'boolean'],
    [FHIR.calculatedExpression, 'true or %v', 'boolean'],
  ])('%s %s → %s', (url, expression, expected) => expect(kind(url, expression)).toBe(expected));

  it('reads yes/no in any case, and nothing else', () => {
    expect(['TRUE', 'yes', 'No', 'false', 'maybe'].map((v) => inputExpression('boolean', true, v))).toEqual(['true', 'true', 'false', 'false', undefined]);
  });
});

describe('XLSForm import: a guard is taken off only where the formula is empty without it', () => {
  const calculated = (formula) => load([['type', 'name', 'label', 'calculation'], ['integer', 'a', 'A', ''], ['calculate', 'c', '', formula]]).q.item[1]
    .extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression.expression;

  it('keeps one whose formula has a value for an empty answer', () => {
    expect(calculated("if(${a} = '', '', if(${a} > 1, 'x', 'y'))")).toContain('iif');
    expect(calculated("if(${a} = '', '', if(${a} > 1, 'x', 'y'))").match(/iif/g)).toHaveLength(2);
  });

  it('takes one off a sum, which is empty by itself', () => {
    expect(calculated("if(${a} = '', '', ${a} + 1)")).not.toContain('iif');
  });
});

describe('XLSForm: the compatibility report names only what is not written', () => {
  const report = async (q) => {
    const v = new XLSFormCompatValidator();
    v.enabled = true;
    return (await v._run({ resourceType: 'Questionnaire', title: 'T', ...q }, [], {})).map((i) => i.message).join('\n');
  };

  it('says nothing of scores, a unit, variables, a unit of decimals or a CQL library of its own', async () => {
    const msgs = await report({
      contained: [{ resourceType: 'Library', id: 'l', content: [{ contentType: 'application/elm+json', data: btoa('{"library":{}}') }] }],
      extension: [{ url: FHIR.cqfLibrary, valueCanonical: '#l' }, { url: FHIR.variable, valueExpression: { name: 'v', language: 'text/fhirpath', expression: '1' } }],
      item: [{ linkId: 'c', type: 'choice', text: 'C', answerOption: [{ valueCoding: { code: 'x' }, extension: [{ url: FHIR.itemWeight, valueDecimal: 1 }] }] },
        { linkId: 'd', type: 'decimal', text: 'D', extension: [{ url: FHIR.maxDecimalPlaces, valueInteger: 2 }, { url: FHIR.unit, valueCoding: { code: 'kg' } }] }],
    });
    expect(msgs).toBe('');
  });

  it('says that a CQL library without compiled ELM computes nothing', async () => {
    const msgs = await report({ contained: [{ resourceType: 'Library', id: 'l' }], extension: [{ url: FHIR.cqfLibrary, valueCanonical: '#l' }], item: [] });
    expect(msgs).toContain('no compiled ELM');
  });

  it('reports a computed answer list on a question that has no list', async () => {
    const msgs = await report({ item: [{ linkId: 's', type: 'string', text: 'S', extension: [{ url: FHIR.answerExpression, valueExpression: { language: 'text/fhirpath', expression: "'a'" } }] }] });
    expect(msgs).toContain('answerExpression');
  });

  it('says of what only the file carries that ODK does not use it', async () => {
    const msgs = await report({ item: [{ linkId: 's', type: 'string', text: 'S', extension: [{ url: FHIR.shortText, valueString: 's' }] }] });
    expect(msgs).toContain('is not used by ODK; the file keeps it for the import back');
  });
});
