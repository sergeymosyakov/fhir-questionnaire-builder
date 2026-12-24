// ── FHIR import: item node builders ──────────────────────────────────────────
// Converts FHIR Questionnaire.item into our internal node tree.
import { createGroupNode, createItemNode } from '../nodes/index.js';
import { itemExtensions, optionExtensions, itemControlCode } from './item-extensions/index.js';
import { joinCodes } from './checklist-codec.js';
import { FHIR } from './urls/fhir.js';
import { cqfExpressionOf } from './cqf-expression.js';
import {
  fhirTypeToItemType,
  applyVisibility,
  analyseContainedValueSet,
  _collectUnknownExtensions,
  _collectPrimitiveExtras,
  _collectModifierExtensions,
  CHOICE_ITEM_TYPES,
} from './import-helpers.js';

// Build our item node from a FHIR leaf question

// A nested display item whose only job is to hold questionnaire-itemControl=help
// text is an attachment, not a real tree node — collapsed onto the parent's
// _helpText instead (see js/fhir/export.js for the reverse synthesis).
const _HELP_PLAIN_KEYS = new Set(['linkId', 'type', 'text', 'extension']);
// translations live in the translations store under the child's linkId, so they survive the fold
const _isTranslationOnly = c => !!c.linkId && !!c.text && Object.keys(c._text ?? {}).every(k => k === 'extension')
  && (c._text?.extension || []).every(e => e?.url === FHIR.translation);
function _isHelpAttachment(fhirChild) {
  if (fhirChild.type !== 'display') return false;
  if (itemControlCode(fhirChild) !== 'help') return false;
  // anything beyond text + the help control (modifierExtension, enableWhen, other extensions...) has no home on the parent: keep it a real child
  return Object.keys(fhirChild).every(k => _HELP_PLAIN_KEYS.has(k) || (k === '_text' && _isTranslationOnly(fhirChild)))
    && (fhirChild.extension || []).every(e => e?.url === FHIR.itemControl);
}

/** Import fhirItem.item[] into node.children, collapsing the first help attachment into node._helpText. */
function _importChildren(fhirItem, node, linkIdMap, contained) {
  let helpAt = -1;
  for (const child of fhirItem.item || []) {
    if (!node._helpText && _isHelpAttachment(child)) {
      node._helpText = child.text || '';
      helpAt = node.children.length;
      node._helpControl = JSON.parse(JSON.stringify(child.extension[0]));
      // a translated one is pinned to its id: renaming the question must not orphan the translations
      if (child.linkId && (child._text || child.linkId !== node.id + '-help')) node._helpLinkId = child.linkId;
      continue;
    }
    const n = fhirItemToNode(child, linkIdMap, contained);
    if (n) node.children.push(n);
  }
  if (helpAt >= 0 && node.children[helpAt]) node._helpBefore = node.children[helpAt].id; // the sibling it stood before
}

