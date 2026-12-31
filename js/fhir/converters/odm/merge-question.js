// ── One question of an edited ODM file over what the original says of it ──
// The file says a setting: it was edited or not. It cannot say it: the setting stays with its question.
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';
import { assemble, EXTENSION, ITEM_SKIP, nameOfUnit, own, same, unitsOf } from '../merge-original.js';
import { isHelp } from '../help-item.js';
import { optionCode } from './answers.js';
import { linkIdsOf } from './xpath.js';

const ext = (url) => EXTENSION + url;
const note = (name) => ext(APP_URL.odmNs + name);
// what one edit changes together
const GROUPS = [
  ['text', '_text'],
  ['enableWhen', 'enableBehavior', ext(FHIR.enableWhenExpression), note('condition')],
  ['readOnly', '_readOnly', ext(FHIR.initialExpression), ext(FHIR.calculatedExpression), note('method')],
  [ext(FHIR.hidden), ext(FHIR.hiddenSdc)],
  [ext(FHIR.unit), ext(FHIR.unitOption)],
  ['repeats', ext(FHIR.minOccurs), ext(FHIR.maxOccurs)],
];
const GROUP_OF = new Map(GROUPS.flatMap((units) => units.map((unit) => [unit, units])));
const FORMULAS = [...GROUPS[1], ...GROUPS[2], ext(FHIR.constraint)];
// what a question of another type can have as well
const OF_ANY_TYPE = new Set([...GROUPS[0], ...GROUPS[1], ...GROUPS[3], 'prefix', '_prefix', 'code', 'definition', 'required', 'readOnly', '_readOnly', 'disabledDisplay', ext(FHIR.designNote), ext(FHIR.supportLink), ext(FHIR.shortText)]);
const RULE = ext(FHIR.constraint);
const CHECKS = note('rangechecks');
const NOTES = ['item', 'itemgroup', 'formdef', 'codelist'].map(note);
const FORMULA_NOTES = { [note('method')]: 'calculation', [note('condition')]: 'condition' };
const FORMULA_NOTE_URLS = [...Object.keys(FORMULA_NOTES), CHECKS].map((unit) => unit.slice(EXTENSION.length));
const TEXT = ['string', 'text'];
const isChoice = (type) => type === 'choice' || type === 'open-choice';

const noteOf = (units, unit) => { try { return JSON.parse(units.get(unit)?.[0]?.valueString); } catch { return undefined; } };
const formulaOf = (units, unit) => { const n = noteOf(units, unit); return n && [n.def?.formal, n.whole?.formal, n.start]; };

/** Every linkId that FHIR content names. */
export function namedIn(value) {
  const out = new Set();
  const walk = (v, key) => {
    if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === 'object') { if (v.url === 'expression') walk(v.valueString, 'expression'); for (const [k, x] of Object.entries(v)) walk(x, k); }
    else if (key === 'question') out.add(v);
    else if (key === 'expression' && typeof v === 'string') for (const id of linkIdsOf(v) ?? []) out.add(id);
  };
  walk(value);
  return out;
}

/** The elements of a list that the file has as they were, as the original says them. */
function eachBack(o, b, c, keyOf = (x) => x) {
  if (!o || !b || !c || o.length !== b.length) return c;
  const left = b.map((x, i) => [keyOf(x), o[i]]);
  return c.map((x) => { const at = left.findIndex(([was]) => same(was, keyOf(x))); return at < 0 ? x : left.splice(at, 1)[0][1]; });
}

