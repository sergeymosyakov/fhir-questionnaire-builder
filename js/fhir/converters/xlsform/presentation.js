// ── How a question looks ⇄ appearance and hint, with the original settings kept beside them ──
import { FHIR } from '../../urls/fhir.js';
import { asRead } from './kept.js';

export const ITEM_COLUMN = 'fhir_item';
const URLS = [FHIR.itemControl, FHIR.choiceOrientation, FHIR.unit, FHIR.unitOption, FHIR.unitValueSet, FHIR.entryFormat, FHIR.entryFormatSdc, FHIR.supportLink, FHIR.columnCount, FHIR.collapsible, FHIR.choiceColumn, FHIR.shortText, FHIR.displayCategory, FHIR.openLabel];

// what each cell stands for: an edited cell takes these with it
const BY_APPEARANCE = [FHIR.itemControl, FHIR.choiceOrientation, FHIR.columnCount];
const UNITS = [FHIR.unit, FHIR.unitOption, FHIR.unitValueSet];
const OCCURS = [FHIR.minOccurs, FHIR.maxOccurs]; // kept while the file gives no number of its own
const BY_HINT = [FHIR.unit, FHIR.unitOption, FHIR.entryFormat, FHIR.entryFormatSdc];
const LAYOUT = /^(minimal|likert|columns(-.+)?)$/;

const find = (item, url) => item.extension?.find((e) => e.url === url);
const controlOf = (item) => find(item, FHIR.itemControl)?.valueCodeableConcept?.coding?.[0]?.code;

/** Adds the XLSForm equivalents to the row and keeps the settings; `plainHint` says the row has no hint of its own,
 *  `unitBeside` that the unit has a row of its own. */
export function writePresentation(item, row, plainHint, unitBeside = false) {
  const list = (item.extension || []).filter((e) => URLS.includes(e.url) || (OCCURS.includes(e.url) && !row.repeat_count));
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
  const hint = plainHint ? (!unitBeside && (unit?.display || unit?.code)) || format || '' : '';
  if (hint) row.hint = hint;
  row[ITEM_COLUMN] = JSON.stringify({ extension: list, appearance: row.appearance, type: row.type, added, ...(hint ? { hint } : {}), ...(unitBeside ? { unitBeside } : {}) });
  return true;
}

/** The row's type was renamed after the column was written (a list got its final name). */
export function retype(row) {
  if (row[ITEM_COLUMN]) row[ITEM_COLUMN] = JSON.stringify({ ...JSON.parse(row[ITEM_COLUMN]), type: row.type });
}

/** What the column brings back, and which cells are still the ones the export wrote. */
export function readPresentation(row) {
  try {
    const kept = row[ITEM_COLUMN] ? JSON.parse(row[ITEM_COLUMN]) : null;
    if (!Array.isArray(kept?.extension) || kept.row !== row.name || kept.type !== row.type) return null;
    const now = String(row.appearance || '').split(/\s+/).filter(Boolean);
    const was = String(kept.appearance || '').split(/\s+/).filter(Boolean);
    // the layout words are as written: none taken away, none added
    const appearance = was.filter((w) => LAYOUT.test(w)).join(' ') === now.filter((w) => LAYOUT.test(w)).join(' ');
    const hint = !!kept.hint && asRead(row.hint) === asRead(kept.hint);
    const extension = kept.extension.filter((e) => (URLS.includes(e?.url) || (OCCURS.includes(e?.url) && !row.repeat_count)) && (appearance || !BY_APPEARANCE.includes(e.url)) && (!kept.hint || hint || !BY_HINT.includes(e.url) || (kept.unitBeside && UNITS.includes(e.url))));
    const own = now.filter((w) => !kept.added?.includes(w)).join(' ');
    return { extension, appearance, own, hint };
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
