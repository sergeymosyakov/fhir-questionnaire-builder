// ── Answer options with behaviour of their own ⇄ choices columns: exclusive, prefix, media, computed lists ──
import { FHIR } from '../../urls/fhir.js';
import { formulaFromFhirPath } from './formula.js';
import { keptText, keptFor, otherCells, asRead } from './kept.js';

export const OPTION_COLUMN = 'fhir_option';
export const ANSWERS_COLUMN = 'fhir_answers';
const KEPT_URLS = [FHIR.optionExclusive, FHIR.optionPrefix, FHIR.answerMedia, FHIR.answerMediaLegacy];
const NBSP = '\u00a0';

const own = (option) => (option.extension || []).filter((e) => KEPT_URLS.includes(e.url));

/** What an option's row needs beyond name and label: the prefix, the media column and the cell that brings them back. */
export function optionExtras(option) {
  const list = own(option);
  if (!list.length) return {};
  const prefix = list.find((e) => e.url === FHIR.optionPrefix)?.valueString;
  const media = list.find((e) => e.url === FHIR.answerMedia || e.url === FHIR.answerMediaLegacy)?.valueAttachment;
  const inside = /^data:/i.test(media?.url || ''); // stored in the questionnaire itself: too long for a cell
  const column = media?.url && !inside ? String(media.contentType || '').split('/')[0] : '';
  const col = ['image', 'audio', 'video'].includes(column) ? column : '';
  const kept = inside ? list.filter((e) => e.url !== FHIR.answerMedia && e.url !== FHIR.answerMediaLegacy) : list;
  return { prefix, media: col ? { col, url: media.url } : null, inside, cell: kept.length ? JSON.stringify({ extension: kept, ...(col ? { col } : {}) }) : '' };
}

/** Ties the kept cell of a finished choices row to what it was made from. */
export function stampOption(row) {
  if (!row[OPTION_COLUMN]) return;
  const kept = JSON.parse(row[OPTION_COLUMN]);
  row[OPTION_COLUMN] = JSON.stringify({ ...kept, name: row.name, labels: otherCells(row, ['label']), ...(kept.col ? { file: String(row[kept.col] ?? '') } : {}) });
}

export const withPrefix = (label, prefix) => (prefix ? `${prefix}${NBSP}${label}` : label);

/** The kept option cell: its extensions, and the media column the export filled. */
function readCell(cell) {
  try {
    const kept = cell ? JSON.parse(cell) : null;
    return kept && Array.isArray(kept.extension) ? { ...kept, extension: kept.extension.filter((e) => KEPT_URLS.includes(e?.url)) } : null;
  } catch { return null; }
}

const isMedia = (e) => e.url === FHIR.answerMedia || e.url === FHIR.answerMediaLegacy;

/** The code a choices row had when its cell was kept, if it has another one now. */
export function renamedOption(row) {
  const was = readCell(row[OPTION_COLUMN])?.name;
  return typeof was === 'string' && asRead(was) !== asRead(row.name) ? was : null;
}

/** The media column the kept cell speaks for, while the file name in it is the written one. */
export function mediaColumnOf(row) {
  const kept = readCell(row[OPTION_COLUMN]);
  return asRead(kept?.name) === asRead(row.name) && kept.col && asRead(row[kept.col]) === asRead(kept.file) ? kept.col : undefined;
}

export function applyOption(option, row) {
  const kept = readCell(row[OPTION_COLUMN]);
  if (!kept || asRead(kept.name) !== asRead(row.name)) return option;
  const sameLabel = kept.labels === otherCells(row, ['label']);
  const sameFile = !kept.col || asRead(row[kept.col]) === asRead(kept.file);
  const list = kept.extension.filter((e) => (e.url !== FHIR.optionPrefix || sameLabel) && (!isMedia(e) || sameFile));
  if (!list.length) return option;
  option.extension = [...(option.extension || []), ...list];
  const prefix = list.find((e) => e.url === FHIR.optionPrefix)?.valueString;
  const coding = option.valueCoding;
  if (prefix && coding?.display?.startsWith(prefix + NBSP)) coding.display = coding.display.slice(prefix.length + 1);
  return option;
}

