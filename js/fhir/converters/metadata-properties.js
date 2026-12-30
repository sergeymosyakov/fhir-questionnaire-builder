// ── Questionnaire metadata ↔ named texts (`fhir.<field>`) a converted file keeps: XLSForm document properties, an ODM element ──
import { FHIR } from '../urls/fhir.js';
import { storable } from './stored-original.js';

const PREFIX = 'fhir.';
const CHUNK = 255; // the longest text Excel keeps in one custom property

const TEXT = ['id', 'url', 'name', 'status', 'date', 'publisher', 'description', 'purpose', 'copyright', 'copyrightLabel', 'approvalDate', 'lastReviewDate', 'language', 'implicitRules', 'versionAlgorithmString'];
const LISTS = ['identifier', 'contact', 'useContext', 'jurisdiction', 'subjectType', 'code', 'derivedFrom'];
const OBJECTS = ['meta', 'effectivePeriod', 'versionAlgorithmCoding', '_title', '_version', '_experimental', ...TEXT.map((f) => `_${f}`)]; // `_x`: the extensions of a text
const TEXT_LISTS = ['subjectType', 'derivedFrom'];
const STATUS = ['draft', 'active', 'retired', 'unknown'];
// R4 has no field for these: the builder writes them as extensions
const EXTENSIONS = [FHIR.artifactCopyrightLabel, FHIR.artifactVersionAlgorithm, FHIR.replaces];
const DAY = String.raw`\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?`;
const DATE = new RegExp(`^${DAY}$`);
const DATE_TIME = new RegExp(String.raw`^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01])(T[\d:.]+(Z|[+-]\d\d:\d\d))?)?)?$`);
const PATTERNS = { id: /^[A-Za-z0-9.-]{1,64}$/, date: DATE_TIME, approvalDate: DATE, lastReviewDate: DATE };
export const PLACEHOLDER_ID = 'logic-builder-export'; // what the builder writes when a form has no id
const FIELDS = [...TEXT, 'experimental', ...LISTS, ...OBJECTS];

export const isMetadataExtension = (url) => EXTENSIONS.includes(url);
export const isValidId = (id) => PATTERNS.id.test(id);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isObjects = (v) => Array.isArray(v) && v.every(isObject);
// a hand-edited value must not carry an `extension` the app would fail on
const isSound = (v) => {
  if (Array.isArray(v)) return v.every(isSound);
  if (!isObject(v)) return true;
  return Object.entries(v).every(([key, inner]) => (!/^(modifierE|e)xtension$/.test(key) || isObjects(inner)) && isSound(inner));
};
// line ends of one kind and nothing the file cannot hold, so that a part keeps the length it was cut to
const cleaned = (text) => text.replace(/\r\n?/g, '\n').replace(/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu, (c) => (c === '\t' || c === '\n' ? c : ''));

function chunksOf(text, size) {
  const out = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(at + size, text.length);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--; // a surrogate pair stays in one property
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

/** The questionnaire's metadata as [name, text] pairs; `chunk` is the longest text the file keeps in one, `extra` are text fields and `extensions` extensions it has no other place for. */
export function propertiesOf(q, { chunk = CHUNK, extra = [], extensions = [] } = {}) {
  const values = [...FIELDS, ...extra].map((field) => [field, q[field]]);
  values.push(['extension', (q.extension || []).filter((e) => isMetadataExtension(e?.url) || extensions.includes(e?.url))]);
  if (q._title) values.push(['title', q.title]); // which title the translations are of
  return values.flatMap(([field, value]) => {
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) return [];
    if (field === 'id' && value === PLACEHOLDER_ID) return [];
    const text = typeof value === 'string' ? cleaned(value) : storable(value);
    return chunksOf(text, chunk).map((part, i) => [PREFIX + field + (i ? `~${i + 1}` : ''), part]);
  });
}

// the text of each field: its parts joined in their order. A part that is missing or shorter than a cut one ends
// the value: what follows was left over from before an edit
function joined(properties, issues, what) {
  const parts = new Map();
  for (const [name, text] of properties) {
    if (!name.startsWith(PREFIX)) continue;
    const [field, n = '1'] = name.slice(PREFIX.length).split('~');
    if (!parts.has(field)) parts.set(field, []);
    parts.get(field).push([Number(n), text]);
  }
  return new Map([...parts].map(([field, list]) => {
    list.sort((a, b) => a[0] - b[0]);
    let used = 0;
    while (used < list.length && list[used][0] === used + 1 && (used === 0 || list[used - 1][1].length >= CHUNK - 1)) used++;
    if (used < list.length) issues.push({ severity: 'warning', nodeId: '', message: `The ${what} "${PREFIX}${field}" was shortened: its leftover parts (~) are ignored.` });
    return [field, list.slice(0, used).map((p) => p[1]).join('').replace(/\r\n?/g, '\n')];
  }));
}

// the JSON of a property, or undefined (also when it is nested too deeply to check)
function parsed(text) {
  try { const value = JSON.parse(text); return isSound(value) ? value : undefined; } catch { return undefined; }
}

// undefined: the text is not a value this field can hold
function valueOf(field, text, extra) {
  if (field === 'status') return STATUS.includes(text.trim().toLowerCase()) ? text.trim().toLowerCase() : undefined;
  if (field === 'experimental') return { true: true, false: false }[text.trim().toLowerCase()];
  if (extra.includes(field)) return text;
  if (TEXT.includes(field)) return !PATTERNS[field] || PATTERNS[field].test(text) ? text : undefined;
  const value = parsed(text);
  if (value === undefined || !Object.keys(Object(value)).length) return undefined; // FHIR has no empty lists or objects
  if (TEXT_LISTS.includes(field)) return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : undefined;
  if (LISTS.includes(field) && isObjects(value)) return value;
  return OBJECTS.includes(field) && isObject(value) ? value : undefined;
}

/**
 * Puts the metadata found in a file onto `q`; what cannot be read is reported in `issues`, as `what`.
 * `native` are fields the file has a place of its own for: that place wins, and their translations hold only while it is unchanged.
 */
export function applyProperties(q, properties = [], issues = [], { what = 'document property', native = [], extra = [], extensions = [] } = {}) {
  const found = joined(properties, issues, what);
  for (const [field, text] of found) {
    if (text === '' || field === 'title' || native.includes(field)) continue;
    const of = field.slice(1);
    if ((field === '_title' || (field.startsWith('_') && native.includes(of))) && found.get(of)?.trim() !== cleaned(String(q[of] ?? '')).trim()) continue; // the text was changed in the file
    const bad = () => issues.push({ severity: 'warning', nodeId: '', message: `The ${what} "${PREFIX}${field}" cannot be read and is left out.` });
    if (field === 'extension') {
      const list = parsed(text);
      if (isObjects(list)) q.extension = [...(q.extension || []), ...list.filter((e) => isMetadataExtension(e.url) || extensions.includes(e.url))];
      else bad();
      continue;
    }
    const value = FIELDS.includes(field) || extra.includes(field) ? valueOf(field, text, extra) : undefined;
    if (value === undefined) bad(); else q[field] = value;
  }
}
