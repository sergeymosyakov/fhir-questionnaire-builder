// ── FHIRPath boolean expression tree parser & evaluator ───────────────────────
// Splits a FHIRPath expression on top-level `and` / `or` / `not(...)` into a
// tree, then evaluates each node with fhirpath.evaluate().
//
// Node shapes:
//   { type: 'AND', children: Node[], result: boolean }
//   { type: 'OR',  children: Node[], result: boolean }
//   { type: 'NOT', child:    Node,   result: boolean }
//   { type: 'LEAF', expr: string,    result: boolean, error?: string }
import { fhirModel } from './fhir-model.js';

// ── Parsing helpers ────────────────────────────────────────────────────────────

/**
 * Split `expr` on top-level occurrences of the word `op` (case-insensitive),
 * respecting paren depth, string literals and quoted names.
 * Returns an array of trimmed sub-expressions, or [] if no split found.
 */
function splitOnOp(expr, op) {
  if (hasComment(expr)) return []; // it would swallow what is joined after it
  const parts = [];
  let depth = 0;
  let inStr  = null; // the quote that closes it
  let start  = 0;

  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (inStr) {
      if (ch === '\\') i++;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') { depth++; continue; }
    if (ch === ')' || ch === ']' || ch === '}') { depth--; continue; }
    if (depth !== 0 || !isWordAt(expr, i, op) || !expr.slice(start, i).trim()) continue;
    parts.push(expr.slice(start, i).trim());
    start = i + op.length;
    i     = start - 1;
  }
  const last = expr.slice(start).trim();
  return parts.length && last ? [...parts, last] : []; // an operator with nothing after it stays in the text
}

const QUOTED = /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/gs;
const hasComment = (expr) => /\/[/*]/.test(expr.replace(QUOTED, "''"));

// A whole word, not a part of a name (%or, .or, order): "a or(b)" and a line break beside it count too.
const isWordAt = (expr, i, word) => expr.slice(i, i + word.length).toLowerCase() === word
  && !/[\w.%$@]/.test(expr[i - 1] ?? '') && !/\w/.test(expr[i + word.length] ?? '');

const hasLooseOp = (expr) => ['xor', 'implies'].some(op => splitOnOp(expr, op).length > 0);

/**
 * If `expr` is entirely wrapped in one matching outer pair of parens, unwrap.
 * "(a and b)" → "a and b"   "(a) or (b)" → unchanged.
 */
function unwrapOuterParens(expr) {
  expr = expr.trim();
  if (!expr.startsWith('(')) return expr;
  let depth = 0;
  for (let i = 0; i < expr.length; i++) {
    if      (expr[i] === '(') depth++;
    else if (expr[i] === ')') {
      depth--;
      if (depth === 0) {
        return i === expr.length - 1 ? expr.slice(1, -1).trim() : expr;
      }
    }
  }
  return expr;
}

// ── Public: parse ─────────────────────────────────────────────────────────────

/**
 * Parse a FHIRPath boolean expression into an AND/OR/NOT/LEAF tree.
 * Operator precedence: or (lowest) → and → not (highest).
 */
export function parseExprTree(rawExpr) {
  const expr = unwrapOuterParens(rawExpr.trim());

  // not(...) — unary node
  const notHead = /^not\s*(?=\()/i.exec(expr);
  if (notHead) {
    const inner = unwrapOuterParens(expr.slice(notHead[0].length)); // "not(a) and not(b)" is an AND, not one NOT
    if (inner !== expr.slice(notHead[0].length)) return { type: 'NOT', child: parseExprTree(inner) };
  }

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
 */
export function evaluateExprTree(node, fp, resource, env) {
  switch (node.type) {
    case 'LEAF': {
      try {
        const raw    = fp.evaluate(resource || {}, node.expr, env || {}, fhirModel());
        const first  = Array.isArray(raw) ? raw[0] : raw;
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
      evaluateExprTree(node.child, fp, resource, env);
      node.result = node.child.result === null ? null : !node.child.result;
      break;
    }
    case 'AND': {
      for (const c of node.children) evaluateExprTree(c, fp, resource, env);
      node.result = node.children.every(c => c.result === true);
      break;
    }
    case 'OR': {
      for (const c of node.children) evaluateExprTree(c, fp, resource, env);
      node.result = node.children.some(c => c.result === true);
      break;
    }
  }
  return node;
}

// ── Public: serialize (inverse of parseExprTree) ──────────────────────────────

/** Serialize an AND/OR/NOT/LEAF tree back to a FHIRPath string. */
export function emitExprTree(node) {
  switch (node.type) {
    case 'LEAF': return node.expr || '';
    case 'NOT':  return `not(${emitExprTree(node.child)})`;
    case 'AND':  return node.children.map(c => _wrapChild(c, node)).join(' and ');
    case 'OR':   return node.children.map(c => _wrapChild(c, node)).join(' or ');
    default:     return '';
  }
}

// Parenthesize nested AND/OR groups, and leaf text whose own operator binds looser, so structure survives a re-parse.
function _wrapChild(node, parent) {
  const text = emitExprTree(node);
  if (node.type === 'AND' || node.type === 'OR') return `(${text})`;
  if (node.type === 'LEAF' && parent.children.length > 1 && hasComment(text)) return `(${text}\n)`; // the line break ends a // comment
  const loose = node.type === 'LEAF' && parent.children.length > 1
    && (hasLooseOp(text) || (parent.type === 'AND' && splitOnOp(text, 'or').length > 0));
  return loose ? `(${text})` : text;
}
