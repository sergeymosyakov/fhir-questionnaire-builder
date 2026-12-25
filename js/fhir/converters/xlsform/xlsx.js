// ── Minimal .xlsx reader/writer — sheets of text cells and custom document properties ──
import { readZip, writeZip, bytesToText } from '../../../core/archive.js';

const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const SS_NS  = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

const parseXml = (text, what) => {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error(`${what} is not valid XML`);
  return doc;
};
const els = (root, name) => [...root.getElementsByTagNameNS('*', name)];

const MAX_ROW = 1048576; // the .xlsx limits: a file claiming more is not a real sheet
const MAX_COL = 16384;
const MAX_CELLS = 8_000_000; // rows × width over the whole workbook: a few crafted rows at row 1048576 or column XFD must not become millions of cells

// "AB12" → 27 (zero-based column)
function colIndex(ref) {
  let n = 0;
  for (const ch of ref.replace(/[^A-Z]/gi, '').toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

// Excel writes a character XML cannot hold, a carriage return among them, as _x000D_
const decodeEscapes = (s) => s.replace(/_x([0-9A-Fa-f]{4})_/g, (m, hex) => String.fromCharCode(parseInt(hex, 16)));
const unescapeCell = (s) => decodeEscapes(s).replace(/\r\n?/g, '\n');

// text of <t> children, skipping phonetic runs
function richText(node) {
  let out = '';
  for (const child of node.children) {
    if (child.localName === 't') out += child.textContent;
    else if (child.localName === 'r') out += richText(child);
  }
  return out;
}

/** .xlsx bytes → [{ name, rows: string[][] }] in workbook order. */
/** .xlsx bytes → [{ name, rows: string[][] }] in workbook order; with `wanted` (lower-case names) other sheets are not read. */
export function readWorkbook(bytes, wanted) {
  let files;
  try { files = readZip(bytes); } catch (e) { throw new Error('This is not an .xlsx file' + (e.message === 'Archive is too large' ? ' (too large)' : ''), { cause: e }); }
  const text = (path) => { const f = files.get(path); return f ? bytesToText(f) : null; };

  const wbXml = text('xl/workbook.xml');
  if (!wbXml) throw new Error('This is not an .xlsx workbook (xl/workbook.xml is missing)');
  const rels = new Map();
  const relsXml = text('xl/_rels/workbook.xml.rels');
  if (relsXml) for (const r of els(parseXml(relsXml, 'Workbook relationships'), 'Relationship')) rels.set(r.getAttribute('Id'), r.getAttribute('Target'));

  const shared = [];
  const ssXml = text('xl/sharedStrings.xml');
  if (ssXml) for (const si of els(parseXml(ssXml, 'Shared strings'), 'si')) shared.push(richText(si));

  let spent = 0;
  const all = els(parseXml(wbXml, 'Workbook'), 'sheet');
  const isWanted = (s) => !wanted || wanted.includes(String(s.getAttribute('name')).trim().toLowerCase());
  const sheets = all.filter(isWanted).map((s) => {
    const target = rels.get(s.getAttributeNS(REL_NS, 'id') || s.getAttribute('r:id')) || '';
    const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target;
    const sheetXml = text(path);
    const rows = [];
    let maxAt = 0, maxWidth = 1;
    if (sheetXml) {
      for (const row of els(parseXml(sheetXml, `Sheet "${s.getAttribute('name')}"`), 'row')) {
        const cells = [];
        let next = 0;
        for (const c of els(row, 'c')) {
          const type = c.getAttribute('t');
          const v = els(c, 'v')[0]?.textContent ?? '';
          let value = v;
          if (type === 's') value = shared[Number(v)] ?? '';
          else if (type === 'inlineStr') { const is = els(c, 'is')[0]; value = is ? richText(is) : ''; }
          else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
          else if (type === 'e') value = '';
          else if (type !== 'str' && /[.e]/i.test(v) && Number.isFinite(Number(v))) value = String(Number(v)); // Excel writes 0.001 as 1E-3 and 1.1 as 1.1000000000000001
          if (type === 's' || type === 'str' || type === 'inlineStr') value = unescapeCell(value);
          const ref = c.getAttribute('r');
          const col = ref ? colIndex(ref) : next;
          if (!(col >= 0 && col < MAX_COL)) throw new Error(`Sheet "${s.getAttribute('name')}" is too large`);
          if (value !== '') cells[col] = value; // a styled empty cell says nothing
          next = col + 1;
        }
        if (!cells.length) continue; // a styled empty row (Excel writes them up to row 1048576) says nothing
        const at = row.getAttribute('r') ? Number(row.getAttribute('r')) - 1 : rows.length;
        if (!(at >= 0 && at < MAX_ROW)) throw new Error(`Sheet "${s.getAttribute('name')}" is too large`);
        maxAt = Math.max(maxAt, at); maxWidth = Math.max(maxWidth, cells.length);
        if (spent + (maxAt + 1) * maxWidth > MAX_CELLS) throw new Error(`Sheet "${s.getAttribute('name')}" is too large`); // before the row is built
        rows[at] = Array.from(cells, (x) => x ?? '');
      }
    }
    spent += (maxAt + 1) * maxWidth;
    if (spent > MAX_CELLS) throw new Error(`Sheet "${s.getAttribute('name')}" is too large`);
    return { name: s.getAttribute('name'), rows: Array.from(rows, (r) => r || []) };
  });
  sheets.skipped = all.filter((s) => !isWanted(s)).map((s) => s.getAttribute('name')); // named, not read
  return sheets;
}

const esc = (s) => String(s).replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  .replace(/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu, (c) => (c === '\t' || c === '\n' || c === '\r' ? c : '')); // XML 1.0 has no room for other control characters or lone surrogates

function colName(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const CUSTOM = 'docProps/custom.xml';
const PROPS_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/custom-properties';
const VT_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes';
const MAX_PROPERTIES = 10000;

/** .xlsx bytes → [[name, text]] of the custom document properties; a damaged part says nothing. */
export function readProperties(bytes) {
  const file = readZip(bytes).get(CUSTOM);
  if (!file) return [];
  let doc;
  try { doc = parseXml(bytesToText(file), 'Document properties'); } catch { return []; }
  return els(doc, 'property').slice(0, MAX_PROPERTIES).map((p) => {
    const value = p.firstElementChild;
    const text = value?.textContent ?? '';
    return [p.getAttribute('name') || '', decodeEscapes(value?.localName === 'bool' ? String(text === 'true' || text === '1') : text)];
  });
}

const propertiesXml = (properties) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="${PROPS_NS}" xmlns:vt="${VT_NS}">` +
  properties.map(([name, text], i) => `<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="${i + 2}" name="${esc(name)}"><vt:lpwstr>${esc(text)}</vt:lpwstr></property>`).join('') + '</Properties>';

/** [{ name, rows: string[][], hidden? }], [[name, text]] → .xlsx bytes (every cell is inline text). */
export function writeWorkbook(sheets, properties = []) {
  const sheetXml = (rows) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${SS_NS}"><sheetData>` +
    rows.map((cells, r) => `<row r="${r + 1}">` + cells.map((v, c) => (v === '' || v == null) ? '' :
      `<c r="${colName(c)}${r + 1}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`).join('') + '</row>').join('') +
    '</sheetData></worksheet>';

  const files = {
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>',
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${SS_NS}" xmlns:r="${REL_NS}"><sheets>` +
      sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') + '</Relationships>',
  };
  sheets.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(s.rows); });
  if (properties.length) {
    files[CUSTOM] = propertiesXml(properties);
    files['[Content_Types].xml'] = files['[Content_Types].xml'].replace('</Types>', `<Override PartName="/${CUSTOM}" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/></Types>`);
    files['_rels/.rels'] = files['_rels/.rels'].replace('</Relationships>', `<Relationship Id="rId2" Type="${REL_NS}/custom-properties" Target="${CUSTOM}"/></Relationships>`);
  }
  return writeZip(files);
}

