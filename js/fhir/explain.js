// ── FHIRPath boolean expression tree parser & evaluator ───────────────────────
// Splits a FHIRPath expression on top-level `and` / `or` / `(...).not()` into a
// tree, then evaluates each node with fhirpath.evaluate().
//
// Node shapes:
//   { type: 'AND', children: Node[], result: boolean }
//   { type: 'OR',  children: Node[], result: boolean }
//   { type: 'NOT', child:    Node,   result: boolean }
//   { type: 'LEAF', expr: string,    result: boolean, error?: string }
import { fhirModel } from './fhir-model.js';
import { closed, hasComment, maskExpr } from './expr-text.js';

// ── Parsing helpers ────────────────────────────────────────────────────────────

/**
 * Split `expr` on top-level occurrences of the word `op` (case-insensitive),
 * respecting paren depth, string literals and quoted names.
 * Returns an array of trimmed sub-expressions, or [] if no split found.
 */
function splitOnOp(expr, op) {
  if (hasComment(expr)) return []; // it would swallow what is joined after it
  const code = maskExpr(expr);
  const parts = [];
  let depth = 0;
  let start = 0;

  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (ch === '(' || ch === '[' || ch === '{') { depth++; continue; }
    if (ch === ')' || ch === ']' || ch === '}') { depth--; continue; }
    if (depth !== 0 || !isWordAt(code, i, op) || !expr.slice(start, i).trim()) continue;
    parts.push(expr.slice(start, i).trim());
    start = i + op.length;
    i     = start - 1;
  }
  const last = expr.slice(start).trim();
  return parts.length && last ? [...parts, last] : []; // an operator with nothing after it stays in the text
}

const ENDS_IN_LITERAL = /(?:^|[^\w.%$@])(?:\d+(?:\.\d+)?L?|@[\dT][\dT:.+\-Z]*)$/; // "1or", "@2020-01-01and": a number or a date needs no space after it

// A whole word, not a part of a name (%or, .or, order): "a or(b)" and a line break beside it count too.
const isWordAt = (code, i, word) => code.slice(i, i + word.length).toLowerCase() === word && !/\w/.test(code[i + word.length] ?? '')
  && (!/[\w.%$@]/.test(code[i - 1] ?? '') || ENDS_IN_LITERAL.test(code.slice(Math.max(0, i - 60), i)));

const hasLooseOp = (expr) => ['xor', 'implies'].some(op => splitOnOp(expr, op).length > 0);

/**
 * If `expr` is entirely wrapped in matching outer parens, unwrap.
 * "(a and b)" → "a and b"   "(a) or (b)" → unchanged.
 */
function unwrapOuterParens(expr) {
  if (!expr.startsWith('(')) return expr;
  const code = maskExpr(expr);
  let depth = 0;
  for (let i = 0; i < code.length; i++) {
    if      (code[i] === '(') depth++;
    else if (code[i] === ')') {
      depth--;
      if (depth === 0) {
        return i === code.length - 1 ? unwrapOuterParens(expr.slice(1, -1).trim()) : expr;
      }
    }
  }
  return expr;
}

