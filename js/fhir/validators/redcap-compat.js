// ── REDCap Compatibility Validator ────────────────────────────────────────────
// Checks a FHIR Questionnaire for constructs that cannot be represented in
// REDCap Data Dictionary format and reports them as warnings/errors before export.
//
// Registered in validatorRegistry with enabled = false by default.
// The REDCap export flow enables it temporarily, runs validateModal in 'export'
// mode, then disables it again.

import { Validator } from './base.js';
import { FHIR } from '../urls/fhir.js';
import { APP_URL } from '../urls/app.js';
import { branchingOf, calcOf, calcField, choiceOf, contextOf, isRewritten, lostConditions, recoded, withGroupFlags } from '../converters/redcap/from-fhir.js';
import { tagsOf, scanTags, VALUE_TAG } from '../converters/redcap/action-tags.js';
import { TEXT_VALIDATION_EXT } from '../converters/redcap/validation-types.js';

const _ITEM_CTRL = FHIR.itemControl;
const RC         = APP_URL.redcapNs;

// extensions the exporter turns into REDCap, or that have a check of their own below
const HANDLED_EXTS = new Set([_ITEM_CTRL, FHIR.calculatedExpression, FHIR.minValue, FHIR.maxValue, FHIR.enableWhenExpression, FHIR.hidden, FHIR.hiddenSdc, FHIR.initialExpression, FHIR.minLength, FHIR.regex]);
const METADATA = ['url', 'name', 'version', 'identifier', 'publisher', 'description', 'purpose', 'copyright', 'contact', 'useContext', 'jurisdiction', 'code', 'contained'];

// a REDCap dropdown: one answer only
const isDropDown = (item) => !!item.extension?.some((e) => e?.url === _ITEM_CTRL && e.valueCodeableConcept?.coding?.[0]?.code === 'drop-down');

/** Settings of an item or group that the Data Dictionary export does not write, in words. */
function unwritten(item, ctx, above, calc) {
  const has = (...urls) => (item.extension || []).some((e) => urls.includes(e?.url));
  const group = item.type === 'group';
  const out = [];
  const tagged = group ? null : tagsOf(withGroupFlags(recoded(item, ctx), above), calcField(calc)); // a field says these with action tags
  if (tagged) out.push(...tagged.unwritten);
  out.push(...lostConditions(item, ctx, above));
  if (group && (item.initial?.length || has(FHIR.initialExpression))) out.push('the initial value');
  if (item._readOnly?.extension?.length) out.push('the read-only condition');
  if (group && item.maxLength) out.push('the maximum length');
  if (has(FHIR.minLength)) out.push('the minimum length');
  if (has(FHIR.regex)) out.push('the pattern');
  if (item.prefix) out.push('the prefix');
  if (item.definition) out.push('the definition');
  if (item.repeats && (isDropDown(item) || !['choice', 'open-choice'].includes(item.type))) out.push('the repetition');
  if (item.answerOption?.some((o) => o.valueCoding?.system)) out.push('the code system of the answer options');
  if (item._text?.extension?.length) out.push('the translations or text formatting');
  if (item.answerOption?.some((o) => o.extension?.length || o._valueCoding?._display || o._valueString)) out.push('the extra settings of the answer options (scores, translations)');
  if (item.answerConstraint && item.answerConstraint !== 'optionsOnly') out.push('the answer constraint');
  if (item.disabledDisplay) out.push('the disabled display');
  if (group && item.required) out.push('the required flag');
  return out;
}

/** Recursively walk FHIR item array. cb(item, depth, above) called for each item; above: the items it lies in. */
function walk(items, cb, depth = 0, above = []) {
  for (const item of items || []) {
    cb(item, depth, above);
    if (item.item) walk(item.item, cb, depth + 1, [...above, item]);
  }
}

/** Check if item has a round-trip redcap extension (already converted from REDCap). */
function hasRcOrigin(item) {
  return (item.extension || []).some(e => e?.url?.startsWith(RC) && e.url !== TEXT_VALIDATION_EXT); // a remembered format is not an origin
}

export class REDCapCompatValidator extends Validator {
  constructor() {
    super();
    this.enabled = false; // off by default — enabled only during REDCap export
  }

  get id()   { return 'redcap-compat'; }
  get name() { return 'REDCap Compatibility'; }
  get type() { return 'local'; }

