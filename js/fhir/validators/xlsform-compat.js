// ── XLSForm Compatibility Validator ──
// Reports what an XLSForm cannot hold before export. Off by default; the XLSForm export flow enables it for the report.
import { Validator } from './base.js';
import { FHIR } from '../urls/fhir.js';
import { APP_URL } from '../urls/app.js';
import { isMetadataExtension, isValidId } from '../converters/metadata-properties.js';
import { BUILDER_VERSION_EXTENSION_URL } from '../format-registry.js';
import { toSheets, calculatedCountHolds } from '../converters/xlsform/from-fhir.js';
import { fixedRepeatCount } from '../converters/xlsform/types.js';
import { togglesOf } from '../converters/xlsform/expr.js';

const XL = APP_URL.xlsformNs;
// what the exporter writes; any other extension is reported
const EXPORTED_EXTS = new Set([FHIR.itemControl, FHIR.hidden, FHIR.hiddenSdc, FHIR.minValue, FHIR.maxValue, FHIR.sliderStepValue, FHIR.minLength, FHIR.regex, FHIR.calculatedExpression, FHIR.constraint, FHIR.initialExpression, FHIR.mimeType, FHIR.enableWhenExpression, FHIR.itemMedia]);
const parse = (text) => { try { const v = JSON.parse(text); return Array.isArray(v) ? v : []; } catch { return []; } };
const stableToggles = (list) => JSON.stringify(list.map(({ expression, codes }) => [expression, codes]));
const isOurs = (url) => typeof url === 'string' && (url.startsWith(XL) || url === BUILDER_VERSION_EXTENSION_URL);
const WRITTEN_CONTROLS = new Set(['slider', 'drop-down', 'help']); // item controls the exporter turns into something

function walk(items, cb) { for (const i of items || []) { cb(i); walk(i.item, cb); } }

export class XLSFormCompatValidator extends Validator {
  constructor() {
    super();
    this.enabled = false;
  }

  get id()   { return 'xlsform-compat'; }
  get name() { return 'XLSForm Compatibility'; }
  get type() { return 'local'; }

  // eslint-disable-next-line no-unused-vars
  async _run(questJson, tree, values) {
    if (!questJson) return [];
    const issues = [];
    const warn = (nodeId, message) => issues.push({ severity: 'warning', nodeId, message });

    walk(questJson.item, (item) => {
      const id = item.linkId || '(unknown)';
      const label = item.text || id;
      if (item.type === 'reference') warn(id, `"${label}": type "reference" has no XLSForm equivalent — exported as a text question.`);
      if (item.type === 'quantity')  warn(id, `"${label}": type "quantity" (value + unit) has no XLSForm equivalent — exported as a text question.`);
      if (item.type === 'url')       warn(id, `"${label}": type "url" has no XLSForm equivalent — exported as a text question.`);
      if (item.code?.length) warn(id, `"${label}": item.code has no XLSForm equivalent and is dropped.`);
      const fixedRepeat = fixedRepeatCount(item) !== undefined || calculatedCountHolds(item); // written as repeat_count
      const made = (item.extension || []).find((e) => e?.url === XL + 'choice_filter_toggles')?.valueString; // the toggles that came from a choice_filter go back as its text, while unchanged
      const keptFilter = !!made && stableToggles(togglesOf(item, FHIR.answerOptionsToggleExpression)) === stableToggles(parse(made));
      for (const e of item.extension || []) {
        if (fixedRepeat && (e?.url === FHIR.minOccurs || e?.url === FHIR.maxOccurs)) continue;
        if (keptFilter && e?.url === FHIR.answerOptionsToggleExpression) continue;
        if (e?.url && !EXPORTED_EXTS.has(e.url) && !isOurs(e.url)) warn(id, `"${label}": extension "${e.url.split('/').pop()}" has no XLSForm equivalent and is dropped.`);
      }
      for (const e of item.extension || []) {
        if (e?.url !== FHIR.itemControl) continue;
        for (const k of e.valueCodeableConcept?.coding || []) {
          const usable = (k.code === 'slider' && item.type === 'integer') || (k.code === 'drop-down' && item.type === 'choice' && !item.repeats) || k.code === 'help';
          if (k.code && !(WRITTEN_CONTROLS.has(k.code) && usable)) warn(id, `"${label}": the item control "${k.code}" has no XLSForm equivalent for this question and is dropped.`);
        }
      }
      const options = item.answerOption || [];
      if (options.some((o) => [...(o.extension || []), ...(o.valueCoding?.extension || [])].some((e) => e?.url === FHIR.ordinalValue || e?.url === FHIR.itemWeight))) warn(id, `"${label}": the scores of the answer options have no XLSForm equivalent and are dropped.`);
      if (options.some((o) => o.valueCoding?.system)) warn(id, `"${label}": the code system of the answer options has no XLSForm equivalent and is dropped.`);
      const made2 = (item.extension || []).some((e) => e?.url === XL + 'read_only_toggle'); // one made from a read_only condition is reported with the sheets
      if (item._readOnly?.extension?.length && !made2) warn(id, `"${label}": the read-only condition has no XLSForm equivalent here and is dropped.`);
      if (item.disabledDisplay) warn(id, `"${label}": the disabled display has no XLSForm equivalent and is dropped.`);
      for (const field of ['prefix', 'definition']) if (item[field]) warn(id, `"${label}": item.${field} has no XLSForm equivalent and is dropped.`);
    });

    for (const e of questJson.extension || []) {
      if (e?.url && !isOurs(e.url) && !isMetadataExtension(e.url)) warn('', `Questionnaire extension "${e.url.split('/').pop()}" has no XLSForm equivalent and is dropped.`);
    }
    if (questJson.id && !isValidId(questJson.id)) warn('', `Questionnaire id "${questJson.id}" is not a valid FHIR id and will not be read back.`);
    if (questJson.text && questJson.text.status !== 'generated') warn('', 'The narrative text of the questionnaire has no XLSForm equivalent and is dropped.');
    if (questJson.modifierExtension?.length) warn('', 'Questionnaire modifierExtension has no XLSForm equivalent and is dropped.');
    const otherContained = (questJson.contained || []).filter((r) => r.resourceType !== 'ValueSet');
    if (otherContained.length) warn('', `Contained ${[...new Set(otherContained.map((r) => r.resourceType))].join(', ')} resources have no XLSForm equivalent and are dropped.`);
    toSheets(questJson, { issues });
    return issues;
  }
}
