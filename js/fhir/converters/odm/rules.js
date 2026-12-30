// ── The show-when rules (enableWhen) as ODM text ──
import { quotedId } from '../formula/text.js';
import { boxName, isEntriesName, isMeasured, optionCode, otherCode, otherName, unitsOf } from './answers.js';
import { rows } from './expression.js';
import { refText } from './xpath.js';

const ODM_OPS = new Set(['=', '!=', '<', '>', '<=', '>=']);
export const quoted = (s) => (!String(s).includes("'") ? `'${s}'` : !String(s).includes('"') ? `"${s}"` : null); // XPath 1.0 has no escape
// a date is written as date('…'), a date-time and a time as text: only complete values, the ones the import reads back
const CLOCK = '([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(\\.\\d+)?';
const ZONE = '(Z|[+-](0\\d|1[0-3]):[0-5]\\d|[+-]14:00)';
export const DATED = { answerDate: /^\d{4}-\d{2}-\d{2}$/, answerDateTime: new RegExp(`^\\d{4}-\\d{2}-\\d{2}T${CLOCK}${ZONE}?$`), answerTime: new RegExp(`^${CLOCK}$`) };
const realDay = (t) => { const day = t.slice(0, 10); const d = new Date(`${day}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(day); };
const datedKey = (w) => Object.keys(DATED).find((k) => w[k] !== undefined);
const isRealDate = (w, key) => DATED[key].test(w[key]) && (key === 'answerTime' || realDay(w[key]));
// XPath puts numbers in order (and date() dates), not the text of a time
export const ordersTimes = (item) => item.enableWhen.some((w) => /[<>]/.test(w.operator) && (w.answerDateTime ?? w.answerTime) !== undefined);

const numberOf = (w) => w.answerInteger ?? w.answerDecimal ?? w.answerQuantity?.value;
const textOf = (w) => w.answerString ?? w.answerCoding?.code ?? w.answerReference?.reference;
function valueText(w) {
  const number = numberOf(w);
  if (number !== undefined) return String(number);
  if (w.answerBoolean !== undefined) return `'${w.answerBoolean}'`; // the text an ODM file holds: XPath reads any text as true()
  const dated = datedKey(w);
  if (dated) return !isRealDate(w, dated) ? null : dated === 'answerDate' ? `date('${w[dated]}')` : `'${w[dated]}'`;
  const text = textOf(w);
  return text === undefined ? null : quoted(text);
}

/** What an answer has to be, as FHIRPath over one answer: [its value, the one it is compared with], or null. */
function valuePath(w, type) {
  if (w.answerQuantity) return [`valueQuantity.value`, String(numberOf(w))];
  if (numberOf(w) !== undefined) return ['select(valueDecimal | valueInteger)', String(numberOf(w))];
  if (w.answerBoolean !== undefined) return ['valueBoolean', String(w.answerBoolean)];
  const dated = datedKey(w);
  if (dated) return !isRealDate(w, dated) ? null : { answerDate: ['valueDate.toDate()', `@${w[dated]}`], answerDateTime: ['valueDateTime.toDateTime()', `@${w[dated]}`], answerTime: ['valueTime.toTime()', `@T${w[dated]}`] }[dated];
  const text = textOf(w);
  if (text === undefined || /[<>]/.test(w.operator)) return null;
  return [w.answerCoding ? 'valueCoding.code' : w.answerReference ? 'valueReference.reference' : type === 'url' ? 'valueUri' : 'valueString', `'${quotedId(text)}'`];
}
/** One rule as FHIRPath: any answer of the question that passes, or none at all where an empty answer does. */
function rulePath(w, oid, type) {
  const answers = rows(oid);
  if (w.operator === 'exists') return `${answers}.${w.answerBoolean === false ? 'empty' : 'exists'}()`;
  const [value, wanted] = valuePath(w, type) ?? [];
  if (!value) return null;
  const unit = w.answerQuantity?.code ?? w.answerQuantity?.unit;
  const ofUnit = unit && !/[<>]/.test(w.operator) ? ` and (valueQuantity.code = '${quotedId(unit)}' or valueQuantity.unit = '${quotedId(unit)}')` : ''; // the builder minds the unit only then
  if (w.operator === '!=') return `(${answers}.empty() or ${answers}.where(iif(${value} = ${wanted}${ofUnit}, false, true)).exists())`;
  return `${answers}.where(${value} ${w.operator} ${wanted}${ofUnit}).exists()`;
}

/** The rules of an item, each as { xpath, shown }: XPath with the item OIDs by name (null: it has no such form); FHIRPath
 *  that holds for the same answers, where the import would not read the XPath as that. */
export function ruleParts(item, { typeOf, itemOf, oidOf }) {
  return (item.enableWhen || []).map((w) => {
    const named = (name) => { const oid = oidOf.get(name); return oid ? refText(oid) : null; };
    const target = itemOf(w.question);
    const type = typeOf(w.question);
    const oid = oidOf.get(w.question);
    const equality = w.operator === '=' || w.operator === '!=';
    if (!oid || !type || (w.operator !== 'exists' && !ODM_OPS.has(w.operator))) return { xpath: null };
    if ((w.answerQuantity && !isMeasured(target.type)) || (w.answerReference && target.type !== 'reference')) return { xpath: null }; // never equal
    const value = w.operator === 'exists' ? null : valueText(w);
    const shown = isEntriesName(type.chain?.at(-1)) ? rulePath(w, oid, target.type) : undefined;

    // typed, not picked: it is in the item beside the list
    const typed = target.type === 'open-choice' && w.answerString !== undefined && !(target.answerOption ?? []).some((o) => optionCode(o) === w.answerString);
    if (type.boxes) {
      const ticked = type.boxes.map((code) => [code, named(boxName(w.question, code))]);
      if (ticked.some(([, ref]) => !ref)) return { xpath: null };
      const isYes = ([, ref]) => `${ref} = 'true'`;
      const any = ticked.map(isYes).join(' or ');
      if (w.operator === 'exists') return { xpath: w.answerBoolean === false ? `not(${any})` : any };
      if (!equality || value === null) return { xpath: null };
      // a list with several answers passes when one of them does
      const rest = (code) => ticked.filter(([c]) => c !== code).map(isYes);
      if (typed) { const ref = named(otherName(w.question)); return { xpath: ref && [`${ref} ${w.operator} ${value}`, ...(w.operator === '=' ? [] : rest(otherCode(target)))].join(' or ') }; }
      const code = textOf(w);
      const box = ticked.find(([c]) => c === code);
      if (w.operator === '=') return { xpath: box ? isYes(box) : 'false()' };
      return { xpath: box ? [`not(${isYes(box)})`, ...rest(code)].join(' or ') : 'true()' };
    }
    const ref = typed ? named(otherName(w.question)) : refText(oid);
    if (!ref) return { xpath: null, shown };
    if (w.operator === 'exists') return { xpath: `${ref} ${w.answerBoolean === false ? '=' : '!='} ''`, shown };
    if (value === null || (target.type === 'reference' && !equality)) return { xpath: null };
    const unit = w.answerQuantity?.code ?? w.answerQuantity?.unit;
    if (unit && equality) { // the text of a number does not say its unit: only one with a single unit is told
      const units = unitsOf(target);
      if (units.length !== 1 || ![units[0].code, units[0].display].includes(unit)) return { xpath: null, shown: rulePath(w, oid, target.type) };
    }
    return { xpath: `${ref} ${w.operator} ${value}`, shown };
  });
}
