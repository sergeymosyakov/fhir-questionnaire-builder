// ── Answers one ODM item cannot hold ──
// Several chosen options are a yes/no item each, a free answer is a text item beside the list, a question asked again and again is a
// repeating group of its own, a quantity is a number with measurement units. Aliases say what belongs together; fold.js reads them back.
import { FHIR } from '../../urls/fhir.js';
import { bin, call, no, num, str, ref } from '../formula/ast.js';
import { weightOf } from '../formula/questions.js';
import { isCodeAlias } from './codes.js';
import { fingerprintOfValue } from '../stored-original.js';

// `options` lists the items of a question, [code, OID] each: a code that is not there was added to its code list later
export const ALIAS = { option: 'fhir.optionOf', options: 'fhir.options', other: 'fhir.otherOf', repeats: 'fhir.repeats', type: 'fhir.type', targets: 'fhir.referenceResource' };
const CONTEXTS = new Set(Object.values(ALIAS));
export const isAnswerAlias = (a) => CONTEXTS.has(a.context);
export const aliasIn = (aliases, context) => aliases.find((a) => a.context === context)?.name;
/** The JSON object an alias holds, or null. */
export const saidIn = (aliases, context) => { try { const v = JSON.parse(aliasIn(aliases, context)); return v && typeof v === 'object' ? v : null; } catch { return null; } };

export const isChoice = (item) => item.type === 'choice' || item.type === 'open-choice';
export const OTHER = 'Other';
export const optionCode = (o) => String(o.valueCoding?.code ?? o.valueString ?? o.valueInteger ?? '');
const allCodes = (item) => (item.answerOption ?? []).map(optionCode).filter((c) => c !== '');
const codesOf = (item) => [...new Set(allCodes(item))];
export const isWebAddress = (v) => typeof v === 'string' && /^https?:\/\//i.test(v);
/** Does a free answer get an item of its own? Without options the question is a text already. */
export const asksFree = (item) => item.type === 'open-choice' && (codesOf(item).length > 0 || (!item.answerOption?.length && isWebAddress(item.answerValueSet)));
/** The code of the option that stands for a free answer: none the question has. */
export function otherCode(item) {
  const codes = new Set(codesOf(item));
  let code = 'other';
  for (let n = 2; codes.has(code); n++) code = `other_${n}`;
  return code;
}

/** How a question with several answers is written: an item per option, a group of entries, or null (it holds one answer). */
export function shapeOf(item, inRepeat) {
  if (!item.repeats || item.type === 'group' || item.type === 'display') return null;
  if (isChoice(item) && codesOf(item).length && codesOf(item).length === allCodes(item).length) return 'options'; // one code twice makes no two items
  return inRepeat ? null : 'entries'; // ODM groups do not nest
}

// names of the parts of an answer in the expression tree: no linkId has a control character
export const boxName = (linkId, code) => `${linkId}\u0000=${code}`;
export const otherName = (linkId) => `${linkId}\u0000other`;
export const entriesName = (linkId) => `${linkId}\u0000entries`;
export const isEntriesName = (name) => !!name?.endsWith('\u0000entries');

/** Tells the formulas what of an answer is where in the file. */
export function describeAnswers(items, types, questions) {
  const free = new Map();
  const walk = (list) => {
    for (const item of list || []) {
      const type = types.get(item.linkId);
      if (item.type === 'quantity') Object.assign(type, { type: 'decimal', quantity: true });
      type.shape = shapeOf(item, type.inRepeat);
      if (type.shape === 'options') type.boxes = codesOf(item);
      if (asksFree(item)) {
        types.set(otherName(item.linkId), { ...type, type: 'string', repeats: false, shape: null, boxes: undefined, codes: [] });
        type.parts = { valueString: otherName(item.linkId) };
        if (codesOf(item).length) { free.set(item.linkId, otherCode(item)); type.boxes?.push(otherCode(item)); }
      }
      if (type.shape === 'entries') Object.assign(type, { repeats: false, inRepeat: true, chain: [...type.chain, entriesName(item.linkId)] });
      walk(item.item);
    }
  };
  walk(items);
  return questions.map((q) => (free.has(q.linkId) ? { ...q, free: { code: free.get(q.linkId), name: otherName(q.linkId) } } : q));
}

