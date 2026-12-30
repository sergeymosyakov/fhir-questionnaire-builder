// ── REDCap Data Dictionary → FHIR R4 Questionnaire ───────────────────────────
//
// toFHIR(rows, opts) → FHIR Questionnaire JSON
//
// Structure:
//   Each unique "form" becomes a group item.
//   Within a form, "section headers" become nested group items.
//   Fields become item entries within their form/section.
//
// Round-trip extensions (namespace: http://fhir-qb.app/redcap/):
//   branching-logic   valueString  — original branching logic expression
//   calc-expression   valueString  — original calc formula
//   annotation        valueString  — field annotation
//   matrix-group      valueString  — matrix group name
//   alignment         valueCode    — custom alignment code
//   identifier        valueBoolean — identifier flag
//   field-note        valueString  — field note (also the question's help text)
//   branching-kept    valueBoolean — the branching logic was not applied as enableWhen
//   applied           valueString  — which action tags and notes became FHIR settings
//   form-name         valueString  — on root group: original REDCap form name
//   section-header    valueString  — on section group: original section header text
//   title             valueString  — on the questionnaire: the title the import gave it
// Fields beside a question (@FHIR-OTHER, @FHIR-UNIT, @FHIR-CHECK): companions.js; the original stored in the file: original.js, edited.js
//
// Field type mapping:
//   text        → string (with text-validation sub-type adjustments)
//   notes       → text
//   radio       → choice  (repeats: false)
//   checkbox    → choice  (repeats: true)
//   dropdown    → choice  (repeats: false, itemControl: drop-down)
//   yesno       → boolean
//   truefalse   → boolean
//   slider      → integer (itemControl: slider)
//   file        → attachment
//   calc        → decimal (calculatedExpression when transpilable; always stores redcap/calc-expression for round-trip)
//   descriptive → display
//   sql         → choice  (stored as redcap/sql-query; options empty)

import { branchingToEnableWhen, typeConditions } from './branching-logic.js';
import { calcTag, scanTags, TYPE_TAG, VALUE_TAG, VARIABLE_TAG } from './action-tags.js';
import { buildItem, ext, isYes, readAs } from './field-item.js';
import { asksFor, joinRules, OTHER, otherType, takeCompanions, unitType } from './companions.js';
import { codingAsUnit } from './units.js';
import { take } from './original.js';
import { withOriginal } from './edited.js';
import { formulaOf, conditionToFhirPath, holdsType } from './parse-logic.js';
import { inputExpression } from '../formula/inputs.js';
import { liftShared } from './shared-conditions.js';
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';

// Extension URLs
const RC = APP_URL.redcapNs;
const CALC_EXPR_URL    = FHIR.calculatedExpression;

// base, base-2, base-3 … so two groups never share a linkId
function uniqueId(base, used) {
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  used.add(id);
  return id;
}

/** What earlier versions only kept is noted as applied: without it, a formula or condition that is gone was never there. */
function mark(item, what) {
  const noted = item.extension.find((e) => e.url === RC + 'applied');
  if (noted) noted.valueString += `,${what}`; else item.extension.push(ext(RC + 'applied', 'String', what));
}

const underscored = (s) => s.replace(/\s+/g, '_').toLowerCase();
export const groupIdFor = (form, header) => (header === undefined ? underscored(form) : `${form}__section__${underscored(header)}`);

const TAGGED = new Set(['text', 'notes']); // the fields that @CALCTEXT and @CALCDATE calculate
const expression = (url, text) => ({ url, valueExpression: { language: 'text/fhirpath', expression: text } });

