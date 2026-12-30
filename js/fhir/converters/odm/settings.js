// ── Starting values, read-only and hidden in ODM ──
// ODM has no attribute for them. A read-only starting value or expression is a calculation that gives it (`'x'`); the rest are aliases (`fhir.*`) other programs do not read.
import { FHIR } from '../../urls/fhir.js';
import { parseExpr } from '../formula/parse-xpath.js';
import { storable } from '../stored-original.js';
import { isFhirPath, xpathOf } from './expression.js';
import { TOO_LONG } from './xpath.js';
import { HIDDEN_URLS, isHidden } from './hidden.js';
import { isChoice, optionCode } from './answers.js';
import { quoted } from './rules.js';

// `computed`: the starting expression that is written as a calculation too
const CONTEXT = { initial: 'fhir.initial', initialExpression: 'fhir.initialExpression', computed: 'fhir.calculatedInitialExpression', readOnly: 'fhir.readOnly', readOnlyExpression: 'fhir.readOnlyExpression', hidden: 'fhir.hidden', chosen: 'fhir.calculatedExpression' };
const CONTEXTS = new Set(Object.values(CONTEXT));
const WORDS = { [CONTEXT.initial]: 'the initial value', [CONTEXT.initialExpression]: 'the initial expression', [CONTEXT.computed]: 'the initial expression', [CONTEXT.readOnly]: 'the read-only setting', [CONTEXT.readOnlyExpression]: 'the read-only condition', [CONTEXT.hidden]: 'the hidden flag', [CONTEXT.chosen]: 'the calculation' };
export const isSetting = (alias) => CONTEXTS.has(alias.context);
export const isHiddenAlias = (alias) => alias.context === CONTEXT.hidden && alias.name.trim() === 'true';
export const settingName = (alias) => WORDS[alias.context];

const LONGEST = 8000; // keeps a start tag within what xml.js reads

const DAY = String.raw`\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])`;
const CLOCK = String.raw`([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?`;
const isText = (v) => typeof v === 'string' && v !== '';
const like = (pattern) => (v) => typeof v === 'string' && new RegExp(`^${pattern}$`).test(v);
// question type → the field of its value, and what may stand in it
const VALUES = {
  string: ['valueString', isText], text: ['valueString', isText], url: ['valueUri', isText],
  integer: ['valueInteger', Number.isInteger], decimal: ['valueDecimal', Number.isFinite], boolean: ['valueBoolean', (v) => typeof v === 'boolean'],
  date: ['valueDate', like(String.raw`\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?`)],
  dateTime: ['valueDateTime', like(String.raw`\d{4}(-\d\d(-\d\d(T${CLOCK}(Z|[+-]\d\d:\d\d)?)?)?)?`)],
  time: ['valueTime', like(CLOCK)],
  quantity: ['valueQuantity', (v) => Number.isFinite(v?.value)],
};
const asIs = (fp) => fp;
/** `spelled`: the expression without variables the file does not have */
const isWritable = (e, spelled = asIs) => {
  if (typeof e?.expression !== 'string' || !e.expression.trim()) return false;
  const expression = isFhirPathExpression(e) ? spelled(e.expression) : e.expression;
  return expression !== TOO_LONG && storable({ ...e, expression }).length <= LONGEST;
};
const isFhirPathExpression = (e) => !e.language || e.language === 'text/fhirpath';
const UNWRITABLE = /(?![\t\n\r])[\p{Cc}\p{Cs}\uFFFE\uFFFF]/u; // XML text cannot hold them; JSON escapes them
const codeOfOption = (o) => optionCode(o) || undefined;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The answers a question starts with, as `initial` entries. */
const startsOf = (item) => {
  const chosen = (item.answerOption || []).filter((o) => o.initialSelected).map((o) => ({ valueCoding: { code: codeOfOption(o) } }));
  const typed = item.type === 'open-choice' ? (item.initial || []).filter((i) => i.valueString !== undefined) : [];
  return chosen.length ? [...chosen, ...typed] : item.initial || [];
};

