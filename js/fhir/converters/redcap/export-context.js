// ── What the REDCap export knows about a questionnaire: field names, codes, types, and how conditions and calculations are said ──
import { enableWhenToBranching, branchingToEnableWhen, typeConditions } from './branching-logic.js';
import { tagsOf, isHelp, isHiddenExt, calcTag, scanTags, appliedOf, TYPE_TAG, VALUE_TAG, VARIABLE_TAG } from './action-tags.js';
import { canTranspile } from './calc-transpiler.js';
import { conditionToFhirPath, formulasOf } from './parse-logic.js';
import { conditionFromFhirPath, calculationFromFhirPath } from './logic.js';
import { conditionsOf, expressionOf } from './shared-conditions.js';
import { listQuestions } from '../formula/questions.js';
import { inputVariables } from '../formula/inputs.js';
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';
import { textValidationToFhirType, validationForFhirType, decimalPlacesOf } from './validation-types.js';
import { plainType, readAs } from './field-item.js';
import { renamePath } from './refs.js';
import { fixedUnit, unitsOf, unitChoice } from './units.js';
import { otherCode, otherType, unitType } from './companions.js';

/** The form of the variables; they are no questions here, so nothing is kept of their fields. */
const VARIABLES_ID = '__variables__';
const RC         = APP_URL.redcapNs;
const ITEM_CTRL  = FHIR.itemControl;
const CALC_EXPR  = FHIR.calculatedExpression;

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Find first extension value by URL suffix (redcap namespace). */
export function rcExt(extensions, key) {
  if (!extensions) return undefined;
  const url = RC + key;
  const found = extensions.find(e => e?.url === url);
  if (!found) return undefined;
  // Return first value* property
  for (const k of Object.keys(found)) {
    if (k.startsWith('value')) return found[k];
  }
  return undefined;
}

/** Find extension by full URL. */
function getExt(extensions, url) {
  return (extensions || []).find(e => e?.url === url);
}

/** Convert FHIR item type + context to REDCap field type. */
export function fhirTypeToRedcap(item) {
  // Check itemControl for dropdown / slider
  const ctrl = getExt(item.extension, ITEM_CTRL);
  const ctrlCode = ctrl?.valueCodeableConcept?.coding?.[0]?.code;
  const choice = item.type === 'choice' || item.type === 'open-choice';
  if (choice && !item.answerOption?.length && (item.type === 'choice' || item.answerValueSet)) return 'text'; // REDCap refuses a choice without choices
  if (choice && item.repeats) return 'checkbox'; // a dropdown takes one answer
  if (ctrlCode === 'drop-down' && choice) return 'dropdown';
  if (ctrlCode === 'slider')    return 'slider';

  switch (item.type) {
    case 'string': case 'url': case 'reference': return item.repeats ? 'notes' : 'text'; // several answers: one per line
    case 'text':       return 'notes';
    case 'integer':    return 'text';   // with text validation = integer
    case 'decimal':    return 'text';   // with text validation = number
    case 'date':       return 'text';   // with text validation = date_ymd
    case 'dateTime':   return 'text';
    case 'time':       return 'text';
    case 'boolean':    return 'yesno';
    case 'choice': case 'open-choice': return 'radio';
    case 'attachment': return 'file';
    case 'display':    return 'descriptive';
    default:           return 'text';
  }
}

// how REDCap holds a type it does not have; the type itself is kept in the annotation
const FIELD_TYPE = { quantity: 'decimal', url: 'string', reference: 'string', 'open-choice': 'choice' };
/** The item as the field that holds it: its type and starting value. */
export function asField(item) {
  if (!FIELD_TYPE[item.type]) return item;
  const initial = item.initial?.map((v) => {
    const value = v.valueQuantity?.value ?? v.valueUri ?? (item.type === 'reference' ? v.valueReference?.reference : undefined);
    return value === undefined ? v : item.type === 'quantity' ? { valueDecimal: value } : { valueString: value };
  });
  return { ...item, type: FIELD_TYPE[item.type], ...(initial ? { initial } : {}) };
}

