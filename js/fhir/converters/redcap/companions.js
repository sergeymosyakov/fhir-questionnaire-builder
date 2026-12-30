// ── Fields that stand beside a REDCap field for what one field cannot hold ──
// "Other" of a choice with a free answer, the unit of a quantity, and the warning of a rule. A tag names their question;
// one that was made into something else in REDCap is a question of its own.
import { FHIR } from '../../urls/fhir.js';
import { scanTags } from './action-tags.js';
import { isYes, plainKeyOf } from './field-item.js';
import { answerPath } from '../formula/to-fhirpath.js';
import { codingAsUnit, unitChoice } from './units.js';
import { textValidationToFhirType } from './validation-types.js';

const OTHER_TAG = 'FHIR-OTHER';
const UNIT_TAG = 'FHIR-UNIT';
const CHECK_TAG = 'FHIR-CHECK';
const COMPANION_TAGS = new Set([OTHER_TAG, UNIT_TAG, CHECK_TAG]);
export const OTHER = 'Other';

const quoted = (v) => (v.includes("'") ? `"${v}"` : `'${v}'`);
const optionCode = (o) => String(o.valueCoding?.code ?? o.valueString ?? o.valueInteger ?? '');

// ── "Other" ──
export const openLabelOf = (item) => item.extension?.find((e) => e?.url === FHIR.openLabel)?.valueString || OTHER;
/** The code of the added option: not one that the question has. */
export function otherCode(item) {
  const codes = new Set((item.answerOption ?? []).map(optionCode));
  let code = 'other';
  for (let n = 2; codes.has(code); n++) code = `other_${n}`;
  return code;
}
const otherLogic = (main, code) => (main.fieldType === 'checkbox' ? `[${main.variable}(${code})] = '1'` : `[${main.variable}] = ${quoted(code)}`);

// ── rows ──
export const EMPTY_ROW = Object.fromEntries(['variable', 'form', 'sectionHeader', 'fieldType', 'fieldLabel', 'choices', 'fieldNote', 'textValidation', 'textValidationMin', 'textValidationMax', 'identifier', 'branchingLogic', 'required', 'alignment', 'questionNumber', 'matrixGroup', 'matrixRanking', 'annotation'].map((k) => [k, '']));
const flags = (main, ...names) => scanTags(main.annotation).filter((t) => names.includes(t.name)).map((t) => `@${t.name}`);
const annotate = (...parts) => parts.flat().filter(Boolean).join(' ');
const unitFieldLabel = (main) => `${main.fieldLabel} (unit)`;

/** The text field for the free answer of `main`. */
export const otherRow = (main, variable, code, label) => ({ ...EMPTY_ROW, variable, form: main.form, fieldType: 'text', fieldLabel: label, required: main.required, identifier: main.identifier,
  branchingLogic: otherLogic(main, code), annotation: annotate(flags(main, 'HIDDEN', 'READONLY'), `@${OTHER_TAG}="${main.variable}"`) });

/** The field for the unit of `main`: a dropdown of the units, or a text. */
export const unitRow = (main, variable, choices, start) => ({ ...EMPTY_ROW, variable, form: main.form, fieldType: choices ? 'dropdown' : 'text', fieldLabel: unitFieldLabel(main), choices, required: main.required, identifier: main.identifier,
  branchingLogic: main.branchingLogic, annotation: annotate(flags(main, 'HIDDEN', 'READONLY'), start && `@DEFAULT=${start.includes('"') ? `'${start}'` : `"${start}"`}`, `@${UNIT_TAG}="${main.variable}"`) });

/** The warning shown while a rule of `main` is broken. */
export const checkRow = (main, variable, label, broken) => ({ ...EMPTY_ROW, variable, form: main.form, fieldType: 'descriptive', fieldLabel: label,
  branchingLogic: main.branchingLogic ? `(${main.branchingLogic}) and (${broken})` : broken, annotation: annotate(flags(main, 'HIDDEN'), `@${CHECK_TAG}="${main.variable}"`) });

// ── reading them back ──
const tagOf = (row) => scanTags(row.annotation).find((t) => COMPANION_TAGS.has(t.name) && t.value);
/** The question a field stands beside, by its tag. */
export const mainOf = (row) => tagOf(row)?.value;
/** The cell of the choices as [code, label]. */
export const choiceList = (text) => text.split('|').map((part) => { const at = part.indexOf(','); return at < 0 ? [part.trim(), part.trim()] : [part.slice(0, at).trim(), part.slice(at + 1).trim()]; }).filter(([code]) => code);

