// @vitest-environment jsdom
// A workbook that carries the original questionnaire gives it back while its sheets are not edited.
import { describe, it, expect } from 'vitest';
import { parseXlsform, fromFHIR } from '../js/fhir/converters/xlsform/index.js';
import { readWorkbook, writeWorkbook } from '../js/fhir/converters/xlsform/xlsx.js';
import { restoreOriginal } from '../js/fhir/converters/stored-original.js';

const original = () => ({
  resourceType: 'Questionnaire', status: 'active', url: 'http://example.org/q', title: 'Intake',
  item: [
    { linkId: 'name', type: 'string', text: 'Name', prefix: '1.' },
    { linkId: 'note', type: 'display', text: 'Read carefully _x0041_ \uFFFE' },
    { linkId: 'smoker', type: 'boolean', text: 'Do you smoke?' },
  ],
});
const save = (q = original()) => fromFHIR(q, { embedOriginal: true });
const load = (bytes) => { const issues = []; const q = restoreOriginal(parseXlsform(bytes).original, issues); return { q, issues }; };
const rewrite = (change) => { const sheets = readWorkbook(save()).map((s) => ({ ...s, rows: s.rows.map((r) => [...r]) })); change(sheets); return writeWorkbook(sheets); };
const sheet = (sheets, name) => sheets.find((s) => s.name === name);

describe('XLSForm with the original questionnaire', () => {
  it('is restored exactly when the workbook was not edited', () => {
    const { q, issues } = load(save());
    expect(q).toEqual(original());
    expect(issues.map((i) => i.severity)).toEqual(['info']);
  });

  it('is not stored unless asked for', () => {
    expect(parseXlsform(fromFHIR(original())).original).toBeUndefined();
  });

  it('is not an unread sheet of the workbook', () => {
    expect(parseXlsform(save()).skippedSheets).toEqual([]);
  });

  it('survives a rewrite that only pads rows and changes line ends', () => {
    expect(load(rewrite((s) => { sheet(s, 'survey').rows[0].push('', ''); sheet(s, 'survey').rows.push([], ['']); })).q).toEqual(original());
  });

  it('gives back control characters pasted from Windows text', () => {
    const q = original();
    q.item[0].text = 'don\u0092t \u007f \u009f';
    expect(load(save(q)).q).toEqual(q);
  });

  it('is kept whole when it is longer than a cell', () => {
    const q = original();
    q.item[0].text = 'long \u{1F600}'.repeat(12000);
    expect(load(save(q)).q).toEqual(q);
  });

  it.each([
    ['a label', (s) => { const r = sheet(s, 'survey').rows.find((x) => x.includes('Name')); r[r.indexOf('Name')] = 'Full name'; }],
    ['a removed row', (s) => { sheet(s, 'survey').rows.pop(); }],
    ['a new column', (s) => { sheet(s, 'survey').rows[0].push('hint'); }],
    ['the form title', (s) => { const r = sheet(s, 'settings').rows[1]; r[0] = `${r[0]}!`; }],
    ['an added sheet', (s) => { s.push({ name: 'mine', rows: [['x']] }); }],
  ])('is not used after an edit of %s, with a warning', (_, change) => {
    const { q, issues } = load(rewrite(change));
    expect(q).toBeNull();
    expect(issues[0]).toMatchObject({ severity: 'warning', message: expect.stringMatching(/was edited/) });
  });

  it('says so when the stored original is damaged', () => {
    const { q, issues } = load(rewrite((s) => { sheet(s, 'fhir_original').rows[2][0] = '{broken'; }));
    expect(q).toBeNull();
    expect(issues[0].message).toMatch(/damaged/);
  });
});
