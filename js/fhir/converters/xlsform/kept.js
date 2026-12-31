// ── The FHIRPath a cell was written from, beside the cell: the import takes it back while the cell is unchanged ──
import { FHIR } from '../../urls/fhir.js';
import { isEndRow } from './types.js';
import { quotedId } from '../formula/text.js';

export const KEPT = { calculation: 'fhir_calculation', relevant: 'fhir_relevant', name: 'fhir_linkid', constraint: 'fhir_constraint', initial: 'fhir_initial', readOnly: 'fhir_read_only' };

export const keptText = (cell, source) => JSON.stringify({ cell, ...source });

/** A cell as the file reader gives it back: ends trimmed, one kind of line end. */
export const asRead = (v) => String(v ?? '').replace(/\r\n?/g, '\n').trim();

/** The other cells of a row (every language) a kept value was made from, beside the one that holds it. */
export const otherCells = (row, bases) => JSON.stringify(Object.entries(row)
  .map(([column, v]) => [column.toLowerCase(), asRead(v)])
  .filter(([column, v]) => v !== '' && bases.includes(column.split('::')[0]))
  .sort(([a], [b]) => (a < b ? -1 : 1)));

const ALSO = { [KEPT.constraint]: ['constraint_message'] };

/** Ties every kept value of a finished row to the row's name, so a copied row does not take it along. */
export function stampRow(row, columns) {
  for (const column of columns) {
    if (!row[column]) continue;
    row[column] = JSON.stringify({ ...JSON.parse(row[column]), row: row.name, ...(ALSO[column] ? { also: otherCells(row, ALSO[column]) } : {}) });
  }
}

/** What was kept for this cell, or null when there is nothing, the cell was edited or the row is another one. */
export function keptFor(json, cell, row, column) {
  try {
    const kept = json ? JSON.parse(json) : null;
    if (!kept || asRead(kept.cell) !== asRead(cell) || kept.row !== row?.name) return null;
    return ALSO[column] && kept.also !== otherCells(row, ALSO[column]) ? null : kept;
  } catch { return null; }
}

/** The linkIds XLSForm could not hold, of the rows still named as written: name in the file → original. */
export function keptNames(rows) {
  const names = new Map();
  for (const r of rows) {
    try {
      const kept = r[KEPT.name] ? JSON.parse(r[KEPT.name]) : null;
      if (kept?.row === r.name && typeof kept.id === 'string') names.set(r.name, kept.id);
    } catch { /* not ours */ }
  }
  return names;
}

const LINK_ID = /(linkId\s*=\s*')((?:\\.|[^'\\])+)(')/g; // a linkId with an apostrophe is written \'
const unquoted = (id) => id.replace(/\\(.)/g, '$1');
export const linkIdsIn = (text) => [...String(text ?? '').matchAll(LINK_ID)].map((m) => unquoted(m[2]));
const renameIn = (text, names) => text.replace(LINK_ID, (all, a, id, b) => (names.has(unquoted(id)) ? a + quotedId(names.get(unquoted(id))) + b : all));
const parsed = (text) => { try { return JSON.parse(text); } catch { return null; } };

/** A row renamed in the file keeps what was kept beside its cells: the old name is on no row, and one row carries it. */
export function adoptRenamed(rows, columns) {
  const names = new Set(rows.filter((r) => !isEndRow(r)).map((r) => r.name)); // an end row may still say the old name
  const carriers = new Map(); // old name → the rows that carry it now
  // the column of a linkId the file could not hold says which row it was, too
  for (const r of rows) for (const column of [...columns, KEPT.name]) {
    const was = parsed(r[column])?.row;
    if (typeof was === 'string' && r.name && was !== r.name && !names.has(was)) carriers.set(was, (carriers.get(was) ?? new Set()).add(r.name));
  }
  const renamed = new Map([...carriers].filter(([, to]) => to.size === 1).map(([was, to]) => [was, [...to][0]]));
  if (!renamed.size) return rows;
  // expressions name a question by its linkId, which the file may hold under another name
  for (const r of rows) {
    const kept = parsed(r[KEPT.name]);
    if (typeof kept?.id === 'string' && renamed.has(kept.row) && !names.has(kept.id)) renamed.set(kept.id, renamed.get(kept.row));
  }
  // the cells stay as compared; the expressions kept beside them follow the new names
  const follow = (value, key) => {
    if (typeof value === 'string') return key === 'cell' || key === 'also' ? value : key === 'question' && renamed.has(value) ? renamed.get(value) : renameIn(value, renamed);
    if (Array.isArray(value)) return value.map((v) => follow(v));
    return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, follow(v, k)])) : value;
  };
  return rows.map((r) => {
    const out = { ...r };
    for (const column of columns) {
      const kept = parsed(r[column]);
      if (kept && typeof kept === 'object') out[column] = JSON.stringify({ ...follow(kept), ...(renamed.get(kept.row) === r.name ? { row: r.name } : {}) });
    }
    return out;
  });
}

/** Puts them back: `names` maps the name in the file to the original. */
export function restoreNames(q, names) {
  if (!names.size) return q;
  const inText = (text) => renameIn(text, names);
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return undefined;
    for (const key of ['linkId', 'question']) if (names.has(node[key])) node[key] = names.get(node[key]);
    if (typeof node.expression === 'string') node.expression = inText(node.expression);
    if (node.url === 'expression' && typeof node.valueString === 'string') node.valueString = inText(node.valueString); // a rule
    return Object.values(node).forEach(walk);
  };
  walk(q.item);
  walk(q.extension);
  return q;
}

// ── The score of an answer option (ordinalValue / itemWeight), a column of the choices sheet ──
export const WEIGHT_COLUMN = 'fhir_weight';
const WEIGHTS = [FHIR.ordinalValue, FHIR.itemWeight];

/** The score of an answerOption as a cell, or ''. */
export function weightCell(option) {
  for (const [on, list] of [['coding', option.valueCoding?.extension], ['option', option.extension]]) {
    const e = list?.find((x) => WEIGHTS.includes(x.url) && Number.isFinite(x.valueDecimal));
    if (e) return `${on === 'coding' ? '' : 'option:'}${e.url === FHIR.itemWeight ? 'weight:' : ''}${e.valueDecimal}`;
  }
  return '';
}

/** Puts the score of a choices row back on its answerOption. */
export function applyWeight(option, cell) {
  const found = /^(option:)?(weight:)?(-?[\d.]+(e-?\d+)?)$/.exec(cell || '');
  if (!found || !Number.isFinite(Number(found[3]))) return option;
  const extension = [{ url: found[2] ? FHIR.itemWeight : FHIR.ordinalValue, valueDecimal: Number(found[3]) }];
  if (found[1]) option.extension = extension; else option.valueCoding.extension = extension;
  return option;
}
