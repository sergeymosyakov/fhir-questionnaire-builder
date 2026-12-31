// ── XLSForm → FHIR R4 Questionnaire ──
// toFHIR(parsed, { title?, issues? }) → Questionnaire; conversion notes are pushed to opts.issues.
//
// Round-trip extensions (namespace http://fhir-qb.app/xlsform/), valueString:
//   list, type, appearance, relevant, calculation, constraint, default, choice_filter, repeat_count, parameters, required,
//   required_message, constraint_message, extra (JSON of columns the importer has no field for), unconverted (JSON list of the
//   columns whose text could not become FHIR, so the exporter may write them back), settings and choices (on the Questionnaire)
import { VARIABLE_COLUMN } from './variables.js';
import { PATIENT, PATIENT_LABELS } from './cql.js';
import { inputExpression } from '../formula/inputs.js';
import { declares, EXTERNAL } from './inputs.js';
import { restoredRules, restoredInitial } from './behaviour.js';
import { readPresentation, restorePresentation, ITEM_COLUMN } from './presentation.js';
import { applyOption, mediaColumnOf, renamedOption, restoredAnswers, dropClearedExclusives, OPTION_COLUMN, ANSWERS_COLUMN } from './options.js';
import { KEPT, keptFor, keptNames, restoreNames, adoptRenamed, applyWeight, linkIdsIn, WEIGHT_COLUMN } from './kept.js';
import { classifyType, isEndRow, isTrue, calculatesText, KNOWN_COLUMNS, MAX_FIXED_REPEAT } from './types.js';
import { parseBool, TODAY, WHOLE_NUMBER } from '../formula/text.js';
import { parseExpr } from '../formula/parse-xpath.js';
import { toEnableWhen, isExpression, requiredWhenPath, requiredKey, constraintKey, constraintPath, choiceToggles } from './expr.js';
import { toFhirPath, isBoolean, resultType } from '../formula/to-fhirpath.js';
import { langColumn } from './lang.js';
import { FOLDED, foldRows, referenceFacts, saidType, SYSTEM_COLUMN, systemsIn, takeUnits, TYPE_COLUMN, typeFacts, unitAtStart, unitFacts } from './answers.js';
import { mediaOf, contentTypeOf } from './media.js';
import { applyProperties } from '../metadata-properties.js';
import { FHIR } from '../../urls/fhir.js';
import { cqfExpressionExt } from '../../cqf-expression.js';
import { APP_URL } from '../../urls/app.js';

const XL = APP_URL.xlsformNs;
const ext = (url, type, value) => ({ url, [`value${type}`]: value });
const xl  = (name, value) => ext(XL + name, 'String', value);
const control = (code) => ext(FHIR.itemControl, 'CodeableConcept', { coding: [{ system: FHIR.itemControlCS, code }] });

/** Value of a possibly translated column: `label`, else `label::<default language>`, else the first `label::*`. */
function pickCol(row, base, lang) {
  if (row[base] !== undefined && row[base] !== '') return base;
  if (lang && row[`${base}::${lang}`]) return `${base}::${lang}`;
  return Object.keys(row).find((c) => c.startsWith(base + '::') && row[c]) || '';
}
const pick = (row, base, lang) => row[pickCol(row, base, lang)] ?? '';
// the translation that supplies the shown text, or repeats it in the default language, is already label / hint; every other column is kept
// the default-language column that repeats the plain column's text (or '' when there is none)
const mirrorColumn = (row, base, lang) => (lang && row[base] && row[`${base}::${lang}`] === row[base] ? `${base}::${lang}` : '');
function isShownColumn(row, col, lang) {
  if (!col.includes('::')) return false;
  const picked = pickCol(row, col.split('::')[0], lang);
  return col === picked || (!!lang && col.endsWith('::' + lang) && row[col] === row[picked]);
}
const langOf = (col) => (col.includes('::') ? col.slice(col.indexOf('::') + 2) : '');
const translationExt = (code, text) => ({ url: FHIR.translation, extension: [{ url: 'lang', valueCode: code }, { url: 'content', valueString: text }] });
// the translation columns of a row that the questionnaire does not show, as [{ col (as written), code, text }]; a column whose language has no code stays an extra
// one column per language: a second column of the same language, or one of the language that is shown, stays a kept column
const translationsOf = (row, base, names, lang) => {
  const written = (col) => names?.[col] ?? col;
  const taken = new Set([langColumn(written(pickCol(row, base, lang)))?.code]);
  return Object.entries(row)
    .filter(([col, v]) => v !== '' && col.startsWith(base + '::') && !isShownColumn(row, col, lang))
    .map(([col, v]) => ({ col: written(col), code: langColumn(written(col))?.code, text: String(v) }))
    .filter((x) => x.code && !taken.has(x.code) && taken.add(x.code));
};

