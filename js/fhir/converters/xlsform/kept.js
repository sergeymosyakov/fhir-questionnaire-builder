// ── The FHIRPath a cell was written from, beside the cell: the import takes it back while the cell is unchanged ──
import { FHIR } from '../../urls/fhir.js';

export const KEPT = { calculation: 'fhir_calculation', relevant: 'fhir_relevant', name: 'fhir_linkid', constraint: 'fhir_constraint', initial: 'fhir_initial' };

export const keptText = (cell, source) => JSON.stringify({ cell, ...source });

/** What was kept for this cell, or null when there is nothing or the cell was edited. */
export function keptFor(json, cell) {
  try {
    const kept = json ? JSON.parse(json) : null;
    return kept && kept.cell === (cell ?? '') ? kept : null;
  } catch { return null; }
}

/** Puts back the linkIds XLSForm could not hold: `names` maps the name in the file to the original. */
export function restoreNames(q, names) {
  if (!names.size) return q;
  const inText = (text) => text.replace(/(linkId\s*=\s*')([^']+)(')/g, (all, a, id, b) => (names.has(id) ? a + names.get(id) + b : all));
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return undefined;
    for (const key of ['linkId', 'question']) if (names.has(node[key])) node[key] = names.get(node[key]);
    if (typeof node.expression === 'string') node.expression = inText(node.expression);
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