function fhirQuestionToItem(fhirItem, linkIdMap, contained) {
  // Determine itemType before construction so the correct class is instantiated.
  let itemType = fhirTypeToItemType(fhirItem.type || 'string');

  // questionnaire-itemControl: detect control code for all item types
  const ctrlCode = itemControlCode(fhirItem);

  // Choice-type control variants
  if (itemType === 'select' || itemType === 'open-choice') {
    if (ctrlCode === 'radio-button') itemType = 'radio';
    else if (ctrlCode === 'check-box') itemType = 'checklist';
    else if (ctrlCode === 'atable') {
      // atable ("Answer Table") implies a per-option control of its own —
      // radio-button/checkbox aren't spelled out separately, so infer from repeats.
      itemType = fhirItem.repeats ? 'checklist' : 'radio';
    }
  }

  const node = createItemNode(itemType, {
    id:        fhirItem.linkId,
    title:     String(fhirItem.text || ''),
    mandatory: !!fhirItem.required,
  });

  // FHIR 'text' and 'string' both map to itemType 'text'; remember the original for export.
  if (fhirItem.type === 'text') node._fhirText = true;
  // open-choice shown as radio/check-box keeps its FHIR type on export
  if (fhirItem.type === 'open-choice' && node.itemType !== 'open-choice') node._fhirOpenChoice = true;

  // Preserve full answerOption array — the only stored answer-options field.
  if (fhirItem.answerOption) {
    node._rawAnswerOptions = JSON.parse(JSON.stringify(fhirItem.answerOption));
    // options on an item that is not a choice (integer, string, date…) are written back while the type stays
    if (!CHOICE_ITEM_TYPES.has(node.itemType)) node._nonChoiceOptions = true;
  }

  // What the answer options carry (ordinal value, prefix, exclusive, weight, media)
  optionExtensions.read(fhirItem, node);

  applyVisibility(node, fhirItem, linkIdMap);
  itemExtensions.read(fhirItem, node);

  // maxLength
  if (fhirItem.maxLength) node._maxLength = fhirItem.maxLength;

  // answerConstraint (R5 native field; an R4/R4B file's builder-private extension is read with the other extensions)
  if (fhirItem.answerConstraint && !node._answerConstraint) node._answerConstraint = fhirItem.answerConstraint;

  // disabledDisplay (R5 native field; the R4/R4B extension is read with the other extensions)
  if (fhirItem.disabledDisplay && !node._disabledDisplay) node._disabledDisplay = fhirItem.disabledDisplay;

  node._readOnly = !!fhirItem.readOnly;
  node._readOnlyExpr = cqfExpressionOf(fhirItem._readOnly) || undefined; // read-only while this FHIRPath is true
  if (fhirItem.repeats || node.impliesRepeats()) node.repeats = true;
  if (fhirItem.prefix) node._prefix = fhirItem.prefix;
  if (fhirItem.definition) node._definition = fhirItem.definition;
  if (fhirItem.code && fhirItem.code.length) node._codes = fhirItem.code;
  if (fhirItem.answerValueSet) {
    node._answerValueSet = fhirItem.answerValueSet;
    const { options, unsupported } = analyseContainedValueSet(contained, fhirItem.answerValueSet);
    if (options.length) node._rawAnswerOptions = options;
    if (unsupported.length) node._containedVsUnsupported = [...new Set(unsupported)];
  }

  // item.initial[] → _initialValue / _initialValues (multi-row for repeating items)
  if (fhirItem.initial && fhirItem.initial.length) {
    const extractVal = init => {
      if (init.valueBoolean  !== undefined) return init.valueBoolean;
      if (init.valueDecimal  !== undefined) return String(init.valueDecimal);
      if (init.valueInteger  !== undefined) return String(init.valueInteger);
      if (init.valueDate     !== undefined) return init.valueDate;
      if (init.valueDateTime !== undefined) return init.valueDateTime;
      if (init.valueTime     !== undefined) return init.valueTime;
      if (init.valueString   !== undefined) return init.valueString;
      if (init.valueUri      !== undefined) return init.valueUri;
      if (init.valueAttachment)             return init.valueAttachment;
      if (init.valueCoding)                 return init.valueCoding.code || init.valueCoding.display || '';
      if (init.valueReference)              return typeof init.valueReference === 'string'
        ? { reference: init.valueReference }
        : init.valueReference;
      if (init.valueQuantity)               return {
        value: init.valueQuantity.value !== undefined ? String(init.valueQuantity.value) : '',
        // the unit control is keyed by code; system/code travel with it
        unit:  init.valueQuantity.code || init.valueQuantity.unit || '',
        ...(init.valueQuantity.system && init.valueQuantity.code ? { system: init.valueQuantity.system, code: init.valueQuantity.code } : {}),
        ...(init.valueQuantity.comparator ? { comparator: init.valueQuantity.comparator } : {}),
      };
      return undefined;
    };
    // Keep the full Codings (system/display) so value-set defaults re-export unchanged
    const initCodings = fhirItem.initial.map(i => i.valueCoding).filter(Boolean).map(c => JSON.parse(JSON.stringify(c)));
    if (initCodings.length) node._initialCodings = initCodings;
    // open-choice free-text defaults stay strings (an initial valueString is not a picked option)
    const initTexts = fhirItem.initial.filter(i => i.valueString !== undefined).map(i => i.valueString);
    if (initTexts.length) node._initialTexts = initTexts;
    if (node.repeats && fhirItem.initial.length > 1) {
      const vals = fhirItem.initial.map(extractVal).filter(v => v !== undefined);
      node._initialValues = vals;
      node._initialValue  = vals[0];
    } else {
      const val = extractVal(fhirItem.initial[0]);
      if (val !== undefined) node._initialValue = val;
    }
  }
  // answerOption[].initialSelected → _initialSelected (round-trip flag)
  const selectedCodes = [];
  for (const opt of fhirItem.answerOption || []) {
    if (!opt.initialSelected) continue;
    let code;
    if (opt.valueCoding)              code = opt.valueCoding.code || opt.valueCoding.display || '';
    else if (opt.valueString  !== undefined) code = opt.valueString;
    else if (opt.valueInteger !== undefined) code = String(opt.valueInteger);
    else code = opt.valueDate ?? opt.valueTime ?? opt.valueReference?.reference;
    if (code !== undefined) selectedCodes.push(code);
  }
  if (selectedCodes.length) {
    const multi = selectedCodes.length > 1;
    // A checklist keeps every preselected code in one value; a repeating item keeps one value per code
    const checklist = node.itemType === 'checklist';
    node._initialSelected = checklist ? joinCodes(selectedCodes) : selectedCodes[0];
    // Pre-fill initial value from initialSelected when item.initial[] is absent
    if (node._initialValue === undefined) {
      const asValue = (code) => (node.itemType === 'reference' ? { reference: code } : code);
      node._initialValue = asValue(selectedCodes[0]);
      if (multi && (checklist || node.repeats)) node._initialValues = selectedCodes.map(asValue);
    }
  }
  // Preserve any unrecognised extensions for round-trip pass-through
  _collectPrimitiveExtras(fhirItem, node);
  const unknownExts = _collectUnknownExtensions(fhirItem, node);
  if (unknownExts) node._unknownExtensions = unknownExts;
  const modExts = _collectModifierExtensions(fhirItem);
  if (modExts) node._modifierExtensions = modExts;
  return node;
}

