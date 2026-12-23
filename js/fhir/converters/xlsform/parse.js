// ── .xlsx bytes → { survey, choices, settings } ──
import { readWorkbook, rowsToObjects } from './xlsx.js';
import { storedIn, ORIGINAL_SHEET } from './original.js';

const find = (sheets, ...names) => sheets.find((s) => names.includes(String(s.name).trim().toLowerCase()));

/** Throws when the file is not a workbook or has no survey sheet. */
export function parseXlsform(bytes) {
  const sheets = readWorkbook(bytes, ['survey', 'choices', 'settings', ORIGINAL_SHEET]);
  const survey = find(sheets, 'survey');
  if (!survey) throw new Error('The workbook has no "survey" sheet');
  const choices  = find(sheets, 'choices');
  const settings = rowsToObjects(find(sheets, 'settings')?.rows || []);
  return {
    original: storedIn(find(sheets, ORIGINAL_SHEET), () => readWorkbook(bytes)),
    settingsDuplicates: settings.header.filter((h, i) => settings.header.indexOf(h) !== i),
    skippedSheets: sheets.skipped || [],
    settingsRowCount: settings.rows.length,
    survey:   rowsToObjects(survey.rows),
    choices:  rowsToObjects(choices?.rows || []),
    settings: settings.rows[0] || {},
  };
}
