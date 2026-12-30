// ── A dictionary that carries its original: the original questionnaire with what was changed in REDCap ──
// The rows are compared cell by cell with the rows as they were exported. What was not touched is the original's;
// what was touched is what REDCap says now, read by the same conversion as any other dictionary.
import { convert, groupIdFor, ruleOf } from './to-fhir.js';
import { exportRows } from './from-fhir.js';
import { mainOf, unitType, withHeaders } from './companions.js';
import { scanTags, isHiddenExt, isHelp, VARIABLE_TAG } from './action-tags.js';
import { conditionToFhirPath } from './parse-logic.js';
import { conditionsOf, expressionOf, liftGroup, liftShared } from './shared-conditions.js';
import { calculationOf, conditionChanged, familyOf, mergeQuestion, restoreOptions, same, setExtension, setHidden, setReadOnly, takeUnit, writtenOptions } from './merge-question.js';
import { quotedId } from '../formula/text.js';
import { allItems, renameIds } from './refs.js';
import { choiceOf, formKey, renameRefs } from './export-context.js';
import { ext, isYes } from './field-item.js';
import { codingAsUnit, fixedUnit, unitChoice, unitText, unitsOf } from './units.js';
import { textValidationToFhirType } from './validation-types.js';
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';

const warning = (nodeId, message) => ({ severity: 'warning', nodeId, message });
/** The help text that a question has as its field note; it is no field of its own. */
const noteIn = (node) => (node.type === 'group' || node.type === 'display' ? undefined : node.item?.find(isHelp));
/** Every item under a node that is a field of the dictionary. */
const questionsIn = (node) => { const note = noteIn(node); return (node.item ?? []).flatMap((i) => (i === note ? [] : [...(i.type === 'group' ? [] : [i]), ...questionsIn(i)])); };

// ── cells ──
const YES_NO = new Set(['required', 'identifier', 'matrixRanking']);
const cell = (row, key) => (YES_NO.has(key) ? String(isYes(row[key])) : row[key].replace(/\r\n?/g, '\n').trim());
/** Is a form name the one it was, or what REDCap writes for it? */
const sameForm = (was, now) => was === now || (/^[\p{Ll}\p{Lo}\p{N}_]+$/u.test(now) && [formKey(was), formKey(was.replace(/[^\w\s]/g, ''))].includes(formKey(now)));
const COMPARED = ['fieldType', 'fieldLabel', 'choices', 'fieldNote', 'textValidation', 'textValidationMin', 'textValidationMax', 'identifier', 'branchingLogic', 'required', 'alignment', 'questionNumber', 'matrixGroup', 'matrixRanking', 'annotation'];
const isEdited = (a, b) => COMPARED.some((key) => cell(a, key) !== cell(b, key));
const hasTag = (row, name) => scanTags(row.annotation).some((t) => t.name === name);
/** What a row reads of other fields: its logic, formula and tags. */
const reading = (row) => `${row.branchingLogic} ${row.fieldType === 'calc' ? row.choices : ''} ${row.annotation}`;
const reads = (row, name) => new RegExp(`\\[${name}[\\](:]`).test(reading(row));

/** Fields that only got another name, old → new: one gone and one new, alike in type, label and choices, in one place or at least in one form. */
function renamedFields(base, now, tell) {
  const lists = [base, now];
  const known = lists.map((list) => new Set(list.map((r) => r.variable)));
  const left = lists.map((list, i) => list.filter((r) => !known[1 - i].has(r.variable)));
  if (left.some((list) => !list.length)) return new Map();
  const places = lists.map((list, i) => {
    const out = new Map();
    let near = '';
    for (const r of list) { out.set(r.variable, [near]); if (known[1 - i].has(r.variable)) near = r.variable; }
    near = '';
    for (const r of [...list].reverse()) { out.get(r.variable).push(near); if (known[1 - i].has(r.variable)) near = r.variable; }
    return out;
  });
  const out = new Map();
  const alike = (r, i) => [r.fieldType, r.fieldLabel, i || r.fieldType !== 'calc' ? r.choices : renameRefs(r.choices, (name) => out.get(name) ?? name)];
  const unsure = new Set();
  const match = (keyOf, one) => {
    const groups = new Map();
    left.forEach((list, i) => list.forEach((r) => { if (unsure.has(r)) return; const key = JSON.stringify(keyOf(r, i)); if (!groups.has(key)) groups.set(key, [[], []]); groups.get(key)[i].push(r); }));
    for (const [gone, fresh] of groups.values()) {
      if (!gone.length || !fresh.length || (one && (gone.length > 1 || fresh.length > 1))) continue;
      if (gone.length > fresh.length) { // which of them is it?
        for (const r of [...gone, ...fresh]) unsure.add(r);
        for (const r of fresh) if (!mainOf(r)) tell(r.variable, `"${r.variable}" may be any of ${gone.map((g) => `"${g.variable}"`).join(', ')} under another name, so it is read as a new question.`);
      } else gone.forEach((g, n) => out.set(g.variable, fresh[n].variable));
    }
    const taken = new Set(out.values());
    left[0] = left[0].filter((r) => !out.has(r.variable)); left[1] = left[1].filter((r) => !taken.has(r.variable));
  };
  for (let size = -1; size < out.size;) { // a formula names fields that were renamed too
    size = out.size;
    match((r, i) => [...places[i].get(r.variable), ...alike(r, i)]);
    if (out.size > size) continue;
    match((r, i) => [formKey(r.form), ...alike(r, i)], true);
    for (const [was, name] of [...out].slice(size)) if (!mainOf(base.find((r) => r.variable === was))) tell(name, `"${name}" stands elsewhere, but has the type and label of "${was}", which is gone, so it is read as the same question under another name. If it is another one, give it settings of its own.`);
  }
  for (const r of left[1]) {
    const there = left[0].filter((g) => same(places[0].get(g.variable), places[1].get(r.variable)) && g.fieldType === r.fieldType && !mainOf(g));
    if (there.length === 1 && !unsure.has(r) && !mainOf(r)) tell(r.variable, `"${r.variable}" stands where "${there[0].variable}" was, with another name and another label or choices, so it is read as a new question: what the original said of "${there[0].variable}" is not carried over.`);
  }
  return out;
}

