// XLSForm: cells as Excel writes them, spellings that were ignored, and settings the export report left out.
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { writeWorkbook, readWorkbook } from '../js/fhir/converters/xlsform/xlsx.js';
import { parseXlsform } from '../js/fhir/converters/xlsform/parse.js';
import { toFHIR } from '../js/fhir/converters/xlsform/to-fhir.js';
import { XLSFormCompatValidator } from '../js/fhir/validators/xlsform-compat.js';
import { writeZip, readZip, bytesToText } from '../js/core/archive.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const load = (survey, choices = [['list_name', 'name', 'label']]) => toFHIR(parseXlsform(writeWorkbook([{ name: 'survey', rows: survey }, { name: 'choices', rows: choices }])), {});

describe('XLSForm cells', () => {
  const sheetWith = (cells) => {
    const files = Object.fromEntries(readZip(writeWorkbook([{ name: 'survey', rows: [['a']] }])));
    files['xl/worksheets/sheet1.xml'] = bytesToText(files['xl/worksheets/sheet1.xml']).replace(/<sheetData>.*<\/sheetData>/, `<sheetData><row r="1">${cells}</row></sheetData>`);
    return readWorkbook(writeZip(files))[0].rows[0];
  };

  it('decodes _x000D_ and keeps a text that only looks like it', () => {
    expect(sheetWith('<c r="A1" t="inlineStr"><is><t>one_x000D_\ntwo</t></is></c>')).toEqual(['one\ntwo']);
    expect(readWorkbook(writeWorkbook([{ name: 'survey', rows: [['_x000D_']] }]))[0].rows[0]).toEqual(['_x000D_']);
  });

  it('reads a number as Excel shows it', () => {
    expect(sheetWith('<c r="A1"><v>1.1000000000000001</v></c><c r="B1"><v>2.2000000000000002</v></c><c r="C1"><v>12345678901234567890</v></c>')).toEqual(['1.1', '2.2', '12345678901234567890']);
  });

  it('accepts "readonly" and "select one"', () => {
    const q = load([['type', 'name', 'label', 'readonly'], ['text', 'a', 'A', 'yes'], ['select one l', 'b', 'B', '']], [['list_name', 'name', 'label'], ['l', 'x', 'X']]);
    expect(q.item[0].readOnly).toBe(true);
    expect(q.item[1].type).toBe('choice');
  });
});

describe('XLSForm export report', () => {
  it('names code systems, a read-only condition and disabled display; scores have a column', async () => {
    const q = { resourceType: 'Questionnaire', item: [{
      linkId: 'a', text: 'A', type: 'choice', disabledDisplay: 'protected',
      _readOnly: { extension: [{ url: FHIR.cqfExpression, valueExpression: { language: 'text/fhirpath', expression: 'true' } }] },
      answerOption: [{ extension: [{ url: FHIR.ordinalValue, valueDecimal: 1 }], valueCoding: { system: 'http://loinc.org', code: 'x' } }],
    }] };
    const text = (await new XLSFormCompatValidator()._run(q)).map((i) => i.message).join('\n');
    for (const what of ['code system', 'read-only condition', 'disabled display']) expect(text).toContain(what);
    expect(text).not.toContain('scores');
  });
});
