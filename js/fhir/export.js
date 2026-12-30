// ── FHIR R4 Questionnaire export ──────────────────────────────────────────────
import { fittingDefault } from './open-choice-value.js';
import { formatRegistry } from './format-registry.js';
import { emitsAnswerOptions } from './import-helpers.js';
import { itemExtensions, optionExtensions } from './item-extensions/index.js';
import { STRING_TABLES } from './translation-tables.js';
import { itemInvariants } from './invariants/index.js';
import './formats/r4.js';
import './formats/r4b.js';
import './formats/r5.js';
import './formats/redcap.js';
import './formats/xlsform.js';
import './formats/odm.js';

import { AppEvents, EventState } from '../events.js';
import { downloadJSON } from './download.js';
import { FHIR } from './urls/fhir.js';
import { cqfExpressionExt } from './cqf-expression.js';
import { joinCodes, splitCodes } from './checklist-codec.js';
import { W3C_URL } from './urls/w3c.js';
import { helpKeyOf } from './converters/help-item.js';
import { PLACEHOLDER_ID } from './converters/metadata-properties.js';

// Escape text for embedding in XHTML
function _esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Synthesize the nested display+itemControl=help item for _helpText — the
// reverse of import-item.js's _isHelpAttachment/_importChildren collapsing.
const _helpItems = new WeakMap(); // synthesized help item -> its parent's id, for the duplicate-id pass
function _helpTextItem(node) {
  const item = {
    linkId: helpKeyOf(node),
    text: node._helpText,
    type: 'display',
    // the imported control (its display) while there is one
    extension: [node._helpControl ? JSON.parse(JSON.stringify(node._helpControl)) : { url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'help' }] } }],
  };
  _helpItems.set(item, node.id);
  return item;
}

// The help child goes back before the sibling it preceded, else to the end.
function _insertHelp(items, node) {
  const at = items.findIndex(i => i.linkId === node._helpBefore);
  items.splice(at < 0 ? items.length : at, 0, _helpTextItem(node));
}

// A help child keeps the linkId it was imported with; if that now clashes with another item, fall back to <parent>-help (made unique)
function _dedupeHelpIds(items) {
  const count = new Map();
  const walk = (list, fn) => list.forEach(i => { fn(i); walk(i.item || [], fn); });
  walk(items, i => count.set(i.linkId, (count.get(i.linkId) || 0) + 1));
  walk(items, i => {
    if (!_helpItems.has(i) || count.get(i.linkId) < 2) return;
    count.set(i.linkId, count.get(i.linkId) - 1);
    let id = _helpItems.get(i) + '-help';
    for (let n = 2; count.has(id); n++) id = _helpItems.get(i) + '-help' + n;
    i.linkId = id;
    count.set(id, 1);
  });
}

// Generate FHIR Narrative div from a fully-built Questionnaire object
export function generateNarrativeDiv(q) {
  const meta = [];
  meta.push(`<tr><td><b>Status</b></td><td>${_esc(q.status)}</td></tr>`);
  if (q.date)        meta.push(`<tr><td><b>Date</b></td><td>${_esc(q.date)}</td></tr>`);
  if (q.version)     meta.push(`<tr><td><b>Version</b></td><td>${_esc(q.version)}</td></tr>`);
  if (q.publisher)   meta.push(`<tr><td><b>Publisher</b></td><td>${_esc(q.publisher)}</td></tr>`);
  if (q.description) meta.push(`<tr><td><b>Description</b></td><td>${_esc(q.description)}</td></tr>`);

  const rows = [];
  function collectItems(items, depth) {
    for (const item of items || []) {
      const pad = '\u00a0\u00a0\u00a0\u00a0'.repeat(depth);
      rows.push(`<tr><td>${_esc(item.linkId)}</td><td>${pad}${_esc(item.text)}</td><td>${_esc(item.type)}</td></tr>`);
      if (item.item) collectItems(item.item, depth + 1);
    }
  }
  collectItems(q.item, 0);

  const parts = [
    '<div xmlns="' + W3C_URL.xhtml + '">',
    `<h2>${_esc(q.title || q.id || 'Questionnaire')}</h2>`,
    `<table><tbody>${meta.join('')}</tbody></table>`,
  ];
  if (rows.length) {
    parts.push(`<table><thead><tr><th>LinkId</th><th>Text</th><th>Type</th></tr></thead><tbody>${rows.join('')}</tbody></table>`);
  }
  parts.push('</div>');
  return parts.join('');
}

