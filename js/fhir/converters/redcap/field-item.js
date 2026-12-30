// ── One field of a REDCap Data Dictionary → one FHIR item (without formulas and branching logic, which read other fields) ──
import { applyTags } from './action-tags.js';
import { helpItem } from '../help-item.js';
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';
import { textValidationToFhirType, validationForFhirType, decimalPlacesOf, TEXT_VALIDATION_EXT } from './validation-types.js';

const RC = APP_URL.redcapNs;
const ITEM_CONTROL_URL = FHIR.itemControl;
const MIN_VALUE_URL    = FHIR.minValue;
const MAX_VALUE_URL    = FHIR.maxValue;

/** What formulas and conditions have to know of a question to read its answer: a quantity counts as its number, an open choice as its code. */
export function readAs(q) {
  if (q?.type === 'quantity') return { ...q, type: 'decimal', quantity: true };
  if (q?.type === 'open-choice' || q?.type === 'choice') return { ...q, type: q.plain ?? plainType(q) ?? 'choice', ...(q.repeats && plainType({ ...q, repeats: false }) ? { picks: plainKeyOf(q.answerOption[0]) } : {}) };
  return q?.type === 'url' ? { ...q, uri: true } : q;
}

const PLAIN_TYPES = { valueString: 'string', valueInteger: 'integer', valueDate: 'date', valueTime: 'time', valueReference: 'reference' };
export const plainKeyOf = (option) => Object.keys(PLAIN_TYPES).find((k) => option?.[k] !== undefined);
/** The type of the answers of a choice of one plain kind of values; undefined for codings, and for a check box, whose answers REDCap names by code. */
export function plainType({ type, repeats, answerOption }) {
  if ((type !== 'choice' && type !== 'open-choice') || repeats || !answerOption?.length) return undefined;
  const key = plainKeyOf(answerOption[0]);
  return key && answerOption.every((o) => plainKeyOf(o) === key) ? PLAIN_TYPES[key] : undefined;
}

/** A minimum or maximum as FHIR has it, null when it is not one: REDCap writes "2020-01-01 10:00", a spreadsheet makes "9:00" of "09:00". */
export function limitOf(text, type) {
  if (type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
  if (type === 'dateTime' || type === 'time') {
    const m = (type === 'time' ? /^()(\d{1,2}:\d{2})(:\d{2})?$/ : /^(\d{4}-\d{2}-\d{2}[ T])(\d{1,2}:\d{2})(:\d{2})?$/).exec(text);
    return m && `${m[1].replace(' ', 'T')}${m[2].padStart(5, '0')}${m[3] ?? ':00'}`;
  }
  return Number.isNaN(Number(text)) ? null : Number(text);
}

/** Is a yes/no cell of the dictionary a yes? REDCap writes `y`; other programs write what they like. */
export const isYes = (cell) => !!cell.trim() && !/^(0|n|no|false)$/i.test(cell.trim());

/** Build an extension object. */
export function ext(url, type, value) {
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
export function buildItem(row) {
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
    const value = limitOf(text, fhirType);
    if (value !== null) extensions.push(ext(url, { date: 'Date', dateTime: 'DateTime', time: 'Time', integer: 'Integer' }[fhirType] ?? 'Decimal', value));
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
  if (isYes(row.identifier)) {
    extensions.push(ext(RC + 'identifier', 'Boolean', true));
  }
  if (row.fieldNote.trim()) {
    extensions.push(ext(RC + 'field-note', 'String', row.fieldNote));
  }
  if (row.questionNumber.trim()) {
    extensions.push(ext(RC + 'question-number', 'String', row.questionNumber));
  }
  if (row.matrixRanking.trim()) {
    extensions.push(ext(RC + 'matrix-ranking', 'Boolean', isYes(row.matrixRanking)));
  }

  // ── Build item object ────────────────────────────────────────────────────
  const item = {
    linkId: row.variable,
    text:   row.fieldLabel || row.variable,
    type:   fhirType,
  };

  if (isYes(row.required)) item.required = true;
  if (repeats) item.repeats = true;
  if (answerOption && answerOption.length > 0) item.answerOption = answerOption;
  // ── action tags and the field note ───────────────────────────────────────
  const applied = applyTags(item, row.annotation, extensions);
  if (row.fieldNote.trim() && fhirType !== 'display') { // the note is the help text of the question
    item.item = [helpItem(`${row.variable}-help`, row.fieldNote)];
    applied.push('NOTE');
  }
  const places = row.fieldType === 'text' && decimalPlacesOf(row.textValidation);
  if (places) { extensions.push(ext(FHIR.maxDecimalPlaces, 'Integer', places)); applied.push('PLACES'); }
  if (applied.length) extensions.push(ext(RC + 'applied', 'String', applied.join(',')));
  if (extensions.length > 0) item.extension = extensions;

  return item;
}
