// ── call('time' | 'date-time' | 'shift', …) of the expression tree ⇄ the numbers ODK compares: decimal-time(x), decimal-date-time(x) and their sums ──
import { str, num, bin, call, EMPTY, no } from './ast.js';
import { daysLater, monthsLater, shiftOf, monthShiftOf, inMonths, DAY_ZERO } from './calendar.js';

const DAY = 86400;
const COMPARE = new Set(['=', '!=', '<', '>', '<=', '>=']);
const CLOCKED = new Set(['time', 'dateTime']);
const isText = (n) => n?.k === 'str';
const isCall = (n, name, count = 1) => n?.k === 'call' && n.name === name && n.args.length === count;

/** '10:05:00' → the seconds since midnight, or null (no seconds, or no time). */
export function secondsOf(time) {
  const [, h, m, s] = /^([01]\d|2[0-3]):([0-5]\d):([0-5]\d(?:\.\d+)?)$/.exec(time) ?? [];
  return h === undefined ? null : Number(h) * 3600 + Number(m) * 60 + Number(s); // 36000.5: the answer beside it is in whole seconds
}
const clockText = (seconds) => [seconds / 3600, (seconds / 60) % 60, seconds % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':') + (seconds % 1 ? (seconds % 1).toFixed(3).slice(1) : '');

const amountOf = (shift) => { const [, n] = shift.args; return n.k === 'neg' ? -Number(n.e.v) : Number(n.v); };
// date-time() cuts a thousandth of a second off, so a hair is added
const later = (days, seconds) => bin(seconds < 0 ? '-' : '+', days, bin('div', num(Number((Math.abs(seconds) + (seconds < 0 ? -1 : 1) * 0.0001).toFixed(4))), num(DAY)));
// string() of a date-time has thousandths, and of midnight neither the time nor the zone: that is read a second later
const momentText = (x) => call('concat', call('format-date-time', x, str('%Y-%m-%dT%H:%M:%S')), call('substr', call('string', call('date-time', later(call('decimal-date-time', x), 1))), num(23)));
const onDayZero = (time) => bin('+', call('decimal-date-time', str(DAY_ZERO)), call('decimal-time', time));

/** The tree with its times and date-times as ODK reads them. `kindOf(node)` → 'date' | 'dateTime' | 'time' | another type. */
export function spellClock(tree, kindOf) {
  const isShift = (x) => isCall(x, 'shift', 3);
  // what decimal-time() reads: the time itself, or a moment of day 0 with that time
  const moment = (x) => (isShift(x) ? call('date-time', later(onDayZero(moment(x.args[0])), amountOf(x))) : deep(x));
  const value = (x) => {
    if (isCall(x, 'time')) return x.args[0];
    if (!isShift(x)) return null;
    const [from, , { v: unit }] = x.args;
    if (kindOf(from) === 'time') return call('format-date-time', moment(x), str('%H:%M:%S'));
    if (unit === 'seconds') return call('date-time', later(call('decimal-date-time', deep(from)), amountOf(x)));
    const day = (unit === 'months' ? monthsLater : daysLater)(call('date', deep(from)), amountOf(x));
    return call('date-time', call('concat', call('format-date', day, str('%Y-%m-%d')), call('format-date-time', deep(from), str('T%H:%M:%S'))));
  };
  const number = (x, kind) => {
    if (x === EMPTY || (isText(x) && x.v === '')) return x;
    if (isCall(x, 'if', 3)) return call('if', deep(x.args[0]), ...x.args.slice(1).map((a) => number(a, kind)));
    if (kindOf(x) !== kind) no();
    if (kind === 'dateTime') return call('decimal-date-time', isCall(x, 'date-time') ? x.args[0] : deep(x));
    return isCall(x, 'time') ? num(secondsOf(x.args[0].v)) : call('round', bin('*', call('decimal-time', moment(x)), num(DAY)), num(0));
  };
  const isBlank = (x) => isText(x) && x.v === '';
  function deep(x) {
    if (x.k === 'neg') return { ...x, e: deep(x.e) };
    if (x.k === 'where') return { ...x, test: deep(x.test) };
    if (x.k === 'bin') {
      const kind = [x.l, x.r].map(kindOf).find((k) => CLOCKED.has(k));
      return kind && COMPARE.has(x.op) && !isBlank(x.l) && !isBlank(x.r) ? { ...x, l: number(x.l, kind), r: number(x.r, kind) } : { ...x, l: deep(x.l), r: deep(x.r) };
    }
    if (x.k !== 'call') return x;
    const own = value(x);
    if (own) return own;
    // the first characters of a date-time are its day; a yes/no answer is kept as yes or no
    if (isCall(x, 'substr', 3) && isCall(x.args[0], 'string') && Number(x.args[2].v) <= 10) return { ...x, args: [call('string', deep(x.args[0].args[0])), x.args[1], x.args[2]] };
    if (isCall(x, 'string') && kindOf(x.args[0]) === 'dateTime') return momentText(deep(x.args[0]));
    if (isCall(x, 'string') && x.args[0].k === 'ref' && kindOf(x.args[0]) === 'boolean') return call('if', bin('=', x.args[0], str('yes')), str('true'), call('if', bin('=', x.args[0], str('no')), str('false'), EMPTY));
    return { ...x, args: x.args.map(deep) };
  }
  return deep(tree);
}