/** A cell as the starting value of a question, or null. */
export function initialFor(type, text) {
  const t = String(text).trim();
  if (t === '') return null;
  switch (type) {
    case 'integer': return Number.isInteger(Number(t)) ? { valueInteger: Number(t) } : null;
    case 'decimal': return Number.isFinite(Number(t)) ? { valueDecimal: Number(t) } : null;
    case 'quantity': return Number.isFinite(Number(t)) ? { valueQuantity: { value: Number(t) } } : null;
    case 'reference': return /^\S*[/#:]\S*$/.test(t) ? { valueReference: { reference: t } } : null;
    case 'string': case 'text': return { valueString: t };
    case 'date': return /^\d{4}-\d{2}-\d{2}$/.test(t) ? { valueDate: t } : null;
    case 'time': return /^\d{2}:\d{2}(:\d{2})?$/.test(t) ? { valueTime: t } : null;
    case 'boolean': { const b = parseBool(t); return b === null ? null : { valueBoolean: b }; }
    // the builder's date picker writes no time zone, so one is not asked for
    case 'dateTime': return /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$/.test(t) ? { valueDateTime: t } : null;
    case 'url': return /^\S+$/.test(t) ? { valueUri: t } : null;
    // a choice whose options are not in the file (a value set)
    case 'choice': case 'open-choice': return /^\S+$/.test(t) ? { valueCoding: { code: t } } : null;
    default: return null;
  }
}

const VALUE_KEYS = { integer: ['valueInteger'], decimal: ['valueDecimal', 'valueInteger'], quantity: ['valueQuantity'], reference: ['valueReference'], string: ['valueString'], text: ['valueString'], date: ['valueDate'], time: ['valueTime'], dateTime: ['valueDateTime'], boolean: ['valueBoolean'], url: ['valueUri', 'valueUrl'], attachment: ['valueAttachment'] };
const holdsValue = (type, v) => !VALUE_KEYS[type] || VALUE_KEYS[type].some((key) => v?.[key] !== undefined);

/** Can a question of this kind still give the answer a kept rule asks for? */
function answersOf(rule, q) {
  if (!q) return true; // reported by its name
  if (rule.answerQuantity) return !!q.quantity;
  if (rule.answerReference) return !!q.reference;
  if (rule.answerCoding) return ['choice', 'open-choice'].includes(q.type);
  if (rule.answerInteger !== undefined || rule.answerDecimal !== undefined) return ['integer', 'decimal'].includes(q.type) && !q.quantity;
  if (rule.answerBoolean !== undefined) return rule.operator === 'exists' || q.type === 'boolean';
  if (rule.answerDate !== undefined || rule.answerDateTime !== undefined) return ['date', 'dateTime'].includes(q.type);
  if (rule.answerTime !== undefined) return q.type === 'time';
  return rule.answerString === undefined || !(['integer', 'decimal', 'boolean', 'date', 'dateTime', 'time'].includes(q.type));
}

const HIDDEN_TYPES = new Set(['string', 'text', 'boolean', 'integer', 'decimal', 'date', 'dateTime', 'time', 'url', 'quantity', 'reference', 'attachment', 'choice', 'open-choice', 'display']);
// does a row the export made for ODK hold more than it was made with?
const MADE_WITH = { patient: ['type', 'name', 'label'], variable: ['type', 'name', 'label', 'default', KEPT.calculation, 'fhir_type'] };
function editedBeyond(r, madeFor) {
  if (r.label !== (madeFor === 'patient' ? PATIENT_LABELS.get(r.name.replace(/_+$/, '')) : r.name)) return true;
  return Object.entries(r).some(([k, v]) => v !== '' && k !== '__row' && k !== VARIABLE_COLUMN && !MADE_WITH[madeFor].includes(k));
}
const OWN_COLUMNS = new Set([...Object.values(KEPT), VARIABLE_COLUMN, ANSWERS_COLUMN, ITEM_COLUMN, TYPE_COLUMN]);

export function toFHIR(parsed, opts = {}) {
  const issues = opts.issues || [];
  const note = (severity, row, nodeId, message) => issues.push({ severity, nodeId: nodeId || '', message: `${row ? `Row ${row}: ` : ''}${message}` });
  const { choices, settings } = parsed;
  // `''` is what the export writes for a computed value without a formula: read back as none
  const rows = foldRows(adoptRenamed(parsed.survey.rows, [KEPT.calculation, KEPT.relevant, KEPT.readOnly, KEPT.constraint, KEPT.initial, ANSWERS_COLUMN, ITEM_COLUMN]), note);
  const survey = { ...parsed.survey, rows: rows.map((r) => (r.calculation === "''" && !r[VARIABLE_COLUMN] && classifyType(r.type).scalar === 'calculate' ? { ...r, calculation: '' } : r)) };
  const lang = (settings.default_language || '').toLowerCase(); // headers are read lower-cased, so the language is too

  const langs = new Set([...survey.header, ...choices.header].filter((c) => c.startsWith('label::')).map(langOf));
  if (langs.size > 1 || (langs.size === 1 && !survey.header.includes('label'))) note('info', 0, '', `The form has translations (${[...langs].join(', ')}); the questionnaire shows one, the others are its translations (a language named without a code, such as "Klingon", is only kept in the file).`);

  const lists = new Map();
  for (const r of choices.rows) {
    const list = r['list_name'] ?? r['list name'] ?? '';
    if (!lists.has(list)) lists.set(list, []);
    lists.get(list).push(r);
  }
  for (const [list, options] of lists) for (const r of options) {
    const was = renamedOption(r);
    if (was !== null) note('warning', r.__row, list, `The option "${was}" is now "${r.name}": what was kept for the old name (exclusive, prefix, media) is not applied.`);
  }
  // a condition kept beside a cell names its questions by linkId: a renamed one with nothing kept cannot be followed
  const named = new Set([...survey.rows.filter((r) => !isEndRow(r)).map((r) => r.name), ...keptNames(survey.rows).values()]);
  for (const r of survey.rows) {
    const kept = keptFor(r[KEPT.relevant], r.relevant, r);
    const read = [...(Array.isArray(kept?.enableWhen) ? kept.enableWhen.map((w) => w?.question) : []), ...linkIdsIn(kept?.expression)];
    for (const question of new Set(read)) {
      if (typeof question === 'string' && !named.has(question)) note('warning', r.__row, r.name, `The condition of "${r.name}" kept in the file reads "${question}", which no row is called now.`);
    }
  }
  const optionsOf = (list) => (lists.get(list) || []).filter((r) => r.name !== '').map((r) => {
    const trs = translationsOf(r, 'label', choices.names, lang);
    return applyOption(applyWeight({ valueCoding: { ...(r[SYSTEM_COLUMN] ? { system: r[SYSTEM_COLUMN] } : {}), code: r.name, display: pick(r, 'label', lang) || r.name }, ...(trs.length ? { _valueCoding: { _display: { extension: trs.map((x) => translationExt(x.code, x.text)) } } } : {}) }, r[WEIGHT_COLUMN]), r);
  });
  // choices-sheet columns with no FHIR field (other languages, filters), and lists no question uses, travel in one extension
  const usedLists = new Set();
  const askedLists = new Set(rows.map((r) => classifyType(r.type).list)); // the unit rows are folded away
  const unitLists = new Set(); // a unit has no translations here: its columns stay as they are
  const choiceKnown = new Set(['list_name', 'list name', 'name', 'label', WEIGHT_COLUMN, OPTION_COLUMN, SYSTEM_COLUMN]);

  // question name → FHIR type, so expressions can be read before the question is built
  const types = new Map();
  const open = []; // the groups open at this row, as the tree is built below: any end row closes the innermost one, a begin row without a name opens none
  const chains = new Map(); // row → the repeats around it, outermost first (a repeat group's own row is outside it)
  for (const r of survey.rows) {
    const c = classifyType(r.type);
    const chain = open.filter((g) => g.repeat).map((g) => g.name);
    const inRepeat = chain.length > 0;
    chains.set(r, chain);
    const calcType = () => { const ast = parseExpr(r.calculation); return (ast && resultType(ast, (n) => types.get(n))) || (calculatesText(r.calculation) ? 'string' : c.fhirType); };
    const yesNoList = () => (lists.get(c.list) || []).map((o) => String(o.name)).sort().join(' ') === 'no yes';
    const madeBoolean = r.fhir_type === 'boolean' && !c.repeats && ((c.fhirType === 'choice' && yesNoList()) || c.scalar === 'calculate');
    if (r[VARIABLE_COLUMN] === PATIENT) continue; // no question of the questionnaire: nothing may refer to it
    const said = saidType(r, c) ?? (c.scalar === 'hidden' && r.fhir_type !== 'boolean' && HIDDEN_TYPES.has(r.fhir_type) ? r.fhir_type : null);
    if (c.kind === 'item' && r.name) types.set(r.name, { madeBoolean, type: madeBoolean || (c.scalar === 'hidden' && r.fhir_type === 'boolean') ? 'boolean' : c.scalar === 'calculate' ? calcType() : c.fhirType, repeats: !!c.repeats || !!r[FOLDED]?.entries, ...(r[FOLDED]?.entries ? { shape: 'entries' } : {}), ack: c.scalar === 'acknowledge', inRepeat, chain, codes: c.list ? (lists.get(c.list) || []).map((o) => String(o.name)) : undefined, ...(c.list ? { systems: systemsIn(optionsOf(c.list)) } : {}), ...(said ? { said, ...typeFacts(said) } : {}), ...(said === 'reference' && !r[FOLDED]?.entries ? referenceFacts(r.name) : {}) });
    if (c.kind === 'item' && r.name && r[FOLDED]?.unit) types.set(r[FOLDED].unit.name, { ...unitFacts(r.name, r[FOLDED].unit.list ? optionsOf(r[FOLDED].unit.list) : [], r[FOLDED].entries), inRepeat, chain });
    if ((c.kind === 'begin-group' || c.kind === 'begin-repeat') && r.name) types.set(r.name, { type: 'group', repeats: c.kind === 'begin-repeat', inRepeat, chain });
    if (c.kind === 'end-group' || c.kind === 'end-repeat') open.pop();
    else if ((c.kind === 'begin-group' || c.kind === 'begin-repeat') && r.name) open.push({ name: r.name, repeat: c.kind === 'begin-repeat' });
  }
  // a calculate may read one defined below it: type them again now that every question is known
  for (let again = true, pass = 0; again && pass <= survey.rows.length; pass++) { // a chain of calculates settles in as many passes as it is long
    again = false;
    for (const r of survey.rows) {
      const c = classifyType(r.type);
      if (c.kind !== 'item' || c.scalar !== 'calculate' || !r.name || !types.has(r.name) || types.get(r.name).madeBoolean || types.get(r.name).said) continue;
      const ast = parseExpr(r.calculation);
      const type = (ast && resultType(ast, (n) => types.get(n))) || (calculatesText(r.calculation) ? 'string' : c.fhirType);
      if (types.get(r.name).type !== type) { types.get(r.name).type = type; again = true; }
    }
  }
  const typeOf = (n) => types.get(n);
  const fileNames = new Map([...keptNames(survey.rows)].map(([name, id]) => [id, name]));
  // rows the export made of variables, and of yes/no questions
  const isVariable = (r) => r[VARIABLE_COLUMN] === 'yes' && classifyType(r.type).scalar === 'calculate';
  const isInput = (r) => r[VARIABLE_COLUMN] === EXTERNAL;
  for (const r of survey.rows) if ((isVariable(r) || isInput(r)) && types.has(r.name)) types.get(r.name).variable = true;
  const variables = [];
  const variableNames = keptNames(survey.rows);

  const root = [];
  const stack = [{ children: root, name: '' }];
  const skipped = []; // metadata and unsupported rows: the builder has no use for them, the export writes them back where they were
  let lastKey = ''; // key of the row before: a name, or `end:<group>`
  const asWritten = (r) => Object.fromEntries(Object.entries(r).filter(([k, v]) => k !== '__row' && v !== '').map(([k, v]) => [survey.names?.[k] ?? k, v]));
  const used = new Set(survey.rows.map((r) => r.name).filter(Boolean));
  const helpId = (name) => { let id = `${name}-help`; for (let n = 2; used.has(id); n++) id = `${name}-help-${n}`; used.add(id); return id; };

  for (const r of survey.rows) {
    const c = classifyType(r.type);
    const here = stack[stack.length - 1].children;
    if (c.kind === 'end-group' || c.kind === 'end-repeat') { if (stack.length > 1) lastKey = 'end:' + stack.pop().name; continue; }
    if (c.kind === 'skip' || c.kind === 'unsupported') { skipped.push({ after: lastKey, row: asWritten(r) }); continue; }
    if (!r.name) continue;
    // asked for ODK only: the builder has a patient of its own, and a variable is no question there
    const madeFor = r[VARIABLE_COLUMN] === PATIENT ? 'patient' : isInput(r) ? 'variable' : null;
    if (madeFor && editedBeyond(r, madeFor)) note('warning', r.__row, r.name, `"${r.name}" is a ${madeFor === 'patient' ? 'field of the patient' : 'variable of the questionnaire'}, asked as a question in ODK only: what was changed in its row${madeFor === 'patient' ? '' : ' beside the default'} is not taken.`);
    if (madeFor === 'patient') { if (c.list) usedLists.add(c.list); continue; }
    if (madeFor) {
      if (c.list) usedLists.add(c.list);
      let expression = inputExpression(c.fhirType, r.fhir_type === 'boolean', r.default ?? '', keptFor(r[KEPT.calculation], r.default, r));
      // a variable the questionnaire declared stays declared: with no value rather than gone
      if (expression === undefined) note('warning', r.__row, r.name, `default "${r.default}" of the variable "${r.name}" cannot be read: the variable is declared without a value.`);
      if (expression === undefined || (expression === null && declares(r[KEPT.calculation]))) expression = '{}';
      if (expression !== null) variables.push({ url: FHIR.variable, valueExpression: { name: r.name, language: 'text/fhirpath', expression } });
      continue;
    }
    if (isVariable(r)) {
      const expression = keptFor(r[KEPT.calculation], r.calculation, r)?.expression ?? toFhirPath(parseExpr(r.calculation), { typeOf, self: r.name, yesNo: types.get(r.name).madeBoolean });
      if (expression) { variables.push({ url: FHIR.variable, valueExpression: { name: variableNames.get(r.name) ?? r.name, language: 'text/fhirpath', expression } }); continue; }
    }

    const label = pick(r, 'label', lang);
    const labelCol = pickCol(r, 'label', lang);
    const item = { linkId: r.name, text: label || r.name, type: c.fhirType || 'group' };
    const look = readPresentation(r, { repeats: c.kind === 'begin-repeat' || !!c.repeats || !!r[FOLDED]?.entries, counted: !!(r.repeat_count || r[FOLDED]?.count) });
    const rules = restoredRules(r, pickCol(r, 'constraint_message', lang) || 'constraint_message'); // the builder's own constraints and initial expression, while the cell is unchanged
    const initial = restoredInitial(r, r[KEPT.initial]);
    const hiddenType = c.scalar === 'hidden' && HIDDEN_TYPES.has(r.fhir_type) ? r.fhir_type : null;
    const noLabel = !label; // the name stands in for a missing label; the exporter leaves it out again
    const extensions = [];
    const keep = (name, value) => { if (value) extensions.push(xl(name, value)); };
    let lockWhen = null; // a read_only condition
    const unconverted = []; // columns whose text has no FHIR form: only these may be written back on export

    // a calculated number of entries: SDC allows a FHIRPath on minOccurs and maxOccurs (cqf-expression)
    const calculatedCount = (text) => {
      const ast = parseExpr(text);
      const fp = ast && isExpression(ast) && resultType(ast, typeOf) === 'decimal' ? toFhirPath(ast, { typeOf, repeatChain: chains.get(r) }) : null;
      if (!fp) return false;
      for (const url of [FHIR.minOccurs, FHIR.maxOccurs]) extensions.push({ url, _valueInteger: { extension: [cqfExpressionExt(fp)] } });
      keep('repeat_count_expr', fp);
      keep('repeat_count_applied', '1');
      return true;
    };

    if (c.kind === 'begin-group' || c.kind === 'begin-repeat') {
      item.type = 'group';
      item.item = [];
      if (c.kind === 'begin-repeat') item.repeats = true;
      if (r.fhir_type === 'hidden-group') extensions.push(ext(FHIR.hidden, 'Boolean', true));
      keep('appearance', look ? look.own : r.appearance);
      keep('repeat_count', r.repeat_count);
      if (isTrue(r.read_only)) item.readOnly = true;
      else if (r.read_only && parseBool(r.read_only) === null) { keep('read_only', r.read_only); lockWhen = r.read_only; }
      if (c.kind === 'begin-repeat' && r.repeat_count) {
        const text = String(r.repeat_count).trim();
        const n = WHOLE_NUMBER.test(text) ? Number(text) : 0;
        const conditionalRequired = r.required && parseBool(r.required) === null; // R4 allows minOccurs on a required item only
        if (n >= 1 && n <= MAX_FIXED_REPEAT && !conditionalRequired) { // a fixed number of rows is min = max
          extensions.push(ext(FHIR.minOccurs, 'Integer', n), ext(FHIR.maxOccurs, 'Integer', n));
          keep('repeat_count_applied', '1');
          if (!isTrue(r.required)) { item.required = true; keep('required_implied', '1'); }
        } else if (!WHOLE_NUMBER.test(text)) {
          if (!conditionalRequired && calculatedCount(text)) {
            if (!isTrue(r.required)) { item.required = true; keep('required_implied', '1'); }
            note('info', r.__row, r.name, `repeat_count "${r.repeat_count}" is applied: the number of entries follows the answer (cqf-expression on minOccurs and maxOccurs, at most ${MAX_FIXED_REPEAT}).`);
          } else note('info', r.__row, r.name, `repeat_count "${r.repeat_count}" is kept but not applied: ${conditionalRequired ? 'the required cell is a condition (R4 allows minOccurs on a required item only)' : 'it is not a calculation that can be written as FHIRPath, or it reads a question inside this repeat'}.`);
        }
        else note('info', r.__row, r.name, `repeat_count "${r.repeat_count}" is kept but not applied: ${n < 1 ? 'a repeat starts with at least one entry' : n > MAX_FIXED_REPEAT ? `more than ${MAX_FIXED_REPEAT} entries` : 'the required cell is a condition'}.`);
      }
    } else {
      const { entries, count, cells, unit } = r[FOLDED] ?? {};
      if (c.repeats || entries || look?.repeats) item.repeats = true;
      if (count) {
        const conditionalRequired = r.required && parseBool(r.required) === null; // as for a group: R4 allows minOccurs on a required item only
        const fixed = !conditionalRequired && WHOLE_NUMBER.test(count) && Number(count) >= 1 && Number(count) <= MAX_FIXED_REPEAT;
        if (fixed) extensions.push(ext(FHIR.minOccurs, 'Integer', Number(count)), ext(FHIR.maxOccurs, 'Integer', Number(count)));
        else keep('repeat_count', count);
        if (fixed || (!conditionalRequired && !WHOLE_NUMBER.test(count) && calculatedCount(count))) {
          if (!isTrue(r.required) && !look?.optional) {
            item.required = true;
            keep('required_implied', '1');
            note('info', r.__row, r.name, `repeat_count "${count}" sets the number of answers, so "${r.name}" is required here (FHIR takes a smallest number on a required question only).`);
          }
        } else {
          note('warning', r.__row, r.name, `repeat_count "${count}" is kept but not applied to the answers of "${r.name}".`);
        }
      }
      // what a person changed in the rows beside the question goes back there
      const inFile = (list) => Object.keys(list ?? {}).length && JSON.stringify(Object.fromEntries(Object.entries(list).map(([col, v]) => [survey.names?.[col] ?? col, v])));
      keep('entries_cells', inFile(cells));
      keep('unit_cells', inFile(unit?.cells));
      keep('unit_list', unit?.list);
      const computedList = restoredAnswers(r, lists.get(c.list) || []);
      if (computedList) {
        usedLists.add(c.list);
        extensions.push({ url: FHIR.answerExpression, valueExpression: { language: computedList.language || 'text/fhirpath', expression: computedList.expression } });
      } else if (c.fhirType === 'choice' || c.fhirType === 'open-choice') {
        item.answerOption = optionsOf(c.list);
        keep('list', c.list);
        usedLists.add(c.list);
        if (c.fhirType === 'choice' && !c.repeats && /\bminimal\b/.test(r.appearance || '')) extensions.push(control('drop-down')); // a select_multiple keeps its appearance as text
      }
      if (c.scalar === 'text' && /\bmultiline\b/.test(r.appearance || '')) item.type = 'text';
      if (c.scalar === 'range') {
        const p = Object.fromEntries(String(r.parameters || '').split(/[;,\s]+/).filter(Boolean).map((kv) => kv.split('=')));
        extensions.push(control('slider'));
        if (p.start !== undefined && Number.isFinite(Number(p.start))) extensions.push(ext(FHIR.minValue, 'Integer', Math.trunc(Number(p.start))));
        if (p.end !== undefined && Number.isFinite(Number(p.end)))     extensions.push(ext(FHIR.maxValue, 'Integer', Math.trunc(Number(p.end))));
        if (p.step !== undefined && Number.isFinite(Number(p.step)) && Number(p.step) >= 1) extensions.push(ext(FHIR.sliderStepValue, 'Integer', Math.trunc(Number(p.step))));
        // parameters are kept for every type (range reads them above; the others have no FHIR field)
      }
      if (look?.hidden) note('info', r.__row, r.name, `ODK shows "${r.name}", but it is hidden in the builder and stays hidden here; clear its ${ITEM_COLUMN} cell to show it.`);
      if (c.scalar === 'hidden' || c.scalar === 'calculate' || look?.hidden) extensions.push(ext(FHIR.hidden, 'Boolean', true));
      if (c.scalar === 'calculate' || isTrue(r.read_only)) item.readOnly = true;
      else if (r.read_only && parseBool(r.read_only) === null) { keep('read_only', r.read_only); lockWhen = r.read_only; } // FHIR cannot lock a question by a condition: it is hidden while the condition holds, below
      if (c.scalar === 'calculate' && !label) item.text = r.name;
      if (c.scalar === 'calculate') item.type = types.get(r.name).type;
      if (types.get(r.name)?.madeBoolean) { item.type = 'boolean'; delete item.answerOption; }
      if (['image', 'audio', 'video'].includes(c.scalar)) extensions.push(ext(FHIR.mimeType, 'Code', { image: 'image/*', audio: 'audio/*', video: 'video/*' }[c.scalar]));
      if (c.scalar === 'acknowledge') item.text = label || r.name;
      if (hiddenType) item.type = hiddenType;
      if (saidType(r, c)) item.type = saidType(r, c);
      if (!hiddenType && ['barcode', 'hidden', 'calculate', 'range', 'acknowledge', 'image', 'audio', 'video', 'file', 'int'].includes(c.scalar) || c.fhirType === 'open-choice') keep('type', r.type);
      keep('appearance', look ? look.own : r.appearance);
      if (!computedList) keep('choice_filter', r.choice_filter);
      if (!computedList && r.choice_filter && c.list !== undefined && lists.has(c.list)) { // the options a filter offers: answer-option toggles, one per distinct condition
        const toggles = choiceToggles(r.choice_filter, lists.get(c.list), { typeOf, repeatChain: chains.get(r) });
        if (toggles) {
          for (const { expression, codes } of toggles) {
            extensions.push({ url: FHIR.answerOptionsToggleExpression, extension: [
              ...codes.map((code) => ({ url: 'option', valueCoding: { ...(types.get(r.name)?.systems?.get(code) ? { system: types.get(r.name).systems.get(code) } : {}), code, display: pick(lists.get(c.list).find((o) => String(o.name) === code) || {}, 'label', lang) || code } })),
              { url: 'expression', valueExpression: { language: 'text/fhirpath', expression } },
            ] });
          }
          keep('choice_filter_toggles', JSON.stringify(toggles)); // what the filter became: the export writes the filter back only while the toggles still say that
          note('info', r.__row, r.name, `choice_filter "${r.choice_filter}" is applied: each option is offered while its condition holds.`);
        } else note('warning', r.__row, r.name, `choice_filter "${r.choice_filter}" could not be converted: it is kept but all choices are always offered.`);
      }
      keep('parameters', r.parameters);

      if (unit?.list && unit.start && !(lists.get(unit.list) || []).some((o) => String(o.name) === unit.start)) {
        note('warning', r.__row, r.name, `The unit "${unit.start}" that "${r.name}" starts with is not in its list any more, so it starts without a unit.`);
        unit.start = '';
      }
      const startOf = (of) => unitAtStart([...(look?.extension ?? []), ...(of?.list ? optionsOf(of.list).map((o) => ({ url: FHIR.unitOption, valueCoding: o.valueCoding })) : [])], of?.start);
      // the whole of what the cell says in short, while the question can still hold it
      const keptValues = initial?.values && (!unit || initial.unit === unit.start) && initial.values.every((v) => holdsValue(item.type, v)) && (item.repeats || initial.values.length === 1) ? initial.values : null;
      if (keptValues) item.initial = keptValues;
      if (initial?.expression) extensions.push({ url: FHIR.initialExpression, valueExpression: { language: initial.language || 'text/fhirpath', expression: initial.expression } });

      // default
      if (r.default && !keptValues && !(initial?.expression && initial.at === 'default')) {
        if (computedList) item.initial = r.default.split(/\s+/).map((valueString) => ({ valueString }));
        else if ((item.type === 'choice' || item.type === 'open-choice') && item.answerOption) {
          const wanted = new Set(r.default.split(/\s+/));
          let any = false;
          for (const o of item.answerOption) if (wanted.has(o.valueCoding.code)) { o.initialSelected = true; any = true; }
          if (!any) { keep('default', r.default); unconverted.push('default'); }
          else if ([...wanted].some((w) => !item.answerOption.some((o) => o.valueCoding.code === w))) note('warning', r.__row, r.name, `default "${r.default}" names a choice that is not in the list; only the others are kept.`);
        } else if ((c.fhirType === 'date' || c.fhirType === 'dateTime') && r.default === TODAY) {
          extensions.push({ url: FHIR.initialExpression, valueExpression: { language: 'text/fhirpath', expression: TODAY } });
        } else {
          const ast = parseExpr(r.default);
          const dynamic = isExpression(ast);
          const fp = dynamic ? toFhirPath(ast, { typeOf, self: r.name, noRepeatRefs: true }) : null;
          const v = dynamic ? null : initialFor(item.type, r.default); // an expression that cannot be converted is not a literal answer
          if (fp) { keep('default', r.default); extensions.push({ url: FHIR.initialExpression, valueExpression: { language: 'text/fhirpath', expression: fp } }); }
          else if (v) {
            item.initial = [v];
            if (v.valueQuantity) Object.assign(v.valueQuantity, startOf(unit));
            if (/T[\d:.]+$/.test(v.valueDateTime ?? '')) note('info', r.__row, r.name, `default "${r.default}" has no time zone, which FHIR asks for with a time.`);
          }
          else { keep('default', r.default); unconverted.push('default'); note('warning', r.__row, r.name, `default "${r.default}" is kept but not applied.`); }
        }
      }
      if (item.type === 'quantity' && !r.default && !keptValues && unit?.start) item.initial = [{ valueQuantity: startOf(unit) }]; // a unit chosen before the number

      // calculation
      const keptCalc = !r.calculation && keptFor(r[KEPT.calculation], '', r);
      if (keptCalc) extensions.push({ url: FHIR.calculatedExpression, valueExpression: { language: keptCalc.language || 'text/fhirpath', expression: keptCalc.expression } });
      if (r.calculation && c.scalar !== 'note' && !(initial?.expression && initial.at === 'calculation')) {
        const kept = keptFor(r[KEPT.calculation], r.calculation, r);
        const fp = kept?.expression ?? toFhirPath(parseExpr(r.calculation), { typeOf, self: r.name, yesNo: types.get(r.name)?.madeBoolean });
        keep('calculation', r.calculation);
        if (fp) extensions.push({ url: FHIR.calculatedExpression, valueExpression: { language: kept?.language || 'text/fhirpath', expression: fp } });
        else { unconverted.push('calculation'); note('warning', r.__row, r.name, `calculation "${r.calculation}" is kept but could not be converted to FHIRPath.`); }
      }

      // constraint → questionnaire-constraint (an empty answer passes, as in XLSForm)
      if (rules) {
        extensions.push(...rules.extensions);
        if (rules.maxLength) item.maxLength = rules.maxLength;
        // limits alone have no rule to say the message: it is kept for the file
        if (rules.limitsOnly && !rules.foreign && r.constraint) keep('limits_message', pick(r, 'constraint_message', lang));
        if (rules.unsplit) note('warning', r.__row, r.name, 'The constraint message stands for several rules, so its edit is not applied to them: edit their messages in the builder.');
        if (rules.foreign) { keep('constraint', rules.foreign.text); keep('constraint_message', rules.foreign.message); unconverted.push('constraint'); }
      } else if (r.constraint && c.scalar !== 'note') {
        const fp = constraintPath(r.name, parseExpr(r.constraint), { typeOf });
        keep('constraint', r.constraint);
        keep('constraint_message', pick(r, 'constraint_message', lang));
        if (fp) {
          extensions.push({ url: FHIR.constraint, extension: [
            { url: 'key', valueId: constraintKey(r.name) },
            { url: 'severity', valueCode: 'error' },
            { url: 'expression', valueString: fp },
            ...(pick(r, 'constraint_message', lang) ? [{ url: 'human', valueString: pick(r, 'constraint_message', lang) }] : []),
          ] });
        } else { unconverted.push('constraint'); note('warning', r.__row, r.name, `constraint "${r.constraint}" is kept but could not be converted to FHIRPath.`); }
      }
    }

    const asQuestion = item.type !== 'group' && item.type !== 'display'; // only a question takes its messages back from the stored text; groups and notes keep the columns as extras
    if (isTrue(r.required) && item.type !== 'display') { item.required = true; if (asQuestion) keep('required_message', pick(r, 'required_message', lang)); }
    else if (r.required && parseBool(r.required) === null) {
      keep('required', r.required); if (asQuestion) keep('required_message', pick(r, 'required_message', lang));
      const fp = item.type === 'display' || item.type === 'group' || item.readOnly ? null : requiredWhenPath(r.name, parseExpr(r.required), { typeOf, repeatChain: chains.get(r) });
      if (fp) { // FHIR has no required-when: a rule that fails while the condition holds and the question is empty
        extensions.push({ url: FHIR.constraint, extension: [
          { url: 'key', valueId: requiredKey(r.name) },
          { url: 'severity', valueCode: 'error' },
          { url: 'expression', valueString: fp },
          { url: 'human', valueString: pick(r, 'required_message', lang) || 'This question is required.' },
        ] });
        note('info', r.__row, r.name, `required "${r.required}" is applied as a rule: the question must be answered while the condition holds (it is not marked required).`);
      } else {
        unconverted.push('required');
        note('warning', r.__row, r.name, `required "${r.required}" is a condition, which FHIR cannot hold: it is kept but the question is optional.`);
      }
    }

    let keptRelevant = keptFor(r[KEPT.relevant], r.relevant, r);
    const keptWhen = keptRelevant?.enableWhen;
    if (keptWhen !== undefined && !(Array.isArray(keptWhen) && keptWhen.every((w) => typeof w?.question === 'string'))) {
      note('warning', r.__row, r.name, `The condition of "${r.name}" kept in the file cannot be read.`);
      keptRelevant = null;
    }
    // a question read by a kept rule may have got another type: the text is read then
    if (keptRelevant?.enableWhen?.some((w) => !answersOf(w, typeOf(fileNames.get(w.question) ?? w.question)))) keptRelevant = null;
    if (keptRelevant) {
      if (r.relevant) keep('relevant', r.relevant);
      if (keptRelevant.enableWhen) item.enableWhen = keptRelevant.enableWhen;
      if (keptRelevant.enableBehavior) item.enableBehavior = keptRelevant.enableBehavior;
      if (keptRelevant.expression) extensions.push({ url: FHIR.enableWhenExpression, valueExpression: { language: keptRelevant.language || 'text/fhirpath', expression: keptRelevant.expression } });
    } else if (r.relevant) {
      const parsedRelevant = toEnableWhen(parseExpr(r.relevant), { typeOf });
      keep('relevant', r.relevant);
      if (parsedRelevant) {
        item.enableWhen = parsedRelevant.enableWhen;
        if (parsedRelevant.enableBehavior) item.enableBehavior = parsedRelevant.enableBehavior;
      } else {
        const ast = parseExpr(r.relevant);
        const fp = isBoolean(ast) ? toFhirPath(ast, { typeOf, repeatChain: chains.get(r) }) : null; // a text or number would never read as true in the preview
        if (fp) extensions.push({ url: FHIR.enableWhenExpression, valueExpression: { language: 'text/fhirpath', expression: fp } });
        else { unconverted.push('relevant'); note('warning', r.__row, r.name, `relevant "${r.relevant}" could not be converted to an enableWhen or FHIRPath condition: it is kept but the question is always shown.`); }
      }
    }

    const keptLock = lockWhen ? keptFor(r[KEPT.readOnly], r.read_only, r)?.expression : !r.read_only && keptFor(r[KEPT.readOnly], '', r)?.expression;
    const alwaysLocked = isTrue(r.read_only) && item.type !== 'display' ? keptFor(r[KEPT.readOnly], r.read_only, r)?.expression : null;
    if (alwaysLocked) item._readOnly = { extension: [cqfExpressionExt(alwaysLocked)] };
    else if (keptLock) {
      item.readOnly = false;
      item._readOnly = { extension: [cqfExpressionExt(keptLock)] };
    } else if (lockWhen) { // FHIR's readOnly is yes/no; SDC allows a condition on it (cqf-expression)
      const roAst = parseExpr(lockWhen);
      const roFp = item.type !== 'display' && isBoolean(roAst) ? toFhirPath(roAst, { typeOf, repeatChain: chains.get(r) }) : null; // a note cannot be read-only (que-9)
      if (roFp) {
        const expression = `(${roFp}) ~ true`; // an empty condition does not lock
        item.readOnly = false;
        item._readOnly = { extension: [{ url: FHIR.cqfExpression, valueExpression: { language: 'text/fhirpath', expression } }] };
        keep('read_only_toggle', expression);
        note('info', r.__row, r.name, `read_only "${lockWhen}" is applied: the question is read-only while the condition holds (cqf-expression on readOnly).`);
        if (r.required && parseBool(r.required) !== false) note('warning', r.__row, r.name, `read_only "${lockWhen}" is on a question that is also required: while it is locked and empty the form cannot be completed.`);
      } else {
        unconverted.push('read_only');
        note('warning', r.__row, r.name, `read_only "${lockWhen}" is a condition that could not be converted${item.type === 'display' ? ' (a note cannot be read-only)' : ''}: it is kept but the question is editable.`);
      }
    }

    // columns with no field here (bind::*, media::*, other languages, …) travel as they are
    const hint = pick(r, 'hint', lang);
    const extra = Object.create(null); // a column may be called "constructor" or "__proto__"
    const media = mediaOf(r); // the image, audio or video of the question: questionnaire-itemMedia
    if (media) {
      extensions.push(ext(FHIR.itemMedia, 'Attachment', { contentType: contentTypeOf(media.kind, media.file), url: media.file, title: media.file }));
      keep('media_col', survey.names?.[media.col] ?? media.col);
    }
    for (const [col, v] of Object.entries(r)) {
      if (col === '__row' || v === '' || (media && col === media.col)) continue;
      // a message column whose condition column is empty has nowhere else to go
      const isGroup = c.kind === 'begin-group' || c.kind === 'begin-repeat';
      const orphanMessage = (col === 'required_message' && !(isTrue(r.required) || (r.required && parseBool(r.required) === null))) || (col === 'constraint_message' && !r.constraint);
      const display = item.type === 'display';
      // columns this row's FHIR item has no field for: they travel as they are
      const unmapped = (isGroup && !['type', 'name', 'label', 'hint', 'appearance', 'repeat_count', 'required', 'relevant', 'read_only'].includes(col))
        || (display && ['required', 'required_message', 'read_only', 'hint', 'constraint', 'constraint_message', 'calculation'].includes(col))
        || (!isGroup && col === 'repeat_count') || (c.scalar === 'calculate' && col === 'read_only');
      if (KNOWN_COLUMNS.has(col) && !orphanMessage && !unmapped) continue;
      if (OWN_COLUMNS.has(col)) continue; // the export makes them anew
      const base = col.split('::')[0];
      // a message column is handled (its text goes back to the picked column) only on a question with its condition; elsewhere it stays an extra
      const messageHandled = !isGroup && !display && (base === 'required_message' ? (isTrue(r.required) || (r.required && parseBool(r.required) === null)) : base === 'constraint_message' ? !!r.constraint : true);
      if (['label', 'hint', 'required_message', 'constraint_message'].includes(base) && messageHandled && isShownColumn(r, col, lang) && !(display && col.startsWith('hint'))) continue;
      extra[survey.names?.[col] ?? col] = v;
    }
    if (Object.keys(extra).length) keep('extra', JSON.stringify(extra));
    // the other languages are also the item's translations (and its hint's): the columns stay as they were, the export takes their text from the translations
    const labelTrs = translationsOf(r, 'label', survey.names, lang).filter((x) => Object.hasOwn(extra, x.col));
    const hintTrs = hint && item.type !== 'display' ? translationsOf(r, 'hint', survey.names, lang).filter((x) => Object.hasOwn(extra, x.col)) : [];
    if (labelTrs.length) item._text = { extension: labelTrs.map((x) => translationExt(x.code, x.text)) };
    // the other languages of a rule's message are translations of its `human` text (a plain `required` has no rule to hold them)
    const humanTrs = (base, key) => {
      const trs = translationsOf(r, base, survey.names, lang).filter((x) => Object.hasOwn(extra, x.col));
      const human = extensions.find((e) => e.url === FHIR.constraint && e.extension?.some((x) => x.url === 'key' && x.valueId === key))?.extension.find((x) => x.url === 'human');
      if (!human || !trs.length) return [];
      human._valueString = { extension: trs.map((x) => translationExt(x.code, x.text)) };
      return trs;
    };
    const messageTrs = item.type === 'group' || item.type === 'display' ? [] : [...humanTrs('constraint_message', constraintKey(r.name)), ...humanTrs('required_message', requiredKey(r.name))];
    if (labelTrs.length || hintTrs.length || messageTrs.length) keep('translated_cols', JSON.stringify([...labelTrs, ...hintTrs, ...messageTrs].map((x) => x.col)));
    if (unconverted.length) keep('unconverted', JSON.stringify(unconverted));
    if (noLabel) keep('no_label', '1');
    const hintCol = pickCol(r, 'hint', lang);
    if (item.type === 'display') keep('was_display', '1');
    for (const base of (item.type === 'group' || item.type === 'display') ? [] : ['required_message', 'constraint_message']) {
      const col = pickCol(r, base, lang);
      if (col.includes('::')) keep(base + '_col', JSON.stringify({ col: survey.names?.[col] ?? col, text: r[col] }));
      const m = mirrorColumn(r, base, lang);
      if (m) keep(base + '_mirror', survey.names?.[m] ?? m);
    }
    if (labelCol.includes('::')) keep('label_col', JSON.stringify({ col: survey.names?.[labelCol] ?? labelCol, text: label }));
    if (hintCol.includes('::')) keep('hint_col', JSON.stringify({ col: survey.names?.[hintCol] ?? hintCol, text: hint }));
    // a default-language column that repeats the plain text follows it on export
    for (const [base, text] of [['label', label], ['hint', hint]]) {
      const m = mirrorColumn(r, base, lang);
      if (m && text) keep(base + '_mirror', survey.names?.[m] ?? m);
    }

    dropClearedExclusives(item, r.constraint);
    if (look) restorePresentation(extensions, look);
    if (r[FOLDED]?.unit) {
      const { list } = r[FOLDED].unit;
      if (list) { usedLists.add(list); unitLists.add(list); }
      takeUnits(extensions, list ? optionsOf(list) : []);
    }
    if (extensions.length) item.extension = extensions;
    if (hint && !look?.hint && item.type !== 'display') { // a display item cannot hold a help child: its hint column travels as an extra
      const help = { linkId: helpId(r.name), text: hint, type: 'display', extension: [control('help')], ...(hintTrs.length ? { _text: { extension: hintTrs.map((x) => translationExt(x.code, x.text)) } } : {}) };
      if (item.type === 'group') item.item.unshift(help); else item.item = [help];
    }

    here.push(item);
    lastKey = r.name;
    if (c.kind === 'begin-group' || c.kind === 'begin-repeat') stack.push({ children: item.item, name: r.name });
  }

  const meta = { ...settings }; delete meta.__row; delete meta.version; // the version lives in Questionnaire.version
  const q = { resourceType: 'Questionnaire', title: settings.form_title || opts.title || 'XLSForm import', status: 'draft' };
  if (settings.version) q.version = settings.version;
  q.extension = [...variables];
  applyProperties(q, parsed.properties, issues);
  if (Object.keys(meta).length) q.extension.push(xl('settings', JSON.stringify(meta)));

  // where a label / hint lives when the sheet has no plain column: edited and new text goes there
  const headerOf = (sheet, base) => {
    if (sheet.header.includes(base)) return '';
    const h = (lang && sheet.header.find((x) => x === `${base}::${lang}`)) || sheet.header.find((x) => x.startsWith(base + '::'));
    return h ? (sheet.names?.[h] ?? h) : '';
  };
  const headers = { label: headerOf(survey, 'label'), hint: headerOf(survey, 'hint'), choices_label: headerOf(choices, 'label') };
  // the column order is written back too: which translation a row shows depends on it
  headers.v = 2; // the first release wrote no version: its kept defaults carry no unconverted marker
  headers.survey_order = survey.header.map((h) => survey.names?.[h] ?? h);
  headers.settings_order = Object.keys(settings).filter((k) => k !== '__row');
  headers.choices_order = choices.header.map((h) => choices.names?.[h] ?? h);
  q.extension.push(xl('headers', JSON.stringify(headers)));
  if (skipped.length) q.extension.push(xl('skipped_rows', JSON.stringify(skipped)));

  const extras = Object.create(null); const unused = []; // a list may be called "constructor"; keys must not meet Object.prototype
  for (const r of choices.rows) {
    const list = r['list_name'] ?? r['list name'] ?? '';
    if (r.name === '') continue;
    const shownLabel = pick(r, 'label', lang);
    const labelCol = pickCol(r, 'label', lang);
    const mc = mirrorColumn(r, 'label', lang) ? (choices.names?.[mirrorColumn(r, 'label', lang)] ?? mirrorColumn(r, 'label', lang)) : undefined; // default-language column that repeats the plain label
    const lc = labelCol.includes('::') ? (choices.names?.[labelCol] ?? labelCol) : undefined; // the text came from a translation column: it goes back there
    const more = Object.create(null);
    for (const [col, v] of Object.entries(r)) {
      if (col === '__row' || v === '' || choiceKnown.has(col) || col === mediaColumnOf(r)) continue;
      if (col.startsWith('label::') && isShownColumn(r, col, lang)) continue;
      more[choices.names?.[col] ?? col] = v;
    }
    const tr = translationsOf(r, 'label', choices.names, lang).map((x) => x.col); // these columns are also the option's translations
    if (!list || !usedLists.has(list)) unused.push({ list, name: r.name, label: shownLabel, lc, mc, more, ...(tr.length ? { tr } : {}) });
    else (extras[list] ??= []).push({ name: r.name, lc, mc, more, ...(tr.length && (!unitLists.has(list) || askedLists.has(list)) ? { tr } : {}) }); // in sheet order, so the same name twice stays apart
  }
  if (Object.keys(extras).length || unused.length) q.extension.push(xl('choices', JSON.stringify({ extras, unused })));
  if (!q.extension.length) delete q.extension;
  q.item = root;
  return restoreNames(q, keptNames(survey.rows));
}
