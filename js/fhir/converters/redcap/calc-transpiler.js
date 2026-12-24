// ── REDCap calc formula → FHIRPath transpiler ─────────────────────────────────
//
// transpileCalc(formula) → FHIRPath string | null
//   Returns null for null/empty input.
//   Unsupported functions (datediff, age, stdev) are preserved as-is
//   and flagged by canTranspile() returning false.
//
// canTranspile(formula) → boolean
//   Returns false when the formula contains constructs we cannot convert.
//
// Supported REDCap → FHIRPath mappings:
//   [variable]     → %resource.repeat(item).where(linkId='variable').answer.first().select(valueDecimal | valueInteger)  (integer and slider fields answer valueInteger; other answers stay empty, never an error)
//   x ^ n          → x.power(n)
//   round(x, n)    → (x).round(n)
//   roundup(x, n)  → ((x * 10^n).ceiling() / 10^n)
//   rounddown(x,n) → ((x * 10^n).floor() / 10^n)
//   sqrt(x)        → (x).sqrt()
//   abs(x)         → (x).abs()
//   floor(x)       → (x).floor()
//   ceiling(x)     → (x).ceiling()
//   ceil(x)        → (x).ceiling()
//   log(x)         → (x).ln()               (natural log)
//   log10(x)       → (x).log(10)
//   exp(x)         → (x).exp()
//   if(c, a, b)    → iif(c, a, b)
//   min(a, b, …)   → nested iif((a) < (b), a, b)
//   max(a, b)      → iif((a) > (b), a, b)
//   mean(a,b,...)  → (a + b + ...) / n
//   sum(a, b, ...) → (a + b + ...)
//   today()        → today()
//   <>             → !=
//
// Not supported (canTranspile returns false):
//   datediff, age, stdev, getdate, now, contains (string)