/** The rows with fields under their new names, in the logic and the tags too. */
function underNewNames(rows, renamed) {
  if (!renamed.size) return rows;
  const swap = (text) => renameRefs(text, (name) => renamed.get(name) ?? name)
    .replace(/(@FHIR-(?:OTHER|UNIT|CHECK)=")(\w+)"/g, (all, tag, name) => (renamed.has(name) ? `${tag}${renamed.get(name)}"` : all));
  const columns = (row) => ['branchingLogic', 'annotation', ...(row.fieldType === 'calc' ? ['choices'] : [])]; // a label says what it says
  return rows.map((row) => ({ ...row, ...Object.fromEntries(columns(row).map((k) => [k, swap(row[k])])), variable: renamed.get(row.variable) ?? row.variable }));
}
const STORED = ['annotation', 'branching-logic', 'calc-expression'].map((key) => APP_URL.redcapNs + key);
/** The original with questions under their new ids, in the REDCap texts it keeps too. */
function withNewIds(questionnaire, rename) {
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    if (STORED.includes(v.url)) return { ...v, valueString: renameRefs(v.valueString, (id) => rename(id) ?? id) };
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
  };
  return walk(renameIds(questionnaire, rename));
}

/** The note of a quantity with one unit without that unit; gone: the note names it no more. */
function noteOf(note, unit) {
  const text = unitText(unit).trim();
  if (note === text) return { note: '' };
  const end = [text, unitText(unit)].map((t) => ` (${t})`).find((t) => note.endsWith(t));
  if (end) return { note: note.slice(0, -end.length) };
  const word = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const before = /^\p{N}/u.test(word) ? '\\p{L}\\p{N}' : '\\p{L}'; // "200kg" names "kg"
  return { note, gone: !new RegExp(`(?<![${before}/*^%µ°])${word}(?![\\p{L}\\p{N}/*^%µ°])`, 'u').test(note) }; // "kg" does not name "g"
}