// formulas, and branching logic as enableWhen or as an expression, once every question has its type; what cannot be applied is reported (the text stays for export)
// unread(row): a companion its logic names has no words here
function applyLogic(rows, byId, issues, { typeOf, asRead, aliases, unread }) {
  const warn = (nodeId, message) => issues.push({ severity: 'warning', nodeId, message });
  const formulas = new Map(rows.map((row) => {
    const tag = calcTag(row.annotation);
    const text = row.fieldType === 'calc' ? row.choices : TAGGED.has(row.fieldType) ? tag?.args : '';
    return [row, { tag, text, type: scanTags(row.annotation).find((t) => t.name === TYPE_TAG)?.value }];
  }));
  // whole and yes/no results first, since other formulas and conditions read them; a formula rewritten in REDCap may hold any number
  const typed = rows.filter((row) => row.fieldType === 'calc' && ['integer', 'boolean'].includes(formulas.get(row).type));
  for (const row of typed) byId.get(row.variable).type = formulas.get(row).type;
  for (let wrong = typed; wrong.length;) {
    wrong = typed.filter((row) => byId.get(row.variable).type !== 'decimal' && !holdsType(formulas.get(row).text, formulas.get(row).type, typeOf));
    for (const row of wrong) byId.get(row.variable).type = 'decimal';
  }
  for (const row of rows) {
    const item = byId.get(row.variable);
    const { tag: written, text: formula, type } = formulas.get(row);
    const tag = TAGGED.has(row.fieldType) ? written : undefined;
    if (written && !TAGGED.has(row.fieldType)) warn(row.variable, `"${row.variable}": @${written.name} on a field of the type "${row.fieldType}" does nothing here. It is kept for REDCap export.`);
    if (formula?.trim()) {
      const whole = !tag && item.type !== 'decimal';
      const fhirpath = formulaOf(formula, tag?.name, typeOf, whole ? item.type : undefined);
      if (fhirpath) {
        (item.extension ??= []).push(expression(CALC_EXPR_URL, fhirpath));
        item.readOnly = true; // REDCap does not let anybody type into it
        mark(item, 'CALC');
        const lines = tag?.name === 'CALCTEXT' && type === 'text' && item.type === 'string'; // a text of several lines, which a text field calculates
        if (lines) item.type = 'text';
        if (whole || lines) mark(item, TYPE_TAG);
      } else {
        if (whole) item.type = 'decimal';
        unread(row.variable, formula);
        mark(item, 'CALC-KEPT');
        warn(row.variable, `"${row.variable}": the formula "${formula}" cannot be converted, so nothing is calculated. It is kept for REDCap export.`);
      }
    }
    applyBranching(row, item);
  }

  function applyBranching(row, item) {
    if (!row.branchingLogic.trim()) return;
    const parsed = joinRules(branchingToEnableWhen(row.branchingLogic), aliases);
    const enableWhen = parsed && typeConditions(parsed.enableWhen, asRead);
    if (enableWhen) { Object.assign(item, { enableWhen, enableBehavior: parsed.enableBehavior }); return; }
    const fhirpath = conditionToFhirPath(row.branchingLogic, typeOf);
    if (fhirpath) { (item.extension ??= []).push(expression(FHIR.enableWhenExpression, fhirpath)); mark(item, 'LOGIC'); return; }
    unread(row.variable, row.branchingLogic);
    (item.extension ??= []).push(ext(RC + 'branching-kept', 'Boolean', true)); // never applied: an empty enableWhen does not mean "removed"
    warn(row.variable, `"${row.variable}": the branching logic "${row.branchingLogic}" cannot be converted, so the question is always shown. It is kept for REDCap export.`);
  }
}

/** The item of a row and the fields that stood beside it. */
function itemOf(row, beside) {
  const item = buildItem(row);
  if (beside?.other) {
    const { code, label } = beside.other;
    item.type = 'open-choice';
    item.answerOption = item.answerOption.filter((o) => o.valueCoding.code !== code);
    if (!item.answerOption.length) delete item.answerOption;
    if (label !== OTHER) (item.extension ??= []).push(ext(FHIR.openLabel, 'String', label));
  }
  if (beside?.unit) {
    const { units, start } = beside.unit;
    item.type = 'quantity';
    if (units.length) (item.extension ??= []).push(...units.map((u) => ext(FHIR.unitOption, 'Coding', u)));
    const value = item.initial?.[0]?.valueDecimal ?? item.initial?.[0]?.valueInteger;
    const unit = start ? codingAsUnit(units.find((u) => u.code === start) ?? { display: start }) : {};
    if (value !== undefined || start) item.initial = [{ valueQuantity: { ...(value === undefined ? {} : { value }), ...unit } }];
  }
  return item;
}

/** A rule for what the logic of a warning says; `old`: the rule it had. */
export function ruleOf(row, broken, old) {
  const parts = Object.fromEntries((old?.url === FHIR.constraint ? old.extension : []).map((e) => [e.url, e]));
  return { url: FHIR.constraint, extension: Object.values({
    key: { url: 'key', valueId: row.variable.replace(/_/g, '-') }, severity: { url: 'severity', valueCode: 'error' }, ...parts,
    human: parts.human?.valueString?.trim() === row.fieldLabel ? parts.human : { url: 'human', valueString: row.fieldLabel },
    ...(broken ? { expression: { url: 'expression', valueString: `iif(${broken}, false, true)` } } : {}),
  }) };
}

/** The value of a variable: its @DEFAULT, else what the export wrote beside it; undefined when it has none. */
function valueOf(tags, type) {
  const value = (name) => tags.find((t) => t.name === name)?.value;
  const text = value('DEFAULT');
  if (text) return type === 'string' ? text : text.replace(/^\s*(-?)\.(?=\d+\s*$)/, '$10.'); // .5
  const encoded = value(VALUE_TAG);
  try { return typeof encoded === 'string' ? decodeURIComponent(encoded) : undefined; } catch { return encoded; }
}