const LITERAL = { time: (v) => { const s = secondsOf(/^\d\d:\d\d$/.test(v) ? `${v}:00` : v); return s === null ? null : String(s); }, dateTime: (v) => (/T\d{2}:\d{2}/.test(v) ? `decimal-date-time('${v}')` : null) };
/** `${a} > '10:00:00'` as ODK can tell it, for a question of this type; null when it is no time or date-time. */
export function clockTest(ref, op, value, type) {
  const side = Object.hasOwn(LITERAL, type) && typeof value === 'string' ? LITERAL[type](value) : null;
  return side === null ? null : `${type === 'time' ? `round(decimal-time(${ref}) * ${DAY}, 0)` : `decimal-date-time(${ref})`} ${op} ${side}`;
}

const constant = (n) => {
  if (n.k === 'num') return Number(n.v);
  if (n.k === 'neg') { const v = constant(n.e); return v === null ? null : -v; }
  if (n.k !== 'bin') return null;
  const [l, r] = [constant(n.l), constant(n.r)];
  const made = l === null || r === null ? null : { '+': l + r, '-': l - r, '*': l * r, div: l / r }[n.op];
  return Number.isFinite(made) ? made : null;
};
// a number of days that is a whole number of seconds → those seconds, else null
const wholeSeconds = (days) => { const s = Math.round(days * DAY); return Math.abs(days * DAY - s) < 0.01 ? s : null; };
/** `shift` as FHIRPath names it: the largest unit that needs no fraction. */
function shifted(from, seconds, kind) {
  const [size, unit] = [[3600, 'hours'], [60, 'minutes'], [1, 'seconds']].find(([s]) => seconds % s === 0);
  return { ...call('shift', from, num(seconds / size), str(unit)), kind };
}

