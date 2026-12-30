// ── Starting values, read-only and hidden in ODM ──
// ODM has no attribute for them. A read-only starting value or expression is a calculation that gives it (`'x'`); the rest are aliases (`fhir.*`) other programs do not read.
import { FHIR } from '../../urls/fhir.js';
import { parseExpr } from '../formula/parse-xpath.js';
import { storable } from '../stored-original.js';
import { isFhirPath, xpathOf } from './expression.js';
import { isHidden } from './hidden.js';

const CONTEXT = { initial: 'fhir.initial', initialExpression: 'fhir.initialExpression', readOnly: 'fhir.readOnly', readOnlyExpression: 'fhir.readOnlyExpression', hidden: 'fhir.hidden' };
const CONTEXTS = new Set(Object.values(CONTEXT));
const WORDS = { [CONTEXT.initial]: 'the initial value', [CONTEXT.initialExpression]: 'the initial expression', [CONTEXT.readOnly]: 'the read-only setting', [CONTEXT.readOnlyExpression]: 'the read-only condition', [CONTEXT.hidden]: 'the hidden flag' };
export const isSetting = (alias) => CONTEXTS.has(alias.context);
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
};
const isWritable = (e) => typeof e?.expression === 'string' && !!e.expression.trim() && e.expression.length <= LONGEST / 2;
const isChoice = (item) => item.type === 'choice' || item.type === 'open-choice';
const codeOfOption = (o) => { const code = o.valueCoding?.code ?? o.valueString ?? o.valueInteger; return code === undefined || code === '' ? undefined : String(code); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The answers a question starts with, as `initial` entries. */
const startsOf = (item) => {
  const chosen = (item.answerOption || []).filter((o) => o.initialSelected).map((o) => ({ valueCoding: { code: codeOfOption(o) } }));
  return chosen.length ? chosen : item.initial || [];
};

/** The one starting value the file can hold for this question, or null. */
function startOf(item) {
  const starts = startsOf(item);
  const [start] = starts;
  if (starts.length !== 1 || !start) return null;
  if (isChoice(item)) {
    const code = start.valueCoding ? start.valueCoding.code : codeOfOption(start);
    if (!isText(String(code ?? ''))) return null;
    if (item.answerOption?.length) return item.answerOption.some((o) => codeOfOption(o) === String(code)) ? { valueCoding: { code: String(code) } } : null;
    return start.valueCoding && item.answerValueSet ? { valueCoding: start.valueCoding } : null;
  }
  const [key, fits] = VALUES[item.type] ?? [];
  return key && fits(start[key]) && Object.keys(start).length === 1 ? start : null;
}
const codeIn = (start) => start.valueCoding?.code;

const quoted = (s) => (!s.includes("'") ? `'${s}'` : !s.includes('"') ? `"${s}"` : null); // XPath 1.0 has no escape
/** The starting value as XPath, or null. */
function xpathOfStart(start) {
  const [[key, value]] = Object.entries(start);
  if (key === 'valueBoolean') return `${value}()`;
  if (key === 'valueInteger' || key === 'valueDecimal') return /^-?\d+(\.\d+)?$/.test(String(value)) ? String(value) : null;
  if (key === 'valueDate') return like(DAY)(value) ? `date('${value}')` : null;
  const text = key === 'valueCoding' ? value.code : value;
  return quoted(text);
}

const calculationOf = (item) => (item.extension || []).find((e) => e?.url === FHIR.calculatedExpression)?.valueExpression?.expression;
const readOnlyIf = (item) => (item._readOnly?.extension || []).find((e) => e?.url === FHIR.cqfExpression)?.valueExpression;

const startExpressionOf = (item) => (item.extension || []).find((e) => e?.url === FHIR.initialExpression)?.valueExpression;
/** The FHIRPath a read-only question starts with: nobody can change its value, so to another program it is a calculation. */
export function computedStart(item) {
  if (!item.readOnly || calculationOf(item) || readOnlyIf(item)) return undefined;
  const e = startExpressionOf(item);
  return e && (!e.language || e.language === 'text/fhirpath') && isWritable(e) ? e.expression : undefined;
}
/** The expression the alias of a question says it starts with. */
export const startExpressionIn = (aliases) => expressionIn(aliases.find((a) => a.context === CONTEXT.initialExpression)?.name)?.expression;

/** The XPath of a question that only holds a fixed value, or null. */
export function constantOf(item) {
  if (!item.readOnly || calculationOf(item) || readOnlyIf(item) || startExpressionOf(item)) return null;
  const start = startOf(item);
  return start && xpathOfStart(start);
}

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
  return key && fits(value) ? { [key]: value } : null;
}

