// ── The original questionnaire in a dictionary: packed into the annotation of its first field, with the rows as they were exported ──
import { readZip, writeZip, bytesToText } from '../../../core/archive.js';
import { questionnaireOf } from '../stored-original.js';
import { EMPTY_ROW } from './companions.js';

const TAG = '@FHIR-ORIGINAL';
const CELL = 32000; // a spreadsheet cuts a cell at 32,767 characters
const LEAST = 1000; // a cell with less room than this is left alone
const PART = new RegExp(`${TAG}(?:="(\\w+)(?::(\\d+)/(\\d+):([A-Za-z0-9+/=]*))?("|(?=\\s|$))|="?[^\\s"]*"?)?`, 'g'); // id of the original, part, of how many

const toBase64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const isRow = (row) => !!row && typeof row === 'object' && Object.keys(EMPTY_ROW).every((k) => typeof row[k] === 'string');
/** Tells the originals of joined dictionaries apart. */
const idOf = (text) => { let h = 0; for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) >>> 0; return h.toString(36); };

/** Writes { questionnaire, rows, names, checks } into the annotations of `rows`; false when there is no room for it. */
export function store(rows, stored) {
  const text = toBase64(writeZip({ q: JSON.stringify(stored) }));
  const parts = [];
  let at = 0;
  for (const row of rows) {
    const room = CELL - row.annotation.length - 60;
    if (at >= text.length || room < LEAST) continue;
    parts.push([row, text.slice(at, at + room)]);
    at += room;
  }
  if (at < text.length) return false;
  const id = idOf(text);
  const add = (row, tag) => { row.annotation = [row.annotation, tag].filter(Boolean).join(' '); };
  parts.forEach(([row, part], i) => add(row, `${TAG}="${id}:${i + 1}/${parts.length}:${part}"`));
  if (!parts.some(([row]) => row === rows.at(-1))) add(rows.at(-1), `${TAG}="${id}"`); // says that there was one when the first field is deleted
  return true;
}

function unpack({ count, parts }) {
  try {
    const text = Array.from({ length: count }, (_, i) => parts.get(i + 1)).join('');
    const stored = JSON.parse(bytesToText(readZip(Uint8Array.from(atob(text), (c) => c.charCodeAt(0))).get('q')));
    const questionnaire = questionnaireOf(JSON.stringify(stored.questionnaire));
    return questionnaire && Array.isArray(stored.rows) && stored.rows.every(isRow) ? { questionnaire, rows: stored.rows, names: new Map(Object.entries(stored.names ?? {})), checks: new Map(Object.entries(stored.checks ?? {})) } : null;
  } catch { return null; }
}

/** Takes the originals out of the rows: undefined when there was none, else a list, with null for one that is damaged or not complete. */
export function take(rows) {
  const found = new Map(); // id → { count, parts }: a copied field brings its part along
  let marked = false;
  for (const row of rows) {
    if (!row.annotation.includes(TAG)) continue;
    marked = true;
    let [text, from] = ['', 0];
    for (const m of row.annotation.matchAll(PART)) {
      text = text.trimEnd() + row.annotation.slice(from, m.index);
      from = m.index + m[0].length;
      const [, id, n, of, part, end] = m;
      if (!id) continue;
      if (!found.has(id)) found.set(id, { parts: new Map() });
      if (!n || !end || Number(of) > rows.length) continue; // the mark, a part that was cut, or nothing that store() writes
      found.get(id).count = Number(of);
      found.get(id).parts.set(Number(n), part);
    }
    row.annotation = (text.trimEnd() + row.annotation.slice(from)).trim();
  }
  return marked ? [...found.values()].map(unpack) : undefined;
}
