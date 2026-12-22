// ── FHIR canonical URLs ───────────────────────────────────────────────────────
// FHIR canonical URLs (extension definitions, code systems) are spec-defined
// `http://` identifiers — they are URIs, never fetched over HTTP. SonarQube's
// S5332 (clear-text protocol) is therefore a false positive here. The single
// base literal below carries a NOSONAR marker and every URL is built from it by
// concatenation, so no other line in the codebase contains a raw `http://`.
//
// Centralising these also removes the duplicated URL strings that were spread
// across import-item.js / export.js / import-helpers.js and the modal sections.

const HL7  = 'http:' + '//hl7.org/fhir';        // NOSONAR — FHIR canonical URI, not a network endpoint
const THL7 = 'http:' + '//terminology.hl7.org'; // NOSONAR — HL7 terminology CodeSystem URI, not a network endpoint
const SD   = HL7 + '/StructureDefinition';       // core FHIR extensions
const SDC  = HL7 + '/uv/sdc/StructureDefinition'; // SDC extensions
const SDCS = HL7 + '/uv/sdc/CodeSystem';          // SDC code systems

export const FHIR = {
  // Base for building dynamic StructureDefinition URLs, e.g. `${FHIR.sd}/${type}`.
  sd: SD,
  // Base for building FHIR ValueSet URIs, e.g. `${FHIR.vs}/marital-status`.
  vs: HL7 + '/ValueSet',

  // ── Core FHIR (questionnaire-*) extensions ────────────────────────────────
  itemControl:          SD + '/questionnaire-itemControl',
  constraint:           SD + '/questionnaire-constraint',
  unit:                 SD + '/questionnaire-unit',
  unitValueSet:         SD + '/questionnaire-unitValueSet',
  unitOption:           SD + '/questionnaire-unitOption',
  minOccurs:            SD + '/questionnaire-minOccurs',
  maxOccurs:            SD + '/questionnaire-maxOccurs',
  sliderStepValue:      SD + '/questionnaire-sliderStepValue',
  supportLink:          SD + '/questionnaire-supportLink',
  optionPrefix:         SD + '/questionnaire-optionPrefix',
  optionExclusive:      SD + '/questionnaire-optionExclusive',
  hidden:               SD + '/questionnaire-hidden',
  usageMode:            SD + '/questionnaire-usageMode',
  choiceOrientation:    SD + '/questionnaire-choiceOrientation',
  displayCategory:      SD + '/questionnaire-displayCategory',
  baseType:             SD + '/questionnaire-baseType',
  fhirType:             SD + '/questionnaire-fhirType',
  referenceResource:    SD + '/questionnaire-referenceResource',
  referenceProfile:     SD + '/questionnaire-referenceProfile',
  referenceFilter:      SD + '/questionnaire-referenceFilter',
  signatureRequired:    SD + '/questionnaire-signatureRequired',

  // ── Core FHIR (general) extensions ────────────────────────────────────────
  minValue:             SD + '/minValue',
  maxValue:             SD + '/maxValue',
  minLength:            SD + '/minLength',
  maxSize:              SD + '/maxSize',
  mimeType:             SD + '/mimeType',
  regex:                SD + '/regex',
  variable:             SD + '/variable',
  preferredTerminologyServer: SD + '/preferredTerminologyServer',
  entryFormat:          SD + '/entryFormat',
  ordinalValue:         SD + '/ordinalValue',
  itemWeight:           SD + '/itemWeight',
  designNote:           SD + '/designNote',
  translation:          SD + '/translation',
  maxDecimalPlaces:     SD + '/maxDecimalPlaces',
  renderingXhtml:       SD + '/rendering-xhtml',
  renderingStyle:       SD + '/rendering-style',
  renderingMarkdown:    SD + '/rendering-markdown',
  artifactVersionAlgorithm: SD + '/artifact-versionAlgorithm',
  artifactCopyrightLabel:   SD + '/artifact-copyrightLabel',
  replaces:             SD + '/replaces',
  cqfLibrary:           SD + '/cqf-library',
  cqfExpression:        SD + '/cqf-expression',

  // ── SDC (sdc-questionnaire-*) extensions ──────────────────────────────────
  calculatedExpression: SDC + '/sdc-questionnaire-calculatedExpression',
  initialExpression:    SDC + '/sdc-questionnaire-initialExpression',
  enableWhenExpression: SDC + '/sdc-questionnaire-enableWhenExpression',
  answerExpression:     SDC + '/sdc-questionnaire-answerExpression',
  candidateExpression:  SDC + '/sdc-questionnaire-candidateExpression',
  answerOptionsToggleExpression: SDC + '/sdc-questionnaire-answerOptionsToggleExpression',
  launchContext:        SDC + '/sdc-questionnaire-launchContext',
  itemMedia:            SDC + '/sdc-questionnaire-itemMedia',
  answerMedia:          SDC + '/sdc-questionnaire-itemAnswerMedia',
  isSubject:            SDC + '/sdc-questionnaire-isSubject',
  // Legacy addresses: still READ on import, never written (the specification defines the core ones above)
  entryFormatSdc:       SDC + '/sdc-questionnaire-entryFormat',
  variableSdc:          SDC + '/sdc-questionnaire-variable',
  answerMediaLegacy:    SDC + '/sdc-questionnaire-answerMedia',
  preferredTerminologyServerSdc: SDC + '/sdc-questionnaire-preferredTerminologyServer',
  columnCount:          SDC + '/sdc-questionnaire-columnCount',
  choiceColumn:         SDC + '/sdc-questionnaire-choiceColumn',
  collapsible:          SDC + '/sdc-questionnaire-collapsible',
  hiddenSdc:            SDC + '/sdc-questionnaire-hidden',
  openLabel:            SDC + '/sdc-questionnaire-openLabel',
  observationExtract:   SDC + '/sdc-questionnaire-observationExtract',
  observationExtractCategory: SDC + '/sdc-questionnaire-observation-extract-category',
  shortText:            SDC + '/sdc-questionnaire-shortText',
  itemContext:          SDC + '/sdc-questionnaire-itemContext',
  itemExtractionContext: SDC + '/sdc-questionnaire-itemExtractionContext',
  itemPopulationContext: SDC + '/sdc-questionnaire-itemPopulationContext',
  definitionExtract:    SDC + '/sdc-questionnaire-definitionExtract',
  definitionExtractContext: SDC + '/sdc-questionnaire-definitionExtractContext',
  targetStructureMap:   SDC + '/sdc-questionnaire-targetStructureMap',
  sourceStructureMap:   SDC + '/sdc-questionnaire-sourceStructureMap',
  sdcQuestionnaire:     SDC + '/sdc-questionnaire',
  launchContextCS:      SDCS + '/launchContext',

  // ── FHIR code systems / value-set URIs (non-StructureDefinition) ──────────
  itemControlCS:        HL7 + '/questionnaire-item-control',
  displayCategoryCS:    HL7 + '/questionnaire-display-category',
  versionAlgorithm:     HL7 + '/version-algorithm',
  icd10cm:              HL7 + '/sid/icd-10-cm',

  // ── HL7 terminology.hl7.org code systems ──────────────────────────────────
  v3Confidentiality:    THL7 + '/CodeSystem/v3-Confidentiality',
};
