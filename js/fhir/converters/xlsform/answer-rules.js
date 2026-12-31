// ── The tests the export writes for a rule on several answers or on a quantity with its unit, as one test of the question again ──
// takeAnswerRules(parts, typeOf, op) → parts (joined by `op`), where { k: 'rule', … } stands for the tree parts it was written as

const isNum = (n, v) => n?.k === 'num' && Number(n.v) === v;
const isBin = (n, ...ops) => n?.k === 'bin' && ops.includes(n.op);
const isCall = (n, name) => n?.k === 'call' && n.name === name && n.args.length === 1;
const flat = (n, op) => (isBin(n, op) ? [...flat(n.l, op), ...flat(n.r, op)] : [n]);
const isValue = (n) => n.k === 'str' || n.k === 'num' || (n.k === 'neg' && n.e.k === 'num') || (n.k === 'call' && n.name === 'date' && n.args[0]?.k === 'str');

/** `value op v` and, with it, `unit = u`: { op, value, unit? }. `isAnswer` and `isUnit` tell the two in this place. */
function test([first, second, ...more], isAnswer, isUnit) {
  if (more.length || !isBin(first, '=', '!=', '<', '>', '<=', '>=') || !isAnswer(first.l) || !isValue(first.r)) return null;
  if (first.r.v === '') return null; // an entry left blank is no answer: nothing to compare
  if (!second) return { op: first.op, value: first.r };
  return first.op === '=' && isBin(second, '=') && isUnit(second.l) && second.r.k === 'str' && second.r.v !== '' ? { op: '=', value: first.r, unit: { name: second.l.name, value: second.r.v } } : null;
}
const negated = (n, isAnswer, isUnit) => {
  const t = isCall(n, 'not') ? test(flat(n.args[0], 'and'), isAnswer, isUnit) : null;
  return t?.unit ? { ...t, op: '!=' } : null;
};

/** `count(${a}[…]) > 0` → { name, tests }, the tests joined by `and`. */
function counted(n) {
  if (!isBin(n, '>') || !isNum(n.r, 0) || !isCall(n.l, 'count') || n.l.args[0].k !== 'where') return null;
  return { name: n.l.args[0].e.name, tests: flat(n.l.args[0].test, 'and') };
}
const answered = (n, op) => (isBin(n, op) && isNum(n.r, 0) && isCall(n.l, 'count-non-empty') && n.l.args[0].k === 'ref' ? n.l.args[0].name : null);

const SELF = [(n) => n.k === 'self', (n) => n.k === 'ref' && n.beside];

/** `not(selected(${a}, 'x'))` with `count-selected(${a}) > 1` beside it (joined by `or`): some answer is another one. */
function anotherChoice(n, next, typeOf) {
  const [choice, many] = [isCall(n, 'not') ? n.args[0] : null, isBin(next, '>') && isNum(next.r, 1) && isCall(next.l, 'count-selected') ? next.l.args[0] : null];
  if (choice?.k !== 'call' || choice.name !== 'selected' || choice.args[0]?.k !== 'ref' || choice.args[1]?.k !== 'str' || many?.k !== 'ref' || many.name !== choice.args[0].name) return null;
  return typeOf(many.name)?.repeats ? { k: 'rule', name: many.name, op: '!=', value: choice.args[1], choice: true } : null;
}

export function takeAnswerRules(parts, typeOf, op) {
  const out = [];
  const entries = (name) => typeOf(name)?.shape === 'entries';
  for (let i = 0; i < parts.length; i++) {
    const [n, next] = [parts[i], parts[i + 1]];
    const another = op === 'or' && next ? anotherChoice(n, next, typeOf) : null;
    if (another) { out.push(another); i++; continue; }
    const some = counted(n);
    if (some && entries(some.name)) {
      const [first, ...rest] = some.tests;
      const differs = rest.length === 1 && isBin(first, '!=') && first.l.k === 'self' && first.r.v === '' ? negated(rest[0], ...SELF) ?? test(rest, ...SELF) : null;
      if (differs?.op === '!=' && op === 'or' && next && answered(next, '=') === some.name) { out.push({ k: 'rule', name: some.name, ...differs }); i++; continue; }
      const t = test(some.tests, ...SELF);
      if (t && t.op !== '!=') { out.push({ k: 'rule', name: some.name, ...t }); continue; }
    }
    const name = answered(n, '>') ?? answered(n, '=');
    if (name && entries(name)) { out.push({ k: 'rule', name, op: n.op === '>' ? '!=' : '=', value: { k: 'str', v: '' } }); continue; }
    // the number and the unit of one answer
    const quantity = (l) => l.k === 'ref' && typeOf(l.name)?.quantity;
    const number = isBin(n, '=') && quantity(n.l) ? n.l.name : null;
    const unitOf = (of) => [(l) => l.k === 'ref' && l.name === of, (l) => l.k === 'ref' && typeOf(l.name)?.unitOf === of];
    const pair = op === 'and' && number && next && test([n, next], ...unitOf(number));
    if (pair) { out.push({ k: 'rule', name: number, ...pair }); i++; continue; }
    const inside = isCall(n, 'not') ? flat(n.args[0], 'and')[0] : null;
    const other = isBin(inside, '=') && quantity(inside.l) ? negated(n, ...unitOf(inside.l.name)) : null;
    out.push(other ? { k: 'rule', name: inside.l.name, ...other } : n);
  }
  return out;
}

/** The parts of a condition joined by `and` or `or`, brackets of the other kind read as one test where they are one; null when they are not. */
export function conditionParts(ast, typeOf) {
  const op = isBin(ast, 'or') ? 'or' : 'and';
  const other = op === 'or' ? 'and' : 'or';
  const parts = [];
  for (const p of takeAnswerRules(flat(ast, op), typeOf, op)) {
    const inner = isBin(p, other) ? takeAnswerRules(flat(p, other), typeOf, other) : [p];
    if (inner.length !== 1) return null; // mixed and/or
    parts.push(inner[0]);
  }
  return { parts, any: op === 'or' };
}
