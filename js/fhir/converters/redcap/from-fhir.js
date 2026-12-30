// ── FHIR R4 Questionnaire → REDCap Data Dictionary CSV ───────────────────────
//
// fromFHIR(questJson) → CSV text string (ready for download / file write)
//
// Strategy:
//   1. A stored REDCap value (extension[redcap/*]) is written while the item still says what it said.
//   2. Otherwise — best-effort conversion from FHIR semantics.
//
// Flat structure:
//   - Group items → form name (top-level group) or section header (nested group)
//   - Item items → data dictionary rows
//   - Groups nested deeper than 2 levels → flattened with a warning comment in fieldLabel

import { enableWhenToBranching, branchingToEnableWhen, typeConditions } from './branching-logic.js';
import { writeAnnotation, tagsOf, isHelp, isHiddenExt, calcTag, scanTags, appliedOf, TYPE_TAG, VALUE_TAG, VARIABLE_TAG } from './action-tags.js';
import { canTranspile } from './calc-transpiler.js';
import { conditionToFhirPath, formulasOf } from './parse-logic.js';
import { conditionFromFhirPath, calculationFromFhirPath } from './logic.js';
import { conditionsOf, expressionOf } from './shared-conditions.js';
import { listQuestions } from '../formula/questions.js';
import { inputVariables } from '../formula/inputs.js';
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';
import { textValidationToFhirType, validationForFhirType } from './validation-types.js';
import { needsGuard, cellKind } from './parse-csv.js';

const RC         = APP_URL.redcapNs;
const ITEM_CTRL  = FHIR.itemControl;
const MIN_VAL    = FHIR.minValue;
const MAX_VAL    = FHIR.maxValue;
const CALC_EXPR  = FHIR.calculatedExpression;

