// ── FHIRPath date ± a quantity of time: XPath counts dates in days only, so months and years are spelled out ──
import { str, num, bin, call, EMPTY, bare, kids } from './formula-ast.js';
import { total } from './truth.js';

const UNIT = /^(\d+)\s*'?(year|month)s?'?$/;

/** `date ± n month|year` → the calendar result (the day is cut to the month's length), else null. */
export function shiftMonths(node, read) {
  const [left, right] = kids(node);
  const quantity = bare(right);
  const found = quantity?.type === 'QuantityLiteral' && (node.text === '+' || node.text === '-') ? UNIT.exec(quantity.text) : null;
  if (!found) return null;
  const [, value, word] = found;
  const months = (node.text === '-' ? -1 : 1) * Number(value) * (word === 'year' ? 12 : 1);
  const date = read(left);
  if (JSON.stringify(date).includes('"shifted":true')) return null; // the date is spelled out many times over
  const part = (from, to) => call('int', call('substr', call('string', date), num(from), num(to)));
  const count = bin('+', bin('+', bin('*', part(0, 4), num(12)), part(5, 7)), num(months - 1)); // months since year 0
  const year = call('int', bin('div', count, num(12)));
  const month = bin('+', bin('mod', count, num(12)), num(1));
  const leap = bin('or', bin('and', bin('=', bin('mod', year, num(4)), num(0)), bin('!=', bin('mod', year, num(100)), num(0))), bin('=', bin('mod', year, num(400)), num(0)));
  const thirty = [4, 6, 9, 11].map((m) => bin('=', month, num(m))).reduce((l, r) => bin('or', l, r));
  const length = call('if', bin('=', month, num(2)), call('if', leap, num(29), num(28)), call('if', thirty, num(30), num(31)));
  const day = call('if', bin('>', part(8, 10), length), length, part(8, 10));
  const two = (x) => call('if', bin('<', x, num(10)), call('concat', str('0'), x), x);
  return { ...call('if', total(bin('=', date, EMPTY)), EMPTY, call('date', call('concat', year, str('-'), two(month), str('-'), two(day)))), shifted: true };
}

const DAYS = /^(\d+)\s*'?(day|week)s?'?$/;

/** `date ± n day|week` → date(date ± days), else null. */
export function shiftDays(node, read, isDate) {
  const [left, right] = kids(node);
  const quantity = bare(right);
  const found = quantity?.type === 'QuantityLiteral' && (node.text === '+' || node.text === '-') ? DAYS.exec(quantity.text) : null;
  if (!found) return null;
  const date = read(left);
  if (!isDate(date)) return null; // a date-time would lose its time
  return { ...call('date', bin(node.text, date, num(Number(found[1]) * (found[2] === 'week' ? 7 : 1)))), strict: true };
}
