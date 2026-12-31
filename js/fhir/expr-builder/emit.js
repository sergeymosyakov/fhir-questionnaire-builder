// Serializes a block tree to a FHIRPath string. Pure, no DOM.
import { BlockKind, EVERYWHERE, literal } from './model.js';
import { blockDef } from './blocks/registry.js';
import './blocks/index.js';
import { NEGATE } from './blocks/negate.js';
import { closed } from '../expr-text.js';

export const emit = (block) => (block?.kind === BlockKind.RAW ? block.text || '' : emitPart(block));

const respelled = (block) => JSON.parse(JSON.stringify(block, (key, v) => (key === 'spelled' ? undefined : v)));
/** The text of what an editor makes: as it was read while it says the same, else in the spelling that counts equal entries (see EVERYWHERE). */
export function emitEdited(read, made) {
  const text = emit(respelled(made));
  return read && emit(respelled(read)) === text ? emit(read) : text;
}

// The text of a block that more may follow.
function emitPart(block) {
  if (!block || typeof block !== 'object') return '';
  switch (block.kind) {
    case BlockKind.ITEM_REF: return emitItemRef(block);
    case BlockKind.VARIABLE: return '%' + block.name;
    case BlockKind.LITERAL: return emitLiteral(block);
    case BlockKind.COMPARE: return `${wrap(block.left)} ${block.op} ${wrap(block.right)}`;
    case BlockKind.ARITH: return `${wrap(block.left)} ${block.op} ${wrap(block.right)}`;
    case BlockKind.LOGIC: return block.operands.map(wrapLogic).join(` ${block.op} `);
    case BlockKind.EXISTS: return `${wrapTarget(block.target)}.${block.negate ? 'empty' : 'exists'}()`;
    case BlockKind.AGGREGATE: return emitAggregate(block);
    case BlockKind.DESCENDANTS: return '%resource.descendants()';
    case BlockKind.SET_LITERAL: return emitSet(block);
    case BlockKind.PIPELINE: return emitPipeline(block);
    case BlockKind.MATH_FN: return emitMathFn(block);
    case BlockKind.RAW: return closed(block.text || '');
    default: return blockDef(block.kind)?.emit(block, { emit: emitPart, wrap, wrapTarget, q }) ?? '';
  }
}

// FHIRPath single-quoted string literal: backslash, quote and the control characters are escaped, in one pass so
// nothing is escaped twice. Reads back to the same text with parse.js's unescape.
const ESCAPED = { '\\': '\\\\', "'": "\\'", '\n': '\\n', '\r': '\\r', '\t': '\\t', '\f': '\\f' };
export function q(s) {
  return `'${String(s).replace(/[\\'\n\r\t\f]/g, (c) => ESCAPED[c])}'`;
}

function emitSet(b) {
  return `(${(b.members || []).map((m) => q(m)).join('|')})`;
}

function emitPipeline(b) {
  const acc = b.source.accessor ? `.${b.source.accessor}` : '';
  let out = `%resource.${b.source.spelled ?? EVERYWHERE}.where(linkId=${q(b.source.linkId)}).answer${acc}`;
  for (const f of b.filters || []) {
    if (f.op === 'distinct') out += '.distinct()';
    else if (f.op === 'compare') out += `.where($this ${f.cmp} ${emitFilterLiteral(f)})`;
    else if (f.op === 'intersect' && !f.spelled) out += `.where($this in ${emitPart(f.set)})`;
    else out += `.${f.op}(${emitPart(f.set)})`;
  }
  if (b.reduce) {
    out += b.reduce.fn === 'join' ? `.join(${q(b.reduce.sep ?? '')})` : `.${b.reduce.fn}()`;
  }
  return out;
}

function emitFilterLiteral(f) {
  if (f.dataType === 'string') return q(f.value);
  return String(f.value);
}

function emitAggregate(b) {
  const filter = b.filter ? `.where(${emitPart(b.filter)})` : '';
  return `${emitPart(b.source)}${filter}.${b.fn}()`;
}

function emitMathFn(b) {
  const args = b.fn === 'round' && b.arg != null ? String(b.arg) : '';
  return `${wrapTarget(b.target)}.${b.fn}(${args})`;
}

function emitItemRef(b) {
  const at = b.answerAt || [];
  const path = b.segments.map((s, i) => `${at[i] ? '.answer' : ''}.item.where(linkId=${q(s)})`).join('');
  return `%resource${path}${b.value ? `.answer.${b.value}` : '.answer'}`;
}

// FHIRPath has no exponent notation: 1e-7 and 1e+23 must be written out in full. The digits come straight from the
// shortest round-trip form, so Number(numberText(n)) === n for every finite n (no rounding to a fixed number of places).
/** A number literal from the text typed or read: a plain decimal spelling (1.0, 0.10) is kept, since it is the decimal's precision. */
export function numberLiteral(text) {
  const t = String(text ?? '').trim();
  const b = literal('number', Number(t));
  return /^-?\d+(\.\d+)?$/.test(t) && numberText(b.value) !== t ? { ...b, text: t } : b;
}

/** The text a number literal block is shown as in an editor: its own spelling when it has one. */
export const numberLiteralText = (block) => block.text ?? String(block.value);

export function numberText(n) {
  const text = String(n);
  if (!/e/i.test(text)) return text;
  const [mantissa, exponent] = text.toLowerCase().split('e');
  const negative = mantissa.startsWith('-');
  const unsigned = mantissa.replace('-', '');
  const digits = unsigned.replace('.', '');
  const point = (unsigned.includes('.') ? unsigned.indexOf('.') : unsigned.length) + Number(exponent);
  let out;
  if (point <= 0) out = '0.' + '0'.repeat(-point) + digits;
  else if (point >= digits.length) out = digits + '0'.repeat(point - digits.length);
  else out = digits.slice(0, point) + '.' + digits.slice(point);
  return (negative ? '-' : '') + out;
}

function emitLiteral(b) {
  if (b.dataType === 'string') return q(b.value);
  if (typeof b.value === 'number') return b.text !== undefined && Number(b.text) === b.value ? b.text : numberText(b.value); // an edited value drops the old spelling
  return String(b.value);
}

// Parenthesize compound operands so intent survives FHIRPath precedence.
function wrap(b) {
  if (b && (b.kind === BlockKind.LOGIC || b.kind === BlockKind.COMPARE || b.kind === BlockKind.ARITH)) {
    return `(${emitPart(b)})`;
  }
  return emitPart(b);
}

// What a `.function()` is applied to: also bracketed when it is a negation or a negative number, since `-2.abs()`
// negates the result of `2.abs()`.
function wrapTarget(b) {
  if (b && (b.kind === NEGATE || (b.kind === BlockKind.LITERAL && b.dataType === 'number' && b.value < 0))) return `(${emitPart(b)})`;
  return wrap(b);
}

function wrapLogic(b) {
  if (b && b.kind === BlockKind.LOGIC) return `(${emitPart(b)})`;
  return emitPart(b);
}