export function itemTypeToFHIRType(t) {
  if (t === 'checkbox')    return 'boolean';
  if (t === 'integer')       return 'integer';
  if (t === 'decimal')        return 'decimal';
  if (t === 'number')         return 'decimal'; // legacy fallback
  if (t === 'quantity')    return 'quantity';
  if (t === 'select' || t === 'radio' || t === 'checklist') return 'choice';
  if (t === 'open-choice') return 'open-choice';
  if (t === 'display')     return 'display';
  if (t === 'date')        return 'date';
  if (t === 'dateTime')    return 'dateTime';
  if (t === 'time')        return 'time';
  if (t === 'url')         return 'url';
  if (t === 'attachment')  return 'attachment';
  if (t === 'reference')   return 'reference';
  return 'string';
}

export function nodeToFHIRItem(node) {
  const fhirItem = {
    linkId: node.id,
    ...(String(node.title ?? '').trim() ? { text: String(node.title) } : {}),
    type:   node.type === 'group' ? 'group'
      : (node._fhirText && node.itemType === 'text') ? 'text'
      : (node._fhirOpenChoice && (node.itemType === 'radio' || node.itemType === 'checklist')) ? 'open-choice'
      : itemTypeToFHIRType(node.itemType)
  };

  if (node._prefix) fhirItem.prefix = node._prefix;
  if (node._definition) fhirItem.definition = node._definition;
  // que-3: display items cannot have code[] (R4 invariant)
  if (node._codes?.length && !itemInvariants.forbids(node, 'code')) fhirItem.code = node._codes;
  // que-6: display items cannot have required or repeats (R4 invariant)
  if (node.mandatory === true && !itemInvariants.forbids(node, 'required')) fhirItem.required = true;

  // item.initial[] — multi-value for repeating items; single value otherwise
  // que-11: must be absent when answerOption[] is emitted (use answerOption[].initialSelected instead)
  const hasAnswerOptions = node.type === 'item' && emitsAnswerOptions(node);
  // que-8: display items cannot have initial[] (R4 invariant)
  if (node.type === 'item' && node.itemType !== 'display' && !hasAnswerOptions) {
    const t = itemTypeToFHIRType(node.itemType);
    const buildInitEntry = initial => {
      const v = fittingDefault(node.itemType, initial);
      if (v === '') return null;
      if (t === 'boolean')  return { valueBoolean:  typeof v === 'boolean' ? v : v === 'true' };
      if (t === 'decimal')  { const n = parseFloat(v); return isFinite(n) ? { valueDecimal: n } : null; }
      if (t === 'integer')  { const n = parseInt(v, 10); return isFinite(n) ? { valueInteger: n } : null; }
      if (t === 'date')     return { valueDate:     String(v) };
      if (t === 'dateTime') return { valueDateTime: String(v) };
      if (t === 'time')     return { valueTime:     String(v) };
      if (t === 'url')      return { valueUri:      String(v) };
      if (t === 'attachment') return v && typeof v === 'object' ? { valueAttachment: v } : null;
      if (t === 'reference') {
        const full = typeof v === 'string' ? { reference: v } : (v && typeof v === 'object' ? v : {});
        // only what a Reference has: the value may be left over from another answer type
        const kept = Object.fromEntries(['id', 'extension', 'reference', 'type', 'identifier', 'display'].filter(k => full[k]).map(k => [k, full[k]]));
        return kept.reference || kept.identifier || kept.display || kept.extension ? { valueReference: kept } : null;
      }
      if (t === 'quantity') {
        if (!v || typeof v !== 'object' || v.value === undefined || v.value === '') return null;
        const n = Number(v.value);
        if (!isFinite(n)) return null;
        return { valueQuantity: { value: n, ...(v.comparator ? { comparator: v.comparator } : {}), ...(v.unit ? { unit: v.unit } : {}), ...(v.system ? { system: v.system } : {}), ...(v.code ? { code: v.code } : {}) } };
      }
      if (t === 'choice' && v && typeof v === 'object') {
        const { system, code, display } = v;
        return { valueCoding: { ...(system ? { system } : {}), code: String(code ?? display ?? ''), display: String(display ?? code ?? '') } };
      }
      const keptCoding = (t === 'choice' || (t === 'open-choice' && !node._initialTexts?.includes(String(v)))) && node._initialCodings?.find(c => (c.code ?? c.display) === String(v));
      if (keptCoding) return { valueCoding: { ...keptCoding } };
      if (t === 'choice')   return { valueCoding:   { code: String(v), display: String(v) } };
      return { valueString: String(v) };
    };
    if (node.repeats && node._initialValues && node._initialValues.length > 1) {
      const entries = node._initialValues.map(buildInitEntry).filter(Boolean);
      if (entries.length) fhirItem.initial = entries;
    } else if (node._initialValue !== undefined && node._initialValue !== '') {
      const entry = buildInitEntry(node._initialValue);
      if (entry) fhirItem.initial = [entry];
    }
  }

  // ── Standard R4 enableWhen[] ──────────────────────────────────────────────
  const conditions = (node.enableWhen || []).filter(ew => ew.question); // a row with no question is not exportable
  if (conditions.length) {
    fhirItem.enableWhen = conditions.map(ew => ({ ...ew }));
    // que-12: enableBehavior is required when enableWhen.count() > 1
    if (conditions.length > 1 || node.enableBehavior === 'any') {
      fhirItem.enableBehavior = node.enableBehavior === 'any' ? 'any' : 'all';
    }
  }

  // ── Extensions: each class in js/fhir/item-extensions/ writes its own ─────
  const written = itemExtensions.write(node);
  const textExts = [...written._text, ...(node._textExtensions || []).map(e => JSON.parse(JSON.stringify(e)))];
  if (textExts.length) fhirItem._text = { extension: textExts };
  // the prefix's own extensions describe that prefix, so they go when it is edited
  if (node._prefixElement && node._prefixElement.of === fhirItem.prefix) fhirItem._prefix = JSON.parse(JSON.stringify(node._prefixElement.element));

  if (node.type === 'group') {
    const children = node.children.map(nodeToFHIRItem);
    if (node._helpText) _insertHelp(children, node);
    if (children.length) fhirItem.item = children;
  } else if (emitsAnswerOptions(node)) {
    // Round-trip: preserve the original non-valueCoding FHIR answerOption[] types
    const keyOf = opt => opt.valueCoding
        ? (opt.valueCoding.code || opt.valueCoding.display || '')
        : opt.valueString  !== undefined ? opt.valueString
        : opt.valueInteger !== undefined ? String(opt.valueInteger)
        : opt.valueDate    !== undefined ? opt.valueDate
        : opt.valueTime    !== undefined ? opt.valueTime
        : opt.valueReference ? (typeof opt.valueReference === 'string' ? opt.valueReference : (opt.valueReference.reference || ''))
        : '';
    // Same options the importer can derive _initialSelected from (coding / string / integer)
    const markedOpts = node._rawAnswerOptions.filter(o => o.initialSelected
      && (o.valueCoding || o.valueString !== undefined || o.valueInteger !== undefined || o.valueDate !== undefined || o.valueTime !== undefined || o.valueReference?.reference));
    const firstMarked = markedOpts[0];
    const markedKey = node.itemType === 'checklist' ? joinCodes(markedOpts.map(keyOf)) : firstMarked ? String(keyOf(firstMarked)) : '';
    // Builder edits write _initialSelected ('' = cleared); an untouched import keeps its original marks
    // A checklist default is a comma-separated list of codes
    let selectedKeys = new Set((node.itemType === 'checklist' ? splitCodes(String(node._initialSelected)) : [String(node._initialSelected)])
      .map(k => k.trim()).filter(Boolean));
    let selChanged = node._initialSelected !== undefined
      && String(node._initialSelected) !== markedKey;
    // on an item that is not a choice the default dialog writes the value itself, not _initialSelected
    if (node._nonChoiceOptions) {
      const values = node.repeats && node._initialValues?.length > 1 ? node._initialValues : [node._initialValue];
      selectedKeys = new Set(values.map(v => v?.reference ?? v).filter(v => v !== undefined && v !== null && v !== '').map(String));
      const before = markedOpts.map(o => String(keyOf(o)));
      selChanged = selectedKeys.size ? selectedKeys.size !== before.length || !before.every(k => selectedKeys.has(k)) : before.length > 0;
    }
    fhirItem.answerOption = node._rawAnswerOptions.map(opt => {
      const key = keyOf(opt);
      const optOut = { ...opt };
      optionExtensions.apply(node, key, optOut);
      if (selChanged) {
        delete optOut.initialSelected;
        if (selectedKeys.has(String(key))) optOut.initialSelected = true;
      }
      return optOut;
    });
  }

  // maxLength — que-10: only valid for boolean/decimal/integer/string/text/url/open-choice
  if (node._maxLength !== undefined && node._maxLength !== null && !itemInvariants.forbids(node, 'maxLength')) fhirItem.maxLength = node._maxLength;

  // Non-group item with nested sub-items (FHIR R4 allows this).
  // que-1 invariant: display items cannot have their own nested items, so
  // _helpText (itself only meaningful attached to a real question) never
  // synthesizes an item[] on a display-type node.
  if (node.type === 'item' && !itemInvariants.forbids(node, 'children') && !itemInvariants.forbids(node, 'helpText') && (node.children?.length > 0 || node._helpText)) {
    fhirItem.item = (node.children || []).map(nodeToFHIRItem);
    if (node._helpText) _insertHelp(fhirItem.item, node);
  }

  // answerConstraint (R5 native; downgraded to a cross-version extension for R4/R4B)
  if (node._answerConstraint) fhirItem.answerConstraint = node._answerConstraint;

  // que-5: answerValueSet only valid for choice/open-choice/decimal/integer/date/dateTime/time/string/quantity
  if (node.type === 'item' && node._answerValueSet && !itemInvariants.forbids(node, 'answerValueSet')) fhirItem.answerValueSet = node._answerValueSet;

  // que-9: display items cannot have readOnly (R4 invariant)
  if (node._readOnly && !itemInvariants.forbids(node, 'readOnly')) fhirItem.readOnly = true;
  // a read-only condition (SDC: cqf-expression on readOnly); the static value stays as the default
  if (node._readOnlyExpr && !itemInvariants.forbids(node, 'readOnly')) {
    fhirItem.readOnly = !!node._readOnly;
    fhirItem._readOnly = { extension: [cqfExpressionExt(node._readOnlyExpr)] };
  }
  if (node._disabledDisplay) fhirItem.disabledDisplay = node._disabledDisplay;
  // que-6: display items cannot have repeats (R4 invariant)
  if ((node.repeats || node.itemType === 'checklist') && !itemInvariants.forbids(node, 'repeats')) fhirItem.repeats = true;
  // Pass-through: unknown extensions collected on import or added via Props modal
  const ext = [...written.extension, ...itemExtensions.keptBeside(node._unknownExtensions || [], written.extension, node).map(e => JSON.parse(JSON.stringify(e)))];
  if (ext.length) fhirItem.extension = ext;
  if (node._modifierExtensions?.length) fhirItem.modifierExtension = JSON.parse(JSON.stringify(node._modifierExtensions));

  return fhirItem;
}