/** The starting values the file can hold for this question, or null. */
function startsHeld(item) {
  const starts = startsOf(item);
  if (!starts.length || (starts.length > 1 && !item.repeats)) return null;
  const held = starts.map((start) => heldStart(item, start));
  return held.every(Boolean) ? held : null;
}
/** The one starting value, or null. */
const startOf = (item) => { const held = startsHeld(item); return held?.length === 1 ? held[0] : null; };
function heldStart(item, start) {
  if (!start || Object.keys(start).length !== 1) return null;
  if (item.type === 'open-choice' && isText(start.valueString) && !item.answerOption?.some((o) => codeOfOption(o) === start.valueString)) return start; // typed, not picked
  if (isChoice(item)) {
    const code = start.valueCoding ? start.valueCoding.code : codeOfOption(start);
    if (!isText(String(code ?? ''))) return null;
    // of two options with one code only the first can be told
    if (item.answerOption?.length) { const at = item.answerOption.find((o) => codeOfOption(o) === String(code)); return at && !item.answerOption.some((o) => o.initialSelected && o !== at && codeOfOption(o) === String(code)) ? { valueCoding: { code: String(code) } } : null; }
    return start.valueCoding && /^https?:\/\//i.test(item.answerValueSet ?? '') ? { valueCoding: start.valueCoding } : null;
  }
  const [key, fits] = VALUES[item.type] ?? [];
  return key && fits(start[key]) ? start : null;
}
const codeIn = (start) => start.valueCoding?.code;

const plainNumber = (v) => (/^-?\d+(\.\d+)?$/.test(String(v)) ? String(v) : null);
/** The starting value as XPath, or null. */
function xpathOfStart(start) {
  const [[key, value]] = Object.entries(start);
  if (key === 'valueBoolean') return `${value}()`;
  if (key === 'valueInteger' || key === 'valueDecimal') return plainNumber(value);
  if (key === 'valueQuantity') return plainNumber(value.value);
  if (key === 'valueDate') return like(DAY)(value) ? `date('${value}')` : null;
  const text = key === 'valueCoding' ? value.code : value;
  return UNWRITABLE.test(text) ? null : quoted(text);
}

const calculationIn = (item) => (item.extension || []).find((e) => e?.url === FHIR.calculatedExpression)?.valueExpression;
const calculationOf = (item) => calculationIn(item)?.expression;
const readOnlyIf = (item) => (item._readOnly?.extension || []).find((e) => e?.url === FHIR.cqfExpression)?.valueExpression;

const startExpressionOf = (item) => (item.extension || []).find((e) => e?.url === FHIR.initialExpression)?.valueExpression;
/** Nobody can change what the question starts with, so to another program it is a calculation (of one value: several options are items of their own). `within`: it is in a hidden group. */
const isFixed = (item, within) => !(item.repeats && isChoice(item)) && staysAsItStarts(item, within);
const staysAsItStarts = (item, within) => !calculationOf(item) && !readOnlyIf(item) && !!(item.readOnly || within || isHidden(item));
/** What works out which options are chosen, when nobody picks them: { expression } (null: not FHIRPath) or { codes }, or null. */
export function choosing(item, within = false) {
  const e = calculationIn(item) ?? (staysAsItStarts(item, within) ? startExpressionOf(item) : undefined);
  if (e) return { expression: isFhirPathExpression(e) && typeof e.expression === 'string' ? e.expression : null };
  const starts = staysAsItStarts(item, within) && !startExpressionOf(item) ? startsHeld(item) : null;
  return starts?.every((start) => codeIn(start) !== undefined) ? { codes: new Set(starts.map(codeIn)) } : null;
}
/** The FHIRPath such a question starts with, or undefined. */
export function computedStart(item, within = false, spelled = asIs) {
  const e = startExpressionOf(item);
  return e && isFixed(item, within) && isFhirPathExpression(e) && isWritable(e, spelled) && !UNWRITABLE.test(e.expression) ? e.expression : undefined;
}
/** The expression an alias says the calculation of the question stands for. */
export const startExpressionIn = (aliases) => expressionIn(aliases.find((a) => a.context === CONTEXT.computed)?.name);
/** Is the formula read from a file this expression? The file has no white space around it. */
export const isSameFormula = (fp, expression) => fp.trim() === expression.trim();

