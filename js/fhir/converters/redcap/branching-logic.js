// ── REDCap Branching Logic ↔ FHIR enableWhen ─────────────────────────────────
//
// REDCap branching logic syntax (subset we handle):
//   [variable] = '1'           →  =  (string/code)
//   [variable] <> '1'          →  !=
//   [variable] != '1'          →  !=  (alternative syntax)
//   [variable] > 2             →  >   (numeric)
//   [variable] >= 2            →  >=
//   [variable] < 2             →  <
//   [variable] <= 2            →  <=
//   expr AND expr              →  all (enableBehavior='all')
//   expr OR  expr              →  any (enableBehavior='any')
//   [variable] <> ''           →  exists true  ([variable] = '' → exists false)
//   [checkbox(3)] = '1'        →  = answerCoding 3 on the checkbox (choice, repeats) item
//   (expr)                     →  grouping — only one nesting level
//
// Mixed AND/OR at the same level returns null (too complex → store as extension).
//
// FHIR enableWhen → REDCap branching is the reverse mapping.

// ── Helpers ───────────────────────────────────────────────────────────────────

const OP_MAP = {
  '=':  '=',      '!=': '!=',        '<>': '!=',
  '>':  '>',      '>=': '>=',
  '<':  '<',      '<=': '<=',
};

// Reverse: FHIR operator → REDCap operator
const FHIR_OP_TO_REDCAP = {
  '=':  '=',
  '!=': '<>',
  'equal': '=',
  'not-equal': '<>',
  '>':  '>',  '>=': '>=', '<': '<', '<=': '<=',
};

/**
 * Parse a single comparison clause: [variable] op 'value' or [variable] op number.
 * Returns null if the clause doesn't match the expected pattern.
 *
 * @param {string} clause
 * @returns {{ question: string, operator: string, value: string|number }|null}
 */
function parseClause(clause) {
  clause = clause.trim();
  // Match [variable] followed by operator then value
  const m = clause.match(/^\[([^\]]+)\]\s*(<=|>=|<>|!=|[=<>])\s*(.+)$/);
  if (!m) return null;

  const [, variable, rawOp, rawVal] = m;
  const operator = OP_MAP[rawOp];
  if (!operator) return null;

  let value;
  // Unquote string values
  const quotedStr = rawVal.match(/^['"](.*)['"]$/);
  if (quotedStr) {
    value = quotedStr[1];
  } else {
    // Numeric
    const num = Number(rawVal.trim());
    value = isNaN(num) ? rawVal.trim() : num;
  }

  // [field(3)] addresses one checkbox option: only "ticked" has an enableWhen equivalent
  const box = variable.match(/^(\w+)\((\w+)\)$/);
  if (box) {
    const ticked = (operator === '=' && String(value) === '1') || (operator === '!=' && String(value) === '0');
    return ticked ? { question: box[1], operator: '=', value: box[2], isString: true } : null;
  }

  return { question: variable, operator, value };
}

/**
 * Split expression by a top-level logical operator (AND or OR),
 * respecting parentheses.
 *
 * @param {string} expr
 * @param {string} op  'AND' or 'OR'
 * @returns {string[]|null}  null if op not found at top level
 */
function splitByOp(expr, op) {
  const parts = [];
  const pat = new RegExp(`^${op}\\b`, 'i');
  let last = 0, depth = 0, quote = null;
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (quote) { if (c === quote) quote = null; continue; }
    if (c === "'" || c === '"') quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (depth === 0 && !/\w/.test(expr[i - 1] ?? ' ') && pat.test(expr.slice(i))) {
      parts.push(expr.slice(last, i).trim());
      last = i + op.length;
      i = last - 1;
    }
  }
  if (parts.length === 0) return null;
  parts.push(expr.slice(last).trim());
  return parts;
}

// "(a AND b)" -> "a AND b" when the first "(" closes at the very end (quotes ignored)
function stripOuterParens(expr) {
  for (;;) {
    if (!expr.startsWith('(') || !expr.endsWith(')')) return expr;
    let depth = 0, quote = null;
    for (let i = 0; i < expr.length; i++) {
      const c = expr[i];
      if (quote) { if (c === quote) quote = null; continue; }
      if (c === "'" || c === '"') quote = c;
      else if (c === '(') depth++;
      else if (c === ')' && --depth === 0 && i < expr.length - 1) return expr;
    }
    expr = expr.slice(1, -1).trim();
  }
}

