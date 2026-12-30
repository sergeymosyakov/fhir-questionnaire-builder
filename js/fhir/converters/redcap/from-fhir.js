// ── FHIR R4 Questionnaire → REDCap Data Dictionary CSV ───────────────────────
//
// fromFHIR(questJson, { embedOriginal }) → CSV text · exportRows(questJson) → its rows and how they stand for the questions
//
// A stored REDCap value (extension[redcap/*]) is written while the item still says what it said; otherwise the FHIR settings are.
// Flat structure: a top-level group is a form, a nested one a section, deeper ones are flattened. What REDCap has no place for
// comes back from the original stored in the file (original.js, edited.js).

import { writeAnnotation, isHelp, appliedOf } from './action-tags.js';
import { calcField, calcOf, asField, branchingOf, choicesToRedcap, contextOf, fhirTypeToRedcap, fhirTypeToValidation, formKey, limitText, rcExt, recoded, renameRefs, withGroupFlags } from './export-context.js';
import { needsGuard, cellKind, parseCSV } from './parse-csv.js';
import { otherRow, unitRow, checkRow, otherCode, openLabelOf } from './companions.js';
import { fixedUnit, isUnwritable, unitsOf, unitChoice, unitLabel, unitNote } from './units.js';
import { store } from './original.js';
import { toFHIR } from './to-fhir.js';
import { stable } from './merge-question.js';
import { PLACEHOLDER_ID } from '../metadata-properties.js';
import { FHIR } from '../../urls/fhir.js';

// CSV columns (standard REDCap order): header → key of a row, as parse-csv.js names it
const COLUMNS = {
  'Variable / Field Name': 'variable',
  'Form Name': 'form',
  'Section Header': 'sectionHeader',
  'Field Type': 'fieldType',
  'Field Label': 'fieldLabel',
  'Choices, Calculations, OR Slider Labels': 'choices',
  'Field Note': 'fieldNote',
  'Text Validation Type OR Show Slider Number': 'textValidation',
  'Text Validation Min': 'textValidationMin',
  'Text Validation Max': 'textValidationMax',
  'Identifier?': 'identifier',
  'Branching Logic (Show field only if...)': 'branchingLogic',
  'Required Field?': 'required',
  'Custom Alignment': 'alignment',
  'Question Number (surveys only)': 'questionNumber',
  'Matrix Group Name': 'matrixGroup',
  'Matrix Ranking?': 'matrixRanking',
  'Field Annotation': 'annotation',
};
const HEADER_LINE = Object.keys(COLUMNS).join(',').replace('Choices, Calculations, OR Slider Labels', '"Choices, Calculations, OR Slider Labels"');