/** The one value a question can have, or null; its XPath, or null. */
export const fixedStart = (item, within = false) => (isFixed(item, within) && !startExpressionOf(item) ? startOf(item) : null);
export const constantOf = (item, within = false) => { const start = fixedStart(item, within); return start && (start.valueString === undefined || !isChoice(item)) ? xpathOfStart(start) : null; };
export const isSameStart = (a, b) => (a.valueQuantity && b.valueQuantity ? a.valueQuantity.value === b.valueQuantity.value : codeIn(a) === undefined ? same(a, b) : codeIn(a) === codeIn(b));

/** The starting value a formula gives when it is nothing but a value of this question's type, or null. */
export function startFromFormula(def, item) {
  const xpath = xpathOf(def);
  if (!xpath || def.formal.some(isFhirPath)) return null;
  let n;
  try { n = parseExpr(xpath.text); } catch { return null; }
  if (n?.k === 'call' && n.name === 'date' && n.args.length === 1 && n.args[0].k === 'str' && ['date', 'dateTime'].includes(item.type)) [n] = n.args;
  let value;
  if (n?.k === 'str') value = n.v;
  else if (n?.k === 'num') value = Number(n.v);
  else if (n?.k === 'neg' && n.e.k === 'num') value = -Number(n.e.v);
  else if (n?.k === 'call' && !n.args.length && (n.name === 'true' || n.name === 'false')) value = n.name === 'true';
  if (value === undefined || value === '') return null;
  if (isChoice(item)) {
    if (typeof value === 'boolean') return null;
    return !item.answerOption?.length || item.answerOption.some((o) => codeOfOption(o) === String(value)) ? { valueCoding: { code: String(value) } } : null;
  }
  const [key, fits] = VALUES[item.type] ?? [];
  if (item.type === 'boolean' && (value === 'true' || value === 'false')) value = value === 'true';
  if (item.type === 'quantity') value = { value };
  return key && fits(value) ? { [key]: value } : null;
}

/** { aliases: the settings to write as aliases (`text()` is made when every question has its OID), lost: what cannot be written, in words }
 *  with: { computed: what it starts with is written as a calculation, chosen: its options are items that are, hidden: it is said by a condition,
 *  spelled(fhirpath): without variables the file does not have, inFile(fhirpath): that, with the questions named as in the file } */
export function settingsOf(node, { computed = false, chosen = false, hidden = false, group = false, spelled = asIs, inFile = spelled } = {}) {
  const aliases = [];
  const lost = [];
  const add = (context, text) => aliases.push({ context, text, computed: context === CONTEXT.computed || (chosen && context !== CONTEXT.hidden) });
  const expression = (context, value, what) => {
    if (!isWritable(value, spelled)) { lost.push(what); return; }
    add(context, () => storable(isFhirPathExpression(value) ? { ...value, expression: inFile(value.expression) } : value));
  };
  const calculated = !group && !!calculationOf(node);
  if (!group) {
    const starts = startsHeld(node);
    const [start] = starts ?? [];
    const written = starts && storable(starts.length > 1 ? starts : start);
    // a coding may say more than its code, a quantity has a unit
    const said = start && computed && !startExpressionOf(node) && !start.valueQuantity && (!start.valueCoding || same(Object.keys(start.valueCoding), ['code']));
    if (startsOf(node).length && (!starts || (!said && written.length > LONGEST))) lost.push(WORDS[CONTEXT.initial]);
    else if (starts && !said) add(CONTEXT.initial, () => written);
    for (const e of node.extension || []) if (e?.url === FHIR.initialExpression) expression(computed ? CONTEXT.computed : CONTEXT.initialExpression, e.valueExpression, WORDS[CONTEXT.initial]);
  }
  if (chosen && calculated) expression(CONTEXT.chosen, calculationIn(node), WORDS[CONTEXT.chosen]);
  if (!!node.readOnly !== (calculated || computed)) add(CONTEXT.readOnly, () => String(!!node.readOnly));
  if (node._readOnly?.extension?.length) {
    if (readOnlyIf(node)) expression(CONTEXT.readOnlyExpression, readOnlyIf(node), WORDS[CONTEXT.readOnlyExpression]);
    if (node._readOnly.extension.some((e) => e?.url !== FHIR.cqfExpression)) lost.push(WORDS[CONTEXT.readOnlyExpression]);
  }
  if (!hidden && isHidden(node)) add(CONTEXT.hidden, () => 'true');
  else if (node.extension?.some((e) => HIDDEN_URLS.includes(e?.url) && (typeof e.valueBoolean !== 'boolean' || e._valueBoolean))) lost.push(WORDS[CONTEXT.hidden]); // by a formula
  return { aliases, lost };
}