/** What `spellClock()` writes, and what a person writes the same way, as the tree again. `typeOf(name)` → { type } of a question. */
export function readClock(tree, typeOf) {
  const kindOf = (n) => (n.k === 'ref' || n.k === 'self' ? typeOf(n)?.type : isCall(n, 'now', 0) ? 'dateTime' : isCall(n, 'shift', 3) ? n.kind : null);
  const isKind = (n, kind) => kindOf(n) === kind;
  // `x + 2 div 24` → [x, seconds]
  const sum = (n) => {
    if (n?.k !== 'bin' || (n.op !== '+' && n.op !== '-')) return null;
    const days = constant(n.r);
    const seconds = days === null ? null : wholeSeconds(days);
    return seconds ? [n.l, n.op === '-' ? -seconds : seconds] : null;
  };
  // decimal-time(x), or a moment of day 0 → the time x it is about, already read
  const timeIn = (n) => {
    if (isKind(n, 'time')) return n;
    const [l, seconds] = (isCall(n, 'date-time') && sum(n.args[0])) || [];
    const zero = l?.k === 'bin' && l.op === '+' && isCall(l.l, 'decimal-date-time') && (isText(l.l.args[0]) ? l.l.args[0].v : l.l.args[0].args?.[0]?.v) === DAY_ZERO;
    const from = zero && isCall(l.r, 'decimal-time') ? timeIn(l.r.args[0]) : null;
    return from && shifted(from, seconds, 'time');
  };
  // a side of a comparison about a time → [x, how many seconds its 1 is]
  const timeSide = (n) => {
    if (isCall(n, 'round', 2) && constant(n.args[1]) === 0) { const x = timeSide(n.args[0]); return x?.[1] === 1 ? x : null; }
    if (n.k === 'bin' && n.op === '*' && isCall(n.l, 'decimal-time') && constant(n.r) === DAY) { const x = timeIn(n.l.args[0]); return x && [x, 1]; }
    const x = isCall(n, 'decimal-time') ? timeIn(n.args[0]) : null;
    return x && [x, DAY];
  };
  const momentSide = (n) => {
    const x = isCall(n, 'decimal-date-time') ? n.args[0] : isCall(n, 'date-time') && isText(n.args[0]) ? n : null;
    if (!x) return isKind(n, 'dateTime') ? n : null;
    const text = isText(x) ? x : isCall(x, 'date-time') && isText(x.args[0]) ? x.args[0] : null;
    if (text) return text.v.includes('T') ? text : null;
    const made = deep(x);
    return isKind(made, 'dateTime') ? made : null;
  };
  const literalTime = (n, scale) => { const v = constant(n); const s = v === null ? null : scale === 1 && Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-5 ? Math.round(v * 1000) / 1000 : wholeSeconds((v * scale) / DAY); return s !== null && s >= 0 && s < DAY ? str(clockText(s)) : null; };
  const compared = (n) => {
    const [a, b] = [timeSide(n.l), timeSide(n.r)];
    if (a || b) {
      const [l, r] = a && b ? (a[1] === b[1] ? [a[0], b[0]] : []) : a ? [a[0], literalTime(n.r, a[1])] : [literalTime(n.l, b[1]), b[0]];
      return l && r ? { ...n, l, r } : null;
    }
    const [l, r] = [momentSide(n.l), momentSide(n.r)];
    return l && r && !(isText(l) && isText(r)) ? { ...n, l, r } : null;
  };
  function deep(n) {
    if (n.k === 'bin') return (COMPARE.has(n.op) && compared(n)) || { ...n, l: deep(n.l), r: deep(n.r) };
    if (n.k === 'neg') return { ...n, e: deep(n.e) };
    if (n.k === 'where') return n;
    if (n.k !== 'call') return n;
    const other = isCall(n, 'if', 3) && n.args[1].v === 'true' ? n.args[2] : null;
    if (isCall(other, 'if', 3) && other.args[1].v === 'false' && other.args[2].v === '') {
      const [yes, not] = [n.args[0], other.args[0]];
      if (yes.op === '=' && not.op === '=' && yes.r.v === 'yes' && not.r.v === 'no' && isKind(yes.l, 'boolean') && JSON.stringify(yes.l) === JSON.stringify(not.l)) return call('string', yes.l);
    }
    if (isCall(n, 'format-date-time', 2) && n.args[1].v === '%H:%M:%S') { const x = timeIn(n.args[0]); if (x?.k === 'call') return x; }
    if (isCall(n, 'date-time')) {
      const [from] = n.args;
      const [l, seconds] = sum(from) ?? [];
      const x = isCall(l, 'decimal-date-time') ? deep(l.args[0]) : null;
      if (x && isKind(x, 'dateTime')) return shifted(x, seconds, 'dateTime');
      const [day, clock] = isCall(from, 'concat', 2) ? from.args : [];
      const spelled = isCall(day, 'format-date', 2) && day.args[1].v === '%Y-%m-%d' && isCall(clock, 'format-date-time', 2) && clock.args[1].v === 'T%H:%M:%S' ? day.args[0] : null;
      const moved = spelled && shiftOf(spelled);
      const later = spelled && !moved ? monthShiftOf(spelled) : null;
      const from0 = moved?.l ?? later?.date;
      const days = moved && constant(moved.r);
      if ((later || Number.isInteger(days)) && isCall(from0, 'date') && JSON.stringify(from0.args[0]) === JSON.stringify(clock.args[0])) {
        const y = deep(clock.args[0]);
        if (isKind(y, 'dateTime')) return later ? inMonths(y, later.months, 'dateTime') : { ...call('shift', y, num(moved.op === '-' ? -days : days), str('days')), kind: 'dateTime' };
      }
    }
    return { ...n, args: n.args.map(deep) };
  }
  return deep(tree);
}