// Recursive FHIR item → our node.
export function fhirItemToNode(fhirItem, linkIdMap, contained) {
  const t = fhirItem.type || 'string';

  if (t === 'group') {
    const node = createGroupNode({
      id:        fhirItem.linkId,
      title:     String(fhirItem.text || ''),
      mandatory: !!fhirItem.required,
    });
    applyVisibility(node, fhirItem, linkIdMap);
    if (fhirItem.repeats) node.repeats = true;
    if (fhirItem.readOnly) node._readOnly = true;
    node._readOnlyExpr = cqfExpressionOf(fhirItem._readOnly) || undefined;
    if (fhirItem.prefix) node._prefix = fhirItem.prefix;
    if (fhirItem.definition) node._definition = fhirItem.definition;
    if (fhirItem.code && fhirItem.code.length) node._codes = fhirItem.code;
    itemExtensions.read(fhirItem, node);
    if (fhirItem.disabledDisplay && !node._disabledDisplay) node._disabledDisplay = fhirItem.disabledDisplay; // R5 native field, as on a question
    // Preserve any unrecognised extensions for round-trip pass-through
    _collectPrimitiveExtras(fhirItem, node);
    const groupUnknown = _collectUnknownExtensions(fhirItem, node);
    if (groupUnknown) node._unknownExtensions = groupUnknown;
    const groupMod = _collectModifierExtensions(fhirItem);
    if (groupMod) node._modifierExtensions = groupMod;
    _importChildren(fhirItem, node, linkIdMap, contained);
    return node;
  }

  // Non-group item with nested sub-items (FHIR R4 allows this).
  // Keep as ItemNode so the item retains its own answer + calculatedExpression.
  // Sub-items become node.children and render below the parent's control.
  if ((fhirItem.item || []).length > 0) {
    const node = fhirQuestionToItem(fhirItem, linkIdMap, contained);
    _importChildren(fhirItem, node, linkIdMap, contained);
    return node;
  }

  return fhirQuestionToItem(fhirItem, linkIdMap, contained);
}