// "not(a)", which earlier versions wrote and FHIRPath does not know, as "(a).not()", wherever it stands.
function corrected(expr) {
  const code = maskExpr(expr);
  const call = /(?<![\w%$@])(?<!\.\s*)not\s*\(/gi;
  let out = '';
  let from = 0;
  for (let m = call.exec(code); m; m = call.exec(code)) {
    const open = call.lastIndex - 1;
    let end = open;
    for (let depth = 0; end < code.length; end++) {
      if (code[end] === '(') depth++;
      else if (code[end] === ')' && --depth === 0) break;
    }
    if (end === code.length || !code.slice(open + 1, end).trim()) continue;
    const between = expr.slice(m.index + 3, open); // a comment, if anything
    out += `${expr.slice(from, m.index)}(${closed((between.trim() && between.trimStart()) + corrected(expr.slice(open + 1, end)))}).not()`;
    from = end + 1;
    call.lastIndex = from;
  }
  return out + expr.slice(from);
}

// What a negation of a whole condition negates, else null: "(...).not()", also twice, and the older "not(...)".
// A single path with .not() is a condition of its own.
function negated(expr) {
  const head = /^not\s*(?=\()/i.exec(expr);
  const called = head && expr.slice(head[0].length);
  if (head && unwrapOuterParens(called) !== called) return parseExprTree(unwrapOuterParens(called)); // "not(a) and not(b)" is an AND, not one NOT
  const tail = /\.\s*not\s*\(\s*\)$/.exec(maskExpr(expr));
  if (!tail || hasComment(expr.slice(tail.index))) return null;
  const of = expr.slice(0, tail.index).trim();
  const inner = unwrapOuterParens(of);
  if (inner !== of) return parseExprTree(inner);
  const node = negated(of);
  return node && { type: 'NOT', child: node };
}

// ── Public: parse ─────────────────────────────────────────────────────────────

/**
 * Parse a FHIRPath boolean expression into an AND/OR/NOT/LEAF tree.
 * Operator precedence: or (lowest) → and → not (highest).
 */
export function parseExprTree(rawExpr) {
  const expr = unwrapOuterParens(rawExpr.trim());

  const child = negated(expr);
  if (child) return { type: 'NOT', child };

  // xor and implies bind no tighter than or, and the tree has no node for them: the whole stays one leaf
  if (hasLooseOp(expr)) return { type: 'LEAF', expr };

  // Split on 'or' first (lower precedence in FHIRPath)
  const orParts = splitOnOp(expr, 'or');
  if (orParts.length >= 2) {
    return { type: 'OR', children: orParts.map(p => parseExprTree(p)) };
  }

  // Split on 'and'
  const andParts = splitOnOp(expr, 'and');
  if (andParts.length >= 2) {
    return { type: 'AND', children: andParts.map(p => parseExprTree(p)) };
  }

  // Leaf — evaluate as-is
  return { type: 'LEAF', expr };
}

// ── Public: evaluate ──────────────────────────────────────────────────────────

/**
 * Walk `node` and add `result: boolean | null` to every node.
 * `env` must match the format used by calc.js: `{ resource: qr, ...envVars }`.
 * `operand`: the node is joined to others or negated, where FHIRPath takes any single value for true and refuses several.
 */
export function evaluateExprTree(node, fp, resource, env, operand = false) {
  const joined = operand || (node.children?.filter(withoutEmpty).length ?? 0) > 1;
  switch (node.type) {
    case 'LEAF': {
      try {
        const raw    = fp.evaluate(resource || {}, node.asWritten ? node.expr : corrected(node.expr), env || {}, fhirModel());
        const first  = Array.isArray(raw) ? raw[0] : raw;
        if (operand && raw.length > 1) throw new Error(`Expected one value, found ${raw.length}`);
        if (operand && raw.length === 1) { node.result = typeof first !== 'boolean' || first; break; }
        node.result  = first === true || first === 'true' ||
                       (typeof first === 'number' && first !== 0) ? true
                     : first === false || first === 'false' || first === 0 ? false
                     : raw.length > 0 ? true : false;
      } catch (e) {
        node.result = null;
        node.error  = e.message;
      }
      break;
    }
    case 'NOT': {
      evaluateExprTree(node.child, fp, resource, env, true);
      if (node.child.result === null) { node.result = null; break; }
      node.result = evaluateExprTree({ type: 'LEAF', expr: emitExprTree(withoutEmpty(node) ?? node) }, fp, resource, env).result; // not() of nothing is nothing, not true
      break;
    }
    case 'AND': {
      for (const c of node.children) evaluateExprTree(c, fp, resource, env, joined);
      node.result = node.children.every(c => c.result === true);
      break;
    }
    case 'OR': {
      for (const c of node.children) evaluateExprTree(c, fp, resource, env, joined);
      node.result = node.children.some(c => c.result === true);
      break;
    }
  }
  return node;
}

/** The tree without its empty conditions and the groups left empty: what a half-built tree means so far; null when nothing is left. */
export function withoutEmpty(node) {
  if (node.type === 'LEAF') return node.expr?.trim() ? node : null;
  if (node.type === 'NOT') { const child = withoutEmpty(node.child); return child ? { ...node, child } : null; }
  const children = node.children.map(withoutEmpty).filter(Boolean);
  return children.length ? { ...node, children } : null;
}

// ── Public: serialize (inverse of parseExprTree) ──────────────────────────────

/** Serialize an AND/OR/NOT/LEAF tree back to a FHIRPath string. */
export function emitExprTree(node) {
  switch (node.type) {
    case 'LEAF': {
      const text = corrected(node.expr || '');
      return text === node.expr ? text : unwrapOuterParens(text);
    }
    case 'NOT':  return `(${closed(emitExprTree(node.child))}).not()`;
    case 'AND':  return node.children.map(c => _wrapChild(c, node)).join(' and ');
    case 'OR':   return node.children.map(c => _wrapChild(c, node)).join(' or ');
    default:     return '';
  }
}

// Parenthesize nested AND/OR groups, and leaf text whose own operator binds looser, so structure survives a re-parse.
function _wrapChild(node, parent) {
  const text = emitExprTree(node);
  if (node.type === 'AND' || node.type === 'OR') return `(${closed(text)})`;
  if (node.type === 'LEAF' && parent.children.length > 1 && hasComment(text)) return `(${closed(text)})`;
  const loose = node.type === 'LEAF' && parent.children.length > 1
    && (hasLooseOp(text) || (parent.type === 'AND' && splitOnOp(text, 'or').length > 0));
  return loose ? `(${text})` : text;
}