/** The fields the export made of variables, taken out of the rows: name → { type, variable }, and the declarations. */
function takeVariables(rows, issues) {
  const variables = new Map();
  const extension = [];
  const found = [];
  const warn = (row, message) => found.push({ severity: 'warning', nodeId: row.variable, message: `"${row.variable}": ${message}` });
  const kept = rows.filter((row) => {
    const tags = scanTags(row.annotation);
    const tag = tags.find((t) => Object.values(VARIABLE_TAG).includes(t.name) && t.value);
    if (!tag) return true;
    const { type } = buildItem(row);
    const declared = tag.name === VARIABLE_TAG.declared;
    variables.set(row.variable, { type, variable: tag.value });
    const label = row.fieldLabel && row.fieldLabel !== tag.value ? row.fieldLabel : '';
    const lost = [['label', !declared && label], ['section header', row.sectionHeader.trim()], ['branching logic', row.branchingLogic.trim()], ['field note', row.fieldNote.trim()], ['required flag', isYes(row.required)],
      ['choices or formula', row.choices.trim()], ['calculation', calcTag(row.annotation)], ['default', !declared && tags.some((t) => t.name === 'DEFAULT')]].filter(([, there]) => there).map(([name]) => name);
    if (lost.length) warn(row, `the field stands for the variable "${tag.value}", which is not a question here, so this is not kept: ${lost.join(', ')}.`);
    if (!declared) return false;
    const value = valueOf(tags, type);
    const read = value === undefined ? null : value === '' && type === 'string' ? "''" : inputExpression(type, type === 'boolean', value);
    if (value && !read) warn(row, `"${value}" cannot be read as the value of the variable "${tag.value}", so it has none.`);
    extension.push({ url: FHIR.variable, valueExpression: { ...(label ? { description: label } : {}), name: tag.value, language: 'text/fhirpath', expression: read ?? '{}' } });
    return false;
  });
  if (!kept.length && rows.length) return { rows, variables: new Map(), extension: [] };
  issues.push(...found);
  return { rows: kept, variables, extension };
}

/**
 * Convert parsed REDCap Data Dictionary rows to a FHIR R4 Questionnaire.
 *
 * @param {Array<object>} rows         Output of parseCSV().
 * @param {{ title?: string, status?: string, issues?: Array }} [opts]  what could not be applied is added to issues
 * @returns {object}  FHIR Questionnaire JSON.
 */
export function toFHIR(allRows, opts = {}) {
  const issues = opts.issues ?? [];
  const rows = allRows.map((row) => ({ ...row }));
  const originals = take(rows);
  const here = new Set(rows.map((row) => row.variable));
  const shared = (o) => o.rows.filter((row) => here.has(row.variable)).length;
  const [stored, ...more] = (originals ?? []).filter(Boolean).sort((a, b) => shared(b) - shared(a));
  if (originals && !stored) issues.push({ severity: 'warning', nodeId: '', message: 'The original questionnaire stored in the file is damaged, or was deleted with the field that held it: the file is converted as it is, and what REDCap cannot hold is not there.' });
  if (stored && originals.includes(null)) issues.push({ severity: 'warning', nodeId: '', message: 'Several dictionaries were joined in this file, and the original questionnaire of one of them is damaged, or was deleted with the field that held it: its fields are read as REDCap says them.' });
  if (more.length) issues.push({ severity: 'warning', nodeId: '', message: `Several dictionaries were joined in this file, each with its original questionnaire. The one with the most fields here ("${stored.questionnaire.title ?? ''}") is used; the fields of the others are read as REDCap says them.` });
  if (stored) {
    const found = [];
    try { const merged = withOriginal(rows, stored, found); issues.push(...found); return merged; } catch (error) {
      console.error('REDCap import: the stored original could not be used', error);
      issues.push({ severity: 'warning', nodeId: '', message: 'The original questionnaire stored in the file could not be compared with it: the file is converted as it is, and what REDCap cannot hold is not there.' });
    }
  }
  return convert(rows, { ...opts, issues }).questionnaire;
}

/**
 * The rows without a stored original as a questionnaire: { questionnaire, checks: the warning fields of each question, typeOf }.
 * settled: fields whose logic is known without reading it; was(name): the row as it was exported; flat: conditions stay on the fields, and the rules of warnings are left to the caller; restore(item, row): what is known of its answer options; answersOf(row): and of the type of its answers.
 */