/** What the tree asks of a question written as an item per option, as questions about those items; null when it asks nothing of the kind. */
export function askBoxes(x, typeOf) {
  const boxesOf = (n) => (n?.k === 'ref' ? typeOf(n.name)?.boxes : undefined);
  const ticked = (name, code) => bin('=', ref(boxName(name, code)), str('true'));
  const any = (n) => boxesOf(n).map((code) => ticked(n.name, code)).reduce((l, r) => bin('or', l, r));
  if (x.k === 'call' && boxesOf(x.args[0])) {
    const [{ name }, code] = x.args;
    if (x.name === 'selected') return code.k !== 'str' ? no() : boxesOf(x.args[0]).includes(code.v) ? ticked(name, code.v) : call('false');
    if (x.name === 'count-selected') return countOf(boxesOf(x.args[0]).map((c) => ticked(name, c)));
    return no();
  }
  if (x.k === 'bin' && (boxesOf(x.l) || boxesOf(x.r))) {
    const [of, other] = boxesOf(x.l) ? [x.l, x.r] : [x.r, x.l];
    if (other.k !== 'str' || other.v !== '' || (x.op !== '=' && x.op !== '!=')) no();
    return x.op === '!=' ? any(of) : call('not', any(of));
  }
  return null;
}
const countOf = (tests) => tests.map((t) => call('if', t, num(1), num(0))).reduce((l, r) => bin('+', l, r));

// ── rules on the number of chosen options, as [XPath, message] ──
const boxed = (refs) => refs.map((r) => `${r} = 'true'`);
export const anyCheck = (refs) => [boxed(refs).join(' or '), 'Choose at least one answer.'];
export const countCheck = (refs, op, n) => [`${boxed(refs).map((t) => `if(${t}, 1, 0)`).join(' + ')} ${op} ${n}`, `Choose at ${op === '>=' ? 'least' : 'most'} ${n}.`];
export const tight = (text) => text.replace(/('[^']*'|"[^"]*")|\s+/g, (_, quoted) => quoted ?? ''); // white space outside texts does not count
/** One of those read back: { any }, { min } or { max }; null for a rule somebody wrote (part of the options, a number with words of its own). `worded`: its message says more. */
export function limitIn(text, message, refs) {
  const [any, choose] = anyCheck(refs);
  if (tight(text) === tight(any)) return { any: true, worded: message !== choose };
  const [, op, n] = /(>=|<=)\s*(\d+)\s*$/.exec(text) ?? [];
  if (!op || tight(text) !== tight(countCheck(refs, op, n)[0]) || message.replace(/\d+/, n) !== countCheck(refs, op, n)[1]) return null;
  return op === '>=' ? { min: Number(n) } : { max: Number(n) };
}

const NOT_IN_XML = /(?![\t\n\r])[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu;
/** Texts as a short mark: it tells whether they were edited in the file. */
export const markOfTexts = (texts) => fingerprintOfValue(texts.map((t) => [t.lang || '', t.text.replace(NOT_IN_XML, '').replace(/\s+/g, ' ').trim()]));
/** The same for a calculation: { name, description, formal }. */
export const markOfMethod = (d) => fingerprintOfValue([d.name, markOfTexts(d.description), d.formal.map((f) => [f.context, tight(f.text)])]);

/** Is the option chosen? as an ODM text */
export const notChosen = (oidText, value) => `not(${oidText} = ${value})`;
export const boxLabel = (question, option) => `${question}: ${option}`;

// ── units ──
const extensionsOf = (item, url) => (item.extension ?? []).filter((e) => e?.url === url);
/** The units of a number or a quantity, as codings. */
export const unitsOf = (item) => extensionsOf(item, item.type === 'quantity' && extensionsOf(item, FHIR.unitOption).length ? FHIR.unitOption : FHIR.unit).map((e) => e.valueCoding).filter((c) => c?.code || c?.display);
export const isMeasured = (type) => type === 'quantity' || type === 'decimal' || type === 'integer';
const UNIT_CODE = 'fhir.unitCode'; // the code of a unit without the address of a code system
/** A MeasurementUnit as a Coding: its symbol is the code when no alias names one. */
export function unitCoding(unit, pick) {
  const display = pick(unit.symbol ?? []) || unit.name || unit.oid;
  const code = (unit.aliases ?? []).find(isCodeAlias);
  if (code) return { system: code.context, code: code.name, display };
  const { system, code: own } = saidIn(unit.aliases ?? [], UNIT_CODE) ?? { code: display };
  return { ...(typeof system === 'string' ? { system } : {}), ...(typeof own === 'string' ? { code: own } : {}), display };
}
/** The aliases of a unit whose symbol is `symbol`. */
export function unitAliases({ system, code }, symbol) {
  if (isCodeAlias({ context: String(system ?? ''), name: String(code ?? '') })) return [{ context: system, name: code }];
  return system === undefined && code === symbol ? [] : [{ context: UNIT_CODE, name: JSON.stringify({ system, code }) }];
}

/** The code system of an option, from the alias that repeats its code. */
export const systemOf = (option) => option.aliases?.find((a) => isCodeAlias(a) && a.name === option.coded)?.context;
/** The options of a question as entries of its code list. */
export const entriesOf = (item, translationsOf) => (item.answerOption || []).map((o) => ({
  code: optionCode(o), display: String(o.valueCoding?.display ?? optionCode(o)), tr: translationsOf(o), rank: weightOf(o), system: o.valueCoding?.system,
})).filter((o) => o.code !== '');
