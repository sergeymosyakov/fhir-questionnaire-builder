// ── FHIR R4 Questionnaire → XLSForm workbook ──
// toSheets(questJson, { issues? }) → { survey, choices, settings } as rows; fromFHIR(questJson) → .xlsx bytes.
// A stored original (see to-fhir.js) is written back only while it still means what the questionnaire says,
// or when it never had a FHIR form; a field the user removed in the builder stays removed.
import { parseExpr } from '../formula/parse-xpath.js';
import { toEnableWhen, requiredWhenPath, requiredKey, constraintKey, constraintPath, togglesOf, isExpression } from './expr.js';
import { toFhirPath } from '../formula/to-fhirpath.js';
import { cqfExpressionOf } from '../../cqf-expression.js';
import { classifyType, xlsTypeFor, COLUMNS, MAX_NAME, fixedRepeatCount } from './types.js';
import { TODAY } from '../formula/text.js';
import { clockTest } from '../formula/clock.js';
import { wholePattern } from '../formula/pattern.js';
import { relevantFromFhirPath } from './relevant.js';
import { formulaFromFhirPath } from './formula.js';
import { TO_UPPER, TO_LOWER } from '../formula/case-map.js';
import { listQuestions, questionTypes } from '../formula/questions.js';
import { variableRows, VARIABLE_COLUMN } from './variables.js';
import { cqlReader, CQL, PATIENT } from './cql.js';
import { optionExtras, withPrefix, exclusiveParts, computedChoices, keptAnswers, stampOption, OPTION_COLUMN, ANSWERS_COLUMN } from './options.js';
import { writePresentation, retype, ITEM_COLUMN } from './presentation.js';
import { breakCycles } from './cycles.js';
import { constraintCell, keptRules, initialCell, hasLimits, sentences } from './behaviour.js';
import { KEPT, keptText, stampRow, weightCell, WEIGHT_COLUMN } from './kept.js';
import { getFhirpath } from '../../../core/fhirpath.js';
import { writeWorkbook, readWorkbook, readProperties } from './xlsx.js';
import { propertiesOf } from '../metadata-properties.js';
import { originalSheet } from './original.js';
import { langColumn } from './lang.js';
import { AFTER, describeAnswers, entryCount, hasEntries, namesBeside, saidType, spread, startingUnit, SYSTEM_COLUMN, systemsIn, TYPE_COLUMN, unitAtStart, unitList, unitOption } from './answers.js';
import { fixedUnit, unitsOf } from '../units.js';
import { initialFor } from './to-fhir.js';
import { columnFor } from './media.js';
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';

const XL = APP_URL.xlsformNs;
const MAX_CELL = 32767;
const SHOWN = /^(label|hint|image|big-image|audio|video|media)(::|$)/i; // columns that put something on screen
const CHOICE_TYPES = new Set(['choice', 'open-choice']);

const safeJson = (text, fallback) => { try { const v = JSON.parse(text); return v && typeof v === 'object' && Array.isArray(v) === Array.isArray(fallback) ? v : fallback; } catch { return fallback; } }; // the stored shape must be the expected one
const xlExt = (item, name) => item.extension?.find((e) => e.url === XL + name)?.valueString;
const fhirExt = (item, url) => item.extension?.find((e) => e.url === url);
const stable = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
// a column name read back from the questionnaire: text, and never the question's own type or name
const safeCol = (c) => (typeof c === 'string' && c && !['type', 'name'].includes(c.toLowerCase()) ? c : '');
// a number as XPath 1.0 reads it: no exponent
const num = (n) => (/e/i.test(String(n)) ? n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 }) : String(n));
// XPath has no escape inside a string: the other quote is used, and concat() when the text holds both
const lit = (s) => {
  const t = String(s);
  if (!t.includes("'")) return `'${t}'`;
  return t.includes('"') ? `concat(${t.split("'").map((p) => `'${p}'`).join(`, "'", `)})` : `"${t}"`;
};
const isHidden = (item) => !!(fhirExt(item, FHIR.hidden) || fhirExt(item, FHIR.hiddenSdc));
const hasControl = (item, code) => !!fhirExt(item, FHIR.itemControl)?.valueCodeableConcept?.coding?.some((k) => k.code === code);
const isHelp = (c) => c.type === 'display' && c.extension?.some((e) => e.url === FHIR.itemControl && e.valueCodeableConcept?.coding?.some((k) => k.code === 'help'));

// the translations of a text: { language code: text }
const translationsIn = (extensions) => {
  const out = Object.create(null);
  for (const e of extensions || []) {
    if (e?.url !== FHIR.translation) continue;
    const lang = e.extension?.find((x) => x.url === 'lang')?.valueCode;
    const content = e.extension?.find((x) => x.url === 'content')?.valueString;
    if (typeof lang === 'string' && lang && content != null) out[lang] = String(content);
  }
  return out;
};

/** One answerOption → { name, label, tr? }, or null when it has no value XLSForm can hold. */
function optionOf(o) {
  const vc = o.valueCoding;
  if (vc) {
    const name = vc.code || vc.display;
    const tr = translationsIn(o._valueCoding?._display?.extension);
    const weight = weightCell(o);
    const extra = optionExtras(o);
    return name ? { name: String(name), label: withPrefix(String(vc.display || vc.code), extra.prefix), ...(extra.cell || extra.inside ? { extra } : {}), ...(weight ? { weight } : {}), ...(vc.system ? { system: vc.system } : {}), ...(Object.keys(tr).length ? { tr: { ...tr } } : {}) } : null;
  }
  const v = o.valueString ?? o.valueInteger ?? o.valueDecimal ?? o.valueDate ?? o.valueTime;
  const extra = optionExtras(o);
  return v === undefined || v === '' ? null : { name: String(v), label: withPrefix(String(v), extra.prefix), ...(extra.cell || extra.inside ? { extra } : {}) };
}

// (`types` maps a question to { type, repeats, ack })
// a repeat with equal min and max has a fixed number of rows; otherwise the kept text comes back, unless the builder changed the count it was applied as
function repeatCountFor(item, kept) {
  const fixed = fixedRepeatCount(item);
  if (fixed !== undefined) return String(fixed);
  if (calculatedCountHolds(item)) return kept || '';
  const limited = [FHIR.minOccurs, FHIR.maxOccurs].some((url) => fhirExt(item, url)); // set in the builder since: the text that was never applied gives way
  return limited || xlExt(item, 'repeat_count_applied') ? '' : kept || '';
}
// a calculated repeat_count: minOccurs and maxOccurs both carry the FHIRPath the import made of it, unchanged
export const calculatedCountHolds = (item) => {
  const made = xlExt(item, 'repeat_count_expr');
  const at = (url) => (item.extension || []).find((e) => e.url === url);
  const of = (url) => cqfExpressionOf(at(url)?._valueInteger);
  return !!made && of(FHIR.minOccurs) === made && of(FHIR.maxOccurs) === made && at(FHIR.minOccurs).valueInteger === undefined && at(FHIR.maxOccurs).valueInteger === undefined; // a number set beside it is a change
};
// the FHIRPath of stored XLSForm text, in the current form and the earlier one (stored questionnaires keep the form they were made with)
// what this release and the earlier ones made of a cell, to recognise the text behind a stored FHIRPath
const WAYS = [{ legacy: false }, { earlier: true }, { legacy: true }, { legacy: false, before: true }, { legacy: false, before: 'last' }];
const fhirPathsOf = (text, ctx) => (text ? WAYS.map((way) => toFhirPath(parseExpr(text), { ...ctx, ...way })) : []);
const sameFhirPath = (text, stored, ctx) => {
  if (!stored) return false;
  // a url was read as text by earlier releases
  const asText = (name) => { const q = ctx.typeOf(name); return q?.uri ? { ...q, uri: false } : q; };
  return fhirPathsOf(text, ctx).includes(stored) || fhirPathsOf(text, { ...ctx, typeOf: asText }).includes(stored);
};
/** A rule on answers that are entries of a repeat: one that passes is enough. ODK refuses to compare all of them at once. */
function ofEntries(ref, op, value, more = '', test = (o) => `. ${o} ${value}`) {
  const some = `count(${ref}[${test(op)}${more}]) > 0`;
  if (op !== '!=') return some;
  return `(count(${ref}[. != '' and ${more ? `not(${test('=')}${more})` : test('!=')}]) > 0 or count-non-empty(${ref}) = 0)`;
}

