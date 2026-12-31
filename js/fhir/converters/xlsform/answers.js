// ── Answers one row cannot hold: a question asked again and again is a repeat of its own, a quantity a number beside its unit ──
// The column fhir_type says what such rows are; foldRows() makes one question of them again.
import { FHIR } from '../../urls/fhir.js';
import { codingAsUnit, fixedUnit, unitsOf } from '../units.js';
import { answerPath } from '../formula/to-fhirpath.js';
import { classifyType, MAX_FIXED_REPEAT } from './types.js';
import { KEPT } from './kept.js';

export const TYPE_COLUMN = 'fhir_type';
export const SYSTEM_COLUMN = 'fhir_system';
const ENTRIES = 'entries';
const UNIT = 'unit';
export const AFTER = Symbol('after'); // the row a kept row is written behind, when it is not this one
export const FOLDED = Symbol('folded'); // what the rows beside a question said: { count?, unit? }

const find = (item, url) => item.extension?.find((e) => e.url === url);
const isHidden = (item) => !!(find(item, FHIR.hidden) || find(item, FHIR.hiddenSdc));
const isComputed = (item) => !!find(item, FHIR.calculatedExpression);
const isPicked = (item) => ['choice', 'open-choice'].includes(item.type);

/** Is each answer an entry of a repeat? A list of options holds several by itself; ODK would ask for the entries of a hidden or computed one. */
export const hasEntries = (item, isList) => !!item.repeats && !['group', 'display'].includes(item.type) && !(isPicked(item) && isList) && !isHidden(item) && !isComputed(item);
/** Is the unit asked beside the number? One unit is said in the hint. */
export const asksUnit = (item) => item.type === 'quantity' && !fixedUnit(item) && !isHidden(item) && !isComputed(item);