// CSV column headers (standard REDCap order)
const HEADERS = [
  'Variable / Field Name',
  'Form Name',
  'Section Header',
  'Field Type',
  'Field Label',
  'Choices, Calculations, OR Slider Labels',
  'Field Note',
  'Text Validation Type OR Show Slider Number',
  'Text Validation Min',
  'Text Validation Max',
  'Identifier?',
  'Branching Logic (Show field only if...)',
  'Required Field?',
  'Custom Alignment',
  'Question Number (surveys only)',
  'Matrix Group Name',
  'Matrix Ranking?',
  'Field Annotation',
];

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Find first extension value by URL suffix (redcap namespace). */
function rcExt(extensions, key) {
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

/** Escape a CSV cell — wrap in quotes if it contains comma, quote, or newline. */
function csvCell(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

// what a spreadsheet would run gets a leading ', which the importer takes off again
const CELL_KEYS = { 'Choices, Calculations, OR Slider Labels': 'choices', 'Field Annotation': 'annotation' };
const inert = (column, value, fieldType) => (needsGuard(cellKind(CELL_KEYS[column], fieldType), value) ? `'${value}` : value);

/** Serialise one Row dict to a CSV line. */
function rowToLine(r) {
  return HEADERS.map(h => csvCell(inert(h, r[h] ?? '', r['Field Type']))).join(',');
}

/** Convert FHIR item type + context to REDCap field type. */
function fhirTypeToRedcap(item) {
  // Check itemControl for dropdown / slider
  const ctrl = getExt(item.extension, ITEM_CTRL);
  const ctrlCode = ctrl?.valueCodeableConcept?.coding?.[0]?.code;
  if (ctrlCode === 'drop-down') return 'dropdown';
  if (ctrlCode === 'slider')    return 'slider';

  switch (item.type) {
    case 'string':     return 'text';
    case 'text':       return 'notes';
    case 'integer':    return 'text';   // with text validation = integer
    case 'decimal':    return 'text';   // with text validation = number
    case 'date':       return 'text';   // with text validation = date_ymd
    case 'dateTime':   return 'text';
    case 'time':       return 'text';
    case 'boolean':    return 'yesno';
    case 'choice':     return item.repeats ? 'checkbox' : 'radio';
    case 'attachment': return 'file';
    case 'display':    return 'descriptive';
    default:           return 'text';
  }
}

/** Map FHIR item type to REDCap text validation type. */
function fhirTypeToValidation(item) {
  // the recorded validation type wins while it still matches the item's current FHIR type (an edited type must not keep a stale one)
  const recorded = rcExt(item.extension, 'text-validation');
  if (recorded && textValidationToFhirType(recorded) === item.type) return recorded;
  return validationForFhirType(item.type);
}

/** Serialise answerOption[] → "code, display | code, display" */
function choicesToRedcap(answerOption) {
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
  const swap = (coding) => (coding && map.has(coding.code) ? { ...coding, code: map.get(coding.code), display: coding.display || coding.code } : coding);
  const value = (o) => (o.valueCoding ? { ...o, valueCoding: swap(o.valueCoding) } : map.has(o.valueString) ? { ...o, valueString: map.get(o.valueString) } : o);
  const option = ({ valueString, ...o }) => (map.has(valueString) ? { ...o, valueCoding: { code: map.get(valueString), display: valueString } } : value({ ...o, ...(valueString === undefined ? {} : { valueString }) })); // the label stays as written
  return { ...item, answerOption: item.answerOption.map(option), ...(item.initial ? { initial: item.initial.map(value) } : {}) };
}

/** { code, label } of an answer option as it is said before REDCap's separators are replaced; null for a reference. */
export function choiceOf(o) {
  if (o.valueCoding) return { code: String(o.valueCoding.code || ''), label: String(o.valueCoding.display || o.valueCoding.code || '') };
  const value = o.valueString ?? o.valueInteger ?? o.valueDate ?? o.valueTime;
  return value === undefined ? null : { code: String(value), label: String(value) };
}

const VARIABLE = /^[a-z][a-z0-9_]{0,99}$/; // what REDCap accepts; it recommends 26, the length a new name is cut to

// [name], [name(code)] and [name:modifier] of stored REDCap text follow a renamed variable
const renameRefs = (text, nameOf) => String(text).replace(/\[([A-Za-z][\w.-]*)((?:\([^\][()]*\))?(?::[\w-]+)*)\]/g, (_, id, rest) => `[${nameOf(id)}${rest}]`);

/** linkId → variable name for every field, made valid and unique where the linkId is not a REDCap name. */
export function variableNamesOf(items) {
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
  return fields.length ? [{ linkId: '__variables__', text: 'Variables', type: 'group', item: fields }] : [];
}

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
      types.set(it.linkId, { type: it.type, repeats: boxed, inRepeat: false, chain: [], parents, codes: (it.answerOption || []).map(choiceOf).filter(Boolean).map((c) => c.code), format: fhirTypeToValidation(it) === 'date_ymd' ? 'ymd' : 'other', textOptions: !!it.answerOption?.length && it.answerOption.every((o) => o.valueString !== undefined) });
      walk(it.item, [...parents, it.linkId]);
    }
  };
  walk(items, []);
  for (const v of inputs) types.get(v.linkId).variable = v.linkId;
  const names = variableNamesOf(items);
  const ctx = {
    items, byId, names, codes, piping, checkboxIds: checkboxIdsOf(items),
    nameOf: (id) => names.get(id) ?? id,
    codeOf: (id, code) => codes.get(id)?.get(code) ?? code,
    typeOf: (id) => types.get(id),
    fieldOf: (name) => types.get(inputs.find((v) => names.get(v.linkId) === name)?.linkId ?? name), // of stored REDCap text, which names a variable by its field
    repeatChain: [],
    questions: () => listQuestions(questions).map((q) => ({ ...q, repeats: types.get(q.linkId).repeats })),
    variables: new Map(inputs.map((v) => [v.linkId, v.type])),
    definitions: new Map((questJson.extension || []).filter((e) => e?.url === FHIR.variable && (e.valueExpression?.language ?? 'text/fhirpath') === 'text/fhirpath').map((e) => [e.valueExpression?.name, e.valueExpression?.expression])),
  };
  const said = new Map(); // a group's condition is asked for by each of its fields
  ctx.condition = (expression, own) => {
    const key = `${own}\n${expression}`;
    if (!said.has(key)) said.set(key, conditionFromFhirPath(expression, ctx, own));
    return said.get(key);
  };
  ctx.calculation = (expression, type, own) => calculationFromFhirPath(expression, type, ctx, own);
  return ctx;
}

