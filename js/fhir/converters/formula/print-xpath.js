// ── The expression tree → XPath text ──
import { no, spelledFloor } from './ast.js';

const LEVEL = { or: 1, and: 2, '=': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, div: 6, mod: 6 };
const quote = (v) => (!v.includes("'") ? `'${v}'` : !v.includes('"') ? `"${v}"` : no());

export function printExpr(a, outer = 0, right = false) {
  switch (a.k) {
    case 'ref': return `\${${a.name}}`;
    case 'str': return quote(a.v);
    case 'num': return a.v;
    case 'neg': return `-${printExpr(a.e, 7)}`;
    case 'call': if (a.name === 'floor' || a.name === 'ceiling') return printExpr(spelledFloor(a.name, a.args[0]));
      return `${a.name}(${a.args.map((x) => printExpr(x)).join(', ')})`;
    default: {
      const level = LEVEL[a.op];
      const text = `${printExpr(a.l, level)} ${a.op} ${printExpr(a.r, level, true)}`;
      return level < outer || (level === outer && right) ? `(${text})` : text;
    }
  }
}