// where the logic of the warning of a setting has its number
const COUNT = { [FHIR.minLength]: /(length\(\[\w+\]\) < )(\d+)/, [FHIR.maxDecimalPlaces]: /(round\(\[\w+\], )(\d+)/ };

// ── order ──
/** The longest part of `now` that is in the order of `then`: the fields that stayed where they were. */
function stayed(then, now) {
  const at = new Map(then.map((name, i) => [name, i]));
  const known = now.filter((name) => at.has(name));
  const ends = []; // the best run of each length ends here
  const from = new Map();
  for (const name of known) {
    let [lo, hi] = [0, ends.length];
    while (lo < hi) { const mid = (lo + hi) >> 1; if (at.get(ends[mid]) < at.get(name)) lo = mid + 1; else hi = mid; }
    from.set(name, ends[lo - 1]);
    ends[lo] = name;
  }
  const out = new Set();
  for (let name = ends.at(-1); name !== undefined; name = from.get(name)) out.add(name);
  return out;
}

/** The sections of a form's rows: their headers, and which one each question lies in (0: before the first). */
function sectionsOf(rows, named) {
  const headers = [];
  const at = new Map();
  for (const row of rows) {
    const header = row.sectionHeader.trim();
    if (header && header !== headers.at(-1)) headers.push(header);
    at.set(named(row.variable), headers.length);
  }
  return { headers, at };
}

const byForm = (rows) => { const out = new Map(); for (const row of rows) { if (!out.has(row.form)) out.set(row.form, []); out.get(row.form).push(row); } return out; };
/** The forms of now with the forms they were: by the fields they share, one with the same name first. */
function pairForms(then, now) {
  const pairs = new Map();
  const taken = new Set();
  const formThen = new Map([...then].flatMap(([form, rows]) => rows.map((r) => [r.variable, form])));
  for (const named of [true, false]) for (const [form, rows] of now) {
    if (pairs.has(form)) continue;
    const shared = new Map();
    for (const row of rows) { const old = formThen.get(row.variable); if (old !== undefined && !taken.has(old) && (!named || sameForm(old, form))) shared.set(old, (shared.get(old) ?? 0) + 1); }
    const [best] = [...shared].sort((a, b) => b[1] - a[1]);
    if (best) { pairs.set(form, best[0]); taken.add(best[0]); }
  }
  return pairs;
}

// ── conditions ──
const CONDITION = (e) => e.url === FHIR.enableWhenExpression;
const conditionOf = (item) => ({ enableWhen: item.enableWhen, enableBehavior: item.enableBehavior, extension: item.extension?.filter(CONDITION) ?? [] });
const isConditional = (item) => !!item.enableWhen?.length || expressionOf(item) !== undefined;
function setCondition(item, { enableWhen, enableBehavior, extension }) {
  delete item.enableWhen; delete item.enableBehavior;
  if (enableWhen?.length) Object.assign(item, { enableWhen, ...(enableBehavior ? { enableBehavior } : {}) });
  setExtension(item, [...(item.extension ?? []).filter((e) => !CONDITION(e)), ...extension]);
}

/** The condition of an untouched question with those of the groups that lost theirs; null when they cannot be said together. */
function joinedCondition(item, groups) {
  const parts = conditionsOf(item, groups);
  const rules = parts.filter((p) => p.enableWhen);
  const expressions = parts.filter((p) => p.expression);
  if (rules.length > 1) return null;
  const extension = expressions.length ? [{ url: FHIR.enableWhenExpression, valueExpression: { language: 'text/fhirpath', expression: expressions.length > 1 ? expressions.map((p) => `(${p.expression})`).join(' and ') : expressions[0].expression } }] : [];
  return { ...(rules.length ? { enableWhen: rules[0].enableWhen, enableBehavior: rules[0].enableBehavior ?? 'all' } : {}), extension };
}

/** Conditions read by the conversion name the options as they are written; here they name them as the original does. */
function withOriginalCodes(item, questions, rowsThen, read, own = {}) { // read: the questions as they are now; one of another type has codes of its own; own: the original, whose parts are right already
  const rewritten = (id) => new Map(questions.has(id) && rowsThen.has(id) && read.get(id)?.answerOption ? writtenOptions(questions.get(id), rowsThen.get(id)).filter((w) => choiceOf(w.option).code !== w.code).map((w) => [w.code, w.option]) : []);
  const units = (id) => (questions.get(id)?.type === 'quantity' && read.get(id)?.type === 'quantity' ? unitsOf(questions.get(id)) : []);
  if (item.enableWhen && !same(item.enableWhen, own.enableWhen)) item.enableWhen = item.enableWhen.map((w) => {
    const unit = w.answerQuantity?.code && units(w.question).find((u) => unitChoice(u) === w.answerQuantity.code);
    if (unit) return { ...w, answerQuantity: { value: w.answerQuantity.value, ...codingAsUnit(unit) } };
    const option = rewritten(w.question).get(w.answerCoding?.code);
    if (!option) return w;
    const { answerCoding, ...rest } = w;
    const { system, code, display } = option.valueCoding ?? {};
    return { ...rest, ...(option.valueCoding ? { answerCoding: { ...answerCoding, ...(system ? { system } : {}), code: code || display } } : option.valueReference ? { answerReference: { reference: option.valueReference.reference } } : { answerString: choiceOf(option).code }) };
  });
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    if (typeof v !== 'string') return v;
    let text = v;
    for (const [, id] of v.matchAll(/linkId='((?:[^'\\]|\\.)*)'/g)) {
      const name = id.replace(/\\(.)/g, '$1');
      const codes = [...[...rewritten(name)].map(([code, option]) => [code, choiceOf(option).code]), ...units(name).filter((u) => unitChoice(u) !== (u.code ?? u.display)).map((u) => [unitChoice(u), u.code ?? u.display])];
      const [code, unit] = [unitType(name, true).path, unitType(name, false).path];
      const uncoded = units(name).filter((u) => !u.code);
      if (uncoded.length && uncoded.length === units(name).length) text = text.replaceAll(code, () => unit);
      else for (const u of uncoded) for (const as of ['', ").combine('').first()"]) { const is = `${as} = '${quotedId(u.display)}'`; text = text.replaceAll(code + is, () => unit + is); }
      for (const [code, own] of codes) text = text.replaceAll(`'${quotedId(code)}'`, () => `'${quotedId(own)}'`);
    }
    return text;
  };
  if (item.extension) item.extension = item.extension.map((e) => ([FHIR.enableWhenExpression, FHIR.calculatedExpression, FHIR.constraint].includes(e.url) && !own.extension?.some((x) => same(x, e)) ? walk(e) : e));
}

/** Ids of groups and help texts that a question took, or that two of them have, get a number. */
function distinctIds(items) {
  const fields = new Set(questionsIn({ type: 'group', item: items }));
  const used = new Set([...fields].map((i) => i.linkId));
  for (const group of allItems(items).filter((i) => !fields.has(i))) {
    let id = group.linkId;
    for (let n = 2; used.has(id); n++) id = `${group.linkId}-${n}`;
    used.add(id);
    group.linkId = id;
  }
}

/** Does an expression in this JSON read the variable? */
const namesVariable = (text, name) => new RegExp(`%\\W?${name}(?!\\w)`).test(text);
const formGroup = (form, item) => ({ linkId: groupIdFor(form), text: form, type: 'group', item });

/** The list that holds an item, its place there, and the items above it. */
function locate(list, id, above = []) {
  const note = above.length ? noteIn(above.at(-1)) : undefined;
  for (let i = 0; i < (list?.length ?? 0); i++) {
    if (list[i].linkId === id && list[i].type !== 'group' && list[i] !== note) return { list, i, above };
    const hit = locate(list[i].item, id, [...above, list[i]]);
    if (hit) return hit;
  }
  return null;
}

/** The logic of a warning without the condition of its question, given the rows of that question. */
function withoutCondition(logic, mains) {
  const start = mains.map((row) => `(${row?.branchingLogic}) and (`).find((s) => logic.startsWith(s));
  return start && logic.endsWith(')') ? logic.slice(start.length, -1) : logic;
}

