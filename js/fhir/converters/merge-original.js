// ── An edited file beside its stored original: what the format could not hold comes back where nothing was edited ──
// `baseline` is the conversion of an unedited export of the original, `current` the conversion of the file as it is.
// A field of the original comes back only while the file gives the same as the baseline for what it depends on.
import { FHIR } from '../urls/fhir.js';
import { APP_URL } from '../urls/app.js';

// fields that say the same thing as some cells: one of them changed, all of them are the file's
const GROUPS = {
  text: ['text', '_text', 'prefix', '_prefix'],
  choices: ['answerOption', 'answerValueSet', 'answerConstraint', FHIR.answerExpression, FHIR.answerOptionsToggleExpression],
  condition: ['enableWhen', 'enableBehavior', FHIR.enableWhenExpression, 'disabledDisplay'],
  rules: ['maxLength', FHIR.constraint, FHIR.minValue, FHIR.maxValue, FHIR.minLength, FHIR.regex, FHIR.maxDecimalPlaces],
  value: ['readOnly', '_readOnly', FHIR.initialExpression, FHIR.calculatedExpression],
  repeat: ['repeats', FHIR.minOccurs, FHIR.maxOccurs],
};
const GROUP_OF = new Map(Object.entries(GROUPS).flatMap(([name, fields]) => fields.map((f) => [f, name])));
// no cell says anything about these: they stay with the question
const WITH_THE_QUESTION = new Set(['code', 'definition', FHIR.designNote]);
// these depend on the kind of question only
const WITH_THE_TYPE = new Set([FHIR.sliderStepValue, FHIR.referenceResource, FHIR.referenceProfile, FHIR.referenceFilter,
  FHIR.unitValueSet, FHIR.mimeType, FHIR.maxSize, FHIR.signatureRequired, FHIR.observationExtract, FHIR.isSubject]);
const SURVIVE_A_NEW_TYPE = new Set(['text', 'condition']);
// what REDCap and ODM know the question by: their exporters check it against the question themselves
const SOURCE_NOTES = [APP_URL.redcapNs, APP_URL.odmNs];

const stable = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
export const same = (a, b) => stable(a) === stable(b);
const isHelp = (i) => i.type === 'display' && !!i.extension?.some((e) => e.url === FHIR.itemControl && e.valueCodeableConcept?.coding?.some((k) => k.code === 'help'));
const XLSFORM_NOTES = (url) => url.startsWith(APP_URL.xlsformNs); // the importer's own notes are always the file's

export const EXTENSION = 'ext:'; // marks a unit made of extensions: a url need not look different from a field name
const plain = (unit) => (unit.startsWith(EXTENSION) ? unit.slice(EXTENSION.length) : unit);

/** A node as [unit, value] pairs in its own order; an extension url (a variable: its name) is one unit. */
export function unitsOf(node, skip, isBookkeeping = XLSFORM_NOTES) {
  const out = new Map();
  for (const [key, value] of Object.entries(node)) {
    if (skip.has(key)) continue;
    if (key !== 'extension') { out.set(key, value); continue; }
    for (const e of value) {
      if (isBookkeeping(e.url)) continue;
      const unit = EXTENSION + (e.url === FHIR.variable ? `${e.url}#${e.valueExpression?.name}` : e.url);
      if (!out.has(unit)) out.set(unit, []);
      out.get(unit).push(e);
    }
  }
  return out;
}

/** The units of both, in the original's order; one only the file has follows what it follows there. */
function inOrder(from, now) {
  const units = [...from.keys()];
  let after = -1;
  for (const unit of now.keys()) {
    const at = units.indexOf(unit);
    if (at >= 0) after = at; else units.splice(++after, 0, unit);
  }
  return units;
}

