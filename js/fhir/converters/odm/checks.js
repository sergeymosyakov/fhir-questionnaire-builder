// ── RangeCheck ⇄ the rules, the pattern and the minimum length of a question ──
import { FHIR } from '../../urls/fhir.js';
import { compileRegex } from '../../safe-regex.js';
import { refText, tiedTo, variablesRead } from './xpath.js';
import { xpathPattern } from '../formula/pattern.js';
import { translationsIn } from './translations.js';
import { checkPath, formalFor, limitPath, rows, LIMITED } from './expression.js';
import { quotedId } from '../formula/text.js';

const quote = (s) => `'${quotedId(s)}'`;
// an answer of its own type, compared as one; a number typed as a whole one is still a decimal
const VALUE = { integer: 'first().valueInteger', decimal: 'first().select(valueDecimal | valueInteger)', date: 'first().valueDate.toDate()', dateTime: 'first().valueDateTime.toDateTime()', time: 'first().valueTime.toTime()', boolean: 'first().valueBoolean', string: 'first().valueString', text: 'first().valueString', url: 'first().select(valueUri | valueString)', quantity: 'first().valueQuantity.value', choice: 'first().valueCoding.code' };
const OPS = { LT: '<', LE: '<=', GT: '>', GE: '>=', EQ: '=', NE: '!=' };