export function buildFHIRObject(questDoc = EventState.get(AppEvents.APP_CONTEXT_READY)?.questDoc) {
  const { tree, meta: questMeta, rawFhir, variables: questVariables, contained: questContained, translations } = questDoc;
  const SDC_VAR_URL = FHIR.variable;
  const q = {
    resourceType: 'Questionnaire',
    id:     questMeta.id     || PLACEHOLDER_ID,
    status: questMeta.status || 'draft',
    item:   tree.map(nodeToFHIRItem)
  };
  _dedupeHelpIds(q.item);
  if (questMeta.url)         q.url         = questMeta.url;
  if (questMeta.version)     q.version     = questMeta.version;
  // an emptied title stays empty (the imported one is only a stand-in when the meta never had a title field)
  q.title = (questMeta.title ?? rawFhir?.title) || 'Untitled Questionnaire';
  if (questMeta._rawTitleExtensions?.length) q._title = { extension: JSON.parse(JSON.stringify(questMeta._rawTitleExtensions)) };
  if (questMeta.name)        q.name        = questMeta.name;
  if (questMeta.publisher)   q.publisher   = questMeta.publisher;
  if (questMeta.description) q.description = questMeta.description;
  const descEl = questMeta._descriptionElement;
  if (descEl && descEl.of === q.description) q._description = JSON.parse(JSON.stringify(descEl.element));
  if (questMeta.experimental !== null) q.experimental = questMeta.experimental;
  if (questMeta._implicitRules) q.implicitRules = questMeta._implicitRules;
  if (questMeta.language)    q.language    = questMeta.language;
  if (questMeta.purpose)     q.purpose     = questMeta.purpose;
  if (questMeta.copyright)   q.copyright   = questMeta.copyright;
  if (questMeta.copyrightLabel) q.copyrightLabel = questMeta.copyrightLabel;
  if (questMeta._versionAlgorithmString)      q.versionAlgorithmString = questMeta._versionAlgorithmString;
  else if (questMeta._versionAlgorithmCoding) q.versionAlgorithmCoding = JSON.parse(JSON.stringify(questMeta._versionAlgorithmCoding));
  if (questMeta.approvalDate)   q.approvalDate   = questMeta.approvalDate;
  if (questMeta.lastReviewDate) q.lastReviewDate = questMeta.lastReviewDate;
  q.date = questMeta.date || new Date().toISOString().split('T')[0];
  if (questMeta.subjectType?.length) q.subjectType = [...questMeta.subjectType];
  if (questMeta._rawIdentifier?.length) q.identifier = JSON.parse(JSON.stringify(questMeta._rawIdentifier));
  // Narrative — always written: preserved from import if available, otherwise auto-generated
  q.text = questMeta._rawText
    ? { status: questMeta._rawText.status, div: questMeta._rawText.div }
    : { status: 'generated', div: generateNarrativeDiv(q) };
  if (questMeta._rawContact)      q.contact     = questMeta._rawContact;
  if (questMeta._rawUseContext)   q.useContext  = questMeta._rawUseContext;
  if (questMeta._rawJurisdiction) q.jurisdiction = questMeta._rawJurisdiction;
  if (questMeta._rawCode)              q.code        = questMeta._rawCode;
  if (questMeta._rawModifierExtension?.length) q.modifierExtension = JSON.parse(JSON.stringify(questMeta._rawModifierExtension));
  if (questMeta.derivedFrom?.length)   q.derivedFrom = questMeta.derivedFrom;
  if (questMeta.effectivePeriodStart || questMeta.effectivePeriodEnd) {
    const ep = {};
    if (questMeta.effectivePeriodStart) ep.start = questMeta.effectivePeriodStart;
    if (questMeta.effectivePeriodEnd)   ep.end   = questMeta.effectivePeriodEnd;
    q.effectivePeriod = ep;
  }
  const vars = questVariables.filter(v => v.name && v.expression);
  const REPLACES_EXT_URL = FHIR.replaces;
  const questExt = [
    ...vars.map(v => ({
      url: SDC_VAR_URL,
      valueExpression: {
        name: v.name,
        ...(v.description ? { description: v.description } : {}),
        language: v.language || 'text/fhirpath',
        expression: v.expression,
      }
    })),
    ...(questMeta.replaces || []).filter(u => u.trim()).map(u => ({
      url: REPLACES_EXT_URL,
      valueCanonical: u.trim()
    })),
    ...(questMeta.preferredTermServer?.trim() ? [{
      url: FHIR.preferredTerminologyServer,
      valueUrl: questMeta.preferredTermServer.trim()
    }] : []),
    ...(questMeta.targetStructureMap?.trim() ? [{
      url: FHIR.targetStructureMap,
      valueCanonical: questMeta.targetStructureMap.trim()
    }] : []),
    ...(questMeta.sourceStructureMap?.trim() ? [{
      url: FHIR.sourceStructureMap,
      valueCanonical: questMeta.sourceStructureMap.trim()
    }] : []),
    ...(questMeta._signatureRequired || []).map(sig => ({
      url: FHIR.signatureRequired,
      valueCodeableConcept: { coding: [{ system: sig.system, code: sig.code, display: sig.display }] },
    })),
    ...(questMeta.launchContexts || []).filter(lc => lc.name.trim()).map(lc => ({
      url: FHIR.launchContext,
      extension: [
        { url: 'name', valueCoding: lc._nameCoding?.code === lc.name.trim() ? lc._nameCoding : { system: FHIR.launchContextCS, code: lc.name.trim() } },
        ...[lc.type.trim(), ...(lc._moreTypes || [])].filter(Boolean).map(valueCode => ({ url: 'type', valueCode })),
        ...(lc.description.trim() ? [{ url: 'description', valueString: lc.description.trim() }] : []),
      ],
    })),
    ...(questMeta._rawQuestExtensions || []).map(e => JSON.parse(JSON.stringify(e))),
  ];
  if (questExt.length) q.extension = questExt;
  if (questContained.length) {
    q.contained = questContained.map(r => JSON.parse(JSON.stringify(r)));
  }

  // meta.* — write back if any field has content; lastUpdated always refreshed to now
  const hasMetaContent = questMeta._metaVersionId || questMeta._metaSource || questMeta._metaLastUpdated ||
    questMeta._rawMetaProfile?.length || questMeta._rawMetaTag?.length || questMeta._rawMetaSecurity?.length;
  if (hasMetaContent) {
    q.meta = { lastUpdated: new Date().toISOString() };
    if (questMeta._metaVersionId)           q.meta.versionId = questMeta._metaVersionId;
    if (questMeta._metaSource)              q.meta.source    = questMeta._metaSource;
    if (questMeta._rawMetaProfile?.length)  q.meta.profile   = questMeta._rawMetaProfile;
    if (questMeta._rawMetaTag?.length)      q.meta.tag       = questMeta._rawMetaTag;
    if (questMeta._rawMetaSecurity?.length) q.meta.security  = questMeta._rawMetaSecurity;
  }

  // Write translations back as FHIR translation extensions
  _exportTranslations(q, translations);

  return q;
}

