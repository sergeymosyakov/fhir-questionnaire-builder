// ── Values and visibility that depend on themselves: ODK does not open such a form ──
import { KEPT, keptText } from './kept.js';
import { VARIABLE_COLUMN } from './variables.js';

const refs = (text) => [...String(text ?? '').matchAll(/\$\{([^}]+)\}/g)].map((m) => m[1]);

/** name → what its value and visibility read; a row also follows the visibility of its group. */
function graph(rows) {
  const on = new Map();
  const groups = [];
  for (const r of rows) {
    if (/^end /.test(r.type)) { groups.pop(); continue; }
    on.set(r.name, [...refs(r.calculation), ...refs(r.relevant), ...groups.slice(-1)]);
    if (/^begin /.test(r.type)) groups.push(r.name);
  }
  return on;
}

/** name → the number of its strongly connected component (Tarjan, without recursion): a read inside one is part of a cycle. */
function components(on) {
  const index = new Map(), low = new Map(), stack = [], held = new Set(), component = new Map();
  let count = 0, number = 0;
  const open = (name) => { index.set(name, count); low.set(name, count++); stack.push(name); held.add(name); return { name, at: 0 }; };
  for (const start of on.keys()) {
    if (index.has(start)) continue;
    const path = [open(start)];
    while (path.length) {
      const frame = path.at(-1);
      const next = on.get(frame.name)[frame.at++];
      if (next !== undefined) {
        if (!on.has(next)) continue;
        if (!index.has(next)) path.push(open(next));
        else if (held.has(next)) low.set(frame.name, Math.min(low.get(frame.name), index.get(next)));
        continue;
      }
      path.pop();
      const up = path.at(-1)?.name;
      if (up !== undefined) low.set(up, Math.min(low.get(up), low.get(frame.name)));
      if (low.get(frame.name) !== index.get(frame.name)) continue;
      let member;
      do { member = stack.pop(); held.delete(member); component.set(member, number); } while (member !== frame.name);
      number++;
    }
  }
  return component;
}

/** The rows that read, in `column`, something that reads them back. All are found before the first one is changed. */
function circular(rows, column, may) {
  const component = components(graph(rows));
  return rows.filter((r) => !/^end /.test(r.type) && may(r) && refs(r[column]).some((name) => component.get(name) === component.get(r.name)));
}

/** The kept columns that stand for the calculation cell. */
const keptFor = (row) => [KEPT.calculation, KEPT.initial].filter((c) => row[c] && (JSON.parse(row[c]).at ?? 'calculation') === 'calculation');

/**
 * Takes what makes a cycle out of the sheet; the kept columns bring it back. Visibility goes first (ODK then shows the
 * question, as with any condition it cannot have), a formula only when the cycle is in the values themselves.
 * `sources`: row → the condition of the questionnaire behind its `relevant`. → the kept columns written.
 */
export function breakCycles(rows, { sources, note, bare }) {
  const written = new Set();
  for (const row of circular(rows, 'relevant', (r) => sources.has(r))) {
    row.relevant = '';
    row[KEPT.relevant] = keptText('', sources.get(row));
    written.add(KEPT.relevant);
    note('warning', row.name, `"${row.name}" is shown or hidden by a value that depends on it, which ODK does not open: its condition is not written, so ODK does not apply it (the file keeps it for the builder).`);
  }
  for (const row of circular(rows, 'calculation', (r) => !r[VARIABLE_COLUMN] && r.calculation !== "''" && keptFor(r).length)) {
    for (const column of keptFor(row)) row[column] = JSON.stringify({ ...JSON.parse(row[column]), cell: '' });
    row.calculation = row.type === 'calculate' ? "''" : '';
    note('warning', row.name, `"${row.name}" is computed from itself through other values, which ODK does not open: its calculation is not written (the file keeps it for the builder).`);
    bare(row);
  }
  return written;
}
