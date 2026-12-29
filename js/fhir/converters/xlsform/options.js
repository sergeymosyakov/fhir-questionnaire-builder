// ── Answer options with behaviour of their own ⇄ choices columns: exclusive, prefix, media, computed lists ──
import { FHIR } from '../../urls/fhir.js';
import { formulaFromFhirPath } from './formula.js';
import { keptText, keptFor } from './kept.js';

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
  const column = media?.url && !/^data:/i.test(media.url) ? String(media.contentType || '').split('/')[0] : '';
  const col = ['image', 'audio', 'video'].includes(column) ? column : '';
  return { prefix, media: col ? { col, url: media.url } : null, cell: JSON.stringify({ extension: list, ...(col ? { col } : {}) }) };
}

export const withPrefix = (label, prefix) => (prefix ? `${prefix}${NBSP}${label}` : label);

/** The kept option cell: its extensions, and the media column the export filled. */
function readCell(cell) {
  try {
    const kept = cell ? JSON.parse(cell) : null;
    return kept && Array.isArray(kept.extension) ? { extension: kept.extension.filter((e) => KEPT_URLS.includes(e?.url)), col: kept.col } : null;
  } catch { return null; }
}

export const mediaColumnOf = (cell) => readCell(cell)?.col;

export function applyOption(option, cell) {
  const kept = readCell(cell);
  if (!kept?.extension.length) return option;
  option.extension = [...(option.extension || []), ...kept.extension];
  const prefix = kept.extension.find((e) => e.url === FHIR.optionPrefix)?.valueString;
  const coding = option.valueCoding;
  if (prefix && coding?.display?.startsWith(prefix + NBSP)) coding.display = coding.display.slice(prefix.length + 1);
  return option;
}

/** "Nothing else beside this one", as constraint parts. */
export const exclusiveParts = (item) => (item.repeats ? item.answerOption || [] : [])
  .filter((o) => o.extension?.some((e) => e.url === FHIR.optionExclusive && e.valueBoolean))
  .map((o) => o.valueCoding?.code ?? o.valueString)
  .filter((code) => code !== undefined && !String(code).includes("'"))
  .map((code) => `not(selected(., '${code}') and count-selected(.) > 1)`);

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

export const keptAnswers = (filter, expression) => keptText(filter, { expression: expression.expression, language: expression.language });
export const restoredAnswers = (json, filter) => { const kept = keptFor(json, filter); return kept?.expression ? kept : null; };
