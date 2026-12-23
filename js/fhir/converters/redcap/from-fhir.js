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

import { enableWhenToBranching, branchingToEnableWhen } from './branching-logic.js';
import { writeAnnotation, isHelp, APPLIED_EXT } from './action-tags.js';
import { transpileCalc, canTranspile } from './calc-transpiler.js';
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';
import { textValidationToFhirType, validationForFhirType } from './validation-types.js';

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
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

/** Serialise one Row dict to a CSV line. */
function rowToLine(r) {
  return HEADERS.map(h => csvCell(r[h] ?? '')).join(',');
}

/** Convert FHIR item type + context to REDCap field type. */
function fhirTypeToRedcap(item) {
  // Check itemControl for dropdown / slider
  const ctrl = getExt(item.extension, ITEM_CTRL);
  const ctrlCode = ctrl?.valueCodeableConcept?.coding?.[0]?.code;
  if (ctrlCode === 'drop-down') return 'dropdown';
  if (ctrlCode === 'slider')    return 'slider';

  // Check calc expression
  if (getExt(item.extension, CALC_EXPR)) return 'calc';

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
  return answerOption.map(o => {
    if (o.valueCoding) {
      const code    = o.valueCoding.code    || '';
      const display = o.valueCoding.display || o.valueCoding.code || '';
      return `${code}, ${display}`;
    }
    if (o.valueString !== undefined) return `${o.valueString}, ${o.valueString}`;
    if (o.valueInteger !== undefined) return `${o.valueInteger}, ${o.valueInteger}`;
    return '';
  }).filter(Boolean).join(' | ');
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

/** Branching logic of an item: the imported text while enableWhen still says it, else what enableWhen says now. */
export function branchingOf(item, checkboxIds) {
  const stored = rcExt(item.extension, 'branching-logic') || '';
  const writable = item.enableWhen?.length && !unwritableCondition(item); // a part left out would change the meaning: nothing is written
  const now = writable ? enableWhenToBranching(item.enableWhen, item.enableBehavior || 'all', checkboxIds) : '';
  if (!stored) return { text: now, replaced: false };
  const was = branchingToEnableWhen(stored);
  if (!was) return { text: now || stored, replaced: !!now }; // never applied: kept until conditions are made in the builder
  if (unwritableCondition(item)) return { text: '', replaced: false };
  // what the stored text said, addressing the options it addressed: a question that changed between radio and checkbox no longer matches
  const boxes = new Set([...stored.matchAll(/\[(\w+)\(\w+\)\]/g)].map((m) => m[1]));
  const unquoted = (t) => t.replace(/(['"])([\w.-]*)\1/g, '$2');
  return { text: unquoted(enableWhenToBranching(was.enableWhen, was.enableBehavior, boxes)) === unquoted(now) ? stored : now, replaced: false };
}

/** Calculation of an item: { text, fhirpath } - the imported formula while unchanged, else the FHIRPath of the builder; null when none. */
export function calcOf(item) {
  const stored = rcExt(item.extension, 'calc-expression');
  const now = getExt(item.extension, CALC_EXPR)?.valueExpression?.expression;
  if (stored !== undefined) {
    // a formula that never became FHIRPath goes with its question only while that is still the number it was imported as
    const unchanged = canTranspile(stored) ? now === transpileCalc(stored) : !now && item.type === 'decimal';
    if (unchanged) return { text: stored, fhirpath: false };
  }
  return now ? { text: now, fhirpath: true } : null;
}

/**
 * Flatten a FHIR item tree into REDCap row dicts.
 *
 * @param {Array}  items       FHIR item array.
 * @param {string} formName    Current form name.
 * @param {string} sectionHdr  Current section header.
 * @param {Array}  out         Accumulator.
 * @param {number} depth       Nesting depth (0 = root call).
 */
function flattenItems(items, formName, sectionHdr, out, depth = 0, checkboxIds = new Set()) {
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
        flattenItems(item.item, rcFormName, '', out, depth + 1, checkboxIds);
      } else if (depth === 1) {
        const newSection = rcSectionHdr || (rcFormName !== formName ? item.text : '');
        flattenItems(item.item, formName, newSection, out, depth + 1, checkboxIds);
      } else {
        // Deep nesting — flatten without creating a new form/section
        const before = out.length;
        flattenItems(item.item, formName, hdr, out, depth + 1, checkboxIds);
        if (out.length > before) hdr = '';
      }
      continue;
    }

    const calc = calcOf(item);
    const sqlQuery = rcExt(item.extension, 'sql-query');

    // ── Field type, choices / formula ──────────────────────────────────────
    let fieldType = fhirTypeToRedcap(item);
    if (calc) fieldType = 'calc';
    else if (sqlQuery !== undefined && item.type === 'choice' && !item.answerOption?.length) fieldType = 'sql';
    const sliderLabels = rcExt(item.extension, 'slider-labels');
    let choices;
    if (calc) choices = calc.text;
    else if (fieldType === 'sql') choices = sqlQuery;
    else if (fieldType === 'slider' && sliderLabels !== undefined) choices = sliderLabels;
    else choices = choicesToRedcap(item.answerOption);

    // ── Branching logic ────────────────────────────────────────────────────
    const branchingLogic = branchingOf(item, checkboxIds).text;

    // ── Text validation ────────────────────────────────────────────────────
    // From the type even with REDCap extensions; text rows only (slider: "show number", calc: unused)
    const textValidation = fieldType === 'text' ? fhirTypeToValidation(item) : '';
    const validationMin  = numExt(item.extension, MIN_VAL);
    const validationMax  = numExt(item.extension, MAX_VAL);

    // ── Other RC fields ────────────────────────────────────────────────────
    const annotation   = writeAnnotation(rcExt(item.extension, 'annotation'), item, !!calc);
    const matrixGroup  = rcExt(item.extension, 'matrix-group')      ?? '';
    const alignment    = rcExt(item.extension, 'alignment')         ?? '';
    const identFlag    = rcExt(item.extension, 'identifier')        ?? false;
    // the help text is the field note; one removed in the builder does not come back from the import
    const help         = item.type === 'display' ? undefined : item.item?.find(isHelp);
    const noteApplied  = (item.extension?.find((e) => e?.url === APPLIED_EXT)?.valueString || '').split(',').includes('NOTE');
    const fieldNote    = help ? help.text || '' : noteApplied ? '' : rcExt(item.extension, 'field-note') ?? '';
    const qNum         = rcExt(item.extension, 'question-number')   ?? '';
    const matrixRanking = rcExt(item.extension, 'matrix-ranking')   ?? false;

    out.push({
      'Variable / Field Name':    item.linkId,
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
    });
    hdr = '';
    const nested = (item.item || []).filter((c) => c !== help);
    if (nested.length) flattenItems(nested, formName, '', out, depth + 1, checkboxIds);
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
  flattenItems(questJson.item || [], 'my_form', '', rows, 0, checkboxIdsOf(questJson.item));

  const lines = [HEADERS.map(csvCell).join(',')];
  for (const row of rows) lines.push(rowToLine(row));

  return lines.join('\r\n') + '\r\n';
}
