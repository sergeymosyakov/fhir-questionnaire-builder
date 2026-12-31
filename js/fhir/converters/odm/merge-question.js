// ── One question of an edited ODM file over what the original says of it ──
// The file says a setting: it was edited or not. It cannot say it: the setting stays with its question.
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';
import { assemble, EXTENSION, ITEM_SKIP, nameOfUnit, own, same, unitsOf } from '../merge-original.js';
import { isHelp } from '../help-item.js';
import { translationsIn } from './translations.js';
import { isChoice, optionCode } from './answers.js';
import { linkIdsOf, refText, renameLinkIds } from './xpath.js';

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

const noteOf = (units, unit) => { try { return JSON.parse(units.get(unit)?.[0]?.valueString); } catch { return undefined; } };
const formulaOf = (units, unit) => { const n = noteOf(units, unit); return n && [n.def?.formal, n.whole?.formal, n.start]; };
/** The questions a formula names, under the OIDs they were exported with. */
const withOids = (text, oids) => renameLinkIds(text, (id) => oids.get(id) ?? null).replace(/('[^']*'|"[^"]*")|\$\{([^}]*)\}|[A-Za-z_][\w.]*/g, (all, literal, braced) => (literal === undefined && oids.has(braced ?? all) ? refText(oids.get(braced ?? all)) ?? all : all));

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
function eachBack(o, b, c) {
  if (!o || !b || !c || o.length !== b.length) return c;
  const left = b.map((x, i) => [x, o[i]]);
  return c.map((x) => { const at = left.findIndex(([was]) => same(was, x)); return at < 0 ? x : left.splice(at, 1)[0][1]; });
}

const chosen = (options) => options.filter((a) => a.initialSelected).map(optionCode);
const rankOf = (option) => (option.valueCoding?.extension ?? option.extension)?.find((e) => e.url === FHIR.ordinalValue)?.valueDecimal;
const withRank = (extension, rank) => [...(extension ?? []).filter((e) => e.url !== FHIR.ordinalValue), ...(rank === undefined ? [] : [{ url: FHIR.ordinalValue, valueDecimal: rank }])];
/** The element beside a text of the original with the translations of the file. */
function retranslated(own, file) {
  const isTranslation = (e) => e.url === FHIR.translation;
  const extension = [...(own?.extension ?? []).filter((e) => !isTranslation(e)), ...(file?.extension ?? []).filter(isTranslation).map((e) => own?.extension?.find((x) => isTranslation(x) && same(translationsIn({ extension: [x] }), translationsIn({ extension: [e] }))) ?? e)];
  const { extension: _, ...rest } = own ?? {};
  return extension.length || Object.keys(rest).length ? { ...rest, ...(extension.length ? { extension } : {}) } : undefined;
}
const isFormatted = (element) => !!element?.extension?.some((e) => e.url !== FHIR.translation);
const plainKey = (o) => (o.valueInteger === undefined ? 'valueString' : 'valueInteger');
/** A plain option as a coded one. */
function coded({ valueString, valueInteger, _valueString, _valueInteger, ...rest }) {
  const code = String(valueString ?? valueInteger);
  const texts = _valueString ?? _valueInteger;
  return { ...rest, valueCoding: { code, display: code }, ...(texts ? { _valueCoding: { _display: texts } } : {}) };
}
/** An option added in the file, as plain as the others are. */
function addedOption(x, others) {
  const [{ code, display, system, extension }, key] = [x.valueCoding, others.length ? plainKey(others[0]) : ''];
  const isNumber = String(Number(code)) === code && Number.isInteger(Number(code));
  if (!others.length || others.some((o) => o.valueCoding || plainKey(o) !== key) || display !== code || system !== undefined || (key === 'valueInteger' && !isNumber)) return x;
  const { valueCoding: _, _valueCoding: texts, ...rest } = x;
  return { ...rest, [key]: key === 'valueInteger' ? Number(code) : code, ...(texts?._display ? { [`_${key}`]: texts._display } : {}), ...(extension ? { extension } : {}) };
}
/** An option of the original with what the file changed of it. */
function optionNow(o, b, c, lose) {
  const { initialSelected: _, ...rest } = c;
  const { initialSelected: __, ...was } = b;
  if (same(rest, was)) return o;
  const [then, now] = [b.valueCoding, c.valueCoding];
  const sameTexts = same(b._valueCoding, c._valueCoding);
  if (!o.valueCoding && then.display === now.display && then.code === now.code && then.system === now.system) { // still as plain as it was
    const { _valueString, _valueInteger, extension, ...plain } = o;
    const [texts, ranked] = [sameTexts ? _valueString ?? _valueInteger : retranslated(_valueString ?? _valueInteger, c._valueCoding?._display), rankOf(b) === rankOf(c) ? extension : withRank(extension, rankOf(c))];
    return { ...plain, ...(texts ? { [`_${plainKey(o)}`]: texts } : {}), ...(ranked?.length ? { extension: ranked } : {}) };
  }
  const { _valueCoding, valueCoding = { code: optionCode(o) }, ...out } = o.valueCoding ? o : coded(o);
  const coding = { ...valueCoding };
  if (then.code !== now.code) coding.code = now.code;
  if (o.valueCoding === undefined || then.display !== now.display) coding.display = now.display;
  if (then.system !== now.system) { if (now.system === undefined) delete coding.system; else coding.system = now.system; }
  if (rankOf(b) !== rankOf(c)) {
    if (out.extension) { out.extension = withRank(out.extension, undefined); if (!out.extension.length) delete out.extension; }
    coding.extension = withRank(coding.extension, rankOf(c));
    if (!coding.extension.length) delete coding.extension;
  }
  const display = then.display !== now.display ? c._valueCoding?._display : sameTexts ? _valueCoding?._display : retranslated(_valueCoding?._display, c._valueCoding?._display);
  if (then.display !== now.display && isFormatted(_valueCoding?._display)) lose('formatting of an option');
  const { _display, ...others } = _valueCoding ?? {};
  const texts = display || Object.keys(others).length ? { ...others, ...(display ? { _display: display } : {}) } : undefined;
  return { ...out, valueCoding: coding, ...(texts ? { _valueCoding: texts } : {}) };
}
function optionsNow(o, b, c, lose) {
  const written = (o ?? []).filter((x) => optionCode(x) !== '');
  if (!c || !b || written.length !== b.length) return c;
  const left = b.map((x, i) => [x, written[i]]);
  const back = new Map(); // the options of the original → where they are now
  const startsEdited = !same(chosen(b).sort(), chosen(c).sort());
  const taken = (x, alike) => { const at = left.findIndex(([{ valueCoding }]) => valueCoding.code === x.valueCoding.code && alike(valueCoding)); return at < 0 ? undefined : left.splice(at, 1)[0]; };
  const exact = c.map((x) => taken(x, (was) => was.system === x.valueCoding.system)); // two systems may have the same code
  const pairs = c.map((x, i) => exact[i] ?? taken(x, () => true));
  const labelled = (list, x) => list.filter((y) => y.valueCoding.display === x.valueCoding.display).length === 1;
  const now = c.map((x, i) => {
    // another code under the same label is the same option
    const [was, option] = pairs[i] ?? (labelled(b, x) && labelled(c, x) ? left.find(([y]) => y.valueCoding.display === x.valueCoding.display) : undefined) ?? [];
    if (!was) return addedOption(x, written);
    back.set(option, i);
    const { initialSelected, ...out } = optionNow(option, was, x, lose);
    return startsEdited ? { ...out, ...(x.initialSelected ? { initialSelected: true } : {}) } : initialSelected ? { ...out, initialSelected } : out;
  });
  // one plain option that has a code now: all have, so that one formula can read them
  const out = written.every((x) => x.valueCoding) || now.every((x) => !x.valueCoding) ? now : now.map((x) => (x.valueCoding ? x : coded(x)));
  return putBack(o, back, o.filter((x) => !written.includes(x)), out); // dates, times and references
}

/** A default as the file has it, in the type of the original. */
function typedStart(v, type) {
  if (v.valueString === undefined) return v;
  if (type === 'url') return { valueUri: v.valueString };
  if (type === 'reference') return { valueReference: { reference: v.valueString } };
  return type === 'choice' ? { valueCoding: { code: v.valueString } } : v;
}

/** The rule for mergeOriginal(). `changed`: questions whose answers are of another type now, so a formula that reads them is the file's; `oids`: new OID → the exported one; `written`: linkId → the places of the rules the export wrote; `tell(linkId, message)`. */
export const mergerOf = ({ changed = new Set(), oids = new Map(), written = new Map(), tell }) => (original, baseline, given, lost) => {
  const current = TEXT.includes(baseline.type) && TEXT.includes(given.type) ? { ...given, type: baseline.type } : given; // a short and a long text: the length says which
  const help = (item) => (item.item || []).filter(isHelp);
  const readsChanged = changed.size && [...namedIn(own(original))].some((id) => changed.has(id));
  if (!readsChanged && same(own(baseline), own(current))) return { node: original, help: help(original) };

  const units = (item) => unitsOf(item, ITEM_SKIP, () => false);
  const [from, was, now] = [original, baseline, current].map(units);
  // a formula that only names its questions by their new OIDs was not edited
  const renumbered = new Set(oids.size ? Object.keys(FORMULA_NOTES).filter((unit) => {
    const [then, here] = [was, now].map((x) => formulaOf(x, unit));
    return then && here && !same(then, here) && same(then, here.map((f) => (Array.isArray(f) ? f.map((x) => ({ ...x, text: withOids(x.text, oids) })) : f)));
  }).flatMap((unit) => GROUP_OF.get(unit).filter((u) => !['readOnly', '_readOnly'].includes(u))) : []);
  const unchanged = (unit) => renumbered.has(unit) || same(was.get(unit), now.get(unit));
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
  const staleText = `A formula of "${original.linkId}" reads a question whose answers are of another type now, and the file does not say it: check it.`;
  const rewritten = new Set(); // not edited, but what they read is
  if (readsChanged) for (const unit of FORMULAS) {
    const group = GROUP_OF.get(unit) ?? [unit];
    const reads = group.some((u) => [...namedIn(u.startsWith(EXTENSION) ? from.get(u) : { [u]: from.get(u) })].some((id) => changed.has(id)));
    if (!reads) continue;
    if (group.some((u) => !u.startsWith(note('')) && (/xpression$/.test(u) || u === ext(FHIR.constraint)) && now.has(u))) group.forEach((u) => { if (group.every(unchanged)) rewritten.add(u); fromFile.add(u); });
    else tell(original.linkId, staleText);
  }
  if ([...from].some(([unit, value]) => !FORMULAS.includes(unit) && !NOTES.includes(unit) && [...namedIn({ [unit]: value })].some((id) => changed.has(id)))) {
    tell(original.linkId, staleText);
  }
  // the file's name, OID and the like; a formula of the file needs the names beside it
  const said = (unit) => { const { hasQuestion, codesFromAliases, ...rest } = noteOf(now, unit) ?? {}; const then = noteOf(was, unit) ?? {}; for (const [k, off] of [['length', !unchanged('maxLength')], ['significantDigits', !unchanged(ext(FHIR.maxDecimalPlaces))], ['dataType', !sameType || TEXT.includes(current.type)]]) if (off) rest[k] = then[k]; return [rest, { ...then, hasQuestion: undefined, codesFromAliases: undefined }]; }; // eslint-disable-line no-unused-vars
  const named = NOTES.some((unit) => (now.has(unit) || was.has(unit)) && !same(...said(unit)));
  const kept = named || [...fromFile].some((unit) => unit.startsWith(note('')) && now.has(unit));
  for (const unit of NOTES) if (from.has(unit) ? !unchanged(unit) : kept) fromFile.add(unit);

  const alike = sameType || (isChoice(baseline) && isChoice(current)); // a free answer more or less
  const survives = (unit) => alike || OF_ANY_TYPE.has(unit) || unit.startsWith(note(''));
  const restores = (unit) => (unit === 'type' ? sameType : unit === 'initial' ? sameType && !fromFile.has('initial') : !fromFile.has(unit) && survives(unit));
  const node = assemble(original, current, restores, ITEM_SKIP, () => false);

  if (rewritten.size && node.extension) node.extension = node.extension.map((e) => { // the same formula for other answers keeps its name and description
    const { name, description } = (rewritten.has(ext(e.url)) && e.valueExpression && from.get(ext(e.url))?.[0]?.valueExpression) || {};
    return name === undefined && description === undefined ? e : { ...e, valueExpression: { ...e.valueExpression, ...(name === undefined ? {} : { name }), ...(description === undefined ? {} : { description }) } };
  });
  if (fromFile.has('_text') && node.text === original.text && !same(node._text, original._text)) { // only a translation was edited
    const element = retranslated(original._text, current._text);
    if (element) node._text = element; else delete node._text;
  }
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
    if (fromFile.has('answerOption') && current.answerOption) put('answerOption', optionsNow(original.answerOption, baseline.answerOption, current.answerOption, (what) => lost.push({ linkId: original.linkId, fields: [what] })));
    if (fromFile.has(RULE) || fromFile.has(CHECKS)) rulesNow({ from, was, now, put, oids, places: written.get(original.linkId) ?? [], isStale: (rule) => [...namedIn(rule)].some((id) => changed.has(id)), tell: () => tell(original.linkId, staleText), lose: (what) => lost.push({ linkId: original.linkId, fields: [what] }) });
    if (fromFile.has(ext(FHIR.unitOption)) && now.has(ext(FHIR.unitOption))) put(ext(FHIR.unitOption), eachBack(from.get(ext(FHIR.unitOption)), was.get(ext(FHIR.unitOption)), now.get(ext(FHIR.unitOption))));
    startsNow(node, original, baseline, current, fromFile, lost);
  }

  // names beside a formula that turned out to be the original's own
  if (!named && !node.extension?.some((e) => FORMULA_NOTE_URLS.includes(e.url))) for (const unit of NOTES) if (!from.has(unit) && units(node).has(unit)) put(unit, []);

  const fields = [...from.keys()].filter((u) => from.get(u) !== false && !restores(u) && !rewritten.has(u) && !same(from.get(u), was.get(u)) && !u.startsWith(note('')) && !same(from.get(u), units(node).get(u)) && !(alike && [ext(FHIR.minValue), ext(FHIR.maxValue)].includes(u)));
  const translated = (u) => u === '_text' && node.text === original.text;
  const dropped = fields.filter((u) => !translated(u) && (!['answerOption', 'code', RULE, ext(FHIR.unitOption)].includes(u) || !units(node).has(u)));
  if (dropped.length) lost.push({ linkId: original.linkId, fields: dropped.map((u) => (u === '_text' ? 'formatting of the text' : nameOfUnit(u))) });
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
function rulesNow({ from, was, now, put, oids, places, isStale, tell, lose }) {
  const [then, here] = [was, now].map((x) => [...(noteOf(x, CHECKS) ?? [])]);
  const saysCheck = (c) => [c.comparator, c.softHard, c.values, c.formal, c.messages];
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
    const hit = here.findLast((c) => same(saysCheck(c), saysCheck(written))) ?? here.findLast((c) => isLimit(c) && !then.some((x) => same(saysCheck(x), saysCheck(c))));
    if (!hit) { put(ext(url), []); continue; }
    limits.push(hit.key);
    const [value] = hit.values;
    if (value !== written.values[0]) put(ext(url), [{ url, ...(/Integer|Decimal/.test(key) ? { [Number.isInteger(Number(value)) ? key : 'valueDecimal']: Number(value) } : { [key]: value }) }]);
  }
  const rulesOf = (x, keys) => (x.get(RULE) ?? []).filter((r) => !keys.includes(keyOf(r)));
  const [o, b, c] = [from.get(RULE) ?? [], rulesOf(was, thenLimits), rulesOf(now, limits)];
  const imported = from.has(CHECKS); // told apart by their keys, with what the file says of them
  const known = places.length === b.length;
  if (!known) lose('constraint');
  const written = known ? places.map((n) => o[n]) : [];
  const unwritten = known ? o.filter((x) => !written.includes(x)) : [];
  // a check that only names its questions by their new OIDs says what it said
  const expressionOf = (x) => x.extension.find((e) => e.url === 'expression');
  const asExported = (x) => {
    const check = oids.size && here.find((k) => k.key === keyOf(x));
    const twin = check?.formal && then.find((k) => k.key && k.formal && !same(k.formal, check.formal) && same(k.formal, check.formal.map((f) => ({ ...f, text: withOids(f.text, oids) }))));
    const rule = twin && b.find((y) => keyOf(y) === twin.key);
    return rule ? { ...x, extension: x.extension.map((e) => (e.url === 'expression' ? expressionOf(rule) : e)) } : x;
  };
  const read = c.map(asExported);
  const back = new Map(); // the rules of the original → where they are now
  const left = new Set(b.keys());
  const exact = read.map((x) => { const at = [...left].find((i) => same(keyless(b[i]), keyless(x))); left.delete(at); return at; });
  const says = (x, url) => x.extension.find((e) => e.url === url)?.valueString;
  // an edited one has its expression or its message still
  const alikeOf = (x) => ['expression', 'human'].map((url) => [...left].find((i) => says(x, url) !== undefined && says(b[i], url) === says(x, url))).find((at) => at !== undefined);
  const list = read.map((x, i) => {
    const at = exact[i] ?? alikeOf(x);
    left.delete(at);
    const rule = written[at];
    if (!rule) return x;
    back.set(rule, i);
    const merged = ruleNow(rule, b[at], x, isStale(rule));
    return imported ? withKey(merged, keyOf(x)) : merged;
  });
  if (unwritten.some(isStale)) tell();
  const rules = putBack(o, back, unwritten, list);
  put(RULE, rules);
  const own = here.filter((x) => !x.limit && (!x.key || (!limits.includes(x.key) && rules.some((r) => keyOf(r) === x.key))));
  put(CHECKS, own.length ? [{ url: APP_URL.odmNs + 'rangechecks', valueString: JSON.stringify(own) }] : []);
}

