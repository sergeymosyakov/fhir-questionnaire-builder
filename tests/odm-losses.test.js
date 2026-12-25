// What ODM import and export cannot carry is said, not dropped silently.
import { APP_URL } from '../js/fhir/urls/app.js';
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseOdm, validateOdm, fromFHIR } from '../js/fhir/converters/odm/index.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const exportIssues = (item) => { const issues = []; fromFHIR({ resourceType: 'Questionnaire', status: 'draft', title: 'T', item }, { issues, now: '2026-01-01T00:00:00Z' }); return issues; };
const said = (issues, id, re) => issues.some((i) => i.nodeId === id && re.test(i.message));
const ext = (url, value = {}) => ({ url, ...value });
const q = (extra) => [{ linkId: 'a', type: 'string', text: 'A', ...extra }];

describe('export', () => {
  it.each([
    ['the hidden flag', { extension: [ext(FHIR.hidden, { valueBoolean: true })] }],
    ['the item control', { extension: [ext(FHIR.itemControl, { valueCodeableConcept: { coding: [{ code: 'text-box' }] } })] }],
    ['the initial value', { initial: [{ valueString: 'x' }] }],
    ['the initial value', { extension: [ext(FHIR.initialExpression, { valueExpression: { expression: '1' } })] }],
    ['the minimum length', { extension: [ext(FHIR.minLength, { valueInteger: 2 })] }],
    ['the pattern', { extension: [ext(FHIR.regex, { valueString: 'x' })] }],
    ['the prefix', { prefix: '1.' }],
    ['the definition', { definition: 'http://x' }],
    ['the codes without a code system address', { code: [{ code: 'c' }] }],
    ['the display names', { code: [{ system: 'http://loinc.org', code: '1', display: 'One' }] }],
    ['the read-only setting', { readOnly: true }],
    ['the "entryFormat" extension', { extension: [ext('http://hl7.org/fhir/StructureDefinition/entryFormat', { valueString: 'x' })] }],
  ])('says %s', (what, extra) => {
    expect(said(exportIssues(q(extra)), 'a', new RegExp(what.replace(/"/g, '.')))).toBe(true);
  });
  it('says the initial selection and extra settings of options, and the limits of a repeating group', () => {
    const issues = exportIssues([
      { linkId: 'c', type: 'choice', text: 'C', answerOption: [{ valueCoding: { code: '1' }, initialSelected: true, extension: [ext('http://hl7.org/fhir/StructureDefinition/ordinalValue', { valueDecimal: 1 })] }] },
      { linkId: 'g', type: 'group', text: 'G', repeats: true, extension: [ext(FHIR.maxOccurs, { valueInteger: 3 })], item: q({}) },
    ]);
    expect(said(issues, 'c', /initial value/)).toBe(true);
    expect(said(issues, 'c', /extra settings of the answer options/)).toBe(true);
    expect(said(issues, 'g', /limits on the number of entries/)).toBe(true);
  });
  it('says nested items, a group constraint, the code system and options without a code, and what the questionnaire carries', () => {
    const issues = exportIssues([
      { linkId: 'a', type: 'string', text: 'A', item: [{ linkId: 'h', type: 'display', text: 'Note' }] },
      { linkId: 'g', type: 'group', text: 'G', extension: [ext(FHIR.constraint)], item: q({ linkId: 'z' }) },
      { linkId: 'c', type: 'choice', text: 'C', answerOption: [{ valueCoding: { system: 'http://loinc.org', code: '1' } }, { valueDate: '2020-01-01' }] },
      { linkId: 'n', type: 'integer', text: 'N', extension: [ext(FHIR.minValue, { valueQuantity: { value: 1 } })] },
    ]);
    expect(said(issues, 'a', /nested under it/)).toBe(true);
    expect(said(issues, 'g', /the constraint/)).toBe(true);
    expect(said(issues, 'c', /code system/)).toBe(true);
    expect(said(issues, 'c', /without a code/)).toBe(true);
    expect(said(issues, 'n', /minimum value/)).toBe(true);
    const meta = []; fromFHIR({ resourceType: 'Questionnaire', status: 'draft', title: 'T', url: 'http://x', name: 'n', contained: [{ resourceType: 'ValueSet' }], item: q({}) }, { issues: meta });
    expect(meta.map((i) => i.message).join(' ')).toMatch(/contained/);
    expect(meta.map((i) => i.message).join(' ')).not.toMatch(/url/); // carried in the builder's own element
  });
  it('names the required flag of a form', () => {
    const form = { linkId: 'f', type: 'group', text: 'F', required: true, item: q({}), extension: [{ url: `${APP_URL.odmNs}formdef`, valueString: JSON.stringify({ oid: 'F1', name: 'F' }) }] };
    expect(said(exportIssues([form]), 'f', /the required flag/)).toBe(true);
  });
  it('is quiet about a plain question', () => { expect(exportIssues(q({ required: true, maxLength: 5 }))).toEqual([]); });
  it('is quiet about the sample read back and written again', () => {
    const sample = JSON.parse(readFileSync('sampledata/odm-demographics.fhir.json', 'utf8'));
    const issues = []; fromFHIR(sample, { issues, now: '2026-01-01T00:00:00Z' });
    expect(issues.filter((i) => i.severity === 'warning')).toEqual([]);
  });
});

describe('import', () => {
  const xml = (mdv, root = '') => `<?xml version="1.0"?><ODM xmlns="http://www.cdisc.org/ns/odm/v1.3" ODMVersion="1.3.2" FileOID="F" FileType="Snapshot" CreationDateTime="2026-01-01T00:00:00Z"><Study OID="S"><GlobalVariables><StudyName>T</StudyName></GlobalVariables><MetaDataVersion OID="M" Name="N"><FormDef OID="F" Name="F"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef>${mdv}</MetaDataVersion></Study>${root}</ODM>`;
  const messages = (mdv, root) => validateOdm(parseOdm(xml(mdv, root))).map((i) => i.message).join('\n');
  const BASE = '<ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="I" OrderNumber="1"/></ItemGroupDef><ItemDef OID="I" Name="I" DataType="text"/>';

  it('says that the answers, users and included files are not read', () => {
    const m = messages(`${BASE}<Include StudyOID="x" MetaDataVersionOID="y"/>`, '<ClinicalData StudyOID="S" MetaDataVersionOID="M"/><AdminData/><ReferenceData/><Association/>');
    for (const re of [/ClinicalData/, /AdminData/, /ReferenceData/, /Association/, /Include/]) expect(m).toMatch(re);
  });
  it('says which settings of references and code lists are not read, with how many', () => {
    const m = messages('<ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="I" OrderNumber="1" Role="x" KeySequence="1" ImputationMethodOID="m"/></ItemGroupDef><ItemDef OID="I" Name="I" DataType="text"><Description><TranslatedText>d</TranslatedText></Description><CodeListRef CodeListOID="C"/></ItemDef><CodeList OID="C" Name="C" DataType="text"><CodeListItem CodedValue="1" Rank="1"><Decode><TranslatedText>a</TranslatedText></Decode><Alias Context="x" Name="y"/></CodeListItem></CodeList><StudyEventDef OID="E" Name="E" Repeating="No" Type="Common"><FormRef FormOID="F" Mandatory="Yes" CollectionExceptionConditionOID="c"/></StudyEventDef>');
    for (const re of [/Role of a question in a group \(1\)/, /KeySequence/, /ImputationMethodOID/, /Rank of code-list entries \(1\)/, /Alias of code-list entries/, /form or study event reference \(1\)/]) expect(m).toMatch(re);
  });
  it('is quiet about a file that holds only what is read, including the sample', () => {
    expect(messages(BASE)).toBe('');
    expect(parseOdm(readFileSync('sampledata/odm-demographics.xml', 'utf8')).ignored).toEqual([]);
  });
  it('says the Define-XML, signature, imputation and range-check parts too', () => {
    const m = messages(`${BASE}<Presentation/><ValueListDef/><WhereClauseDef/><CommentDef/><ImputationMethod/><StudyEventDef OID="E" Name="E" Repeating="No" Type="Common"><Description/></StudyEventDef><ItemDef OID="J" Name="J" DataType="integer"><RangeCheck Comparator="GE" SoftHard="Hard"><CheckValue>1</CheckValue><FormalExpression>x</FormalExpression><MeasurementUnitRef MeasurementUnitOID="u"/></RangeCheck><ExternalQuestion/></ItemDef><FormDef OID="F2" Name="F2"><ArchiveLayout/></FormDef>`, '<Signature/>');
    for (const re of [/Presentation/, /ValueListDef/, /WhereClauseDef/, /CommentDef/, /signature/, /imputation/i, /study events/, /formula of a range check/, /unit of a range check/, /external questions/, /ArchiveLayout/]) expect(m).toMatch(re);
  });
});