/** The node with every unit taken from `original` where `restores(unit)`, else from `current`. */
export function assemble(original, current, restores, skip, isBookkeeping = XLSFORM_NOTES) {
  const from = unitsOf(original, skip, isBookkeeping);
  const now = unitsOf(current, skip, isBookkeeping);
  const node = {};
  const extension = [];
  for (const unit of inOrder(from, now)) {
    const value = (restores(unit) ? from : now).get(unit);
    if (value === undefined) continue;
    if (unit.startsWith(EXTENSION)) extension.push(...value); else node[unit] = value;
  }
  extension.push(...(current.extension || []).filter((e) => isBookkeeping(e.url)));
  if (extension.length) node.extension = extension;
  return node;
}

// the importer's note of a default it could not apply: an edit of that cell is an edit of the initial value
const unapplied = (node) => node.extension?.find((e) => e.url === APP_URL.xlsformNs + 'default')?.valueString;
// a url is written as text, and reads back as a string
const asUrl = (initial) => initial.map((v) => (v.valueString === undefined ? v : { valueUri: v.valueString }));

export const ITEM_SKIP = new Set(['item', 'linkId']);
export const own = (item) => ({ ...item, item: (item.item || []).filter(isHelp) }); // a question without its questions; the help is the hint of its row
export const nameOfUnit = (unit) => plain(unit).split(/[/#]/).filter(Boolean).at(-1);

function mergeItem(original, baseline, current, lost) {
  const help = (item) => (item.item || []).filter(isHelp);
  if (same(own(baseline), own(current))) return { node: original, help: help(original) }; // the row is as exported

  const was = unitsOf(baseline, ITEM_SKIP);
  const now = unitsOf(current, ITEM_SKIP);
  const from = unitsOf(original, ITEM_SKIP);
  const unchanged = (unit) => same(was.get(unit), now.get(unit));
  const groupUnchanged = (group) => GROUPS[group].every((field) => unchanged(field) && unchanged(EXTENSION + field));
  const sameType = unchanged('type') && groupUnchanged('repeat');
  // what computes the value; read_only says nothing about its type
  const sameSource = [FHIR.initialExpression, FHIR.calculatedExpression].every((url) => unchanged(EXTENSION + url));
  const sameDefault = unchanged('initial') && unapplied(baseline) === unapplied(current);
  // the original's type: url, reference and quantity are text in the file, so a new default is read as a string
  const typeBack = sameType && groupUnchanged('choices') && sameSource && (now.get('initial') === undefined || sameDefault || (from.get('type') === 'url' && now.get('initial').every((v) => !/\s/.test(v.valueString ?? ''))));
  const originalType = typeBack || now.get('type') === from.get('type');
  const restores = (unit) => {
    const name = plain(unit);
    const group = GROUP_OF.get(name);
    if (name === 'initial') return sameType && originalType && sameDefault && groupUnchanged('choices') && sameSource;
    if (name === 'type') return typeBack;
    if (WITH_THE_QUESTION.has(name) || SOURCE_NOTES.some((ns) => name.startsWith(ns))) return true;
    if (WITH_THE_TYPE.has(name)) return sameType && originalType && unchanged(unit);
    if (group) return (sameType || SURVIVE_A_NEW_TYPE.has(group)) && groupUnchanged(group);
    return (was.has(unit) || now.has(unit)) && unchanged(unit); // an unknown field comes back with an untouched row only
  };
  // named: what the file could not hold and does not come back (an edit of the person is not a loss)
  const fields = [...from.keys()].filter((u) => from.get(u) !== false && !restores(u) && !same(from.get(u), was.get(u)));
  if (fields.length) lost.push({ linkId: original.linkId, fields: fields.map(nameOfUnit) });
  const helpKept = same(help(baseline), help(current));
  if (!helpKept && !same(help(original), help(baseline))) lost.push({ linkId: original.linkId, fields: ['help text'] });
  const node = assemble(original, current, restores, ITEM_SKIP);
  if (node.type === 'url' && node.initial && !restores('initial')) node.initial = asUrl(node.initial);
  return { node, help: help(helpKept ? original : current) };
}

const isRowHelp = (item, parent) => !!parent && isHelp(item); // a help text of its own has a row of its own

/** linkId → { item, parent }, leaving out the help texts of rows and the names used twice. */
function byLinkId(items, parent = null, out = new Map(), twice = new Set()) {
  for (const i of items || []) {
    if (!isRowHelp(i, parent)) { if (out.has(i.linkId)) twice.add(i.linkId); out.set(i.linkId, { item: i, parent }); }
    byLinkId(i.item, i, out, twice);
  }
  if (!parent) for (const id of twice) out.delete(id);
  return out;
}

/** → the questionnaire; `issues` gets a note for each question whose hidden data did not come back.
 *  `merge`: how the format merges one question; `isBookkeeping`: the extensions that are always the file's. */
export function mergeOriginal(original, baseline, current, issues = [], { merge = mergeItem, isBookkeeping = XLSFORM_NOTES } = {}) {
  const originals = byLinkId(original.item);
  const baselines = byLinkId(baseline.item);
  const lost = [];
  const helps = [];

  const walk = (items, parent) => {
    const out = [];
    let open = new Map(); // the last item of the list and what was put back under it
    for (const item of (items || []).filter((i) => !isRowHelp(i, parent))) {
      const { item: o, parent: from } = originals.get(item.linkId) || {};
      const b = baselines.get(item.linkId)?.item;
      const { node, help } = o && b ? merge(o, b, item, lost) : { node: item, help: (item.item || []).filter(isHelp) };
      const merged = { ...node, linkId: item.linkId };
      delete merged.item;
      const children = walk(item.item, item);
      if (children.length || (o?.item && !o.item.length)) merged.item = children;
      if (help.length) helps.push({ node: merged, help, o });
      // XLSForm cannot nest under a question: what follows its question goes back under it
      const above = from && from.type !== 'group' ? open.get(from.linkId) : undefined;
      if (above) (above.item ??= []).push(merged); else out.push(merged);
      if (!above && o) open = new Map(); // a row added in the file does not end what is under a question
      open.set(merged.linkId, merged);
    }
    return out;
  };

  const skip = new Set(['item']);
  const was = unitsOf(baseline, skip, isBookkeeping);
  const now = unitsOf(current, skip, isBookkeeping);
  const unchanged = (unit) => same(was.get(unit), now.get(unit));
  const q = same({ ...baseline, item: null }, { ...current, item: null }) ? { ...original } : assemble(original, current, unchanged, skip, isBookkeeping);
  q.item = walk(current.item, null);
  // a help text goes back to its place among the questions under its item
  for (const { node, help, o } of helps) {
    const at = new Map((o?.item || []).map((c, n) => [c.linkId, n]));
    const children = node.item ?? [];
    for (const h of help) children.splice(Math.min(at.get(h.linkId) ?? 0, children.length), 0, h);
    node.item = children;
  }
  const byId = new Map();
  for (const { linkId, fields } of lost) byId.set(linkId, [...(byId.get(linkId) ?? []), ...fields]);
  for (const [linkId, fields] of byId) issues.push({ severity: 'warning', nodeId: linkId, message: `"${linkId}" was edited, so this was not restored from the original: ${fields.join(', ')}.` });
  // a question is found by its name: what a renamed one had stays behind
  const present = byLinkId(current.item);
  const gone = [...originals.keys()].filter((id) => !present.has(id));
  if (gone.length && [...present.keys()].some((id) => !originals.has(id))) {
    issues.push({ severity: 'warning', nodeId: '', message: `Not found in the file by name (renamed or removed), so nothing of the original was restored for: ${gone.join(', ')}.` });
  }
  // of the form itself: what the file could not hold, and the translations an edited text drops
  const from = unitsOf(original, skip, isBookkeeping);
  const result = unitsOf(q, skip, isBookkeeping);
  const dropped = [...from.keys()].filter((u) => !result.has(u) && (u.startsWith('_') || !same(from.get(u), was.get(u))));
  if (dropped.length) issues.push({ severity: 'warning', nodeId: '', message: `The form was edited, so this was not restored from the original: ${dropped.map(nameOfUnit).join(', ')}.` });
  return q;
}
