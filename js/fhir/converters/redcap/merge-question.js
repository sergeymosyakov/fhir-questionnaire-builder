// ── One question of a dictionary that carries its original: what was edited in REDCap over what the original says ──
// A setting comes from REDCap when the cell or tag that says it was edited, else from the original.
import { scanTags, calcTag, isHelp, isHiddenExt } from './action-tags.js';
import { choiceOf } from './export-context.js';
import { plainKeyOf } from './field-item.js';
import { choiceList } from './companions.js';
import { codingAsUnit, fixedUnit, unitChoice, unitText, unitsOf } from './units.js';
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';

export const stable = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
export const same = (a, b) => stable(a) === stable(b);

const RC = APP_URL.redcapNs;
// settings that one edit changes together
const UNITS = {
  text: ['text', '_text'],
  condition: ['enableWhen', 'enableBehavior', FHIR.enableWhenExpression, RC + 'branching-logic', RC + 'branching-kept'],
  calculation: [FHIR.calculatedExpression, RC + 'calc-expression'],
  readOnly: ['readOnly', '_readOnly'],
  hidden: [FHIR.hidden, FHIR.hiddenSdc],
  initial: ['initial', '_initial', FHIR.initialExpression],
  options: ['answerOption', 'answerValueSet', FHIR.answerExpression, FHIR.answerOptionsToggleExpression],
  note: ['item', RC + 'field-note'],
  units: [FHIR.unit, FHIR.unitOption, FHIR.unitValueSet],
  annotation: [RC + 'annotation'],
};
const UNIT_OF = new Map(Object.entries(UNITS).flatMap(([unit, keys]) => keys.map((key) => [key, unit])));
const unitOf = (key) => UNIT_OF.get(key) ?? key;
const APPLIED = RC + 'applied';
// which edit decides whether the import applied something
const FLAG_UNIT = { NOTE: 'note', PLACES: RC + 'text-validation', LOGIC: 'condition', CALC: 'calculation', 'CALC-KEPT': 'calculation' };

const FAMILY = { string: 'text', text: 'text', url: 'text', integer: 'number', decimal: 'number', quantity: 'number', choice: 'choice', 'open-choice': 'choice' };
export const familyOf = (type) => FAMILY[type] ?? type;
// what stays with a question whose type was changed
const OF_ANY_TYPE = new Set(['linkId', 'prefix', '_prefix', 'code', 'definition', 'required', '_required', FHIR.designNote, FHIR.supportLink, FHIR.shortText, FHIR.renderingXhtml, FHIR.renderingStyle, FHIR.usageMode]);
const UNITS_OF_ANY_TYPE = new Set(['text', 'condition', 'readOnly', 'hidden', 'note', 'annotation']);
const KNOWN = new Set(Object.entries(FHIR).filter(([, url]) => typeof url === 'string').map(([, url]) => url));

/** The parts of an item that belong to one unit, to compare two of them. */
function partOf(item, unit) {
  const out = {};
  for (const [key, value] of Object.entries(item)) if (key !== 'extension' && unitOf(key) === unit) out[key] = value;
  const extension = (item.extension ?? []).filter((e) => unitOf(e.url) === unit);
  return { ...out, extension };
}
const unitNames = (...items) => new Set(items.flatMap((i) => [...Object.keys(i).filter((k) => k !== 'extension'), ...(i.extension ?? []).map((e) => e.url)].map(unitOf)));

const tagValue = (row, name) => { const tag = scanTags(row.annotation).find((t) => t.name === name); return tag && (tag.value ?? ''); };
const sameTags = (a, b, ...names) => names.every((n) => tagValue(a, n) === tagValue(b, n));
export const calculationOf = (row) => (row.fieldType === 'calc' ? row.choices : ['text', 'notes'].includes(row.fieldType) ? calcTag(row.annotation)?.args : undefined)?.trim();
/** Was the logic of a field edited? */
const sameLogic = (a, b) => a.branchingLogic.trim() === b.branchingLogic.trim();
/** The settings of a unit taken from another version of the question. */
export function takeUnit(item, from, unit) {
  for (const key of UNITS[unit]) { delete item[key]; if (from[key] !== undefined) item[key] = from[key]; }
  setExtension(item, [...(item.extension ?? []).filter((e) => unitOf(e.url) !== unit), ...partOf(from, unit).extension]);
}
const isCondition = (item) => partOf(item, 'condition');
/** Is the condition that REDCap says another one: its logic was edited, or a question it reads? */
export const conditionChanged = (then, now, b, c) => !sameLogic(then, now) || !same(isCondition(b), isCondition(c));

