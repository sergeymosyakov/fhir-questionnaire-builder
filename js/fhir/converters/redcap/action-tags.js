// REDCap action tags and field notes <-> FHIR item settings, shared by both converters and the export report.
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';
import { isHelp } from '../help-item.js';
export { isHelp };

/** What the import turned into FHIR settings: only those may be taken out again on export. */
export const APPLIED_EXT = APP_URL.redcapNs + 'applied';

const CALCULATES = new Set(['CALCTEXT', 'CALCDATE']);
/** The tag that calculates the value of a text field, or undefined. */
export const calcTag = (annotation) => scanTags(annotation).find((t) => CALCULATES.has(t.name) && t.args !== null);

/** Our own tag, plain text to REDCap: a calc field holds a number, the builder's question a whole one or yes / no; a text field one line. */
export const TYPE_TAG = 'FHIR-TYPE';
/** A field that asks for a variable of the questionnaire: one it declares, or one only its formulas name. */
export const VARIABLE_TAG = { declared: 'FHIR-VARIABLE', named: 'FHIR-EXTERNAL' };
/** The value of such a variable where @DEFAULT cannot hold it (brackets, both kinds of quotes, a line break), percent-encoded. */
export const VALUE_TAG = 'FHIR-VALUE';
/** Which action tags, notes, formulas and logic became FHIR settings at import. */
export const appliedOf = (item) => new Set((item.extension?.find((e) => e?.url === APPLIED_EXT)?.valueString || '').split(','));
const CALC_TYPES = new Set(['integer', 'boolean']);

const MANAGED = ['HIDDEN', 'READONLY', 'DEFAULT', 'TODAY', 'CHARLIMIT', TYPE_TAG];
const TODAY = 'today()';
const TEXTUAL = new Set(['string', 'text']);
const PIPED = /\[[^\]]+\]/; // a reference to another field or a smart variable: REDCap fills it in, this builder cannot

// the position after the parenthesis that closes the one at `open`; quotes inside arguments hide parentheses
function closeOf(text, open) {
  for (let i = open, depth = 0, quote = null; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote) quote = null; continue; }
    if ((c === '"' || c === "'") && /[=(,<>]\s*$/.test(text.slice(0, i))) quote = c; // not the apostrophe of a word
    else if (c === '(') depth++;
    else if (c === ')' && !--depth) return i + 1;
  }
  return text.length;
}

/** The action tags written in an annotation, not those among another tag's arguments (@IF(...)): { name, value, args, start, end, stop }; stop: after the arguments. */
export function scanTags(annotation) {
  const out = []; const text = annotation || '';
  const re = /@([A-Z][A-Z0-9_-]*)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'()]+))?/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const tag = { name: m[1], value: m[2] === undefined ? null : m[2].replace(/^(["'])([\s\S]*)\1$/, '$2'), args: null, start: m.index, end: re.lastIndex, stop: re.lastIndex };
    out.push(tag);
    // arguments follow their tag directly; only @IF is also written with a blank before them
    const args = (m[1] === 'IF' ? /^\s*\(/ : /^\(/).exec(text.slice(re.lastIndex));
    if (args) {
      const open = re.lastIndex + args[0].length;
      tag.stop = re.lastIndex = closeOf(text, open - 1);
      tag.args = text.slice(open, tag.stop - 1);
    }
  }
  return out;
}

// a help text and nothing else: one with a condition or settings of its own stays a field of the dictionary

const codeOf = (o) => String(o.valueCoding?.code ?? o.valueString ?? o.valueInteger ?? '');
const codingOrValue = (v) => (v.valueCoding ? String(v.valueCoding.code ?? '') : String(v.valueString ?? v.valueInteger ?? ''));

