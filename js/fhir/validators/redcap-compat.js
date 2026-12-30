// ── REDCap Compatibility Validator ────────────────────────────────────────────
// Checks a FHIR Questionnaire for constructs that cannot be represented in
// REDCap Data Dictionary format and reports them as warnings/errors before export.
//
// Registered in validatorRegistry with enabled = false by default.
// The REDCap export flow enables it temporarily, runs validateModal in 'export'
// mode, then disables it again.

import { Validator } from './base.js';
import { APP_URL } from '../urls/app.js';
import { branchingOf, calcOf, choiceOf, isRewritten, lostConditions } from '../converters/redcap/export-context.js';
import { storedRows } from '../converters/redcap/from-fhir.js';
import { store } from '../converters/redcap/original.js';
import { convert } from '../converters/redcap/to-fhir.js';
import { allItems } from '../converters/redcap/refs.js';
import { unsaidOf } from '../converters/redcap/unsaid.js';
import { FHIR } from '../urls/fhir.js';
import { mainOf } from '../converters/redcap/companions.js';
import { scanTags, VALUE_TAG } from '../converters/redcap/action-tags.js';
import { TEXT_VALIDATION_EXT } from '../converters/redcap/validation-types.js';

const RC         = APP_URL.redcapNs;

const BACK = 'It comes back when the file is loaded here, if the original questionnaire is kept in the file.';
const METADATA = ['url', 'name', 'version', 'identifier', 'publisher', 'description', 'purpose', 'copyright', 'contact', 'useContext', 'jurisdiction', 'code', 'contained'];

/** Recursively walk FHIR item array. cb(item, depth, above) called for each item; above: the items it lies in. */
function walk(items, cb, depth = 0, above = []) {
  for (const item of items || []) {
    cb(item, depth, above);
    if (item.item) walk(item.item, cb, depth + 1, [...above, item]);
  }
}