// ── answer options ──
const LITERAL = { valueInteger: /^-?\d+$/, valueDate: /^\d{4}-\d{2}-\d{2}$/, valueTime: /^\d{2}:\d{2}(:\d{2})?$/, valueString: /[^]/ };
const plainOption = (key, code) => ({ [key]: key === 'valueInteger' ? Number(code) : code });
const withoutStart = ({ initialSelected, ...option }) => option; // eslint-disable-line no-unused-vars

/** Written code → the option of the original it was written for, by the choices as they were exported. */
export function writtenOptions(original, then) {
  const options = (original.answerOption ?? []).filter((o) => choiceOf(o)?.code);
  return then && ['radio', 'dropdown', 'checkbox'].includes(then.fieldType) ? choiceList(then.choices).slice(0, options.length).map(([code, label], i) => ({ code, label, option: options[i] })) : [];
}

/** Gives the options that a field has now what the original says of them: code systems, scores, plain values. */
export function restoreOptions(item, original, then, now, lost = () => {}) {
  if (!item.answerOption) return;
  const written = writtenOptions(original, then);
  if (!written.length) return;
  const unused = new Set(written);
  const claim = (test) => { const hit = [...unused].find(test); unused.delete(hit); return hit; };
  const startEdited = !sameTags(then, now, 'DEFAULT');
  const kind = plainKeyOf(written[0].option);
  const plain = kind && written.every((w) => plainKeyOf(w.option) === kind);
  const hits = new Map(); // the ones that are as they were are found first
  for (const o of item.answerOption) { const hit = claim((w) => w.code === o.valueCoding.code && w.label === o.valueCoding.display); if (hit) hits.set(o, hit); }
  const only = (list, label) => list.filter((x) => x === label).length === 1; // a label that says which option it is, whatever its code
  const [labels, labelsNow] = [written.map((w) => w.label), item.answerOption.map((o) => o.valueCoding.display)];
  const recoded = new Set();
  const numbered = labels.every((l) => labelsNow.includes(l)) || labelsNow.every((l) => labels.includes(l)); // numbered anew; else the labels were edited, and a code says which option it is
  for (const o of item.answerOption) if (numbered && !hits.has(o) && only(labels, o.valueCoding.display) && only(labelsNow, o.valueCoding.display)) { const hit = claim((w) => w.label === o.valueCoding.display); if (hit) { hits.set(o, hit); recoded.add(o); } }
  for (const o of item.answerOption) if (!hits.has(o)) {
    const hit = claim((w) => w.code === o.valueCoding.code);
    if (hit) hits.set(o, hit);
    const other = written.find((w) => w !== hit && w.label === o.valueCoding.display && w.option.extension?.length);
    if (other) lost(`the settings of the option "${other.label}" with the code "${other.code}", whose label is on the code "${o.valueCoding.code}" now,`);
  }
  item.answerOption = item.answerOption.map((o) => {
    const { code, display } = o.valueCoding;
    const hit = hits.get(o);
    const start = o.initialSelected ? { initialSelected: true } : {};
    if (!hit) return { ...(plain && code === display && LITERAL[kind]?.test(code) ? plainOption(kind, code) : { valueCoding: o.valueCoding }), ...start };
    const was = startEdited ? { ...withoutStart(hit.option), ...start } : hit.option;
    if (recoded.has(o)) { // another code: the system does not have it
      const { valueCoding, ...rest } = Object.fromEntries(Object.entries(was).filter(([key]) => key !== plainKeyOf(was)));
      const { system, ...coding } = valueCoding ?? { display };
      if (was.valueReference) lost(`the reference "${was.valueReference.reference}" of the option "${display}", which has another code now,`);
      if (system) lost(`the code system of the option "${display}", which has another code now,`);
      return { valueCoding: { ...coding, code }, ...rest };
    }
    if (hit.label === display) return was;
    if (!was.valueCoding) { const key = plainKeyOf(was) ?? 'valueReference'; const { [key]: value, ...rest } = was; return key === 'valueReference' ? { ...rest, valueReference: { ...value, display } } : { valueCoding: { code, display }, ...rest }; }
    const { _display: translated, ...coding } = was.valueCoding;
    if (translated?.extension?.length) lost(`the translations of the option "${hit.label}", which has another label now,`);
    return { ...was, valueCoding: { ...coding, display } };
  });
}