/**
 * Build a version-stamped FHIR Questionnaire for the given target version.
 * Falls back to plain buildFHIRObject() if no exporter is registered.
 * @param {string} [fhirTarget='R4'] - version id, e.g. 'R4', 'R4B', 'R5'
 */
export function buildFHIRObjectVersioned(fhirTarget = 'R4') {
  const base = buildFHIRObject();
  const fmt  = formatRegistry.get(fhirTarget);
  if (!fmt?.isBuilderVersion || !fmt.build) return base;
  return fmt.build(base);
}

export function exportFHIR(fileName) {
  downloadJSON(buildFHIRObject(), fileName || 'questionnaire.json');
}

// ── Translation export ────────────────────────────────────────────────────────
const TRANSLATION_URL = FHIR.translation;

// Sets owner[key] (a primitive's element) to its extensions with these languages replaced; never mutates the imported element
function _withTranslations(owner, key, langs, added) {
  const { extension = [], ...rest } = owner[key] || {};
  const langOf = e => e.extension?.find(s => s.url === 'lang')?.valueCode;
  const next = [...extension.filter(e => !(e.url === TRANSLATION_URL && langs.includes(langOf(e)))), ...added];
  if (next.length) owner[key] = { ...rest, extension: next };
  else if (Object.keys(rest).length) owner[key] = rest;
  else delete owner[key];
  return owner;
}

