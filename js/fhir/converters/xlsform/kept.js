// ── The FHIRPath a cell was written from, beside the cell: the import takes it back while the cell is unchanged ──
import { FHIR } from '../../urls/fhir.js';

export const KEPT = { calculation: 'fhir_calculation', relevant: 'fhir_relevant', name: 'fhir_linkid', constraint: 'fhir_constraint', initial: 'fhir_initial' };

export const keptText = (cell, source) => JSON.stringify({ cell, ...source });

/** The other cells of a row (every language) a kept value was made from, beside the one that holds it. */
export const otherCells = (row, bases) => JSON.stringify(Object.entries(row)
  .map(([column, v]) => [column.toLowerCase(), String(v ?? '')])
  .filter(([column, v]) => v !== '' && bases.includes(column.split('::')[0]))
  .sort(([a], [b]) => (a < b ? -1 : 1)));

const ALSO = { [KEPT.constraint]: ['constraint_message'] };

/** Ties every kept value of a finished row to the row's name, so a renamed or copied row does not take it along. */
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
    if (!kept || kept.cell !== (cell ?? '') || kept.row !== row?.name) return null;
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

/** Puts them back: `names` maps the name in the file to the original. */
export function restoreNames(q, names) {
  if (!names.size) return q;
  const inText = (text) => text.replace(/(linkId\s*=\s*')([^']+)(')/g, (all, a, id, b) => (names.has(id) ? a + names.get(id) + b : all));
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
