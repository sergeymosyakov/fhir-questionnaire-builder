// ── The original Questionnaire a converted file may carry: what ODM and XLSForm share ──
// Whole while the file says what it said at export; an edited XLSForm is compared with it field by field (merge-original.js).

/** The checkbox of the export dialog (see format-registry.js). */
export const ORIGINAL_OPTION = {
  id:    'embedOriginal',
  label: 'Keep the original questionnaire in the file',
  tip:   'The whole FHIR questionnaire is stored inside the file, so that loading the file here gives it back whole, as long as the file was not edited. Whoever receives the file can read all of it, design notes included.',
};

// JSON leaves these as they are: XML cannot hold U+FFFE/F, a workbook writer drops U+007F–U+009F, Excel reads `_x0041_` as an escape
export const storable = (q) => JSON.stringify(q)
  .replace(/[\u007f-\u009f\uFFFE\uFFFF]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
  .replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '\\u005f');

/** A short hash of what a file says (cyrb53). Not a security check. */
export function fingerprintOfValue(value) {
  const text = JSON.stringify(value);
  let a = 0xdeadbeef; let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16);
}

const isItems = (items) => items === undefined || (Array.isArray(items) && items.every((i) => typeof i?.linkId === 'string' && isItems(i.item)));

export function questionnaireOf(text) {
  try {
    const q = JSON.parse(text);
    return q?.resourceType === 'Questionnaire' && isItems(q.item) ? q : null;
  } catch { return null; }
}

/** `stored` = { json, untouched } | undefined → the original to use, or null when the file is to be converted (with the reason in `issues`).
 *  `merges`: the caller compares an edited file with the original, so only what is lost is reported, by it. */
export function restoreOriginal(stored, issues = [], { merges = false } = {}) {
  if (!stored) return null;
  const note = (severity, message) => issues.push({ severity, nodeId: '', message });
  const original = questionnaireOf(stored.json);
  if (original && stored.untouched) {
    note('info', 'The file was not edited since it was exported: the original questionnaire stored in it is used.');
    return original;
  }
  if (original && merges) note('info', 'The file was edited since it was exported: it is converted, and what the format cannot hold is taken from the original stored in it where nothing was edited.');
  else note('warning', original
    ? 'The file was edited since it was exported, so the original questionnaire stored in it is not used: the file is converted as it is, and what this format cannot hold is not there.'
    : 'The original questionnaire stored in the file is damaged: the file is converted as it is.');
  return null;
}