/** Rows with a header line → objects keyed by lower-cased header; blank rows are dropped. `names` maps each key back to the header as written. */
export function rowsToObjects(rows) {
  const first = rows.findIndex((r) => r.some((c) => String(c ?? '').trim() !== ''));
  if (first < 0) return { header: [], names: {}, rows: [] };
  const head = rows[first].map((h) => String(h ?? '').trim());
  const names = Object.create(null); // a column may be called "constructor"
  const out = [];
  let ignoredCells = 0;
  for (let r = first + 1; r < rows.length; r++) {
    const o = Object.assign(Object.create(null), { __row: r + 1 });
    let any = false;
    head.forEach((h, c) => {
      if (!h) { if (String(rows[r][c] ?? '').trim() !== '') ignoredCells++; return; }
      const key = h.toLowerCase();
      names[key] ??= h;
      const v = String(rows[r][c] ?? '').trim();
      if (v !== '') { any = true; if (!o[key]) o[key] = v; } else o[key] ??= ''; // a repeated header: the first filled cell wins
    });
    for (let c = head.length; c < rows[r].length; c++) if (String(rows[r][c] ?? '').trim() !== '') ignoredCells++; // beyond the last header
    if (any) out.push(o);
  }
  return { header: head.filter(Boolean).map((h) => h.toLowerCase()), names, rows: out, ignoredCells };
}
