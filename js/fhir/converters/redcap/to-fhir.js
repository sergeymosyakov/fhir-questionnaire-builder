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
import { applyTags, calcTag, scanTags, TYPE_TAG, VALUE_TAG, VARIABLE_TAG } from './action-tags.js';
import { formulaOf, conditionToFhirPath, holdsType } from './parse-logic.js';
import { inputExpression } from '../formula/inputs.js';
import { liftShared } from './shared-conditions.js';
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';
import { textValidationToFhirType, validationForFhirType, TEXT_VALIDATION_EXT } from './validation-types.js';

// Extension URLs
const RC = APP_URL.redcapNs;
const ITEM_CONTROL_URL = FHIR.itemControl;
const MIN_VALUE_URL    = FHIR.minValue;
const MAX_VALUE_URL    = FHIR.maxValue;
const CALC_EXPR_URL    = FHIR.calculatedExpression;

// base, base-2, base-3 … so two groups never share a linkId
function uniqueId(base, used) {
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  used.add(id);
  return id;
}

/** Build an extension object. */
function ext(url, type, value) {
  return { url, [`value${type}`]: value };
}

/** Parse REDCap choices string "1, Label A | 2, Label B" → answerOption[]. */
function parseChoices(choices) {
  if (!choices || !choices.trim()) return [];
  return choices.split('|').map(part => {
    const comma = part.indexOf(',');
    if (comma === -1) {
      const itemCode = part.trim();
      return { valueCoding: { code: itemCode, display: itemCode } };
    }
    const code    = part.slice(0, comma).trim();
    const display = part.slice(comma + 1).trim();
    return { valueCoding: { code, display } };
  }).filter(o => o.valueCoding.code !== '');
}

/** Build a FHIR item from a single REDCap row. */
function buildItem(row) {
  const extensions = [];

  // ── Determine FHIR type ──────────────────────────────────────────────────
  let fhirType;
  let repeats = false;
  let answerOption;

  switch (row.fieldType) {
    case 'text':
      fhirType = textValidationToFhirType(row.textValidation);
      break;
    case 'notes':
      fhirType = 'text';
      break;
    case 'radio':
      fhirType = 'choice';
      answerOption = parseChoices(row.choices);
      break;
    case 'checkbox':
      fhirType = 'choice';
      repeats = true;
      answerOption = parseChoices(row.choices);
      break;
    case 'dropdown':
      fhirType = 'choice';
      answerOption = parseChoices(row.choices);
      extensions.push(ext(ITEM_CONTROL_URL, 'CodeableConcept', {
        coding: [{ system: FHIR.itemControlCS, code: 'drop-down' }],
      }));
      break;
    case 'yesno':
    case 'truefalse':
      fhirType = 'boolean';
      break;
    case 'slider':
      fhirType = 'integer';
      extensions.push(ext(ITEM_CONTROL_URL, 'CodeableConcept', {
        coding: [{ system: FHIR.itemControlCS, code: 'slider' }],
      }));
      // Slider labels stored in choices → store as extension for round-trip
      if (row.choices.trim()) {
        extensions.push(ext(RC + 'slider-labels', 'String', row.choices));
      }
      break;
    case 'file':
      fhirType = 'attachment';
      break;
    case 'calc': {
      fhirType = 'decimal';
      // Always store original formula for lossless round-trip
      if (row.choices.trim()) {
        extensions.push(ext(RC + 'calc-expression', 'String', row.choices)); // what it calculates here is added by applyLogic
      }
      break;
    }
    case 'descriptive':
      fhirType = 'display';
      break;
    case 'sql':
      fhirType = 'choice';
      // Can't execute SQL client-side; preserve for round-trip
      if (row.choices.trim()) {
        extensions.push(ext(RC + 'sql-query', 'String', row.choices));
      }
      break;
    default:
      fhirType = 'string';
  }

  // ── Min / Max values ─────────────────────────────────────────────────────
  // A date field's limits are dates ("1900-01-01"), not numbers
  const limit = (raw, url) => {
    const text = (raw || '').trim();
    if (!text) return;
    if (fhirType === 'date' || fhirType === 'dateTime') {
      const m = fhirType === 'date' ? text.match(/^\d{4}-\d{2}-\d{2}$/) : text.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/); // REDCap writes "2020-01-01 10:00"
      if (m) extensions.push(ext(url, fhirType === 'date' ? 'Date' : 'DateTime', fhirType === 'date' ? text : `${m[1]}T${m[2]}`));
      return;
    }
    const num = Number(text);
    if (!isNaN(num)) extensions.push(ext(url, fhirType === 'integer' ? 'Integer' : 'Decimal', num));
  };
  limit(row.textValidationMin, MIN_VALUE_URL);
  limit(row.textValidationMax, MAX_VALUE_URL);

  // ── Round-trip extensions ────────────────────────────────────────────────
  // the validation type is kept when the FHIR type alone cannot give it back (email, phone, date_dmy, number_1dp, ...)
  if (row.fieldType === 'text' && row.textValidation.trim() && validationForFhirType(fhirType) !== row.textValidation.trim().toLowerCase()) {
    extensions.push(ext(TEXT_VALIDATION_EXT, 'String', row.textValidation.trim()));
  }
  if (row.branchingLogic.trim()) {
    extensions.push(ext(RC + 'branching-logic', 'String', row.branchingLogic));
  }
  if (row.annotation.trim()) {
    extensions.push(ext(RC + 'annotation', 'String', row.annotation));
  }
  if (row.matrixGroup.trim()) {
    extensions.push(ext(RC + 'matrix-group', 'String', row.matrixGroup));
  }
  if (row.alignment.trim()) {
    extensions.push(ext(RC + 'alignment', 'Code', row.alignment));
  }
  if (row.identifier.trim() && row.identifier !== '0') {
    extensions.push(ext(RC + 'identifier', 'Boolean', true));
  }
  if (row.fieldNote.trim()) {
    extensions.push(ext(RC + 'field-note', 'String', row.fieldNote));
  }
  if (row.questionNumber.trim()) {
    extensions.push(ext(RC + 'question-number', 'String', row.questionNumber));
  }
  if (row.matrixRanking.trim()) {
    extensions.push(ext(RC + 'matrix-ranking', 'Boolean', row.matrixRanking !== '0'));
  }

  // ── Build item object ────────────────────────────────────────────────────
  const item = {
    linkId: row.variable,
    text:   row.fieldLabel || row.variable,
    type:   fhirType,
  };

  if (row.required === 'y' || row.required === '1') item.required = true;
  if (repeats) item.repeats = true;
  if (answerOption && answerOption.length > 0) item.answerOption = answerOption;
  // ── action tags and the field note ───────────────────────────────────────
  const applied = applyTags(item, row.annotation, extensions);
  if (row.fieldNote.trim() && fhirType !== 'display') { // the note is the help text of the question
    item.item = [{ linkId: `${row.variable}-help`, text: row.fieldNote, type: 'display', extension: [{ url: ITEM_CONTROL_URL, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'help' }] } }] }];
    applied.push('NOTE');
  }
  if (applied.length) extensions.push(ext(RC + 'applied', 'String', applied.join(',')));
  if (extensions.length > 0) item.extension = extensions;

  return item;
}

