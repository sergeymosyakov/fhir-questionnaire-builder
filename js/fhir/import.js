// ── FHIR R4 Questionnaire import ──────────────────────────────────────────────
import { hasEntries, entriesKey } from './entries.js';
import { notifyError } from '../core/ui-requests.js';
import { AppEvents, EventState } from '../events.js';
import { defaultBus } from '../core/events/bus.js';
import { normaliseSTU3, normaliseCodingTypes } from './stu3-shim.js';
import { destroyTree, isUnsafeKey } from '../utils.js';
import { resetSeq } from '../id.js';
import { FHIR } from './urls/fhir.js';
import { STRING_TABLES } from './translation-tables.js';

import {
  buildLinkIdMap,
  fhirTypeToItemType,
  fhirOptsToStr,
  hasNonCodingOpts,
  humanEnableWhen,
  applyVisibility,
  resolveContainedValueSet,
  analyseContainedValueSet,
} from './import-helpers.js';
import { fhirItemToNode } from './import-item.js';
import { BUILDER_VERSION_EXTENSION_URL } from './format-registry.js';
import { joinCodes } from './checklist-codec.js';
import { initialAnswerValue } from './open-choice-value.js';

// Re-export helpers — consumed by answer-type-modal.js and unit tests.
export {
  fhirTypeToItemType,
  fhirOptsToStr,
  hasNonCodingOpts,
  humanEnableWhen,
  applyVisibility,
  resolveContainedValueSet,
  analyseContainedValueSet,
};

// Walk the tree and pre-populate answers from node._initialValue / _initialValues
function applyInitialValues(nodes, bus, path) {
  const set = (id, value) => bus.dispatch(AppEvents.ANSWER_SET, { id, value, path });
  for (const node of nodes) {
    if (node.itemType === 'checklist') {
      // A checklist keeps all selections in one encoded row
      const vals = node._initialValues?.length ? node._initialValues : node._initialValue !== undefined ? [node._initialValue] : [];
      if (vals.length) set(node.id, joinCodes(vals));
    } else if (node.repeats && node._initialValues && node._initialValues.length > 1) {
      set(node.id, initialAnswerValue(node, node._initialValues[0]));
      for (let i = 1; i < node._initialValues.length; i++) {
        set(node.id + '$$' + i, initialAnswerValue(node, node._initialValues[i]));
      }
      set(node.id + '$$n', node._initialValues.length - 1);
    } else if (node._initialValue !== undefined) {
      set(node.id, initialAnswerValue(node, node._initialValue));
    }
    // sub-items of a repeat start in its first entry
    if (node.children?.length) applyInitialValues(node.children, bus, hasEntries(node) ? [...(path || []), { id: entriesKey(node), idx: 0 }] : path);
  }
}

// Main import entry point
const MAX_ITEM_DEPTH = 100;

// Stops descending past the limit, so a hostile file can't overflow the stack here either.
function exceedsItemDepth(items, limit) {
  if (!Array.isArray(items)) return false;
  return limit === 0 || items.some(i => exceedsItemDepth(i?.item, limit - 1));
}

// A malformed item list is refused before anything of the open form is destroyed (top-level shapes; deeper ones are caught by the trial build in importFHIR).
function hasMalformedItems(items) {
  if (items === undefined || items === null) return false;
  return !Array.isArray(items) || items.some(i => !i || typeof i !== 'object' || Array.isArray(i)
    || [i.extension, i.modifierExtension].some(x => x != null && (!Array.isArray(x) || x.some(e => !e || typeof e !== 'object'))) // read element by element mid-walk, after the form is gone
    || hasMalformedItems(i.item));
}

// Questionnaire-level extensions (and their one level of sub-extensions, e.g. launchContext) are read after the open form is gone, so their shape is checked first
function hasMalformedQuestionnaireExtensions(q) {
  const bad = x => x != null && (!Array.isArray(x) || x.some(e => !e || typeof e !== 'object'));
  if ([q.extension, q.modifierExtension, q._title?.extension].some(bad)) return true;
  return (q.extension || []).some(e => bad(e.extension));
}