/**
 * Write questDoc.translations into the FHIR JSON as standard translation
 * extensions on `_text`, `_title`, and `answerOption._valueCoding._display`.
 */
function _exportTranslations(q, translations) {
  // Empty store still falls through so stale ui/xhtml/markdown extensions from raw passthrough are stripped
  translations = translations || {};
  const langs = Object.keys(translations);

  // Questionnaire.title
  const titleExts = langs
    .filter(l => translations[l].title)
    .map(l => _translationExt(l, translations[l].title));
  if (titleExts.length) {
    q._title = q._title || {};
    q._title.extension = _mergeTranslationExts(q._title.extension || [], titleExts);
  }

  // Walk the exported item tree in parallel with the translations
  function walkItems(items) {
    for (const fi of items || []) {
      // item.text
      const textExts = langs
        .filter(l => Object.hasOwn(translations[l].items, fi.linkId) && translations[l].items[fi.linkId])
        .map(l => _translationExt(l, translations[l].items[fi.linkId]));
      if (textExts.length) {
        fi._text = fi._text || {};
        fi._text.extension = _mergeTranslationExts(fi._text.extension || [], textExts);
      }

      applyOptionTranslations(fi, translations);

      // constraint messages: a translation on the `human` text of each questionnaire-constraint
      for (const c of (fi.extension || []).filter(e => e?.url === FHIR.constraint)) {
        const key = (c.extension || []).find(s => s.url === 'key')?.valueId;
        const human = (c.extension || []).find(s => s.url === 'human');
        if (!key || !human) continue;
        const msgExts = langs
          .filter(l => translations[l].msgs && Object.hasOwn(translations[l].msgs, fi.linkId + '__' + key) && translations[l].msgs[fi.linkId + '__' + key])
          .map(l => _translationExt(l, translations[l].msgs[fi.linkId + '__' + key]));
        if (msgExts.length) human._valueString = { ...(human._valueString || {}), extension: _mergeTranslationExts(human._valueString?.extension || [], msgExts) };
      }

      walkItems(fi.item);
    }
  }
  walkItems(q.item);

  // One extension per language and string table; a stale one from the raw pass-through is replaced
  q.extension = q.extension || [];
  for (const { field, url } of STRING_TABLES) {
    q.extension = q.extension.filter(e => e.url !== url);
    for (const lang of langs) {
      const strings = translations[lang][field];
      if (!strings || !Object.keys(strings).length) continue;
      q.extension.push({
        url,
        extension: [
          { url: 'lang',    valueCode:   lang },
          { url: 'strings', valueString: JSON.stringify(strings) },
        ],
      });
    }
  }
  if (!q.extension.length) delete q.extension;
}