const NUMBERS = new Set(['integer', 'decimal']);
const PLAIN = ['fieldNote', 'textValidation', 'textValidationMin', 'textValidationMax', 'alignment', 'questionNumber', 'matrixGroup', 'matrixRanking'];
/** Is a row nothing but its companion: no cell or annotation of its own, except the action tags `known`? */
function isBare(row, types, known) {
  const tags = scanTags(row.annotation);
  let left = row.annotation;
  for (const t of [...tags].reverse()) if (COMPANION_TAGS.has(t.name) || known.includes(t.name)) left = left.slice(0, t.start) + left.slice(t.stop);
  return types.includes(row.fieldType) && PLAIN.every((k) => !row[k].trim()) && !left.trim();
}

/** The rows that `stays` keeps; a section header on another one goes to the next of its form. */
export function withHeaders(rows, stays) {
  let waiting = null;
  return rows.flatMap((row) => {
    if (!stays(row)) { if (row.sectionHeader.trim()) waiting = row; return []; }
    const header = waiting?.form === row.form && !row.sectionHeader.trim() ? waiting.sectionHeader : row.sectionHeader;
    waiting = null;
    return [header === row.sectionHeader ? row : { ...row, sectionHeader: header }];
  });
}

/** A row without the tag that made it a companion: a question of its own. */
function release(row) {
  const tag = tagOf(row);
  row.annotation = (row.annotation.slice(0, tag.start).trimEnd() + row.annotation.slice(tag.stop)).trim();
}

// ── what logic reads of them ──
/** The type of the field for the unit of `main`, which logic reads as a part of the answer; coded: its choices are codes. */
export const unitType = (main, coded) => ({ type: 'string', codes: [], path: `${answerPath(main)}.first().valueQuantity.${coded ? 'code' : 'unit'}` });
/** The type of the field for the free answer of `main`; null when a picked option is a text too. */
export const otherType = (main, options) => ((options ?? []).some((o) => plainKeyOf(o) === 'valueString') ? null : { type: 'string', codes: [], path: `${answerPath(main)}.valueString.first()` });

/** Conditions on companions as conditions on the question itself; null when they say something else about them. */
export function joinRules(parsed, { otherOf, unitOf }) {
  const out = [];
  const chosen = new Map([...otherOf.values()].map((main) => [main.name, main.other])); // question → the code of its added option
  for (const w of parsed?.enableWhen ?? []) {
    const value = String(w.answerDecimal ?? w.answerCoding?.code ?? '');
    if (w.operator !== 'exists' && chosen.get(w.question) === value) return null;
    const equality = w.operator === '=' || w.operator === '!=';
    if (otherOf.has(w.question)) {
      const main = otherOf.get(w.question);
      if (!equality || !value || main.codes.includes(value)) return null;
      out.push({ question: main.name, operator: w.operator, answerString: value });
    } else if (unitOf.has(w.question)) {
      const main = unitOf.get(w.question);
      const last = out.at(-1);
      const joined = last?.question === main.name && last.operator === w.operator && last.answerDecimal !== undefined && (w.operator === '=' ? parsed.enableBehavior === 'all' : w.operator === '!=' && parsed.enableBehavior === 'any');
      if (!joined || !value) return null;
      const unit = main.units.find((u) => unitChoice(u) === value);
      out[out.length - 1] = { question: main.name, operator: w.operator, answerQuantity: { value: last.answerDecimal, ...(unit ? codingAsUnit(unit) : { unit: value }) } };
    } else out.push(w);
  }
  return parsed && { enableWhen: out, enableBehavior: parsed.enableBehavior };
}

