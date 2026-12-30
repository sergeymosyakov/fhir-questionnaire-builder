// ── Small helpers over fhirpath.js parse trees and the nodes of the expression tree ──
export const ref = (name) => ({ k: 'ref', name });
export const str = (v) => ({ k: 'str', v });
export const num = (v) => (String(v).startsWith('-') ? { k: 'neg', e: { k: 'num', v: String(v).slice(1) } } : { k: 'num', v: String(v) });
export const bin = (op, l, r) => ({ k: 'bin', op, l, r });
export const call = (name, ...args) => ({ k: 'call', name, args });
export const EMPTY = str('');
export const NUMBER_TYPES = new Set(['integer', 'decimal']);
// ODK has neither floor() nor ceiling(): int() cuts the fraction off, and one is taken or added on the other side of zero
const cut = (x) => call('int', x);
export const spelledFloor = (name, x) => call('if', bin(name === 'floor' ? '<' : '>', x, cut(x)), bin(name === 'floor' ? '-' : '+', cut(x), num(1)), cut(x));
/** `spelledFloor()` read back → floor(x) or ceiling(x), else null. */
export function floorOf(n) {
  const [test, , other] = n.name === 'if' ? n.args : [];
  const name = test?.k === 'bin' && other?.name === 'int' ? { '<': 'floor', '>': 'ceiling' }[test.op] : null;
  return name && JSON.stringify(spelledFloor(name, test.l)) === JSON.stringify(n) ? call(name, test.l) : null;
}
export const VALUE = /^value([A-Z]\w*)?$/; // a `value` or `valueString` step
export const CODED = new Set(['choice', 'open-choice', 'coding', 'question']); // question types (R4, R5) whose answer may be a Coding

const ESCAPES = { n: '\n', r: '\r', t: '\t', f: '\f' };
/** The text of a quoted FHIRPath string. */
export const unquote = (quoted) => quoted.slice(1, -1).replace(/\\(?:u([0-9a-fA-F]{4})|([^]))/g, (_, hex, c) => (hex ? String.fromCharCode(parseInt(hex, 16)) : ESCAPES[c] ?? c));

/** Is it the export's own `if(x = '', '', shifted date)`? By its mark: a person's `iif(x.empty(), {}, y)` has the same shape. */
export const blankGuard = (x) => !!x.guard;

export class Refused extends Error {}
export const no = () => { throw new Refused(); };

const WRAPPERS = ['EntireExpression', 'TermExpression', 'ParenthesizedTerm', 'InvocationTerm', 'LiteralTerm', 'ExternalConstantTerm'];
export const kids = (n) => n?.children || [];
export const bare = (n) => { while (n && WRAPPERS.includes(n.type) && kids(n).length === 1) n = kids(n)[0]; return n; };
export const nameOf = (node) => {
  const n = bare(node);
  if (n?.type === 'Identifier') return n.text.replace(/^`|`$/g, '');
  return kids(n).map(nameOf).find(Boolean);
};
export const functionOf = (inv) => { const f = kids(inv)[0]; return { name: nameOf(f), args: kids(kids(f).find((c) => c.type === 'ParamList')) }; };

/** `base.member` or `base.fn(args)` → { base, name, args | null }, else null. */
export function step(node) {
  const n = bare(node);
  if (n?.type !== 'InvocationExpression') return null;
  const [base, inv] = kids(n);
  return inv.type === 'FunctionInvocation' ? { base, ...functionOf(inv) } : { base, name: nameOf(inv), args: null };
}

/** One text for one expression, however it is bracketed. A step may carry its whole source as text: only operators and leaves count. */
export function signature(node) {
  const n = bare(node);
  const own = !kids(n).length || /^(Additive|Multiplicative|Inequality|Equality|And|Or|Implies|Polarity|Membership|Type)Expression$/.test(n.type);
  return `${n?.type}:${own ? n?.text ?? '' : ''}(${kids(n).map(signature).join()})`;
}

/** The value of a literal, else undefined. */
export function literal(node) {
  const n = bare(node);
  if (n?.type === 'NumberLiteral') return Number(n.text);
  if (n?.type === 'StringLiteral') return unquote(n.text);
  if (n?.type === 'BooleanLiteral') return n.text === 'true';
  return undefined;
}