const chosen = (options) => options.filter((a) => a.initialSelected).map(optionCode);
const rankOf = (option) => (option.valueCoding?.extension ?? option.extension)?.find((e) => e.url === FHIR.ordinalValue)?.valueDecimal;
const withRank = (extension, rank) => [...(extension ?? []).filter((e) => e.url !== FHIR.ordinalValue), ...(rank === undefined ? [] : [{ url: FHIR.ordinalValue, valueDecimal: rank }])];
/** An option of the original with what the file changed of it. */
function optionNow(o, b, c) {
  const { initialSelected: _, ...rest } = c;
  const { initialSelected: __, ...was } = b;
  if (same(rest, was)) return o;
  const [then, now] = [b.valueCoding, c.valueCoding];
  const { valueString, valueInteger, _valueCoding, valueCoding = { code: optionCode(o) }, ...out } = o; // eslint-disable-line no-unused-vars
  const coding = { ...valueCoding };
  if (o.valueCoding === undefined || then.display !== now.display) coding.display = now.display;
  if (then.system !== now.system) { if (now.system === undefined) delete coding.system; else coding.system = now.system; }
  if (rankOf(b) !== rankOf(c)) {
    if (out.extension) { out.extension = withRank(out.extension, undefined); if (!out.extension.length) delete out.extension; }
    coding.extension = withRank(coding.extension, rankOf(c));
    if (!coding.extension.length) delete coding.extension;
  }
  const texts = same(b._valueCoding, c._valueCoding) && then.display === now.display ? _valueCoding : c._valueCoding;
  return { ...out, valueCoding: coding, ...(texts ? { _valueCoding: texts } : {}) };
}
function optionsNow(o, b, c) {
  const written = (o ?? []).filter((x) => optionCode(x) !== '');
  if (!c || !b || written.length !== b.length) return c;
  const left = b.map((x, i) => [x, written[i]]);
  const startsEdited = !same(chosen(b).sort(), chosen(c).sort());
  const now = c.map((x) => {
    const at = left.findIndex(([was]) => was.valueCoding.code === x.valueCoding.code);
    if (at < 0) return x;
    const [[was, option]] = left.splice(at, 1);
    const { initialSelected, ...out } = optionNow(option, was, x);
    return startsEdited ? { ...out, ...(x.initialSelected ? { initialSelected: true } : {}) } : initialSelected ? { ...out, initialSelected } : out;
  });
  // one plain option that has a code now: all have, so that one formula can read them
  if (written.every((x) => x.valueCoding) || now.every((x) => !x.valueCoding)) return now;
  return now.map(({ valueString, valueInteger, ...x }) => (x.valueCoding || x.valueReference ? x : { ...x, valueCoding: { code: String(valueString ?? valueInteger), display: String(valueString ?? valueInteger) } }));
}

/** A default as the file has it, in the type of the original. */
function typedStart(v, type) {
  if (v.valueString === undefined) return v;
  if (type === 'url') return { valueUri: v.valueString };
  if (type === 'reference') return { valueReference: { reference: v.valueString } };
  return type === 'choice' ? { valueCoding: { code: v.valueString } } : v;
}