/** A @DEFAULT text as the initial answer of this item: { codes } or { value: { valueX } }; null when it does not fit. */
export function parseDefault(text, item) {
  if (text === null || text === undefined || text === '' || PIPED.test(text)) return null;
  if (item.type === 'choice') {
    const codes = item.repeats ? text.split(',').map((t) => t.trim()) : [text.trim()];
    return codes.every((c) => item.answerOption?.some((o) => codeOf(o) === c)) ? { codes: [...new Set(codes)].sort() } : null;
  }
  if (item.type === 'boolean') return text === '1' || text === '0' ? { value: { valueBoolean: text === '1' } } : null;
  if (item.type === 'integer') return /^-?\d+$/.test(text) ? { value: { valueInteger: Number(text) } } : null;
  if (item.type === 'decimal') return /^-?\d+(\.\d+)?$/.test(text) ? { value: { valueDecimal: Number(text) } } : null;
  if (TEXTUAL.has(item.type)) return { value: { valueString: text } };
  if (item.type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(text) ? { value: { valueDate: text } } : null;
  const time = item.type === 'time' && /^(\d{2}:\d{2})(:\d{2})?$/.exec(text); // REDCap writes 10:00, FHIR 10:00:00
  return time ? { value: { valueTime: time[1] + (time[2] || ':00') } } : null; // a date with time has no form both sides read
}

/** The initial answer of an item as a @DEFAULT text; undefined when it has none, null when it cannot be written. */
function defaultText(item) {
  const selected = (item.answerOption || []).filter((o) => o.initialSelected).map(codeOf);
  const initial = item.initial || [];
  if (!selected.length && !initial.length) return undefined;
  if (item.type === 'choice') {
    const codes = selected.length ? selected : initial.map(codingOrValue);
    return codes.every((c) => c && !c.includes(',')) && (item.repeats || codes.length === 1) ? codes.join(',') : null;
  }
  const v = initial[0];
  const value = v?.valueBoolean !== undefined ? (v.valueBoolean ? '1' : '0') : v?.valueString ?? v?.valueInteger ?? v?.valueDecimal ?? v?.valueDate ?? v?.valueDateTime ?? v?.valueTime;
  const text = value === undefined ? null : item.type === 'time' ? String(value).replace(/^(\d{2}:\d{2}):00$/, '$1') : String(value);
  return initial.length === 1 && text !== null && !(text.includes('"') && text.includes("'")) && !/[\r\n]/.test(text) && parseDefault(text, item) ? text : null;
}

export const isHiddenExt = (e) => (e?.url === FHIR.hidden || e?.url === FHIR.hiddenSdc) && e.valueBoolean === true;
const initialExpr = (item) => item.extension?.find((e) => e?.url === FHIR.initialExpression)?.valueExpression?.expression;

/** The action tags an item's settings call for ('' = a tag without a value), and which settings have none. isCalc: false, true, or the type of the field that calculates it. */
export function tagsOf(item, isCalc) {
  const tags = {}; const unwritten = [];
  if (item.extension?.some(isHiddenExt)) tags.HIDDEN = '';
  if ((isCalc === 'calc' && CALC_TYPES.has(item.type)) || (isCalc === 'text' && item.type === 'text')) tags[TYPE_TAG] = item.type;
  if (item.readOnly && !isCalc && item.type !== 'display') tags.READONLY = '';
  if (item.maxLength) { if (TEXTUAL.has(item.type)) tags.CHARLIMIT = String(item.maxLength); else unwritten.push('the maximum length'); }
  const expr = initialExpr(item);
  if (expr === TODAY && item.type === 'date') tags.TODAY = '';
  const value = defaultText(item);
  const tooLong = TEXTUAL.has(item.type) && value?.length > item.maxLength; // the import would not take it back
  if (typeof value === 'string' && !tooLong && !('TODAY' in tags)) tags.DEFAULT = value;
  if (value === null || tooLong || (expr && !('TODAY' in tags)) || (value !== undefined && 'TODAY' in tags)) unwritten.push('the initial value');
  return { tags, unwritten };
}

const written = (name, value) => {
  if (value === '') return `@${name}`;
  const q = value.includes('"') ? "'" : '"';
  return name === 'CHARLIMIT' ? `@${name}=${value}` : `@${name}=${q}${value}${q}`;
};

/** The annotation with its managed tags saying what the item says now; everything else stays as written. */
export function writeAnnotation(annotation, item, isCalc, calculates = null) { // calculates: the @CALCTEXT(…) or @CALCDATE(…) of the item now
  const { tags } = tagsOf(item, isCalc);
  const applied = appliedOf(item);
  const same = (name, a, b) => a === b || (name === 'DEFAULT' && a !== null && JSON.stringify(parseDefault(a, item)) === JSON.stringify(parseDefault(b, item)));
  let text = annotation || '';
  const found = scanTags(text);
  const edits = []; const added = [];
  const calc = calcTag(text);
  if (calc && calculates !== text.slice(calc.start, calc.stop)) edits.push([{ start: calc.start, end: calc.stop }, calculates ?? '']);
  if (!calc && calculates) added.push(calculates);
  for (const name of MANAGED) {
    const all = found.filter((t) => t.name === name);
    const tag = all[0];
    const wanted = tags[name];
    if (wanted === undefined) { // a calculation is read-only anyway: its tag stays while the question is
      if (applied.has(name) && !(name === 'READONLY' && item.readOnly)) for (const t of all) edits.push([t, '']);
      continue;
    }
    if (!tag) added.push(written(name, wanted));
    else if (!same(name, wanted === '' ? null : tag.value, wanted === '' ? null : wanted)) edits.push([tag, written(name, wanted)]);
  }
  for (const [tag, next] of edits.sort((a, b) => b[0].start - a[0].start)) {
    const before = text.slice(0, tag.start); const after = text.slice(tag.end);
    // a removed tag takes the blank before it with it, or the one after it at the start
    text = next ? before + next + after : before.trim() ? before.replace(/[ \t]+$/, '') + after : after.replace(/^\s+/, '');
  }
  return [text, ...added].filter(Boolean).join(' ');
}

/** Turns the tags of an annotation into settings of the imported item; returns the names that were applied. */
export function applyTags(item, annotation, extensions) {
  const applied = [];
  const tags = scanTags(annotation);
  const tag = (name) => tags.find((t) => t.name === name);
  if (tag('HIDDEN')) { extensions.push({ url: FHIR.hidden, valueBoolean: true }); applied.push('HIDDEN'); }
  const limit = tag('CHARLIMIT')?.value;
  if (/^[1-9]\d*$/.test(limit ?? '') && TEXTUAL.has(item.type)) { item.maxLength = Number(limit); applied.push('CHARLIMIT'); }
  if (tag('TODAY') && item.type === 'date') {
    extensions.push({ url: FHIR.initialExpression, valueExpression: { language: 'text/fhirpath', expression: TODAY } });
    applied.push('TODAY');
  } else {
    let d = parseDefault(tag('DEFAULT')?.value, item);
    if (d?.value?.valueString?.length > item.maxLength) d = null;
    if (d?.codes) item.answerOption = item.answerOption.map((o) => (d.codes.includes(codeOf(o)) ? { ...o, initialSelected: true } : o));
    else if (d) item.initial = [d.value];
    if (d) applied.push('DEFAULT');
  }
  // a required question locked with nothing in it could never be completed: the tag is only kept
  const filled = applied.includes('DEFAULT') || applied.includes('TODAY') || extensions.some((e) => e.url === FHIR.calculatedExpression);
  if (tag('READONLY') && item.type !== 'display' && (!item.required || filled)) { item.readOnly = true; applied.push('READONLY'); }
  return applied;
}
