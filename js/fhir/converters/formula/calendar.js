// ── FHIRPath date ± a quantity of time: XPath counts dates in days only, so months and years are spelled out ──
import { str, num, bin, call, EMPTY, bare, kids, step, signature, blankGuard } from './ast.js';
import { total } from './truth.js';
import { dayNumber } from '../../expr-builder/gallery/date-math.js';

const MONTHS = /^(\d+)\s*'?(year|month)s?'?$/;
const DAYS = /^(\d+)\s*(?:'?(day|week)s?'?|'(d|wk)')$/;
// `date ± quantity` with a unit of `units` → [sign, number, unit], else null
function amountOf(node, units) {
  const quantity = bare(kids(node)[1]);
  const found = quantity?.type === 'QuantityLiteral' && (node.text === '+' || node.text === '-') ? units.exec(quantity.text) : null;
  return found && [node.text === '-' ? -1 : 1, Number(found[1]), found[2] ?? found[3]];
}
export const DAY_ZERO = '1970-01-01';
// XPath spells a missing date NaN, which a further date() cannot read: the whole is blank where the first date is.
// Returns [that first date, the date to calculate with], so that a chain carries one guard.
const parts = (date) => (blankGuard(date) ? [date.args[0].l, date.args[2]] : [date, date]);
const blankWith = (source, value) => ({ ...call('if', total(bin('=', source, EMPTY)), EMPTY, value), guard: true });

/** `date ± n month|year` → the calendar result (the day is cut to the month's length), else null. */
export function shiftMonths(node, read, hasTime) {
  const amount = amountOf(node, MONTHS);
  if (!amount) return null;
  const [sign, value, unit] = amount;
  const months = sign * value * (unit === 'year' ? 12 : 1);
  const date = read(kids(node)[0]);
  if (JSON.stringify(date).includes('"shifted":true')) return null; // the date is spelled out many times over
  if (hasTime(date)) return null; // it would be lost
  const [source, spelled] = parts(date);
  const part = (letter) => call('int', call('format-date', spelled, str(`%${letter}`))); // string() of 1900-01-01 is a time in JavaRosa
  const count = bin('+', bin('+', bin('*', part('Y'), num(12)), part('m')), num(months - 1)); // months since year 0
  const year = call('int', bin('div', count, num(12)));
  const month = bin('+', bin('mod', count, num(12)), num(1));
  const leap = bin('or', bin('and', bin('=', bin('mod', year, num(4)), num(0)), bin('!=', bin('mod', year, num(100)), num(0))), bin('=', bin('mod', year, num(400)), num(0)));
  const thirty = [4, 6, 9, 11].map((m) => bin('=', month, num(m))).reduce((l, r) => bin('or', l, r));
  const length = call('if', bin('=', month, num(2)), call('if', leap, num(29), num(28)), call('if', thirty, num(30), num(31)));
  const day = call('if', bin('>', part('d'), length), length, part('d'));
  const two = (x) => call('if', bin('<', x, num(10)), call('concat', str('0'), x), x);
  return { ...blankWith(source, call('date', call('concat', year, str('-'), two(month), str('-'), two(day)))), shifted: true };
}

/** `date ± n day|week` → date(date ± days), else null. */
export function shiftDays(node, read, isDate) {
  const amount = amountOf(node, DAYS);
  if (!amount) return null;
  const [sign, value, unit] = amount;
  const date = read(kids(node)[0]);
  if (!isDate(date)) return null; // a date-time would lose its time
  const [source, spelled] = parts(date);
  // counted from the day date(number) counts from: `date + 1` reads 1900-01-01 as day 0, and the plain day count is off by one far from Greenwich
  const count = call('round', bin('-', call('decimal-date-time', spelled), call('decimal-date-time', call('date', str(DAY_ZERO)))));
  const shifted = blankWith(source, call('date', bin(sign < 0 ? '-' : '+', count, num(value * (unit === 'week' || unit === 'wk' ? 7 : 1)))));
  return date.shifted ? { ...shifted, shifted: true } : shifted;
}

const textOf = (node) => { const s = step(node); return s?.name === 'toString' && s.args ? s.base : kids(node).map(textOf).find(Boolean) ?? null; };
/** The days between two dates, as FHIRPath has to count them (see date-math.js) → `a - b`, else null. */
export function daysBetween(node, read, isDate, parse) {
  const sides = kids(node);
  if (node.text !== '-' || !sides.every((side) => bare(side)?.type === 'AdditiveExpression')) return null;
  const dates = sides.map((side) => {
    const date = textOf(side);
    return date && signature(side) === signature(parse(dayNumber('%date'))).replaceAll(signature(parse('%date')), () => signature(date)) ? read(date) : null;
  });
  return dates.every((d) => d && isDate(d)) ? bin('-', ...dates) : null;
}