/** What earlier versions only kept is noted as applied: without it, a formula or condition that is gone was never there. */
function mark(item, what) {
  const noted = item.extension.find((e) => e.url === RC + 'applied');
  if (noted) noted.valueString += `,${what}`; else item.extension.push(ext(RC + 'applied', 'String', what));
}

const TAGGED = new Set(['text', 'notes']); // the fields that @CALCTEXT and @CALCDATE calculate
const expression = (url, text) => ({ url, valueExpression: { language: 'text/fhirpath', expression: text } });

// formulas, and branching logic as enableWhen or as an expression, once every question has its type; what cannot be applied is reported (the text stays for export)
function applyLogic(rows, byId, issues, variables) {
  const typeOf = (name) => variables.get(name) ?? byId.get(name);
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
        mark(item, 'CALC-KEPT');
        warn(row.variable, `"${row.variable}": the formula "${formula}" cannot be converted, so nothing is calculated. It is kept for REDCap export.`);
      }
    }
    if (!row.branchingLogic.trim()) continue;
    const parsed = branchingToEnableWhen(row.branchingLogic);
    const enableWhen = parsed && typeConditions(parsed.enableWhen, byId);
    if (enableWhen) { Object.assign(item, { enableWhen, enableBehavior: parsed.enableBehavior }); continue; }
    const fhirpath = conditionToFhirPath(row.branchingLogic, typeOf);
    if (fhirpath) { (item.extension ??= []).push(expression(FHIR.enableWhenExpression, fhirpath)); mark(item, 'LOGIC'); continue; }
    (item.extension ??= []).push(ext(RC + 'branching-kept', 'Boolean', true)); // never applied: an empty enableWhen does not mean "removed"
    warn(row.variable, `"${row.variable}": the branching logic "${row.branchingLogic}" cannot be converted, so the question is always shown. It is kept for REDCap export.`);
  }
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
    const lost = [['label', !declared && label], ['section header', row.sectionHeader.trim()], ['branching logic', row.branchingLogic.trim()], ['field note', row.fieldNote.trim()], ['required flag', row.required === 'y' || row.required === '1'],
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
  const { rows, variables, extension } = takeVariables(allRows, issues);
  const title  = opts.title  || 'REDCap Import';
  const status = opts.status || 'draft';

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
      const items = sectionRows.map((row) => { const item = buildItem(row); byId.set(row.variable, item); return item; });

      if (header === NO_SECTION) {
        formChildren.push(...items);
      } else {
        // Section header → nested group
        const sectionGroup = {
          linkId: uniqueId(`${formRows[0].form}__section__${header.replace(/\s+/g, '_').toLowerCase()}`, usedIds), // the same header can come back later in the form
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
      linkId: uniqueId(formName.replace(/\s+/g, '_').toLowerCase(), usedIds),
      text:   formName,
      type:   'group',
      item:   formChildren,
      extension: [ext(RC + 'form-name', 'String', formName)],
    };
    rootItems.push(formGroup);
  }

  applyLogic(rows, byId, issues, variables);
  liftShared(rootItems);

  return {
    resourceType: 'Questionnaire',
    title,
    status,
    ...(extension.length ? { extension } : {}),
    item: rootItems,
  };
}
