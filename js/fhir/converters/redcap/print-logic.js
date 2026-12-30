// ── The expression tree → REDCap logic: branching logic, calc fields, @CALCTEXT and @CALCDATE ──
// Written from REDCap's own function reference: there is no `not`, `^` needs both sides in brackets, `contains` ignores letter case,
// and a date is compared through datediff(). ctx: { nameOf, codeOf, typeOf(id) → { type, repeats, codes, format } }
import { call, num, EMPTY, no } from '../formula/ast.js';
import { caseChange } from '../formula/case-map.js';
import { shiftOf } from '../formula/to-fhirpath.js';

const COMPARE = new Set(['=', '!=', '<', '>', '<=', '>=']);
const OPPOSITE = { '=': '!=', '!=': '=', '<': '>=', '>=': '<', '>': '<=', '<=': '>' };
const MIRROR = { '=': '=', '!=': '!=', '<': '>', '>': '<', '<=': '>=', '>=': '<=' };
const SIGN = { '+': '+', '-': '-', '*': '*', div: '/' };
const LEVEL = { '+': 1, '-': 1, '*': 2, div: 2 };
const TESTS = new Set(['not', 'true', 'false', 'selected', 'contains', 'starts-with']);
const DATE_PART = { '0-4': 'year', '5-7': 'month', '8-10': 'day' };
const NO_VALUE = new Set(['open-choice', 'reference']); // a free answer is in another field; what a reference names, REDCap does not know
const YMD = '%Y-%m-%d';

const isLogic = (x) => (x.k === 'bin' && (COMPARE.has(x.op) || x.op === 'and' || x.op === 'or')) || (x.k === 'call' && TESTS.has(x.name));
const isBlank = (x) => x === EMPTY || (x.k === 'str' && x.v === '');
const hasLetters = (s) => s.toLowerCase() !== s.toUpperCase();