/** FHIRPath literal of a check value for an answer of `type`, or null when the text is not a value of that type. */
function literal(type, v) {
  const t = String(v).trim();
  if (type === 'integer' || type === 'decimal' || type === 'quantity') return /^-?(\d+(\.\d*)?|\.\d+)$/.test(t) ? String(Number(t)) : null;
  if (type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(t) ? `@${t}` : null;
  if (type === 'dateTime') return /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(t) ? `@${t}` : null;
  if (type === 'time') return /^\d{2}:\d{2}(:\d{2})?$/.test(t) ? `@T${t.length === 5 ? `${t}:00` : t}` : null;
  if (type === 'boolean') return /^(true|false)$/i.test(t) ? t.toLowerCase() : null;
  return quote(t);
}

/** A comparison as a FHIRPath rule over the item's own answer; an empty answer passes. Null when it cannot be one. */
// numericCode: the code list holds numbers, so its codes are compared as numbers (10 is above 5)
export function rangeCheckPath(linkId, type, check, numericCode = false) {
  const numeric = numericCode && type === 'choice';
  const value = numeric ? `${rows(linkId)}.first().valueCoding.code.toDecimal()` : `${rows(linkId)}.${VALUE[type] ?? VALUE.string}`;
  const lits = check.values.map((v) => literal(numeric ? 'decimal' : type, v));
  if (!lits.length || lits.some((l) => l === null)) return null;
  let test;
  if (check.comparator === 'IN' || check.comparator === 'NOTIN') {
    const any = lits.map((l) => `(${value} = ${l})`).join(' or ');
    test = check.comparator === 'IN' ? `(${any})` : `((${any}).not())`;
  } else if (OPS[check.comparator] && lits.length === 1) test = `(${value} ${OPS[check.comparator]} ${lits[0]})`;
  else return null;
  return `${rows(linkId)}.empty() or ${numeric ? `${value}.empty() or ` : ''}${test}`; // an answer that is no number (a code like UNK in a numeric list) is not judged
}

const said = (c) => (c.values.length ? `${c.comparator} ${c.values.join(', ')}` : c.formal?.length ? 'written as a formula' : `${c.comparator || 'with no comparator'} without a value`);
const defaultMessage = (c) => (c.formal?.length && !c.values.length ? 'The value does not pass a check of the form.' : `The value is outside the range (${said(c)}).`);
const isHard = (c) => c.softHard.toLowerCase() === 'hard';
const LIMIT_VALUE = { [FHIR.minLength]: 'valueInteger', [FHIR.regex]: 'valueString' };

/** The checks of an ItemDef as extensions of its question, and what is stored of them: { extension, checks }. */
export function readChecks({ item, oid, rangeChecks, numericCode, ctx, pick, withText, note }) {
  const own = (name) => (name === oid && item.linkId !== oid ? item.linkId : null); // a further copy of the item is judged by its own answer
  const extension = [];
  const checks = rangeChecks.map(({ formal, ...rest }, i) => {
    const byFormula = !rest.values.length && formal.length > 0; // values come first where a file has both
    const c = byFormula ? { ...rest, formal, about: oid } : rest;
    const { fp = null, limit, reason } = byFormula ? checkPath(c, { ...ctx, self: item.linkId, type: item.type, own }) : { fp: rangeCheckPath(item.linkId, item.type, c, numericCode) };
    // a message or a warning needs a rule: a limit has neither
    if (limit && isHard(c) && !c.messages.length && !extension.some((e) => e.url === limit.url)) {
      extension.push({ url: limit.url, [LIMIT_VALUE[limit.url]]: limit.value });
      return { ...c, limit };
    }
    if (!fp) {
      note('warning', item.linkId, `The range check ${said(c)} of "${item.linkId}" could not be converted: it is kept but not checked${reason ? ` (${reason})` : ''}.`);
      return { ...c, key: null, fp: null };
    }
    const key = `odm-rc-${i + 1}-${item.linkId}`.replace(/[^A-Za-z0-9\-.]/g, '-').slice(0, 64);
    const other = withText(c.messages)._text;
    const human = pick(c.messages) || defaultMessage(c);
    extension.push({ url: FHIR.constraint, extension: [
      { url: 'key', valueId: key }, { url: 'severity', valueCode: isHard(c) ? 'error' : 'warning' }, { url: 'expression', valueString: fp },
      { url: 'human', valueString: human, ...(other ? { _valueString: other } : {}) },
    ] });
    return { ...c, key, fp, said: [{ lang: '', text: human }, ...translationsIn(other)] };
  });
  return { extension, checks };
}

/** The stored checks with the variables their formulas read, as they are now. */
export function withVariables(checks, definitions) {
  return checks.map((c) => { const read = c.fp && c.formal?.length ? variablesRead(c.fp, definitions) : {}; return Object.keys(read).length ? { ...c, variables: read } : c; });
}

/** The pattern or the minimum length of a question as formal expressions. */
function limitFormal(oid, type, { url, value }) {
  const ref = refText(oid);
  const own = limitPath(oid, type, { url, value });
  if (ref && url === FHIR.minLength) return [{ context: 'XPath', text: `${ref} = '' or string-length(${ref}) >= ${value}` }];
  const pattern = ref && xpathPattern(value);
  if (!pattern) return [{ context: 'FHIRPath', text: tiedTo(null, own) }];
  const text = `${ref} = '' or matches(${ref}, '${pattern.replace(/'/g, "''")}')`;
  return [{ context: 'XPath 2.0', text }, ...(pattern === value ? [] : [{ context: 'FHIRPath', text: tiedTo(text, own) }])];
}

const partOf = (rule, url) => rule.extension?.find((x) => x.url === url);
/** The limits of a question that become checks here, and those that cannot, in words. */
export function limitsOf(item) {
  const limits = []; const lost = [];
  for (const [url, what] of [[FHIR.minLength, 'the minimum length'], [FHIR.regex, 'the pattern']]) {
    const e = (item.extension || []).find((x) => x.url === url);
    if (!e) continue;
    const value = e[LIMIT_VALUE[url]];
    const usable = url === FHIR.regex ? !!compileRegex(value) : Number.isInteger(value) && value > 0;
    if (usable && LIMITED.has(item.type)) limits.push({ url, value }); else lost.push(what);
  }
  return { limits, lost };
}

/** The checks of a question for its ItemDef: [{ comparator?, softHard, values, formal, messages, rule? (the extension it was written for) }].
 *  kept: the checks it was imported with; formalOf(expression): a rule as formal expressions, or null. */
export function writeChecks({ item, oid, kept, outdated, isStale, formalOf, reported, defLang, warn }) {
  const rules = (item.extension || []).filter((e) => e.url === FHIR.constraint
    && !outdated.some((c) => c.key && c.key === partOf(e, 'key')?.valueId && c.fp === partOf(e, 'expression')?.valueString));
  const { limits } = limitsOf(item);
  const out = [];
  const done = new Set();
  const was = new Map(); // a rule written anew → the check it was
  // a formula names the question it is about: on a copy, the copy
  const forThis = (c) => {
    if (!c.formal || !c.about || c.about === oid) return c;
    const formal = formalFor(c.formal, c.about, oid);
    reported.otherLanguages({ formal: c.formal.filter((f) => !formal.some((x) => x.context === f.context)) }, 'names the question it was made for');
    return { ...c, formal, about: oid };
  };
  const messagesOf = (rule, c) => {
    const human = partOf(rule, 'human');
    const text = human?.valueString;
    const others = translationsIn(human?._valueString);
    const main = c?.messages.find((t) => t.lang === defLang) ?? c?.messages.find((t) => !t.lang) ?? c?.messages[0];
    const said = c && (c.said ?? [{ lang: '', text: main?.text ?? defaultMessage(c) }]);
    const spoken = (list) => JSON.stringify(list.map((t) => [t.lang, t.text]).sort());
    if (said && spoken(said) === spoken([{ lang: '', text }, ...others])) return c.messages; // as the import made it
    // a text the import could not tell as a translation is still there
    const untold = (c?.messages ?? []).filter((t) => t !== main && t.lang !== defLang && !said.slice(1).some((s) => s.text === t.text) && !others.some((o) => o.lang === t.lang));
    const more = [...others, ...untold];
    const stale = was.has(rule) && text === defaultMessage(c) && !more.length; // it told of the check before
    return [...(text && !stale ? [{ lang: defLang, text }] : []), ...more];
  };
  const hardness = (rule) => (partOf(rule, 'severity')?.valueCode === 'error' ? 'Hard' : 'Soft');
  for (const c of kept) {
    if (c.limit) {
      const now = limits.find((l) => l.url === c.limit.url && l.value === c.limit.value);
      if (now) { done.add(now); out.push(forThis(c)); } else if (limits.some((l) => l.url === c.limit.url)) reported.otherLanguages(c, 'was changed');
    } else if (c.key) {
      const rule = rules.find((r) => !done.has(r) && partOf(r, 'key')?.valueId === c.key);
      if (!rule) continue; // removed in the builder
      const why = partOf(rule, 'expression')?.valueString !== c.fp ? 'was changed' : c.formal && isStale(c, c.fp) ? 'reads a variable that was changed' : '';
      if (why) { was.set(rule, c); reported.otherLanguages(c, why); continue; }
      reported.missing(c.fp);
      done.add(rule);
      out.push({ ...forThis(c), softHard: hardness(rule), messages: messagesOf(rule, c), rule });
    } else out.push(forThis(c)); // never a rule: written as it was
  }
  for (const rule of rules) {
    if (done.has(rule)) continue;
    const formal = formalOf(partOf(rule, 'expression')?.valueString);
    if (!formal) { warn(item.linkId, `A FHIRPath constraint on "${item.linkId}" has no ODM form and is not exported.`); continue; }
    out.push({ softHard: hardness(rule), values: [], formal, messages: messagesOf(rule, was.get(rule)), rule });
  }
  if (rules.some((r) => partOf(r, 'human')?._valueString?.extension?.some((e) => e.url !== FHIR.translation))) warn(item.linkId, `The formatting of a rule's message on "${item.linkId}" has no ODM form and is not exported.`);
  if (rules.some((r) => partOf(r, 'requirements') || partOf(r, 'location'))) warn(item.linkId, `The requirements and the location noted on a rule of "${item.linkId}" have no ODM form and are not exported.`);
  for (const l of limits) if (!done.has(l)) out.push({ softHard: 'Hard', values: [], formal: limitFormal(oid, item.type, l), messages: [] });
  for (const [url, comparator] of [[FHIR.minValue, 'GE'], [FHIR.maxValue, 'LE']]) {
    const e = (item.extension || []).find((x) => x.url === url);
    const v = e && (e.valueInteger ?? e.valueDecimal ?? e.valueDate ?? e.valueDateTime ?? e.valueTime);
    if (v !== undefined) out.push({ comparator, softHard: 'Hard', values: [String(v)], messages: [] });
  }
  return out;
}
