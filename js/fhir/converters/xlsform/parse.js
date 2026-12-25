// ── .xlsx bytes → { survey, choices, settings, properties } ──
import { readWorkbook, readProperties, rowsToObjects } from './xlsx.js';
import { storedIn, ORIGINAL_SHEET } from './original.js';

const find = (sheets, ...names) => sheets.find((s) => names.includes(String(s.name).trim().toLowerCase()));

/** Throws when the file is not a workbook or has no survey sheet. */
export function parseXlsform(bytes) {
  const sheets = readWorkbook(bytes, ['survey', 'choices', 'settings', ORIGINAL_SHEET]);
  const survey = find(sheets, 'survey');
  if (!survey) throw new Error('The workbook has no "survey" sheet');
  const choices  = find(sheets, 'choices');
  const settings = rowsToObjects(find(sheets, 'settings')?.rows || []);
  const surveyRows = rowsToObjects(survey.rows);
  // "readonly" is accepted as a spelling of read_only
  if (surveyRows.header.includes('readonly') && !surveyRows.header.includes('read_only')) {
    surveyRows.header = surveyRows.header.map((h) => (h === 'readonly' ? 'read_only' : h));
    surveyRows.names.read_only = 'read_only';
    for (const r of surveyRows.rows) { r.read_only = r.readonly; delete r.readonly; }
  }
  const properties = readProperties(bytes);
  return {
    original: storedIn(find(sheets, ORIGINAL_SHEET), () => readWorkbook(bytes), properties),
    properties,
    settingsDuplicates: settings.header.filter((h, i) => settings.header.indexOf(h) !== i),
    skippedSheets: sheets.skipped || [],
    settingsRowCount: settings.rows.length,
    survey:   surveyRows,
    choices:  rowsToObjects(choices?.rows || []),
    settings: settings.rows[0] || {},
  };
}