/** Puts the translations of the option labels, as they stand now, on an exported item's answerOption[]. */
export function applyOptionTranslations(fi, translations) {
  const langs = Object.keys(translations || {});
  for (const ao of fi.answerOption || []) {
    const code = ao.valueCoding?.code || ao.valueString || ao.valueInteger?.toString();
    if (!code) continue;
    const key = fi.linkId + '__' + code;
    const known = langs.filter(l => Object.hasOwn(translations[l].opts || {}, key)); // a blanked one removes what the option had
    if (!known.length) continue;
    const optExts = known.filter(l => translations[l].opts[key]).map(l => _translationExt(l, translations[l].opts[key]));
    if (ao.valueCoding) {
      const coding = _withTranslations({ ...ao._valueCoding }, '_display', known, optExts);
      if (Object.keys(coding).length) ao._valueCoding = coding; else delete ao._valueCoding;
    } else {
      _withTranslations(ao, ao.valueString !== undefined ? '_valueString' : '_valueInteger', known, optExts);
    }
  }
}

function _translationExt(lang, content) {
  return {
    url: TRANSLATION_URL,
    extension: [
      { url: 'lang',    valueCode:   lang },
      { url: 'content', valueString: content },
    ],
  };
}

/** Replace/add translation extensions while preserving non-translation extensions. */
function _mergeTranslationExts(existing, newExts) {
  const nonTrans = (existing || []).filter(e => e.url !== TRANSLATION_URL);
  return [...nonTrans, ...newExts];
}