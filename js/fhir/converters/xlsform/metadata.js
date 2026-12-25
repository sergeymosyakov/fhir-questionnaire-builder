// ── Questionnaire metadata ↔ custom document properties of the workbook (`fhir.<field>`) ──
import { FHIR } from '../../urls/fhir.js';
import { storable } from '../stored-original.js';

const PREFIX = 'fhir.';
const CHUNK = 255; // the longest text Excel keeps in one custom property

const TEXT = ['id', 'url', 'name', 'status', 'date', 'publisher', 'description', 'purpose', 'copyright', 'copyrightLabel', 'approvalDate', 'lastReviewDate', 'language', 'implicitRules', 'versionAlgorithmString'];
const LISTS = ['identifier', 'contact', 'useContext', 'jurisdiction', 'subjectType', 'code', 'derivedFrom'];
const OBJECTS = ['meta', 'effectivePeriod', 'versionAlgorithmCoding', '_title', '_description', '_publisher', '_purpose', '_copyright'];
const TEXT_LISTS = ['subjectType', 'derivedFrom'];
const STATUS = ['draft', 'active', 'retired', 'unknown'];
// R4 has no field for these: the builder writes them as extensions
const EXTENSIONS = [FHIR.artifactCopyrightLabel, FHIR.artifactVersionAlgorithm, FHIR.replaces];
const DAY = String.raw`\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?`;
const DATE = new RegExp(`^${DAY}$`);
const DATE_TIME = new RegExp(String.raw`^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01])(T[\d:.]+(Z|[+-]\d\d:\d\d))?)?)?$`);
const PATTERNS = { id: /^[A-Za-z0-9.-]{1,64}$/, date: DATE_TIME, approvalDate: DATE, lastReviewDate: DATE };
const PLACEHOLDER_ID = 'logic-builder-export'; // what the builder writes when a form has no id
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

function chunksOf(text) {
  const out = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(at + CHUNK, text.length);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--; // a surrogate pair stays in one property
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

/** The questionnaire's metadata as [name, text] pairs. */
export function propertiesOf(q) {
  const values = FIELDS.map((field) => [field, q[field]]);
  values.push(['extension', (q.extension || []).filter((e) => isMetadataExtension(e?.url))]);
  if (q._title) values.push(['title', q.title]); // which title the translations are of
  return values.flatMap(([field, value]) => {
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) return [];
    if (field === 'id' && value === PLACEHOLDER_ID) return [];
    const text = typeof value === 'string' ? cleaned(value) : storable(value);
    return chunksOf(text).map((part, i) => [PREFIX + field + (i ? `~${i + 1}` : ''), part]);
  });
}

// the text of each field: its parts joined in their order. A part that is missing or shorter than a cut one ends
// the value: what follows was left over from before an edit
function joined(properties, issues) {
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
    if (used < list.length) issues.push({ severity: 'warning', nodeId: '', message: `The document property "${PREFIX}${field}" was shortened: its leftover parts (~) are ignored.` });
    return [field, list.slice(0, used).map((p) => p[1]).join('').replace(/\r\n?/g, '\n')];
  }));
}

// undefined: the text is not a value this field can hold
function valueOf(field, text) {
  if (field === 'status') return STATUS.includes(text.trim().toLowerCase()) ? text.trim().toLowerCase() : undefined;
  if (field === 'experimental') return { true: true, false: false }[text.trim().toLowerCase()];
  if (TEXT.includes(field)) return !PATTERNS[field] || PATTERNS[field].test(text) ? text : undefined;
  let value;
  try { value = JSON.parse(text); } catch { return undefined; }
  if (!isSound(value) || !Object.keys(Object(value)).length) return undefined; // FHIR has no empty lists or objects
  if (TEXT_LISTS.includes(field)) return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : undefined;
  if (LISTS.includes(field) && isObjects(value)) return value;
  return OBJECTS.includes(field) && isObject(value) ? value : undefined;
}

/** Puts the metadata found in the workbook's properties onto `q`; what cannot be read is reported in `issues`. */
export function applyProperties(q, properties = [], issues = []) {
  const found = joined(properties, issues);
  for (const [field, text] of found) {
    if (text === '' || field === 'title') continue;
    if (field === '_title' && found.get('title')?.trim() !== q.title) continue; // the title was changed on the sheet
    const bad = () => issues.push({ severity: 'warning', nodeId: '', message: `The document property "${PREFIX}${field}" cannot be read and is left out.` });
    if (field === 'extension') {
      let list;
      try { list = JSON.parse(text); } catch { list = null; }
      if (isObjects(list) && isSound(list)) q.extension = [...(q.extension || []), ...list.filter((e) => isMetadataExtension(e.url))];
      else bad();
      continue;
    }
    const value = FIELDS.includes(field) ? valueOf(field, text) : undefined;
    if (value === undefined) bad(); else q[field] = value;
  }
}