/** Escape a CSV cell — wrap in quotes if it contains comma, quote, or newline. */
function csvCell(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

// what a spreadsheet would run gets a leading ', which the importer takes off again
const inert = (key, value, fieldType) => (needsGuard(cellKind(key, fieldType), value) ? `'${value}` : value);

/** Serialise one row to a CSV line. */
const rowToLine = (r) => Object.values(COLUMNS).map((key) => csvCell(inert(key, r[key] ?? '', r.fieldType))).join(',');
const fileOf = (rows) => [HEADER_LINE, ...rows.map(rowToLine)].join('\r\n') + '\r\n';

const WITH_UNIT = new Set(['quantity', 'integer', 'decimal']);
const TEXTS = new Set(['string', 'text', 'url']);
const isRule = (e) => e?.url === FHIR.constraint && e.extension?.some((x) => x.url === 'severity' && x.valueCode === 'error');
const partOf = (rule, url, key) => rule.extension.find((x) => x.url === url)?.[key];

/** The rules of an item as { ext, label, broken: when it is broken, in REDCap logic }: only those REDCap can say. */
function checksOf(item, row, ctx) {
  const field = `[${row.variable}]`;
  return (item.extension ?? []).filter(Boolean).flatMap((ext) => {
    if (ext.url === FHIR.minLength && ext.valueInteger > 0 && TEXTS.has(item.type) && !item.repeats) return [{ ext, label: `Enter at least ${ext.valueInteger} characters.`, broken: `${field} <> '' and length(${field}) < ${ext.valueInteger}` }];
    if (ext.url === FHIR.maxDecimalPlaces && Number.isInteger(ext.valueInteger) && row.textValidation === 'number') return [{ ext, label: `Enter at most ${ext.valueInteger} decimal places.`, broken: `${field} <> '' and round(${field}, ${ext.valueInteger}) <> ${field}` }];
    if (!isRule(ext)) return [];
    const broken = ctx.condition(partOf(ext, 'expression', 'valueString'), null, false);
    return broken === null ? [] : [{ ext, label: partOf(ext, 'human', 'valueString') || 'This answer breaks a rule.', broken }];
  });
}

/** Flattens a tree of items into rows. above: the groups and questions the items lie in; checks: warning field → the place of its rule among the extensions. */
function flattenItems(items, formName, sectionHdr, out, ctx, checks, depth = 0, above = []) {
  let hdr = sectionHdr; // REDCap puts a section header on the first field of the section only
  let waiting = []; // the rows beside a matrix come after it: its rows have to follow one another
  let matrix = '';
  let run = 0; // of questions that lie in no group: each run is a form
  let grouped = false;
  const flush = () => { out.push(...waiting); waiting = []; };
  for (const item of items || []) {
    if (item.type === 'group') {
      flush();
      // the group's own title wins: the stored names are what it was called at import
      const rcFormName   = item.text || rcExt(item.extension, 'form-name') || item.linkId;
      const rcSectionHdr = rcExt(item.extension, 'section-header') ? item.text || rcExt(item.extension, 'section-header') : '';
      const before = out.length;
      const newSection = depth === 0 ? '' : depth === 1 ? rcSectionHdr || item.text : hdr;
      flattenItems(item.item, depth === 0 ? ctx.formNameOf(item, rcFormName) : formName, newSection, out, ctx, checks, depth + 1, [...above, item]);
      if (out.length === before) continue;
      if (depth > 1) hdr = '';
      grouped = true;
      continue;
    }

    if (depth === 0 && (!run || grouped)) {
      do formName = `my_form${run++ ? `_${run}` : ''}`; while (ctx.formNames.has(formKey(formName)));
      grouped = false;
    }
    const calc = calcOf(item, ctx);
    const sqlQuery = rcExt(item.extension, 'sql-query');

    // ── Field type, choices / formula ──────────────────────────────────────
    let fieldType = fhirTypeToRedcap(item);
    if (calc?.field) fieldType = calc.field;
    else if (sqlQuery !== undefined && item.type === 'choice' && !item.answerOption?.length) fieldType = 'sql';
    const free = !calc?.field && item.type === 'open-choice' && ctx.beside.has(item.linkId) ? { code: otherCode(recoded(item, ctx)), label: openLabelOf(item) } : null;
    const sliderLabels = rcExt(item.extension, 'slider-labels');
    let choices;
    if (calc?.field) choices = calc.text ?? '';
    else if (fieldType === 'sql') choices = sqlQuery;
    else if (fieldType === 'slider' && sliderLabels !== undefined) choices = sliderLabels;
    else choices = [choicesToRedcap(recoded(item, ctx).answerOption), free && `${free.code}, ${free.label.replace(/\|/g, '/')}`].filter(Boolean).join(' | ');

    // the help text is the field note; one removed in the builder does not come back from the import
    const help         = item.type === 'display' ? undefined : item.item?.find(isHelp);
    const noteApplied  = appliedOf(item).has('NOTE');
    const unit         = WITH_UNIT.has(item.type) ? fixedUnit(item) : null;
    const helpText     = help ? help.text || '' : noteApplied ? '' : rcExt(item.extension, 'field-note') ?? '';

    const validation   = fieldType === 'text' ? fhirTypeToValidation(item) : '';
    const row = {
      variable:       ctx.nameOf(item.linkId),
      form:           formName,
      sectionHeader:  hdr,
      fieldType,
      fieldLabel:     item.text || item.linkId,
      choices,
      fieldNote:      unit ? unitNote(unit, helpText) : helpText,
      textValidation: validation, // text rows only (slider: "show number", calc: unused)
      textValidationMin: limitText(item, FHIR.minValue, validation),
      textValidationMax: limitText(item, FHIR.maxValue, validation),
      identifier:     rcExt(item.extension, 'identifier') ? 'y' : '',
      branchingLogic: branchingOf(item, ctx, above).text,
      required:       item.required ? 'y' : '',
      alignment:      rcExt(item.extension, 'alignment') ?? '',
      questionNumber: rcExt(item.extension, 'question-number') ?? '',
      matrixGroup:    rcExt(item.extension, 'matrix-group') ?? '',
      matrixRanking:  rcExt(item.extension, 'matrix-ranking') ? 'y' : '',
      annotation:     writeAnnotation(rcExt(item.extension, 'annotation'), withGroupFlags(asField(recoded(item, ctx)), above), calcField(calc), calc?.tag),
    };
    const piped = ctx.piping ? ['branchingLogic', 'annotation', 'sectionHeader', 'fieldLabel', 'fieldNote', 'choices'] : ['branchingLogic', 'annotation'];
    for (const column of piped) row[column] = renameRefs(row[column] ?? '', ctx.nameOf);

    // ── The fields beside it ───────────────────────────────────────────────
    const name = ctx.beside.get(item.linkId);
    const extra = [];
    if (free) extra.push(otherRow(row, name, free.code, free.label));
    if (item.type === 'quantity' && name) {
      const units = unitsOf(item);
      const start = item.initial?.[0]?.valueQuantity;
      const wanted = start && String(start.code ?? start.unit ?? '');
      const chosen = wanted && units.find((u) => [u.code, u.display].includes(wanted));
      const code = units.length ? chosen && unitChoice(chosen) : isUnwritable(wanted) ? '' : wanted;
      extra.push(unitRow(row, name, units.map((u) => `${unitChoice(u)}, ${unitLabel(u)}`).join(' | '), code));
    }
    for (const check of checksOf(item, row, ctx)) {
      const beside = checkRow(row, ctx.newName(item.linkId, '_check'), check.label, check.broken);
      checks[beside.variable] = item.extension.indexOf(check.ext);
      extra.push(beside);
    }

    if (row.matrixGroup !== matrix) flush();
    matrix = row.matrixGroup;
    out.push(row);
    waiting.push(...extra);
    if (!matrix) flush();
    hdr = '';
    const nested = (item.item || []).filter((c) => c !== help);
    if (nested.length) {
      flush();
      flattenItems(nested, formName, '', out, ctx, checks, Math.max(depth + 1, 2), [...above, item]); // no section starts below a question
    }
  }
  flush();
}

/** The rows of the dictionary, with { ctx, checks }. */
export function exportRows(questJson) {
  const rows = [];
  const checks = {};
  const ctx = contextOf(questJson);
  flattenItems(ctx.items, 'my_form', '', rows, ctx, checks);
  return { rows, ctx, checks };
}

const UNSAID = new Set(['title', 'date']); // the title of an import is the name of its file; the date, a placeholder id and a generated narrative are written by every export
const VERSION = 'builder-target-version';
// the order of extensions and how a single condition is joined say nothing: the builder writes them its own way
const settled = (v) => (Array.isArray(v) ? v.map(settled) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'enableBehavior' || v.enableWhen?.length > 1).map(([k, x]) => [k, k === 'extension' && Array.isArray(x) ? x.map(settled).sort((a, b) => (stable(a) < stable(b) ? -1 : 1)) : settled(x)])) : v);
/** Does the dictionary itself give the questionnaire back? Then no original is needed: a form from REDCap goes back as it came. */
function saysItAll(questJson, rows) {
  const said = (q) => stable(settled(Object.fromEntries(Object.entries(q).filter(([k, v]) => !UNSAID.has(k) && !(k === 'text' && v?.status === 'generated') && !(k === 'id' && v === PLACEHOLDER_ID)).map(([k, v]) => [k, k === 'extension' ? v.filter((e) => !String(e?.url).endsWith(VERSION)) : v]).filter(([, v]) => !(Array.isArray(v) && !v.length)))));
  const title = rcExt(questJson.extension, 'title');
  return title !== undefined && title === questJson.title && said(questJson) === said(toFHIR(rows, { title }));
}

/** The rows as the import reads them, and what has to be stored with them to give the questionnaire back. */
export function storedRows(questJson) {
  const { rows, ctx, checks } = exportRows(questJson);
  const read = parseCSV(fileOf(rows));
  return { rows, ctx, stored: { questionnaire: questJson, rows: read, names: Object.fromEntries([...ctx.names].filter(([id, name]) => id !== name)), checks }, whole: () => saysItAll(questJson, read) };
}

/** Convert a FHIR R4 Questionnaire JSON to a REDCap Data Dictionary CSV string (CRLF line endings, as REDCap writes them). */
export function fromFHIR(questJson, { embedOriginal = false } = {}) {
  if (!embedOriginal) return fileOf(exportRows(questJson).rows);
  const { rows, stored, whole } = storedRows(questJson);
  if (rows.length && !whole()) store(rows, stored);
  return fileOf(rows);
}
