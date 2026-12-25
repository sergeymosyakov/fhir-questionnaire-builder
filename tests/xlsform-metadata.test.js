// @vitest-environment jsdom
// Form metadata travels in the workbook's custom document properties.
import { describe, it, expect } from 'vitest';
import { parseXlsform, toFHIR, fromFHIR } from '../js/fhir/converters/xlsform/index.js';
import { readWorkbook, readProperties, writeWorkbook } from '../js/fhir/converters/xlsform/xlsx.js';
import { restoreOriginal } from '../js/fhir/converters/stored-original.js';
import { XLSFormCompatValidator } from '../js/fhir/validators/xlsform-compat.js';
import { readZip, writeZip, bytesToText } from '../js/core/archive.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const long = 'A "long" <description> & _x0041_\n' + 'x'.repeat(600) + ' \uD83D\uDE00'.repeat(200);
// the emoji's first half falls on the last place of a part
const split = 'x'.repeat(254) + '\uD83D\uDE00' + 'y'.repeat(10);
const metadata = () => ({
  id: 'my-id', url: 'http://example.org/q', identifier: [{ system: 'urn:x', value: 'X-1' }], name: 'MyForm', status: 'active',
  experimental: false, date: '2026-01-05', publisher: 'Org', contact: [{ name: 'A' }], description: long,
  useContext: [{ code: { code: 'focus' } }], jurisdiction: [{ text: 'US' }], purpose: 'P', copyright: 'C', copyrightLabel: 'CL',
  approvalDate: '2026-01-01', lastReviewDate: '2026-01-02', effectivePeriod: { start: '2026-01-01' }, subjectType: ['Patient'],
  language: 'en', code: [{ code: 'c' }], derivedFrom: ['http://example.org/base'], implicitRules: 'http://example.org/rules',
  meta: { profile: ['http://example.org/p'] }, versionAlgorithmString: 'semver',
});
const form = (extra = metadata()) => ({ resourceType: 'Questionnaire', title: 'My form', version: '2.1', ...extra, item: [{ linkId: 'a', type: 'string', text: 'A' }] });
const load = (bytes) => { const issues = []; const q = toFHIR(parseXlsform(bytes), { issues }); return { q, issues }; };
const sheets = (title = 'My form') => [{ name: 'survey', rows: [['type', 'name', 'label'], ['text', 'a', 'A']] }, { name: 'settings', rows: [['form_title'], [title]] }];