// ── starting values and units ──
/** A starting value as REDCap says it, in the type of the question. */
function typedInitial(initial, type, unit, units) {
  return initial?.map((v) => {
    if (type === 'url' && v.valueString !== undefined) return { valueUri: v.valueString };
    if (type === 'reference' && v.valueString !== undefined) return { valueReference: { reference: v.valueString } };
    if (type !== 'quantity') return v;
    const { value = v.valueDecimal ?? v.valueInteger, ...said } = v.valueQuantity ?? {};
    const known = unit ?? units.find((u) => [unitChoice(u), u.code].includes(said.code ?? said.unit));
    return { valueQuantity: { ...(value === undefined ? {} : { value }), ...(known ? codingAsUnit(known) : said) } };
  });
}

/** The units of the dropdown now, with what the original says of the ones it had. */
const unitsNow = (item, original) => (item.extension ?? []).filter((e) => e.url === FHIR.unitOption).map((e) => {
  const was = unitsOf(original).find((u) => unitChoice(u) === e.valueCoding.code);
  if (!was) return e;
  const { _display, ...coding } = was;  
  return { url: FHIR.unitOption, valueCoding: unitText(was).replace(/\|/g, '/') === e.valueCoding.display ? was : { ...coding, display: e.valueCoding.display } };
});

/**
 * @param o     the question of the original (its help text is its only child)
 * @param b, c  the same field as a questionnaire says it when nothing else is known: as it was exported, as it is now
 * @param rules place among the extensions of `o` → the rule it is now, null when its warning was deleted
 * @param lost  called with what was dropped, in words
 */
