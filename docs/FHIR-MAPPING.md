# FHIR R4 Mapping Specification

How the internal node model maps to and from FHIR R4 `Questionnaire` JSON.

---

## Internal Node Model

Every node in the tree is either a **group** or an **item**:

```js
// Group
{
  id:                  string,          // FHIR linkId
  type:                'group',
  title:               string,          // FHIR item.text
  mandatory:           true|false|null, // null = not set (omit required from FHIR)
  enableWhen:          object[],        // FHIR enableWhen[] entries
  enableBehavior:      'all'|'any',     // FHIR enableBehavior ('all' = AND, default)
  enableWhenExpression:string,          // SDC enableWhenExpression (FHIRPath)
  constraint:          object[],        // questionnaire-constraint extension entries
  logicWithParent:     'AND'|'OR',      // AND/OR badge for children in preview
  children:            Node[],
  // ── also possible on groups (imported/exported; editable via Props button) ──
  _definition:         string,          // item.definition URL
  _baseType:           string,          // questionnaire-baseType extension valueCode
  _fhirType:           string,          // questionnaire-fhirType extension valueCode
  _codes:              object[],        // item.code[] coding entries
  _supportLinks:       string[],        // questionnaire-supportLink URIs (0..*)
  _hidden:             true|undefined   // questionnaire-hidden: never shown to patients; participates in calculatedExpression
}

// Item
{
  id:                  string,
  type:                'item',
  title:               string,
  mandatory:           true|false|null,
  enableWhen:          object[],
  enableBehavior:      'all'|'any',
  enableWhenExpression:string,
  constraint:          object[],
  itemType:            'text'|'integer'|'decimal'|'date'|'dateTime'|'time'|'url'|'attachment'|'checkbox'|'select'|'radio'|'open-choice'|'quantity'|'reference'|'display', // 'number' legacy alias
  options:             string,           // comma-separated, used by select/radio/open-choice
  repeats:             boolean,          // FHIR item.repeats. For question items: multi-row input in preview ("+ Add another"). For checklist (multi-select check-box) repeats is intrinsic: always true, no "Add another" (multiple selection is the checkboxes themselves) — see impliesRepeats(). For groups: rendered with per-instance blocks in preview (dashed border, isolated values/enableWhen/validation per entry, Add/Remove buttons). Per-instance context threaded via rc.instancePath.
  _renderStyle:        string,           // inline CSS (from rendering-style extension)
  _renderXhtml:        string,           // raw XHTML markup (from rendering-xhtml extension; sanitized via DOMPurify and rendered as innerHTML in preview)
  _renderMarkdown:     string,           // Markdown text (from rendering-markdown extension; parsed by marked.js + sanitized via DOMPurify; rendering-xhtml takes priority)
  _calculatedExpr:     string,           // FHIRPath expression (SDC calculatedExpression)
  _initialExpr:        string,           // FHIRPath expression, or a CQL define name when _initialExprLanguage is set (SDC initialExpression) — evaluated once on import + Re-init
  _calculatedExprLanguage: string,       // valueExpression.language when not text/fhirpath; round-trip only, builder always authors FHIRPath here
  _initialExprLanguage: string,          // valueExpression.language when not text/fhirpath, e.g. text/cql-identifier — see "CQL execution" below
  _readOnly:           boolean,          // FHIR item.readOnly
  _readOnlyExpr:       string,           // FHIR item._readOnly cqf-expression (FHIRPath): read-only while true
  _enableWhenText:     string,           // human-readable condition label (UI only, not persisted)
  _initialValue:       any,              // FHIR item.initial[0] value; pre-fills values[] on import
  _initialValues:      any[],            // FHIR item.initial[] all values (set only for repeating items with >1 initial)
  _initialSelected:    string,           // answerOption[].initialSelected code (round-trip; pre-fills _initialValue when no item.initial)
  _maxLength:          integer,          // FHIR item.maxLength
  _minLength:          integer,          // core ext http://hl7.org/fhir/StructureDefinition/minLength
  _maxFileSizeMB:      number,           // http://hl7.org/fhir/StructureDefinition/maxSize — max file size in MB for attachment items
  _mimeTypes:          string[],         // http://hl7.org/fhir/StructureDefinition/mimeType — 0..* allowed MIME types for attachment items
  _minOccurs:          integer,          // questionnaire-minOccurs extension (when repeats: true)
  _maxOccurs:          integer,          // questionnaire-maxOccurs extension (when repeats: true; enforced in preview)
  _minOccursExpr / _maxOccursExpr: string, // FHIRPath on the value of minOccurs / maxOccurs (cqf-expression on valueInteger): the limit follows the answers
  _answerValueSet:     string,           // FHIR item.answerValueSet URL — preserved round-trip; external URLs expanded via terminologyService on load
  _answerExpression:   string,           // SDC sdc-questionnaire-answerExpression — FHIRPath expression evaluated at render time; result replaces answerOption[] in preview
  _candidateExpression: string,          // SDC sdc-questionnaire-candidateExpression — FHIRPath expression for candidate/suggested answers; evaluated at render time; mutually exclusive with _answerExpression / answerOption[]
  _isSubject:          boolean,          // SDC sdc-questionnaire-isSubject — marks the item whose answer identifies the QuestionnaireResponse subject; only one item per questionnaire may set it
  _columnCount:        number,           // SDC sdc-questionnaire-columnCount — positiveInt (older files wrote `valueInteger`, still read); per spec valid on any choice item with options; editable/round-tripped for all choice types; preview lays out options across N columns (vertical-first) for inline lists (radio/checklist) only
  _minValue:           number,           // questionnaire-minValue extension value (decimal or integer)
  _maxValue:           number,           // questionnaire-maxValue extension value (decimal or integer)
  _optionOrdinals:     object,           // map of option code → ordinalValue (from ordinalValue extension on answerOption.extension or valueCoding.extension fallback)
  _optionPrefixes:     object,           // map of option code → display prefix string (from questionnaire-optionPrefix extension on answerOption.extension)
  _sliderStep:         number,           // questionnaire-sliderStepValue ext; when set, integer/decimal renders as <input type="range"> slider
  _disabledDisplay:    string,           // 'hidden'|'protected' — behaviour when enableWhen condition is not met; 'protected' is default (not persisted)
  _supportLinks:       string[],         // questionnaire-supportLink URIs (0..*); 🔗 icons in builder preview; "More info ↗" buttons in patient view
  _hidden:             true|undefined,   // questionnaire-hidden: never shown to patients; participates in calculatedExpression; controls disabled in preview
  _usageMode:          string,           // questionnaire-usageMode: 'capture'|'display'|'display-non-empty'|'capture-display'|'capture-display-non-empty' — controls item visibility per mode
  _itemMedia:          object,           // sdc-questionnaire-itemMedia valueAttachment: { url, contentType, title? } — media inline before the control
  _optionWeights:      object,           // map of option code → weight (from itemWeight extension on answerOption)
  _answerMedias:       object,           // map of option code → Attachment (from sdc-questionnaire-itemAnswerMedia extension on answerOption)
  _definition:         string,          // item.definition URL (also on groups)
  _baseType:           string,          // questionnaire-baseType extension valueCode (also on groups)
  _fhirType:           string,          // questionnaire-fhirType extension valueCode (also on groups)
}
```

---

## Questionnaire-Level Metadata

Stored in `questDoc.meta` (`js/fhir/quest-document.js`). Populated on import, written back on export, editable via the Properties modal. Reset to defaults when the questionnaire is cleared.