describe('XLSForm form metadata', () => {
  it('comes back whole from the workbook', () => {
    const { q, issues } = load(fromFHIR(form()));
    for (const [field, value] of Object.entries(metadata())) expect(q[field], field).toEqual(value);
    expect(issues).toEqual([]);
  });

  it('is in custom document properties, each no longer than Excel keeps', () => {
    const bytes = fromFHIR(form());
    const properties = readProperties(bytes);
    expect(properties.find(([n]) => n === 'fhir.publisher')).toEqual(['fhir.publisher', 'Org']);
    expect(properties.map(([n]) => n)).toContain('fhir.description~2');
    expect(Math.max(...properties.map(([, v]) => v.length))).toBeLessThanOrEqual(255);
    const files = readZip(bytes);
    expect(bytesToText(files.get('[Content_Types].xml'))).toContain('/docProps/custom.xml');
    expect(bytesToText(files.get('_rels/.rels'))).toContain('Target="docProps/custom.xml"');
  });

  it('keeps the R4 extensions for the copyright label and the version algorithm', async () => {
    const extension = [{ url: FHIR.artifactCopyrightLabel, valueString: 'CL' }, { url: FHIR.artifactVersionAlgorithm, valueString: 'semver' }];
    expect(load(fromFHIR(form({ extension }))).q.extension).toEqual(expect.arrayContaining(extension));
    const validator = new XLSFormCompatValidator();
    validator.enabled = true;
    const found = await validator._run(form({ ...metadata(), extension }), [], {});
    expect(found.map((i) => i.message).filter((m) => /Questionnaire|artifact/.test(m))).toEqual([]);
  });

  it('keeps a character and a line end that fall where a value is cut', () => {
    expect(load(fromFHIR(form({ description: split }))).q.description).toBe(split);
    expect(readProperties(fromFHIR(form({ description: split }))).every(([, v]) => !/[\uD800-\uDBFF]$/.test(v))).toBe(true);
    const lines = 'a'.repeat(254) + '\r\nb\u0085c';
    const { q, issues } = load(fromFHIR(form({ description: lines })));
    expect(q.description).toBe('a'.repeat(254) + '\nbc');
    expect(issues).toEqual([]);
  });

  it('joins the parts in their order and leaves out what an edit left behind', () => {
    const full = 'o'.repeat(255);
    expect(load(writeWorkbook(sheets(), [['fhir.description~2', 'tail'], ['fhir.description', full]])).q.description).toBe(full + 'tail');
    for (const properties of [[['fhir.description', 'New text.'], ['fhir.description~2', full]], [['fhir.description', full], ['fhir.description~3', 'x']]]) {
      const { q, issues } = load(writeWorkbook(sheets(), properties));
      expect(q.description).toBe(properties[0][1]);
      expect(issues.map((i) => i.message)).toEqual([expect.stringContaining('leftover parts')]);
    }
  });

  it('makes the line ends of an edited value one kind', () => {
    expect(load(writeWorkbook(sheets(), [['fhir.description', 'a\r\nb\rc']])).q.description).toBe('a\nb\nc');
    expect(load(writeWorkbook(sheets(), [['fhir.date', '2026-13-01']])).q.date).toBeUndefined();
  });

  it('warns about a narrative someone wrote, not the one the builder generates, and about an id FHIR does not allow', async () => {
    const validator = new XLSFormCompatValidator();
    validator.enabled = true;
    const said = async (extra) => (await validator._run(form(extra), [], {})).map((i) => i.message).join('\n');
    expect(await said({ text: { status: 'generated', div: '<div/>' } })).not.toMatch(/narrative/);
    expect(await said({ text: { status: 'additional', div: '<div/>' } })).toMatch(/narrative/);
    expect(await said({ id: 'my_form' })).toMatch(/not a valid FHIR id/);
    expect(await said({ id: 'my-form' })).not.toMatch(/valid FHIR id/);
  });

  it('leaves out, and reports, a value that would not be valid FHIR', () => {
    const bad = [['fhir.id', 'my id !'], ['fhir.approvalDate', '2026-01-05T10:00:00Z'], ['fhir.jurisdiction', '[]'], ['fhir.meta', '{}'],
      ['fhir._title', '{"extension":"x"}'], ['fhir.title', 'My form'], ['fhir.extension', `[{"url":"${FHIR.replaces}","extension":"x"}]`]];
    const { q, issues } = load(writeWorkbook(sheets(), bad));
    for (const field of ['id', 'approvalDate', 'jurisdiction', 'meta', '_title']) expect(q[field], field).toBeUndefined();
    expect(q.extension.map((e) => e.url)).not.toContain(FHIR.replaces);
    expect(issues).toHaveLength(6);
  });

  it('keeps what the questionnaire replaces, and does not write the placeholder id', () => {
    const extension = [{ url: FHIR.replaces, valueCanonical: 'http://example.org/old' }];
    expect(load(fromFHIR(form({ extension }))).q.extension).toEqual(expect.arrayContaining(extension));
    expect(readProperties(fromFHIR(form({ id: 'logic-builder-export' })))).toEqual([]);
  });

  it('reads a yes/no property, and says nothing for a damaged properties part', () => {
    const files = Object.fromEntries(readZip(writeWorkbook(sheets(), [['fhir.experimental', 'x']])));
    const xml = bytesToText(files['docProps/custom.xml']);
    files['docProps/custom.xml'] = xml.replace('<vt:lpwstr>x</vt:lpwstr>', '<vt:bool>1</vt:bool>');
    expect(load(writeZip(files)).q.experimental).toBe(true);
    files['docProps/custom.xml'] = '<Properties>';
    expect(load(writeZip(files)).q.description).toBeUndefined();
  });

  it('writes no properties for a form without metadata', () => {
    expect(readZip(fromFHIR({ resourceType: 'Questionnaire', title: 'T', item: [] })).has('docProps/custom.xml')).toBe(false);
  });

  it('reports a property it cannot read and ignores other people\'s', () => {
    const { q, issues } = load(writeWorkbook(sheets(), [['fhir.status', 'final'], ['fhir.identifier', 'X-1'], ['fhir.subjectType', '[1]'], ['fhir.nonsense', 'n'], ['Department', 'HR']]));
    expect(q.status).toBe('draft');
    expect(q.identifier).toBeUndefined();
    expect(q.subjectType).toBeUndefined();
    expect(issues.map((i) => i.message.match(/"(.*?)"/)[1])).toEqual(['fhir.status', 'fhir.identifier', 'fhir.subjectType', 'fhir.nonsense']);
  });

  it('drops the title translations once the title was changed on the sheet', () => {
    const _title = { extension: [{ url: 'x', valueString: 'Mon formulaire' }] };
    const properties = readProperties(fromFHIR(form({ _title })));
    expect(load(writeWorkbook(sheets(), properties)).q._title).toEqual(_title);
    expect(load(writeWorkbook(sheets('Another form'), properties)).q._title).toBeUndefined();
  });
});

describe('XLSForm metadata and the stored original', () => {
  const saved = fromFHIR(form(), { embedOriginal: true });
  const originalAfter = (change) => restoreOriginal(parseXlsform(writeWorkbook(readWorkbook(saved), change(readProperties(saved)))).original, []);

  it('uses the original while the properties are as written, reordered, joined by others or all lost', () => {
    for (const change of [(p) => p, (p) => [...p].reverse(), (p) => [['Department', 'HR'], ...p], () => []]) {
      expect(originalAfter(change)).toEqual(form());
    }
  });

  it('does not use it once a property was edited or removed', () => {
    expect(originalAfter((p) => p.map(([n, v]) => [n, n === 'fhir.publisher' ? 'Other' : v]))).toBeNull();
    expect(originalAfter((p) => p.filter(([n]) => n !== 'fhir.publisher'))).toBeNull();
  });
});