export function mergeQuestion(o, b, c, { then, now, rules, unitGone, lost }) {
  const checks = (item) => partOf(item, RC + 'text-validation');
  const checked = !['string', 'text'].includes(o.type) && b.type === 'string' && c.type === 'string' && !same(checks(b), checks(c)); // a text with a format is nothing but a text
  const retyped = checked || b.type !== c.type && !(o.type === 'quantity' && familyOf(c.type) === 'number' && b.type !== 'quantity');
  const another = retyped && familyOf(o.type) !== familyOf(c.type);
  const type = retyped ? c.type : o.type;
  const changed = new Set([...unitNames(o, b, c)].filter((unit) => !same(partOf(b, unit), partOf(c, unit))));
  const decide = (unit, isChanged) => { if (isChanged) changed.add(unit); else changed.delete(unit); };
  decide('condition', conditionChanged(then, now, b, c));
  decide('hidden', !sameTags(then, now, 'HIDDEN'));
  decide('annotation', then.annotation !== now.annotation && !same(partOf(b, 'annotation'), partOf(c, 'annotation')));
  decide('calculation', changed.has('calculation') || calculationOf(then) !== calculationOf(now));
  decide('readOnly', !sameTags(then, now, 'READONLY') || changed.has('calculation'));
  decide('initial', !sameTags(then, now, 'DEFAULT', 'TODAY') || !same(b.initial, c.initial));
  changed.delete('linkId'); changed.delete('type'); changed.delete(APPLIED); changed.delete(FHIR.constraint);
  if (unitGone) changed.add('units');
  const dropped = new Set();
  if (another) {
    for (const unit of unitNames(o)) {
      if (UNITS_OF_ANY_TYPE.has(unit) || OF_ANY_TYPE.has(unit) || unit === FHIR.constraint || unit === 'type' || unit === APPLIED) continue;
      if (/^https?:/.test(unit) && !KNOWN.has(unit) && !unit.startsWith(RC)) continue; // nobody here knows what it says
      if (!changed.has(unit)) dropped.add(unit);
      changed.add(unit);
    }
    for (const unit of unitNames(c)) if (!UNITS_OF_ANY_TYPE.has(unit) && !OF_ANY_TYPE.has(unit) && ![FHIR.constraint, 'type', APPLIED, 'linkId'].includes(unit)) changed.add(unit);
  }
  if (type === 'choice' && o.type === 'open-choice') changed.add(FHIR.openLabel);

  const item = {};
  for (const key of new Set([...Object.keys(o), ...Object.keys(c)])) {
    if (key === 'extension') { item.extension = []; continue; }
    const value = (changed.has(unitOf(key)) ? c : o)[key];
    if (value !== undefined) item[key] = value;
  }
  item.linkId = c.linkId;
  item.type = type;
  item.extension = (o.extension ?? []).flatMap((e, i) => {
    if (rules.has(i)) { const next = rules.get(i); return next && !(changed.has(e.url) && e.url !== FHIR.constraint) ? [next] : []; }
    return e.url === APPLIED || changed.has(unitOf(e.url)) || (another && e.url === FHIR.constraint) ? [] : [e];
  });
  item.extension.push(...(c.extension ?? []).filter((e) => e.url !== APPLIED && e.url !== FHIR.constraint && changed.has(unitOf(e.url))));

  if (changed.has('units')) {
    const units = unitsNow(c, o);
    item.extension = [...item.extension.filter((e) => unitOf(e.url) !== 'units'), ...units];
    if (unitGone) lost(`the unit "${unitText(fixedUnit(o))}", which the field note does not name any more,`);
  }
  if (changed.has('initial')) {
    const initial = typedInitial(c.initial, type, unitGone ? null : fixedUnit(o), unitsOf(item));
    if (initial) item.initial = initial; else delete item.initial;
  } else if (unitGone && item.initial) item.initial = item.initial.map((v) => (v.valueQuantity ? { valueQuantity: { value: v.valueQuantity.value } } : v));
  // the options say which are chosen at the start, unless the original said it beside them
  if (type.endsWith('choice') && item.initial && changed.has('options')) {
    const codes = new Set((item.answerOption ?? []).map((a) => choiceOf(a)?.code));
    item.initial = item.initial.filter((v) => type === 'open-choice' || codes.has(choiceOf(v)?.code));
    if (!item.initial.length) delete item.initial;
  }
  if (changed.has('note') && item.item) item.item = item.item.map((help) => ({ ...(o.item?.find(isHelp) ?? help), text: help.text }));
  if (changed.has('note')) for (const help of item.item ?? []) delete help._text;

  const flags = (from) => (from.extension?.find((e) => e.url === APPLIED)?.valueString ?? '').split(',').filter(Boolean);
  const applied = [...new Set([...flags(o), ...flags(c)])].filter((flag) => flags(changed.has(FLAG_UNIT[flag] ?? 'annotation') ? c : o).includes(flag));
  const noted = item.extension.some((e) => e.url.startsWith(RC));
  if (applied.length && (noted || flags(o).length)) {
    const at = (o.extension ?? []).findIndex((e) => e.url === APPLIED);
    item.extension.splice(at < 0 ? item.extension.length : at, 0, { url: APPLIED, valueString: applied.join(',') });
  }
  if (!item.extension.length) delete item.extension;
  if (another && (o.extension ?? []).some((e, i) => e.url === FHIR.constraint && !rules.has(i))) dropped.add(FHIR.constraint);
  if (o._text && !item._text) lost('the translations or formatting of its former text');
  if (o.item?.find(isHelp)?._text && !item.item?.find(isHelp)?._text) lost('the translations or formatting of its former help text');
  if (dropped.size) lost(`the settings of its former type "${o.type}"`);
  return item;
}

export const setExtension = (item, extension) => { if (extension.length) item.extension = extension; else delete item.extension; };
export const setHidden = (item, hidden) => setExtension(item, [...(item.extension ?? []).filter((e) => !isHiddenExt(e)), ...(hidden ? [{ url: FHIR.hidden, valueBoolean: true }] : [])]);
export const setReadOnly = (item, readOnly) => { if (readOnly) item.readOnly = true; else delete item.readOnly; };