function relevantFrom(item, types, itemOf) {
  const parts = (item.enableWhen || []).map((w) => {
    const ref = '${' + w.question + '}';
    const equality = w.operator === '=' || w.operator === '!=';
    const q = types.get(w.question) || {};
    if (w.operator === 'exists') return q.shape === 'entries' ? `count-non-empty(${ref}) ${w.answerBoolean ? '>' : '='} 0` : w.answerBoolean ? `${ref} != ''` : `${ref} = ''`;
    let v;
    if (w.answerCoding) v = w.answerCoding.code;
    else if (w.answerBoolean !== undefined) { if (types.get(w.question)?.ack && !w.answerBoolean) return null; v = types.get(w.question)?.ack ? 'OK' : w.answerBoolean ? 'yes' : 'no'; }
    else if (w.answerQuantity) { if (!q.quantity) return null; v = w.answerQuantity.value; }
    else if (w.answerReference) { if (!q.reference || !equality) return null; v = w.answerReference.reference; }
    else v = w.answerInteger ?? w.answerDecimal ?? w.answerString ?? w.answerDate ?? w.answerDateTime ?? w.answerTime;
    if (v === undefined) return null;
    const value = typeof v === 'number' ? num(v) : /^date/.test(q.type || '') && /^\d{4}-\d{2}-\d{2}$/.test(v) ? `date(${lit(v)})` : lit(v);
    // the builder minds the unit only where the answer is or is not the value
    const unit = equality ? w.answerQuantity?.code ?? w.answerQuantity?.unit : undefined;
    if (unit !== undefined) {
      const units = unitsOf(itemOf(w.question));
      const known = units.find((u) => [u.code, u.display].includes(unit));
      const field = q.parts && Object.values(q.parts)[0];
      if (!field) { // no row for the unit: it is the only one, or the one a hidden quantity holds
        const target = itemOf(w.question);
        const held = isHidden(target) && !fhirExt(target, FHIR.calculatedExpression) ? target.initial?.[0]?.valueQuantity : null;
        if (!held && units.length !== 1) return isHidden(target) && !fhirExt(target, FHIR.calculatedExpression) ? (w.operator === '=' ? 'false()' : 'true()') : null; // never answered, or a unit the file does not know
        if (held ? (held.code || held.unit) !== unit : !known) return w.operator === '=' ? 'false()' : 'true()';
      }
      else {
        const wanted = lit(units.length ? known ? unitOption(known).name : unit : unit);
        if (q.shape === 'entries') return ofEntries(ref, w.operator, value, ` and ../${field} = ${wanted}`);
        const is = `${ref} = ${value} and \${${field}} = ${wanted}`;
        return w.operator === '=' ? `(${is})` : `not(${is})`;
      }
    }
    // a rule on a date-time reads a day as its midnight in Greenwich (see compareValue)
    const moment = q.type === 'dateTime' && value.startsWith('date(') ? `${v}T00:00:00Z` : v;
    const clock = (at) => (op) => clockTest(at, op, moment, q.type) ?? `${at} ${op} ${value}`;
    if (q.shape === 'entries') return ofEntries(ref, w.operator, value, '', clock('.'));
    // of several answers `!=` holds when any of them differs, as well as when there is none
    if (q.repeats && (w.answerCoding || CHOICE_TYPES.has(q.type)) && equality) return w.operator === '=' ? `selected(${ref}, ${lit(v)})` : `(not(selected(${ref}, ${lit(v)})) or count-selected(${ref}) > 1)`;
    return clock(ref)(w.operator);
  });
  if (parts.some((p) => p === null)) return null;
  return parts.join(item.enableBehavior === 'any' ? ' or ' : ' and ');
}

// min/max, maxLength and regex have no column of their own in XLSForm: they become one constraint
function limitsConstraint(item) {
  const get = (u) => fhirExt(item, u);
  const val = (e) => e && (e.valueInteger ?? e.valueDecimal ?? e.valueDate ?? e.valueDateTime ?? e.valueTime);
  const fmt = (v) => (typeof v === 'number' ? num(v) : /^date/.test(item.type) && /^\d{4}-\d{2}-\d{2}$/.test(v) ? `date(${lit(v)})` : lit(v)); // a date question compares as a date, a text one as text
  const parts = [];
  const min = val(get(FHIR.minValue)), max = val(get(FHIR.maxValue));
  // a day limits a date-time by its day, and a part of a second is more than an answered time tells (see temporalOrder)
  const limit = (op, v) => clockTest('.', op, item.type === 'time' ? String(v).replace(/\.\d+$/, '') : v, item.type) ?? `${item.type === 'dateTime' && fmt(v).startsWith('date(') ? 'date(.)' : '.'} ${op} ${fmt(v)}`;
  if (min !== undefined) parts.push(limit('>=', min));
  if (max !== undefined) parts.push(limit('<=', max));
  const minLength = get(FHIR.minLength)?.valueInteger;
  if (minLength) parts.push(`string-length(.) >= ${minLength}`);
  parts.push(...exclusiveParts(item));
  if (item.maxLength) parts.push(`string-length(.) <= ${item.maxLength}`);
  const places = get(FHIR.maxDecimalPlaces)?.valueInteger;
  if (places !== undefined && item.type === 'decimal') parts.push(`. = round(., ${places})`);
  const re = get(FHIR.regex)?.valueString;
  const whole = re ? wholePattern(re, { flags: true }) : null;
  if (whole !== null) parts.push(`regex(., ${lit(whole)})`);
  return parts.join(' and ');
}

// stored words that the current item state decides (multiline, minimal) are rebuilt; the others stay
function appearanceFor(item, type) {
  const stateDriven = (w) => (w === 'multiline' && type === 'text') || (w === 'minimal' && /^select_one \S+$/.test(type)); // the importer turned only these into FHIR state
  const words = (xlExt(item, 'appearance') || '').split(/\s+/).filter((w) => w && !stateDriven(w));
  if (type === 'text' && item.type === 'text') words.push('multiline');
  if (/^select_one \S+$/.test(type) && hasControl(item, 'drop-down')) words.push('minimal');
  return words.join(' ');
}

// range: start/end/step follow the slider's limits (a stored decimal stays while its integer is unchanged, a removed limit goes), other
// stored keys stay; a question that is no longer a range drops the range's keys; other types keep what was stored
function parametersFor(item, type) {
  const stored = xlExt(item, 'parameters') || '';
  const wasRange = classifyType(xlExt(item, 'type') || '').scalar === 'range';
  const pairs = stored.split(/[;,\s]+/).filter(Boolean).map((kv) => { const i = kv.indexOf('='); return i < 0 ? [kv, undefined] : [kv.slice(0, i), kv.slice(i + 1)]; });
  const rangeKeys = new Set(['start', 'end', 'step']);
  const importable = (k, v) => v !== undefined && Number.isFinite(Number(v)) && (k !== 'step' || Number(v) >= 1);
  if (type !== 'range') return wasRange ? pairs.filter(([k]) => !rangeKeys.has(k)).map(([k, v]) => (v === undefined ? k : `${k}=${v}`)).join(' ') : stored;
  const get = (u) => fhirExt(item, u);
  const now = { start: get(FHIR.minValue)?.valueInteger, end: get(FHIR.maxValue)?.valueInteger, step: get(FHIR.sliderStepValue)?.valueInteger };
  const out = new Map(pairs);
  for (const [k, v] of Object.entries(now)) {
    if (v === undefined) { if (importable(k, out.get(k))) out.delete(k); continue; } // only a value the importer turned into FHIR can have been removed there
    const was = out.get(k);
    if (!(was !== undefined && Math.trunc(Number(was)) === v)) out.set(k, String(v)); // 0.5 became 0 on import: unchanged
  }
  return [...out].map(([k, v]) => (v === undefined ? k : `${k}=${v}`)).join(' ');
}

