// ── Unit tests: REDCap Compatibility Validator ────────────────────────────────
import { describe, it, expect, beforeEach } from 'vitest';

// Guard for document — validator base uses document.addEventListener
globalThis.document = globalThis.document || { addEventListener: () => {} };

import { REDCapCompatValidator } from '../js/fhir/validators/redcap-compat.js';
import { FHIR } from '../js/fhir/urls/fhir.js';
import { LOINC_URL } from '../js/fhir/urls/loinc.js';
import { APP_URL } from '../js/fhir/urls/app.js';

function makeQ(items) {
  return { resourceType: 'Questionnaire', item: items };
}

function group(linkId, text, children, exts) {
  const g = { linkId, text, type: 'group', item: children };
  if (exts) g.extension = exts;
  return g;
}

function item(linkId, text, type, extra = {}) {
  return { linkId, text, type, ...extra };
}

const RC = APP_URL.redcapNs;

describe('REDCapCompatValidator', () => {
  let validator;

  beforeEach(() => {
    validator = new REDCapCompatValidator();
  });

  it('returns no issues for a simple compatible questionnaire', async () => {
    const q = makeQ([
      group('demo', 'Demographics', [
        item('age', 'Age', 'string'),
        item('gender', 'Gender', 'choice', {
          answerOption: [{ valueCoding: { code: '1', display: 'Male' } }],
        }),
      ]),
    ]);
    const issues = await validator._run(q, [], {});
    expect(issues).toHaveLength(0);
  });

  it('warns on group nested deeper than 2 levels (no rc origin)', async () => {
    const q = makeQ([
      group('form', 'Form', [
        group('section', 'Section', [
          group('deep', 'Deep Group', [
            item('q1', 'Q1', 'string'),
          ]),
        ]),
      ]),
    ]);
    const issues = await validator._run(q, [], {});
    expect(issues).toContainEqual(expect.objectContaining({ nodeId: 'deep', severity: 'warning' }));
  });

  it('does NOT warn on deep group with rc origin (round-trip data)', async () => {
    const q = makeQ([
      group('form', 'Form', [
        group('section', 'Section', [
          group('deep', 'Deep Group', [
            item('q1', 'Q1', 'string'),
          ], [{ url: RC + 'section-header', valueString: 'Deep Group' }]),
        ]),
      ]),
    ]);
    const issues = await validator._run(q, [], {});
    const deepIssues = issues.filter(i => i.nodeId === 'deep');
    expect(deepIssues).toHaveLength(0);
  });

  it('errors on answerValueSet by URL', async () => {
    const q = makeQ([
      group('f', 'F', [
        item('q1', 'Q1', 'choice', { answerValueSet: 'https://example.org/vs' }),
      ]),
    ]);
    const issues = await validator._run(q, [], {});
    expect(issues).toContainEqual(expect.objectContaining({ nodeId: 'q1', severity: 'error' }));
  });

  it('warns on item.code', async () => {
    const q = makeQ([
      group('f', 'F', [
        item('q1', 'Q1', 'string', { code: [{ system: LOINC_URL.system, code: '1234-5' }] }),
      ]),
    ]);
    const issues = await validator._run(q, [], {});
    expect(issues).toContainEqual(expect.objectContaining({ nodeId: 'q1', severity: 'warning' }));
  });

  it('names a show-when expression that branching logic cannot say', async () => {
    const q = makeQ([
      group('f', 'F', [
        item('q2', 'Q2', 'string', {
          extension: [{ url: FHIR.enableWhenExpression, valueExpression: { language: 'text/fhirpath', expression: '%patient.active' } }],
        }),
      ]),
    ]);
    const issues = await validator._run(q, [], {});
    expect(issues).toContainEqual(expect.objectContaining({ nodeId: 'q2', message: expect.stringContaining('%patient.active') }));
  });

  it('warns on answerExpression extension', async () => {
    const q = makeQ([
      group('f', 'F', [
        item('q1', 'Q1', 'choice', {
          extension: [{
            url: FHIR.answerExpression,
            valueExpression: { language: 'text/fhirpath', expression: '%choices' },
          }],
        }),
      ]),
    ]);
    const issues = await validator._run(q, [], {});
    expect(issues).toContainEqual(expect.objectContaining({ severity: 'warning', message: expect.stringContaining('answerExpression') }));
  });

  it('warns on type reference', async () => {
    const q = makeQ([
      group('f', 'F', [
        item('prac', 'Practitioner', 'reference'),
      ]),
    ]);
    const issues = await validator._run(q, [], {});
    expect(issues).toContainEqual(expect.objectContaining({ nodeId: 'prac', message: expect.stringContaining('reference') }));
  });

  it('says nothing of a quantity: its number and its unit are two fields', async () => {
    const q = makeQ([
      group('f', 'F', [
        item('weight', 'Weight', 'quantity'),
      ]),
    ]);
    const issues = await validator._run(q, [], {});
    expect(issues.filter((i) => i.nodeId === 'weight')).toEqual([]);
  });

  it('warns on calculatedExpression (non-rc-origin)', async () => {
    const q = makeQ([
      group('f', 'F', [
        item('total', 'Total', 'decimal', {
          extension: [{
            url: FHIR.calculatedExpression,
            valueExpression: { language: 'text/fhirpath', expression: 'answers()' },
          }],
        }),
      ]),
    ]);
    const issues = await validator._run(q, [], {});
    expect(issues).toContainEqual(expect.objectContaining({ nodeId: 'total', severity: 'warning' }));
  });

  const said = async (items, more = {}) => (await validator._run({ ...makeQ(items), ...more }, [], {})).map((i) => i.message).join('\n');
  const mg = { system: 'http://unitsofmeasure.org', code: 'mg', display: 'mg' };
  const variable = (language, expression) => ({ extension: [{ url: FHIR.variable, valueExpression: { name: 'v', language, expression } }] });
  const control = (code) => ({ extension: [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ code }] } }] });
  const options = { answerOption: [{ valueCoding: { code: '1', display: 'One' } }] };

  it.each([
    ['the codes of units', [item('q', 'Q', 'quantity', { extension: [{ url: FHIR.unitOption, valueCoding: mg }] })], {}, /"Q": REDCap does not use the codes and code systems of the units/],
    ['two sections with one title', [group('f', 'F', [group('s1', 'S', [item('a', 'A', 'string')]), group('s2', 'S', [item('b', 'B', 'string')])])], {}, /"S": two sections with this title follow one another/],
    ['two sections with one title and a question between', [group('f', 'F', [group('s1', 'S', [item('a', 'A', 'string')]), item('q', 'Q', 'string'), group('s2', 'S ', [item('b', 'B', 'string')])])], {}, /"S": two sections with this title/],
    ['an initial unit that no default holds', [group('f', 'F', [item('w', 'W', 'quantity', { initial: [{ valueQuantity: { value: 5, unit: 'mm[Hg]' } }] })])], {}, /the unit "mm\[Hg\]" of the initial value, which REDCap takes in no default/],
    ['a group without a title', [group('f', 'F', [group('s', undefined, [item('a', 'A', 'string')], undefined), item('l', 'L', 'url')])], {}, /"L": REDCap does not use the type "url"/],
    ['a repeating section', [group('f', 'F', [group('s', 'S', [item('a', 'A', 'string')], undefined)].map((g) => ({ ...g, repeats: true })))], {}, /"S": REDCap repeats whole forms only/],
    ['a question in a question', [group('f', 'F', [item('a', 'A', 'string', { item: [item('b', 'B', 'string')] })])], {}, /"A": REDCap has no questions inside a question/],
    ['a variable nothing reads', [group('f', 'F', [item('a', 'A', 'string')])], variable('text/fhirpath', '%resource.item.count()'), /no field stands for "v"/],
    ['a variable that is a query', [group('f', 'F', [item('a', 'A', 'string')])], variable('application/x-fhir-query', 'Observation?code=1'), /no field stands for "v"/],
  ])('says it of %s', async (_, items, more, message) => { expect(await said(items, more)).toMatch(message); });

  it.each([
    ['the control that a radio field is', [group('f', 'F', [item('a', 'A', 'choice', { ...options, ...control('radio-button') })])]],
    ['the control that a checkbox is', [group('f', 'F', [item('a', 'A', 'choice', { ...options, ...control('check-box'), repeats: true })])]],
    ['a help text', [group('f', 'F', [item('a', 'A', 'string', { item: [item('a_help', 'Help', 'display', control('help'))] })])]],
  ])('says nothing of %s', async (_, items) => { expect(await said(items)).toBe(''); });

  it('returns no issues for null questJson', async () => {
    const issues = await validator._run(null, [], {});
    expect(issues).toHaveLength(0);
  });

  it('id getter returns "redcap-compat"', () => {
    expect(validator.id).toBe('redcap-compat');
  });

  it('name getter returns "REDCap Compatibility"', () => {
    expect(validator.name).toBe('REDCap Compatibility');
  });

  it('type getter returns "local"', () => {
    expect(validator.type).toBe('local');
  });
});