/** { aliases: the settings to write as aliases (`text()` is made when every question has its OID), lost: what cannot be written, in words }
 *  with: { constant: the fixed value is written as a calculation, hidden: it is said by a condition, inFile(fhirpath) } */
export function settingsOf(node, { constant = false, hidden = false, group = false, inFile = (fp) => fp } = {}) {
  const aliases = [];
  const lost = [];
  const add = (context, text) => aliases.push({ context, text });
  const expression = (context, value, what) => {
    if (!isWritable(value)) { lost.push(what); return; }
    const own = !value.language || value.language === 'text/fhirpath';
    add(context, () => storable(own ? { ...value, expression: inFile(value.expression) } : value));
  };
  const calculated = !group && !!calculationOf(node);
  if (!group) {
    const start = startOf(node);
    if (startsOf(node).length && (!start || storable(start).length > LONGEST)) lost.push(WORDS[CONTEXT.initial]);
    // a coding may say more than its code
    else if (start && !(constant && (!start.valueCoding || same(Object.keys(start.valueCoding), ['code'])))) add(CONTEXT.initial, () => storable(start));
    for (const e of node.extension || []) if (e?.url === FHIR.initialExpression) expression(CONTEXT.initialExpression, e.valueExpression, WORDS[CONTEXT.initial]);
  }
  if (!!node.readOnly !== (calculated || constant || (!group && computedStart(node) !== undefined))) add(CONTEXT.readOnly, () => String(!!node.readOnly));
  if (node._readOnly?.extension?.length) {
    if (readOnlyIf(node)) expression(CONTEXT.readOnlyExpression, readOnlyIf(node), WORDS[CONTEXT.readOnlyExpression]);
    if (node._readOnly.extension.some((e) => e?.url !== FHIR.cqfExpression)) lost.push(WORDS[CONTEXT.readOnlyExpression]);
  }
  if (!hidden && isHidden(node)) add(CONTEXT.hidden, () => 'true');
  return { aliases, lost };
}

/** Puts a starting value on a question: a listed option is marked as chosen. */
export function putStart(item, start) {
  const code = codeIn(start);
  if (item.answerOption?.length) item.answerOption = item.answerOption.map(({ initialSelected, ...o }) => (codeOfOption(o) === code ? { ...o, initialSelected: true } : o)); // eslint-disable-line no-unused-vars
  else item.initial = [start];
}
/** A fixed value read from a formula; an alias that says the same value says more of it. */
export function putConstant(item, start) {
  const [now] = startsOf(item);
  if (!now || !(codeIn(start) === undefined ? same(now, start) : codeIn(now) === codeIn(start))) putStart(item, start);
  item.readOnly = true;
}

const parsed = (text) => { try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; } };
const expressionIn = (text) => { const e = parsed(text ?? ''); return typeof e?.expression === 'string' && e.expression.trim() ? e : null; };
const YES_NO = { true: true, false: false };

/** Reads the aliases of a question or group onto it; `bad(alias)` hears of one that does not fit it. A group has no starting value. */
export function applySettings(node, aliases, bad) {
  const found = new Map(aliases.filter(isSetting).map((a) => [a.context, a]));
  const read = (context, valueOf, put) => {
    const alias = found.get(context);
    if (!alias) return;
    const value = valueOf(alias.name.trim());
    if (value === null || value === undefined) bad(alias); else put(value);
  };
  if (node.type !== 'group') {
    read(CONTEXT.initial, (text) => { const start = parsed(text); return start && startOf({ type: node.type, answerValueSet: node.answerValueSet, answerOption: node.answerOption?.map(({ initialSelected, ...o }) => o), initial: [start] }); }, (start) => putStart(node, start)); // eslint-disable-line no-unused-vars
    read(CONTEXT.initialExpression, expressionIn, (e) => { (node.extension ??= []).push({ url: FHIR.initialExpression, valueExpression: e }); });
  }
  read(CONTEXT.readOnly, (text) => YES_NO[text], (yes) => { if (yes) node.readOnly = true; else delete node.readOnly; });
  read(CONTEXT.readOnlyExpression, expressionIn, (e) => { node._readOnly = { extension: [{ url: FHIR.cqfExpression, valueExpression: e }] }; });
  read(CONTEXT.hidden, (text) => YES_NO[text], (yes) => { if (yes && !isHidden(node)) (node.extension ??= []).push({ url: FHIR.hidden, valueBoolean: true }); });
}