/** What the file never had stays after what it followed. `back`: element of the original → its place in `list`. */
function putBack(all, back, unwritten, list) {
  const out = list.map((x) => [x]);
  const first = [];
  let after = first;
  for (const x of all) if (back.has(x)) after = out[back.get(x)]; else if (unwritten.includes(x)) after.push(x);
  return [...first, ...out.flat()];
}
/** A rule of the original with what the file changed of it. */
function ruleNow(o, b, c, stale) {
  const part = (rule, url) => rule.extension.filter((x) => x.url === url);
  const isSame = (url) => same(part(b, url), part(c, url));
  const urls = [...new Set([...o.extension, ...c.extension].map((x) => x.url))].filter((url) => url !== 'key');
  const own = (url) => isSame(url) && !(stale && url === 'expression');
  const key = part(own('expression') ? o : c, 'key'); // the file's names the note of its expression
  return { ...o, extension: [...key, ...urls.flatMap((url) => part(own(url) ? o : c, url))] };
}
const withKey = (rule, key) => ({ ...rule, extension: rule.extension.map((x) => (x.url === 'key' ? { ...x, valueId: key } : x)) });
// the key of a rule of the file is its number there
const keyless = (e) => ({ ...e, extension: e.extension?.filter((x) => x.url !== 'key') });

/** What a question starts with: the original's while the file did not change it and has its options. */
function startsNow(node, original, baseline, current, fromFile, lost) {
  if (fromFile.has('initial')) { node.initial = current.initial?.map((v) => typedStart(v, node.type)); if (!node.initial) delete node.initial; return; }
  if (!isChoice(node) || !node.initial || !fromFile.has('answerOption')) return;
  if (!same(chosen(baseline.answerOption ?? []).sort(), chosen(current.answerOption ?? []).sort())) { // the file marks the options themselves
    node.initial = original.initial.filter((v) => node.type === 'open-choice' && v.valueString !== undefined && !original.answerOption?.some((o) => optionCode(o) === v.valueString));
  } else node.initial = original.initial.map((v) => { const option = node.answerOption?.find((o) => optionCode(o) === optionCode(v)); return option?.valueCoding && !v.valueCoding && original.answerOption?.some((o) => optionCode(o) === optionCode(v)) ? { valueCoding: option.valueCoding } : v; });
  if (!node.initial.length) { delete node.initial; if (!node.answerOption?.some((o) => o.initialSelected) && chosen(current.answerOption ?? []).length) lost.push({ linkId: original.linkId, fields: ['initial'] }); }
}