/** Map FHIR item type to REDCap text validation type. */
export function fhirTypeToValidation(item) {
  // the recorded validation type wins while it still matches the item's current FHIR type (an edited type must not keep a stale one)
  const recorded = rcExt(item.extension, 'text-validation');
  const type = FIELD_TYPE[item.type] ?? item.type;
  const places = decimalPlacesOf(recorded);
  const edited = places && appliedOf(item).has('PLACES') && getExt(item.extension, FHIR.maxDecimalPlaces)?.valueInteger !== places;
  if (recorded && !edited && (textValidationToFhirType(recorded) === type || (places && type === 'string'))) return recorded; // number_3dp was read as a text once
  return validationForFhirType(type);
}

/** Serialise answerOption[] → "code, display | code, display" */
export function choicesToRedcap(answerOption) {
  if (!answerOption || answerOption.length === 0) return '';
  return answerOption.map(choiceOf).filter(Boolean).map((c) => `${c.code}, ${c.label.replace(/\|/g, '/')}`).join(' | ');
}

const SEPARATORS = /[,|]/;
const IN_BOX = /[,|()[\]]/; // [field(code)] of a checkbox
/** Has a code to be written another way? */
export const isRewritten = (code, boxed) => (boxed ? IN_BOX : SEPARATORS).test(code);
// code → the code as written: REDCap's separators replaced, and no two options on one code
function writtenCodes(answerOption, boxed) {
  const codes = (answerOption || []).map(choiceOf).filter(Boolean).map((c) => c.code);
  const used = new Set(codes.filter((c) => !isRewritten(c, boxed)));
  const out = new Map();
  for (const code of codes) {
    if (!isRewritten(code, boxed)) continue;
    const base = code.replace(new RegExp(boxed ? IN_BOX : SEPARATORS, 'g'), '_');
    let next = base;
    for (let n = 2; used.has(next); n++) next = `${base}_${n}`;
    used.add(next);
    out.set(code, next);
  }
  return out;
}

/** The item with its option codes as they are written, so choices, @DEFAULT and conditions agree. */
export function recoded(item, { codes }) {
  const map = codes.get(item.linkId);
  if (!map?.size) return item;
  const swap = (coding) => { const code = coding?.code || coding?.display; return map.has(code) ? { ...coding, code: map.get(code), display: coding.display || code } : coding; };
  const value = (o) => (o.valueCoding ? { ...o, valueCoding: swap(o.valueCoding) } : map.has(o.valueString) ? { ...o, valueString: map.get(o.valueString) } : o);
  const option = ({ valueString, ...o }) => (map.has(valueString) ? { ...o, valueCoding: { code: map.get(valueString), display: valueString } } : value({ ...o, ...(valueString === undefined ? {} : { valueString }) })); // the label stays as written
  return { ...item, answerOption: item.answerOption.map(option), ...(item.initial ? { initial: item.initial.map(value) } : {}) };
}

/** { code, label } of an answer option as it is said before REDCap's separators are replaced; null when it names nothing. */
export function choiceOf(o) {
  if (o.valueCoding) return { code: String(o.valueCoding.code || o.valueCoding.display || ''), label: String(o.valueCoding.display || o.valueCoding.code || '') };
  if (o.valueReference?.reference) return { code: String(o.valueReference.reference), label: String(o.valueReference.display ?? o.valueReference.reference) };
  const value = o.valueString ?? o.valueInteger ?? o.valueDate ?? o.valueTime;
  return value === undefined ? null : { code: String(value), label: String(value) };
}

const VARIABLE = /^[a-z][a-z0-9_]{0,99}$/; // what REDCap accepts; it recommends 26, the length a new name is cut to

// [name], [name(code)] and [name:modifier] of stored REDCap text follow a renamed variable
export const renameRefs = (text, nameOf) => String(text).replace(/\[([A-Za-z][\w.-]*)((?:\([^\][()]*\))?(?::[\w-]+)*)\]/g, (_, id, rest) => `[${nameOf(id)}${rest}]`);