export function convert(allRows, { title = 'REDCap Import', status = 'draft', issues: all = [], settled = new Set(), was, flat = false, apart = new Set(), restore, answersOf } = {}) {
  const issues = [];
  const own = allRows.map((row) => ({ ...row }));
  const { rows: fields, variables, extension } = takeVariables(own, issues);
  const first = new Map(fields.map((row) => [row.variable, buildItem(row)]));
  const answers = new Map(fields.map((row) => [row.variable, answersOf?.(row)]));
  const readFrom = (items) => ({ get: (name) => (answers.get(name) ? { ...items.get(name), ...answers.get(name) } : items.get(name)) });
  const readable = (logic) => !!conditionToFhirPath(logic, (name) => variables.get(name) ?? readAs(readFrom(first).get(name)));
  const { rows, joined, ...aliases } = takeCompanions(fields, { was, apart, readable, issues });
  const again = new Set(); // companions that logic names in a way that cannot be said of their question
  const unread = (name, text) => {
    if (settled.has(name)) return;
    for (const alias of [...aliases.otherOf.keys(), ...aliases.unitOf.keys()]) if (text.includes(`[${alias}]`)) again.add(alias);
    for (const [alias, { name: main, other }] of aliases.otherOf) if (asksFor(text, main, other)) again.add(alias);
  };

  // Group rows by form, preserving form order
  const formOrder = [];
  const formMap   = new Map(); // formName → { rows: Row[], sections: Map<header, Row[]> }

  for (const row of rows) {
    const formName = row.form || 'Unknown Form';
    if (!formMap.has(formName)) {
      formMap.set(formName, { rows: [], sections: new Map() });
      formOrder.push(formName);
    }
    formMap.get(formName).rows.push(row);
  }

  // Build FHIR item tree
  const rootItems = [];
  const usedIds = new Set(rows.map((r) => r.variable)); // a form or section id never takes a variable's linkId
  const byId = new Map(); // variable → item: conditions and formulas follow the type of what they read

  for (const formName of formOrder) {
    const { rows: formRows } = formMap.get(formName);

    // Build section sub-groups within the form
    // A header sits on the first field of its section; the section runs until the next header
    const NO_SECTION = '\x00';
    const sections = []; // { header, rows } in file order
    for (const row of formRows) {
      const own = row.sectionHeader.trim();
      const last = sections[sections.length - 1];
      if (!last || (own && own !== last.header)) sections.push({ header: own || NO_SECTION, rows: [] });
      sections[sections.length - 1].rows.push(row);
    }

    const formChildren = [];
    for (const { header, rows: sectionRows } of sections) {
      const items = sectionRows.map((row) => { const item = itemOf(row, joined.get(row.variable)); restore?.(item, row); byId.set(row.variable, item); return item; });

      if (header === NO_SECTION) {
        formChildren.push(...items);
      } else {
        // Section header → nested group
        const sectionGroup = {
          linkId: uniqueId(groupIdFor(formRows[0].form, header), usedIds), // the same header can come back later in the form
          text:   header,
          type:   'group',
          item:   items,
          extension: [ext(RC + 'section-header', 'String', header)],
        };
        formChildren.push(sectionGroup);
      }
    }

    // Wrap in form group
    const formGroup = {
      linkId: uniqueId(groupIdFor(formName), usedIds),
      text:   formName,
      type:   'group',
      item:   formChildren,
      extension: [ext(RC + 'form-name', 'String', formName)],
    };
    rootItems.push(formGroup);
  }

  const asRead = readFrom(byId);
  const parts = new Map(); // the fields beside a question, as parts of its answer
  for (const [alias, { name, units }] of aliases.unitOf) parts.set(alias, unitType(name, units.length));
  const others = new Map();
  for (const [alias, { name, other }] of aliases.otherOf) { const type = otherType(name, byId.get(name).answerOption); if (type) { parts.set(alias, type); others.set(name, { otherField: alias, otherCode: other }); } }
  const typeOf = (name) => { const type = variables.get(name) ?? parts.get(name) ?? readAs(asRead.get(name)); return others.has(name) ? { ...type, ...others.get(name) } : type; };
  applyLogic(rows, byId, issues, { typeOf, asRead, aliases, unread });
  if (!flat) for (const [name, { checks }] of joined) for (const row of checks) {
    const broken = conditionToFhirPath(row.branchingLogic, typeOf);
    if (broken) (byId.get(name).extension ??= []).push(ruleOf(row, broken)); else unread(row.variable, row.branchingLogic);
  }
  if (again.size) return convert(allRows, { title, status, issues: all, settled, was, flat, restore, answersOf, apart: new Set([...apart, ...again]) });
  if (!flat) liftShared(rootItems);
  all.push(...issues);
  const questionnaire = { resourceType: 'Questionnaire', title, status, extension: [...extension, ext(RC + 'title', 'String', title)], item: rootItems };
  return { questionnaire, checks: new Map([...joined].map(([name, { checks }]) => [name, checks])), typeOf };
}
