// The form details ODM has no element for travel as aliases of the protocol.
import { describe, it, expect } from 'vitest';
import { parseOdm, toFHIR, fromFHIR } from '../js/fhir/converters/odm/index.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const FORM = {
  resourceType: 'Questionnaire', id: 'intake', title: 'Intake', description: 'About you', status: 'active', date: '2026-01-02', version: '3',
  name: 'Intake', url: 'http://example.org/q', publisher: 'A & B <Clinic>', purpose: 'two\nlines', copyright: 'x'.repeat(600), experimental: true,
  approvalDate: '2025-01-01', lastReviewDate: '2025-02-02', implicitRules: 'http://example.org/rules', meta: { profile: ['http://example.org/p'] },
  identifier: [{ system: 'urn:s', value: '1' }], effectivePeriod: { start: '2026-01-01' },
  _title: { extension: [{ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'fr' }, { url: 'content', valueString: 'Accueil' }] }] },
  extension: [{ url: FHIR.artifactCopyrightLabel, valueString: 'label' }],
  item: [{ linkId: 'a', type: 'string', text: 'A' }],
};
const back = (xml, issues = []) => toFHIR(parseOdm(xml), { issues });

describe('ODM form details', () => {
  it('come back after an export and an import', () => {
    const issues = [];
    const q = back(fromFHIR(FORM, { issues }), issues);
    for (const key of ['status', 'date', 'version', 'name', 'url', 'publisher', 'purpose', 'copyright', 'experimental', 'approvalDate', 'lastReviewDate', 'implicitRules', 'meta', 'identifier', 'effectivePeriod', '_title', 'id']) expect(q[key], key).toEqual(FORM[key]);
    expect(q.extension).toContainEqual(FORM.extension[0]);
    expect(issues.filter((i) => i.severity === 'warning')).toEqual([]);
  });
  it('leave the title and description to the study, which another program may edit', () => {
    const xml = fromFHIR(FORM).replace('<StudyName>Intake</StudyName>', '<StudyName>New</StudyName>').replace('<StudyDescription>About you</StudyDescription>', '<StudyDescription>Changed</StudyDescription>');
    const q = back(xml);
    expect([q.title, q.description]).toEqual(['New', 'Changed']);
    expect(q._title).toBeUndefined(); // translations of the old title
  });
  it('report an entry that cannot be read', () => {
    const issues = [];
    const q = back(fromFHIR(FORM).replace('Name="active"', 'Name="live"'), issues);
    expect(q.status).toBe('draft');
    expect(issues.map((i) => i.message).join()).toMatch(/metadata entry "fhir.status"/);
  });
  it('are standard aliases of the protocol, with no element of the builder', () => {
    const xml = fromFHIR(FORM);
    expect(xml).toMatch(/<Protocol>[\s\S]*<Alias Context="fhir.status" Name="active"\/>[\s\S]*<\/Protocol>/);
    expect(xml).not.toContain('fqb:');
    expect(xml).not.toContain('fhir.description'); // the study holds it
    expect(parseOdm(xml).ignored).toEqual([]);
  });
  it('keep a very long text and its translations', () => {
    const long = { ...FORM, description: 'd'.repeat(70000), purpose: '"\t'.repeat(40000), _description: FORM._title };
    const q = back(fromFHIR(long));
    expect([q.purpose, q._description, q.description]).toEqual([long.purpose, long._description, long.description]);
  });
  it('keep the extensions of the other texts, and translations across Windows line ends', () => {
    const extension = [{ url: 'http://example.org/e', valueString: 'v' }];
    const form = { ...FORM, description: 'one\r\ntwo', _description: FORM._title, _name: { extension }, _version: { extension }, _date: { extension }, _experimental: { extension } };
    const q = back(fromFHIR(form));
    for (const key of ['_description', '_name', '_version', '_date', '_experimental']) expect(q[key], key).toEqual(form[key]);
  });
  it('report a property nested too deeply instead of failing', () => {
    const issues = [];
    const xml = fromFHIR(FORM).replace(/Context="fhir.identifier" Name="[^"]*"/, `Context="fhir.identifier" Name="${'['.repeat(30000)}${']'.repeat(30000)}"`);
    expect(back(xml, issues).identifier).toBeUndefined();
    expect(issues.map((i) => i.message).join()).toMatch(/fhir.identifier" cannot be read/);
  });
  it('report a narrative written by hand', () => {
    const issues = [];
    fromFHIR({ ...FORM, text: { status: 'additional', div: '<div>x</div>' } }, { issues });
    expect(issues.map((i) => i.message).join()).toMatch(/narrative/);
  });
});
