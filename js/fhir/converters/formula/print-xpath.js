// ── The expression tree → XPath text ──
import { no, spelledFloor } from './ast.js';

const LEVEL = { or: 1, and: 2, '=': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, div: 6, mod: 6 };
const quote = (v) => (!v.includes("'") ? `'${v}'` : !v.includes('"') ? `"${v}"` : no());

/** `refOf`: how a question is named. */
export const printExpr = (tree, refOf = (name) => `\${${name}}`) => print(tree, refOf);

function print(a, refOf, outer = 0, right = false) {
  switch (a.k) {
    case 'ref': return refOf(a.name);
    case 'self': return '.';
    case 'where': return `${print(a.e, refOf)}[${print(a.test, refOf)}]`;
    case 'str': return quote(a.v);
    case 'num': return a.v;
    case 'neg': return `-${print(a.e, refOf, 7)}`;
    case 'call': if (a.name === 'floor' || a.name === 'ceiling') return print(spelledFloor(a.name, a.args[0]), refOf);
      return `${a.name}(${a.args.map((x) => print(x, refOf)).join(', ')})`;
    default: {
      const level = LEVEL[a.op];
      const text = `${print(a.l, refOf, level)} ${a.op} ${print(a.r, refOf, level, true)}`;
      return level < outer || (level === outer && right) ? `(${text})` : text;
    }
  }
}
