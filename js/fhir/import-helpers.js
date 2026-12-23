// ── FHIR import: pure helper functions ───────────────────────────────────────
// No side-effects, no state imports. Used by import-item.js and import.js.
import { itemExtensions } from './item-extensions/index.js';
import { flattenExpansion } from './expansion.js';
import { FHIR } from './urls/fhir.js';
export function _collectUnknownExtensions(fhirItem, node) {
  const unknown = (fhirItem.extension || []).filter(e => itemExtensions.isPassThrough(e, fhirItem, node)); // what no extension class takes stays as written
  return unknown.length ? unknown.map(e => JSON.parse(JSON.stringify(e))) : null;
}

// What `_text` and `_prefix` carry that no node property holds (translations live in the translations store)
const TEXT_OWNED = new Set([FHIR.translation, FHIR.renderingStyle, FHIR.renderingXhtml, FHIR.renderingMarkdown]);
export function _collectPrimitiveExtras(fhirItem, node) {
  const text = (fhirItem._text?.extension || []).filter(e => !TEXT_OWNED.has(e.url));
  if (text.length) node._textExtensions = JSON.parse(JSON.stringify(text));
  if (fhirItem._prefix) node._prefixElement = { of: fhirItem.prefix, element: JSON.parse(JSON.stringify(fhirItem._prefix)) };
}

// modifierExtension is never interpreted; kept verbatim so a re-export does not change the item's meaning
export function _collectModifierExtensions(fhirItem) {
  return Array.isArray(fhirItem.modifierExtension) && fhirItem.modifierExtension.length
    ? JSON.parse(JSON.stringify(fhirItem.modifierExtension)) : null;
}

// FHIR item.type → our itemType
export function fhirTypeToItemType(t) {
  if (t === 'boolean')                                  return 'checkbox';
  if (t === 'integer')                                        return 'integer';
  if (t === 'decimal')                                         return 'decimal';
  if (t === 'quantity')                                 return 'quantity';
  if (t === 'choice' || t === 'coding')                  return 'select'; // 'coding' = DSTU2 legacy
  if (t === 'open-choice')                              return 'open-choice';
  if (t === 'display')                                  return 'display';
  if (t === 'date')              return 'date';
  if (t === 'dateTime')          return 'dateTime';
  if (t === 'time')              return 'time';
  if (t === 'url')                                      return 'url';
  if (t === 'attachment')                               return 'attachment';
  if (t === 'reference')                                return 'reference';
  return 'text'; // string, text
}

// answerOption[] → comma-separated options string in "code=display" format.
// For non-valueCoding types, produces a plain string so the editor shows something.
export function fhirOptsToStr(opts) {
  return (opts || []).map(o => {
    if (o.valueCoding) {
      const code    = o.valueCoding.code    || '';
      const display = o.valueCoding.display || '';
      if (code && display && code !== display) return code + '=' + display;
      return display || code;
    }
    if (o.valueString    !== undefined) return o.valueString;
    if (o.valueInteger   !== undefined) return String(o.valueInteger);
    if (o.valueDate      !== undefined) return o.valueDate;
    if (o.valueTime      !== undefined) return o.valueTime;
    if (o.valueReference) {
      return (typeof o.valueReference === 'string'
        ? o.valueReference
        : (o.valueReference.reference || ''));
    }
    return '';
  }).filter(Boolean).join(', ');
}

// Returns true if any option uses a non-Coding value type.
// When true, _rawAnswerOptions must be stored on import for round-trip fidelity.
export function hasNonCodingOpts(opts) {
  return (opts || []).some(o => !o.valueCoding);
}

// True if any valueCoding code/display contains a comma — the comma-delimited
// `options` string can't hold it losslessly, so _rawAnswerOptions must be kept.
export function hasCommaInCodingOpts(opts) {
  return (opts || []).some(o => o.valueCoding &&
    [o.valueCoding.code, o.valueCoding.display].some(v => typeof v === 'string' && v.includes(',')));
}

// Build linkId → question text map for human-friendly display
export function buildLinkIdMap(items, map = Object.create(null)) {
  for (const item of items || []) {
    map[item.linkId] = item.text || item.linkId || '';
    buildLinkIdMap(item.item, map);
  }
  return map;
}

// FHIR enableWhen[] -> human-readable label string
export function humanEnableWhen(enableWhen, enableBehavior, linkIdMap) {
  if (!enableWhen || !enableWhen.length) return '';
  const joiner = enableBehavior === 'any' ? ' OR ' : ' AND ';
  const parts = enableWhen.map(ew => {
    const qText = (linkIdMap && linkIdMap[ew.question]) || ew.question;
    if (ew.operator === 'exists') return '\u00AB' + qText + '\u00BB has answer';
    let val;
    if      (ew.answerBoolean  !== undefined) val = ew.answerBoolean ? 'Yes' : 'No';
    else if (ew.answerString   !== undefined) val = '\u00AB' + ew.answerString + '\u00BB';
    else if (ew.answerInteger  !== undefined) val = ew.answerInteger;
    else if (ew.answerDecimal  !== undefined) val = ew.answerDecimal;
    else if (ew.answerQuantity !== undefined) val = (ew.answerQuantity.value ?? '?') + (ew.answerQuantity.unit || ew.answerQuantity.code ? ' ' + (ew.answerQuantity.unit || ew.answerQuantity.code) : '');
    else if (ew.answerCoding)                 val = ew.answerCoding.display || ew.answerCoding.code || '?';
    else if (ew.answerDate     !== undefined) val = ew.answerDate;
    else if (ew.answerDateTime !== undefined) val = ew.answerDateTime;
    else if (ew.answerTime     !== undefined) val = ew.answerTime;
    else if (ew.answerReference)              val = ew.answerReference.display || ew.answerReference.reference || '?';
    else val = '?';
    const opLabel = { '=': '=', '!=': '\u2260', '>': '>', '<': '<', '>=': '\u2265', '<=': '\u2264' }[ew.operator] || ew.operator;
    return '\u00AB' + qText + '\u00BB ' + opLabel + ' ' + val;
  });
  return parts.join(joiner);
}