export function importFHIR(fhirJson, opts = {}) {
  const questDoc = opts.questDoc || EventState.get(AppEvents.APP_CONTEXT_READY)?.questDoc;
  const bus = opts.bus || defaultBus;
  const { tree, meta: questMeta, variables: questVariables, contained: questContained } = questDoc;
  let q = fhirJson;
  if (typeof q === 'string') {
    try { q = JSON.parse(q); } catch (e) { notifyError('Invalid JSON:\n' + e.message); return false; }
  }
  if (!q || q.resourceType !== 'Questionnaire') {
    notifyError('Not a FHIR Questionnaire resource (resourceType must be "Questionnaire").');
    return false;
  }
  if (exceedsItemDepth(q.item, MAX_ITEM_DEPTH)) {
    notifyError(`Questionnaire items are nested deeper than ${MAX_ITEM_DEPTH} levels.`);
    return false;
  }
  if (hasMalformedItems(q.item)) {
    notifyError('Questionnaire "item" must be a list of objects, and an item\'s "extension" a list.');
    return false;
  }
  if (hasMalformedQuestionnaireExtensions(q)) {
    notifyError('The Questionnaire\'s "extension" must be a list of objects (and so must any nested "extension").');
    return false;
  }
  // Trial build into a throwaway tree: a shape the checks above miss fails here, with the open form still intact
  const trial = [];
  try {
    q = normaliseSTU3(q); // no-op for R4; converts STU3 fields to R4 equivalents
    q = normaliseCodingTypes(q);
    const trialMap = buildLinkIdMap(q.item);
    for (const item of q.item || []) { const n = fhirItemToNode(item, trialMap, q.contained); if (n) trial.push(n); }
    _importTranslations(q, trial, {});
    destroyTree(trial);
  } catch (e) {
    destroyTree(trial); // nodes built before the failure must not keep their listeners
    notifyError('The Questionnaire could not be imported (malformed content): ' + e.message);
    return false;
  }
  destroyTree(tree);
  bus.dispatch(AppEvents.ANSWERS_CLEAR);
  questDoc.rawFhir = q;
  // Clear translations in-place so existing rc.translations reference stays valid
  // (??= initialises the property when the questDoc mock in unit tests lacks it)
  questDoc.translations ??= {};
  for (const k of Object.keys(questDoc.translations)) delete questDoc.translations[k];
  resetSeq();

  // Populate questionnaire-level metadata
  questMeta.id          = q.id          || '';
  questMeta.url         = q.url         || '';
  questMeta.version     = q.version     || '';
  questMeta.title       = q.title       || '';
  questMeta.status      = q.status      || 'draft';
  questMeta.publisher   = q.publisher   || '';
  questMeta.description = q.description || '';
  questMeta._descriptionElement = q._description ? { of: q.description, element: JSON.parse(JSON.stringify(q._description)) } : null;
  questMeta.name        = q.name        || '';
  questMeta.date        = q.date        || '';
  questMeta.subjectType = Array.isArray(q.subjectType) && q.subjectType.length
    ? [...q.subjectType]
    : [];
  questMeta.purpose        = q.purpose        || '';
  questMeta.copyright      = q.copyright      || '';
  questMeta.approvalDate   = q.approvalDate   || '';
  questMeta.lastReviewDate = q.lastReviewDate || '';
  questMeta.effectivePeriodStart = q.effectivePeriod?.start || '';
  questMeta.effectivePeriodEnd   = q.effectivePeriod?.end   || '';
  questMeta.experimental      = q.experimental !== undefined ? q.experimental : null;
  questMeta.language          = q.language || '';
  questMeta._rawIdentifier   = Array.isArray(q.identifier)   ? JSON.parse(JSON.stringify(q.identifier)) : [];
  // Non-translation extensions on the title primitive (e.g. rendering-style); translations are re-derived on export
  questMeta._rawTitleExtensions = (q._title?.extension || []).filter(e => e.url !== FHIR.translation).map(e => JSON.parse(JSON.stringify(e)));
  questMeta._rawText         = q.text && q.text.status && q.text.div ? { status: q.text.status, div: q.text.div } : null;
  questMeta._rawContact      = Array.isArray(q.contact)      ? q.contact      : null;
  questMeta._rawUseContext   = Array.isArray(q.useContext)   ? q.useContext   : null;
  questMeta._rawJurisdiction = Array.isArray(q.jurisdiction) ? q.jurisdiction : null;
  questMeta._rawCode         = Array.isArray(q.code)         ? q.code         : null;
  questMeta.derivedFrom      = Array.isArray(q.derivedFrom)  ? [...q.derivedFrom] : [];
  questMeta._rawModifierExtension = Array.isArray(q.modifierExtension) && q.modifierExtension.length
    ? JSON.parse(JSON.stringify(q.modifierExtension))
    : [];
  questMeta._metaVersionId   = q.meta?.versionId  || '';
  questMeta._metaSource      = q.meta?.source      || '';
  questMeta._metaLastUpdated = q.meta?.lastUpdated || '';
  questMeta._rawMetaProfile  = Array.isArray(q.meta?.profile)  ? [...q.meta.profile]  : [];
  questMeta._implicitRules   = q.implicitRules || '';
  questMeta._rawMetaTag      = Array.isArray(q.meta?.tag)      ? JSON.parse(JSON.stringify(q.meta.tag))      : [];
  questMeta._rawMetaSecurity = Array.isArray(q.meta?.security) ? JSON.parse(JSON.stringify(q.meta.security)) : [];

  const SDC_VAR_URL  = FHIR.variable;
  const REPLACES_URL = FHIR.replaces;
  const LAUNCH_CTX_URL = FHIR.launchContext;
  const ARTIFACT_VERSION_ALGO_URL = FHIR.artifactVersionAlgorithm;
  const ARTIFACT_COPYRIGHT_LABEL_URL = FHIR.artifactCopyrightLabel;

  // versionAlgorithm[x] — R5 native field, or R4/R4B artifact-versionAlgorithm extension
  const vaExt = (q.extension || []).find(e => e.url === ARTIFACT_VERSION_ALGO_URL);
  if (q.versionAlgorithmString !== undefined) {
    questMeta._versionAlgorithmString = q.versionAlgorithmString; questMeta._versionAlgorithmCoding = null;
  } else if (q.versionAlgorithmCoding) {
    questMeta._versionAlgorithmCoding = JSON.parse(JSON.stringify(q.versionAlgorithmCoding)); questMeta._versionAlgorithmString = '';
  } else if (vaExt?.valueString !== undefined) {
    questMeta._versionAlgorithmString = vaExt.valueString; questMeta._versionAlgorithmCoding = null;
  } else if (vaExt?.valueCoding) {
    questMeta._versionAlgorithmCoding = JSON.parse(JSON.stringify(vaExt.valueCoding)); questMeta._versionAlgorithmString = '';
  } else {
    questMeta._versionAlgorithmString = ''; questMeta._versionAlgorithmCoding = null;
  }
  // copyrightLabel — R5 native field, or R4/R4B artifact-copyrightLabel extension
  const clExt = (q.extension || []).find(e => e.url === ARTIFACT_COPYRIGHT_LABEL_URL);
  questMeta.copyrightLabel = q.copyrightLabel || clExt?.valueString || '';
  questVariables.splice(0);

  questContained.splice(0);
  if (Array.isArray(q.contained)) {
    for (const r of q.contained) questContained.push(r);
  }
  questMeta.replaces = (q.extension || [])
    .filter(e => e.url === REPLACES_URL && e.valueCanonical)
    .map(e => e.valueCanonical);
  for (const ext of q.extension || []) {
    if ((ext.url === SDC_VAR_URL || ext.url === FHIR.variableSdc) && ext.valueExpression?.name) {
      const { name, expression, language, description } = ext.valueExpression;
      questVariables.push({
        name:       name       || '',
        expression: expression || '',
        ...(language && language !== 'text/fhirpath' ? { language } : {}),
        ...(description ? { description } : {}),
      });
    }
  }
  const PREF_TERM_URL = FHIR.preferredTerminologyServer;
  const prefTermQuestExt = (q.extension || []).find(e => e.url === PREF_TERM_URL || e.url === FHIR.preferredTerminologyServerSdc);
  questMeta.preferredTermServer = prefTermQuestExt?.valueUrl || '';
  const TARGET_SM_URL = FHIR.targetStructureMap;
  const targetSmExt = (q.extension || []).find(e => e.url === TARGET_SM_URL);
  questMeta.targetStructureMap = targetSmExt?.valueCanonical || '';
  const SOURCE_SM_URL = FHIR.sourceStructureMap;
  const sourceSmExt = (q.extension || []).find(e => e.url === SOURCE_SM_URL);
  questMeta.sourceStructureMap = sourceSmExt?.valueCanonical || '';
  const SIG_REQ_URL = FHIR.signatureRequired;
  const sigReqExts = (q.extension || []).filter(e => e.url === SIG_REQ_URL);
  questMeta._signatureRequired = sigReqExts.length
    ? sigReqExts.filter(e => e.valueCodeableConcept?.coding?.[0]).map(e => {
        const c = e.valueCodeableConcept.coding[0];
        return { system: c.system || '', code: c.code || '', display: c.display || '' };
      })
    : [];
  // a variable without a name cannot be edited: it is kept as written
  const nonVarExts = (q.extension || []).filter(e => !((e.url === SDC_VAR_URL || e.url === FHIR.variableSdc) && e.valueExpression?.name) && e.url !== REPLACES_URL && e.url !== PREF_TERM_URL && e.url !== FHIR.preferredTerminologyServerSdc && e.url !== TARGET_SM_URL && e.url !== SOURCE_SM_URL && e.url !== SIG_REQ_URL && e.url !== BUILDER_VERSION_EXTENSION_URL && e.url !== LAUNCH_CTX_URL && e.url !== ARTIFACT_VERSION_ALGO_URL && e.url !== ARTIFACT_COPYRIGHT_LABEL_URL);
  questMeta._rawQuestExtensions = nonVarExts.length ? JSON.parse(JSON.stringify(nonVarExts)) : [];

  // sdc-questionnaire-launchContext (0..*)
  const launchCtxExts = (q.extension || []).filter(e => e.url === LAUNCH_CTX_URL);
  questMeta.launchContexts = launchCtxExts.map(e => {
    const subs = e.extension || [];
    const nameSub = subs.find(s => s.url === 'name');
    const types   = subs.filter(s => s.url === 'type' && s.valueCode).map(s => s.valueCode);
    const descSub = subs.find(s => s.url === 'description');
    return {
      name:        String(nameSub?.valueCoding?.code || nameSub?.valueId || ''),
      type:        types[0] || '',
      description: descSub?.valueString || '',
      // what the editor has no field for: the other types and the name's own coding, kept so a re-export does not change them
      ...(types.length > 1 ? { _moreTypes: types.slice(1) } : {}),
      ...(nameSub?.valueCoding ? { _nameCoding: JSON.parse(JSON.stringify(nameSub.valueCoding)) } : {}),
    };
  });

  try {
    const linkIdMap = buildLinkIdMap(q.item);
    for (const item of q.item || []) {
      const n = fhirItemToNode(item, linkIdMap, q.contained);
      if (n) tree.push(n);
    }
    applyInitialValues(tree, bus);
    // Read existing translation extensions into questDoc.translations
    _importTranslations(q, tree, questDoc.translations);
  } finally {
    // tree is fully built — notify preview to reinitialise
    bus.dispatch(AppEvents.REINIT_FORM);
  }
  bus.dispatch(AppEvents.BUILDER_RERENDER);
  return true;
}