/** The rule for mergeOriginal(). `changed`: questions whose answers are of another type now, so a formula that reads them is the file's; `tell(linkId, message)`. */
export const mergerOf = ({ changed = new Set(), tell }) => (original, baseline, given, lost) => {
  const current = TEXT.includes(baseline.type) && TEXT.includes(given.type) ? { ...given, type: baseline.type } : given; // a short and a long text: the length says which
  const help = (item) => (item.item || []).filter(isHelp);
  const readsChanged = changed.size && [...namedIn(own(original))].some((id) => changed.has(id));
  if (!readsChanged && same(own(baseline), own(current))) return { node: original, help: help(original) };

  const units = (item) => unitsOf(item, ITEM_SKIP, () => false);
  const [from, was, now] = [original, baseline, current].map(units);
  const unchanged = (unit) => same(was.get(unit), now.get(unit));
  const sameType = unchanged('type');
  const fromFile = new Set();
  for (const unit of new Set([...from.keys(), ...was.keys(), ...now.keys()])) {
    if (unit === 'type' || NOTES.includes(unit) || unchanged(unit)) continue;
    const formula = FORMULA_NOTES[unit];
    if (formula && !from.has(unit) && same(formulaOf(was, unit), formulaOf(now, unit)) && GROUP_OF.get(unit).every((u) => u === unit || unchanged(u))) {
      const about = (x) => { const n = noteOf(x, unit); const def = n?.whole ?? n?.def; return def && [def.name, def.type, def.description]; };
      if (!same(about(was), about(now))) tell(original.linkId, `The name, type or description of the ${formula} of "${original.linkId}" was changed in the file. The builder has no place for it, so it is not kept.`);
      continue;
    }
    for (const u of GROUP_OF.get(unit) ?? [unit]) fromFile.add(u);
  }
  if (readsChanged) for (const unit of FORMULAS) {
    const group = GROUP_OF.get(unit) ?? [unit];
    const reads = group.some((u) => [...namedIn(u.startsWith(EXTENSION) ? from.get(u) : { [u]: from.get(u) })].some((id) => changed.has(id)));
    if (!reads) continue;
    if (group.some((u) => !u.startsWith(note('')) && (/xpression$/.test(u) || u === ext(FHIR.constraint)) && now.has(u))) group.forEach((u) => fromFile.add(u));
    else tell(original.linkId, `A formula of "${original.linkId}" reads a question whose answers are of another type now, and the file does not say it: check it.`);
  }
  // the file's name, OID and the like; a formula of the file needs the names beside it
  const said = (unit) => { const { hasQuestion, codesFromAliases, ...rest } = noteOf(now, unit) ?? {}; const then = noteOf(was, unit) ?? {}; for (const [k, off] of [['length', !unchanged('maxLength')], ['significantDigits', !unchanged(ext(FHIR.maxDecimalPlaces))], ['dataType', !sameType || TEXT.includes(current.type)]]) if (off) rest[k] = then[k]; return [rest, { ...then, hasQuestion: undefined, codesFromAliases: undefined }]; }; // eslint-disable-line no-unused-vars
  const named = NOTES.some((unit) => (now.has(unit) || was.has(unit)) && !same(...said(unit)));
  const kept = named || [...fromFile].some((unit) => unit.startsWith(note('')) && now.has(unit));
  for (const unit of NOTES) if (from.has(unit) ? !unchanged(unit) : kept) fromFile.add(unit);

  const alike = sameType || (isChoice(baseline.type) && isChoice(current.type)); // a free answer more or less
  const survives = (unit) => alike || OF_ANY_TYPE.has(unit) || unit.startsWith(note(''));
  const restores = (unit) => (unit === 'type' ? sameType : unit === 'initial' ? sameType && !fromFile.has('initial') : !fromFile.has(unit) && survives(unit));
  const node = assemble(original, current, restores, ITEM_SKIP, () => false);

  // lists: each element that was not edited is the original's
  const put = (unit, value) => {
    if (!unit.startsWith(EXTENSION)) { if (value.length) node[unit] = value; else delete node[unit]; return; }
    const url = unit.slice(EXTENSION.length);
    const at = node.extension?.findIndex((e) => e.url === url) ?? -1;
    node.extension = (node.extension ?? []).filter((e) => e.url !== url);
    node.extension.splice(at < 0 ? node.extension.length : at, 0, ...value);
  };
  if (fromFile.has('code')) {
    const unwritten = (original.code ?? []).filter((x) => !baseline.code?.some((y) => y.system === x.system && y.code === x.code)); // the file never had them
    const back = (current.code ?? []).map((x) => original.code?.find((y) => y.system === x.system && y.code === x.code) ?? x);
    put('code', [...back, ...unwritten]);
  }
  if (alike) {
    if (fromFile.has('answerOption') && current.answerOption) put('answerOption', optionsNow(original.answerOption, baseline.answerOption, current.answerOption));
    if (fromFile.has(RULE) || fromFile.has(CHECKS)) rulesNow({ from, was, now, put, readsChanged, lose: (what) => lost.push({ linkId: original.linkId, fields: [what] }) });
    if (fromFile.has(ext(FHIR.unitOption)) && now.has(ext(FHIR.unitOption))) put(ext(FHIR.unitOption), eachBack(from.get(ext(FHIR.unitOption)), was.get(ext(FHIR.unitOption)), now.get(ext(FHIR.unitOption))));
    startsNow(node, original, baseline, current, fromFile, lost);
  }

  // names beside a formula that turned out to be the original's own
  if (!named && !node.extension?.some((e) => FORMULA_NOTE_URLS.includes(e.url))) for (const unit of NOTES) if (!from.has(unit) && units(node).has(unit)) put(unit, []);

  const fields = [...from.keys()].filter((u) => from.get(u) !== false && !restores(u) && !same(from.get(u), was.get(u)) && !u.startsWith(note('')) && !same(from.get(u), units(node).get(u)) && !(alike && [ext(FHIR.minValue), ext(FHIR.maxValue)].includes(u)));
  const dropped = fields.filter((u) => !['answerOption', 'code', RULE, ext(FHIR.unitOption)].includes(u) || !units(node).has(u));
  if (dropped.length) lost.push({ linkId: original.linkId, fields: dropped.map(nameOfUnit) });
  const helpKept = same(help(baseline), help(current));
  if (!helpKept && !same(help(original), help(baseline)) && help(original)[0]?._text?.extension?.some((e) => e.url !== FHIR.translation)) lost.push({ linkId: original.linkId, fields: ['formatting of the help text'] });
  if (node.extension && !node.extension.length) delete node.extension;
  const [then, ...others] = help(original);
  const [text] = help(current);
  if (helpKept || !then) return { node, help: helpKept ? help(original) : help(current) };
  const { _text, ...rest } = then;
  return { node, help: text ? [{ ...rest, text: text.text, ...(text._text ? { _text: text._text } : {}) }, ...others] : others };
};