const FHIRPATH_WORDS = new Set(['repeat', 'where', 'first', 'select', 'iif', 'power', 'round', 'ceiling', 'floor', 'sqrt', 'abs', 'ln', 'log', 'exp', 'today', 'aggregate', 'empty', 'toDecimal', 'and', 'or', 'xor']);
const RC_VAR_RE = /\[([a-z][a-z0-9_]*)\]/gi;
const UNSUPPORTED_RE = /\b(datediff|age-years|age|stdev|getdate)\s*\(/i;

// a choice counts as its code, a yes/no as 1 or 0, as REDCap stores them
const ANSWER_AS_NUMBER = { code: 'valueCoding.code', choice: 'valueCoding.code.toDecimal() | valueInteger', boolean: 'valueBoolean.select(iif($this, 1, 0))' };

/** FHIRPath navigation to a numeric answer on a QR item by linkId. */
export function varRef(name, type) {
  return `%resource.repeat(item).where(linkId='${name}').answer.first().select(${ANSWER_AS_NUMBER[type] ?? 'valueDecimal | valueInteger'})`;
}

/** Return position of the closing ')' matching the '(' at openPos. */
function closeParen(s, openPos) {
  let depth = 0;
  for (let i = openPos; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

/** Split comma-separated function arguments at depth 0. */
function splitArgs(s) {
  const args = [];
  let depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') depth--;
    else if (s[i] === ',' && depth === 0) {
      args.push(s.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = s.slice(start).trim();
  if (last || args.length > 0) args.push(last);
  return args.filter(a => a !== '');
}

/**
 * Extract the rightmost "token" from s:
 *  - If s ends with ')' → walk back to find matching '('
 *  - Otherwise → scan back while [\w.]
 * Returns { left: token, prefix: everything before token }.
 */
function extractLeftToken(s) {
  s = s.trimEnd();
  if (!s) return { left: '', prefix: '' };
  const last = s[s.length - 1];
  if (last === ')') {
    let depth = 0;
    for (let ci = s.length - 1; ci >= 0; ci--) {
      if (s[ci] === ')') depth++;
      else if (s[ci] === '(') { depth--; if (depth === 0) return { left: s.slice(ci), prefix: s.slice(0, ci) }; }
    }
    return { left: s, prefix: '' };
  }
  let ci = s.length - 1;
  while (ci >= 0 && /[\w.]/.test(s[ci])) ci--;
  return { left: s.slice(ci + 1), prefix: s.slice(0, ci + 1) };
}

/**
 * Extract the leftmost "token" from s (after optional whitespace):
 *  - If starts with '(' → find matching ')'
 *  - Otherwise → read while [\w.] (possibly with leading '-')
 * Returns { right: token, rest: remainder }.
 */
function extractRightToken(s, legacy) { // legacy: a call after '^' was not taken whole
  const trimmed = s.trimStart();
  if (!trimmed) return { right: '', rest: '' };
  if (trimmed[0] === '(') {
    let close = closeParen(trimmed, 0);
    for (let call; !legacy && close !== -1 && (call = /^\.\w+\(/.exec(trimmed.slice(close + 1)));) close = closeParen(trimmed, close + call[0].length);
    if (close !== -1) return { right: trimmed.slice(0, close + 1), rest: trimmed.slice(close + 1) };
  }
  let i = 0;
  if (trimmed[i] === '-') i++;
  while (i < trimmed.length && /[\w.]/.test(trimmed[i])) i++;
  while (!legacy && trimmed[i] === '(') { // a function call and what is called on it
    const close = closeParen(trimmed, i);
    if (close === -1) break;
    i = close + 1;
    while (i < trimmed.length && /[\w.]/.test(trimmed[i])) i++;
  }
  return { right: trimmed.slice(0, i), rest: trimmed.slice(i) };
}

// roundup/rounddown(x, n): scale by 10^n, round to an integer, scale back; round(8) first so 4.35 * 100 = 434.99999999999994 floors to 435
function roundToDigits(x, digits, rounder) {
  if (digits === '' || digits === '0') return `(${x}).${rounder}()`;
  const scale = `(10).power(${digits})`;
  return `(((${x}) * ${scale}).round(8).${rounder}() / ${scale})`;
}

// min/max of any number of arguments in linear size; a union drops empty operands, as REDCap ignores blanks
function extreme(args, op) {
  const set = args.map((x) => `(${x})`).join(' | ');
  return `((${set}).aggregate(iif($total.empty() or $this ${op} $total, $this, $total)))`;
}

/** Convert REDCap function name + pre-transpiled args to FHIRPath. */
function transformFn(fn, args) {
  const a = (n) => args[n] ?? '';
  switch (fn) {
    case 'round':     return `(${a(0)}).round(${a(1) !== '' ? a(1) : 0})`;
    case 'roundup':   return roundToDigits(a(0), a(1), 'ceiling');
    case 'rounddown': return roundToDigits(a(0), a(1), 'floor');
    case 'sqrt':      return `(${a(0)}).sqrt()`;
    case 'abs':       return `(${a(0)}).abs()`;
    case 'floor':     return `(${a(0)}).floor()`;
    case 'ceiling':
    case 'ceil':      return `(${a(0)}).ceiling()`;
    case 'log':       return `(${a(0)}).ln()`;
    case 'log10':     return `(${a(0)}).log(10)`;
    case 'exp':       return `(${a(0)}).exp()`;
    case 'if':        return `iif(${a(0)}, ${a(1)}, ${a(2)})`;
    case 'min':       return args.length ? extreme(args, '<') : '0';
    case 'max':       return args.length ? extreme(args, '>') : '0';
    case 'mean': {
      const n = args.length;
      return n === 0 ? '0' : `(${args.join(' + ')}) / ${n}`;
    }
    case 'sum':       return args.length === 0 ? '0' : `(${args.join(' + ')})`;
    case 'today':     return 'today()';
    default:          return `${fn}(${args.join(', ')})`;
  }
}

/** Replace all REDCap-style function calls in expr with FHIRPath equivalents. */
function replaceFunctions(expr, legacy) {
  const fnRe = /\b(round|roundup|rounddown|sqrt|abs|floor|ceiling|ceil|log10|log|exp|if|min|max|mean|sum|today)\s*\(/gi;
  let result = '';
  let lastIndex = 0;
  let match;
  fnRe.lastIndex = 0;

  while ((match = fnRe.exec(expr)) !== null) {
    const fnName = match[1].toLowerCase();
    const openParen = match.index + match[0].length - 1;
    const closePos = closeParen(expr, openParen);
    if (closePos === -1) break;

    const inner = expr.slice(openParen + 1, closePos);
    const rawArgs = splitArgs(inner);
    const transpiledArgs = rawArgs.map(a => transpileExpr(a, legacy)); // recurse

    result += expr.slice(lastIndex, match.index);
    result += transformFn(fnName, transpiledArgs);
    lastIndex = closePos + 1;
    fnRe.lastIndex = lastIndex;
  }
  result += expr.slice(lastIndex);
  return result;
}

/** Replace all '^' operators with .power() calls. */
function replacePower(expr, legacy) {
  let changed = true;
  while (changed) {
    changed = false;
    let depth = 0;
    for (let i = 0; i < expr.length; i++) {
      if (expr[i] === '(') depth++;
      else if (expr[i] === ')') depth--;
      else if (expr[i] === '^' && !(legacy && depth)) {
        const leftPart  = expr.slice(0, i);
        const rightPart = expr.slice(i + 1);
        const { left, prefix } = extractLeftToken(leftPart);
        const { right, rest }  = extractRightToken(rightPart, legacy);
        expr = prefix + `${left}.power(${right})` + rest;
        changed = true;
        break;
      }
    }
  }
  return expr;
}

/** Core recursive transpiler for a single expression (no [var] replacement here). */
function transpileExpr(expr, legacy) {
  expr = expr.trim();
  expr = replaceFunctions(expr, legacy);
  expr = replacePower(expr, legacy);
  expr = expr.replace(/<>/g, '!=');
  return expr;
}

/**
 * Transpile a REDCap calc formula to a FHIRPath expression.
 * Returns null for null/empty input.
 */
export function transpileCalc(formula, typeOf = () => undefined) {
  if (!formula || !formula.trim()) return null;
  // Step 1: AND / OR as FHIRPath spells them, outside quoted text
  let expr = formula.trim().replace(/('[^']*'|"[^"]*")|\b(and|or)\b(?![\]\w])/gi, (m, text, word) => text ?? word.toLowerCase());
  // [x] = '1' compares numbers, as the references below yield them; [x] = 'f' compares the code of a choice
  const asCode = new Set();
  for (const m of expr.matchAll(/\[([^\]]+)\]\s*(?:<>|!=|=)\s*(['"])(?!-?\d+(?:\.\d+)?\2)/g)) if (typeOf(m[1]) === 'choice') asCode.add(m.index);
  for (const m of expr.matchAll(/(['"])(?!-?\d+(?:\.\d+)?\1)[^'"]*\1\s*(?:<>|!=|=)\s*\[([^\]]+)\]/g)) if (typeOf(m[2]) === 'choice') asCode.add(m.index + m[0].lastIndexOf('['));
  expr = expr.replace(RC_VAR_RE, (m, name, at) => (asCode.has(at) ? `[${name}__code]` : m))
    .replace(/(\[[^\]]+\]\s*(?:<=|>=|<>|!=|=|<|>)\s*)(['"])(-?\d+(?:\.\d+)?)\2/g, '$1$3')
    .replace(/(['"])(-?\d+(?:\.\d+)?)\1(\s*(?:<=|>=|<>|!=|=|<|>)\s*\[)/g, '$2$3');
  // Step 2: references as placeholders, so operators see one token each
  const names = [];
  expr = expr.replace(RC_VAR_RE, (_, name) => `__v${names.push(name) - 1}__`);
  // Step 3: Transpile functions, power operator, operators
  expr = transpileExpr(expr);
  return expr.replace(/__v(\d+)__/g, (_, n) => (names[n].endsWith('__code') ? varRef(names[n].slice(0, -6), 'code') : varRef(names[n], typeOf(names[n]))));
}

/** What earlier versions made of a formula: a questionnaire imported then still holds it. */
export function legacyTranspileCalc(formula) {
  return transpileExpr(formula.trim().replace(RC_VAR_RE, (_, name) => varRef(name)), true);
}

/**
 * Returns false when the formula contains constructs we cannot convert to FHIRPath
 * (datediff, age, stdev, etc.). A false result means we should store the formula
 * in the round-trip extension only.
 */
export function canTranspile(formula) {
  if (!formula || !formula.trim() || UNSUPPORTED_RE.test(formula)) return false;
  // what is left after transpiling must be FHIRPath: no smart variables, checkbox references or unknown functions
  const bare = transpileCalc(formula).replace(/'(?:[^'\\]|\\.)*'/g, "''");
  return !/[[\]^"]/.test(bare) && [...bare.matchAll(/([A-Za-z_][\w-]*)\s*\(/g)].every((m) => FHIRPATH_WORDS.has(m[1]));
}
