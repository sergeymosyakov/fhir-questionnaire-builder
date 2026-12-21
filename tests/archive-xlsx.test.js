// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readZip, writeZip, bytesToText } from '../js/core/archive.js';
import { readWorkbook, writeWorkbook, rowsToObjects } from '../js/fhir/converters/xlsform/xlsx.js';

describe('archive wrapper', () => {
  it('round-trips files', () => {
    const zip = writeZip({ 'a.txt': 'héllo', 'dir/b.bin': new Uint8Array([1, 2, 3]) });
    const files = readZip(zip);
    expect(bytesToText(files.get('a.txt'))).toBe('héllo');
    expect([...files.get('dir/b.bin')]).toEqual([1, 2, 3]);
  });
  it('rejects data that is not a zip', () => {
    expect(() => readZip(new Uint8Array([1, 2, 3, 4]))).toThrow();
  });
  it('is the only module that imports the zip library', () => {
    const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    const offenders = walk('js').filter((f) => f.endsWith('.js') && f !== join('js', 'core', 'archive.js') && /fflate/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});

describe('xlsx reader/writer', () => {
  const sheets = [
    { name: 'survey', rows: [['type', 'name', 'label'], ['text', 'q1', 'A & B <tag> "quoted"'], ['', '', ''], ['integer', 'q2', '  spaced  ']] },
    { name: 'choices', rows: [['list_name', 'name', 'label'], ['yn', 'yes', 'Yes']] },
  ];
  it('round-trips text cells and sheet order', () => {
    const back = readWorkbook(writeWorkbook(sheets));
    expect(back.map((s) => s.name)).toEqual(['survey', 'choices']);
    expect(back[0].rows[1]).toEqual(['text', 'q1', 'A & B <tag> "quoted"']);
    expect(back[0].rows[3][2]).toBe('  spaced  ');
    expect(back[1].rows[1]).toEqual(['yn', 'yes', 'Yes']);
  });
  it('rowsToObjects keys by lower-cased header and drops blank rows', () => {
    const { header, rows } = rowsToObjects([['Type', ' Name '], ['text', 'a'], ['', ''], ['integer', 'b']]);
    expect(header).toEqual(['type', 'name']);
    expect(rows.map((r) => [r.type, r.name, r.__row])).toEqual([['text', 'a', 2], ['integer', 'b', 4]]);
  });
  it('reads shared strings, booleans and numbers like Excel writes them', () => {
    const files = {
      '[Content_Types].xml': '<Types/>',
      'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="survey" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="/xl/worksheets/sheet1.xml"/></Relationships>',
      'xl/sharedStrings.xml': '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>type</t></si><si><r><t>te</t></r><r><t>xt</t></r></si></sst>',
      'xl/worksheets/sheet1.xml': '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="b"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>2.5</v></c></row></sheetData></worksheet>',
    };
    const [s] = readWorkbook(writeZip(files));
    expect(s.rows[0]).toEqual(['type', '', 'TRUE']);
    expect(s.rows[1]).toEqual(['text', '2.5']);
  });
  it('rejects a zip that is not a workbook', () => {
    expect(() => readWorkbook(writeZip({ 'x.txt': 'x' }))).toThrow(/not an .xlsx/);
  });
});
