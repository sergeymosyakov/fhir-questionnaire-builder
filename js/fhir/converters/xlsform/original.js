// ── The original Questionnaire in a workbook: a hidden sheet, with the fingerprint of the other sheets ──
import { fingerprintOfValue, storable } from '../stored-original.js';

export const ORIGINAL_SHEET = 'fhir_original';
const CHUNK = 30000; // below the 32,767 characters a cell holds
const NOTICE = 'This sheet keeps the original FHIR questionnaire of the FHIR Questionnaire Builder. Do not edit it.';

const isOriginal = (sheet) => String(sheet.name).trim().toLowerCase() === ORIGINAL_SHEET;

// trailing empty cells and rows, and the kind of line end, say nothing: a spreadsheet program may change them on save
function contentOf(rows) {
  const out = rows.map((cells) => {
    let end = cells.length;
    while (end && (cells[end - 1] ?? '') === '') end--;
    return cells.slice(0, end).map((c) => String(c ?? '').replace(/\r\n?/g, '\n'));
  });
  while (out.length && !out.at(-1).length) out.pop();
  return out;
}

export const fingerprintOf = (sheets) => fingerprintOfValue(sheets.filter((s) => !isOriginal(s)).map((s) => [s.name, contentOf(s.rows)]));
// only ours, in any order: a program may add its own properties or reorder them
const ours = (properties) => properties.filter(([name]) => name.startsWith('fhir.')).map(([name, text]) => [name, text.replace(/\r\n?/g, '\n')]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
const propertiesFingerprint = (properties) => fingerprintOfValue(ours(properties));

function chunksOf(text) {
  const out = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(at + CHUNK, text.length);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--; // a surrogate pair stays in one cell
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

/** The sheet to add to `written` (the other sheets, as a reader gets them) and its document `properties`. */
export const originalSheet = (q, written, properties = []) => ({
  name: ORIGINAL_SHEET, hidden: true,
  rows: [[NOTICE], [fingerprintOf(written), propertiesFingerprint(properties)], ...chunksOf(storable(q)).map((c) => [c])],
});

/** { json, untouched } of a workbook that carries an original; `readAll` gives all its sheets. */
export function storedIn(sheet, readAll, properties = []) {
  if (!sheet) return undefined;
  const [, [fingerprint, ofProperties] = [], ...chunks] = sheet.rows;
  let untouched = false;
  try { untouched = fingerprint === fingerprintOf(readAll()); } catch { /* a sheet that cannot be read counts as an edit */ }
  // properties that are all gone were lost by a program, not edited: the original still says what the sheets say
  if (untouched && ours(properties).length) untouched = ofProperties === propertiesFingerprint(properties);
  return { json: chunks.map((r) => r[0] ?? '').join(''), untouched, fingerprint };
}
