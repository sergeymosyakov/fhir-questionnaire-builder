// ── Small helpers over fhirpath.js parse trees and the expression object of expr.js ──
export const ref = (name) => ({ k: 'ref', name });
export const str = (v) => ({ k: 'str', v });
export const num = (v) => (String(v).startsWith('-') ? { k: 'neg', e: { k: 'num', v: String(v).slice(1) } } : { k: 'num', v: String(v) });
export const bin = (op, l, r) => ({ k: 'bin', op, l, r });
export const call = (name, ...args) => ({ k: 'call', name, args });
export const EMPTY = str('');
export const NUMBER_TYPES = new Set(['integer', 'decimal']);
export const VALUE = /^value([A-Z]\w*)?$/; // a `value` or `valueString` step
export const CODED = new Set(['choice', 'open-choice', 'coding', 'question']); // question types (R4, R5) whose answer may be a Coding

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

/** The value of a literal, else undefined. */
export function literal(node) {
  const n = bare(node);
  if (n?.type === 'NumberLiteral') return Number(n.text);
  if (n?.type === 'StringLiteral') return n.text.slice(1, -1).replace(/\\(.)/g, '$1');
  if (n?.type === 'BooleanLiteral') return n.text === 'true';
  return undefined;
}