function quote(v) {
  if (v.includes('"') && v.includes("'")) no();
  if (/[\\\r\n]/.test(v) || /\[[A-Za-z]/.test(v)) no(); // REDCap would read [name] as a field
  return v.includes("'") ? `"${v}"` : `'${v}'`;
}

const MATH = { abs: 'abs', sqrt: 'sqrt', exp: 'exponential', log: 'log', 'sum-of': 'sum', 'min-of': 'min', 'max-of': 'max', 'mean-of': 'mean', 'log-of': 'log', trimmed: 'trim', last: 'right' };

export function logicPrinter({ nameOf, codeOf, typeOf }) {
  const field = (x) => `[${nameOf(x.name)}]`;
  const box = (x, code) => (/[()[\]]/.test(codeOf(x.name, code)) ? no() : `[${nameOf(x.name)}(${codeOf(x.name, code)})]`);
  const boxes = (x) => { const { codes, type, otherCode } = typeOf(x.name); const all = otherCode ? [...codes, otherCode] : codes; return all.length && (type !== 'open-choice' || otherCode) ? `sum(0, ${all.map((c) => box(x, c)).join(', ')})` : no(); };
  const typed = (x) => (x.k === 'ref' ? typeOf(x.name) ?? no() : null);

  /** A date as { text, days, time }: what datediff() can read, and the days to add to it; null when it is no date. */
  function dateOf(x) {
    const type = typed(x)?.type;
    if (type === 'date' || type === 'dateTime') return { text: field(x), days: 0, time: type === 'dateTime' };
    if (x.k !== 'call') return null;
    if (x.name === 'today' || x.name === 'now') return { text: `'${x.name}'`, days: 0, time: x.name === 'now' };
    if (x.name === 'date' && x.args[0].k === 'str') return { text: `'${x.args[0].v}'`, days: 0, time: false };
    const shift = shiftOf(x);
    const from = shift && dateOf(shift.l);
    return from && { ...from, days: from.days + (shift.op === '-' ? -1 : 1) * Number(shift.r.v) };
  }

  /** l op r of two dates: datediff(a, b) is b − a */
  function compareDates(op, l, r) {
    const [a, b] = [dateOf(l), dateOf(r)];
    if (!a || !b || a.time !== b.time || (a.time && (a.days || b.days))) no(); // a day and a moment have no order in FHIRPath
    return `datediff(${a.text}, ${b.text}, '${a.time ? 's' : 'd'}', true) ${written(MIRROR[op])} ${a.days - b.days}`;
  }
  const written = (op) => (op === '!=' ? '<>' : op);

  function compare(op, l, r) {
    if (isBlank(l) && !isBlank(r)) return compare(MIRROR[op], r, l);
    if (isBlank(r)) {
      if (op !== '=' && op !== '!=') no();
      if (typed(l)?.repeats) return `${boxes(l)} ${op === '=' ? '=' : '>'} 0`;
      return `${dateOf(l)?.text ?? (typed(l) ? field(l) : value(l, 1))} ${written(op)} ''`;
    }
    if (dateOf(l) || dateOf(r)) return compareDates(op, l, r);
    const side = (x, other) => {
      if (x.k === 'ref' && other.k === 'str' && !x.textual && typed(x).otherField && !typed(x).codes.includes(other.v)) return `[${nameOf(typed(x).otherField)}]`; // typed, not picked
      if (x.k === 'ref' && other.k === 'str' && !typed(x).repeats && (typed(x).type === 'open-choice' ? op === '=' : !NO_VALUE.has(typed(x).type))) return field(x);
      const type = typed(other)?.type;
      if (x.k === 'str' && type === 'boolean') return x.v === 'yes' ? "'1'" : x.v === 'no' ? "'0'" : no();
      return x.k === 'str' && other.k === 'ref' ? quote(codeOf(other.name, x.v)) : value(x, 1);
    };
    return `${side(l, r)} ${written(op)} ${side(r, l)}`;
  }

  /** Text search that minds the letter case, as FHIRPath does. */
  function search(x, yes) {
    const [text, part] = x.args;
    if (part.k !== 'str' || !part.v) no();
    if (x.name === 'starts-with') return `left(${value(text)}, ${part.v.length}) ${yes ? '=' : '<>'} ${quote(part.v)}`;
    const change = text.k === 'call' && text.name === 'translate' ? caseChange(text.args[1].v, text.args[2].v) : null;
    const plain = !hasLetters(part.v) || (change === 'lower' && part.v === part.v.toLowerCase()) || (change === 'upper' && part.v === part.v.toUpperCase());
    if (plain) return `${yes ? 'contains' : 'not_contain'}(${value(change ? text.args[0] : text)}, ${quote(part.v)})`;
    return `replace_text(${value(text)}, ${quote(part.v)}, '') ${yes ? '<>' : '='} ${value(text)}`;
  }

  /** The tree as a condition; `yes` false: as its opposite, since REDCap has no `not`. */
  function condition(x, yes = true) {
    if (x.k === 'bin' && (x.op === 'and' || x.op === 'or')) {
      const op = joiner(x, yes);
      const parts = (y, now) => { // `a and (a and b)` says `a` once
        if (y.k === 'call' && y.name === 'not') return parts(y.args[0], !now);
        if (joined(y) && joiner(y, now) === op && y.k === 'bin') return [...parts(y.l, now), ...parts(y.r, now)];
        return [joined(y) ? `(${condition(y, now)})` : condition(y, now)];
      };
      return [...new Set(parts(x, yes))].join(` ${op} `);
    }
    if (x.k === 'bin' && COMPARE.has(x.op)) return compare(yes ? x.op : OPPOSITE[x.op], x.l, x.r);
    if (x.k !== 'call') return no();
    switch (x.name) {
      case 'not': return condition(x.args[0], !yes);
      case 'true': case 'false': return (x.name === 'true') === yes ? '1 = 1' : '1 = 0';
      case 'selected': return x.args[1].k === 'str' ? `${box(x.args[0], x.args[1].v)} ${yes ? '=' : '<>'} '1'` : no();
      case 'contains': case 'starts-with': return search(x, yes);
      case 'if': {
        const [c, a, b] = x.args;
        const either = (y) => (isBlank(y) ? call('false') : y);
        return `((${condition(c)}) and (${condition(either(a), yes)})) or ((${condition(c, false)}) and (${condition(either(b), yes)}))`;
      }
      default: return no();
    }
  }
  const joined = (x) => (x.k === 'bin' && (x.op === 'and' || x.op === 'or')) || (x.k === 'call' && ((x.name === 'not' && joined(x.args[0])) || x.name === 'if'));
  const joiner = (x, yes) => {
    if (x.k === 'bin') return yes ? x.op : x.op === 'and' ? 'or' : 'and';
    return x.name === 'not' ? joiner(x.args[0], !yes) : 'or';
  };

  /** A whole number, so that mod() may read it. */
  const whole = (x) => typed(x)?.type === 'integer' || (x.k === 'num' && !x.v.includes('.')) || (x.k === 'neg' && whole(x.e)) || (x.k === 'bin' && x.op !== 'div' && LEVEL[x.op] && whole(x.l) && whole(x.r));

  // year('today') and so on: FHIRPath cuts the parts out of the date's text
  function datePart(x) {
    if (x.k !== 'call' || x.name !== 'substr' || x.args[0].name !== 'format-date' || x.args[0].args[1].v !== YMD) return null;
    const date = dateOf(x.args[0].args[0]);
    const part = DATE_PART[`${x.args[1].v}-${x.args[2]?.v}`];
    return part && date && !date.days ? `${part}(${date.text})` : null;
  }

  function value(x, outer = 0) {
    if (isLogic(x)) return `if(${condition(x)}, 1, 0)`;
    switch (x.k) {
      case 'ref': { // a code that had to be rewritten is another text here
        const { repeats, type, codes } = typed(x);
        return repeats || NO_VALUE.has(type) || codes?.some((c) => codeOf(x.name, c) !== c) ? no() : field(x);
      }
      case 'str': return quote(x.v);
      case 'num': return x.v;
      case 'neg': return x.e.k === 'num' ? `-${x.e.v}` : `(0 - ${value(x.e, 2)})`;
      case 'bin': {
        const dates = [dateOf(x.l), dateOf(x.r)];
        if (dates.some(Boolean)) return x.op === '-' && dates.every((d) => d && !d.time && !d.days) ? `datediff(${dates[1].text}, ${dates[0].text}, 'd', true)` : no();
        if (x.op === 'mod') return whole(x.l) && whole(x.r) ? `mod(${value(x.l)}, ${value(x.r)})` : no();
        const level = LEVEL[x.op];
        const text = `${value(x.l, level)} ${SIGN[x.op]} ${value(x.r, level + 1)}`;
        return level < outer ? `(${text})` : text;
      }
      default: return func(x);
    }
  }

  function func(x) {
    const [a, b, c] = x.args ?? [];
    switch (x.name) {
      case 'if': return `if(${condition(a)}, ${value(b)}, ${value(c)})`;
      case 'round': return `round(${value(a)}, ${b ? value(b) : 0})`;
      case 'pow': return `(${value(a)})^(${value(b)})`;
      case 'int': return datePart(a) ?? (whole(a) ? value(a) : `if(${value(a, 1)} < 0, roundup(${value(a)}, 0), rounddown(${value(a)}, 0))`);
      case 'string': return textValue(a);
      case 'number': return value(a);
      case 'floor': return `rounddown(${value(a)}, 0)`;
      case 'ceiling': return `roundup(${value(a)}, 0)`;
      case 'log10': return `log(${value(a)}, 10)`;
      case 'replace-text': return `replace_text(${x.args.map((y) => value(y)).join(', ')})`;
      case 'string-length': return `length(${textValue(a)})`;
      case 'count-selected': return boxes(a);
      case 'concat': return `concat(${flat(x).map(textValue).join(', ')})`;
      case 'translate': { const change = caseChange(b.v, c.v); return change ? `${change}(${value(a)})` : no(); }
      case 'format-date': return ymdText(a);
      case 'substr': {
        const part = datePart(x);
        if (part?.startsWith('year(') && !part.startsWith('year([')) return part; // the month and day of year() and so on may lack their zero
        const from = Number(b.v);
        const text = value(a);
        if (c) return from === 0 ? `left(${text}, ${c.v})` : `mid(${text}, ${from + 1}, ${Number(c.v) - from})`;
        return from === 0 ? text : `right(${text}, length(${text}) - ${from})`;
      }
      default: return Object.hasOwn(MATH, x.name) ? `${MATH[x.name]}(${x.args.map((y) => value(y)).join(', ')})` : no();
    }
  }
  // yes/no is 1 or 0 to REDCap, true or false as a text of the builder
  function textValue(x) {
    if (isLogic(x)) return `if(${condition(x)}, 'true', 'false')`;
    return typed(x)?.type === 'boolean' ? `if(${field(x)} = '', '', if(${field(x)} = '1', 'true', 'false'))` : value(x);
  }
  const flat = (x) => (x.k === 'call' && x.name === 'concat' ? x.args.flatMap(flat) : [x]);
  // the text functions are right for dates stored as Y-M-D only
  const ymdText = (x) => { const q = typed(x); return q?.type === 'date' && q.format !== 'other' ? field(x) : no(); };

  return { condition, value, dateOf };
}

const words = (x) => (x.k === 'str' && x.v === 'yes' ? num(1) : x.k === 'str' && x.v === 'no' ? num(0) : x.k === 'call' && x.name === 'if' ? call('if', x.args[0], words(x.args[1]), words(x.args[2])) : x);
/** The yes/no result of yesNoValue() as the 1 / 0 a calc field can hold. */
export const asOneZero = words;