const safe = (id) => { const s = String(id).replace(/[^A-Za-z0-9_.-]/g, '_'); return /^[A-Za-z_]/.test(s) ? s : `q_${s}`; };
/** Names for the rows beside the questions: linkId → { entries?, unit? }. `taken`: the names in use, in lower case. */
export function namesBeside(items, taken, isList) {
  const out = new Map();
  const nameFor = (id, suffix) => {
    const base = `${safe(id)}_${suffix}`;
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base}_${n}`;
    taken.add(name.toLowerCase());
    return name;
  };
  const walk = (list) => {
    for (const item of list || []) {
      if (typeof item.linkId === 'string' && item.linkId) {
        const entries = hasEntries(item, isList(item)), unit = asksUnit(item);
        if (entries || unit) out.set(item.linkId, { ...(entries ? { entries: nameFor(item.linkId, ENTRIES) } : {}), ...(unit ? { unit: nameFor(item.linkId, UNIT) } : {}) });
      }
      walk(item.item);
    }
  };
  walk(items);
  return out;
}

/** What a formula has to know of a question of this FHIR type, beside its type. */
export function typeFacts(type) {
  if (type === 'quantity') return { type: 'decimal', quantity: true };
  if (type === 'reference') return { type: 'string', reference: true };
  return type === 'url' ? { type, uri: true } : { type };
}
const referencePath = (name) => `${answerPath(name)}.first().valueReference.reference`;

/** Tells the formulas which rows hold an answer. */
export function describeAnswers(items, types, names) {
  for (const item of items || []) {
    const q = types.get(item.linkId);
    if (q && ['quantity', 'reference', 'url'].includes(item.type)) Object.assign(q, typeFacts(item.type));
    if (q?.reference) q.path = referencePath(item.linkId);
    const { entries, unit } = names.get(item.linkId) ?? {};
    if (unit) {
      const field = unitsOf(item).length ? 'code' : 'unit';
      q.parts = { [field]: unit };
      types.set(unit, { type: 'string', repeats: false, inRepeat: q.inRepeat, chain: q.chain, parents: q.parents, codes: [], ...(entries ? { shape: ENTRIES } : {}) });
    }
    if (entries) for (const name of [item.linkId, unit]) if (name) Object.assign(types.get(name), { repeats: false, shape: ENTRIES, inRepeat: true, chain: [...q.chain.filter((g) => g !== entries), entries] });
    if (entries) types.set(entries, { type: 'group', repeats: true, inRepeat: q.chain.length > 1, chain: q.chain.slice(0, -1), parents: q.parents });
    describeAnswers(item.item, types, names);
  }
}

// ── writing ──
const plain = (o) => Object.assign(Object.create(null), o); // a column may be called "constructor"
const LABEL = /^label(::|$)/i;
/** The rows of a question, from its own `row`: a repeat around it, the unit after it. */
export function spread(row, item, { entries, unit } = {}, { unitType, unitLabel, unitDefault }) {
  const rows = [row];
  const relevant = Object.fromEntries(['relevant', KEPT.relevant].filter((c) => row[c]).map((c) => [c, row[c]]));
  if (unit) {
    const labels = Object.fromEntries(Object.entries(row).filter(([c, v]) => LABEL.test(c) && v).map(([c, v]) => [c, `${v} (unit)`]));
    rows.push(plain({ type: unitType, name: unit, ...(Object.keys(labels).length ? labels : { label: `${unitLabel} (unit)` }), required: row.required || `\${${item.linkId}} != ''`, relevant: entries ? '' : row.relevant || '', read_only: row.read_only || '', default: unitDefault || '', [TYPE_COLUMN]: UNIT }));
  }
  if (entries) {
    for (const column of Object.keys(relevant)) row[column] = '';
    const labels = Object.fromEntries(Object.entries(row).filter(([c, v]) => LABEL.test(c) && v));
    const count = entryCount(item);
    rows.unshift(plain({ type: 'begin repeat', name: entries, ...labels, ...relevant, ...(count ? { repeat_count: String(count) } : {}), [TYPE_COLUMN]: ENTRIES }));
    rows.push(plain({ type: 'end repeat', name: entries }));
  }
  if (rows.length > 1) { row[AFTER] = null; rows.at(-1)[AFTER] = item.linkId; }
  return rows;
}
const occurs = (item, url) => find(item, url)?.valueInteger;
/** A fixed number of answers, else undefined. */
export function entryCount(item) {
  const min = occurs(item, FHIR.minOccurs);
  return min >= 1 && min <= MAX_FIXED_REPEAT && min === occurs(item, FHIR.maxOccurs) ? min : undefined;
}
export const unitOption = (u) => ({ name: String(u.code ?? u.display), label: String(u.display ?? u.code), ...(u.system ? { system: u.system } : {}) });
/** The unit a quantity starts with, as its option (or text). */
export function startingUnit(item) {
  const q = item.initial?.[0]?.valueQuantity;
  const said = q?.code ?? q?.unit;
  if (said === undefined) return '';
  const units = unitsOf(item);
  if (!units.length) return String(said);
  const found = units.find((u) => [u.code, u.display].includes(said));
  return found ? unitOption(found).name : '';
}

// ── reading ──
/** The FHIR type a row says it holds, where its XLSForm type can hold it. */
export function saidType(row, c) {
  const said = row[TYPE_COLUMN];
  if (c.scalar === 'text') return ['url', 'reference'].includes(said) ? said : null;
  return (c.scalar === 'decimal' || c.scalar === 'calculate') && said === 'quantity' ? said : null;
}
const isQuantity = (row) => !!row && saidType(row, classifyType(row.type)) === 'quantity';
const sameCell = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();

/** The survey rows with the rows of one question made one again; what they said is under FOLDED. */
export function foldRows(rows, note) {
  const units = [];
  for (const r of rows) {
    if (r[TYPE_COLUMN] !== UNIT) { units.push(r); continue; }
    const main = units.at(-1);
    const c = classifyType(r.type);
    const holds = c.scalar === 'text' || (c.kind === 'item' && c.fhirType === 'choice' && !c.repeats);
    if (!isQuantity(main) || main[FOLDED]?.unit || !holds) {
      units.push({ ...r, [TYPE_COLUMN]: '' });
      note('warning', r.__row, r.name, `"${r.name}" was the unit of a quantity. ${holds ? 'Its number is not right before it any more' : 'Its type was changed'}, so it is a question of its own.`);
      continue;
    }
    if (!sameCell(r.relevant, main.relevant)) note('warning', r.__row, r.name, `"${r.name}" is the unit of "${main.name}" and is shown with it: its own relevant is not taken.`);
    if (r.constraint || r.calculation) note('warning', r.__row, r.name, `"${r.name}" is the unit of "${main.name}": its constraint or calculation is not taken.`);
    units[units.length - 1] = { ...main, [FOLDED]: { unit: { name: r.name, list: c.list, start: String(r.default ?? '').trim() } } };
  }
  const out = [];
  for (let i = 0; i < units.length; i++) {
    const [open, q, end] = units.slice(i, i + 3);
    if (open[TYPE_COLUMN] !== ENTRIES || classifyType(open.type).kind !== 'begin-repeat') { out.push(open); continue; }
    const c = classifyType(q?.type);
    if (c.kind !== 'item' || c.repeats || c.scalar === 'note' || c.scalar === 'calculate' || classifyType(end?.type).kind !== 'end-repeat') {
      out.push({ ...open, [TYPE_COLUMN]: '' });
      note('warning', open.__row, open.name, `"${open.name}" held the answers of one question. It holds something else now, so it is a repeating group.`);
      continue;
    }
    if (Object.entries(open).some(([column, v]) => v !== '' && LABEL.test(column) && !sameCell(v, q[column])) || ['hint', 'appearance', 'required', 'read_only'].some((column) => open[column])) {
      note('warning', open.__row, open.name, `The repeat "${open.name}" holds the answers of "${q.name}": the text and settings of the question are used, not those of the repeat.`);
    }
    out.push({ ...q, ...conditionOf(open, q), [FOLDED]: { ...q[FOLDED], entries: true, count: String(open.repeat_count ?? '').trim() } });
    i += 2;
  }
  return out;
}

/** The condition of the repeat, and one the question got in the file. */
function conditionOf(open, q) {
  if (q.relevant) return { relevant: open.relevant ? `(${open.relevant}) and (${q.relevant})` : q.relevant };
  let kept = '';
  try {
    const was = JSON.parse(open[KEPT.relevant] || 'null');
    if (was?.row === open.name) kept = JSON.stringify({ ...was, row: q.name });
  } catch { /* not ours */ }
  return { relevant: open.relevant ?? '', [KEPT.relevant]: kept };
}

/** What a formula of the file may call the unit of a quantity. */
export const unitFacts = (name, { list }, repeats) => (repeats ? { type: 'string', repeats: true } : { type: 'string', path: `${answerPath(name)}.first().valueQuantity.${list ? 'code' : 'unit'}` });
export const referenceFacts = (name) => ({ path: referencePath(name) });

/** The unit of a starting value: the option chosen at the start, or the only unit. */
export function unitAtStart(extensions, start) {
  const item = { extension: extensions };
  const units = unitsOf(item);
  const found = start === undefined ? fixedUnit(item) : units.find((u) => unitOption(u).name === start) ?? (start ? { display: start } : null);
  return found ? codingAsUnit(found) : {};
}

/** The units of the list in place of the kept ones, unless it still says the same. */
export function takeUnits(extensions, options) {
  const kept = unitsOf({ extension: extensions }).map(unitOption);
  const now = options.map((o) => unitOption(o.valueCoding));
  if (JSON.stringify(kept) === JSON.stringify(now)) return;
  const rest = extensions.filter((e) => e.url !== FHIR.unitOption);
  extensions.splice(0, extensions.length, ...rest, ...options.map((o) => ({ url: FHIR.unitOption, valueCoding: { ...(o.valueCoding.system ? { system: o.valueCoding.system } : {}), code: o.valueCoding.code, display: o.valueCoding.display } })));
}

/** code → code system of a list of options (the first of a code used twice). */
export function systemsIn(options) {
  const out = new Map();
  for (const { valueCoding: c } of options || []) if (c?.code !== undefined && !out.has(String(c.code))) out.set(String(c.code), c.system);
  return out;
}