/** Does logic ask whether the added option was chosen? */
export function asksFor(text, name, code) {
  const literal = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\[${name}\\(${literal}\\)\\]|\\[${name}\\]\\s*(?:<=|>=|<>|!=|[=<>])\\s*(['"]?)${literal}\\1(?![\\w-])`).test(text);
}

/**
 * Takes the companions out of the rows of a dictionary.
 * @param was       name → the row as it was exported, when that is known
 * @param apart     names of companions that have to stay questions, since other fields read them in a way the builder has no words for
 * @param readable  can this logic be converted?
 * @returns {{ rows, joined: Map<string, { other?, unit?, checks: Array }>, otherOf: Map, unitOf: Map }}
 */
export function takeCompanions(allRows, { was = () => undefined, apart = new Set(), readable = () => true, issues }) {
  const mains = new Map(allRows.filter((row) => !tagOf(row)).map((row) => [row.variable, row]));
  const joined = new Map();
  const of = (name) => { if (!joined.has(name)) joined.set(name, { checks: [] }); return joined.get(name); };
  const aliases = { otherOf: new Map(), unitOf: new Map() };
  const gone = new Set();

  // the companion itself before a copy of it, which has another name
  const report = (row, main, what, before) => {
    const flags = (r) => scanTags(r.annotation).map((t) => t.name);
    const differs = (test) => test(row) !== test(main) && (!before || test(row) !== test(before));
    const lost = [['required flag', (r) => isYes(r.required)], ['identifier flag', (r) => isYes(r.identifier)], ['place in the form', (r) => r.form], ...['HIDDEN', 'READONLY'].map((n) => [`@${n}`, (r) => flags(r).includes(n)])].filter(([, test]) => differs(test)).map(([name]) => name);
    if (what === 'the unit' && row.fieldLabel !== (before?.fieldLabel ?? unitFieldLabel(main))) lost.unshift(`label "${row.fieldLabel}"`);
    if (lost.length) issues.push({ severity: 'warning', nodeId: main.variable, message: `"${row.variable}": the field holds ${what} of "${main.variable}", which has no settings of its own here, so this is not kept: ${lost.join(', ')}. Set it on "${main.variable}".` });
  };
  const found = allRows.filter(tagOf).sort((a, b) => !was(a.variable) - !was(b.variable));
  for (const row of found) {
    const { name: kind, value } = tagOf(row);
    const main = mains.get(value);
    const before = was(row.variable);
    const sameLogic = (logic) => row.branchingLogic === logic || (before && row.branchingLogic === before.branchingLogic);
    const part = main && of(value);
    if (main && !apart.has(row.variable)) {
      if (kind === OTHER_TAG && !part.other && ['radio', 'dropdown', 'checkbox'].includes(main.fieldType) && isBare(row, ['text'], ['HIDDEN', 'READONLY'])) {
        const options = choiceList(main.choices);
        const added = options.find(([code]) => row.branchingLogic === otherLogic(main, code));
        if (added) {
          // the label may be edited on the field or on the option
          const label = before && row.fieldLabel === before.fieldLabel && added[1] !== row.fieldLabel.replace(/\|/g, '/') ? added[1] : row.fieldLabel;
          aliases.otherOf.set(row.variable, { name: value, codes: options.map(([code]) => code).filter((code) => code !== added[0]), other: added[0] });
          part.other = { code: added[0], label: label === OTHER ? added[1] : label };
          report(row, main, 'the free answer', before);
          gone.add(row);
        }
      } else if (kind === UNIT_TAG && !part.unit && main.fieldType === 'text' && NUMBERS.has(textValidationToFhirType(main.textValidation)) && isBare(row, ['dropdown', 'radio', 'text'], ['HIDDEN', 'READONLY', 'DEFAULT']) && (sameLogic(main.branchingLogic) || !row.branchingLogic.trim())) {
        const units = choiceList(row.choices).map(([code, display]) => ({ code, display }));
        const start = scanTags(row.annotation).find((t) => t.name === 'DEFAULT')?.value ?? '';
        aliases.unitOf.set(row.variable, { name: value, units });
        part.unit = { units, start };
        gone.add(row);
        report(row, main, 'the unit', before);
      } else if (kind === CHECK_TAG && isBare(row, ['descriptive'], ['HIDDEN']) && !part.checks.some((c) => c.variable === row.variable) && (before ? sameLogic() || readable(row.branchingLogic) : !was(value) && readable(row.branchingLogic))) {
        part.checks.push(row);
        gone.add(row);
      }
    }
    if (gone.has(row)) continue;
    release(row);
    const what = { [OTHER_TAG]: 'the free answer', [UNIT_TAG]: 'the unit', [CHECK_TAG]: 'the warning of a rule' }[kind];
    issues.push({ severity: 'warning', nodeId: row.variable, message: main ? `"${row.variable}" was ${what} of "${value}". It was changed or copied in REDCap, or is read in a way this builder has no words for, so it is a question of its own.` : `"${row.variable}" was ${what} of "${value}", which is not in the file any more, so it is a question of its own.` });
  }
  return { rows: withHeaders(allRows, (r) => !gone.has(r)), joined, ...aliases };
}
