// ── XPath text (the subset of XLSForm and ODM) → the expression tree ──
const TOKEN = /\s*(?:(\$\{[^}]+\})|('(?:[^']|'')*'|"(?:[^"]|"")*")|(\d+(?:\.\d+)?)|(\.\.\/|<=|>=|!=|[=<>+\-*(),.[\]])|([A-Za-z_][\w.-]*))/y;

function tokenize(src) {
  const out = [];
  TOKEN.lastIndex = 0;
  let pos = 0;
  while (pos < src.length) {
    if (/^\s*$/.test(src.slice(pos))) break;
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(src);
    if (!m) return null;
    pos = TOKEN.lastIndex;
    if (m[1]) out.push({ t: 'ref', v: m[1].slice(2, -1).trim() });
    else if (m[2]) out.push({ t: 'str', v: m[2].slice(1, -1).replace(m[2][0] === "'" ? /''/g : /""/g, m[2][0]) });
    else if (m[3]) out.push({ t: 'num', v: m[3] });
    else if (m[4]) out.push({ t: 'op', v: m[4] });
    else out.push({ t: ['and', 'or', 'div', 'mod'].includes(m[5]) ? 'op' : 'id', v: m[5] });
  }
  return out;
}

/** AST: {k:'ref',name} {k:'str',v} {k:'num',v} {k:'self'} {k:'bin',op,l,r} {k:'neg',e} {k:'call',name,args} {k:'where',e,test} (`${a}[test]`, where `../b` is {k:'ref',name,beside}); with opts.columns a bare name is {k:'col',name} (a column of the choices row, as in choice_filter) */
export function parseExpr(text, opts = {}) {
  const toks = tokenize(String(text ?? ''));
  if (!toks || !toks.length) return null;
  let i = 0;
  let inside = 0; // how many predicates are open
  const peek = () => toks[i];
  const isOp = (...ops) => peek()?.t === 'op' && ops.includes(peek().v);
  const fail = () => { throw new Error('parse'); };

  const level = (next, ops) => () => {
    let l = next();
    while (isOp(...ops)) { const op = toks[i++].v; l = { k: 'bin', op, l, r: next() }; }
    return l;
  };
  const primary = () => {
    const t = toks[i++];
    if (!t) fail();
    if (t.t === 'ref') {
      const e = { k: 'ref', name: t.v };
      if (!isOp('[')) return e;
      i++; inside++;
      const test = or();
      if (!isOp(']')) fail();
      i++; inside--;
      return { k: 'where', e, test };
    }
    if (t.t === 'op' && t.v === '../' && inside && peek()?.t === 'id') return { k: 'ref', name: toks[i++].v, beside: true };
    if (t.t === 'str') return { k: 'str', v: t.v };
    if (t.t === 'num') return { k: 'num', v: t.v };
    if (t.t === 'op' && t.v === '(') { const e = or(); if (!isOp(')')) fail(); i++; return e; }
    if (t.t === 'op' && t.v === '-') return { k: 'neg', e: primary() };
    if (t.t === 'op' && t.v === '.') return { k: 'self' };
    if (t.t === 'id') {
      if (!isOp('(')) { if (opts.columns) return { k: 'col', name: t.v }; fail(); }
      i++;
      const args = [];
      if (!isOp(')')) { args.push(or()); while (isOp(',')) { i++; args.push(or()); } }
      if (!isOp(')')) fail();
      i++;
      return { k: 'call', name: t.v, args };
    }
    return fail();
  };
  const mul = level(primary, ['*', 'div', 'mod']);
  const add = level(mul, ['+', '-']);
  const rel = level(add, ['<', '>', '<=', '>=']);
  const eq  = level(rel, ['=', '!=']);
  const and = level(eq, ['and']);
  const or  = level(and, ['or']);
  try { const e = or(); return i === toks.length ? e : null; } catch { return null; }
}