const isExclusive = (o) => o.extension?.some((e) => e.url === FHIR.optionExclusive && e.valueBoolean);
// the name the option has in the choices sheet
const nameOf = (o) => (o.valueCoding ? o.valueCoding.code || o.valueCoding.display : o.valueString ?? o.valueInteger ?? o.valueDecimal ?? o.valueDate ?? o.valueTime);
const exclusivePart = (name) => {
  const text = String(name ?? '');
  const quote = !text.includes("'") ? "'" : !text.includes('"') ? '"' : '';
  return text && quote ? `not(selected(., ${quote}${text}${quote}) and count-selected(.) > 1)` : '';
};

/** "Nothing else beside this one", as constraint parts. */
export const exclusiveParts = (item) => (item.repeats ? item.answerOption || [] : [])
  .filter(isExclusive).map((o) => exclusivePart(nameOf(o))).filter(Boolean);

/** An option whose part was taken out of the constraint cell is no longer exclusive. */
export function dropClearedExclusives(item, constraint) {
  for (const o of item.repeats ? item.answerOption || [] : []) {
    const part = isExclusive(o) && exclusivePart(nameOf(o));
    if (!part || String(constraint || '').includes(part)) continue;
    o.extension = o.extension.filter((e) => e.url !== FHIR.optionExclusive);
    if (!o.extension.length) delete o.extension;
  }
}

/** Splits at `separator` outside quotes and brackets. */
function split(text, separator) {
  const parts = [];
  let depth = 0, quoted = false, from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '\\') i++; else quoted = c !== "'"; } else if (c === "'") quoted = true;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === separator && !depth) { parts.push(text.slice(from, i)); from = i + 1; }
  }
  return [...parts, text.slice(from)].map((p) => p.trim());
}

/** The literals of an `iif(…)` tree of unions, each with the conditions it takes: [{ value, path: [[condition, wanted]] }]. */
function leaves(text, path) {
  const iif = /^iif\((.*)\)$/s.exec(text);
  if (iif) {
    const [condition, yes, no, ...more] = split(iif[1], ',');
    if (more.length || yes === undefined) return null;
    const first = leaves(yes, [...path, [condition, true]]);
    const second = no === undefined ? [] : leaves(no, [...path, [condition, false]]);
    return first && second ? [...first, ...second] : null;
  }
  const found = split(text, '|').map((part) => /^'((?:\\.|[^'\\])*)'$/.exec(part)?.[1]);
  return found.every((v) => v !== undefined && !/['\\]/.test(v)) ? found.map((value) => ({ value, path })) : null;
}

/** An answerExpression that picks among literals: every literal is a choice, and a choice_filter offers it. */
export function computedChoices(expression, fp, ctx) {
  const found = leaves(String(expression?.expression || '').trim(), []);
  if (!found || (expression.language && expression.language !== 'text/fhirpath')) return null;
  const when = new Map();
  for (const { value, path } of found) {
    const parts = path.map(([condition, wanted]) => {
      const made = formulaFromFhirPath(condition, fp, { ...ctx, condition: true });
      return made && (wanted ? `(${made})` : `not(${made})`);
    });
    if (parts.some((p) => !p)) return null;
    when.set(value, [...(when.get(value) ?? []), parts.join(' and ')]);
  }
  const filter = [...when].map(([value, ways]) => (ways.includes('') ? `name = '${value}'` : `(name = '${value}' and ${ways.length > 1 ? `(${ways.map((w) => `(${w})`).join(' or ')})` : ways[0]})`)).join(' or ');
  return { options: [...when.keys()].map((value) => ({ name: value, label: value })), filter };
}

export const keptAnswers = (filter, expression, names) => keptText(filter, { expression: expression.expression, language: expression.language, names });

/** The expression a computed list came from, while its filter and its choices are as written. */
export function restoredAnswers(row, choices) {
  const kept = keptFor(row[ANSWERS_COLUMN], row.choice_filter, row);
  if (!kept?.expression || !Array.isArray(kept.names)) return null;
  const untouched = choices.length === kept.names.length && choices.every((c, i) => c.name === kept.names[i]
    && Object.entries(c).every(([column, v]) => column.split('::')[0] !== 'label' || v === '' || v === c.name));
  return untouched ? kept : null;
}