/** The original with the edits made in REDCap. */
export function withOriginal(given, { questionnaire, rows: exported, names, checks }, issues) {
  const tell = (nodeId, message) => issues.push(warning(nodeId, message));
  const formThen = new Map(exported.map((row) => [row.variable, row.form]));
  let near = given.find((row) => row.form)?.form ?? 'Unknown Form';
  const rows = given.map((row) => { near = row.form || (formThen.get(row.variable) ?? near); return row.form ? row : { ...row, form: near }; });
  const renamed = renamedFields(exported, rows, tell);
  const base = underNewNames(exported, renamed);
  const now = underNewNames(rows, renamed); // the tag of a companion may name its question as it was
  const deleted = base.filter((row) => !now.some((r) => r.variable === row.variable));
  const variableOf = (row) => scanTags(row.annotation).find((t) => t.name === VARIABLE_TAG.declared)?.value;
  for (const row of deleted) {
    const main = (r) => [now, base].map((list) => list.find((x) => x.variable === mainOf(r)));
    // of the fields beside a question only a warning reads for itself, apart from the condition of its question
    const rule = (r) => { const [here, then] = main(r); return here && r.fieldType === 'descriptive' ? { ...r, branchingLogic: withoutCondition(r.branchingLogic, [here, then]) } : null; };
    const readers = mainOf(row) ? [] : now.filter((r) => { const own = mainOf(r) ? rule(r) : r; return own && reads(own, row.variable); });
    if (!readers.length) continue;
    const names = [...new Set(readers.map((r) => mainOf(r) ?? r.variable))]; // the warning of a rule reads for its question
    const by = names.map((name) => `"${name}"`).join(', ');
    if (variableOf(row)) { now.push(row); tell(row.variable, `The variable "${variableOf(row)}" was deleted in REDCap, but the logic or formula of ${by} still reads it, so it stays.`); } else tell(names[0], `"${row.variable}" was deleted in REDCap, but the logic, formula or rule of ${by} still reads it.`);
  }
  const was = new Map(base.map((row) => [row.variable, row]));
  const edited = new Set(now.filter((row) => !was.has(row.variable) || isEdited(was.get(row.variable), row)).map((row) => row.variable));
  const itself = (name) => name;
  if (!edited.size && !renamed.size && now.length === base.length && now.every((row, i) => row.variable === base[i].variable && sameForm(base[i].form, row.form)) && same(...[now, base].map((list) => [...byForm(list).values()].map((of) => { const s = sectionsOf(of, itself); return [s.headers, [...s.at]]; })))) return questionnaire;

  // both as questionnaires, with the questions named as in the original; one that was renamed has its new name everywhere
  const idOf = new Map([...names].map(([id, name]) => [name, id]).filter(([name]) => !renamed.has(name)));
  const named = (name) => idOf.get(name) ?? name;
  const original = withNewIds(questionnaire, (id) => renamed.get(names.get(id) ?? id));
  const ancestors = new Map();
  const climb = (items, above) => { for (const i of items ?? []) { ancestors.set(i.linkId, above); climb(i.item, [...above, i]); } };
  climb(original.item, []);
  const questions = new Map(questionsIn({ type: 'group', item: original.item }).map((i) => [i.linkId, i]));
  const ruleAt = new Map([...checks].map(([name, at]) => [renamed.get(name) ?? name, at]));
  const unitGone = new Set();
  const kindOf = (row) => `${row.fieldType} ${row.fieldType === 'text' ? familyOf(textValidationToFhirType(row.textValidation)) : ''}`;
  const sameKind = (row) => was.has(row.variable) && kindOf(row) === kindOf(was.get(row.variable));
  /** The answers of a field that holds what REDCap has no type for. */
  const answersOf = (row) => {
    const o = questions.get(named(row.variable));
    if (!o || !sameKind(row)) return undefined;
    if (o.type === 'url' || o.type === 'reference' || (o.type === 'choice' && !o.answerOption?.length)) return { type: o.type };
    const unit = o.type === 'quantity' && fixedUnit(o);
    return unit ? { type: 'quantity', extension: unitGone.has(o.linkId) ? [] : [{ url: FHIR.unit, valueCoding: unit }] } : undefined;
  };
  const withoutUnits = (list, gone) => list.map((row) => {
    const o = questions.get(named(row.variable));
    const unit = !mainOf(row) && sameKind(row) && ['quantity', 'integer', 'decimal'].includes(o?.type) && fixedUnit(o);
    if (!unit) return row;
    const read = noteOf(row.fieldNote, unit);
    if (read.gone) gone?.add(o.linkId);
    return { ...row, fieldNote: read.note };
  });
  const notBack = (id, what) => warning(id, `"${id}" was edited in REDCap, so ${what} did not come back from the original.`);
  /** Logic that is as it was does not have to be read again. */
  const sameReading = (row) => was.has(row.variable) && reading(row) === reading(was.get(row.variable));
  const read = (list, options) => {
    const told = [];
    const restore = (item, row) => { const o = questions.get(named(row.variable)); if (o && was.has(row.variable)) restoreOptions(item, o, was.get(row.variable), row, (what) => told.push(notBack(row.variable, what))); };
    const result = convert(list, { title: original.title, flat: true, restore, answersOf, issues: told, ...options });
    const asItem = renameIds(result.questionnaire, (name) => idOf.get(name));
    return { ...result, told, questionnaire: asItem, items: new Map(questionsIn({ type: 'group', item: asItem.item }).map((i) => [i.linkId, i])) };
  };
  const before = read(withoutUnits(base), { settled: new Set(was.keys()) });
  const after = read(withoutUnits(now, unitGone), { settled: new Set(now.filter(sameReading).map((r) => r.variable)), was: (name) => was.get(name) });
  const known = new Set(before.told.map((i) => i.nodeId + i.message));
  for (const issue of after.told) if (!known.has(issue.nodeId + issue.message)) issues.push({ ...issue, nodeId: named(issue.nodeId) });

  // ── the questions ──
  const rowsNow = withHeaders(now, (row) => after.items.has(named(row.variable)));
  const rowsThen = withHeaders(base, (row) => before.items.has(named(row.variable)));
  const nowRow = new Map(rowsNow.map((row) => [named(row.variable), row]));
  const thenRow = new Map(rowsThen.map((row) => [named(row.variable), row]));
  const companions = (list) => { const out = new Map(); for (const row of list) if (mainOf(row)) { const id = named(mainOf(row)); if (!out.has(id)) out.set(id, []); out.get(id).push(row); } return out; };
  const [besideThen, besideNow] = [companions(base), companions(now)];
  const beside = (map, id) => (map.get(id) ?? []).map((r) => [r.variable, ...COMPARED.map((k) => cell(r, k))]).sort();
  const warnings = new Map([...after.checks.values()].flat().map((row) => [row.variable, row]));
  /** The logic of a warning without the condition of its question, as that is now or was: REDCap does not change the one with the other. */
  const brokenLogic = (row, id) => {
    return withoutCondition(row.branchingLogic, [nowRow.get(id), thenRow.get(id)]);
  };
  /** The rule of the original that a warning stands for, as the warning says it now; null: none. */
  function ruleNow(id, row, here, old, retyped) {
    if (!here || named(mainOf(here)) !== id) return null;
    const [then, says] = [brokenLogic(row, id), brokenLogic(here, id)];
    const alike = then.trim() === says.trim() && !retyped;
    const relabelled = here.fieldLabel !== row.fieldLabel;
    if (alike && !relabelled) return old;
    const count = retyped ? undefined : COUNT[old.url]; // a setting that is one number
    if (count && then.replace(count, '$1') === says.replace(count, '$1')) {
      if (relabelled) tell(id, `"${id}": the builder has words of its own for this rule, so the text "${here.fieldLabel}" of its warning is not kept.`);
      return { ...old, valueInteger: Number(count.exec(says)[2]) };
    }
    if (alike && old.url === FHIR.constraint) return ruleOf(here, null, old);
    const broken = conditionToFhirPath(says, after.typeOf);
    if (!broken) tell(id, `"${id}": the logic "${says}" of its warning "${here.variable}" cannot be converted, so the rule is gone.`);
    return broken && renameIds(ruleOf(here, broken, old), (name) => idOf.get(name));
  }
  /** Place among the extensions of a question → the rule it is now, or null. */
  function rulesOf(id, retyped) {
    const out = new Map();
    for (const row of besideThen.get(id) ?? []) {
      const old = questions.get(id).extension?.[ruleAt.get(row.variable)];
      if (old) out.set(ruleAt.get(row.variable), ruleNow(id, row, warnings.get(row.variable), old, retyped));
    }
    return out;
  }
  /** The warnings that were made for a question in REDCap. */
  function addRules(item, id) {
    const old = new Set((besideThen.get(id) ?? []).map((row) => row.variable));
    for (const check of besideNow.get(id) ?? []) if (!old.has(check.variable) && warnings.has(check.variable)) {
      const broken = conditionToFhirPath(brokenLogic(check, id), after.typeOf);
      if (broken) (item.extension ??= []).push(renameIds(ruleOf(check, broken), (name) => idOf.get(name)));
    }
  }
  const merged = new Map();
  const changedLogic = new Set();
  for (const [id, row] of nowRow) {
    const [o, b, c] = [questions.get(id), before.items.get(id), after.items.get(id)];
    if (!o || !b) { addRules(c, id); merged.set(id, c); changedLogic.add(id); continue; }
    const { item: _, ...rest } = structuredClone(o);
    const help = structuredClone(noteIn(o));
    const own = { ...rest, ...(help ? { item: [help] } : {}) };
    if (conditionChanged(thenRow.get(id), row, b, c)) changedLogic.add(id);
    const untouched = !renamed.size && !edited.has(row.variable) && same(b, c) && same(beside(besideThen, id), beside(besideNow, id));
    if (untouched) { merged.set(id, own); continue; }
    const item = mergeQuestion(own, b, c, { then: thenRow.get(id), now: row, rules: rulesOf(id, b.type !== c.type), unitGone: unitGone.has(id), lost: (what) => issues.push(notBack(id, what)) });
    addRules(item, id);
    if (o.text === undefined && [...renamed.values()].includes(row.variable)) item.text = row.fieldLabel; // its id was its label
    withOriginalCodes(item, questions, thenRow, after.items, o);
    merged.set(id, item);
  }
  for (const id of changedLogic) withOriginalCodes(after.items.get(id), questions, thenRow, after.items);

  // ── the groups ──
  const placed = new Set();
  const lostAbove = new Map(); // question → the questions above it whose condition it has to say itself
  const added = new Set(); // new here, or not where they were
  const forms = { then: byForm(rowsThen), now: byForm(rowsNow) };
  const pairs = pairForms(forms.then, forms.now);
  const trees = new Map(); // form as it was → its nodes in the original
  const spare = new Map(); // form as it was → the empty groups before it
  let empty = [];
  for (const node of original.item ?? []) {
    const first = [...(node.type === 'group' ? [] : [node]), ...questionsIn(node)].find((i) => thenRow.has(i.linkId));
    if (!first) { empty.push(node); continue; }
    const { form } = thenRow.get(first.linkId);
    if (!trees.has(form)) { trees.set(form, []); spare.set(form, empty); empty = []; }
    trees.get(form).push(node);
  }
  const out = [];
  for (const [form, list] of forms.now) out.push(...(pairs.has(form) ? formLike(form, list, pairs.get(form)) : newForm(form)));
  const paired = new Set(pairs.values());
  for (const [form, groups] of spare) if (!paired.has(form)) out.push(...groups);
  out.push(...empty);

  /** The condition of a question whose groups have none any more. */
  function conditionBeside(item, above) {
    const joined = changedLogic.has(item.linkId) ? null : joinedCondition(item, above);
    const said = after.items.get(item.linkId);
    if (joined || changedLogic.has(item.linkId) || isConditional(said)) return joined ?? conditionOf(said);
    issues.push(warning(item.linkId, `"${item.linkId}": fields of its group have other conditions now, and "${nowRow.get(item.linkId).branchingLogic}" cannot be converted, so only its own condition is left.`));
    return conditionOf(item);
  }

  /** A question out of its groups says for itself what they said for it. */
  function alone(id) {
    const item = merged.get(id);
    if (!questions.has(id)) return item;
    const above = ancestors.get(id) ?? [];
    setCondition(item, conditionBeside(item, above));
    setHidden(item, hasTag(nowRow.get(id), 'HIDDEN'));
    if (above.some((g) => g.type === 'group' && g.readOnly)) setReadOnly(item, item.readOnly || hasTag(nowRow.get(id), 'READONLY'));
    return item;
  }

  /** A form REDCap added, or one whose sections are other ones now: as the conversion has it. */
  function newForm(form) {
    const group = structuredClone(after.questionnaire.item.find((g) => g.text === form));
    const take = (items) => items.map((i) => { if (i.type === 'group') return { ...i, item: take(i.item) }; placed.add(i.linkId); return alone(i.linkId); });
    group.item = take(group.item);
    liftShared([group]);
    return [group];
  }

  /** The original of a form with the fields REDCap added, moved and deleted. */
  function formLike(form, list, old) {
    const ids = list.map((row) => named(row.variable));
    const keep = stayed(forms.then.get(old).map((row) => named(row.variable)), ids);
    const [then, here] = [sectionsOf(forms.then.get(old), named), sectionsOf(list, named)];
    const sections = new Map(); // as it was → now
    for (const id of ids) if (keep.has(id) && !sections.has(then.at.get(id))) sections.set(then.at.get(id), here.at.get(id));
    const sameSections = ids.every((id) => !keep.has(id) || sections.get(then.at.get(id)) === here.at.get(id)) && [...sections].every(([a, b]) => !a === !b)
      && new Set(sections.values()).size === sections.size;
    if (!sameSections) return otherSections(form, old);
    const root = { linkId: '', type: 'group', item: structuredClone(trees.get(old)) };
    const filled = new Set(allItems(root.item).filter((g) => g.type === 'group' && questionsIn(g).length));
    settle(root, keep);
    for (const q of questionsIn(root)) if (changedLogic.has(q.linkId)) setCondition(q, conditionOf(after.items.get(q.linkId))); else if (lostAbove.has(q.linkId)) setCondition(q, conditionBeside(q, lostAbove.get(q.linkId)));
    const kept = new Set(sections.values());
    insertFields(root, ids.filter((id) => kept.has(here.at.get(id))), keep, here.at);
    for (const n of new Set(here.at.values())) if (!kept.has(n)) insertSection(root, form, ids, here, n);
    prune(root, filled);
    for (const [a, b] of sections) if (a && then.headers[a - 1] !== here.headers[b - 1]) {
      const inside = locate(root.item, ids.find((id) => keep.has(id) && then.at.get(id) === a));
      const group = inside?.above.filter((n) => n.type === 'group')[1];
      if (group) { group.text = here.headers[b - 1]; dropFormat(group); }
    }
    releaseGroups(root);
    let nodes = root.item;
    if (!sameForm(old, form)) {
      if (nodes.length === 1 && nodes[0].type === 'group') { nodes[0].text = form; dropFormat(nodes[0]); } else nodes = [formGroup(form, nodes)];
    }
    return [...spare.get(old), ...nodes];
  }

  function dropFormat(group) {
    if (group._text) tell(group.linkId, `The title of "${group.linkId}" was changed in REDCap, so its translations or formatting did not come back from the original.`);
    delete group._text;
  }

  /** A section that REDCap added, with new or moved fields only. */
  function insertSection(root, form, ids, { headers, at }, n) {
    const first = ids.findIndex((id) => at.get(id) === n);
    const items = ids.filter((id) => at.get(id) === n).map((id) => { placed.add(id); added.add(id); return alone(id); });
    if (n && (root.item.length !== 1 || root.item[0].type !== 'group')) root.item = [formGroup(form, root.item)]; // a group beside questions of no group would be a form
    const list = root.item.length === 1 && root.item[0].type === 'group' ? root.item[0].item : root.item;
    const before = first ? ids[first - 1] : null;
    const next = list.findIndex((node) => node.linkId === before || allItems(node.item).some((i) => i.linkId === before)) + 1;
    const text = headers[n - 1];
    const group = n && { linkId: groupIdFor(form, text), text, type: 'group', item: items, extension: [ext(`${APP_URL.redcapNs}section-header`, 'String', text)] };
    list.splice(next, 0, ...(group ? [group] : items));
  }

  function otherSections(form, old) {
    const [made] = newForm(form);
    const nodes = trees.get(old);
    const [top] = nodes;
    const kept = nodes.length === 1 && top.type === 'group';
    if (kept) {
      const { item: _, enableWhen: __, enableBehavior: ___, extension = [], ...own } = top;  
      const said = (e) => CONDITION(e) || isHiddenExt(e);
      if (!sameForm(old, form)) { own.text = form; dropFormat(own); }
      if (own.readOnly && !questionsIn(made).every((q) => q.readOnly)) delete own.readOnly;
      Object.assign(made, own);
      setExtension(made, [...extension.filter((e) => !said(e)), ...(made.extension ?? []).filter(said)]);
    }
    if (nodes.some((n) => allItems([n]).some((i) => i !== (kept && top) && (i.type === 'group' || questionsIn(i).length)))) issues.push(warning(made.linkId, `The sections of the form "${form}" were changed in REDCap, so its groups are the sections it has there now.`));
    return [...spare.get(old), made];
  }

  function isHiddenNow(id) { return nowRow.has(id) && hasTag(nowRow.get(id), 'HIDDEN'); }
  /** Does a question decide for the ones in it: whether they are shown, or how often they are asked? */
  function decides(n) { return n.type !== 'group' && (isConditional(n) || !!n.repeats || isHiddenNow(n.linkId)); }

  /** The questions that stayed, as they are now; what lies below one that is gone moves up, and what does not depend on the question above it any more moves after it. */
  function settle(node, keep) {
    const note = noteIn(node);
    node.item = (node.item ?? []).flatMap((child) => {
      if (child === note) return [];
      settle(child, keep);
      if (child.type === 'group') return [child];
      const inside = child.item ?? [];
      const other = changedLogic.has(child.linkId) || !nowRow.has(child.linkId); // what it said for the questions below it they say themselves
      if (other && isConditional(child)) for (const q of questionsIn({ type: 'group', item: inside })) lostAbove.set(q.linkId, [child, ...(lostAbove.get(q.linkId) ?? [])]);
      if (!keep.has(child.linkId) || placed.has(child.linkId)) return inside;
      placed.add(child.linkId);
      const item = merged.get(child.linkId);
      const hides = isHiddenNow(child.linkId);
      const free = inside.filter((x) => (isConditional(item) && (other || [x, ...allItems(x.item)].some((i) => changedLogic.has(i.linkId)))) || (hides && questionsIn({ type: 'group', item: [x] }).some((q) => !isHiddenNow(q.linkId))));
      const children = [...(item.item ?? []), ...inside.filter((x) => !free.includes(x))];
      const { item: _, ...own } = item;  
      return [{ ...own, ...(children.length ? { item: children } : {}) }, ...free];
    });
    if (!node.item.length && node.type !== 'group') delete node.item;
  }

  /** New and moved fields, each after the one it follows in its section, else before the next one there. */
  function insertFields(root, ids, keep, section) {
    ids.forEach((id, n) => {
      if (keep.has(id) || placed.has(id)) return;
      placed.add(id); added.add(id);
      const item = alone(id);
      const before = n && section.get(ids[n - 1]) === section.get(id) ? locate(root.item, ids[n - 1]) : null;
      if (before) {
        const above = before.list[before.i];
        const chain = [...before.above, above];
        const outer = chain.findIndex(decides);
        if (outer >= 0) { const list = chain[outer - 1]?.item ?? root.item; list.splice(list.indexOf(chain[outer]) + 1, 0, item, ...takeAfter(chain, outer, id)); return; }
        const help = noteIn(above) ? 1 : 0;
        if (questionsIn(above).length && !isConditional(above)) above.item.splice(help, 0, item); else before.list.splice(before.i + 1, 0, item);
        return;
      }
      const next = locate(root.item, ids.slice(n + 1).find((x) => keep.has(x) && section.get(x) === section.get(id)));
      if (next) next.list.splice(next.i, 0, item); else root.item.push(item);
    });
  }

  /** Takes out of the question chain[outer] what comes after the field at the end of the chain: REDCap has a field between them now. */
  function takeAfter(chain, outer, id) {
    const out = [];
    for (let k = chain.length - 1; k >= outer; k--) {
      const { item: list } = chain[k];
      if (!list) continue;
      const taken = list.splice(k === chain.length - 1 ? (noteIn(chain[k]) ? 1 : 0) : list.indexOf(chain[k + 1]) + 1);
      if (!list.length) delete chain[k].item;
      const above = chain.slice(outer, k + 1);
      for (const q of questionsIn({ type: 'group', item: taken })) {
        setCondition(q, conditionBeside(q, above));
        if (above.some((g) => g.type === 'group' && g.readOnly)) setReadOnly(q, hasTag(nowRow.get(q.linkId), 'READONLY'));
      }
      out.push(...taken);
    }
    const free = questionsIn({ type: 'group', item: out }).map((q) => `"${q.linkId}"`);
    if (free.length) tell(id, `"${id}" stands between "${chain[outer].linkId}" and questions inside it in REDCap, so these stand beside it now: ${free.join(', ')}.${chain.slice(outer).some((n) => n.repeats) ? ' They are asked once, not for each of its answers.' : ''}`);
    return out;
  }

  /** A group that lost all its questions is gone with them; one that never had any stays. */
  function prune(node, filled) {
    for (const child of node.item ?? []) prune(child, filled);
    if (node.item) node.item = node.item.filter((c) => !filled.has(c) || questionsIn(c).length);
  }

  /** A condition or flag of a group holds while all its fields still have it in REDCap; else each field says its own. */
  function releaseGroups(root) {
    const groups = allItems(root.item).filter((n) => n.type === 'group'); // outer ones first
    const free = groups.filter((g) => isConditional(g) && questionsIn(g).some((q) => changedLogic.has(q.linkId) || added.has(q.linkId)));
    const holds = new Map(free.map((g) => [g, new Set(questionsIn(g))]));
    for (const q of new Set([...holds.values()].flatMap((s) => [...s]))) {
      if (added.has(q.linkId)) continue; // says all of it already
      const above = free.filter((g) => holds.get(g).has(q));
      setCondition(q, conditionBeside(q, above));
    }
    for (const group of free) setCondition(group, { extension: [] });
    for (const group of [...free].reverse()) liftGroup(group);
    const flag = (has, tag, applies, set) => {
      const off = groups.filter((g) => has(g) && questionsIn(g).some((q) => applies(q) && !hasTag(nowRow.get(q.linkId), tag)));
      for (const q of new Set(off.flatMap(questionsIn))) if (applies(q)) set(q, hasTag(nowRow.get(q.linkId), tag));
      for (const group of off) set(group, false);
    };
    flag((g) => g.extension?.some(isHiddenExt), 'HIDDEN', () => true, setHidden);
    const hide = (items, hidden) => { for (const i of items ?? []) { const now = hidden || !!i.extension?.some(isHiddenExt); const own = i.type !== 'group' && isHiddenNow(i.linkId); if (!now && own) setHidden(i, true); hide(i.item, now || own); } }; // what a hidden question said for the ones in it
    hide(root.item, false);
    flag((g) => g.readOnly, 'READONLY', (q) => q.type !== 'display' && !q.extension?.some((e) => e.url === FHIR.calculatedExpression), setReadOnly);
  }

  /** A question that left the group whose variables it reads takes them along. */
  function bringVariables(items, known) {
    for (const item of items ?? []) {
      const here = new Set([...known, ...variablesOf(item).keys()]);
      if (item.type !== 'group') {
        const text = JSON.stringify(item.extension ?? []);
        const lost = (ancestors.get(item.linkId) ?? []).flatMap((n) => [...variablesOf(n)]).filter(([name]) => !here.has(name));
        if (lost.some(([name]) => namesVariable(text, name))) { setExtension(item, [...lost.map(([, e]) => e), ...item.extension]); for (const [name] of lost) here.add(name); }
      }
      bringVariables(item.item, here);
    }
  }

  /** What names a question that is gone, or a place in the form that is another one now, is said as REDCap says it. */
  function readAgain(result) {
    const { rows: written, ctx } = exportRows(result);
    const idNow = new Map([...ctx.names].map(([id, name]) => [name, id]));
    const byId = new Map(written.map((row) => [idNow.get(row.variable), row]));
    const fieldsIn = (text, idFor) => [...new Set([...text.matchAll(/\[(\w+)/g)].map((m) => idFor(m[1])))].sort().join();
    for (const item of questionsIn({ type: 'group', item: result.item })) {
      const [row, back, said] = [nowRow.get(item.linkId), byId.get(item.linkId), after.items.get(item.linkId)];
      if (!row || !back) continue;
      const differs = (a, b) => fieldsIn(a, named) !== fieldsIn(b, (name) => idNow.get(name) ?? name);
      if (calculationOf(row) && differs(calculationOf(row), calculationOf(back) ?? '') && said.extension?.some((e) => e.url === FHIR.calculatedExpression)) { takeUnit(item, said, 'calculation'); item.readOnly = true; }
      if (row.branchingLogic && !back.branchingLogic && isConditional(said)) takeUnit(item, said, 'condition');
    }
  }

  // ── the questionnaire itself ──
  function variablesOf(q) { return new Map((q.extension ?? []).filter((e) => e.url === FHIR.variable).map((e) => [e.valueExpression?.name, e])); }
  const [thenVars, nowVars] = [variablesOf(before.questionnaire), variablesOf(after.questionnaire)];
  const extension = (original.extension ?? []).map((e) => { const name = e.url === FHIR.variable && e.valueExpression?.name; const next = name && nowVars.get(name); return next && !same(next, thenVars.get(name)) ? next : e; });
  for (const [name, e] of nowVars) if (!thenVars.has(name)) extension.push(e);
  for (const name of deleted.filter((row) => !now.includes(row)).map(variableOf).filter(Boolean)) {
    const at = extension.findIndex((e) => e.url === FHIR.variable && e.valueExpression?.name === name);
    const others = JSON.stringify([out, extension.filter((_, i) => i !== at)]);
    if (at < 0) continue;
    if (namesVariable(others, name)) tell('', `The variable "${name}" was deleted in REDCap, but an expression that REDCap does not have reads it, so it stays.`); else extension.splice(at, 1);
  }
  const { extension: _, ...rest } = original;
  const result = { ...rest, ...(extension.length ? { extension } : {}), item: out };
  bringVariables(result.item, new Set());
  distinctIds(result.item);
  readAgain(result);
  return result;
}