/** Does a calculation read entries of a repeating group it does not lie in? */
function readsEntries(item, ctx) {
  const here = new Set(ctx.entries.get(item.linkId));
  const text = item.extension?.find((e) => e?.url === FHIR.calculatedExpression)?.valueExpression?.expression;
  return [...String(text).matchAll(/linkId\s*=\s*'([^']*)'/g)].some((m) => ctx.entries.get(m[1])?.some((g) => !here.has(g)));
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
    const { rows, ctx, stored, whole } = storedRows(questJson);
    const fields = new Map(allItems(convert(stored.rows, { flat: true }).questionnaire.item).map((i) => [i.linkId, i]));
    const rowOf = new Map(rows.map((r) => [r.variable, r]));
    const shown = new Map(); // field → the places of its rules that have a warning
    for (const r of rows) if (stored.checks[r.variable] !== undefined) shown.set(mainOf(r), [...shown.get(mainOf(r)) ?? [], stored.checks[r.variable]]);
    const rulesOf = (item) => (shown.get(ctx.nameOf(item.linkId)) ?? []).map((at) => item.extension[at]);
    const firstRow = (group) => rowOf.get(ctx.nameOf(allItems(group.item).find((i) => rowOf.has(ctx.names.get(i.linkId)))?.linkId));
    for (const name of ctx.variables.keys()) issues.push({ severity: 'info', nodeId: '', message: `The variable "${name}" is asked for as a field of the form "Variables": REDCap has no variables.` });
    for (const v of ctx.items.find((form) => !questJson.item?.includes(form))?.item ?? []) {
      const value = scanTags(v.extension[0].valueString).find((t) => t.name === VALUE_TAG)?.value;
      if (value) issues.push({ severity: 'warning', nodeId: '', message: `The value of the variable "${v.linkId}" holds square brackets, both kinds of quotes or a line break, which REDCap takes in no default: the field starts empty there. The value itself is kept in its annotation.` });
    }
    // a REDCap section runs until the next header, so a field after a sub-group is read as part of it
    const sectionEnds = (items, depth) => {
      let section = null;
      let last = null; // the header that REDCap goes on with
      for (const child of items || []) {
        if (child.type === 'group') {
          const header = depth === 1 && firstRow(child)?.sectionHeader?.trim();
          if (header) {
            if (last === header) issues.push({ severity: 'warning', nodeId: child.linkId || '', message: `"${header}": two sections with this title follow one another, and a dictionary loaded without its original has one of them. ${BACK.replace('It comes back', 'They are two again')}` });
            section = child;
            last = header;
          }
          sectionEnds(child.item, depth + 1);
        }
        else if (section) { issues.push({ severity: 'warning', nodeId: child.linkId || '', message: `"${child.text || child.linkId}": REDCap has no end of a section, so there it becomes part of the section "${section.text || section.linkId}" before it. ${BACK.replace('It comes back', 'It stands after the section again')}` }); section = null; }
      }
    };
    sectionEnds(questJson.item, 0);

    walk(questJson.item, (item, depth, above) => {
      const id = item.linkId || '(unknown)';

      // ── Group nesting depth ───────────────────────────────────────────
      if (item.type === 'group') {
        if (depth >= 2 && !hasRcOrigin(item) && firstRow(item)) {
          issues.push({
            severity: 'warning', nodeId: id,
            message: `Group "${item.text || id}" is nested at depth ${depth + 1}. REDCap supports at most 2 levels (Form → Section). There it is flattened into its parent section. ${BACK.replace('It comes back', 'It is a group again')}`,
          });
        }
      }

      const calc = item.type === 'group' ? null : calcOf(item, ctx);
      const words = [...unsaidOf(item, fields.get(ctx.nameOf(item.linkId)), rulesOf(item)), ...lostConditions(item, ctx, above)];
      if (words.length) issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": REDCap does not use ${words.join(', ')}. ${BACK}` });
      if (item.type === 'group' && !firstRow(item)) issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": the group has no questions, so there is no form or section of it in REDCap. ${BACK}` });
      if (calc?.field && readsEntries(item, ctx)) issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": the calculation reads the entries of a repeating group; REDCap reads one of them.` });
      if (item.type === 'group' && item.repeats) issues.push({ severity: 'warning', nodeId: id, message: depth ? `"${item.text || id}": REDCap repeats whole forms only, so this group is asked once there. ${BACK.replace('It comes back', 'It repeats again')}` : `"${item.text || id}": a Data Dictionary cannot say that a form repeats. Turn it on in the project setup of REDCap (repeating instruments).` });
      const name = ctx.names.get(String(item.linkId));
      if (name && name !== item.linkId) issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": "${item.linkId}" is not a valid REDCap variable name; it is written as "${name}".` });

      if (item.type === 'group') return; // rest of checks for field items only

      // ── answerValueSet by URL ─────────────────────────────────────────
      if (item.answerValueSet) {
        issues.push({
          severity: 'error', nodeId: id,
          message: `"${item.text || id}": answerValueSet by URL ("${item.answerValueSet}") cannot be represented in REDCap — choices must be inline. It is written as a text field.`,
        });
      }

      if (allItems(item.item).some((i) => rowOf.has(ctx.names.get(i.linkId)))) issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": REDCap has no questions inside a question, so they stand after it there. ${BACK.replace('It comes back', 'They are inside it again')}` });

      const choices = (item.answerOption || []).map(choiceOf);
      if (choices.some((c) => c && (isRewritten(c.code, false) || c.label.includes('|')))) issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": REDCap separates choices with "|" and a code from its label with ",": in codes both are written as "_", in labels "|" as "/".` });
      if (ctx.checkboxIds.has(item.linkId) && choices.some((c) => c && /[()[\]]/.test(ctx.codes.get(item.linkId).has(c.code) ? c.code : ''))) issues.push({ severity: 'warning', nodeId: id, message: `"${item.text || id}": REDCap names a checkbox option as [field(code)], so brackets in its codes are written as "_".` });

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

    const unused = (questJson.extension ?? []).filter((e) => e?.url === FHIR.variable && !ctx.variables.has(e.valueExpression?.name)).map((e) => `"${e.valueExpression?.name}"`);
    if (unused.length) issues.push({ severity: 'warning', nodeId: '', message: `REDCap has no variables, and no field stands for ${unused.join(', ')}: a formula or condition that reads one is written with what it calculates, where REDCap can say that. ${BACK}` });
    const metadata = METADATA.filter((f) => questJson[f]?.length);
    if (questJson.extension?.some((e) => e?.url && !e.url.startsWith(RC) && !e.url.endsWith('builder-target-version') && e.url !== FHIR.variable)) metadata.push('extensions');
    if (metadata.length) issues.push({ severity: 'warning', nodeId: '', message: `REDCap does not use the questionnaire's ${metadata.join(', ')}. ${BACK}` });
    if (rows.length && !whole() && !store(rows.map((r) => ({ ...r })), stored)) issues.push({ severity: 'warning', nodeId: '', message: 'The questionnaire is too long to be stored in so few fields, so the original is not kept in the file, and what REDCap does not use does not come back.' });

    return issues;
  }
}