| Field | FHIR field | Import | Export |
|---|---|---|---|
| `questMeta.id` | `Questionnaire.id` | ← `id` | → `id` (fallback: `'logic-builder-export'`) |
| `questMeta.url` | `Questionnaire.url` | ← `url` | → `url` (omitted when empty) |
| `questMeta.version` | `Questionnaire.version` | ← `version` | → `version` (omitted when empty) |
| `questMeta.name` | `Questionnaire.name` | ← `name` | → `name` (omitted when empty) |
| `questMeta.title` | `Questionnaire.title` | ← `title` | → `title` (takes precedence over rawFhir.title; fallback: `'Untitled Questionnaire'`) |
| `questMeta.status` | `Questionnaire.status` | ← `status` (default: `'draft'`) | → `status` |
| `questMeta.date` | `Questionnaire.date` | ← `date` | → `date` (preserved from import; falls back to today's ISO date for new questionnaires) |
| `questMeta.publisher` | `Questionnaire.publisher` | ← `publisher` | → `publisher` (omitted when empty) |
| `questMeta.description` | `Questionnaire.description` | ← `description` | → `description` (omitted when empty) |
| `questMeta.purpose` | `Questionnaire.purpose` | ← `purpose` | → `purpose` (omitted when empty) |
| `questMeta.copyright` | `Questionnaire.copyright` | ← `copyright` | → `copyright` (omitted when empty) |
| `questMeta.approvalDate` | `Questionnaire.approvalDate` | ← `approvalDate` | → `approvalDate` (omitted when empty) |
| `questMeta.lastReviewDate` | `Questionnaire.lastReviewDate` | ← `lastReviewDate` | → `lastReviewDate` (omitted when empty) |
| `questMeta.subjectType` | `Questionnaire.subjectType` | ← `subjectType[]` joined as comma-separated string (default: `'Patient'`) | → split back to array (default: `['Patient']`) |
| `questMeta.effectivePeriodStart` | `Questionnaire.effectivePeriod.start` | ← `effectivePeriod?.start` (default: `''`) | → `effectivePeriod.start` (omitted when empty) |
| `questMeta.effectivePeriodEnd` | `Questionnaire.effectivePeriod.end` | ← `effectivePeriod?.end` (default: `''`) | → `effectivePeriod.end` (omitted when empty) |
| `questMeta.experimental` | `Questionnaire.experimental` | ← `experimental` (default: `null`) | → `experimental` (omitted when `null`) |
| `questMeta.language` | `Questionnaire.language` | ← `language` (default: `''`) | → `language` (omitted when empty) |
| `questMeta._rawIdentifier` | `Questionnaire.identifier[]` | ← stored as Identifier[] (default: `[]`) | → written back unchanged; editable via **Identifiers** collapsible section in Properties modal (use/system/value rows; badge shows count) |
| `questMeta._rawContact` | `Questionnaire.contact[]` | ← stored as ContactDetail[] | → written back; editable via **Contact** collapsible section in Properties modal — name text input + telecom rows (system select + value); badge shows count; null when empty |
| `questMeta._rawUseContext` | `Questionnaire.useContext[]` | ← stored as-is (pass-through) | → written back unchanged (omitted when null); **no editing UI** — structure too variable for a generic editor |
| `questMeta._rawJurisdiction` | `Questionnaire.jurisdiction[]` | ← stored as CodeableConcept[]; first coding per entry surfaced for editing | → each entry reconstructed as `{ coding: [{ system, code, display }] }`; editable via **Jurisdiction** collapsible section in Properties modal (system/code/display rows); ⚠ extra codings and `text` field within each CodeableConcept are not preserved on save; null when empty |
| `questMeta._rawCode` | `Questionnaire.code[]` | ← stored as Coding[] (default: `null`) | → written back; editable via **Codes** collapsible section in Properties modal (system/code/display rows; badge shows count); null when empty |
| `questMeta.derivedFrom` | `Questionnaire.derivedFrom[]` | ← stored as string array (default: `[]`) | → written back as array; editable via **Derived From** collapsible section in Properties modal; round-trip safe |
| `questMeta.replaces` | `extension[].valueCanonical` where `url = …/replaces` | ← one entry per extension occurrence (default: `[]`) | → each URL written as a separate `replaces` extension entry (`http://hl7.org/fhir/StructureDefinition/replaces`); editable via **Replaces** collapsible section in Properties modal; round-trip safe |
| `questMeta.replaces` | `extension[].valueCanonical` where `url = http://hl7.org/fhir/StructureDefinition/replaces` | ← one entry per extension occurrence (default: `[]`) | → each URL written as a separate `replaces` extension entry; editable via **Replaces** collapsible section in Properties modal; round-trip safe |
| `questMeta._metaVersionId` | `Questionnaire.meta.versionId` | ← `meta.versionId` (default: `''`) | → written back when set; editable in Properties modal — **Resource Meta** section; **Generate** button creates a fresh UUID v4 |
| `questMeta._implicitRules` | `Questionnaire.implicitRules` | ← `implicitRules` (default: `''`) | → written back when set; editable URI input in Properties modal — Resource Meta section |
| `questMeta._metaSource` | `Questionnaire.meta.source` | ← `meta.source` (default: `''`) | → written back when set; editable URI input in Properties modal — Resource Meta section |
| `questMeta._metaLastUpdated` | `Questionnaire.meta.lastUpdated` | ← `meta.lastUpdated` displayed read-only in Properties modal | → **always** replaced with `new Date().toISOString()` on every export |
| `questMeta._rawMetaProfile` | `Questionnaire.meta.profile[]` | ← stored as string array (default: `[]`) | → written back as array; editable list of canonical URLs in Properties modal — Resource Meta section |
| `questMeta._rawMetaTag` | `Questionnaire.meta.tag[]` | ← stored as Coding[] (default: `[]`) | → written back unchanged; editable system/code/display rows in Properties modal — Resource Meta section |
| `questMeta._rawMetaSecurity` | `Questionnaire.meta.security[]` | ← stored as Coding[] (default: `[]`) | → written back unchanged; editable system/code/display rows in Properties modal — Resource Meta section |
| `questMeta._rawText` | `Questionnaire.text` | ← stored as Narrative `{ status, div }` when present (default: `null`) | → if preserved: written back unchanged; if null: auto-generated from title/status/items (`status: "generated"`, XHTML div via `generateNarrativeDiv()`) — always present in export; shown **read-only** in the Advanced section of Properties modal (status + raw div); **no editing UI** |

> **`Questionnaire.meta` is fully covered.** All six sub-fields (`versionId`, `source`, `lastUpdated`, `profile[]`, `tag[]`, `security[]`) are imported, editable in the **Resource Meta** collapsible section of the Properties modal, and written back on export. `meta.lastUpdated` is always refreshed to the current time on export.

---

## Item Type Mapping

### Import: `item.type` → `itemType`

| FHIR `item.type` | `itemType` | Notes |
|---|---|---|
| `boolean` | `checkbox` | Tristate UX: indeterminate = unanswered, checked = `true`, unchecked = `false`; for `required` items only `undefined` fails validation |
| `integer` | `integer` | Stored as `valueInteger` in QR; use `.answer.valueInteger` in FHIRPath constraints |
| `decimal` | `decimal` | Stored as `valueDecimal` in QR; use `.answer.valueDecimal` in FHIRPath constraints |
| `quantity` | `quantity` | UCUM unit dropdown; `questionnaire-unit` extension read/written |
| `string`, `text` | `text` | |
| `reference` | `reference` | dropdown (resource type) + id input; `questionnaire-referenceResource` extension limits the dropdown to the listed type(s) (the builder edits the first one); a reference answer whose type differs from the allowed type fails preview validation with an inline "Expected {Type}" error (`js/fhir/form-checks.js` `refTypeMismatch`); `item.initial[].valueReference` round-trips |
| `choice` | `select` | unless `questionnaire-itemControl: radio-button` → `radio` or `check-box` → `checklist` |
| `choice` + itemControl `radio-button` | `radio` | see Extensions section |
| `choice` + itemControl `check-box` | `checklist` | multi-select checkboxes; see Extensions section |
| `choice` + itemControl `autocomplete` | `select` + `_itemControl:'autocomplete'` | searchable dropdown; see Extensions section |
| `choice` + itemControl `drop-down` | `select` + `_itemControl:'drop-down'` | explicit dropdown (default) |
| `string` + itemControl `text-area` | `text` + `_itemControl:'text-area'` | multi-line textarea |
| `string` + itemControl `text-box` | `text` + `_itemControl:'text-box'` | explicit single-line (default) |
| `integer` + itemControl `spinner` | `integer` + `_itemControl:'spinner'` | spinner control hint |
| `open-choice` | `open-choice` | text input + `<datalist>` suggestions from `answerOption[]`; free-text allowed |
| `display` | `display` | label only, no control, no pass/fail |
| `date` | `date` | |
| `dateTime` | `dateTime` | Stored as `YYYY-MM-DDTHH:MM:SS`; QR → `valueDateTime` |
| `time` | `time` | Stored as `HH:MM:SS`; QR → `valueTime` |
| `url` | `url` | format validated with `new URL()` |
| `attachment` | `attachment` | file input, stores `{name, size, type}` |
| `group` | `group` (node.type) | |

### Export: `itemType` → `item.type`

| `itemType` | FHIR `item.type` | Extra |
|---|---|---|
| `checkbox` | `boolean` | |
| `integer` | `integer` | round-trip safe; QR stores as `valueInteger` |
| `decimal` | `decimal` | round-trip safe; QR stores as `valueDecimal` |
| `number` | `decimal` | legacy alias — kept for backward compatibility with saved questionnaires |
| `text` | `string` | |
| `select` | `choice` | + `answerOption[]` |
| `radio` | `choice` | + `answerOption[]` + `questionnaire-itemControl: radio-button` extension |
| `checklist` | `choice` | + `answerOption[]` + `questionnaire-itemControl: check-box` extension + `repeats: true` |
| `open-choice` | `open-choice` | + `answerOption[]` (used as datalist suggestions) |
| `quantity` | `quantity` | + `questionnaire-unit` extension (default unit from builder) |
| `reference` | `reference` | + `questionnaire-referenceResource` extension (if type is locked) |
| `display` | `display` | |
| `date` | `date` | |
| `dateTime` | `dateTime` | |
| `time` | `time` | |
| `url` | `url` | |
| `attachment` | `attachment` | |

---

## Field Mapping

### Common fields (group and item)

| Internal field | FHIR field | Import | Export |
|---|---|---|---|
| `id` | `item.linkId` | ← `linkId` | → `linkId` |
| `title` | `item.text` | ← `text` | → `text` |
| `mandatory: true` | `item.required: true` | ← `required` | → `required: true` |
| `mandatory: false` | `item.required: false` | ← `required` | → `required: false` |
| `mandatory: null` | *(omitted)* | `required` absent → `null` | not written |

### Group-specific

| Internal field | FHIR field | Notes |
|---|---|---|
| `enableWhen[]` | `item.enableWhen[]` | shallow-copied on export; re-parsed on import |
| `enableBehavior` | `item.enableBehavior` | written when `enableWhen.length > 1` (que-12 required) **or** when explicitly set to `'any'`; value is `'any'` or `'all'`; default `'all'` is omitted when only one `enableWhen` condition exists |
| `enableWhenExpression` | SDC `sdc-questionnaire-enableWhenExpression` ext | FHIRPath string; omitted if empty; inside a repeating group `%resource` is that entry only, `%whole` is the whole response |
| `constraint[]` | `questionnaire-constraint` ext entries | round-trip safe; inside a repeating group evaluated per entry (`%resource` = that entry, `%whole` = whole response) |
| `logicWithParent: 'OR'` | AND/OR preview badge | Exported as `questionnaire-constraint` (key `ITLH_NS:group-or`) with FHIRPath over child linkIds; restored on import |
| `logicWithParent: 'AND'` | *(default)* | No constraint generated; restored as default on import |
| `children` | `item.item[]` | recursive |
| `_definition` | `item.definition` | URL pointing to a StructureDefinition element; round-trip safe; editable via **Props** button; **Resolve from profile** action auto-fills `text`/`type`/constraints from an uploaded StructureDefinition (client-side, `js/fhir/definition-resolver.js`) |
| `_baseType` | `questionnaire-baseType` ext (`valueCode`) | base FHIR type for items derived from an ElementDefinition (e.g. `string`, `HumanName`); round-trip safe; editable via **Props** button — Base Type field |
| `_fhirType` | `questionnaire-fhirType` ext (`valueCode`) | specific FHIR type for complex elements (e.g. `HumanName`, `ContactPoint`); round-trip safe; editable via **Props** button — FHIR Type field |
| `_codes` | `item.code[]` | coding entries (system / code / display); round-trip safe; editable via **Props** button |
| `_supportLinks` | `questionnaire-supportLink` ext (0..*) | help / documentation URIs; rendered as 🔗 icons in builder preview and "More info ↗" buttons in patient view; editable via **Props** button |
| `_hidden` | `questionnaire-hidden` ext (core extension; the older `sdc-questionnaire-hidden` address is still read) (`valueBoolean: true`) | item/group permanently hidden from patients; still participates in `calculatedExpression`; rendered with purple dashed border + **HIDDEN badge** in builder preview when **hidden** toggle is on; excluded from PASS/FAIL validation; controls disabled in preview; toggled via **Hidden** action button in builder; **on import also reads** `http://hl7.org/fhir/StructureDefinition/questionnaire-hidden` (R4 standard alias) | Yes |

### Item-specific

| Internal field | FHIR field / extension | Notes |
|---|---|---|
| `options` | `item.answerOption[]` | comma-split → `valueCoding.{code, display}` on export (default path); `system` added per-option from `_optionSystems` when set; see `_rawAnswerOptions` for non-Coding types |
| `_rawAnswerOptions` | `item.answerOption[]` | set on import when any option uses a non-`valueCoding` type (`valueString`, `valueInteger`, `valueDate`, `valueTime`, `valueReference`); exported verbatim for full round-trip fidelity; overrides the `options` string path on export; **editable in Answer Type modal via the Type column** — user can change each row's value[x] type and save back correctly |
| `_renderStyle` | `item._text.extension[rendering-style]` | standard FHIR `rendering-style` extension |
| `_renderXhtml` | `item._text.extension[rendering-xhtml]` | raw XHTML markup; sanitized via DOMPurify + rendered as `innerHTML` in preview; editable in Appearance modal |
| `_calculatedExpr` | SDC `sdc-questionnaire-calculatedExpression` extension (`valueExpression.expression`) | FHIRPath |
| `_initialExpr` | SDC `sdc-questionnaire-initialExpression` extension (`valueExpression.expression`) | FHIRPath, or a CQL `define` name when `_initialExprLanguage` is `text/cql-identifier`; evaluated once on import and on Re-init; result pre-fills `values[]` |
| `_calculatedExprLanguage` / `_initialExprLanguage` | `valueExpression.language` on the same two extensions | Preserved only when not `text/fhirpath` (e.g. `text/cql-identifier`); defaults to `text/fhirpath` on export when unset; reset to `text/fhirpath` by any manual edit in the Expression modal |
| `_readOnly` | `item.readOnly` | |
| `_readOnlyExpr` | `item._readOnly.extension[cqf-expression].valueExpression` (`http://hl7.org/fhir/StructureDefinition/cqf-expression`, `text/fhirpath`) | a condition: the item is read-only (no control, its value shown) while the FHIRPath is true; evaluated per entry inside repeats; `readOnly` stays as the static default; display items cannot carry it (que-9); edited in the States modal ("Read-only when"); written by the XLSForm import for a `read_only` condition |
| `_prefix` | `item.prefix` | imported and exported; displayed as amber badge in preview; editable in builder meta-row |
| `_answerConstraint` | `item.answerConstraint` (R5 native) | `optionsOnly` / `optionsOrType` / `optionsOrString`; import + export + Answer Type modal dropdown; `optionsOnly` makes open-choice preview read-only; on R4/R4B export it is downgraded to the builder-private extension `item-answerConstraint` (field is absent from R4/R4B) |
| `_codes` | `item.code[]` | imported and exported unchanged (round-trip safe); editable via **Props** button (codes-modal — system/code/display rows, draft pattern); also supported on groups (see Group-specific) |
| `_maxLength` | `item.maxLength` | imported → `node._maxLength`; exported back when set; character counter + `maxlength` attribute enforced in preview |
| `_minLength` | core ext `http://hl7.org/fhir/StructureDefinition/minLength` (`valueInteger`) | imported → `node._minLength`; exported back when set; `minlength` HTML attribute enforced in preview; inline error `Min N chars` shown on blur when value is non-empty but shorter than limit; clears when value reaches the limit |
| `_maxFileSizeMB` | `questionnaire-maxSize` ext `http://hl7.org/fhir/StructureDefinition/maxSize` (`valueDecimal`) | imported → `node._maxFileSizeMB`; exported back when set; attachment items only; validated on file selection — error tag shown when file exceeds limit; `calcFormOk` returns `false`; hint shown below file button; editable in Answer Type modal |
| `_mimeTypes` | `http://hl7.org/fhir/StructureDefinition/mimeType` (`valueCode`, 0..*) | imported → `node._mimeTypes` string array; exported as one extension entry per MIME type; sets `accept` attribute on file input; hint shown below file button; editable in Answer Type modal (comma-separated) |
| `_minValue` | `questionnaire-minValue` ext (`valueDecimal` or `valueInteger`) | imported/exported for `integer`/`decimal` items (`valueDecimal` vs `valueInteger` is remembered in `_minValueType`); date/dateTime/time bounds are kept apart in `_minValueRaw`; min HTML attribute set on number inputs; error shown in preview when violated (date/dateTime/time: compared at the precision both values have, two zoned dateTimes as instants) |
| `_maxValue` | `questionnaire-maxValue` ext (`valueDecimal` or `valueInteger`) | imported/exported for `integer`/`decimal` items (`valueDecimal` vs `valueInteger` is remembered in `_maxValueType`); date/dateTime/time bounds are kept apart in `_maxValueRaw`; max HTML attribute set on number inputs; error shown in preview when violated (date/dateTime/time as for the minimum) |
| `_optionOrdinals` | `ordinalValue` ext on `answerOption[].extension` (primary) or `valueCoding.extension` (fallback) | map of option code → numeric score; shown as `(N)` badge in radio/select; editable in Answer Type modal (`code=Label=score` format); exported to `answerOption.extension` |
| `_optionSystems` | `answerOption[].valueCoding.system` | map of option code → system URI (e.g. `http://loinc.org`); optional per-option; editable in Answer Type modal **System** column; exported as `valueCoding.system` in the simple options path; preserved from `_rawAnswerOptions.valueCoding.system` in the raw path |
| `_optionPrefixes` | `questionnaire-optionPrefix` ext on `answerOption[].extension` | map of option code → display prefix string (e.g. `'A.'`, `'1.'`); prepended to option label in select/radio preview; editable in Answer Type modal (`code=Prefix` format, comma-separated); exported to `answerOption.extension` alongside `ordinalValue` when present |
| `_sliderStep` | `questionnaire-sliderStepValue` ext (`valueDecimal` or `valueInteger` on import; the base export keeps the value as set, the extension's version rules (`js/fhir/item-extensions/slider-step-value.js`) round a decimal step to `valueInteger` in every version and drop it from non-integer items in R4/R4B) | imported for `integer`/`decimal` items; exported for `integer` items in R4/R4B and for any item in R5; renders item as `<input type="range">` slider in preview; editable in Answer Type modal |
| `_disabledDisplay` | `item.disabledDisplay` (R5 native field) + R4/R4B downgrade extension `item-disabledDisplay` | Effect applies in **patient view** only: `'hidden'` → item removed from the form when its condition is not met; `'protected'` (default) → item kept but shown grayed/read-only. In the **builder/design preview** every disabled item is always shown dimmed (`lform-waiting`) regardless of this value, so the author sees the full form. Editable in Show When modal; on R4/R4B export the native field is downgraded to the builder-private extension (field is absent from R4/R4B) |
| `_minOccurs` | `questionnaire-minOccurs` ext (`valueInteger`) | imported/exported when `node.repeats === true` |
| `_maxOccurs` | `questionnaire-maxOccurs` ext (`valueInteger`) | imported/exported when `node.repeats === true`; enforced in preview — add button disabled at limit |
| `_minOccursExpr`, `_maxOccursExpr` | `questionnaire-minOccurs` / `questionnaire-maxOccurs` ext, `_valueInteger.extension[cqf-expression].valueExpression` (`text/fhirpath`) | a calculated limit (SDC: cqf-expression makes the number of repetitions dynamic); evaluated per render and per entry, replaces the written number while it gives a whole number from 0 to 100 (`occursOf` in `js/eval.js`); `minOccurs` is exported only on a required item as before; edited in the Repeatable dialog ("Min / Max (calculated)"); the XLSForm import writes both for a calculated `repeat_count` |
| `_answerValueSet` | `item.answerValueSet` | imported → `node._answerValueSet`; exported back unchanged; external URLs expanded via `terminologyService.expandAll()` on questionnaire load — options cached in `node._vsCache` and rendered in preview; server resolved via per-item `_preferredTermServer` → questionnaire-level default → `https://tx.fhir.org/r4`; expansion failures shown in validateModal |
| `_answerExpression` | SDC `sdc-questionnaire-answerExpression` extension (`valueExpression.expression`) | FHIRPath evaluated at render time; result replaces static `answerOption[]` in preview; `answerOption[]` is suppressed on export when set; editable in Answer Type modal (Expression source radio) |
| `_candidateExpression` | SDC `sdc-questionnaire-candidateExpression` extension (`valueExpression.expression`) | FHIRPath evaluated at render time for candidate/suggested answers; same client-side evaluation as `_answerExpression`; mutually exclusive with `_answerExpression` and `answerOption[]` (each clears the others); `answerOption[]` suppressed on export when set; editable in Answer Type modal (Candidate source radio) |
| `_isSubject` | SDC `sdc-questionnaire-isSubject` extension (`valueBoolean`) | marks the item whose answer identifies the `QuestionnaireResponse.subject`; editable in States modal (Is subject checkbox, non-display items only); shown as a `SUBJECT` badge in the builder preview (not in patient view); export emits `valueBoolean: true`; validation errors when set on more than one item |
| `_initialValue` | `item.initial[0]` value | imported from `initial[0]`; exported as `initial: [entry]`; pre-fills `values[]` on import |
| `_initialValues` | `item.initial[]` all values | set only for repeating items with >1 initial value (or >1 `initialSelected` option, including a checklist); exported as `initial: [entry, …]`; `_initialValue` holds `initial[0]` for backwards compat |
| `_initialSelected` | `answerOption[].initialSelected` | code of the initially-selected option (several preselected codes are comma-joined; a repeating item or checklist also gets one `_initialValues` entry per code); preserved round-trip; if no `item.initial[]` exists, also used to pre-fill `_initialValue` |
| `_definition` | `item.definition` | URL pointing to a StructureDefinition element; stored as `node._definition`; editable via **Props** button (codes-modal); **Resolve from profile** auto-fills `text`/`type`/constraints from an uploaded StructureDefinition; round-trip safe; also supported on groups (see Group-specific) |
| `_baseType` | `questionnaire-baseType` ext (`valueCode`) | base FHIR type for items derived from an ElementDefinition; editable via **Props** button — Base Type field; round-trip safe; also supported on groups |
| `_fhirType` | `questionnaire-fhirType` ext (`valueCode`) | specific FHIR type for complex structures; editable via **Props** button — FHIR Type field; round-trip safe; also supported on groups |
| `_maxDecimalPlaces` | `maxDecimalPlaces` ext (`valueInteger`) | Maximum decimal places for `decimal` items; enforced in preview (error message + `step` attribute); editable in Answer Type modal; round-trip safe |
---

## Show When (enableWhen)

Controls whether the item/group is **visible** in the preview.

The builder stores standard FHIR `enableWhen[]` objects directly on the node. The visual panel ("Show When") edits them in-place.

### Import

1. Standard `item.enableWhen[]` → `node.enableWhen[]` (copied as-is)
2. `item.enableBehavior` → `node.enableBehavior` (`'all'` | `'any'`; default `'all'`)
3. SDC `sdc-questionnaire-enableWhenExpression` extension → `node.enableWhenExpression` (FHIRPath string)
4. `enableWhen` also generates `_enableWhenText` (human-readable label, e.g. `«Q» = Yes AND «Q2» = No`)

### Export

- `node.enableWhen[]` → `item.enableWhen[]` (shallow copy)
- `node.enableBehavior` → `item.enableBehavior` (`'any'` or `'all'`); **required (que-12) when `enableWhen.count() > 1`**; omitted when only one condition exists and value is `'all'`
- `node.enableWhenExpression` → SDC `sdc-questionnaire-enableWhenExpression` extension

### Evaluation

- `node.enableBehavior === 'all'` (default): **all** conditions must be met (AND)
- `node.enableBehavior === 'any'`: **any** condition is sufficient (OR)
- `enableWhenExpression`: evaluated via FHIRPath; with `enableWhen[]` also present both have to hold, and an expression that is blank, not FHIRPath or fails to run is set aside (SDC does not allow both, so other software may differ)
- Answer type coercion: all comparisons use `String()` normalization for consistent boolean/string matching
- Quantity answers (`answerQuantity`): the referenced answer is a `{ value, unit }` object — compared numerically on `value` for all operators; `=`/`≠` additionally require the unit (UCUM code) to match when the condition specifies one

---

## Extensions Summary

| Extension URL | Type | Field | Standard? |
|---|---|---|---|
| `http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl` | standard | `itemType: 'radio'`, `'checklist'`, or `_itemControl` string | Yes (codes: `radio-button`, `check-box`, `autocomplete`, `lookup`, `drop-down`, `text-box`, `spinner`, `slider`, `flyover`, group `header`/`footer`; plus the **de-facto** `text-area` code, not defined in the FHIR item-control code system but permitted by the extension's Extensible binding); `lookup` triggers live server-side ValueSet search via `$expand?filter=`; `flyover` (display items) hides text inline and reveals it on hover; `header`/`footer` render a group as a top/bottom band |
| `http://hl7.org/fhir/StructureDefinition/rendering-style` | standard | `_renderStyle` | Yes |
| `http://hl7.org/fhir/StructureDefinition/rendering-xhtml` | standard | `_renderXhtml` | Yes |
| `http://hl7.org/fhir/StructureDefinition/rendering-markdown` | standard | `_renderMarkdown` | Yes (parsed by marked.js + DOMPurify; xhtml takes priority) |
| `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression` | SDC | `_calculatedExpr` | Yes (SDC) |
| `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-initialExpression` | SDC | `_initialExpr` | Yes (SDC) |
| `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-answerExpression` | SDC | `_answerExpression` (dynamic answer options for choice/radio/open-choice) | Yes (SDC) |
| `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-answerOptionsToggleExpression` | SDC | `_optionToggles` (`[{ options, expression }]`): an answer option is offered only while its expression is true; applied in the preview, kept on export; no builder control (edited in the JSON); written by the XLSForm import for `choice_filter` | Yes (SDC) |
| `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-candidateExpression` | SDC | `_candidateExpression` (dynamic candidate/suggested answers for choice/radio/open-choice) | Yes (SDC) |
| `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-isSubject` | SDC | `_isSubject` (item whose answer is the QR subject) | Yes (SDC) |
| `http://hl7.org/fhir/StructureDefinition/variable` | R4 (core) | `questVariables[]` on root; the older `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-variable` address is still read and rewritten to the core one on export | Yes |
| `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression` | SDC | `enableWhenExpression` | Yes (SDC) |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-constraint` | standard | `constraint[]` | Yes |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-unit` | standard | `quantityUnit` (quantity default unit) | Yes |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-unitValueSet` | standard | `_unitValueSet` — canonical URL of a ValueSet of selectable UCUM units; unit dropdown in preview uses `_unitVsCache` expanded on load; falls back to built-in list if offline | Yes |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-unitOption` | standard | `_unitOptions` — 0..* explicit selectable units for quantity items; each extension carries a `valueCoding` (system, code, display); when set, unit dropdown shows only these units; editable in **Answer Type** modal "Unit options" section; mutually exclusive with `unitValueSet` | Yes |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-referenceResource` | standard | `referenceResource` (reference type lock) | Yes |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-referenceFilter` | standard | `_referenceFilter` (FHIRPath filter expression for reference targets) | Yes |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-referenceProfile` | standard | `_referenceProfiles` (0..* canonical URLs restricting valid profiles for reference items) | Yes |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-signatureRequired` | standard | `_signatureRequired` (0..* CodeableConcept with Signature Type Codes; item-level and root-level) | Yes |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-minOccurs` | standard | `_minOccurs` (min repeat rows required) | Yes |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-maxOccurs` | standard | `_maxOccurs` (max repeat rows; enforced in preview) | Yes |
| `http://hl7.org/fhir/StructureDefinition/minValue` | standard | `_minValue` / `_minValueRaw` (lowest number, date, dateTime or time; enforced in preview) | Yes |
| `http://hl7.org/fhir/StructureDefinition/maxValue` | standard | `_maxValue` / `_maxValueRaw` (highest number, date, dateTime or time; enforced in preview) | Yes |
| `http://hl7.org/fhir/StructureDefinition/ordinalValue` | standard | `_optionOrdinals[code]` (score per answer option; on `answerOption.extension`; displayed in preview; editable in builder) | Yes |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-optionPrefix` | standard | `_optionPrefixes[code]` (display prefix per answer option e.g. `'A.'`; prepended to label in select/radio preview; editable in Answer Type modal; exported to `answerOption.extension`) | Yes |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-sliderStepValue` | standard | `_sliderStep` (step for range slider; triggers slider rendering); also sets `_itemControl = 'slider'` on export and recognises imported `questionnaire-itemControl = slider`; **Version rules:** always `valueInteger` (decimal steps are rounded); R4/R4B allow it only on `integer` items (`type='integer'` context invariant) and omit it elsewhere, R5 keeps it on any item; local validator warns | Yes |
| `http://hl7.org/fhir/StructureDefinition/maxDecimalPlaces` | standard | `_maxDecimalPlaces` (max decimal digits for `decimal` items; enforced in preview; editable in Answer Type modal) | Yes |
| `https://sergeymosyakov.github.io/fhir-questionnaire-builder/StructureDefinition/item-disabledDisplay` | builder-private | `_disabledDisplay` (hidden/protected; also read from native `item.disabledDisplay` R5 field) | Yes (R4/R4B downgrade of the R5-only field) |
| `https://sergeymosyakov.github.io/fhir-questionnaire-builder/StructureDefinition/item-answerConstraint` | builder-private | `_answerConstraint` (optionsOnly/optionsOrType/optionsOrString; also read from native `item.answerConstraint` R5 field) | Yes (R4/R4B downgrade of the R5-only field) |
| `http://hl7.org/fhir/StructureDefinition/entryFormat` | R4 (core) | `_entryFormat` (placeholder hint text shown on text/url/number/quantity controls; editable in Answer Type modal); the older `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-entryFormat` address is still read and rewritten on export | Yes |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-choiceOrientation` | standard | `_choiceOrientation` (`vertical` / `horizontal`; controls layout of radio button groups; editable in Answer Type modal for `radio` items) | Yes |
| `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-columnCount` | SDC | `_columnCount` (`positiveInt`, written as `valuePositiveInt`; older files with `valueInteger` are still read; per spec valid on any choice item with a set of options; editable in Answer Type modal "Option columns" for all choice types `select`/`radio`/`open-choice`/`checklist` and round-tripped; preview applies the visual N-column layout, vertical-first, to inline option lists (`radio`/`checklist`) only) | Yes (SDC) |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-displayCategory` | standard | `_displayCategory` (`instructions` / `security` / `help`; applies visual category styling to `display` items in preview; editable in Answer Type modal); exported with `system: 'http://hl7.org/fhir/questionnaire-display-category'` in coding; **Version rules** (`js/fhir/item-extensions/display-category.js`): R4 omits it on `display` items (`type!='display'` invariant), R4B writes it only on `display` items (`type='display'`), R5 writes it on any item; the local validator warns where the chosen version omits it | Yes |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-supportLink` | standard | `_supportLinks` (0..* help/documentation URIs per item or group; 🔗 icons in builder; "More info ↗" in patient view; editable via **Props** button) | Yes |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-hidden` | R4 (core) | `_hidden` (item/group hidden from patients; purple dashed border + HIDDEN badge in builder preview; excluded from PASS/FAIL; controls disabled; **Hidden** toggle button in builder actions); the older `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-hidden` address is still read and rewritten on export | Yes |
| `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-observationExtract` | SDC | `_observationExtract` (item/group flagged for Observation-based extraction; **States** → **Extract as Observation:** select (Inherit / Yes / No); exported/imported as `valueBoolean`; an explicit `false` on a descendant suppresses an inherited `true`). **Save → Observations** runs the extraction in `js/fhir/extract.js`, producing a `transaction` Bundle of `Observation` resources from the current answers. Each coded leaf answer → one Observation (`status: final`, `code` from `item.code`, `value[x]` from the answer, `Quantity` when `questionnaire-unit` is present, `subject`/`encounter`/`effectiveDateTime`/`issued`/`performer`/`derivedFrom` from the QR). **Deliberate scope:** when a group carries only a boolean flag the SDC spec leaves the parent↔child relationship (component vs hasMember) undefined — the builder treats such a group as a container and emits each coded leaf as an independent Observation (no value-less parent, no `component[]`/`hasMember`). Root-level flag and `false`-suppression are honoured by the extraction engine but the builder UI models the flag per item/group only | Yes (SDC) |
| `http://hl7.org/fhir/StructureDefinition/designNote` | Core | `_designNote` — author-facing note; editable via "Note" action on each item/group card; exported as `valueMarkdown`; never rendered in preview | Yes (Core) |
| `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-collapsible` | SDC | `_collapsible` (`'default-closed'` / `'default-open'`; groups only; controls initial collapsed state in patient-facing preview; `default-closed` groups start collapsed on load; user can still expand/collapse; editable via **States** → **Collapsible** select in builder) | Yes (SDC) |
| `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-openLabel` | SDC | `_openLabel` (`open-choice` items only; replaces the default "Choose or type…" placeholder with a custom label; editable in **Answer Type** modal under "Open label"; exported as `valueString`) | Yes (SDC) |
| `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-shortText` | SDC | `_shortText` — abbreviated label for summary views; shown as a small blue badge in the builder preview row (not visible in patient view); imported/exported as `valueString`; round-trip safe | Yes (SDC) |
| `http://hl7.org/fhir/StructureDefinition/minLength` | standard | `_minLength` (minimum character count for `text`/`url` items; `minlength` HTML attribute enforced in preview; inline error `Min N chars` on blur when value is non-empty but shorter than limit; clears when limit is reached) | Yes |
| `http://hl7.org/fhir/StructureDefinition/maxSize` | standard | `_maxFileSizeMB` (maximum file size in MB for `attachment` items; validated on file selection; error tag shown when exceeded; `calcFormOk` returns `false`; hint shown below file button; editable in Answer Type modal) | Yes |
| `http://hl7.org/fhir/StructureDefinition/mimeType` | standard | `_mimeTypes` (0..* allowed MIME types for `attachment` items; sets `accept` attribute on file input; hint shown below file button; editable in Answer Type modal as comma-separated list) | Yes |
| `http://hl7.org/fhir/StructureDefinition/preferredTerminologyServer` | R4 (core) | `_preferredTermServer` — per-item (and Questionnaire-level) preferred FHIR terminology server URL; editable via **Terminology** action on each item/group card and in Properties; exported as `valueUrl`; the retired SDC address `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-preferredTerminologyServer` is still read | Yes |
| `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-choiceColumn` | SDC | `_choiceColumns` — 0..* complex extension defining multi-column display for choice/open-choice dropdowns; each column has `path` (FHIRPath), `label` (header text), optional `width` (Quantity), and `forDisplay` (boolean — which column shows in trigger after selection); editable in **Answer Type** modal "Choice columns" section; rendered as columned dropdown in preview | Yes (SDC) |
| `http://hl7.org/fhir/StructureDefinition/regex` | standard | `_regex` — regular expression pattern for `text`/`url` items; imported as `valueString`; validated on blur in preview (inline error "Does not match pattern"); editable in **Answer Type** modal "Regex validation pattern" field | Yes |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-optionExclusive` | standard | `_optionExclusives` — on `answerOption.extension`; marks an option as exclusive (e.g. "None of the above"); selecting an exclusive option in a checklist deselects all other options; selecting a non-exclusive option deselects all exclusive ones; editable in **Answer Type** modal options editor "Excl" checkbox column | Yes |
| `http://hl7.org/fhir/StructureDefinition/questionnaire-usageMode` | standard | `_usageMode` — `valueCode`: `capture` / `display` / `display-non-empty` / `capture-display` / `capture-display-non-empty`; controls item visibility in patient vs preview mode; `display` / `display-non-empty` items hidden in patient view; editable in **States** modal dropdown | Yes |
| `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-itemMedia` | SDC | `_itemMedia` — `valueAttachment` with `url`, `contentType`, optional `title`; renders image/audio/video inline before the control in preview (http(s) and data: media URLs only); editable in **Answer Type** modal "Item media URL" section | Yes (SDC) |
| `http://hl7.org/fhir/StructureDefinition/itemWeight` | R4 | `_optionWeights` — on `answerOption.extension` (or `valueCoding.extension` fallback); per-option `valueDecimal` scoring weight; shown as `[w:N]` badge in preview; editable in **Answer Type** modal options editor "Weight" column | Yes |
| `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-itemAnswerMedia` | SDC | `_answerMedias` — on `answerOption.extension`; `valueAttachment` with `url`/`contentType`; renders media inline next to option label in preview; the older name `sdc-questionnaire-answerMedia` is still read; preserved on round-trip (no inline editor) | Yes (SDC) |
| `http://hl7.org/fhir/StructureDefinition/translation` | standard | `questDoc.translations[lang].items[linkId]` / `.title` / `.opts[key]` — per-language plain text translations on `_text.extension`, `_title.extension`, and `answerOption._valueCoding._display.extension`; written/read by the Translate modal; active language selected via the language switcher in the header. Also `questDoc.translations[lang].msgs[linkId__constraintKey]` — a translation on `_valueString` of the `human` sub-extension of each `questionnaire-constraint` (read on import, written on export, shown in the constraint badge tooltip of a question or table column in the language chosen, listed in the Translate modal (one row per rule) and in the generated documentation; renaming a constraint key in the Constraints dialog moves its translations, removing a rule drops them, and Copy to… copies them to the target items; the XLSForm import writes it for `constraint_message::<lang>` and `required_message::<lang>` of a conditional required) | Yes |
| `http://fhir-qb.app/StructureDefinition/ui-translations` | app-custom | `questDoc.translations[lang].ui` — JSON-serialised map of UI string keys → translated labels (AND/OR separators, "+ Add another", "More info ↗", etc.); stored as `valueString: JSON.stringify(ui)` on the root Questionnaire; round-trip safe | No (app-specific) |
| `http://fhir-qb.app/StructureDefinition/xhtml-translations` | app-custom | `questDoc.translations[lang].xhtml` — JSON-serialised map of `linkId → translated XHTML string`; for items that use `rendering-xhtml`; Google Translate preserves HTML tags; rendered via `innerHTML + DOMPurify`; stored as `valueString: JSON.stringify(xhtml)` on the root Questionnaire; round-trip safe | No (app-specific) |
| `http://fhir-qb.app/StructureDefinition/markdown-translations` | app-custom | `questDoc.translations[lang].markdown` — JSON-serialised map of `linkId → translated Markdown string`; for items that use `rendering-markdown`; Google Translate preserves Markdown syntax; rendered via `marked + DOMPurify`; stored as `valueString: JSON.stringify(markdown)` on the root Questionnaire; round-trip safe | No (app-specific) |

---

## Round-Trip Safety

All standard FHIR fields are preserved on export and correctly re-read on the next import.

Internal UI fields that are not written to FHIR JSON but are fully restored on import:

| Field | Why it is not in FHIR JSON |
|---|---|
| `logicWithParent` | `'OR'` exported as a namespaced `questionnaire-constraint` (key `e3a8c2f1-6b4d-4e9a-87c5:group-or`); round-trip safe |

Additional round-trip fields (stored opaquely; not editable in the builder):

| Field | FHIR field | Notes |
|---|---|---|
| `_answerValueSet` | `item.answerValueSet` | URL preserved; expanded via `terminologyService` on load |
| `questContained[]` | `Questionnaire.contained[]` | Resources deep-copied on export; not otherwise processed |
| `_unknownExtensions[]` | `item.extension[]` | Unrecognised extension objects preserved verbatim; editable via Props modal |
| `questMeta._rawQuestExtensions[]` | `Questionnaire.extension[]` (non-variable) | All root-level extensions that are **not** handled by a dedicated field (variables, replaces, preferredTerminologyServer, signatureRequired, launchContext, builder-target-version) are preserved verbatim in `_rawQuestExtensions` and written back unchanged on export. This covers round-trip fidelity for `sdc-questionnaire-itemContext`, `sdc-questionnaire-assembleExpectation`, `sdc-questionnaire-contextExpression`, and any other root-level SDC/custom extension. No editing UI. |

### QR answer encoding

For `choice`/`open-choice` items the exported `QuestionnaireResponse.item.answer[].valueCoding` is enriched from `answerOption`:
- `system` and `display` copied from the matching `answerOption.valueCoding`
- `ordinalValue` extension (`http://hl7.org/fhir/StructureDefinition/ordinalValue`) added when present on `answerOption.extension` (primary) or `answerOption.valueCoding.extension` (fallback)

This allows scoring questionnaires (e.g. PHQ-9) to produce a fully scored QR with `ordinalValue` on every answer without any post-processing.

For `open-choice` items (R4: "a Coding drawn from a list of possible answers or a free-text entry in a string") the answer kind follows what the respondent did: an option picked from the list is exported as `valueCoding` (`system`, `code`, `display`), and text typed into the field is exported as `valueString` — even when it equals an option's label. The preview marks a picked value with ✓ and shows a soft hint when typed text matches an option. Importing a response keeps the kind (`valueCoding` → picked option, `valueString` → typed text). A default (`item.initial`) follows the same rule: `valueCoding` is a picked option, `valueString` is text.

Other answer encodings: a **checklist** (multi-select) is exported as one `answer` per selected code; a comma inside an option code is stored internally as U+001F so it is never split (`js/fhir/checklist-codec.js`). A **quantity** answer is exported as `valueQuantity {value, unit, system, code}` where `system` is UCUM for the built-in unit list (or the unit option's own system) and `code` is only written together with `system` (invariant qty-3). A non-coding `answerOption` keeps its own `value[x]` type. A cleared quantity or reference is omitted. A repeating group is exported as one QR item per instance, and a question with child items nests them under `answer.item`.

Observation extraction (**Save ▾ → Observations**, client-side) emits one `Observation` per answer of every flagged, coded question, and one per **instance** of a repeating group; see the [SDC Observation-based extraction](https://hl7.org/fhir/uv/sdc/extraction.html) rules. A flag on an individual `item.code` extracts (or, when `false`, leaves out) that code, and `sdc-questionnaire-observation-extract-category` (questionnaire or item level, nearest wins) sets `Observation.category`; component/hasMember relationships are not supported.

For `choice`/`open-choice` items whose options come from a **value set** (contained `#id` or external `answerValueSet`) there is no `answerOption`, so `system` and `display` are resolved when the QR is built (`js/fhir/coding-resolver.js`): first from the item's options (a contained ValueSet's `compose.include.system` + concepts, or the expansion cache of an external set), then from the codings of a previously loaded response (kept for sets that cannot be expanded). If neither knows the code, only the `code` is exported.

External value sets are expanded with `ValueSet/$expand` (`url`, `count`, and `filter` for live lookup); nested `contains` are flattened, abstract entries and entries without a code are skipped, and a result smaller than the server's `total` is reported as truncated (`js/fhir/expansion.js`). A contained ValueSet is read from its `expansion`, or from `compose` — listed concepts, nested contained value sets and `exclude`d concepts; includes by whole code system, by filter or by external value set cannot be expanded locally and are reported as a validation warning.

---

## QuestionnaireResponse

| QR field | Import | Export | Notes |
|---|---|---|---|
| `status` | ← preserved in `qrMeta.status` | → written; editable in QR Export modal | Default: `'in-progress'` |
| `subject` | ← `subject.reference` in `qrMeta.subject` | → `subject.reference` when non-empty | Optional; editable in QR Export modal |
| `author` | ← `author.reference` in `qrMeta.author` | → `author.reference` when non-empty | Optional; editable in QR Export modal |
| `authored` | not stored | → `new Date().toISOString()` | Always set to current time on export |
| `id` | ← `id` in `qrMeta.id` | → written when non-empty; editable in QR Export modal | Optional |
| `language` | ← `language` in `qrMeta.language` | → written when non-empty; editable in QR Export modal | BCP-47 code |
| `meta.versionId` | ← `meta.versionId` in `qrMeta.metaVersionId` | → written when non-empty; Generate UUID button available | Optional |
| `meta.source` | ← `meta.source` in `qrMeta.metaSource` | → written when non-empty; editable in QR Export modal | Optional URI |
| `meta.lastUpdated` | not stored | → `new Date().toISOString()` | Always set to current time on export |
| `meta.profile[]` | ← `meta.profile` in `qrMeta.metaProfile[]` | → written when non-empty array; editable list in QR Export modal | Optional canonical URLs |
| `meta.tag[]` | ← `meta.tag` in `qrMeta.metaTag[]` | → written when non-empty array | Round-trip preserved; no editing UI |
| `meta.security[]` | ← `meta.security` in `qrMeta.metaSecurity[]` | → written when non-empty array | Round-trip preserved; no editing UI |

`qrMeta` is reset to defaults when a new questionnaire is imported. When a QR is loaded via the Answers menu, `qrMeta` is updated from the loaded response and pre-populates the QR Export modal.

---

## Known deviations from the specification

A review against the published FHIR R4/R5 and SDC 4.0 packages (November 2026) found the following differences between this builder and the specification. They are tracked as issues; until they are fixed, treat the affected output as not fully interoperable.

| Area | Deviation | Tracking |
|---|---|---|
| Retired / unknown extensions | In the specification packages the SDC extension `sdc-questionnaire-preferredTerminologyServer` (use the generic `http://hl7.org/fhir/StructureDefinition/preferredTerminologyServer`) and the core extensions `questionnaire-constraint` (use `targetConstraint`), `regex`, `questionnaire-supportLink`, `questionnaire-referenceFilter` and `ordinalValue` (use `itemWeight`) are **retired**; `sdc-questionnaire-definitionExtractContext`, `sdc-questionnaire-itemContext` and the `sdc-observation` profile used by Observation export do not exist under those names (the retired SDC extraction context was replaced by `definitionExtract`; the population one is `itemPopulationContext`) | #232 |
| Responses & extraction | The client expression engine binds neither `%questionnaire` nor the launch-context variables (`%patient`, `%user`, …) — documented in the product docs; definition-based extraction does not support `extractAllocateId` / `definitionExtractValue`; Observation extraction does not support `observationExtractEntry` or the relationship semantics of the code-valued `observationExtract` flag; the StructureMap populate / extract engines are driven by the bundled `fhir-structuremap-js` | #234 |
| Versions & terminology | The terminology server is not chosen according to the FHIR version of the target; contained ValueSets are expanded from an existing `expansion`, listed concepts, nested contained value sets and `exclude`d concepts — includes by whole code system, by filter or by external value set are reported (validation warning), not expanded; an external `$expand` loads at most 500 entries (`count`) with no paging, and a larger set is reported as truncated | #235 |

### SDC extensions not supported (round-trip pass-through only where noted)

`observationLinkPeriod`, `definitionExtractValue`, `templateExtract`, `templateExtractBundle`, `templateExtractContext`, `templateExtractValue`, `extractAllocateId`, `observationExtractEntry`, `unitOpen`, `unitSupplementalSystem`, `minQuantity`, `maxQuantity`, `optionalDisplay`, `entryMode`, `keyboard`, `behave`, `render`, `modular`, `assembleContext`, `assembledFrom`, `assembleDefinitionRoot`, `adapt`, `search`, `targetConstraint`, and the SDC population/extraction profiles. Unknown extensions are preserved on import and export unchanged. `definitionExtract` is used as the marker of a group that becomes one resource, and its `fullUrl` and conditional-request parameters are carried into the bundle entry by **Save ▾ → Definition Extract** (the builder has no control to add the marker); `launchContext` is edited and exported but **not bound as variables by the client-side engine** (use an SDC server for population/extraction that depends on it).

## What a load and save keeps as written

- A known extension the builder cannot take on that item (wrong item type, an unsupported value shape, an expression given only by `reference`, an xpath-only constraint) is passed through like an unknown one.
- Parts the builder does not edit stay with what it does edit: constraint `requirements` / `location` / `xpath`, expression `name` / `description`, further `itemControl` codings, the unit coding, further `referenceResource` types, extensions on `_text`, `_prefix` and `_description`, a variable's `language` / `description`.
- Descriptions of an expression or a prefix are dropped once that expression or prefix is edited.
- `answerOption` on a non-choice item is kept until the answer type is changed.

## FHIR Version Support

| Version | Status |
|---|---|
| R4 | ✅ Fully supported |
| R4B | ✅ Supported — the Questionnaire schema is the same as R4 (R4B adds no new Questionnaire fields, so `answerConstraint` and `disabledDisplay` are **not** R4B fields); R5-only fields are downgraded to builder-private extensions on export |
| R5 | ✅ Fully supported — `disabledDisplay` and `answerConstraint` are R5 native fields; `choice`/`open-choice` exported as `coding`; on import `coding` becomes `choice`, or `open-choice` when `answerConstraint` is `optionsOrString`, whether or not the builder's version marker is present. The R5-only root metadata fields `versionAlgorithm[x]` and `copyrightLabel` are editable in Properties → Advanced and downgraded to their official `artifact-*` extensions on R4/R4B export. |
| STU3 | ✅ Import shim — automatically normalised to R4 on load via `js/fhir/stu3-shim.js`; see table below |

### STU3 → R4 Normalisation (`js/fhir/stu3-shim.js`)

Applied automatically in `importFHIR()` before the R4 parser runs. Detection: a `fhirVersion` or `meta.fhirVersion` value starting with `3.`/`1.` (neither is a standard element of a FHIR resource; both are honoured as a convenience for files that add them), or the presence of STU3-only fields anywhere in the item tree. Files that carry the builder's `builder-target-version` extension are never treated as STU3.

| STU3 field | R4 equivalent | Notes |
|---|---|---|
| `item.option[]` | `item.answerOption[]` | Field renamed; entry shape is identical |
| `item.options` (Reference) | `item.answerValueSet` | Reference URL extracted to canonical string |
| `enableWhen.hasAnswer: true` | `enableWhen.operator: 'exists', answerBoolean: true` | Visibility condition "has any answer" |
| `enableWhen.hasAnswer: false` | `enableWhen.operator: 'exists', answerBoolean: false` | Visibility condition "has no answer" |
| `enableWhen` with `answer[x]` but no `operator` | adds `operator: '='` | STU3 implicit equality |
| several `enableWhen` | `enableBehavior: 'any'` | STU3 joins conditions with "or" |
| `item.initial<Type>` (e.g. `initialInteger`, `initialCoding`) | `item.initial: [{ value<Type>: ... }]` | All 12 typed initial fields covered |

**Output:** always R4 — the STU3 shim is import-only. Exporting an imported STU3 questionnaire produces valid FHIR R4 JSON.

---

## Extension URL Aliasing

Some capabilities exist as both a **standard R4 extension** and a separate **SDC extension**, each with a different URL. The builder reads **both** variants on import; the SDC URL takes precedence when both are present in the same item.

| Capability | URLs read on import | Precedence |
|---|---|---|
| Hidden item | `http://hl7.org/fhir/StructureDefinition/questionnaire-hidden` (core, written) and `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-hidden` (older address, read only) | Both are read; the core address is written |
| Entry format hint | `http://hl7.org/fhir/StructureDefinition/entryFormat` (core, written) and `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-entryFormat` (older address, read only) | Both are read; the core address is written |

---

## Semantic Validation

The builder runs `validateTree()` (`js/fhir/validate.js`) automatically on import and when the **Validate** button is clicked. `validateTree(tree, values, questMeta)` accepts an optional `questMeta` object for root-level checks.

### FHIR R4 formal invariants

R4 `Questionnaire` invariants are handled by the local validator and/or suppressed on export, as shown below (✅ / ⚠️ = checked; ❌ = not checked; "—" = nothing to do). Not every invariant is enforced: que-4 is **not** checked by the validator (it cannot arise on export), and the rows below say exactly what is checked and what is suppressed:

| Invariant | Rule | Validator | Export |
|---|---|---|---|
| que-0 | `Questionnaire.name` must match `[A-Z][A-Za-z0-9_]{0,254}` | ⚠️ warning | — |
| que-1 | Group items must have nested items; display items cannot have nested items | ⚠️ warning for an empty group and for help text on a display item | ✅ an empty group is exported without an `item` list (never an empty array); help text on a display item is omitted |
| que-2 | All `linkId` values must be unique | ✅ error | Checked in `js/fhir/validators/local.js`; duplicate linkId surfaces as an error in the Validate modal |
| que-3 | `display` items cannot have `item.code[]` | ⚠️ warning | ✅ suppressed |
| que-4 | `answerOption[]` and `answerValueSet` are mutually exclusive | ❌ not checked (cannot occur on export) | ✅ `answerOption[]` path skips when VS set |
| que-5 | `answerValueSet` only valid on choice/open-choice/decimal/integer/date/dateTime/time/string/quantity | ✅ error | ✅ suppressed on disallowed types (the builder's `text` type is allowed through although FHIR que-5 does not list it) |
| que-6 | `display` items cannot have `required` or `repeats` | ⚠️ warning | ✅ suppressed |
| que-7 | `enableWhen.operator = 'exists'` must use `answerBoolean` | ✅ error | Evaluated in `js/eval.js`; validator warns in `js/fhir/validate.js` when `answerBoolean` is missing |
| que-8 | `display`/`group` items cannot have `initial[]` | ⚠️ (via que-11) | ✅ suppressed |
| que-9 | `display` items cannot have `readOnly` | ⚠️ warning | ✅ suppressed |
| que-10 | `maxLength` only valid for boolean/decimal/integer/string/text/url/open-choice | ⚠️ warning | ✅ suppressed on disallowed types |
| que-11 | `initial[]` must be absent when `answerOption[]` present | ⚠️ warning | ✅ suppressed |
| — | Item text | ⚠️ warning when an item (not a group) has no text; FHIR does not require text, so the message does not claim it does | ✅ missing text stays missing — the `linkId` is never used as text |
| — | `enableWhen` condition | ✅ error for a missing `question`, an unknown or missing `operator`, or a comparison without an `answer[x]` | — |
| que-12 | `enableBehavior` required when `enableWhen.count() > 1` | ✅ auto-handled | ✅ auto-written |
| que-13 | `repeats: false` → at most 1 initial value | ⚠️ warning | — |

### Cross-field semantic warnings

| Combination | Severity | Message |
|---|---|---|
| `required: true` + `hidden: true` | warning | Item can never receive an answer — required constraint can never be satisfied |
| `calculatedExpression` set + `readOnly` not `true` | warning | Computed value can be overwritten by the user — consider setting read-only |
| `answerExpression` set + `answerOption[]` also present | warning | Mutually exclusive in SDC — `answerOption[]` is ignored at runtime |
| `candidateExpression` set + `answerOption[]` also present | warning | Mutually exclusive in SDC — `answerOption[]` is ignored at runtime |
| `isSubject: true` on more than one item | error | A QuestionnaireResponse can have only one subject — lists all marked linkIds |
| `candidateExpression` with invalid FHIRPath syntax | error | Reported as `Candidate expression error: …` |
| `enableWhen[]` set + `enableWhenExpression` also set | warning | Both visibility controls are active — SDC does not allow both; the builder shows the item only when both hold (a non-FHIRPath expression is set aside) |
| `repeats: false` + `_initialValues` count > 1 | warning | Only the first initial value is used when repeats is not enabled |
| `sliderStep` is a decimal | warning | every version allows `valueInteger` only; step rounded on export |
| `sliderStep` on a non-integer item | warning | R4/R4B allow it only on `integer` items; omitted on export (R5 keeps it) |
| `displayCategory` where the version does not allow it | warning | R4: on a `display` item; R4B: on any item except `display`; omitted on export (R5 allows any item) |

All rules are tested in `tests/validate.test.js` (see the unit-test suite).

---

## SDC Operations

Server-side SDC operations that the builder integrates with, and the extensions that configure them.

### SDC server operations — supported

| Operation | How to use | Notes |
|---|---|---|
| `Questionnaire/$populate` | **Answers ▾ → ↧ Fill from FHIR Server…** (enabled when a questionnaire is loaded) → search for a Patient by name (live FHIR search against the FHIR Base Server) or type `Patient/{id}` → click **Fill from Server** | Sends `POST {SDC Server || FHIR Base}/Questionnaire/$populate` with `Parameters { questionnaire, subject }`. Merges returned `QuestionnaireResponse` answers into the current form via `importQRAnswers`. Accepts both direct QR result and Parameters-wrapped QR. Requires a server implementing the SDC IG (e.g. Matchbox). |
| Definition-based extraction | **Save ▾ → Definition Extract · FHIR JSON Bundle** (after filling answers) → review the extracted resources → **Download Bundle** | Client-side `definitionExtract(questJson, qr)` walks groups carrying the `sdc-questionnaire-definitionExtract` extension, maps each child `item.definition` answer to its FHIR resource element path, and produces a transaction `Bundle`. The element type and cardinality come from the R4 model: a coded answer becomes a `CodeableConcept` / `Coding` / `code` as the element requires, `value[x]` takes the answer's type, repeating elements are lists and single-valued ones are not (several answers to a single-valued element: the first is used, with a warning). A group with a definition is one element per response instance; answers nested under answers are extracted; repeating extract groups produce one resource per QR instance. The extension's parameters are honored: `definition` (profile → `meta.profile`, unless it is the base resource), `fullUrl`, `ifNoneMatch`, `ifModifiedSince`, `ifMatch`, `ifNoneExist` (FHIRPath, evaluated against the group's response item). No resource id is invented and `fullUrl` defaults to a fresh `urn:uuid`. `extractAllocateId` and `definitionExtractValue` are not supported. No server required. |
| StructureMap-based extraction | Properties → set **Target StructureMap** to a `#id` reference to a StructureMap added via the Contained Resources panel → fill answers → **Save ▾ → StructureMap Extract · FHIR JSON Bundle** → **Download Bundle** | Client-side `structureMapExtract(questJson, qr)` resolves the `sdc-questionnaire-targetStructureMap` canonical reference against `contained[]` and executes it via [`fhir-structuremap-js`](https://github.com/sergeymosyakov/fhir-structuremap-js) (a real FML/StructureMap engine, vendored in `lib/`), producing a transaction `Bundle`. Only `#id` contained references are resolvable — no server to fetch an external canonical URL. |
| StructureMap-based population | Properties → set **Source StructureMap** to a `#id` reference to a StructureMap added via the Contained Resources panel → **Answers ▾ → Fill via StructureMap…** → search for a patient → **Run StructureMap** | Client-side `structureMapPopulate(questJson, sourceResource)` resolves the `sdc-questionnaire-sourceStructureMap` canonical reference against `contained[]` and executes it via `fhir-structuremap-js` against a resource fetched from the FHIR Base Server (`getResourceByReference`), producing a `QuestionnaireResponse` merged into the current form via `importQRAnswers`. Only `#id` contained references are resolvable — no server-side `$populate` support required, but a configured FHIR Base Server (+ login) is needed to fetch the source resource. |

### SDC extensions — population and extraction

Extensions that configure how the server-side engine populates or extracts fields.

| Extension | Builder support | Notes |
|---|---|---|
| `sdc-questionnaire-launchContext` | ✅ Full | Editing UI in **Properties → Launch Context** + import/export. Execution requires SDC server. |
| `sdc-questionnaire-definitionExtract` | 🔧 Partial | Client-side extraction via **Save ▾ → Definition Extract** (its `definition`, `fullUrl` and `if*` parameters are used; `extractAllocateId` / `definitionExtractValue` are not); an item carrying `definitionExtractContext` (a name that does not exist in SDC 4.0) or the retired `itemExtractionContext` is accepted as the same marker (only its presence is used, never its value); StructureMap extraction is separate, see `targetStructureMap` |
| `sdc-questionnaire-itemContext` | 🔄 Round-trip only | Not evaluated client-side |
| `sdc-questionnaire-sourceQueries` / `contextExpression` | 🔄 Round-trip only | Server-side batch queries |
| `sdc-questionnaire-width` | 🔄 Round-trip only | Table column width; table layout not implemented |
| `sdc-questionnaire-lookupQuestionnaire` | 🔄 Round-trip only | Server-side reference lookup |

---

## FHIR Coverage

A complete status listing of every FHIR R4 Questionnaire field, extension, and SDC feature relative to this builder.

**Legend:**
- ✅ **Full** — editable in the builder, imported, exported, and (where applicable) executed client-side.
- 🔧 **Partial** — some functionality works; specific gaps noted.
- 🔄 **Round-trip** — preserved on import and written back on export unchanged. No editing UI and no client-side execution.
- ❌ **Not supported** — not parsed; data may be lost on import/export cycle.

---

### Questionnaire root fields

| Field | Status | Notes |
|---|---|---|
| `id` | ✅ | Editable in Properties |
| `url` | ✅ | |
| `version` | ✅ | |
| `name` | ✅ | |
| `title` | ✅ | |
| `status` | ✅ | |
| `experimental` | ✅ | |
| `date` | ✅ | |
| `publisher` | ✅ | |
| `description` | ✅ | |
| `purpose` | ✅ | |
| `copyright` | ✅ | |
| `approvalDate` | ✅ | |
| `lastReviewDate` | ✅ | |
| `effectivePeriod` | ✅ | |
| `subjectType[]` | ✅ | Chip UI in Properties |
| `language` | ✅ | |
| `identifier[]` | ✅ | Editable in Properties |
| `code[]` | ✅ | Editable in Properties |
| `contact[]` | ✅ | Editable in Properties |
| `jurisdiction[]` | 🔧 | First `coding` per entry editable; extra codings and `text` field lost on save |
| `useContext[]` | 🔄 | Preserved; no editing UI (structure too variable) |
| `derivedFrom[]` | ✅ | Editable in Properties |
| `meta.*` | ✅ | versionId, source, lastUpdated (always refreshed), profile[], tag[], security[] — all editable in Properties |
| `text` (Narrative) | 🔧 | Read-only display in Properties; auto-generated on export; not user-editable |
| `contained[]` | 🔧 | Deep-copied on export; editable in the Contained panel (add/edit/remove via the contained-resource modal) |
| `implicitRules` | ✅ | Editable in Properties → Resource Meta |
| `modifierExtension[]` | 🔄 | Preserved in `questMeta._rawModifierExtension`; written back on export. Validator emits a warning when present — the builder does not interpret modifier semantics. |
| `item.modifierExtension[]` | 🔄 | Preserved verbatim in `node._modifierExtensions` (questions and groups) and written back on export; the validator warns per item. Not kept on a help display item folded into its parent. |
| Unknown root `extension[]` | 🔄 | Preserved in `_rawQuestExtensions`; written back unchanged |

---

### Item core fields

| Field | Status | Notes |
|---|---|---|
| `linkId` | ✅ | Editable inline; validated unique |
| `text` | ✅ | Inline title editor |
| `type` | ✅ | All 16 R4 item types + builder aliases (radio, checklist, select, checkbox, …) |
| `required` | ✅ | |
| `repeats` | ✅ | |
| `readOnly` | ✅ | On a group it locks every question beneath it (R5 wording, applied to all versions); on a question only that question |
| `maxLength` | 🔄 | Round-trip only; enforced in preview, no builder UI |
| `prefix` | ✅ | Editable inline |
| `definition` (URL) | 🔧 | Preserved and editable as a URL; not resolved against StructureDefinition (requires server) |
| `code[]` | ✅ | Editable via Props button |
| `enableWhen[]` | ✅ | Full editor; AND/OR behavior |
| `enableBehavior` | ✅ | `all` / `any`; auto-written when required (que-12) |
| `answerValueSet` | ✅ | Expanded on load via terminology server; round-trip |
| `answerOption[]` | ✅ | valueCoding, valueString, valueInteger, valueDate, valueTime, valueReference; + initialSelected; + ordinalValue, optionPrefix, optionExclusive, itemWeight, answerMedia extensions |
| `initial[]` | ✅ | All supported value types; multi-value for repeating items |
| `item[]` (nested) | ✅ | Unlimited depth |
| `disabledDisplay` | 🔧 | R5 native; on R4/R4B export downgraded to builder-private extension for lossless round-trip |
| `answerConstraint` | 🔧 | R5 native; on R4/R4B export downgraded to builder-private extension |
| `enableWhen.answerQuantity` | ✅ | Quantity-type enableWhen conditions: numeric comparison on the value for all operators; `=`/`≠` also match the unit (UCUM code) when set. Edited in the Show When panel (value + unit) for quantity questions. |

---

### R4 standard extensions (item-level)

| Extension | Status | Notes |
|---|---|---|
| `questionnaire-itemControl` | ✅ | FHIR codes: radio-button, check-box, drop-down, autocomplete, lookup, text-box, spinner, slider, flyover, **help** (Help-Button — text hidden until a click reveals it; when nested under a question/group, imported as a plain `_helpText` property — editable via the Props modal — rather than a manipulable child node (only a plain help item — `linkId`, `text`, the help control and nothing else — is folded, keeping its own `linkId`; one carrying `modifierExtension`, `enableWhen` or other content stays a real child so nothing is lost); a genuinely standalone/unattached display item keeps its own itemControl setting), **atable** (radio/checklist rendered as a table — options as columns, one row); group codes: header, footer, **gtable**. **`text-area`** is a widely-used **de-facto** code (not defined in the FHIR item-control code system; the extension's *Extensible* binding permits it). Other FHIR codes (list, table, htable, inline, prompt, unit, lower, upper) are preserved in `_itemControl` on round-trip but not specially rendered. |
| `rendering-style` | ✅ | Inline CSS on `item._text` |
| `rendering-xhtml` | ✅ | Raw XHTML, sanitized via DOMPurify |
| `rendering-markdown` | ✅ | Parsed by marked.js + DOMPurify |
| `ordinalValue` | ✅ | Per-option numeric score |
| `itemWeight` | ✅ | Per-option weight; FHIRPath `weight()` reads it (and `ordinalValue`) through `%questionnaire` |
| `questionnaire-optionPrefix` | ✅ | Per-option display prefix |
| `questionnaire-optionExclusive` | ✅ | "None of the above" exclusive option |
| `questionnaire-unit` | ✅ | Quantity default unit (UCUM) |
| `questionnaire-unitValueSet` | ✅ | Canonical URL for selectable UCUM units |
| `questionnaire-unitOption` | ✅ | 0..* explicit selectable units |
| `questionnaire-referenceResource` | ✅ | Locks `reference` type to one resource type |
| `questionnaire-referenceFilter` | ✅ | FHIRPath filter for valid reference targets |
| `questionnaire-referenceProfile` | ✅ | Canonical profile URLs for reference items |
| `questionnaire-minOccurs` | ✅ | Min repeat rows |
| `questionnaire-maxOccurs` | ✅ | Max repeat rows; enforced in preview |
| `minValue` | ✅ | Numeric min; enforced in preview |
| `maxValue` | ✅ | Numeric max; enforced in preview |
| `minValue` / `maxValue` on `date` / `dateTime` / `time` items | ✅ | Kept with the exact `valueDate` / `valueDateTime` / `valueTime` type (`_minValueRaw` / `_maxValueRaw`); enforced in preview; not editable in the builder |
| `maxDecimalPlaces` | ✅ | Max decimal digits |
| `minLength` | 🔄 | Min character count; round-trip only, enforced in preview, no builder UI (core `StructureDefinition/minLength` ext) |
| `maxSize` | ✅ | Max file size in MB (attachment) |
| `mimeType` | ✅ | Allowed MIME types (attachment) |
| `regex` | ✅ | Regex validation pattern |
| `questionnaire-sliderStepValue` | ✅ | Step value; renders integer/decimal as slider |
| `questionnaire-choiceOrientation` | ✅ | vertical / horizontal layout for radio groups |
| `questionnaire-displayCategory` | ✅ | instructions / security / help; per version: R4 not on display items, R4B only on display items, R5 any item |
| `questionnaire-supportLink` | ✅ | 🔗 help URIs per item/group |
| `questionnaire-signatureRequired` | ✅ | 0..* signature type codings |
| `questionnaire-constraint` | ✅ | FHIRPath validation rules; enforced in preview |
| `questionnaire-usageMode` | ✅ | capture / display / display-non-empty / … |
| `questionnaire-hidden` | ✅ | Core extension; the older `sdc-questionnaire-hidden` address is also read on import |
| `entryFormat` | ✅ | Core extension; the older `sdc-questionnaire-entryFormat` address is also read on import |
| `designNote` | ✅ | Author-internal note (not shown to patients) |
| `questionnaire-baseType` | ✅ | Base FHIR type (editable via Props) |
| `questionnaire-fhirType` | ✅ | Specific FHIR type (editable via Props) |
| `questionnaire-itemControl: gtable` | ✅ | Group table layout — children become columns, repeat instances become rows. Non-repeating groups render a single data row. Nested groups inside cells render using their own `_itemControl` (stacked default or nested gtable). GTABLE badge shown in builder. Sample: `sampledata/gtable-demo.fhir.json`. |
| `questionnaire-itemControl: atable` | ✅ | Answer table — **one row for a single choice question**, its permitted answers become columns (one radio/checkbox per column). Applies to `radio`/`checklist` items (toggle in Answer Type modal); on import, non-repeating choice → radio, repeating → checklist. Sample: `sampledata/item-control-demo.fhir.json`. |

> Note: `title` is **not** a valid `questionnaire-item-control` code in FHIR R4 — the code system defines group controls (`list`, `table`, `htable`, `gtable`, `atable`, `header`, `footer`), text/display controls (`inline`, `prompt`, `unit`, `lower`, `upper`, `flyover`, `help`), and question controls only.

---

### SDC extensions (item-level)

| Extension | Status | Notes |
|---|---|---|
| `variable` (core) | ✅ | Questionnaire-level (older `sdc-questionnaire-variable` also read and rewritten to the core address); editable in Variables panel. Item-level variables (either address) are passed through unchanged, not editable and not migrated |
| `sdc-questionnaire-calculatedExpression` | ✅ | FHIRPath; evaluated in topological order |
| `sdc-questionnaire-initialExpression` | ✅ | FHIRPath, or `language: text/cql-identifier` resolved via the questionnaire's `cqf-library` (see "CQL execution" below); evaluated on load and Re-init |
| `sdc-questionnaire-enableWhenExpression` | ✅ | FHIRPath visibility condition |
| `sdc-questionnaire-answerExpression` | ✅ | Dynamic answer options |
| `sdc-questionnaire-candidateExpression` | ✅ | Candidate/suggested answers |
| `questionnaire-hidden` (core) | ✅ | Permanently hidden from patients |
| `entryFormat` (core) | ✅ | Placeholder hint text |
| `sdc-questionnaire-collapsible` | ✅ | default-closed / default-open groups |
| `sdc-questionnaire-openLabel` | ✅ | Custom open-choice placeholder label |
| `sdc-questionnaire-isSubject` | ✅ | Marks QR subject item |
| `sdc-questionnaire-columnCount` | ✅ | Multi-column choice layout (`valuePositiveInt`) |
| `sdc-questionnaire-choiceColumn` | ✅ | Multi-column dropdown definition |
| `sdc-questionnaire-itemMedia` | ✅ | Image/audio/video inline before the control |
| `sdc-questionnaire-itemAnswerMedia` | ✅ | Media attached to individual answer options (round-trip; rendered in preview); the older name `sdc-questionnaire-answerMedia` is also read |
| `sdc-questionnaire-shortText` | ✅ | Abbreviated label for summary views |
| `preferredTerminologyServer` (core) | ✅ | Per-item terminology server override (the retired SDC address is also read) |
| `sdc-questionnaire-observationExtract` | ✅ | Observation-based extraction flag; extraction runs client-side |
| `sdc-questionnaire-itemContext` | 🔄 | FHIRPath context for server-side population; round-tripped |
| `sdc-questionnaire-itemPopulationContext` | 🔄 | Server-side population context expression; round-tripped |
| `sdc-questionnaire-itemExtractionContext` | 🔄 | Retired in SDC; round-tripped, and accepted as a Definition Extract marker (presence only) |
| `sdc-questionnaire-subQuestionnaire` | 🔄 | Inline sub-questionnaire reference; round-tripped; not resolved (requires server assembly) |

---

### SDC extensions (questionnaire root-level)

| Extension | Status | Notes |
|---|---|---|
| `variable` (core) | ✅ | Editable in Variables panel (Questionnaire level) |
| `sdc-questionnaire-launchContext` | ✅ | Full editing UI in Properties → Launch Context |
| `preferredTerminologyServer` (core) | ✅ | Editable in Properties → Terminology Server |
| `sdc-questionnaire-definitionExtract` | 🔧 | Client-side extraction via Save ▾ → Definition Extract; the retired `itemExtractionContext` is accepted as a marker only; StructureMap extraction is separate (see `targetStructureMap`) |
| `sdc-questionnaire-definitionExtractContext` | ✅ | Treated like `definitionExtract`: marks the group as an extraction context for Save ▾ → Definition Extract |
| `sdc-questionnaire-assembleExpectation` | 🔄 | Assembly flag; round-tripped via `_rawQuestExtensions` |
| `sdc-questionnaire-endpoint` | 🔄 | QR submission endpoint; round-tripped |
| `sdc-questionnaire-performerType` | 🔄 | Performer type restriction; round-tripped |
| `sdc-questionnaire-sourceQueries` / `contextExpression` | 🔄 | Server-side batch queries; round-tripped |
| `sdc-questionnaire-targetStructureMap` | ✅ | QR→resource StructureMap; executed client-side via **Save ▾ → StructureMap Extract** (fhir-structuremap-js), resolving a `#id` contained StructureMap |
| `sdc-questionnaire-sourceStructureMap` | ✅ | Resource→QR StructureMap; executed client-side via **Answers ▾ → Fill via StructureMap** (fhir-structuremap-js), resolving a `#id` contained StructureMap against a resource fetched from the FHIR Base Server |
| `sdc-questionnaire-lookupQuestionnaire` | 🔄 | Server-side lookup reference; round-tripped |
| `sdc-questionnaire-width` | 🔄 | Table column width hint; round-tripped; table layout not implemented |
| `cqf-library` (core FHIR, not SDC-namespaced) | ✅ | Resolves a `#id` contained `Library` and executes its embedded ELM to answer `text/cql-identifier` initialExpression fields — see "CQL execution" below |

---

### CQL execution

SDC's `initialExpression` supports `language: text/cql-identifier` — the `expression` string names a `define` in a CQL `Library`, referenced via the questionnaire-root `cqf-library` extension (a core FHIR extension, not SDC-specific). Unlike StructureMap execution, no new engine library was written: a mature JS ELM interpreter already exists and is actively maintained by the CQL Framework/MITRE team — [`cql-execution`](https://github.com/cqframework/cql-execution) + [`cql-exec-fhir`](https://github.com/cqframework/cql-exec-fhir) (vendored at `lib/cql-execution.esm.js` / `lib/cql-exec-fhir.esm.js`, `npm run vendor:cql` / `vendor:cql-fhir`).

- `js/fhir/cql-engine.js` — `runCqlLibrary(elmJson, patient)` lazy-loads the two vendored modules (dynamic `import()` — `cql-exec-fhir` bundles all 4 FHIR model-info versions, ~3MB, only fetched when a questionnaire actually references a `cqf-library`) and executes an ELM library against a FHIR `Bundle` built from `patient`.
- `js/fhir/sdc-cql-eval.js` — `resolveCqlInitialValues(questJson, tree, envVars)` resolves the `cqf-library` canonical reference against `contained[]`, extracts the `Library`'s embedded precompiled ELM (`content[]` entry with `contentType: application/elm+json`, base64-decoded), synthesizes a minimal `Patient` from the active Patient-preset `%age` variable (this app has no other "current Patient resource" concept), and maps each CQL `define` result back onto the node whose `_initialExpr` names it. Called from `reinitForm()` before the existing (synchronous) `evalInitialExprNodes` pass — CQL results are pre-resolved once per Re-init, never on every keystroke.
- Scoped to `initialExpression` only (not `calculatedExpression`) — matches real-world usage (a CQL-computed clinical fact is meant to populate once, like `initialExpression`'s own semantics, not recompute on every render) and keeps the frequently-invoked calc pass fully synchronous.

**Supported (v1, self-contained):** a `#id` contained `Library` resource with `application/elm+json` content — fully offline, deterministic, no network call. See `sampledata/cql-execution-demo.fhir.json`.

**Not supported (honest gap, tracked in [issue #70](https://github.com/sergeymosyakov/fhir-questionnaire-builder/issues/70)):** resolving an **external absolute canonical** `Library` URL from a live FHIR server (e.g. the real WHO SMART Guidelines EmCare/IMCI `Library` referenced by `sampledata/who-emcare-treatment.fhir.json`) — needs canonical+version fetch and CORS, and CQL→ELM compilation itself is Java-only industry-wide (no browser path), so an external Library must already carry precompiled ELM. Also not supported: terminology/VSAC-backed CQL (`cql-exec-vsac`) for `define`s that do real ValueSet membership checks. Not authorable via the builder UI — the Expression modal always writes plain FHIRPath and resets the language marker on any manual edit; a CQL-driven field can only arrive via import.

---

### R5 fields (with R4 downgrade)

| Field | Status | Notes |
|---|---|---|
| `item.disabledDisplay` | 🔧 | R5 native; downgraded to builder-private extension on R4/R4B export; lossless round-trip |
| `item.answerConstraint` | 🔧 | R5 native; downgraded to builder-private extension on R4/R4B export; lossless round-trip |
| `versionAlgorithm[x]` | ✅ | R5 native field (string or Coding). Editable in Properties → Advanced (standard Version Algorithm code set, or a custom FHIRPath string). Native on R5 export; on R4/R4B export written as the official `artifact-versionAlgorithm` extension. Read from either form on import. Lossless round-trip on all versions. |
| `copyrightLabel` | ✅ | R5 native field. Editable in Properties → Advanced (Copyright Label). Native on R5 export; on R4/R4B export written as the official `artifact-copyrightLabel` extension. Read from either form on import. Lossless round-trip on all versions. |

---

### STU3 import

| Feature | Status | Notes |
|---|---|---|
| STU3 → R4 normalisation | ✅ | `item.option[]` → `answerOption[]`, `item.options` → `answerValueSet`, `hasAnswer` → `exists`, typed `initial<T>` → `initial[{value<T>}]` |
| STU3 export | ❌ | Export always produces R4/R4B/R5; no STU3 output |



---

## HAPI FHIR R4 Validator — Known Gaps & Limitations

Based on running all `sampledata/*.fhir.json` files against `https://hapi.fhir.org/baseR4/Questionnaire/$validate` (June 2026).

### R5-only features — downgraded to builder-private extensions on R4/R4B export

These fields are **native in R5 only**. On R4/R4B export the builder moves them into builder-private extensions (the official HL7 cross-version extension URLs are rejected by public HAPI) so the document stays schema-valid and round-trips losslessly on re-import. A validator may emit an informational "unknown extension" warning.

| Feature | Native property | Downgrade extension (R4/R4B) | Available natively in |
|---|---|---|---|
| `disabledDisplay` | `Questionnaire.item.disabledDisplay` | `.../StructureDefinition/item-disabledDisplay` | R5 |
| `answerConstraint` | `Questionnaire.item.answerConstraint` | `.../StructureDefinition/item-answerConstraint` | R5 |
| SDC extensions (`calculatedExpression`, `enableWhenExpression`, `collapsible`, `openLabel`, etc.) | Various `http://hl7.org/fhir/uv/sdc/...` URLs | SDC IG (any FHIR version) | HAPI R4 server doesn't load SDC IG definitions; validator flags them as unknown |
| SDC profile reference (`meta.profile`) | `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire` | SDC IG | HAPI R4 server does not host SDC profiles; flagged as unresolvable |

### Unavoidable HAPI R4 validator limitations

These warnings appear for well-formed, spec-compliant resources and cannot be avoided:

| Warning | Root cause | Disposition |
|---|---|---|
| `"A code with no system has no defined meaning"` | Previously, simple option lists stored `code`+`display` without `system`; now `system` is optional per-option via the Answer Type modal System column and `_optionSystems` map | Fixed for options with system set; accept for options intentionally without system (`system` is optional in FHIR `Coding`) |
| `"codeSystem 'http://loinc.org' version 'null' is not supported"` | HAPI public sandbox does not load LOINC (licensing); `code.system = LOINC` cannot be validated | Accept — well-formed FHIR; LOINC validation requires a licensed terminology server |
| `"Unable to resolve resource with reference 'Practitioner/...' "` | Demo data uses relative references to non-existent resources on public HAPI | Accept — demo-only; valid FHIR structure |
| SNOMED CT `not-present` / coded values | HAPI public sandbox does not load SNOMED | Accept — well-formed FHIR |

### SDC server operations — supported

See **[SDC Operations](#sdc-operations)** section above.

## CDISC ODM ⇄ FHIR Questionnaire

Converter: `js/fhir/converters/odm/` (import: Questionnaires ▾ → From file… → CDISC ODM; export: Save ▾ → Questionnaire as… → CDISC ODM).

| ODM | FHIR | Notes |
|---|---|---|
| `FormDef` (one) | the questionnaire; its name is the `title` and is kept in `fhir-qb.app/odm/form` | several forms: one top-level group each (`fhir-qb.app/odm/formdef`) |
| `ItemGroupDef` | `item` of type `group`; `Repeating="Yes"` → `repeats` | `ItemGroupRef` order, its `Mandatory="Yes"` → `required`; the description is the text, the name is kept |
| `ItemDef` / `ItemRef` | `item`; `Mandatory="Yes"` → `required` | `Question` text is the label; OID is the `linkId` |
| `DataType` | `text`/`string` → `string` (`text` when `Length` > 255), `integer`, `float`/`double` → `decimal`, `date`, `time`, `datetime` → `dateTime`, `boolean`, `URI` → `url` | partial dates, intervals, binary → `string` with a report |
| `Length` / `SignificantDigits` | `maxLength` / `maxDecimalPlaces` | kept to write back |
| `CodeListRef` / `CodeList` | `choice` with `answerOption.valueCoding` (`CodedValue` → code, `Decode` → display) | an `ExternalCodeList` with an `href` → `answerValueSet` (the attributes kept in `fhir-qb.app/odm/codelist`, written back while the value set is unchanged); one with a dictionary name only → plain `string` |
| `CodeListItem` / `EnumeratedItem` `Rank` | `ordinalValue` of `answerOption.valueCoding` | the score of an option; `itemWeight` is written there too |
| `CodeListItem` / `EnumeratedItem` `Alias` (`Context` = a code-system address, `Name` = the coded value) | `answerOption.valueCoding.system` | other aliases are kept in `fhir-qb.app/odm/codelist` and written back |
| `MeasurementUnitRef` / `MeasurementUnit` | one on a number: `questionnaire-unit`; several, or `Alias Context="fhir.type" Name="quantity"`: type `quantity` with `questionnaire-unitOption` | the code is the unit's `Alias` with a code-system address, else `Alias Context="fhir.unitCode"` `{system, code}`, else its symbol |
| `ItemDef` `Alias Context="fhir.type"` (`quantity`, `reference`, `attachment`), `fhir.referenceResource` | the type of the item, `questionnaire-referenceResource` | only while the `DataType` is still the one written for it |
| `boolean` items with `Alias Context="fhir.optionOf"` `{question, code, was, calc}`; the question itself is an `ItemDef` in no group whose `Alias Context="fhir.options"` lists `[code, OID]` | one `choice` with `repeats` | `was` marks the texts and `calc` the formula as they were written, so an edit is told from them; a `calculatedExpression` is kept in `fhir.calculatedExpression`, with a `MethodDef` per option; options with one code twice are a repeating group instead; required, `questionnaire-minOccurs` and `-maxOccurs` are range checks of the first item; labels are "Question: Option"; items that do not fit together any more stay questions |
| `text` item with `Alias Context="fhir.otherOf"` `{question, code, was}`, collected once the option `code` is chosen | `open-choice` (its label: `sdc-questionnaire-openLabel`) | the option is not one of the FHIR question |
| `ItemGroupDef Repeating="Yes"` with one item and `Alias Context="fhir.repeats"` `{in, after}` (`{}`: the group holds nothing else) | an item with `repeats` at its place in the group `in` | inside a repeating group the item has the alias itself, and other programs take one answer |
| `RangeCheck` | `questionnaire-constraint` (key `odm-rc-<n>-<id>`, severity `error` for Hard, `warning` for Soft, `human` = ErrorMessage, its other languages as translations); the originals in `fhir-qb.app/odm/rangechecks` | an empty answer passes; export writes the check back while the rule is unchanged, and a changed or new rule as a formula (next row); `minValue`/`maxValue` set in the builder export as Hard `GE`/`LE` |
| `RangeCheck` with a `FormalExpression` (true for a valid answer) | `questionnaire-constraint`; a Hard one without a message that only tests the length or the form of the text → `minLength` / `regex` | written without `Comparator`, as the standard asks: XPath, with the marked FHIRPath beside it as for calculations; a pattern as `matches()` with `Context="XPath 2.0"`; what XPath cannot say in FHIRPath only |
| `TranslatedText xml:lang` | `_text` / `answerOption._valueCoding._display` translation extensions | other languages than the first |
| `Alias`, extra attributes, study/event data | `fhir-qb.app/odm/*` extensions | written back |
| `ItemRef MethodOID` → `MethodDef` (XPath `FormalExpression`) | `questionnaire-calculatedExpression` + `readOnly: true`; the definition in `fhir-qb.app/odm/method` | the formula names items by OID; translated with the XLSForm expression translator; another `Context`, an unknown name or a result that is not the item's type is kept, reported and written back as it was; export writes the `MethodDef` back while the calculation is unchanged; a calculation made or changed in the builder is written as a `MethodDef` with two `FormalExpression`s: XPath, and the FHIRPath itself (the `linkId` of each question it reads replaced by its OID) starting with `/* as the XPath <hash> */`. On import the FHIRPath is used while the hash is that of the XPath, else the XPath; without a mark the XPath is used, or the FHIRPath when the XPath cannot be translated. One language alone is written when the other cannot say it, or the FHIRPath would not run on the exported types |
| `ConditionDef` with the formula `true()`, or `true() or (…)` beside a show condition | `questionnaire-hidden` | a hidden question or group without a calculation or starting value; one with it is written as `Alias Context="fhir.hidden"`, and the other questions of such a group get the condition |
| `MethodDef` whose formula is one value | `readOnly: true` + `initial` (`answerOption.initialSelected` for a choice) | the value must fit the type of the item; written back as it came while unchanged; a read-only item with an `initialExpression` is a `MethodDef` with that formula, and its alias `fhir.calculatedInitialExpression` tells it from a calculation; a hidden item with a starting value or expression is written the same way |
| `ItemDef` `Alias` `fhir.initial`, `fhir.initialExpression`; `ItemDef` and `ItemGroupDef` `Alias` `fhir.readOnly`, `fhir.readOnlyExpression`, `fhir.hidden` | `initial` / `initialSelected`, `sdc-questionnaire-initialExpression`, `readOnly`, `_readOnly` with `cqf-expression`, `questionnaire-hidden` | what ODM has no place for; JSON values; one that does not fit the item is reported and left out |
| `ItemRef` / `ItemGroupRef` `CollectionExceptionConditionOID` → `ConditionDef` | `sdc-questionnaire-enableWhenExpression` `((condition) ~ true).not()`; the definition in `fhir-qb.app/odm/condition` | the item is collected unless the condition holds (an empty condition does not exclude); export writes the stored condition back while unchanged, joins an `enableWhen` set in the builder (`(stored) or not(when)`), or writes `not(when)` for one made there; an `enableWhenExpression` and rules that compare dates are written in XPath with the FHIRPath (`((expr) ~ true).not()`) beside it, as calculations are; an order of times or date-times is written in FHIRPath only |
| `Protocol/Alias Context="fhir.extension"` | `variable` extensions of the questionnaire | the XPath of a formula has the definition written out in place |
| `ItemDef` with `Alias Context="fhir.variable"` (`Name` = the variable) in the item group "Variables" | a variable the form reads but does not define (`%name`) | no question here: the formulas that read the item read `%name` |
| several `MetaDataVersion` | one questionnaire | the user picks the version on import; the others are not imported or exported |
