// ── XLSForm row types ↔ FHIR item types ──
// Shared by the importer, the exporter and the validator.

import { FHIR } from '../../urls/fhir.js';

const TRUE_WORDS  = new Set(['yes', 'true', 'true()', '1', 'y']);
const FALSE_WORDS = new Set(['no', 'false', 'false()', '0', 'n']);
/** XLSForm yes/no cell → true | false | null (null: something else, e.g. an expression). */
export const parseBool = (v) => { const t = String(v ?? '').trim().toLowerCase(); return TRUE_WORDS.has(t) ? true : FALSE_WORDS.has(t) ? false : null; };
export const isTrue = (v) => parseBool(v) === true;
export const TODAY = 'today()';
export const WHOLE_NUMBER = /^\d+$/;
export const MAX_FIXED_REPEAT = 100; // a larger count would render that many entries at once
const occurs = (item, url) => item.extension?.find((e) => e.url === url)?.valueInteger;
/** The number of entries of a repeating group whose minOccurs equals its maxOccurs (1 to MAX_FIXED_REPEAT), else undefined. */
export const fixedRepeatCount = (item) => {
  const min = occurs(item, FHIR.minOccurs);
  return item.type === 'group' && item.repeats && min >= 1 && min <= MAX_FIXED_REPEAT && min === occurs(item, FHIR.maxOccurs) ? min : undefined;
};
/** A `calculate` whose expression builds text (quotes, concat) holds a string, not a number. */
const NUMBER_FN = /^\s*(string-length|number|int|round|abs|ceiling|floor|sqrt|pow|exp|log10?|count|sum|count-selected|min|max|avg|decimal-date-time)\(/;
const TEXT_FN = /^\s*(concat|substr|string|normalize-space)\(/;
// the outermost function decides the type; otherwise any quoted text or concat means text
export const calculatesText = (expr) => { const e = expr || ''; return !NUMBER_FN.test(e) && (TEXT_FN.test(e) || /['"]|\bconcat\(/.test(e)); };

// survey columns the converter maps itself (in export order); the rest are kept verbatim for the round trip
export const COLUMNS = ['type', 'name', 'label', 'hint', 'required', 'required_message', 'relevant', 'calculation', 'constraint', 'constraint_message', 'default', 'appearance', 'choice_filter', 'repeat_count', 'read_only', 'parameters'];
export const KNOWN_COLUMNS = new Set(COLUMNS);
export const MAX_NAME = /^[A-Za-z_][\w.-]*$/; // an XLSForm question name

const SCALAR = { text: 'string', integer: 'integer', int: 'integer', decimal: 'decimal', date: 'date', time: 'time', datetime: 'dateTime', note: 'display', acknowledge: 'boolean', image: 'attachment', audio: 'attachment', video: 'attachment', file: 'attachment', barcode: 'string', range: 'integer', calculate: 'decimal', hidden: 'string' };
const METADATA = new Set(['start', 'end', 'today', 'deviceid', 'subscriberid', 'simserial', 'phonenumber', 'username', 'email', 'audit', 'start-geopoint']);
const UNSUPPORTED = new Set(['geopoint', 'geotrace', 'geoshape', 'osm', 'rank', 'select_one_from_file', 'select_multiple_from_file', 'select_one_external', 'xml-external', 'csv-external', 'trigger']);

/** A linkId as written between the quotes of a FHIRPath string. */
export const quotedId = (id) => String(id).replace(/[\\']/g, '\\$&');

/** A row that closes a group or a repeat: it names nothing. */
export const isEndRow = (row) => classifyType(row.type).kind.startsWith('end-');

/** One survey `type` cell → what the importer should do with the row. */
export function classifyType(raw) {
  const words = String(raw ?? '').trim().replace(/_/g, ' ').replace(/\s+/g, ' ').toLowerCase();
  const compact = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, '_');
  if (/^begin (group|repeat)$/.test(words)) return { kind: words.endsWith('group') ? 'begin-group' : 'begin-repeat' };
  if (/^end (group|repeat)$/.test(words)) return { kind: words.endsWith('group') ? 'end-group' : 'end-repeat' };
  const sel = /^(select[_ ]one|select[_ ]multiple)\s+(\S+)(\s+or_other)?$/i.exec(String(raw ?? '').trim().replace(/\s+/g, ' '));
  if (sel) return { kind: 'item', fhirType: sel[3] ? 'open-choice' : 'choice', repeats: sel[1].toLowerCase().endsWith('multiple'), list: sel[2], orOther: !!sel[3] };
  if (METADATA.has(compact)) return { kind: 'skip' };
  if (UNSUPPORTED.has(compact) || /^select_(one|multiple)/.test(compact)) return { kind: 'unsupported' };
  if (SCALAR[compact]) return { kind: 'item', fhirType: SCALAR[compact], scalar: compact };
  return { kind: 'unsupported' };
}

/** Plain-language names for the XLSForm type of a FHIR item, or null when it has no counterpart. */
export function xlsTypeFor(item) {
  switch (item.type) {
    case 'string': case 'url': case 'reference': case 'quantity': return 'text';
    case 'text': return 'text';
    case 'integer': case 'decimal': case 'date': case 'time': return item.type;
    case 'dateTime': return 'datetime';
    case 'boolean': return 'select_one yes_no';
    case 'attachment': return 'file';
    case 'display': return 'note';
    default: return null;
  }
}
