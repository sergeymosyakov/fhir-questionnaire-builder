// ── What a REDCap field does not say of its question, in words for the export report ──
import { isHelp, isHiddenExt } from './action-tags.js';
import { plainKeyOf } from './field-item.js';
import { fixedUnit, isUnwritable, unitChoice, unitsOf } from './units.js';
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';

const WORDS = {
  initial: 'the initial value', [FHIR.initialExpression]: 'the initial value', maxLength: 'the maximum length', _readOnly: 'the read-only condition', required: 'the required flag',
  [FHIR.minLength]: 'the minimum length', [FHIR.regex]: 'the pattern', [FHIR.maxDecimalPlaces]: 'the number of decimal places', [FHIR.constraint]: 'the validation rule', [FHIR.itemControl]: 'the control',
  prefix: 'the prefix', definition: 'the definition', repeats: 'the repetition', _text: 'the translations or text formatting', code: 'the item code', answerConstraint: 'the answer constraint', disabledDisplay: 'the disabled display',
};
const word = (key) => WORDS[key] ?? (key.includes('/') ? `the extension "${key.split('/').pop()}"` : `"${key}"`);
// said in another way, or reported on their own
const ELSEWHERE = new Set(['linkId', 'text', 'type', 'item', 'extension', 'answerOption', 'answerValueSet', 'enableWhen', 'enableBehavior', 'readOnly', FHIR.calculatedExpression, FHIR.enableWhenExpression, FHIR.unit, FHIR.unitOption]);
// what a control is there without being named
const CONTROL_OF = { 'radio-button': (item) => !item.repeats, 'check-box': (item) => !!item.repeats };
const controlOf = (item) => item.extension?.find((e) => e?.url === FHIR.itemControl)?.valueCodeableConcept?.coding?.[0]?.code;
const isSet = (v) => v !== undefined && v !== false && !(Array.isArray(v) && !v.length);

/** Options have more than a code and a label. */
function ofOptions(options) {
  const some = (test) => options.some(test);
  return [
    some((o) => plainKeyOf(o)) && 'the kind of the answer options (text, number, date, reference)',
    some((o) => o.valueCoding?.system) && 'the code system of the answer options',
    some((o) => o.extension?.length || o._valueCoding || o._valueString || Object.keys(o.valueCoding ?? {}).some((k) => !['system', 'code', 'display'].includes(k))) && 'the extra settings of the answer options (scores, translations)',
  ].filter(Boolean);
}

/** What the fields of a quantity do not say of its units. */
function ofUnits(item, field) {
  if (item.type !== 'quantity') return [];
  const units = unitsOf(item);
  const fixed = fixedUnit(item);
  if (!fixed && field.type !== 'quantity') return ['that its unit belongs to the number (the unit is a question of its own when the file is loaded)'];
  const start = item.initial?.[0]?.valueQuantity;
  const wanted = start && (start.code ?? start.unit);
  return [
    units.some((u) => u.system || (u.code && unitChoice(u) !== u.code)) && 'the codes and code systems of the units',
    wanted && units.length && !units.some((u) => [u.code, u.display].includes(wanted)) && `the unit "${wanted}" of the initial value, which is none of its units`,
    !units.length && isUnwritable(wanted) && `the unit "${wanted}" of the initial value, which REDCap takes in no default`,
  ].filter(Boolean);
}

/**
 * @param item  a question or group
 * @param field the question as its field alone is read; undefined for a group
 * @param shown the rules (extensions of the item) that have a warning in the dictionary
 */
export function unsaidOf(item, field, shown = []) {
  const keys = Object.keys(item).filter((k) => !ELSEWHERE.has(k) && isSet(item[k]) && !isSet(field?.[k]));
  const said = new Set((field?.extension ?? []).map((e) => e.url));
  const urls = (item.extension ?? []).filter((e) => e?.url && !e.url.startsWith(APP_URL.redcapNs) && !ELSEWHERE.has(e.url) && !isHiddenExt(e) && !said.has(e.url) && !shown.includes(e)).map((e) => e.url);
  const chosen = field?.answerOption?.some((o) => o.initialSelected);
  const lost = [...keys.filter((k) => !(k === 'initial' && chosen)), ...urls].map(word);
  if (item.answerOption?.some((o) => o.initialSelected) && !chosen) lost.push(WORDS.initial);
  const drop = (what) => { const at = lost.indexOf(what); if (at >= 0) lost.splice(at, 1); };
  if (item.answerConstraint === (item.type === 'open-choice' ? 'optionsOrString' : 'optionsOnly')) drop(WORDS.answerConstraint);
  if (field?.type.endsWith('choice') && CONTROL_OF[controlOf(item)]?.(item)) drop(WORDS[FHIR.itemControl]);
  if (!field && isHelp(item)) drop(WORDS[FHIR.itemControl]); // the field note of its question
  if (item.type === 'group') drop(WORDS.repeats); // said on its own
  if (item.type === 'open-choice' && item.answerOption?.length && field?.type === 'choice') lost.unshift('that a free answer may be given (the field for it is a question of its own when the file is loaded)');
  if (['url', 'reference'].includes(item.type)) lost.unshift(`the type "${item.type}" (it is a text there)`);
  return [...new Set([...lost, ...(field ? [...ofOptions(item.answerOption ?? []), ...ofUnits(item, field)] : [])])];
}