  // eslint-disable-next-line no-unused-vars
  async _run(questJson, tree, values) {
    if (!questJson) return [];
    const issues = [];

    // Track max group nesting depth
    let maxGroupDepth = 0;
    const ctx = contextOf(questJson);
    for (const name of ctx.variables.keys()) issues.push({ severity: 'info', nodeId: '', message: `The variable "${name}" is asked for as a field of the form "Variables": REDCap has no variables.` });
    for (const v of ctx.items.find((form) => !questJson.item?.includes(form))?.item ?? []) {
      const value = scanTags(v.extension[0].valueString).find((t) => t.name === VALUE_TAG)?.value;
      if (value) issues.push({ severity: 'warning', nodeId: '', message: `The value of the variable "${v.linkId}" holds square brackets, both kinds of quotes or a line break, which REDCap takes in no default: the field starts empty there. The value itself is kept in its annotation.` });
    }
    // a REDCap section runs until the next header, so a field after a sub-group is read as part of it
    const sectionEnds = (items, depth) => {
      let section = null;
      for (const child of items || []) {
        if (child.type === 'group') { if (depth === 1) section = child; sectionEnds(child.item, depth + 1); }
        else if (section) { issues.push({ severity: 'warning', nodeId: child.linkId || '', message: `"${child.text || child.linkId}": REDCap has no end of a section, so it becomes part of the section "${section.text || section.linkId}" before it.` }); section = null; }
      }
    };
    sectionEnds(questJson.item, 0);

    walk(questJson.item, (item, depth, above) => {
      const id = item.linkId || '(unknown)';

      // ── Group nesting depth ───────────────────────────────────────────
      if (item.type === 'group') {
        if (depth > maxGroupDepth) maxGroupDepth = depth;
        if (depth >= 2 && !hasRcOrigin(item)) {
          issues.push({
            severity: 'warning', nodeId: id,
            message: `Group "${item.text || id}" is nested at depth ${depth + 1}. REDCap supports at most 2 levels (Form → Section). It will be flattened into its parent section.`,
          });
        }
      }

      const calc = item.type === 'group' ? null : calcOf(item, ctx);
      const lost = unwritten(item, ctx, above, calc);
      const extra = [...new Set((item.extension || []).map((e) => e?.url).filter((u) => u && !u.startsWith(RC) && !HANDLED_EXTS.has(u)))];
      for (const url of extra) issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": extension "${url.split('/').pop()}" has no REDCap equivalent and will be dropped.` });
      if (lost.length) issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": not written to REDCap: ${lost.join(', ')}.` });
      const name = ctx.names.get(String(item.linkId));
      if (name && name !== item.linkId) issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": "${item.linkId}" is not a valid REDCap variable name; it is written as "${name}".` });

      if (item.type === 'group') return; // rest of checks for field items only

      // ── answerValueSet by URL ─────────────────────────────────────────
      if (item.answerValueSet) {
        issues.push({
          severity: 'error', nodeId: id,
          message: `"${item.text || id}": answerValueSet by URL ("${item.answerValueSet}") cannot be represented in REDCap — choices must be inline. The field will be exported with empty choices.`,
        });
      }

      if (item.type === 'url') issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": type "url" has no REDCap equivalent — will be exported as a text field.` });
      const choices = (item.answerOption || []).map(choiceOf);
      if (choices.includes(null)) issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": answer options that are references cannot be written to REDCap.` });
      if (choices.some((c) => c && (isRewritten(c.code, false) || c.label.includes('|')))) issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": REDCap separates choices with "|" and a code from its label with ",": in codes both are written as "_", in labels "|" as "/".` });
      if (ctx.checkboxIds.has(item.linkId) && choices.some((c) => c && /[()[\]]/.test(ctx.codes.get(item.linkId).has(c.code) ? c.code : ''))) issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": REDCap names a checkbox option as [field(code)], so brackets in its codes are written as "_".` });
      if (item.enableWhen?.some((w) => /'[^]*"|"[^]*'/.test(w.answerString ?? w.answerCoding?.code ?? ''))) issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": the show-when condition compares with a text holding both kinds of quotes, which branching logic cannot say.` });

      // ── item.code ─────────────────────────────────────────────────────
      if (item.code && item.code.length > 0) {
        issues.push({
          severity: 'warning', nodeId: id,
          message: `"${item.text || id}": item.code (FHIR Coding) has no REDCap equivalent and will be dropped.`,
        });
      }

      // ── Complex enableWhen (mixed AND/OR or unsupported operators) ────
      if (!hasRcOrigin(item) && item.enableWhen && item.enableWhen.length > 1) {
        const hasAllOp = item.enableBehavior === 'all' || !item.enableBehavior;
        const hasAnyOp = item.enableBehavior === 'any';
        if (!hasAllOp && !hasAnyOp) {
          issues.push({
            severity: 'warning', nodeId: id,
            message: `"${item.text || id}": enableBehavior "${item.enableBehavior}" is not supported in REDCap. Branching logic may be incorrect.`,
          });
        }
      }

      // ── Item types with no REDCap equivalent ──────────────────────────
      if (item.type === 'open-choice') {
        const lost = isDropDown(item) ? 'the free answer is not exported' : 'it is exported as a text field, where neither the options nor the free answer work';
        issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": REDCap has no choice with a free answer — ${lost}.` });
      }
      if (item.type === 'reference') {
        issues.push({
          severity: 'warning', nodeId: id,
          message: `"${item.text || id}": type "reference" (FHIR resource reference) has no REDCap equivalent — will be exported as a text field.`,
        });
      }
      if (item.type === 'quantity') {
        issues.push({
          severity: 'warning', nodeId: id,
          message: `"${item.text || id}": type "quantity" (value + unit) has no direct REDCap equivalent — will be exported as a text field. Consider splitting into two fields.`,
        });
      }

      // ── formulas and branching logic written from the builder ─────────
      if (calc?.replaced) {
        issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": the imported formula, which was never calculated here, is ${calc.lost ? 'not written any more, since the question has a calculation of the builder' : 'replaced by the calculation made in the builder'}: ${calc.replaced}` });
      }
      if (calc?.dropped) {
        issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": the imported formula is not written, because the question is not a decimal number any more.` });
      }
      if (calc?.lost) {
        issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": REDCap cannot say the calculation, so the field is written without it, to be filled in by hand: ${calc.lost}` });
      }
      if (branchingOf(item, ctx, above).replaced) {
        issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": the imported branching logic, which was never applied here, is replaced by the conditions set in the builder.` });
      }
    });

    const metadata = METADATA.filter((f) => questJson[f]?.length);
    if (questJson.extension?.some((e) => e?.url && !e.url.startsWith(RC) && !e.url.endsWith('builder-target-version') && !(e.url === FHIR.variable && ctx.variables.has(e.valueExpression?.name)))) metadata.push('extensions');
    if (metadata.length) issues.push({ severity: 'warning', nodeId: '', message: `The questionnaire's ${metadata.join(', ')} cannot be written to a Data Dictionary.` });

    return issues;
  }
}