// a new name for every linkId that is not an XLSForm name, clear of the ones in use
function xlsNames(ids, inUse) {
  const taken = new Set([...ids, ...inUse].map((id) => String(id).toLowerCase())); // XLSForm names differ by more than case
  const out = new Map();
  for (const id of ids) {
    if (!id || MAX_NAME.test(id)) continue;
    const safe = id.replace(/[^A-Za-z0-9_.-]/g, '_');
    const base = /^[A-Za-z_]/.test(safe) ? safe : `q_${safe}`;
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base}_${n}`;
    taken.add(name.toLowerCase());
    out.set(id, name);
  }
  return out;
}

export function toSheets(q, opts = {}) {
  const issues = opts.issues || [];
  const note = (severity, nodeId, message) => issues.push({ severity, nodeId: nodeId || '', message });

  const types = questionTypes(q.item, (i) => ({ ack: classifyType(xlExt(i, 'type') || '').scalar === 'acknowledge' }));
  // the rows beside a question: the repeat around its answers, the unit of its number
  const declared = (q.extension || []).map((e) => e.valueExpression?.name).filter(Boolean);
  const beside = namesBeside(q.item, new Set([...types.keys(), ...declared].map((n) => String(n).toLowerCase())));
  describeAnswers(q.item, types, beside);
  const byId = new Map();
  const locked = new Set(); // what cannot be answered: read-only, always or on a condition, or in a group that is
  const index = (items, inside = false) => { // a question does not lock the ones under it
    for (const i of items || []) {
      byId.set(i.linkId, i);
      const lock = inside || !!i.readOnly || !!i._readOnly?.extension?.length;
      if (lock) locked.add(i.linkId);
      index(i.item, i.type === 'group' && lock);
    }
  };
  index(q.item);
  const typeOf = (n) => types.get(n);
  const questions = () => listQuestions(q.item);

  // XLSForm needs one name per choice, and no space in the name of a select_multiple choice
  // (a repeated name is legal with allow_choice_duplicates, e.g. cascading selects: it is reported, and dropped only for a value set)
  const uniqueOptions = (item, options, drop = false) => {
    const seen = new Set();
    return options.filter((o) => {
      if (seen.has(o.name)) { note('warning', item.linkId, `The option name "${o.name}" is used twice (for example by two systems)${drop ? '; it is exported once' : ''}.`); if (drop) return false; }
      if (item.repeats && /\s/.test(o.name)) note('warning', item.linkId, `The option name "${o.name}" has a space, which a select_multiple question cannot hold.`);
      seen.add(o.name);
      return true;
    });
  };
  // options come from answerOption, or from a contained ValueSet the question points at (#id)
  const choiceOptions = (item) => {
    const ref = item.answerValueSet;
    const vs = !item.answerOption?.length && ref?.startsWith('#') ? (q.contained || []).find((r) => r.resourceType === 'ValueSet' && r.id === ref.slice(1)) : null;
    if (!vs) return uniqueOptions(item, (item.answerOption || []).map(optionOf).filter(Boolean));
    const systems = new Map((vs.compose?.include || []).flatMap((i) => (i.concept || []).map((c) => [c, i.system])));
    const flat = (list) => list.flatMap((c) => [c, ...flat(c.contains || [])]);
    const excluded = new Set((vs.compose?.exclude || []).flatMap((i) => (i.concept || []).map((c) => c.code)));
    const concepts = (vs.expansion?.contains?.length ? flat(vs.expansion.contains).filter((c) => !c.abstract && !c.inactive) : (vs.compose?.include || []).flatMap((i) => i.concept || [])).filter((c) => !excluded.has(c.code));
    if ((vs.compose?.exclude || []).some((i) => !i.concept || i.filter || i.valueSet)) note('warning', item.linkId, 'The value set excludes codes by rule; XLSForm cannot hold that, so only listed exclusions are applied.');
    for (const c of concepts) if (c.system) systems.set(c, c.system);
    if (concepts.some((c) => !c.code)) note('warning', item.linkId, 'A concept without a code is not exported.');
    if (!vs.expansion?.contains?.length && (vs.compose?.include || []).some((i) => (i.filter || i.valueSet || i.system) && !i.concept)) note('warning', item.linkId, 'The value set has rules (filters or other value sets) that XLSForm cannot hold; only its listed codes are exported.');
    return uniqueOptions(item, concepts.filter((c) => c.code).map((c) => ({ name: String(c.code), label: String(c.display || c.code), ...(systems.get(c) ? { system: systems.get(c) } : {}) })), true);
  };

  const choicesMeta = safeJson(q.extension?.find((e) => e.url === XL + 'choices')?.valueString, {});
  const headers = safeJson(q.extension?.find((e) => e.url === XL + 'headers')?.valueString, {});
  const orderOf = (cols, order) => { const o = Array.isArray(order) ? order.filter((c) => typeof c === 'string') : []; const rank = (c) => { const i = o.indexOf(c); return i < 0 ? o.length : i; }; return [...cols].sort((a, b) => rank(a) - rank(b)); }; // imported columns keep their order, new ones follow
  const unusedEntries = Array.isArray(choicesMeta.unused) ? choicesMeta.unused.filter((u) => u && typeof u === 'object') : [];
  const reserved = new Set(unusedEntries.map((u) => u.list)); // lists no question used on import keep their names
  const lists = new Map();      // list name → { options, orig (the list's name in the imported workbook) }
  const listByKey = new Map();  // name + options → list name
  const takeList = (base, options) => {
    const key = base + '\u0000' + stable(options);
    if (listByKey.has(key)) return listByKey.get(key);
    let name = base;
    for (let n = 2; lists.has(name) || reserved.has(name); n++) name = `${base}_${n}`;
    lists.set(name, { options, orig: base }); listByKey.set(key, name);
    return name;
  };
  // (a list name made of a linkId carries no quotes, which JavaRosa reads it inside, and no ${reference})
  const questionLists = new Set(); // the others hold units, whose translations stay as the file had them
  const listFor = (item, options) => { const name = takeList(xlExt(item, 'list')?.replace(/\s+/g, '_') || `${item.linkId}_list`.replace(/[\s'"${}]+/g, '_'), options); questionLists.add(name); return name; };

  const rows = [];
  const extraCols = new Set();
  const shownBy = new Map(); // row → the condition of the questionnaire its `relevant` was written from
  // ODK does not open a form with a question that has nothing to show (a group, and a row that calculates its value, open without one)
  const labelIfBare = (row, id) => {
    if (/^(calculate|hidden|begin )/.test(row.type) || row.calculation || Object.keys(row).some((c) => SHOWN.test(c) && row[c])) return;
    row.label = id;
    note('warning', id, `"${id}" has no text; XLSForm needs one, so its name is written as the label.`);
  };
  let needsYesNo = false;

  const newRow = (o) => Object.assign(Object.create(null), o); // a column may be called "constructor"
  // does the text give these very rules when the file is read?
  const systemsOf = (id) => systemsIn(byId.get(id)?.answerOption);
  const readAs = { typeOf: (id) => { const t = typeOf(id); return t && { ...t, ...(byId.has(id) ? { systems: systemsOf(id) } : {}), ...(t.shape === 'entries' ? { repeats: true } : {}) }; } };
  const readsBack = (text, now) => {
    const made = toEnableWhen(parseExpr(text), readAs);
    return !!made && stable({ enableWhen: made.enableWhen, ...(made.enableBehavior ? { enableBehavior: made.enableBehavior } : {}) }) === stable(now);
  };
  const variables = variableRows(q, opts.fhirpath ?? getFhirpath(), { typeOf, questions, repeatChain: [] });
  for (const v of variables.rows) { rows.push(newRow(v)); extraCols.add(VARIABLE_COLUMN); extraCols.add(KEPT.calculation); if (v.fhir_type) extraCols.add('fhir_type'); if (v.type === 'select_one @yes_no') needsYesNo = true; }
  for (const name of variables.kept) note('warning', '', `ODK cannot compute the variable "${name}"; the file keeps it for the import back.`);
  for (const name of variables.skipped) note('warning', '', `The variable "${name}" cannot be written in XLSForm; it is not exported.`);
  const cql = cqlReader(q, (name) => typeOf(name) || variables.types.has(name));
  const emit = (item) => {
    if (typeof item.linkId !== 'string' || !item.linkId) { note('warning', '', 'An item without a linkId is not exported.'); return; }
    const row = newRow({ name: item.linkId, label: item.text || '' });
    const kids = item.item || [];
    const helps = kids.filter(isHelp);
    if (helps.length) row.hint = helps[0].text || '';
    // text that came from a translation column goes back to that column, edited or not
    const back = (what, current) => {
      const col = safeCol(safeJson(xlExt(item, what + '_col'), {}).col);
      if (!col || !current) return;
      row[col] = current; row[what] = ''; extraCols.add(col);
      const mirror = safeCol(xlExt(item, what + '_mirror'));
      if (mirror) { row[mirror] = current; extraCols.add(mirror); }
    };
    if (xlExt(item, 'no_label') && item.text === item.linkId) row.label = ''; // the importer used the name for a row without a label
    back('label', row.label);
    if (helps.length) back('hint', row.hint);
    // with no plain column in the imported sheet, edited and new text goes to its translation column too
    for (const what of ['label', 'hint']) {
      const col = safeCol(headers[what]);
      if (col && row[what] && !row[col]) { row[col] = row[what]; row[what] = ''; extraCols.add(col); }
    }
    // a default-language column that repeated the plain text keeps repeating it
    for (const what of ['label', 'hint']) {
      const mirror = safeCol(xlExt(item, what + '_mirror'));
      if (mirror && row[what]) { row[mirror] = row[what]; extraCols.add(mirror); }
    }
    if (helps.length > 1) note('warning', item.linkId, 'XLSForm has one hint per question: only the first help text is exported.');
    const unconv = new Set(safeJson(xlExt(item, 'unconverted'), []));
    const isGroup = item.type === 'group';

    // ── columns every row has: relevant, required, extras ──
    // a conditional required travels as a rule with a known key; it is the XLSForm `required` again while it still says what the condition says
    const origReq = xlExt(item, 'required');
    const reqRule = origReq && !item.required ? (item.extension || []).find((e) => e.url === FHIR.constraint && e.extension?.find((x) => x.url === 'key')?.valueId === requiredKey(item.linkId)) : null;
    const repeatChain = typeOf(item.linkId)?.chain;
    const scope = { typeOf, questions, repeatChain: repeatChain ?? [], variables: variables.types }; // what a formula of this item may read
    const reqText = reqRule?.extension.find((x) => x.url === 'expression')?.valueString;
    const condRequired = !!reqText && WAYS.some((way) => requiredWhenPath(item.linkId, parseExpr(origReq), { typeOf, repeatChain, ...way }) === reqText);
    // the translations of the message of a rule: { language code: text }
    const messageTrs = (key) => translationsIn((item.extension || []).find((e) => e.url === FHIR.constraint && e.extension?.some((x) => x.url === 'key' && x.valueId === key))?.extension.find((x) => x.url === 'human')?._valueString?.extension);
    const messages = { constraint_message: messageTrs(constraintKey(item.linkId)), required_message: condRequired ? messageTrs(requiredKey(item.linkId)) : {} };
    const common = () => {
      const impliedByCount = xlExt(item, 'required_implied') && (fixedRepeatCount(item) !== undefined || calculatedCountHolds(item) || (hasEntries(item) && entryCount(item) !== undefined));
      if (item.required && xlExt(item, 'required_implied') && !impliedByCount) note('warning', item.linkId, 'This repeat was required only because of its repeat_count, which no longer applies; it is exported as required.');
      if (item.required && !impliedByCount) { row.required = 'yes'; row.required_message = xlExt(item, 'required_message') || ''; }
      else if (condRequired || unconv.has('required')) { row.required = xlExt(item, 'required') || ''; row.required_message = xlExt(item, 'required_message') || ''; }
      if (isGroup && item.readOnly) row.read_only = 'yes'; // ODK locks everything in the group
      if (unconv.has('read_only') && !item.readOnly) row.read_only = xlExt(item, 'read_only') || '';
      const origRel = xlExt(item, 'relevant');
      const condition = fhirExt(item, FHIR.enableWhenExpression)?.valueExpression;
      const ewe = condition?.expression?.trim() ? condition.expression : undefined;
      const hasRules = !!item.enableWhen?.length;
      const lockText = xlExt(item, 'read_only');
      const lockExpr = xlExt(item, 'read_only_toggle');
      const roExpr = (item._readOnly?.extension || []).find((e) => e.url === FHIR.cqfExpression)?.valueExpression?.expression;
      const asBefore = !!lockText && !!lockExpr && roExpr === lockExpr; // the read_only condition is the read-only condition of the question, while that is unchanged
      if (asBefore && !item.readOnly) row.read_only = lockText;
      else if (roExpr && item.readOnly && row.type !== 'calculate' && item.type !== 'display') { row[KEPT.readOnly] = keptText('yes', { expression: roExpr }); extraCols.add(KEPT.readOnly); } // locked anyway: the condition waits in the file
      else if (roExpr && !item.readOnly && item.type !== 'display') {
        const made = formulaFromFhirPath(roExpr, opts.fhirpath ?? getFhirpath(), { ...scope, own: item.linkId, condition: true });
        row.read_only = made ?? '';
        row[KEPT.readOnly] = keptText(row.read_only, { expression: roExpr }); extraCols.add(KEPT.readOnly);
        if (!made) note('warning', item.linkId, 'ODK cannot check this read-only condition, so the question can always be edited there; the file keeps it for the import back.');
      } else if (lockExpr && !item.readOnly) note('warning', item.linkId, 'The condition made from the read_only condition was removed, so read_only is not exported.');
      if (item.enableWhen?.length) {
        const now = { enableWhen: item.enableWhen, ...(item.enableBehavior ? { enableBehavior: item.enableBehavior } : {}) };
        const was = origRel ? toEnableWhen(parseExpr(origRel), readAs) : null;
        const same = was && stable({ enableWhen: was.enableWhen, ...(was.enableBehavior ? { enableBehavior: was.enableBehavior } : {}) }) === stable(now);
        const generated = relevantFrom(item, types, (id) => byId.get(id));
        if (same) row.relevant = origRel;
        else if (generated) {
          row.relevant = generated;
          // the rules as they are, where the text would be read as other ones
          if (!ewe && !readsBack(generated, now)) { row[KEPT.relevant] = keptText(generated, now); extraCols.add(KEPT.relevant); }
        } else {
          if (!ewe) { row[KEPT.relevant] = keptText('', now); extraCols.add(KEPT.relevant); }
          note('warning', item.linkId, 'An enableWhen condition could not be written as relevant.');
        }
        if (unconv.has('relevant') && origRel) note('warning', item.linkId, 'The condition text kept from the XLSForm import is replaced by the conditions set in the builder.');
      } else if (origRel && unconv.has('relevant') && !ewe) row.relevant = origRel;
      const byCql = ewe && condition.language === CQL ? cql.formula(ewe, { condition: true }) : null;
      if (ewe && hasRules && condition.language && condition.language !== 'text/fhirpath' && !byCql) {
        note('warning', item.linkId, `The enableWhenExpression of this question is not FHIRPath: ${row.relevant ? 'only its enableWhen rules are exported' : 'it is exported without a condition'}.`);
      } else if (ewe) {
        // the condition text from the import while it still gives this FHIRPath, else a translation
        const made = condition.language === CQL ? byCql?.text
          : sameFhirPath(origRel, ewe, { typeOf, repeatChain }) ? origRel : relevantFromFhirPath(ewe, opts.fhirpath ?? getFhirpath(), { typeOf, repeatChain })
          ?? formulaFromFhirPath(ewe, opts.fhirpath ?? getFhirpath(), { ...scope, own: item.linkId, condition: true });
        // beside enableWhen rules both have to hold, here as in the builder
        if (made && row.relevant) row.relevant = `(${made}) and (${row.relevant})`;
        else if (made) {
          row.relevant = made;
          if (hasRules) note('warning', item.linkId, 'Only the enableWhenExpression of this question is exported: ODK may show it when the builder does not.');
        } else if (!hasRules) note('warning', item.linkId, 'An enableWhenExpression that XLSForm cannot express the same way is not exported.');
        else if (row.relevant) note('warning', item.linkId, 'The enableWhenExpression of this question cannot be written in XLSForm, so only its enableWhen rules are exported: ODK may show it when the builder does not.');
        else note('warning', item.linkId, 'The enableWhenExpression of this question cannot be written in XLSForm either: it is exported without a condition.');
      }
      if (row.relevant && (hasRules || ewe)) shownBy.set(row, { ...(ewe ? { expression: condition.expression, language: condition.language } : {}), enableWhen: item.enableWhen, enableBehavior: item.enableBehavior });
      if (ewe) { // the builder's own shape of the condition, taken back while the cell is unchanged
        row[KEPT.relevant] = keptText(row.relevant || '', { expression: condition.expression, language: condition.language, enableWhen: item.enableWhen, enableBehavior: item.enableBehavior });
        extraCols.add(KEPT.relevant);
      }
      const stale = xlExt(item, 'was_display') && item.type !== 'display'; // a note that became a question: its hint/required/read_only extras are not the question's
      // the media of the question comes back in the column it came from (a new one in the column of its kind)
      const att = fhirExt(item, FHIR.itemMedia)?.valueAttachment;
      if (att?.url) {
        const col = safeCol(xlExt(item, 'media_col')) || columnFor(att.contentType);
        if (/^data:/i.test(att.url)) note('warning', item.linkId, 'The media of this item is stored in the questionnaire itself; XLSForm keeps media in separate files, so it is not exported.');
        else if (!row[col]) { row[col] = String(att.url); if (!COLUMNS.includes(col)) extraCols.add(col); }
      }
      // the other languages: the kept columns, with the text of the translations (a language removed in the builder is no column); a new language is a new column
      const trs = { label: translationsIn(item._text?.extension), hint: translationsIn(kids.find(isHelp)?._text?.extension), ...messages };
      const translated = new Set(safeJson(xlExt(item, 'translated_cols'), []).filter((c) => typeof c === 'string' && Object.hasOwn(trs, langColumn(c)?.base)));
      const covered = { label: new Set(), hint: new Set(), constraint_message: new Set(), required_message: new Set() };
      for (let [k, v] of Object.entries(safeJson(xlExt(item, 'extra'), {}))) {
        const lc = translated.has(k) ? langColumn(k) : null;
        if (lc) { covered[lc.base].add(lc.code); if (!Object.hasOwn(trs[lc.base], lc.code)) continue; v = trs[lc.base][lc.code]; }
        if (stale && ['hint', 'required', 'required_message', 'read_only'].includes(k.toLowerCase().split('::')[0])) { note('warning', item.linkId, `The column "${k}" belonged to a note; "${item.linkId}" is no longer one, so it is not exported.`); continue; }
        if (!safeCol(k)) continue; row[k] = typeof v === 'string' ? v : String(v ?? ''); if (!COLUMNS.includes(k)) extraCols.add(k); } // a message column with no condition comes back as the plain column
      for (const base of ['label', 'hint']) {
        for (const [code, text] of Object.entries(trs[base])) {
          const col = `${base}::${code}`;
          const there = Object.keys(row).some((c) => langColumn(c)?.base === base && langColumn(c).code === code); // this language already has a column (the shown one included)
          if (covered[base].has(code) || there || !safeCol(col)) continue;
          row[col] = text; extraCols.add(col);
        }
      }
    };

    if (isGroup) {
      row.type = item.repeats ? 'begin repeat' : 'begin group';
      row.appearance = xlExt(item, 'appearance') || '';
      row.repeat_count = repeatCountFor(item, xlExt(item, 'repeat_count'));
      if (fixedRepeatCount(item) !== undefined && !item.required) note('warning', item.linkId, `The repeat "${item.linkId}" has a fixed number of entries but is not required; read back from XLSForm it is required, because R4 allows minOccurs on a required item only.`);
      // a group has no column for these: they are not written
      const groupOnly = [[FHIR.constraint, 'constraint'], [FHIR.calculatedExpression, 'calculation'], [FHIR.minValue, 'minimum'], [FHIR.maxValue, 'maximum'], [FHIR.minLength, 'minimum length'], [FHIR.regex, 'pattern'], [FHIR.initialExpression, 'initial expression']];
      for (const [url, what] of groupOnly) if (fhirExt(item, url)) note('warning', item.linkId, `A ${what} on the group "${item.linkId}" has no XLSForm form and is not exported.`);
      for (const [col, what] of [['constraint', 'constraint'], ['calculation', 'calculation']]) if (unconv.has(col)) note('warning', item.linkId, `The ${what} text kept from the XLSForm import on "${item.linkId}" has no place on a group and is not exported.`);
      if (item.initial?.length) note('warning', item.linkId, `The initial value on the group "${item.linkId}" has no XLSForm form and is not exported.`);
      if (xlExt(item, 'default')) note('warning', item.linkId, `The default kept from the XLSForm import on "${item.linkId}" has no place on a group and is not exported.`);
      if (isHidden(item)) { row.fhir_type = 'hidden-group'; extraCols.add('fhir_type'); } // XLSForm shows it; the mark hides it again on import
      if (isHidden(item)) note('warning', item.linkId, `The group "${item.linkId}" is hidden; XLSForm cannot hide a group, so it is exported as a visible one.`);
      common();
      if (writePresentation(item, row, false)) extraCols.add(ITEM_COLUMN);
      rows.push(row);
      for (const c of kids) if (!isHelp(c)) emit(c);
      rows.push(newRow({ type: item.repeats ? 'end repeat' : 'end group', name: item.linkId }));
      return;
    }

    // ── type ──
    const original = xlExt(item, 'type');
    const oc = original ? classifyType(original) : null;
    const slider = hasControl(item, 'slider');
    const calculated = fhirExt(item, FHIR.calculatedExpression)?.valueExpression;
    const calc = calculated?.expression;
    const answers = fhirExt(item, FHIR.answerExpression)?.valueExpression;
    const computedList = answers && CHOICE_TYPES.has(item.type) && !item.answerOption?.length && !item.answerValueSet
      ? computedChoices(answers, opts.fhirpath ?? getFhirpath(), { ...scope, own: item.linkId }) : null;
    const options = !CHOICE_TYPES.has(item.type) ? [] : computedList ? computedList.options : choiceOptions(item);
    if (CHOICE_TYPES.has(item.type)) {
      const dropped = Math.max(0, (item.answerOption || []).length - options.length);
      if (dropped) note('warning', item.linkId, `${dropped} answer option(s) have no value XLSForm can hold and are not exported.`);
    }
    if (CHOICE_TYPES.has(item.type) && options.length) {
      row.type = `${item.repeats ? 'select_multiple' : 'select_one'} ${listFor(item, options)}${item.type === 'open-choice' ? ' or_other' : ''}`;
    } else if (CHOICE_TYPES.has(item.type)) {
      row.type = 'text';
      note('warning', item.linkId, 'The question has no answer options XLSForm can hold (a value set on a server, or none): it is exported as a text question.');
    } else if (item.type === 'boolean' && oc?.scalar !== 'acknowledge') {
      row.type = 'select_one @yes_no'; needsYesNo = true;
      row.fhir_type = 'boolean'; extraCols.add('fhir_type'); // read back as a yes/no question
      note('info', item.linkId, 'A yes/no question is exported as a select_one with a yes/no list.');
    } else if (oc?.kind === 'item' && oc.fhirType === item.type && !(oc.scalar === 'range' && !slider)) {
      row.type = original;
    } else if (oc?.scalar === 'calculate' && ['decimal', 'string', 'integer', 'date', 'dateTime', 'time'].includes(item.type)) {
      row.type = original;
    } else if (slider && item.type === 'integer') {
      row.type = 'range';
    } else if (item.type === 'attachment') {
      const mime = fhirExt(item, FHIR.mimeType)?.valueCode || '';
      row.type = mime.startsWith('image') ? 'image' : mime.startsWith('audio') ? 'audio' : mime.startsWith('video') ? 'video' : 'file';
    } else {
      row.type = xlsTypeFor(item) || 'text';
    }
    if (calc && isHidden(item) && !/^select_|^range$/.test(row.type) && oc?.scalar !== 'hidden') row.type = 'calculate';
    if (isHidden(item) && !/^(calculate|hidden|range|select_multiple )|^select_one (?!@yes_no)/.test(row.type)) { // a `hidden` row holds any single value
      row.type = 'hidden'; row.fhir_type = item.type; extraCols.add('fhir_type');
    }
    const shown = isHidden(item) && row.type !== 'calculate' && row.type !== 'hidden';
    if (shown) note('warning', item.linkId, 'ODK cannot hide this question and shows it; the import back hides it again.');

    if (saidType({ ...row, [TYPE_COLUMN]: item.type }, classifyType(row.type))) { row[TYPE_COLUMN] = item.type; extraCols.add(TYPE_COLUMN); }

    row.appearance = appearanceFor(item, row.type);
    row.choice_filter = xlExt(item, 'choice_filter') || '';
    const madeToggles = xlExt(item, 'choice_filter_toggles'); // the filter went into the toggles: it is written only while they are as they were made
    if (row.choice_filter && madeToggles && stable(togglesOf(item, FHIR.answerOptionsToggleExpression)) !== stable(safeJson(madeToggles, []).map(({ expression, codes }) => ({ expression, codes })))) {
      note('warning', item.linkId, `The answer-option toggles of "${item.linkId}" were changed after the import, so its choice_filter is not exported.`);
      row.choice_filter = '';
    }
    if (computedList) {
      row.choice_filter = computedList.filter;
      row[ANSWERS_COLUMN] = keptAnswers(computedList.filter, answers, computedList.options.map((o) => o.name)); extraCols.add(ANSWERS_COLUMN);
    }
    row.parameters = parametersFor(item, row.type);
    if (item.readOnly && row.type !== 'calculate') row.read_only = 'yes';
    common();

    // ── calculation: the original while it still equals the FHIRPath; otherwise only a never-converted one ──
    let unwritten = null; // a calculation with no formula
    if (calc) {
      const origCalc = xlExt(item, 'calculation');
      const fromCql = calculated.language === CQL;
      if (!fromCql && sameFhirPath(origCalc, calc, { typeOf, self: item.linkId })) row.calculation = origCalc;
      else {
        const result = {};
        const source = { expression: calc, ...(fromCql ? { language: CQL } : {}) };
        const translated = fromCql ? cql.formula(calc) : null;
        const made = fromCql ? translated?.text : formulaFromFhirPath(calc, opts.fhirpath ?? getFhirpath(), { ...scope, own: item.linkId, result });
        if (made && (result.boolean || translated?.boolean)) { row.fhir_type = 'boolean'; extraCols.add('fhir_type'); }
        if (made) { row.calculation = made; row[KEPT.calculation] = keptText(made, source); extraCols.add(KEPT.calculation); }
        else {
          row[KEPT.calculation] = keptText('', source); extraCols.add(KEPT.calculation);
          unwritten = source;
          note('warning', item.linkId, 'ODK cannot compute this calculation; the file keeps it for the import back.');
        }
      }
    } else if (unconv.has('calculation')) row.calculation = xlExt(item, 'calculation') || '';

    // ── constraint ──
    const cons = (item.extension || []).filter((e) => e.url === FHIR.constraint && !(condRequired && e === reqRule));
    const origCons = xlExt(item, 'constraint');
    const limits = row.type === 'range' ? '' : limitsConstraint(item); // a range keeps its limits in parameters
    const noPattern = row.type !== 'range' && !!fhirExt(item, FHIR.regex)?.valueString && !limits.includes('regex(');
    let used = 0;
    if (cons.length) {
      const exprOf = (c) => c.extension?.find((e) => e.url === 'expression')?.valueString;
      const fps = origCons ? WAYS.map((way) => constraintPath(item.linkId, parseExpr(origCons), { typeOf }, way)) : [];
      const severityOf = (c) => c.extension?.find((e) => e.url === 'severity')?.valueCode;
      const mine = cons.find((c) => exprOf(c) && fps.includes(exprOf(c)) && (!severityOf(c) || severityOf(c) === 'error')); // XLSForm has no warning level
      if (mine) { row.constraint = origCons; row.constraint_message = mine.extension.find((e) => e.url === 'human')?.valueString || ''; used = 1; }
    }
    const others = cons.length && !used ? constraintCell(item, cons, opts.fhirpath ?? getFhirpath(), scope) : null;
    if (others?.text) { row.constraint = others.text; row.constraint_message = others.message; }
    const lost = others ? others.unwritten : cons.length - used;
    if (lost) note('warning', item.linkId, 'A FHIRPath constraint has no XLSForm form and is not exported.');
    // a constraint added in the builder does not replace the one FHIR never held: both have to hold
    const foreign = !used && origCons && unconv.has('constraint') ? { text: origCons, message: xlExt(item, 'constraint_message') || '' } : null;
    if (foreign) {
      row.constraint_message = sentences([foreign.message, row.constraint ? row.constraint_message : '']);
      row.constraint = row.constraint ? `(${foreign.text}) and (${row.constraint})` : foreign.text;
    }
    if (noPattern) note('warning', item.linkId, 'The pattern has no XLSForm form; the file keeps it for the import back.');
    if (limits) row.constraint = row.constraint ? `(${row.constraint}) and ${limits}` : limits;
    const said = others?.written ?? [];
    // a message typed on limits alone: no rule of the questionnaire says it
    if (!row.constraint_message && row.constraint && !used && !said.length && !foreign) row.constraint_message = xlExt(item, 'limits_message') || '';
    if ((!used || noPattern) && row.type !== 'range' && (cons.length || limits || hasLimits(item))) { row[KEPT.constraint] = keptRules(item, cons, row.constraint || '', foreign, said); extraCols.add(KEPT.constraint); }

    // ── default ──
    const initial = fhirExt(item, FHIR.initialExpression)?.valueExpression;
    const initExpr = initial?.expression;
    if (CHOICE_TYPES.has(item.type)) {
      const keep = new Set(options.map((o) => o.name));
      const sel = (item.answerOption || []).filter((o) => o.initialSelected).map(optionOf).filter((o) => o && keep.has(o.name)).map((o) => o.name);
      const initialCodes = (item.initial || []).map((v) => v.valueCoding?.code ?? v.valueString ?? (v.valueInteger === undefined ? undefined : String(v.valueInteger))).filter(Boolean);
      if (!sel.length) for (const code of initialCodes) { if (keep.has(code)) sel.push(code); else note('warning', item.linkId, `The initial value "${code}" is not one of the options and is not exported.`); }
      const picked = [...new Set(sel)];
      if (picked.length) row.default = item.repeats ? picked.join(' ') : picked[0];
      if (picked.length > 1 && !item.repeats) note('warning', item.linkId, 'Several options are preselected on a single-choice question; only the first is exported as the default.');
    } else if (item.initial?.length) {
      const v = item.initial[0];
      const text = v.valueString ?? v.valueInteger ?? v.valueDecimal ?? v.valueDate ?? v.valueDateTime ?? v.valueTime ?? v.valueUri ?? v.valueQuantity?.value ?? v.valueReference?.reference ?? (v.valueBoolean === undefined ? undefined : v.valueBoolean ? 'yes' : 'no');
      if (text === undefined && !v.valueQuantity) note('warning', item.linkId, 'XLSForm cannot hold an initial value of this type; the file keeps it for the import back.');
      else row.default = String(text ?? '');
      // what the cell does not say of it comes back with the row
      const read = initialFor(item.type, row.default);
      if (read?.valueQuantity) Object.assign(read.valueQuantity, unitAtStart(item.extension, beside.get(item.linkId)?.unit ? startingUnit(item) : undefined));
      if ((row.type !== 'calculate' || calc) && stable(item.initial) !== stable([read])) {
        row[KEPT.initial] = keptText(row.default, { at: 'default', values: item.initial, ...(beside.get(item.linkId)?.unit ? { unit: startingUnit(item) } : {}) });
        extraCols.add(KEPT.initial);
      }
    } else if (initExpr === TODAY) row.default = TODAY;
    else {
      const origDef = xlExt(item, 'default');
      if (sameFhirPath(origDef, initExpr, { typeOf, self: item.linkId, noRepeatRefs: true })) row.default = origDef;
    }
    let made = null; // the initial expression translated into a cell
    if (initExpr && initExpr !== TODAY && !row.default && !item.initial?.length && !row.calculation && !CHOICE_TYPES.has(item.type)) {
      made = initialCell(item, initial, opts.fhirpath ?? getFhirpath(), { ...scope, own: item.linkId, cql });
      if (made.text) row[made.at] = made.text;
      if (made.boolean) { row.fhir_type = 'boolean'; extraCols.add('fhir_type'); }
      row[KEPT.initial] = made.kept; extraCols.add(KEPT.initial);
    }
    // a text that never became FHIR is written back only while the item has no initial value of its own
    const noInitialOfItsOwn = !item.initial?.length && !initExpr && !(item.answerOption || []).some((o) => o.initialSelected);
    if (!row.default && (unconv.has('default') || !headers.v) && noInitialOfItsOwn) row.default = xlExt(item, 'default') || '';
    // a message that came from a translation column goes back there (and to a column that repeated it)
    for (const what of ['required_message', 'constraint_message']) {
      const col = safeCol(safeJson(xlExt(item, what + '_col'), {}).col);
      if (col && row[what]) { row[col] = row[what]; row[what] = ''; extraCols.add(col); }
      const mirror = safeCol(xlExt(item, what + '_mirror'));
      if (mirror && (row[what] || (col && row[col]))) { row[mirror] = row[what] || row[col]; extraCols.add(mirror); }
      // another language of a message the question exports gets a column of its own
      if (what === 'constraint_message' ? row.constraint : row.required) {
        for (const [code, text] of Object.entries(messages[what])) {
          const named = `${what}::${code}`;
          if (Object.keys(row).some((c) => langColumn(c)?.base === what && langColumn(c).code === code) || !safeCol(named)) continue;
          row[named] = text; extraCols.add(named);
        }
      }
    }

    const around = beside.get(item.linkId);
    const single = !!item.repeats && !around?.entries && !/^select_multiple /.test(row.type);
    if (single) note('warning', item.linkId, 'The several answers of this question cannot be written as a repeat (it is hidden or calculated, or ODK cannot show its options); ODK asks for one answer; the import back repeats it again.');
    if ((item.initial || []).length > 1 && !CHOICE_TYPES.has(item.type)) note('warning', item.linkId, 'ODK starts the question with the first initial value only; the file keeps the others for the import back.');
    const written = made?.text || (row.default && (initExpr === TODAY ? row.default === TODAY : sameFhirPath(row.default, initExpr, { typeOf, self: item.linkId, noRepeatRefs: true })));
    if (initExpr && !written) note('warning', item.linkId, 'This initial expression has no XLSForm form and is not exported.');
    // nor one with a calculate row that calculates nothing: its default is written as the formula (which keeps
    // the type on the way back), else an empty text
    if (row.type === 'calculate' && !row.calculation && row.default && !made) {
      // a kept XLSForm formula goes as it is; a value of the questionnaire is written as a literal
      const d = row.default;
      const formula = !CHOICE_TYPES.has(item.type) && !item.initial?.length && (d.includes('${') || isExpression(parseExpr(d)));
      row.calculation = formula ? d : /^(integer|decimal)$/.test(item.type) && Number.isFinite(Number(d)) ? num(Number(d)) : item.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? `date(${lit(d)})` : lit(d);
      row.default = '';
    } else if (row.type === 'calculate' && !row.calculation) {
      row.calculation = "''";
      note('warning', item.linkId, `"${item.linkId}" is a computed value with no formula XLSForm can hold; it is exported as an empty one.`);
    }
    // the calculation stays with what the cell holds in its place
    if (unwritten && row.calculation && row.calculation !== "''") row[KEPT.calculation] = keptText(row.calculation, unwritten); // the empty formula reads back as none
    labelIfBare(row, item.linkId);
    const freeHint = !row.hint && !Object.keys(row).some((c) => c.startsWith('hint'));
    if (!freeHint && [...(around?.unit ? [] : [FHIR.unit]), FHIR.entryFormat, FHIR.entryFormatSdc].some((url) => fhirExt(item, url))) note('warning', item.linkId, 'ODK does not show the unit or entry format of this question: its hint is taken by another text.');
    const count = around?.entries ? String(entryCount(item) ?? repeatCountFor(item, xlExt(item, 'repeat_count'))) : '';
    if (writePresentation(item, row, freeHint, { unitBeside: !!around?.unit, counted: !!count, marks: { single, hidden: shown, optional: !!count && !item.required } })) extraCols.add(ITEM_COLUMN);
    const units = around?.unit ? unitList(item) : [];
    if (units.length && units.length < unitsOf(item).length) note('warning', item.linkId, `Two units of "${item.linkId}" have the same code; the list of the file has it once.`);
    if (item.type === 'quantity' && !around?.unit && !fixedUnit(item) && (unitsOf(item).length || item.initial?.[0]?.valueQuantity?.unit || item.initial?.[0]?.valueQuantity?.code)) note('warning', item.linkId, 'ODK holds only the number of this hidden or calculated quantity; the file keeps its unit for the import back.');
    const cells = { entries: safeJson(xlExt(item, 'entries_cells'), {}), unit: safeJson(xlExt(item, 'unit_cells'), {}) };
    for (const [part, list] of Object.entries(cells)) for (const c of Object.keys(list)) { if (!safeCol(c)) delete list[c]; else if (around?.[part] && !COLUMNS.includes(c)) extraCols.add(c); }
    const own = spread(row, item, around, { unitType: units.length ? `select_one ${takeList(xlExt(item, 'unit_list')?.replace(/\s+/g, '_') || `${item.linkId}_units`.replace(/[\s'"${}]+/g, '_'), units)}` : 'text', unitLabel: item.linkId, unitDefault: around?.unit ? startingUnit(item) : '', unitNeeded: !(locked.has(item.linkId) && item.initial?.length && !startingUnit(item)), count, cells });
    if (own.length > 1) {
      extraCols.add(TYPE_COLUMN); extraCols.add(ITEM_COLUMN);
      if (shownBy.has(row)) for (const r of own) if (r !== row && r[TYPE_COLUMN] !== 'unit' && r.relevant) shownBy.set(r, shownBy.get(row));
      if (around.entries) shownBy.delete(row);
    }
    rows.push(...own);
    // a question nested under a question has no XLSForm form: it follows its parent as a sibling
    for (const c of kids) if (!isHelp(c)) { note('warning', c.linkId, `"${c.linkId}" is nested under the question "${item.linkId}"; XLSForm cannot nest it, so it is exported right after.`); emit(c); }
  };
  for (const it of q.item || []) emit(it);

  // what the CQL formulas read of the patient: ODK has no patient record, so the form asks
  const asked = [...cql.asked.values()].map((f) => {
    note('info', '', `ODK has no patient record: the form asks for "${f.label}", which the CQL library reads.`);
    const type = f.options ? `select_one ${takeList(f.name, f.options.map((o) => ({ name: o, label: o })))}` : f.type;
    return newRow({ type, name: f.name, label: f.label, [VARIABLE_COLUMN]: PATIENT });
  });
  if (asked.length) { rows.unshift(...asked); extraCols.add(VARIABLE_COLUMN); }

  for (const column of breakCycles(rows, { sources: shownBy, note, bare: (row) => labelIfBare(row, row.name) })) extraCols.add(column);

  // yes/no list: shared when it matches, otherwise a name of its own
  const yesNo = needsYesNo ? takeList('yes_no', [{ name: 'yes', label: 'Yes' }, { name: 'no', label: 'No' }]) : null;
  for (const r of rows) if (r.type === 'select_one @yes_no') { r.type = `select_one ${yesNo}`; retype(r); }

  // rows the importer set aside (form metadata, types with no counterpart) go back where they were
  const keyOf = (r) => (r[AFTER] !== undefined ? r[AFTER] : /^end (group|repeat)$/.test(r.type) ? 'end:' + r.name : r.name);
  const byAfter = new Map(); // anchor key → the kept rows that followed it
  for (const s of safeJson(q.extension?.find((e) => e.url === XL + 'skipped_rows')?.valueString, [])) {
    if (!s || !s.row || typeof s.row !== 'object' || Array.isArray(s.row)) continue;
    const row = newRow({});
    for (const [k, v] of Object.entries(s.row)) {
      if (typeof v !== 'string' || !safeCol(k) && !['type', 'name'].includes(k.toLowerCase())) continue;
      const key = COLUMNS.includes(k.toLowerCase()) ? k.toLowerCase() : k;
      row[key] = v;
      if (!COLUMNS.includes(key)) extraCols.add(key);
    }
    const after = typeof s.after === 'string' ? s.after : '';
    if (!byAfter.has(after)) byAfter.set(after, []);
    byAfter.get(after).push(row);
  }
  if (byAfter.size) {
    const own = rows.map((r) => r); // anchors are found among the questionnaire's own rows only
    const ownSet = new Set(own);
    const merged = [];
    const take = (key) => { const list = byAfter.get(key); if (list) { merged.push(...list); byAfter.delete(key); } };
    take('');
    for (const r of own) { merged.push(r); take(keyOf(r)); }
    const names = new Set(own.filter((r) => !/^end /.test(r.type)).map((r) => r.name));
    for (const [key, list] of byAfter) { // an anchor that is gone (its question was deleted or renamed): the rows go to the end
      for (const r of list) note('warning', r.name, `The kept row "${r.name || r.type}" followed "${key.replace(/^end:/, '')}", which is no longer in the questionnaire; it is written at the end.`);
      merged.push(...list);
    }
    for (const r of merged) if (!ownSet.has(r) && r.name && names.has(r.name) && !/^end /.test(r.type || '')) note('warning', r.name, `A kept row and a question are both called "${r.name}"; XLSForm needs unique names.`);
    rows.splice(0, rows.length, ...merged);
  }

  // a column nobody fills is left out, so an imported translation sheet does not gain an empty plain `label`
  const used = (c) => rows.some((r) => r[c] !== undefined && r[c] !== '');
  const wanted = (c) => ['type', 'name'].includes(c) || used(c) || (c === 'label' && ![...extraCols].some((x) => x.toLowerCase().startsWith('label::')));
  const header = [...COLUMNS.filter(wanted), ...orderOf(extraCols, headers.survey_order)];
  const survey = [header, ...rows.map((r) => header.map((c) => r[c] ?? ''))];

  const extras = choicesMeta.extras && typeof choicesMeta.extras === 'object' ? choicesMeta.extras : {};
  const extrasOf = (list) => (Object.hasOwn(extras, list) && Array.isArray(extras[list]) ? extras[list] : []);
  const choiceExtraCols = new Set();
  const choiceRows = [];
  for (const [list, { options, orig }] of lists) {
    const pool = extrasOf(orig).map((e) => ({ ...e })); // the k-th time a name occurs takes the k-th extras entry of that name
    for (const o of options) {
      const at = pool.findIndex((e) => e.name === o.name);
      const e = at >= 0 ? pool.splice(at, 1)[0] : {};
      const more = { ...(e.more && typeof e.more === 'object' && !Array.isArray(e.more) ? e.more : {}) };
      // the other languages of the label come from the option's translations; one removed in the builder is no column, a new one is a new column
      const seen = new Set();
      for (const col of Array.isArray(e.tr) ? e.tr : []) {
        const lc = typeof col === 'string' ? langColumn(col) : null;
        if (!lc?.code) continue;
        seen.add(lc.code);
        if (o.tr && Object.hasOwn(o.tr, lc.code)) more[col] = o.tr[lc.code]; else if (questionLists.has(list)) delete more[col];
      }
      const present = new Set([...Object.keys(more), safeCol(e.lc), safeCol(headers.choices_label)].map((c) => (c ? langColumn(c)?.code : undefined)).filter(Boolean)); // the shown language and the ones kept
      for (const [code, text] of Object.entries(o.tr || {})) {
        const col = `label::${code}`;
        if (!seen.has(code) && !present.has(code) && more[col] === undefined && safeCol(col)) more[col] = text;
      }
      if (o.weight) more[WEIGHT_COLUMN] = o.weight; else delete more[WEIGHT_COLUMN];
      if (o.system) more[SYSTEM_COLUMN] = String(o.system); else delete more[SYSTEM_COLUMN];
      if (o.extra?.cell) { more[OPTION_COLUMN] = o.extra.cell; if (o.extra.media) more[o.extra.media.col] = o.extra.media.url; } else delete more[OPTION_COLUMN];
      if (o.extra?.inside) note('warning', list, `The picture, sound or video of the option "${o.name}" is stored in the questionnaire itself; XLSForm keeps media in separate files, so it is not exported.`);
      for (const k of Object.keys(more)) choiceExtraCols.add(k);
      // the label returns to the translation column it came from, else (a new option) to the sheet's translation column
      const target = safeCol(e.lc) || safeCol(headers.choices_label) || 'label';
      if (target !== 'label') choiceExtraCols.add(target);
      const mirror = safeCol(e.mc);
      if (mirror) choiceExtraCols.add(mirror);
      choiceRows.push(newRow({ list_name: list, name: o.name, [target]: o.label, ...(mirror ? { label: o.label, [mirror]: o.label } : {}), ...more }));
    }
    const left = pool.filter((e) => Object.keys(e.more || {}).length);
    if (left.length) note('warning', list, `Extra columns of the option(s) ${left.map((e) => `"${e.name}"`).join(', ')} are dropped: the option is no longer in the list (renamed or removed).`);
  }
  for (const u of unusedEntries) {
    const { list, name, label, lc, mc } = u;
    const more = u.more && typeof u.more === 'object' && !Array.isArray(u.more) ? u.more : {};
    if (lists.has(list)) continue; // cannot happen: these names were reserved
    for (const k of Object.keys(more)) choiceExtraCols.add(k);
    const target = safeCol(lc) || 'label';
    if (target !== 'label') choiceExtraCols.add(target);
    const mirror = safeCol(mc);
    if (mirror) choiceExtraCols.add(mirror);
    choiceRows.push(newRow({ list_name: list, name, [target]: label ?? '', ...(mirror ? { label: label ?? '', [mirror]: label ?? '' } : {}), ...more }));
  }
  const plainLabel = choiceRows.some((r) => r.label !== undefined && r.label !== '') || ![...choiceExtraCols].some((c) => c.toLowerCase().startsWith('label::'));
  const choiceHead = ['list_name', 'name', ...(plainLabel ? ['label'] : []), ...orderOf(choiceExtraCols, headers.choices_order)];
  const choices = [choiceHead, ...choiceRows.map((r) => choiceHead.map((c) => r[c] ?? ''))];

  const meta = safeJson(q.extension?.find((e) => e.url === XL + 'settings')?.valueString, {});
  const settings = { ...meta, form_title: q.title || meta.form_title || '' };
  if (q.version) settings.version = q.version; else delete settings.version;
  if (!settings.form_id) settings.form_id = (q.name || q.title || 'form').toString().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'form';
  const settingsOrder = Array.isArray(headers.settings_order) ? headers.settings_order : [];
  const keys = Object.keys(settings).filter((k) => settings[k] !== '' && settings[k] != null).sort((a, b) => { const r = (k) => { const i = settingsOrder.indexOf(k); return i < 0 ? settingsOrder.length : i; }; return r(a) - r(b); });

  const seenIds = new Set();
  const checkNames = (items) => {
    for (const i of items || []) {
      if (isHelp(i)) continue;
      if (seenIds.has(i.linkId)) note('warning', i.linkId, `The name "${i.linkId}" is used by more than one item; XLSForm needs unique names.`);
      seenIds.add(i.linkId);
      checkNames(i.item);
    }
  };
  checkNames(q.item);
  for (const r of rows) if (r[VARIABLE_COLUMN] === 'yes') seenIds.add(r.name);
  const renamed = xlsNames(seenIds, [...beside.values()].flatMap((b) => Object.values(b)));
  if (renamed.size) {
    survey[0].push(KEPT.name);
    const at = survey[0].indexOf('name');
    for (const r of survey.slice(1)) r.push(renamed.has(r[at]) && !/^end /.test(r[0]) ? JSON.stringify({ id: r[at], row: renamed.get(r[at]) }) : '');
  }
  for (const [from, to] of renamed) note('warning', from, `"${from}" is not a name XLSForm accepts, so it is exported as "${to}".`);
  // Excel holds 32,767 characters in a cell; longer text would make the file need repair
  const clip = (table, what) => table.map((r) => r.map((v) => {
    if (typeof v === 'string' && v.length > MAX_CELL) { note('warning', '', `A ${what} cell of ${v.length} characters is cut to ${MAX_CELL}, the most a spreadsheet cell holds.`); return v.slice(0, MAX_CELL); }
    return v;
  }));
  // a renamed question takes its `${references}` with it
  const rename = (v) => [...renamed].reduce((s, [from, to]) => s.split(`\${${from}}`).join(`\${${to}}`), v);
  const named = (table) => { const at = table[0].indexOf('name'); return table.map((r, i) => r.map((v, c) => (typeof v !== 'string' ? v : i && c === at && renamed.has(v) ? renamed.get(v) : rename(v)))); };
  // kept values are tied to the finished rows: names and references are the ones in the file
  const stamped = (table, stamp) => [table[0], ...table.slice(1).map((r) => {
    const row = Object.fromEntries(table[0].map((h, i) => [h, r[i]]));
    stamp(row);
    return table[0].map((h) => row[h]);
  })];
  const written = stamped(named(survey), (row) => stampRow(row, [KEPT.calculation, KEPT.relevant, KEPT.readOnly, KEPT.constraint, KEPT.initial, ANSWERS_COLUMN, ITEM_COLUMN].filter((c) => c in row)));
  const listed = stamped(choices.map((r) => r.map((v) => (typeof v === 'string' ? rename(v) : v))), stampOption);
  // translate() changes a character for a character: `ß` has no single capital
  const casing = [TO_UPPER, TO_LOWER].map(([from, to]) => `'${from}', '${to}'`);
  const nameAt = survey[0].indexOf('name');
  written.forEach((r, i) => {
    if (i && r.some((v) => typeof v === 'string' && casing.some((c) => v.includes(c)))) note('info', survey[i][nameAt], 'upper() and lower() are written as translate(), letter for letter: a letter that turns into two (ß to SS) stays as it is, lower() writes a Σ at the end of a word as σ, and letters outside the basic Unicode plane do not change.');
  });
  return { survey: clip(written, 'survey'), choices: clip(listed, 'choices'), settings: clip([keys, keys.map((k) => rename(String(settings[k])))], 'settings') };
}

/** Questionnaire → .xlsx bytes. */
export function fromFHIR(q, opts = {}) {
  const { survey, choices, settings } = toSheets(q, opts);
  const sheets = [{ name: 'survey', rows: survey }, { name: 'choices', rows: choices }, { name: 'settings', rows: settings }];
  const properties = propertiesOf(q);
  const bytes = writeWorkbook(sheets, properties);
  if (!opts.embedOriginal) return bytes;
  return writeWorkbook([...sheets, originalSheet(q, readWorkbook(bytes), readProperties(bytes))], properties); // the fingerprints are of the file as it is read
}