// ── Translation import ────────────────────────────────────────────────────────
const TRANSLATION_URL = FHIR.translation;

/**
 * Read `_text.extension[translation]` (and `_title`) from the raw FHIR JSON
 * and populate the `translations` store keyed by language code.
 */
function _importTranslations(q, tree, translations) {
  // Questionnaire.title translations
  const titleExts = (q._title?.extension || []).filter(e => e.url === TRANSLATION_URL);
  for (const ext of titleExts) {
    const lang    = (ext.extension || []).find(s => s.url === 'lang')?.valueCode;
    const content = (ext.extension || []).find(s => s.url === 'content')?.valueString;
    if (!_isSafeLang(lang) || content == null) continue;
    _ensureLang(translations, lang);
    translations[lang].title = content;
  }

  // Walk all items recursively
  function walk(fhirItems) {
    for (const fi of fhirItems || []) {
      const textExts = (fi._text?.extension || []).filter(e => e.url === TRANSLATION_URL);
      for (const ext of textExts) {
        const lang    = (ext.extension || []).find(s => s.url === 'lang')?.valueCode;
        const content = (ext.extension || []).find(s => s.url === 'content')?.valueString;
        if (!_isSafeLang(lang) || content == null) continue;
        _ensureLang(translations, lang);
        translations[lang].items[fi.linkId] = content;
      }
      // answerOption labels
      for (const ao of fi.answerOption || []) {
        const code = ao.valueCoding?.code || ao.valueString || ao.valueInteger?.toString();
        if (!code) continue;
        const labelElement = ao.valueCoding ? ao._valueCoding?._display : (ao._valueString || ao._valueInteger);
        const optExts = (labelElement?.extension || [])
          .filter(e => e.url === TRANSLATION_URL);
        for (const ext of optExts) {
          const lang    = (ext.extension || []).find(s => s.url === 'lang')?.valueCode;
          const content = (ext.extension || []).find(s => s.url === 'content')?.valueString;
          if (!_isSafeLang(lang) || content == null) continue;
          _ensureLang(translations, lang);
          translations[lang].opts[fi.linkId + '__' + code] = content;
        }
      }
      // constraint messages: `human` of each questionnaire-constraint, keyed by linkId + constraint key
      for (const c of (fi.extension || []).filter(e => e.url === FHIR.constraint)) {
        const key = (c.extension || []).find(s => s.url === 'key')?.valueId;
        const human = (c.extension || []).find(s => s.url === 'human');
        if (!key || !human) continue;
        for (const ext of (human._valueString?.extension || []).filter(e => e.url === TRANSLATION_URL)) {
          const lang    = (ext.extension || []).find(s => s.url === 'lang')?.valueCode;
          const content = (ext.extension || []).find(s => s.url === 'content')?.valueString;
          if (!_isSafeLang(lang) || content == null) continue;
          _ensureLang(translations, lang);
          translations[lang].msgs[fi.linkId + '__' + key] = content;
        }
      }
      walk(fi.item);
    }
  }
  walk(q.item);

  // The string tables (UI, XHTML, Markdown) of each language, one extension each on the questionnaire root
  for (const { field, url } of STRING_TABLES) {
    for (const ext of (q.extension || []).filter(e => e.url === url)) {
      const lang    = (ext.extension || []).find(s => s.url === 'lang')?.valueCode;
      const strings = (ext.extension || []).find(s => s.url === 'strings')?.valueString;
      if (!_isSafeLang(lang) || !strings) continue;
      try {
        const parsed = JSON.parse(strings);
        _ensureLang(translations, lang);
        _mergeStrings(translations[lang][field], parsed);
      } catch { /* ignore malformed */ }
    }
  }
}

// Lang codes become object keys; block prototype-chain keys.
function _isSafeLang(lang) {
  return !!lang && !(lang in Object.prototype);
}

// Copy only own, string-valued, non-prototype entries of imported JSON.
function _mergeStrings(target, parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
  for (const [k, v] of Object.entries(parsed)) {
    if (!isUnsafeKey(k) && typeof v === 'string') target[k] = v;
  }
}

function _ensureLang(translations, lang) {
  if (!translations[lang]) translations[lang] = { title: '', items: {}, opts: {}, ui: {}, xhtml: {}, markdown: {}, msgs: {} };
  if (!translations[lang].ui)       translations[lang].ui       = {};
  if (!translations[lang].xhtml)    translations[lang].xhtml    = {};
  if (!translations[lang].markdown) translations[lang].markdown = {};
  if (!translations[lang].msgs)     translations[lang].msgs     = {};
}
