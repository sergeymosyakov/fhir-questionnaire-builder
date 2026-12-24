// ── REDCap Data Dictionary CSV parser ─────────────────────────────────────────
// parseCSV(text) → Row[]
//
// Row shape (all fields are strings; empty string when column absent):
//   variable, form, sectionHeader, fieldType, fieldLabel, choices,
//   fieldNote, textValidation, textValidationMin, textValidationMax,
//   identifier, branchingLogic, required, alignment, questionNumber,
//   matrixGroup, matrixRanking, annotation
//
// Supports quoted fields (RFC 4180, including line breaks inside quotes) and both \r\n / \n line endings.
// The header row is normalised before mapping — extra spaces, case, and
// non-breaking spaces are stripped so minor format variations parse cleanly.

/** Canonical column name → Row property key. */
const COLUMN_MAP = {
  'variable / field name':        'variable',
  'variable/field name':          'variable',
  'form name':                    'form',
  'section header':               'sectionHeader',
  'field type':                   'fieldType',
  'field label':                  'fieldLabel',
  'choices, calculations, or slider labels': 'choices',
  'choices':                      'choices',
  'field note':                   'fieldNote',
  'text validation type or show slider number': 'textValidation',
  'text validation type':         'textValidation',
  'text validation min':          'textValidationMin',
  'text validation max':          'textValidationMax',
  'identifier?':                  'identifier',
  'identifier':                   'identifier',
  'branching logic (show field only if...)': 'branchingLogic',
  'branching logic':              'branchingLogic',
  'required field?':              'required',
  'required':                     'required',
  'custom alignment':             'alignment',
  'question number (surveys only)': 'questionNumber',
  'question number':              'questionNumber',
  'matrix group name':            'matrixGroup',
  'matrix ranking?':              'matrixRanking',
  'matrix ranking':               'matrixRanking',
  'field annotation':             'annotation',
};

// free text: anything starting = + - @, except a number or a "- " / "+ " bullet with no call, pipe or reference in it
function runsAsText(text) {
  if (!/^[=+\-@]/.test(text) || Number.isFinite(Number(text))) return false;
  return !(/^[+-] /.test(text) && !/[|!&=]|[\w.]\(/.test(text) && !REACHES_OUT.test(text));
}
const REACHES_OUT = /(HYPERLINK|WEBSERVICE|IMAGE|IMPORT\w*)\s*\(|\|[^]*!|['\]][A-Za-z0-9_]*![A-Za-z$]/i;
// "-1, No | …" choices (no formula has a comma there) and "@HIDDEN" action tags are what those cells are for
const isData = (text) => /^[+-]?\d+(\.\d+)?\s*,/.test(text) || (/^([+-]?\d+(\.\d+)?\s*\||@[A-Z][A-Z0-9_-]*([\s=(,]|$))/.test(text) && !REACHES_OUT.test(text));
const RUNS = {
  text: runsAsText,
  data: (text) => !isData(text) && runsAsText(text),
  calc: (text) => /^=/.test(text) || (/^[+\-@]/.test(text) && (REACHES_OUT.test(text) || text.includes('|'))), // "-[a]+1" is a REDCap formula
};

/** True when a cell of this kind needs a leading ' to stay text in a spreadsheet (any ' already there counts). */
export const needsGuard = (kind, text) => RUNS[kind](String(text).replace(/^'+/, ''));

/** The kind of a cell: of the column (row key) in a row of this field type. */
export const cellKind = (key, fieldType) => (key === 'annotation' ? 'data' : key === 'choices' ? (fieldType === 'calc' ? 'calc' : 'data') : 'text');

/** Parse a single RFC-4180 CSV line into an array of cell strings. */
function parseLine(line) {
  const cells = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuote) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } // escaped quote
        else inQuote = false;
      } else {
        cur += ch;
      }
    } else {
      if (ch === '"') {
        inQuote = true;
      } else if (ch === ',') {
        cells.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
  }
  cells.push(cur);
  return cells;
}

/** Normalise a header cell string for lookup in COLUMN_MAP. */
function normaliseHeader(h) {
  return h
    .replace(/\u00a0/g, ' ')   // non-breaking space → regular space
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// Records, not physical lines: a quoted cell may contain line breaks (multi-line labels and choices).
// Only a quote at the start of a cell opens a multi-line cell; a stray one (5") never spans lines.
function splitRecords(text) {
  const records = [];
  let cur = '', inQuotes = false, cellStart = true;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      cur += ch;
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; } else inQuotes = false;
      }
    } else if (ch === '\n') {
      records.push(cur); cur = ''; cellStart = true;
    } else {
      cur += ch;
      if (ch === '"' && cellStart) inQuotes = true;
      cellStart = ch === ',';
    }
  }
  records.push(cur);
  return inQuotes ? text.split('\n') : records; // an unterminated quote: fall back to physical lines instead of swallowing the file
}

/**
 * Parse REDCap Data Dictionary CSV text into an array of row objects.
 *
 * @param {string} text  Raw CSV file contents (UTF-8).
 * @returns {Array<object>} Row objects; unknown columns preserved as-is.
 */
const REQUIRED_COLUMNS = ['variable', 'form', 'fieldType', 'fieldLabel'];

export function parseCSV(text) {
  // Normalise line endings
  const lines = splitRecords(text.replace(/\r\n/g, '\n').replace(/\r/g, '\n'));

  // Skip completely blank lines at the top
  let start = 0;
  while (start < lines.length && lines[start].trim() === '') start++;
  if (start >= lines.length) return [];

  const headerCells = parseLine(lines[start]);
  const colIndex = {}; // property key → column index

  headerCells.forEach((h, i) => {
    const key = COLUMN_MAP[normaliseHeader(h)];
    if (key) colIndex[key] = i;
  });

  const rows = [];
  for (let li = start + 1; li < lines.length; li++) {
    const line = lines[li];
    if (line.trim() === '') continue;
    const cells = parseLine(line);

    const row = {
      variable:          '',
      form:              '',
      sectionHeader:     '',
      fieldType:         '',
      fieldLabel:        '',
      choices:           '',
      fieldNote:         '',
      textValidation:    '',
      textValidationMin: '',
      textValidationMax: '',
      identifier:        '',
      branchingLogic:    '',
      required:          '',
      alignment:         '',
      questionNumber:    '',
      matrixGroup:       '',
      matrixRanking:     '',
      annotation:        '',
    };

    for (const [key, idx] of Object.entries(colIndex)) {
      row[key] = (cells[idx] ?? '').trim();
    }

    for (const key of Object.keys(row)) if (row[key].startsWith("'") && needsGuard(cellKind(key, row.fieldType), row[key].slice(1))) row[key] = row[key].slice(1);

    // Skip rows without a variable name (e.g. trailing blank rows)
    if (row.variable) rows.push(row);
  }

  return Object.defineProperty(rows, 'missingColumns', { value: REQUIRED_COLUMNS.filter(k => !(k in colIndex)) });
}