const LIMITS = [[FHIR.maxValue, 'LE'], [FHIR.minValue, 'GE']]; // the last checks of an item, the last one first
const keyOf = (rule) => rule.extension?.find((x) => x.url === 'key')?.valueId;
/** The rules of a question whose checks were edited: a check of the file is the smallest or largest value, or the rule, it was written for. */
function rulesNow({ from, was, now, put, readsChanged, lose }) {
  const [then, here] = [was, now].map((x) => [...(noteOf(x, CHECKS) ?? [])]);
  const says = (c) => [c.comparator, c.softHard, c.values, c.formal, c.messages];
  const limits = []; // the keys of the rules that are a smallest or largest value
  const thenLimits = [];
  let end = then.length;
  for (const [url, comparator] of LIMITS) {
    const [e] = from.get(ext(url)) ?? [];
    const key = e && Object.keys(e).find((k) => k.startsWith('value'));
    if (!key || then[end - 1]?.comparator !== comparator) continue;
    const written = then[--end];
    thenLimits.push(written.key);
    const isLimit = (c) => c.comparator === comparator && c.softHard.toLowerCase() === 'hard' && c.values.length === 1 && !c.messages.length && c.fp;
    const hit = here.findLast((c) => same(says(c), says(written))) ?? here.findLast((c) => isLimit(c) && !then.some((x) => same(says(x), says(c))));
    if (!hit) { put(ext(url), []); continue; }
    limits.push(hit.key);
    const [value] = hit.values;
    if (value !== written.values[0]) put(ext(url), [{ url, ...(/Integer|Decimal/.test(key) ? { [Number.isInteger(Number(value)) ? key : 'valueDecimal']: Number(value) } : { [key]: value }) }]);
  }
  const rulesOf = (x, keys) => (x.get(RULE) ?? []).filter((r) => !keys.includes(keyOf(r)));
  const [o, b, c] = [from.get(RULE) ?? [], rulesOf(was, thenLimits), rulesOf(now, limits)];
  const imported = from.has(CHECKS); // told apart by their keys, with what the file says of them
  const rules = imported || readsChanged ? c : eachBack(o, b, c, keyless);
  if (!imported && !readsChanged && o.length !== b.length) lose('constraint');
  put(RULE, rules);
  const own = here.filter((x) => !x.limit && (!x.key || (!limits.includes(x.key) && rules.some((r) => keyOf(r) === x.key))));
  put(CHECKS, own.length ? [{ url: APP_URL.odmNs + 'rangechecks', valueString: JSON.stringify(own) }] : []);
}

// the key of a rule of the file is its number there
const keyless = (e) => ({ ...e, extension: e.extension?.filter((x) => x.url !== 'key') });

/** What a question starts with: the original's while the file did not change it and has its options. */
function startsNow(node, original, baseline, current, fromFile, lost) {
  if (fromFile.has('initial')) { node.initial = current.initial?.map((v) => typedStart(v, node.type)); if (!node.initial) delete node.initial; return; }
  if (!isChoice(node.type) || !node.initial || !fromFile.has('answerOption')) return;
  if (!same(chosen(baseline.answerOption ?? []).sort(), chosen(current.answerOption ?? []).sort())) { // the file marks the options themselves
    node.initial = original.initial.filter((v) => node.type === 'open-choice' && v.valueString !== undefined && !original.answerOption?.some((o) => optionCode(o) === v.valueString));
  } else node.initial = original.initial.map((v) => { const option = node.answerOption?.find((o) => optionCode(o) === optionCode(v)); return option?.valueCoding && !v.valueCoding && original.answerOption?.some((o) => optionCode(o) === optionCode(v)) ? { valueCoding: option.valueCoding } : v; });
  if (!node.initial.length) { delete node.initial; if (!node.answerOption?.some((o) => o.initialSelected) && chosen(current.answerOption ?? []).length) lost.push({ linkId: original.linkId, fields: ['initial'] }); }
}