/** Get numeric extension value (minValue / maxValue). */
function numExt(extensions, url) {
  const e = getExt(extensions, url);
  if (!e) return '';
  for (const k of Object.keys(e)) {
    if (k.startsWith('value')) return String(e[k]);
  }
  return '';
}

/** Ids of the checkbox questions: branching logic addresses them one option at a time. */
export function checkboxIdsOf(items, out = new Set()) {
  for (const it of items || []) { if (fhirTypeToRedcap(it) === 'checkbox') out.add(it.linkId); checkboxIdsOf(it.item, out); }
  return out;
}

/** True when a condition compares with something branching logic cannot say. */
export const unwritableCondition = (item) => !!item.enableWhen?.some((w) => w.operator !== 'exists'
  && ['answerDecimal', 'answerInteger', 'answerBoolean', 'answerCoding', 'answerString', 'answerDate', 'answerDateTime', 'answerTime'].every((k) => w[k] === undefined));

/** The show-when expression of an item as branching logic: the imported text while that still says it. */
function expressionText(item, ctx, own = item.linkId) {
  const expression = expressionOf(item);
  const stored = rcExt(item.extension, 'branching-logic');
  return stored && conditionToFhirPath(stored, ctx.fieldOf) === expression ? stored : ctx.condition(expression, own);
}

/** The item without a condition that branching logic cannot say. */
function sayable(item, ctx) {
  const rules = item.enableWhen?.length && !unwritableCondition(item); // a part left out would change the meaning: nothing is written
  const expression = expressionOf(item);
  const lost = expression && expressionText(item, ctx) === null;
  return { ...item, enableWhen: rules ? item.enableWhen : undefined, ...(lost ? { extension: item.extension.filter((e) => e?.url !== FHIR.enableWhenExpression) } : {}) };
}

/** Which conditions of an item or group, or of the groups `above` for this field, are lost, in words. */
export function lostConditions(item, ctx, above = []) {
  const now = sayable(item, ctx);
  const ofGroups = item.type === 'group' ? [] : above.map((g) => sayable(g, ctx)).filter((g) => expressionOf(g) && expressionText(g, ctx, item.linkId) === null);
  return [
    unwritableCondition(item) && 'the current show-when condition (it compares a quantity or a reference)',
    expressionOf(item) && !expressionOf(now) && `the show-when expression, which branching logic cannot say: ${expressionOf(item)}`,
    ...ofGroups.map((g) => `the show-when expression of "${g.text || g.linkId}", which reads this question itself: ${expressionOf(g)}`),
  ].filter(Boolean);
}