/**
 * Convert a REDCap branching logic expression to FHIR enableWhen array.
 *
 * @param {string} expr  REDCap branching logic string.
 * @returns {{ enableWhen: Array, enableBehavior: 'all'|'any' }|null}
 *          null if expression is too complex to represent in FHIR enableWhen.
 */
export function branchingToEnableWhen(expr) {
  if (!expr || !expr.trim()) return null;

  expr = stripOuterParens(expr.trim());

  // Detect logical operator at top level
  const andParts = splitByOp(expr, 'AND');
  const orParts  = splitByOp(expr, 'OR');

  let behavior;
  let clauses;

  if (andParts && !orParts) {
    behavior = 'all';
    clauses  = andParts;
  } else if (orParts && !andParts) {
    behavior = 'any';
    clauses  = orParts;
  } else if (!andParts && !orParts) {
    // Single clause
    behavior = 'all';
    clauses  = [expr];
  } else {
    // Mixed AND/OR — too complex
    return null;
  }

  const enableWhen = [];
  for (let clause of clauses) {
    // Strip wrapping parens
    clause = stripOuterParens(clause.trim());
    if (splitByOp(clause, 'AND') || splitByOp(clause, 'OR')) return null; // nested logic

    const parsed = parseClause(clause);
    if (!parsed) return null; // unrecognised syntax

    const ew = { question: parsed.question, operator: parsed.operator };

    if (parsed.value === '' && (parsed.operator === '=' || parsed.operator === '!=')) {
      ew.operator = 'exists';                              // [q] <> '' is "answered", [q] = '' is "not answered"
      ew.answerBoolean = parsed.operator === '!=';
    } else if (typeof parsed.value === 'number' && !parsed.isString) {
      ew.answerDecimal = parsed.value;
    } else {
      ew.answerCoding = { code: String(parsed.value) };
    }

    enableWhen.push(ew);
  }

  return { enableWhen, enableBehavior: behavior };
}

/**
 * Convert FHIR enableWhen array back to REDCap branching logic string.
 *
 * @param {Array}  enableWhen
 * @param {'all'|'any'} enableBehavior
 * @returns {string}
 */
export function enableWhenToBranching(enableWhen, enableBehavior, checkboxIds = new Set()) {
  if (!enableWhen || enableWhen.length === 0) return '';

  const op = enableBehavior === 'any' ? ' OR ' : ' AND ';

  const parts = enableWhen.map(ew => {
    const fhirOp = ew.operator || '=';
    if (fhirOp === 'exists') return `[${ew.question}] ${ew.answerBoolean === false ? '=' : '<>'} ''`;
    if (checkboxIds.has(ew.question) && fhirOp === '=' && ew.answerCoding?.code !== undefined) {
      return `[${ew.question}(${ew.answerCoding.code})] = '1'`;
    }
    const question = `[${ew.question}]`;
    const redcapOp = FHIR_OP_TO_REDCAP[fhirOp] ?? '=';

    let val;
    if (ew.answerDecimal !== undefined)       val = String(ew.answerDecimal);
    else if (ew.answerInteger !== undefined)   val = String(ew.answerInteger);
    else if (ew.answerBoolean !== undefined)   val = ew.answerBoolean ? '1' : '0';
    else if (ew.answerCoding?.code !== undefined) val = `'${ew.answerCoding.code}'`;
    else if (ew.answerString !== undefined)    val = `'${ew.answerString}'`;
    else if ((ew.answerDate ?? ew.answerDateTime ?? ew.answerTime) !== undefined) val = `'${ew.answerDate ?? ew.answerDateTime ?? ew.answerTime}'`;
    else                                       val = "''";

    return `${question} ${redcapOp} ${val}`;
  });

  return parts.length === 1 ? parts[0] : parts.map(p => `(${p})`).join(op);
}
