// ── XLSForm import checks ──
// validateXlsform(parsed) → Issue[] — { severity, nodeId, message }
import { classifyType, MAX_NAME } from './types.js';

export function validateXlsform(parsed) {
  const issues = [];
  const add = (severity, row, nodeId, message) => issues.push({ severity, nodeId: nodeId || '', message: `${row ? `Row ${row}: ` : ''}${message}` });

  const { survey, choices } = parsed;
  const missing = ['type', 'name'].filter((c) => !survey.header.includes(c));
  if (missing.length) {
    add('error', 0, '', `The survey sheet needs the column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`);
    return issues;
  }
  if (!survey.rows.length) { add('error', 0, '', 'The survey sheet has no rows.'); return issues; }

  const dupChoiceHeaders = choices.header.filter((h, i) => choices.header.indexOf(h) !== i);
  for (const h of new Set(dupChoiceHeaders)) add('warning', 1, '', `The choices sheet has the column "${h}" twice: the first filled cell of each row is used.`);

  const lists = new Map();
  for (const r of choices.rows) {
    const list = r['list_name'] ?? r['list name'] ?? '';
    if (!list) { add('warning', r.__row, '', r.name ? `Choice "${r.name}" has no list_name: it belongs to no list; an XLSForm export writes it back unchanged.` : 'A choices row has neither a list_name nor a name and is ignored.'); continue; }
    if (!lists.has(list)) lists.set(list, []);
    lists.get(list).push(r);
  }
  for (const [list, rows] of lists) {
    const names = new Set();
    for (const r of rows) {
      if (r.name === '' || r.name == null) add('error', r.__row, '', `Choice in list "${list}" has no name.`);
      else if (names.has(r.name)) add('warning', r.__row, '', `List "${list}" repeats the choice name "${r.name}".`);
      names.add(r.name);
    }
  }

  for (const name of parsed.skippedSheets || []) add('warning', 0, '', `The sheet "${name}" is not imported and is not written back on export.`);
  for (const h of new Set(parsed.settingsDuplicates || [])) add('warning', 0, '', `The settings sheet has the column "${h}" twice: the first filled cell is used.`);
  if ((parsed.settingsRowCount || 0) > 1) add('warning', 0, '', 'The settings sheet has more than one row: only the first is used.');
  for (const [sheet, name] of [[survey, 'survey'], [choices, 'choices']]) if (sheet.ignoredCells) add('warning', 0, '', `${sheet.ignoredCells} cell(s) in columns without a header on the ${name} sheet are ignored.`);
  const seenHeaders = new Set();
  for (const h of survey.header) { if (seenHeaders.has(h)) add('warning', 1, '', `The survey sheet has the column "${h}" twice: the first filled cell of each row is used.`); seenHeaders.add(h); }

  const seen = new Set();
  const stack = [];
  for (const r of survey.rows) {
    const c = classifyType(r.type);
    const id = r.name;
    if (c.kind === 'end-group' || c.kind === 'end-repeat') {
      const top = stack.pop();
      if (!top) add('error', r.__row, id, `"${r.type}" closes nothing.`);
      else if ((top.kind === 'begin-group') !== (c.kind === 'end-group')) add('error', r.__row, id, `"${r.type}" closes the ${top.kind === 'begin-group' ? 'group' : 'repeat'} "${top.name}" of row ${top.row}.`);
      continue;
    }
    if (c.kind === 'skip') { add('info', r.__row, id, `"${r.type}" is form metadata: the builder does not use it, and an XLSForm export writes it back.`); continue; }
    if (c.kind === 'unsupported') { add('warning', r.__row, id, `Type "${r.type}" has no counterpart: the question "${id}" is not in the questionnaire, and an XLSForm export writes it back unchanged.`); continue; }
    if (!id) { add('error', r.__row, '', 'A row has no name.'); continue; }
    if (!MAX_NAME.test(id)) add('warning', r.__row, id, `Name "${id}" has characters XLSForm does not allow.`);
    if (seen.has(id)) add('error', r.__row, id, `Name "${id}" is used twice.`);
    seen.add(id);
    if (c.kind === 'begin-group' || c.kind === 'begin-repeat') stack.push({ ...c, name: id, row: r.__row });
    if (c.list !== undefined) {
      if (!lists.has(c.list)) add('error', r.__row, id, `List "${c.list}" is not in the choices sheet.`);
      else if (r.choice_filter) add('warning', r.__row, id, 'choice_filter is kept but not applied: all choices are always offered.');
    }
  }
  for (const open of stack) add('error', open.row, open.name, `"${open.name}" is never closed.`);
  return issues;
}
