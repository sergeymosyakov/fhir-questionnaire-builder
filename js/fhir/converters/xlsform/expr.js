// ── XLSForm (XPath subset) expressions → enableWhen / FHIRPath ──
// parseExpr(text) → AST | null · toEnableWhen(ast, ctx) → { enableWhen, enableBehavior } | null · toFhirPath(ast, ctx) → string | null
// ctx.typeOf(name) → { type, repeats } of an already-defined question, or undefined.
import { varRef } from '../redcap/calc-transpiler.js';
import { parseBool, TODAY } from './types.js';

const TOKEN = /\s*(?:(\$\{[^}]+\})|('(?:[^']|'')*'|"(?:[^"]|"")*")|(\d+(?:\.\d+)?)|(<=|>=|!=|[=<>+\-*(),.])|([A-Za-z_][\w.-]*))/y;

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

/** AST: {k:'ref',name} {k:'str',v} {k:'num',v} {k:'self'} {k:'bin',op,l,r} {k:'neg',e} {k:'call',name,args} */
export function parseExpr(text) {
  const toks = tokenize(String(text ?? ''));
  if (!toks || !toks.length) return null;
  let i = 0;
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
    if (t.t === 'ref') return { k: 'ref', name: t.v };
    if (t.t === 'str') return { k: 'str', v: t.v };
    if (t.t === 'num') return { k: 'num', v: t.v };
    if (t.t === 'op' && t.v === '(') { const e = or(); if (!isOp(')')) fail(); i++; return e; }
    if (t.t === 'op' && t.v === '-') return { k: 'neg', e: primary() };
    if (t.t === 'op' && t.v === '.') return { k: 'self' };
    if (t.t === 'id') {
      if (!isOp('(')) fail();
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

// ── enableWhen ──────────────────────────────────────────────────────────────
const INVERT = { '=': '!=', '!=': '=', '<': '>=', '>=': '<', '>': '<=', '<=': '>' };
const VALUE_KEY = { integer: 'valueInteger', decimal: 'valueDecimal', string: 'valueString', text: 'valueString', url: 'valueString', date: 'valueDate', dateTime: 'valueDateTime', time: 'valueTime', boolean: 'valueBoolean' };
const unwrapDate = (n) => {
  if (n.k === 'neg' && n.e.k === 'num') return { k: 'num', v: '-' + n.e.v };
  return (n.k === 'call' && ['date', 'string', 'number', 'int'].includes(n.name) && n.args.length === 1 && n.args[0].k !== 'ref') ? n.args[0] : n;
};

function condition(node, ctx, negate = false) {
  if (node.k === 'call' && node.name === 'not' && node.args.length === 1) return condition(node.args[0], ctx, !negate);
  let op, ref, lit;
  if (node.k === 'call' && node.name === 'selected' && node.args.length === 2 && node.args[0].k === 'ref' && node.args[1].k === 'str') {
    op = '='; ref = node.args[0]; lit = node.args[1];
  } else if (node.k === 'bin' && INVERT[node.op]) {
    const [l, r] = [unwrapDate(node.l), unwrapDate(node.r)];
    if (l.k === 'ref' && ['str', 'num'].includes(r.k)) { op = node.op; ref = l; lit = r; }
    else if (r.k === 'ref' && ['str', 'num'].includes(l.k)) { op = { '<': '>', '>': '<', '<=': '>=', '>=': '<=' }[node.op] || node.op; ref = r; lit = l; }
    else return null;
  } else return null;
  if (negate) op = INVERT[op];

  const q = ctx.typeOf(ref.name);
  if (!q) return null;
  if (lit.k === 'str' && lit.v === '') {
    if (op !== '=' && op !== '!=') return null;
    return { question: ref.name, operator: 'exists', answerBoolean: op === '!=' };
  }
  const base = { question: ref.name, operator: op };
  if (q.type === 'choice' || q.type === 'open-choice') {
    if (op !== '=' && op !== '!=') return null;
    // on a select_multiple `=` means "the whole answer is exactly this"; only selected() means "this is among them"
    if (q.repeats && node.k !== 'call') return null;
    return { ...base, answerCoding: { code: String(lit.v) } };
  }
  if (q.type === 'boolean') {
    if (q.ack) return lit.v === 'OK' && op === '=' ? { ...base, answerBoolean: true } : null; // an acknowledge holds "OK"
    const b = parseBool(lit.v);
    return b === null ? null : { ...base, answerBoolean: b };
  }
  const key = VALUE_KEY[q.type];
  if (!key) return null;
  if (['integer', 'decimal'].includes(q.type)) {
    const n = Number(lit.v);
    if (!Number.isFinite(n) || (q.type === 'integer' && !Number.isInteger(n))) return null;
    return { ...base, ['answer' + key.slice(5)]: n };
  }
  return { ...base, ['answer' + key.slice(5)]: String(lit.v) };
}

function flatten(node, op) {
  return node.k === 'bin' && node.op === op ? [...flatten(node.l, op), ...flatten(node.r, op)] : [node];
}

export function toEnableWhen(ast, ctx) {
  if (!ast) return null;
  const isOr  = ast.k === 'bin' && ast.op === 'or';
  const parts = flatten(ast, isOr ? 'or' : 'and');
  const out = [];
  for (const p of parts) {
    if (p.k === 'bin' && (p.op === 'and' || p.op === 'or')) return null; // mixed and/or
    const c = condition(p, ctx);
    if (!c) return null;
    out.push(c);
  }
  return { enableWhen: out.map((c) => {
    const { answerCoding, ...rest } = c;
    return answerCoding ? { ...rest, answerCoding } : rest;
  }), enableBehavior: out.length > 1 ? (isOr ? 'any' : 'all') : undefined };
}

// ── FHIRPath ────────────────────────────────────────────────────────────────
const refPath = (name, q) => {
  if (!q) return null;
  if (q.type === 'integer' || q.type === 'decimal') return varRef(name);
  const v = { string: 'valueString', text: 'valueString', url: 'valueString', date: 'valueDate', dateTime: 'valueDateTime', time: 'valueTime', boolean: 'valueBoolean' }[q.type];
  if (v) return `%resource.repeat(item).where(linkId='${name}').answer.first().${v}`;
  if (q.type === 'choice') return `%resource.repeat(item).where(linkId='${name}').answer.first().valueCoding.code`;
  return null;
};
const quote = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const BIN = { '=': '=', '!=': '!=', '<': '<', '>': '>', '<=': '<=', '>=': '>=', and: 'and', or: 'or', '+': '+', '-': '-', '*': '*', div: '/', mod: 'mod' };
const FN1 = { round: null, int: 'truncate()', number: null, abs: 'abs()', sqrt: 'sqrt()', ceiling: 'ceiling()', floor: 'floor()', log10: 'log(10)' };

export function toFhirPath(ast, ctx) {
  const go = (n) => {
    switch (n.k) {
      case 'num': return n.v;
      case 'str': return quote(n.v);
      case 'ref': return refPath(n.name, ctx.typeOf(n.name));
      case 'self': return ctx.self ? refPath(ctx.self, ctx.typeOf(ctx.self)) : null;
      case 'neg': { const e = go(n.e); return e && `-(${e})`; }
      case 'bin': {
        const l = go(n.l), r = go(n.r);
        return l && r ? `(${l} ${BIN[n.op]} ${r})` : null;
      }
      case 'call': {
        const a = n.args.map(go);
        if (a.some((x) => x === null)) return null;
        if (n.name === 'today' && !a.length) return TODAY;
        if (n.name === 'now' && !a.length) return 'now()';
        if (n.name === 'not' && a.length === 1) return `(${a[0]}).not()`;
        if (n.name === 'if' && a.length === 3) return `iif(${a.join(', ')})`;
        if (n.name === 'round' && a.length === 2) return `(${a[0]}).round(${a[1]})`;
        if (n.name === 'round' && a.length === 1) return `(${a[0]}).round()`;
        if (n.name === 'number' && a.length === 1) return a[0];
        if (n.name === 'pow' && a.length === 2) return `(${a[0]}).power(${a[1]})`;
        if (n.name === 'min' && a.length === 2) return `iif(${a[0]} < ${a[1]}, ${a[0]}, ${a[1]})`;
        if (n.name === 'max' && a.length === 2) return `iif(${a[0]} > ${a[1]}, ${a[0]}, ${a[1]})`;
        if (n.name === 'string-length' && a.length === 1) return `(${a[0]}).length()`;
        if (n.name === 'regex' && a.length === 2) return `(${a[0]}).matches(${a[1]})`;
        if (n.name === 'contains' && a.length === 2) return `(${a[0]}).contains(${a[1]})`;
        if (n.name === 'selected' && a.length === 2 && n.args[0].k === 'ref') return `(${a[1]} in %resource.repeat(item).where(linkId='${n.args[0].name}').answer.valueCoding.code)`;
        if (n.name === 'date' && a.length === 1 && n.args[0].k === 'str' && /^\d{4}-\d{2}-\d{2}$/.test(n.args[0].v.trim())) return `@${n.args[0].v.trim()}`;
        if (n.name in FN1 && FN1[n.name] && a.length === 1) return `(${a[0]}).${FN1[n.name]}`;
        return null;
      }
      default: return null;
    }
  };
  return ast ? go(ast) : null;
}
