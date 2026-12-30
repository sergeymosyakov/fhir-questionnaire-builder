// Evaluates REDCap logic text as REDCap's function reference describes it; shares no code with the converter.
// REDCap itself is not freely available. Its versions differ in what a blank field is in arithmetic and in < >:
// `blank: 'zero'` counts it as 0, `blank: 'none'` makes the result blank (a comparison: false). A formula has to give the same in both.
const number = (n, x) => (x === '' || !Number.isFinite(n) ? '' : n);
const over = (values, f) => { const v = values.filter((x) => x !== '').map(Number); return v.length ? f(...v) : ''; };
const FUNCS = {
  round: (x, n = 0) => Number(`${Math.round(Number(`${x}e${n}`))}e-${n}`),
  roundup: (x, n = 0) => Math.ceil(x * 10 ** n) / 10 ** n,
  rounddown: (x, n = 0) => Math.floor(x * 10 ** n) / 10 ** n,
  mod: (a, b) => a % b,
  abs: (x) => (x === '' ? '' : Math.abs(x)), sqrt: (x) => number(Math.sqrt(x), x), exponential: (x) => number(Math.exp(x), x), log: (x, base = Math.E) => number(Math.log(x) / Math.log(base), x),
  min: (...v) => over(v, Math.min), max: (...v) => over(v, Math.max), mean: (...v) => over(v, (...n) => n.reduce((l, r) => l + r, 0) / n.length), trim: (s) => String(s).trim(),
  sum: (...v) => v.filter((x) => x !== '').reduce((l, r) => l + Number(r), 0),
  length: (s) => String(s).length,
  left: (s, n) => String(s).slice(0, n),
  right: (s, n) => (n > 0 ? String(s).slice(-n) : ''),
  mid: (s, from, n) => String(s).slice(from - 1, from - 1 + n),
  upper: (s) => String(s).toUpperCase(),
  lower: (s) => String(s).toLowerCase(),
  concat: (...v) => v.join(''),
  replace_text: (s, a, b) => String(s).split(a).join(b),
  contains: (s, a) => String(s).toLowerCase().includes(String(a).toLowerCase()),
  not_contain: (s, a) => !FUNCS.contains(s, a),
};

/** fields: { name: value } and { 'name(code)': '1' }; a missing one is blank. today: 'YYYY-MM-DD'. → a value, true or false; '' for blank */
export function redcap(text, fields, { blank, today }) {
  const toks = text.match(/\[\w+(?:\([^()[\]]+\))?\]|'[^']*'|"[^"]*"|\d+(?:\.\d+)?|<=|>=|<>|!=|[=<>+\-*/^(),]|\w+/g);
  if (toks.join('').length !== text.replace(/('[^']*'|"[^"]*"|\[[^\]]*\])|\s/g, '$1').length) throw new Error(`not REDCap: ${text}`);
  let i = 0;
  const eat = (t) => { if (toks[i++] !== t) throw new Error(`expected ${t} at ${i - 1} in ${text}`); };
  const zero = blank === 'zero';
  const calc = (f) => (l, r) => { if ((l === '' || r === '') && !zero) return ''; const n = f(Number(l), Number(r)); return Number.isFinite(n) ? n : ''; };
  const MATH = { '+': calc((a, b) => a + b), '-': calc((a, b) => a - b), '*': calc((a, b) => a * b), '/': calc((a, b) => a / b), '^': calc((a, b) => a ** b) };
  const numeric = (x) => typeof x === 'number' || typeof x === 'boolean' || (x !== '' && !Number.isNaN(Number(x)));
  const compare = (op, l, r) => {
    if (op === '=' || op === '<>' || op === '!=') return ((numeric(l) && numeric(r) ? Number(l) === Number(r) : String(l) === String(r)) === (op === '='));
    if ((l === '' || r === '') && !zero) return false;
    const [a, b] = numeric(l || 0) && numeric(r || 0) ? [Number(l), Number(r)] : [String(l), String(r)];
    return op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : a >= b;
  };
  const day = (v) => (v === 'today' ? today : v === 'now' ? new Date().toISOString() : v);
  function func(name, args) {
    if (name === 'if') return args[0] ? args[1] : args[2];
    if (['year', 'month', 'day'].includes(name)) return day(args[0]) === '' ? '' : Number(day(args[0]).split('-')[['year', 'month', 'day'].indexOf(name)]);
    if (name === 'datediff') {
      const [a, b] = args.map(day);
      if (a === '' || b === '') return '';
      const span = (Date.parse(b) - Date.parse(a)) / 1000 / (args[2] === 'd' ? 86400 : args[2] === 's' ? 1 : NaN);
      return args[3] === true ? span : Math.abs(span);
    }
    if (!Object.hasOwn(FUNCS, name)) throw new Error(`no REDCap function ${name}`);
    return FUNCS[name](...args);
  }
  function primary() {
    const t = toks[i++];
    if (t === '(') { const x = or(); eat(')'); return x; }
    if (t === '-') return -primary();
    if (/^\[/.test(t)) return fields[t.slice(1, -1)] ?? '';
    if (/^['"]/.test(t)) return t.slice(1, -1);
    if (/^\d/.test(t)) return Number(t);
    if (toks[i] !== '(') { if (t === 'true' || t === 'false') return t === 'true'; throw new Error(`stray ${t} in ${text}`); }
    eat('(');
    const args = [];
    if (toks[i] !== ')') { args.push(or()); while (toks[i] === ',') { i++; args.push(or()); } }
    eat(')');
    return func(t, args);
  }
  const level = (next, ops, make) => () => { let l = next(); while (ops.includes(toks[i])) { const op = toks[i++]; const right = next(); l = make(op, l, right); } return l; };
  const math = (op, l, r) => MATH[op](l, r);
  const power = () => {
    const from = i;
    let l = primary();
    while (toks[i] === '^') { if (toks[from] !== '(' || toks[i + 1] !== '(') throw new Error(`^ needs brackets on both sides: ${text}`); i++; l = MATH['^'](l, primary()); }
    return l;
  };
  const rel = level(level(level(power, ['*', '/'], math), ['+', '-'], math), ['=', '<>', '!=', '<', '>', '<=', '>='], compare);
  const and = level(rel, ['and', 'AND'], (_, l, r) => !!l && !!r);
  const or = level(and, ['or', 'OR'], (_, l, r) => !!l || !!r);
  const out = or();
  if (i !== toks.length) throw new Error(`stray ${toks[i]} in ${text}`);
  return out;
}