/** Branching logic of an item in the groups `above`: the imported text while the conditions still say it, else what they say now. */
export function branchingOf(item, ctx, above = []) {
  const { byId, checkboxIds, nameOf, codeOf } = ctx;
  const stored = rcExt(item.extension, 'branching-logic') || '';
  const groups = above.map((g) => sayable(g, ctx));
  const parts = conditionsOf(sayable(item, ctx), groups);
  const textsOf = (list) => list.map((p) => (p.expression ? expressionText(p.of, ctx, item.linkId) : enableWhenToBranching(p.enableWhen, p.enableBehavior || 'all', checkboxIds, nameOf, codeOf)));
  const join = (texts) => (texts.length > 1 ? texts.map((t) => `(${t})`).join(' and ') : texts[0] ?? '');
  const now = join(textsOf(parts).filter((t) => t !== null));
  if (!stored) return { text: now, replaced: false };
  // an earlier version turned a comparison of two fields into a comparison with the text "[field]"
  if (item.enableWhen?.some((w) => String(w.answerCoding?.code).startsWith('['))) {
    const bare = (t) => t.replace(/['"()\s]/g, '').replace(/!=/g, '<>').toLowerCase();
    const restored = now.replace(/(['"])((?:\[[\w()-]+\])+)\1/g, '$2'); // [event][field] too
    return { text: bare(restored) === bare(stored) ? stored : restored, replaced: false };
  }
  if (parts.length === 1 && parts[0].expression && conditionToFhirPath(stored, ctx.fieldOf) === parts[0].expression) return { text: stored, replaced: false };
  const was = branchingToEnableWhen(stored);
  const typed = was && typeConditions(was.enableWhen, byId);
  const never = (!was && !appliedOf(item).has('LOGIC')) || rcExt(item.extension, 'branching-kept');
  if (never && !(was && item.enableWhen?.length)) { // never applied: kept until conditions are made for the question in the builder
    const own = !!item.enableWhen?.length || !!expressionOf(item);
    return own ? { text: now || stored, replaced: !!now } : { text: join([...textsOf(conditionsOf({}, groups)).filter((t) => t !== null), stored]), replaced: false };
  }
  if (!was || unwritableCondition(item)) return { text: now, replaced: false };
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
  if (stored !== undefined && formulasOf(stored, undefined, ctx.fieldOf, item.type).includes(now)) return calcOfField(stored);
  if (tag && formulasOf(tag.args, tag.name, ctx.fieldOf).includes(now)) return { field, tag: written };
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

/**
 * Flatten a FHIR item tree into REDCap row dicts.
 *
 * @param {Array}  items       FHIR item array.
 * @param {string} formName    Current form name.
 * @param {string} sectionHdr  Current section header.
 * @param {Array}  out         Accumulator.
 * @param {number} depth       Nesting depth (0 = root call).
 * @param {Array}  above       The groups and questions these items lie in.
 */
function flattenItems(items, formName, sectionHdr, out, ctx, depth = 0, above = []) {
  let hdr = sectionHdr; // REDCap puts a section header on the first field of the section only
  for (const item of items || []) {
    if (item.type === 'group') {
      // Top-level group → form name
      // Nested group → section header
      // Deeper → flatten with label prefix
      // the group's own title wins: the stored names are what it was called at import
      const rcFormName   = item.text || rcExt(item.extension, 'form-name') || item.linkId;
      const rcSectionHdr = rcExt(item.extension, 'section-header') ? item.text || rcExt(item.extension, 'section-header') : '';

      if (depth === 0) {
        flattenItems(item.item, rcFormName, '', out, ctx, depth + 1, [...above, item]);
      } else if (depth === 1) {
        const newSection = rcSectionHdr || (rcFormName !== formName ? item.text : '');
        flattenItems(item.item, formName, newSection, out, ctx, depth + 1, [...above, item]);
      } else {
        // Deep nesting — flatten without creating a new form/section
        const before = out.length;
        flattenItems(item.item, formName, hdr, out, ctx, depth + 1, [...above, item]);
        if (out.length > before) hdr = '';
      }
      continue;
    }

    const calc = calcOf(item, ctx);
    const sqlQuery = rcExt(item.extension, 'sql-query');

    // ── Field type, choices / formula ──────────────────────────────────────
    let fieldType = fhirTypeToRedcap(item);
    if (calc?.field) fieldType = calc.field;
    else if (sqlQuery !== undefined && item.type === 'choice' && !item.answerOption?.length) fieldType = 'sql';
    const sliderLabels = rcExt(item.extension, 'slider-labels');
    let choices;
    if (calc?.field) choices = calc.text ?? '';
    else if (fieldType === 'sql') choices = sqlQuery;
    else if (fieldType === 'slider' && sliderLabels !== undefined) choices = sliderLabels;
    else choices = choicesToRedcap(recoded(item, ctx).answerOption);

    // ── Branching logic ────────────────────────────────────────────────────
    const branchingLogic = branchingOf(item, ctx, above).text;

    // ── Text validation ────────────────────────────────────────────────────
    // From the type even with REDCap extensions; text rows only (slider: "show number", calc: unused)
    const textValidation = fieldType === 'text' ? fhirTypeToValidation(item) : '';
    const validationMin  = numExt(item.extension, MIN_VAL);
    const validationMax  = numExt(item.extension, MAX_VAL);

    // ── Other RC fields ────────────────────────────────────────────────────
    const annotation   = writeAnnotation(rcExt(item.extension, 'annotation'), withGroupFlags(recoded(item, ctx), above), calcField(calc), calc?.tag);
    const matrixGroup  = rcExt(item.extension, 'matrix-group')      ?? '';
    const alignment    = rcExt(item.extension, 'alignment')         ?? '';
    const identFlag    = rcExt(item.extension, 'identifier')        ?? false;
    // the help text is the field note; one removed in the builder does not come back from the import
    const help         = item.type === 'display' ? undefined : item.item?.find(isHelp);
    const noteApplied  = appliedOf(item).has('NOTE');
    const fieldNote    = help ? help.text || '' : noteApplied ? '' : rcExt(item.extension, 'field-note') ?? '';
    const qNum         = rcExt(item.extension, 'question-number')   ?? '';
    const matrixRanking = rcExt(item.extension, 'matrix-ranking')   ?? false;

    const row = {
      'Variable / Field Name':    ctx.nameOf(item.linkId),
      'Form Name':                formName,
      'Section Header':           hdr,
      'Field Type':               fieldType,
      'Field Label':              item.text || item.linkId,
      'Choices, Calculations, OR Slider Labels': choices,
      'Field Note':               fieldNote,
      'Text Validation Type OR Show Slider Number': textValidation,
      'Text Validation Min':      validationMin,
      'Text Validation Max':      validationMax,
      'Identifier?':              identFlag ? 'y' : '',
      'Branching Logic (Show field only if...)': branchingLogic,
      'Required Field?':          item.required ? 'y' : '',
      'Custom Alignment':         alignment,
      'Question Number (surveys only)': qNum,
      'Matrix Group Name':        matrixGroup,
      'Matrix Ranking?':          matrixRanking ? 'y' : '',
      'Field Annotation':         annotation,
    };
    const piped = ['Branching Logic (Show field only if...)', 'Field Annotation'];
    if (ctx.piping) piped.push('Section Header', 'Field Label', 'Field Note');
    if (ctx.piping) piped.push('Choices, Calculations, OR Slider Labels');
    for (const column of piped) row[column] = renameRefs(row[column] ?? '', ctx.nameOf);
    out.push(row);
    hdr = '';
    const nested = (item.item || []).filter((c) => c !== help);
    if (nested.length) flattenItems(nested, formName, '', out, ctx, depth + 1, [...above, item]);
  }
}

/**
 * Convert a FHIR R4 Questionnaire JSON to a REDCap Data Dictionary CSV string.
 *
 * @param {object} questJson  FHIR Questionnaire resource.
 * @returns {string}          CSV text (UTF-8, CRLF line endings per REDCap convention).
 */
export function fromFHIR(questJson) {
  const rows = [];
  const ctx = contextOf(questJson);
  flattenItems(ctx.items, 'my_form', '', rows, ctx);

  const lines = [HEADERS.map(csvCell).join(',')];
  for (const row of rows) lines.push(rowToLine(row));

  return lines.join('\r\n') + '\r\n';
}