/** linkId → variable name for every field, made valid and unique where the linkId is not a REDCap name. */
function variableNamesOf(items) {
  const fields = [];
  // every item that becomes a row: not a group, nor the help text written as the field note of its question
  const walk = (list, note) => {
    for (const it of list || []) {
      if (it !== note && it.type !== 'group') fields.push(String(it.linkId));
      walk(it.item, it.type === 'group' || it.type === 'display' ? undefined : it.item?.find(isHelp));
    }
  };
  walk(items);
  const used = new Set(fields.filter((id) => VARIABLE.test(id)));
  const names = new Map();
  for (const id of fields) {
    if (VARIABLE.test(id)) { names.set(id, id); continue; }
    const clean = id.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
    const base = (/^[a-z]/.test(clean) ? clean : `q_${clean}`).slice(0, 26);
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base.slice(0, 26 - String(n).length - 1)}_${n}`;
    used.add(name);
    names.set(id, name);
  }
  return names;
}

/** A free variable name for a field that stands beside `name`. */
function nameBeside(name, suffix, used) {
  const room = (name.length > 26 ? 100 : 26) - suffix.length;
  let next = name.slice(0, room) + suffix;
  for (let n = 2; used.has(next); n++) next = `${name.slice(0, room - String(n).length)}${suffix}${n}`;
  used.add(next);
  return next;
}

const INITIAL = { boolean: (v) => ({ valueBoolean: v === 'yes' }), decimal: (v) => ({ valueDecimal: Number(v) }), date: (v) => ({ valueDate: v }), string: (v) => ({ valueString: v }) };
/** The variables a person has to give, as questions of a form of their own; it is the last one, since the first field of a dictionary names the record. */
function variablesForm(questJson, items) {
  const ids = new Set();
  const walk = (list) => { for (const it of list || []) { ids.add(it.linkId); walk(it.item); } };
  walk(items);
  const described = (name) => questJson.extension?.find((e) => e?.url === FHIR.variable && e.valueExpression?.name === name)?.valueExpression.description;
  const fields = inputVariables(questJson, (name) => ids.has(name)).map((v) => {
    const field = { linkId: v.name, text: described(v.name) || v.name, type: v.kind, ...(v.value === '' ? {} : { initial: [INITIAL[v.kind](v.value)] }) };
    const encoded = tagsOf(field, false).unwritten.length || (v.kind === 'string' && v.value === '' && v.source !== undefined && v.source.trim() !== '{}');
    if (encoded) delete field.initial;
    const annotation = `@${v.source === undefined ? VARIABLE_TAG.named : VARIABLE_TAG.declared}="${v.name}"${encoded ? ` @${VALUE_TAG}="${encodeURIComponent(v.value)}"` : ''}`;
    return { ...field, extension: [{ url: RC + 'annotation', valueString: annotation }] };
  });
  return fields.length ? [{ linkId: VARIABLES_ID, text: 'Variables', type: 'group', item: fields }] : [];
}

/** A form name as REDCap writes it back: lower case, "_" for blanks, nothing else but letters and digits. */
export const formKey = (name) => name.toLowerCase().replace(/\s+/g, '_').replace(/[^\p{L}\p{N}_]/gu, '').replace(/_+/g, '_').replace(/^_|_$/g, '') || name;

/** What branching logic and formulas need to know about the other questions. */
export function contextOf(questJson) {
  const questions = questJson.item || [];
  const variables = variablesForm(questJson, questions);
  const inputs = variables.flatMap((form) => form.item);
  const items = [...questions, ...variables];
  const byId = new Map();
  const codes = new Map();
  const types = new Map();
  const inDictionary = (list) => (list || []).some((it) => it.extension?.some((e) => e?.url?.startsWith(RC)) || inDictionary(it.item));
  const piping = inDictionary(questions); // only a form that came from REDCap pipes [name] into its texts; elsewhere brackets are just text
  // a repeating group becomes one set of fields, so every question is read as one
  const walk = (list, parents) => {
    for (const it of list || []) {
      byId.set(it.linkId, it);
      const boxed = fhirTypeToRedcap(it) === 'checkbox';
      codes.set(it.linkId, writtenCodes(it.answerOption, boxed && !piping)); // imported logic that could not be read names the codes as they were
      types.set(it.linkId, { type: it.type === 'quantity' ? 'decimal' : it.type, ...(it.type === 'quantity' ? { quantity: true } : {}), ...(it.type === 'url' ? { uri: true } : {}), ...(plainType(it) ? { plain: plainType(it) } : {}), repeats: boxed, inRepeat: false, chain: [], parents, codes: (it.answerOption || []).map(choiceOf).filter(Boolean).map((c) => c.code), format: fhirTypeToValidation(it) === 'date_ymd' ? 'ymd' : 'other', textOptions: !!it.answerOption?.length && it.answerOption.every((o) => o.valueString !== undefined) });
      walk(it.item, [...parents, it.linkId]);
    }
  };
  walk(items, []);
  const entries = new Map(); // linkId → the repeating groups it lies in
  const inside = (list, groups) => { for (const it of list || []) { entries.set(it.linkId, groups); inside(it.item, it.type === 'group' && it.repeats ? [...groups, it.linkId] : groups); } };
  inside(questions, []);
  for (const v of inputs) types.get(v.linkId).variable = v.linkId;
  const names = variableNamesOf(items);
  const ids = new Map([...names].map(([id, name]) => [name, id]));
  const used = new Set(names.values());
  const beside = new Map(); // linkId → the name of the field for its free answer or its unit
  for (const [id, name] of names) {
    const it = byId.get(id);
    if (it?.type === 'open-choice' && fhirTypeToRedcap(it) !== 'text') {
      const field = nameBeside(name, '_other', used);
      beside.set(id, field);
      const type = otherType(name, it.answerOption);
      const code = otherCode(recoded(it, { codes }));
      Object.assign(types.get(id), { otherCode: code }, type && { otherField: field, parts: { valueString: field } });
      if (type) types.set(field, { ...types.get(id), ...type, repeats: false, parts: undefined, otherCode: undefined, otherField: undefined });
    }
    if (it?.type === 'quantity' && !fixedUnit(it)) {
      const field = nameBeside(name, '_unit', used);
      beside.set(id, field);
      const units = unitsOf(it);
      types.get(id).parts = { [units.length ? 'code' : 'unit']: field };
      types.set(field, { ...types.get(id), ...unitType(name, units.length), quantity: undefined, parts: undefined });
      codes.set(field, new Map(units.filter((u) => u.code && unitChoice(u) !== u.code).map((u) => [u.code, unitChoice(u)])));
    }
  }
  const formNames = new Set(questions.filter((q) => q.type === 'group').map((q) => formKey(q.text || rcExt(q.extension, 'form-name') || q.linkId)));
  const formOf = new Map();
  const ctx = {
    items, byId, names, codes, piping, beside, entries,
    formNames, formNameOf: (group, wanted) => { let name = wanted; for (let n = 2; formOf.has(formKey(name)); n++) name = `${wanted} ${n}`; formOf.set(formKey(name), group); return name; }, // two groups of one title are two forms
    newName: (id, suffix) => nameBeside(names.get(id), suffix, used), checkboxIds: checkboxIdsOf(items),
    nameOf: (id) => names.get(id) ?? id,
    codeOf: (id, code) => codes.get(id)?.get(code) ?? code,
    typeOf: (id) => types.get(id),
    fieldOf: (name) => readAs(types.get(ids.get(name) ?? name)), // of stored REDCap text, which names a question by its field
    itemOf: { get: (name) => byId.get(ids.get(name) ?? name) },
    named: (expression) => (typeof expression === 'string' ? renamePath(expression, (id) => names.get(id)) : expression),
    repeatChain: [],
    questions: () => listQuestions(questions).map((q) => ({ ...q, repeats: types.get(q.linkId).repeats })),
    variables: new Map(inputs.map((v) => [v.linkId, v.type])),
    definitions: new Map((questJson.extension || []).filter((e) => e?.url === FHIR.variable && (e.valueExpression?.language ?? 'text/fhirpath') === 'text/fhirpath').map((e) => [e.valueExpression?.name, e.valueExpression?.expression])),
  };
  const said = new Map(); // a group's condition is asked for by each of its fields
  ctx.condition = (expression, own, holds = true) => {
    const key = `${holds} ${own}\n${expression}`;
    if (!said.has(key)) said.set(key, conditionFromFhirPath(expression, ctx, own, holds));
    return said.get(key);
  };
  ctx.calculation = (expression, type, own) => calculationFromFhirPath(expression, type, ctx, own);
  return ctx;
}

/** A year, a month or a day as the first or the last day or minute of it. */
function wholeLimit(text, last, timed) {
  const [, year, month, day] = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(text) ?? [];
  if (!year) return text;
  const m = month ?? (last ? '12' : '01');
  const d = day ?? (last ? String(new Date(Date.UTC(year, m, 0)).getUTCDate()).padStart(2, '0') : '01');
  return `${year}-${m}-${d}${timed ? (last ? 'T23:59:59' : 'T00:00:00') : ''}`;
}

/** A limit (minValue / maxValue) as REDCap writes it: "2020-01-01 10:00", "10:00". */
export function limitText(item, url, validation) {
  const said = numExt(item.extension, url);
  const text = ['date', 'dateTime'].includes(item.type) ? wholeLimit(said, url === FHIR.maxValue, item.type === 'dateTime') : said;
  if (item.type === 'time') return text.replace(/^(\d{2}:\d{2}):\d{2}.*$/, '$1');
  const m = item.type === 'dateTime' && /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(:\d{2})?/.exec(text);
  return m ? `${m[1]} ${m[2]}${/seconds/.test(validation) ? m[3] ?? ':00' : ''}` : text;
}

/** Get numeric extension value (minValue / maxValue). */
function numExt(extensions, url) {
  const e = getExt(extensions, url);
  if (!e) return '';
  for (const k of Object.keys(e)) {
    if (k.startsWith('value')) return String(e[k]?.value ?? e[k]);
  }
  return '';
}

/** Ids of the checkbox questions: branching logic addresses them one option at a time. */
function checkboxIdsOf(items, out = new Set()) {
  for (const it of items || []) { if (fhirTypeToRedcap(it) === 'checkbox') out.add(it.linkId); checkboxIdsOf(it.item, out); }
  return out;
}

const UNQUOTABLE = /'[^]*"|"[^]*'/; // REDCap has no escape for a quote
const PLAIN_ANSWERS = ['answerDecimal', 'answerInteger', 'answerBoolean', 'answerCoding', 'answerString', 'answerDate', 'answerDateTime', 'answerTime'];
/** The conditions of an item as comparisons of REDCap fields: { enableWhen, enableBehavior }, or null when branching logic cannot say one of them. */
function fieldRules(item, ctx) {
  const out = [];
  const alone = item.enableWhen.length === 1;
  const all = item.enableBehavior !== 'any';
  for (const w of item.enableWhen) {
    const equality = w.operator === '=' || w.operator === '!=';
    const target = ctx.byId.get(w.question);
    const text = w.answerCoding?.code ?? w.answerString;
    if (w.operator === 'exists') out.push(w);
    else if (UNQUOTABLE.test(text ?? w.answerReference?.reference ?? '')) return null;
    else if (w.answerQuantity) {
      const { value, unit, code } = w.answerQuantity;
      if (value === undefined) return null;
      out.push({ question: w.question, operator: w.operator, answerDecimal: value });
      const wanted = code ?? unit;
      if (!equality || !wanted || target?.type !== 'quantity') continue; // the builder compares units only then
      const fixed = fixedUnit(target);
      if (fixed) { if (![fixed.code, fixed.display].includes(wanted)) return null; continue; }
      const known = unitsOf(target).find((u) => [u.code, u.display].includes(wanted));
      const joiner = w.operator === '=' ? all : !all;
      if (!known && (wanted.includes('[') || UNQUOTABLE.test(wanted))) return null;
      const ofUnit = { question: ctx.beside.get(w.question), operator: w.operator, answerString: known ? unitChoice(known) : wanted };
      const behavior = w.operator === '=' ? 'all' : 'any'; // number and unit, or: another number or another unit
      if (alone) return { enableWhen: [...out, ofUnit], enableBehavior: behavior };
      out.push(...(joiner ? [ofUnit] : [{ enableWhen: [out.pop(), ofUnit], enableBehavior: behavior }]));
    } else if (w.answerReference) {
      if (!equality || !w.answerReference.reference || fhirTypeToRedcap(target ?? {}) === 'checkbox') return null;
      out.push({ question: w.question, operator: w.operator, answerString: w.answerReference.reference });
    } else if (target?.type === 'open-choice' && ctx.beside.has(w.question) && equality && text !== undefined && !(target.answerOption ?? []).some((o) => choiceOf(o)?.code === text)) {
      out.push({ question: ctx.beside.get(w.question), operator: w.operator, answerString: text }); // typed, not picked
    } else if (PLAIN_ANSWERS.some((k) => w[k] !== undefined)) out.push(w);
    else return null;
  }
  return { enableWhen: out, enableBehavior: item.enableBehavior };
}

/** The show-when expression of an item as branching logic: the imported text while that still says it. */
function expressionText(item, ctx, own = item.linkId) {
  const expression = expressionOf(item);
  const stored = rcExt(item.extension, 'branching-logic');
  return stored && conditionToFhirPath(stored, ctx.fieldOf) === ctx.named(expression) ? stored : ctx.condition(expression, own);
}

/** The item without a condition that branching logic cannot say. */
function sayable(item, ctx) {
  const rules = item.enableWhen?.length ? fieldRules(item, ctx) : null; // a part left out would change the meaning: nothing is written
  const expression = expressionOf(item);
  const lost = expression && expressionText(item, ctx) === null;
  return { ...item, enableWhen: rules?.enableWhen, enableBehavior: rules?.enableBehavior, ...(lost ? { extension: item.extension.filter((e) => e?.url !== FHIR.enableWhenExpression) } : {}) };
}

/** Which conditions of an item or group, or of the groups `above` for this field, REDCap does not get, in words. */
export function lostConditions(item, ctx, above = []) {
  const now = sayable(item, ctx);
  const ofGroups = item.type === 'group' ? [] : above.map((g) => sayable(g, ctx)).filter((g) => expressionOf(g) && expressionText(g, ctx, item.linkId) === null);
  return [
    item.enableWhen?.length && !now.enableWhen && 'the current show-when condition (it compares a quantity, a reference, a file or a text with both kinds of quotes in a way branching logic has no words for)',
    expressionOf(item) && !expressionOf(now) && `the show-when expression, which branching logic cannot say: ${expressionOf(item)}`,
    ...ofGroups.map((g) => `the show-when expression of "${g.text || g.linkId}", which reads this question itself: ${expressionOf(g)}`),
  ].filter(Boolean);
}

/** Branching logic of an item in the groups `above`: the imported text while the conditions still say it, else what they say now. */
export function branchingOf(item, ctx, above = []) {
  const { itemOf, checkboxIds, nameOf, codeOf } = ctx;
  const boxesOf = (id) => { const { codes = [], otherCode: other } = ctx.typeOf(id) ?? {}; return other ? [...codes, other] : codes; };
  const stored = rcExt(item.extension, 'branching-logic') || '';
  const groups = above.map((g) => sayable(g, ctx));
  const parts = conditionsOf(sayable(item, ctx), groups);
  const textsOf = (list) => list.map((p) => (p.expression ? expressionText(p.of, ctx, item.linkId) : enableWhenToBranching(p.enableWhen, p.enableBehavior || 'all', checkboxIds, nameOf, codeOf, boxesOf)));
  const join = (texts) => (texts.length > 1 ? texts.map((t) => `(${t})`).join(' and ') : texts[0] ?? '');
  const now = join(textsOf(parts).filter((t) => t !== null));
  if (!stored) return { text: now, replaced: false };
  // an earlier version turned a comparison of two fields into a comparison with the text "[field]"
  if (item.enableWhen?.some((w) => String(w.answerCoding?.code).startsWith('['))) {
    const bare = (t) => t.replace(/['"()\s]/g, '').replace(/!=/g, '<>').toLowerCase();
    const restored = now.replace(/(['"])((?:\[[\w()-]+\])+)\1/g, '$2'); // [event][field] too
    return { text: bare(restored) === bare(stored) ? stored : restored, replaced: false };
  }
  if (parts.length === 1 && parts[0].expression && conditionToFhirPath(stored, ctx.fieldOf) === ctx.named(parts[0].expression)) return { text: stored, replaced: false };
  const was = branchingToEnableWhen(stored);
  const typed = was && typeConditions(was.enableWhen, itemOf);
  const never = (!was && !appliedOf(item).has('LOGIC')) || rcExt(item.extension, 'branching-kept');
  if (never && !(was && item.enableWhen?.length)) { // never applied: kept until conditions are made for the question in the builder
    const own = !!item.enableWhen?.length || !!expressionOf(item);
    return own ? { text: now || stored, replaced: !!now } : { text: join([...textsOf(conditionsOf({}, groups)).filter((t) => t !== null), stored]), replaced: false };
  }
  if (!was || (item.enableWhen?.length && !fieldRules(item, ctx))) return { text: now, replaced: false };
  // what the stored text said, addressing the options it addressed: a question that changed between radio and checkbox no longer matches
  const boxes = new Set([...stored.matchAll(/\[(\w+)\([^()[\]]+\)\]/g)].map((m) => m[1]));
  const unquoted = (t) => t.replace(/(['"])([\w.-]*)\1/g, '$2');
  const then = [typed, was.enableWhen].filter(Boolean).map((ew) => unquoted(enableWhenToBranching(ew, was.enableBehavior, boxes, nameOf, codeOf)));
  return { text: then.includes(unquoted(now)) ? stored : now, replaced: false };
}

// an imported formula that was never calculated here; without a note, one that earlier versions could not read either
const neverCalculated = (applied, formula) => applied.has('CALC-KEPT') || (!applied.has('CALC') && !canTranspile(formula));

/** Calculation of an item: the imported formula while unchanged, else what the builder's says in REDCap; null when none.
 *  { field: 'calc', text } | { field: 'text' | 'notes', tag: '@CALCTEXT(…)' } | { kept: true, tag } of a tag that does nothing here | { lost: the FHIRPath REDCap cannot say }
 *  replaced: the imported formula it takes the place of, which was never calculated here; dropped: one that no field can hold any more */
export function calcOf(item, ctx) {
  const now = getExt(item.extension, CALC_EXPR)?.valueExpression?.expression;
  const stored = rcExt(item.extension, 'calc-expression');
  const annotation = rcExt(item.extension, 'annotation');
  const tag = stored === undefined ? calcTag(annotation) : undefined;
  const applied = appliedOf(item);
  const written = tag && annotation.slice(tag.start, tag.stop);
  const beside = stored !== undefined && calcTag(annotation); // on a calc field it does nothing, but it stays
  const calcOfField = (text) => ({ field: 'calc', text, ...(beside ? { tag: annotation.slice(beside.start, beside.stop) } : {}) });
  const never = stored !== undefined ? neverCalculated(applied, stored) : !!tag && !applied.has('CALC');
  const oneLine = scanTags(annotation).some((t) => t.name === TYPE_TAG);
  const field = item.type === 'text' && tag && !oneLine ? 'notes' : 'text';
  if (!now) {
    if (!never) return null;
    if (tag) return { kept: true, tag: written };
    return item.type === 'decimal' ? calcOfField(stored) : { kept: true, dropped: stored };
  }
  if (stored !== undefined && formulasOf(stored, undefined, ctx.fieldOf, item.type).includes(ctx.named(now))) return calcOfField(stored);
  if (tag && formulasOf(tag.args, tag.name, ctx.fieldOf).includes(ctx.named(now))) return { field, tag: written };
  const made = ctx.calculation(now, item.type, item.linkId);
  const replaced = never ? { replaced: stored ?? written } : {};
  if (!made) return { lost: now, ...replaced };
  return { ...(made.calc ? calcOfField(made.calc) : { field, tag: made.tag }), ...replaced };
}

/** What the action tags have to know of a calculation: false, true, or the type of the field that holds it. */
export const calcField = (calc) => (calc && !calc.kept ? calc.field ?? true : false);

/** The item with what its groups say for their fields: hidden, read-only. */
export function withGroupFlags(item, above) {
  const hidden = above.flatMap((g) => g.extension ?? []).find(isHiddenExt);
  return { ...item, ...(above.some((g) => g.type === 'group' && g.readOnly) ? { readOnly: true } : {}), ...(hidden ? { extension: [...(item.extension ?? []), hidden] } : {}) };
}