/** Puts starting values on a question: a listed option is marked as chosen. */
export function putStarts(item, starts) {
  const picked = new Set(starts.map((start) => (codeIn(start) === undefined || !item.answerOption?.length ? -1 : item.answerOption.findIndex((o) => codeOfOption(o) === codeIn(start)))));
  if (item.answerOption?.length) item.answerOption = item.answerOption.map(({ initialSelected, ...o }, i) => (picked.has(i) ? { ...o, initialSelected: true } : o)); // eslint-disable-line no-unused-vars
  const others = starts.filter((start) => !item.answerOption?.length || codeIn(start) === undefined);
  if (others.length) item.initial = others;
}
/** A fixed value read from a formula; an alias that says the same value says more of it. */
export function putConstant(item, start) {
  const [now] = startsOf(item);
  if (!now || !isSameStart(start, now)) putStarts(item, [start.valueQuantity ? { valueQuantity: { ...now?.valueQuantity, ...start.valueQuantity } } : start]);
}

const listed = (text) => { try { const v = JSON.parse(text); return Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : null; } catch { return null; } };
const parsed = (text) => { try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; } };
const expressionIn = (text) => { const e = parsed(text ?? ''); return typeof e?.expression === 'string' && e.expression.trim() ? e : null; };
const YES_NO = new Map([['true', true], ['false', false]]);
const GROUP_CONTEXTS = new Set([CONTEXT.readOnly, CONTEXT.readOnlyExpression, CONTEXT.hidden]);

/** Reads the aliases of a question or group onto it; `bad(alias)` hears of one that does not fit it or is there twice. */
export function applySettings(node, aliases, bad) {
  const found = new Map();
  for (const a of aliases.filter(isSetting)) if (found.has(a.context) || (node.type === 'group' && !GROUP_CONTEXTS.has(a.context))) bad(a); else found.set(a.context, a);
  const read = (context, valueOf, put) => {
    const alias = found.get(context);
    if (!alias) return;
    const value = valueOf(alias.name.trim());
    if (value === null || value === undefined) bad(alias); else put(value);
  };
  if (node.type !== 'group') {
    read(CONTEXT.initial, (text) => { const starts = listed(text); return starts && startsHeld({ type: node.type, repeats: node.repeats, answerValueSet: node.answerValueSet, answerOption: node.answerOption?.map(({ initialSelected, ...o }) => o), initial: starts }); }, (starts) => putStarts(node, starts)); // eslint-disable-line no-unused-vars
    read(CONTEXT.initialExpression, expressionIn, (e) => { (node.extension ??= []).push({ url: FHIR.initialExpression, valueExpression: e }); });
  }
  read(CONTEXT.computed, expressionIn, () => {}); // used with the calculation it belongs to
  read(CONTEXT.chosen, expressionIn, (e) => { (node.extension ??= []).push({ url: FHIR.calculatedExpression, valueExpression: e }); node.readOnly = true; });
  read(CONTEXT.readOnly, (text) => YES_NO.get(text), (yes) => { if (yes) node.readOnly = true; else delete node.readOnly; });
  read(CONTEXT.readOnlyExpression, expressionIn, (e) => { node._readOnly = { extension: [{ url: FHIR.cqfExpression, valueExpression: e }] }; });
  read(CONTEXT.hidden, (text) => YES_NO.get(text), (yes) => { if (yes && !isHidden(node)) (node.extension ??= []).push({ url: FHIR.hidden, valueBoolean: true }); });
}
