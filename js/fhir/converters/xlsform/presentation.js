// ── How a question looks ⇄ appearance and hint, with the original settings kept beside them ──
import { FHIR } from '../../urls/fhir.js';

export const ITEM_COLUMN = 'fhir_item';
const URLS = [FHIR.itemControl, FHIR.choiceOrientation, FHIR.unit, FHIR.unitOption, FHIR.entryFormat, FHIR.entryFormatSdc, FHIR.supportLink, FHIR.columnCount, FHIR.collapsible, FHIR.choiceColumn, FHIR.shortText, FHIR.displayCategory, FHIR.openLabel];

const find = (item, url) => item.extension?.find((e) => e.url === url);
const controlOf = (item) => find(item, FHIR.itemControl)?.valueCodeableConcept?.coding?.[0]?.code;

/** Adds the XLSForm equivalents to the row and keeps the settings; `plainHint` says the row has no hint of its own. */
export function writePresentation(item, row, plainHint) {
  const list = (item.extension || []).filter((e) => URLS.includes(e.url));
  if (!list.length) return false;
  const words = String(row.appearance || '').split(/\s+/).filter(Boolean);
  const added = [];
  const add = (word) => { if (!words.includes(word)) { words.push(word); added.push(word); } };
  if (/^select_(one|multiple) /.test(row.type)) {
    const columns = find(item, FHIR.columnCount)?.valueInteger;
    if (['autocomplete', 'lookup'].includes(controlOf(item))) add('minimal');
    else if (columns >= 2 && columns <= 10) add(`columns-${columns}`);
    else if (find(item, FHIR.choiceOrientation)?.valueCode === 'horizontal') add('columns-pack');
  }
  row.appearance = words.join(' ');
  const unit = find(item, FHIR.unit)?.valueCoding;
  const format = find(item, FHIR.entryFormat)?.valueString ?? find(item, FHIR.entryFormatSdc)?.valueString;
  const hint = plainHint ? unit?.display || unit?.code || format || '' : '';
  if (hint) row.hint = hint;
  row[ITEM_COLUMN] = JSON.stringify({ extension: list, appearance: row.appearance, added, ...(hint ? { hint } : {}) });
  return true;
}

/** What the column brings back, and which cells are still the ones the export wrote. */
export function readPresentation(row) {
  try {
    const kept = row[ITEM_COLUMN] ? JSON.parse(row[ITEM_COLUMN]) : null;
    if (!Array.isArray(kept?.extension)) return null;
    const appearance = (row.appearance || '') === kept.appearance;
    const words = String(row.appearance || '').split(/\s+/).filter((w) => w && !(appearance && kept.added?.includes(w)));
    return { extension: kept.extension.filter((e) => URLS.includes(e?.url)), appearance, own: words.join(' '), hint: !!kept.hint && row.hint === kept.hint };
  } catch { return null; }
}

/** The kept settings in place of the ones read from the cells, at the same position. */
export function restorePresentation(extensions, kept) {
  const placed = new Set();
  const out = [];
  for (const e of extensions) {
    const own = kept.extension.filter((k) => k.url === e.url);
    if (own.length) { if (!placed.has(e.url)) out.push(...own); placed.add(e.url); } else if (e.url !== FHIR.itemControl || !kept.appearance) out.push(e);
  }
  out.push(...kept.extension.filter((k) => !placed.has(k.url)));
  extensions.splice(0, extensions.length, ...out);
}