// Operator names older converters wrote; FHIR R4 defines only the symbols
const LEGACY_OPERATORS = { equal: '=', 'not-equal': '!=', 'greater-than': '>', 'less-than': '<', 'greater-or-equal': '>=', 'less-or-equal': '<=' };

// Apply enableWhen and enableBehavior to a node from a FHIR item (the enableWhenExpression extension is read with the other extensions)
export function applyVisibility(node, fhirItem, linkIdMap) {
  // Standard enableWhen[] → stored structurally
  if (fhirItem.enableWhen && fhirItem.enableWhen.length) {
    node.enableWhen     = fhirItem.enableWhen.map(ew => ({ ...ew, ...(LEGACY_OPERATORS[ew.operator] ? { operator: LEGACY_OPERATORS[ew.operator] } : {}) }));
    node.enableBehavior = fhirItem.enableBehavior === 'any' ? 'any' : 'all';
    node._enableWhenText = humanEnableWhen(node.enableWhen, fhirItem.enableBehavior, linkIdMap);
  }
}

// Options of a contained[] ValueSet referenced by '#id', plus the parts that cannot be expanded locally.
// Handles an existing expansion, listed concepts, nested contained value sets and excluded concepts;
// includes by whole system or by filter, and external value sets, are reported as unsupported.
export function analyseContainedValueSet(contained, ref, path = []) {
  const out = { options: [], unsupported: [] };
  if (!ref || !ref.startsWith('#')) return out;
  const id = ref.slice(1);
  const vs = (contained || []).find(r => r.resourceType === 'ValueSet' && r.id === id);
  if (path.includes(id)) { out.unsupported.push(`includes itself (${ref})`); return out; }
  if (!vs) { out.unsupported.push(`refers to ${ref}, which is not contained`); return out; }
  const coding = (system, c) => ({ valueCoding: { ...(system ? { system } : {}), code: c.code, ...(c.display ? { display: c.display } : {}) } });
  const flat = flattenExpansion(vs.expansion, { raw: true });
  if (flat.options.length) {
    out.options = flat.options.map(o => coding(o.system, o));
    if (flat.truncated) out.unsupported.push(`has an expansion cut off at ${flat.options.length} of ${flat.total} entries`);
    return out;
  }
  const exclude = vs.compose?.exclude || [];
  // An exclude that also names value sets or filters is an intersection, so its listed concepts are not removed outright
  const excluded = new Set(exclude.filter(ex => !ex.valueSet?.length && !ex.filter?.length).flatMap(ex => (ex.concept || []).map(c => `${ex.system || ''}|${c.code}`)));
  for (const ex of exclude) {
    if (ex.valueSet?.length || ex.filter?.length || (ex.system && !ex.concept?.length)) out.unsupported.push('excludes concepts by system, filter or value set');
  }
  const seen = new Set();
  const add = o => {
    const key = `${o.valueCoding.system || ''}|${o.valueCoding.code}`;
    if (excluded.has(key) || seen.has(key)) return;
    seen.add(key);
    out.options.push(o);
  };
  for (const inc of vs.compose?.include || []) {
    let handled = false;
    if (inc.valueSet?.length && inc.system) out.unsupported.push(`combines ${inc.system} with other value sets`);
    if (inc.valueSet?.length > 1) out.unsupported.push('intersects several value sets');
    for (const c of inc.concept || []) {
      handled = true;
      if (c.code) add(coding(inc.system, c));
    }
    for (const ref2 of inc.valueSet || []) {
      handled = true;
      if (!ref2.startsWith('#')) { out.unsupported.push(`includes the external value set ${ref2}`); continue; }
      const nested = analyseContainedValueSet(contained, ref2, [...path, id]);
      nested.options.forEach(add);
      out.unsupported.push(...nested.unsupported);
    }
    if (inc.filter?.length) out.unsupported.push(`filters the concepts of ${inc.system || 'a code system'}`);
    else if (!handled && inc.system) out.unsupported.push(`includes every concept of ${inc.system}`);
  }
  return out;
}

// Extract a _rawAnswerOptions-shaped array from a contained[] ValueSet referenced by '#id'
export function resolveContainedValueSet(contained, ref) {
  return analyseContainedValueSet(contained, ref).options;
}

export const CHOICE_ITEM_TYPES = new Set(['select', 'radio', 'open-choice', 'checklist']);

// answerOption[] is emitted only when options are the item's sole answer source
export const emitsAnswerOptions = node =>
  (CHOICE_ITEM_TYPES.has(node.itemType) || !!node._nonChoiceOptions) && node.itemType !== 'display'
  && !!node._rawAnswerOptions && !node._answerValueSet && !node._answerExpression && !node._candidateExpression;
