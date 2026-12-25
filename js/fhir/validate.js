// ── FHIR Questionnaire tree validator ─────────────────────────────────────────
// Pure function — no DOM, no side effects.
// Returns an array of { severity: 'error'|'warning', nodeId, message }.

import { buildDepGraph, detectCycles } from './dep-graph.js';
import { getFhirpath } from '../core/fhirpath.js';
import { emitsAnswerOptions } from './import-helpers.js';
import { splitCodes } from './checklist-codec.js';
import { itemExtensions } from './item-extensions/index.js';
import { itemInvariants } from './invariants/index.js';
import { visibilityExpression } from '../eval.js';

const ENABLE_WHEN_OPERATORS = new Set(['exists', '=', '!=', '>', '<', '>=', '<=']);
export const ENABLE_WHEN_ANSWER_KEYS = ['answerBoolean', 'answerDecimal', 'answerInteger', 'answerDate', 'answerDateTime', 'answerTime', 'answerString', 'answerCoding', 'answerQuantity', 'answerReference'];

// Known FHIR R4 resource types (common subset used in Questionnaire references)
const FHIR_R4_RESOURCES = new Set([
  'Account','ActivityDefinition','AdverseEvent','AllergyIntolerance','Appointment',
  'AppointmentResponse','AuditEvent','Basic','Binary','BiologicallyDerivedProduct',
  'BodyStructure','Bundle','CapabilityStatement','CarePlan','CareTeam','ChargeItem',
  'ChargeItemDefinition','Claim','ClaimResponse','ClinicalImpression','CodeSystem',
  'Communication','CommunicationRequest','CompartmentDefinition','Composition',
  'ConceptMap','Condition','Consent','Contract','Coverage',
  'CoverageEligibilityRequest','CoverageEligibilityResponse','DetectedIssue',
  'Device','DeviceDefinition','DeviceMetric','DeviceRequest','DeviceUseStatement',
  'DiagnosticReport','DocumentManifest','DocumentReference','Encounter','Endpoint',
  'EnrollmentRequest','EnrollmentResponse','EpisodeOfCare','EventDefinition',
  'ExplanationOfBenefit','FamilyMemberHistory','Flag','Goal','Group',
  'GuidanceResponse','HealthcareService','ImagingStudy','Immunization',
  'ImmunizationEvaluation','ImmunizationRecommendation','ImplementationGuide',
  'InsurancePlan','Invoice','Library','Linkage','List','Location','Measure',
  'MeasureReport','Media','Medication','MedicationAdministration',
  'MedicationDispense','MedicationKnowledge','MedicationRequest',
  'MedicationStatement','MessageDefinition','MessageHeader','MolecularSequence',
  'NamingSystem','NutritionOrder','Observation','ObservationDefinition',
  'OperationDefinition','OperationOutcome','Organization','OrganizationAffiliation',
  'Parameters','Patient','PaymentNotice','PaymentReconciliation','Person',
  'PlanDefinition','Practitioner','PractitionerRole','Procedure','Provenance',
  'Questionnaire','QuestionnaireResponse','RelatedPerson','RequestGroup',
  'ResearchStudy','ResearchSubject','RiskAssessment','Schedule','SearchParameter',
  'ServiceRequest','Slot','Specimen','SpecimenDefinition','StructureDefinition',
  'StructureMap','Subscription','Substance','SupplyDelivery','SupplyRequest',
  'Task','TerminologyCapabilities','TestReport','TestScript','ValueSet',
  'VerificationResult','VisionPrescription'
]);

function _collectNodes(nodes, out = []) {
  for (const n of nodes) {
    out.push(n);
    if (n.children?.length) _collectNodes(n.children, out);
  }
  return out;
}

// Attempt to parse a FHIRPath expression (syntax check only). Returns error message or null.
function _checkFhirPath(expr, fp) {
  if (!expr || !expr.trim()) return null;
  if (!fp || typeof fp.compile !== 'function') return null;
  try {
    fp.compile(expr);
    return null;
  } catch (e) {
    return e.message;
  }
}

/** @param {{ fp?: object }} [opts] the FHIRPath engine for the syntax checks; defaults to the page's, and without one they are skipped */
export function validateTree(tree, _values = {}, questMeta = null, { fp = getFhirpath() } = {}) {
  const issues = [];
  const target = questMeta?.fhirTarget ?? 'R4';

  // ── que-0: Questionnaire.name format (root-level, warning only) ───────────
  if (questMeta?.name && !/^[A-Z][A-Za-z0-9_]{0,254}$/.test(questMeta.name)) {
    issues.push({ severity: 'warning', nodeId: '(root)', message: `Questionnaire.name "${questMeta.name}" does not conform to R4 naming convention (que-0) — must start with an uppercase letter and contain only letters, digits, and underscores (max 255 chars).` });
  }

  // ── modifierExtension: warn when present (FHIR R4 §2.6.2.2) ────────────────
  if (questMeta?._rawModifierExtension?.length) {
    const urls = questMeta._rawModifierExtension.map(e => e.url || '(no url)').join(', ');
    issues.push({ severity: 'warning', nodeId: '(root)', message: `This questionnaire has ${questMeta._rawModifierExtension.length} modifierExtension(s) that the builder does not interpret. The questionnaire may have modified semantics not reflected in the builder UI. URLs: ${urls}` });
  }

  const all    = _collectNodes(tree);
  const allIds = all.map(n => n.id);

  // Pre-compute duplicate IDs
  const idCount = new Map(); // not a plain object: a linkId like "constructor" must count too
  for (const id of allIds) idCount.set(id, (idCount.get(id) || 0) + 1);
  const dupIds = new Set([...idCount].filter(([, n]) => n > 1).map(([id]) => id));

  // Pre-compute items marked as subject (sdc-questionnaire-isSubject) — only one allowed
  const subjectNodes    = all.filter(n => n._isSubject);
  const firstSubjectId  = subjectNodes[0]?.id;

  for (const node of all) {
    const id = node.id;

    if (node._modifierExtensions?.length) {
      const urls = node._modifierExtensions.map(e => e.url || '(no url)').join(', ');
      issues.push({ severity: 'warning', nodeId: id, message: `Item has ${node._modifierExtensions.length} modifierExtension(s) that the builder does not interpret; they are kept as written. URLs: ${urls}` });
    }

    // ── Errors ────────────────────────────────────────────────────────────────
    if (!id || !id.trim()) {
      issues.push({ severity: 'error', nodeId: '(empty)', message: 'Node has an empty linkId — linkId is required in FHIR R4.' });
    } else if (dupIds.has(id)) {
      issues.push({ severity: 'error', nodeId: id, message: `Duplicate linkId "${id}" — linkIds must be unique within a Questionnaire.` });
    }

    // sdc-questionnaire-isSubject: at most one item may be the subject of a QuestionnaireResponse
    if (node._isSubject && subjectNodes.length > 1 && id !== firstSubjectId) {
      issues.push({ severity: 'error', nodeId: id, message: `Multiple items marked as subject (sdc-questionnaire-isSubject) — a QuestionnaireResponse can have only one subject. Marked on: ${subjectNodes.map(n => n.id).join(', ')}.` });
    }

    if (node._answerValueSet && node._vsExpansionIssue) {
      issues.push({ severity: 'warning', nodeId: id, message: `${node._answerValueSet}: ${node._vsExpansionIssue}` });
    }
    if (node._answerValueSet && node._containedVsUnsupported?.length) {
      issues.push({ severity: 'warning', nodeId: id, message: `The contained value set ${node._answerValueSet} ${node._containedVsUnsupported.join(' and ')}, which the builder cannot expand itself — only the other listed concepts are offered as options.` });
    }

    // FHIRPath expression errors
    const fhirPathErr = _checkFhirPath(node._calculatedExpr, fp);
    if (fhirPathErr) issues.push({ severity: 'error', nodeId: id, message: `Calculated expression error: ${fhirPathErr}` });

    // only FHIRPath expressions can be checked here; a FHIR query (application/x-fhir-query) is kept as written
    const fhirPathAeErr = node._answerExpressionLanguage ? null : _checkFhirPath(node._answerExpression, fp);
    if (fhirPathAeErr) issues.push({ severity: 'error', nodeId: id, message: `Answer expression error: ${fhirPathAeErr}` });

    const fhirPathCeErr = node._candidateExpressionLanguage ? null : _checkFhirPath(node._candidateExpression, fp);
    if (fhirPathCeErr) issues.push({ severity: 'error', nodeId: id, message: `Candidate expression error: ${fhirPathCeErr}` });

    const fhirPathEwErr = _checkFhirPath(node.enableWhenExpression, fp);
    if (fhirPathEwErr) issues.push({ severity: 'error', nodeId: id, message: `enableWhenExpression error: ${fhirPathEwErr}` });

    if (Array.isArray(node.enableWhen)) {
      for (const ew of node.enableWhen) {
        if (!ew.question) {
          issues.push({ severity: 'error', nodeId: id, message: `Show When condition is missing the required "question" field — FHIR R4 requires every enableWhen entry to reference a source question (enableWhen.question, 1..1).` });
        } else if (!allIds.includes(ew.question)) {
          issues.push({ severity: 'error', nodeId: id, message: `Show When references unknown linkId "${ew.question}" — the target question does not exist.` });
        }
        if (!ENABLE_WHEN_OPERATORS.has(ew.operator)) {
          issues.push({ severity: 'error', nodeId: id, message: `Show When condition has ${ew.operator ? `unknown operator "${ew.operator}"` : 'no operator'} — FHIR R4 requires enableWhen.operator (exists, =, !=, >, <, >=, <=).` });
        } else if (ew.operator !== 'exists' && !ENABLE_WHEN_ANSWER_KEYS.some(k => ew[k] !== undefined)) {
          issues.push({ severity: 'error', nodeId: id, message: 'Show When condition has no answer to compare with — FHIR R4 requires enableWhen.answer[x].' });
        }
      }
    }

    if (Array.isArray(node.constraint)) {
      for (const c of node.constraint) {
        const cLabel = `Constraint "${c.key || '?'}"`;
        if (!c.key || !c.key.trim()) {
          issues.push({ severity: 'error', nodeId: id, message: `A constraint has an empty key — key is required by FHIR R4 (questionnaire-constraint).` });
        }
        if (!c.human || !c.human.trim()) {
          issues.push({ severity: 'warning', nodeId: id, message: `${cLabel} has no human-readable message — the "human" field is required by FHIR R4.` });
        }
        const cErr = _checkFhirPath(c.expression, fp);
        if (cErr) issues.push({ severity: 'error', nodeId: id, message: `${cLabel} expression error: ${cErr}` });
        if (!c.expression || !c.expression.trim()) {
          issues.push({ severity: 'warning', nodeId: id, message: `${cLabel} has an empty expression — it will never be evaluated.` });
        }
      }
    }

    // ── Cross-field semantic validation ──────────────────────────────────────

    // required + hidden — item can never be answered
    if (node.mandatory === true && node._hidden === true) {
      issues.push({ severity: 'warning', nodeId: id, message: 'Item is both required and hidden — a hidden item can never receive an answer, so the required constraint can never be satisfied.' });
    }

    // calculatedExpression + readOnly: false — computed value will be overwritten
    if (node._calculatedExpr && node._calculatedExpr.trim() && node._readOnly !== true) {
      issues.push({ severity: 'warning', nodeId: id, message: 'Item has a calculatedExpression but is not read-only — the user can overwrite the computed value. Consider setting read-only.' });
    }

    // answer-source expression + answerOption[] co-presence — answerOption is suppressed on export
    const hasAnswerOptions = node._rawAnswerOptions && node._rawAnswerOptions.length > 0;
    for (const [name, val] of [['answerExpression', node._answerExpression], ['candidateExpression', node._candidateExpression]]) {
      if (val && val.trim() && hasAnswerOptions) {
        issues.push({ severity: 'warning', nodeId: id, message: `Item has both ${name} and answerOption[] — these are mutually exclusive in SDC. answerOption[] will be ignored at runtime.` });
      }
    }

    // SDC does not allow enableWhen together with enableWhenExpression
    const hasEnableWhen = Array.isArray(node.enableWhen) && node.enableWhen.length > 0;
    if (hasEnableWhen && node.enableWhenExpression && node.enableWhenExpression.trim()) {
      const effect = visibilityExpression(node) ? 'the builder shows it only when both hold (an expression that fails to run is set aside)' : 'the expression is not FHIRPath, so the builder uses the enableWhen[] rules alone';
      issues.push({ severity: 'warning', nodeId: id, message: `Item has both enableWhen[] conditions and an enableWhenExpression — ${effect}. SDC does not allow both, so other software may differ: for a portable file write the whole condition as one expression.` });
    }

    // repeats: false + initial[] count > 1 — extra initial values will be ignored
    if (!node.repeats && node._initialValues && node._initialValues.length > 1) {
      issues.push({ severity: 'warning', nodeId: id, message: `Item has ${node._initialValues.length} initial values but repeats is not set — only the first initial value will be used.` });
    }

    // que-11: initial[x] must be absent when answerOption[] is present
    // Exception: _initialValue derived solely from answerOption[].initialSelected is NOT a violation —
    // it IS the correct R4 pattern. Only warn when _initialValue comes from item.initial[].
    const fromMarks = node._initialSelected !== undefined ? splitCodes(String(node._initialSelected)) : [];
    const isMark = (v) => fromMarks.includes(String(v?.reference ?? v));
    const hasInitial = node.type === 'item' && (
      (node._initialValue !== undefined && !isMark(node._initialValue)) ||
      (node._initialValues?.length > 0 && !node._initialValues.every(isMark))
    );
    if (hasInitial && emitsAnswerOptions(node)) {
      issues.push({ severity: 'warning', nodeId: id, message: 'Initial value is set but the item has answer options — R4 invariant que-11 forbids initial[x] when answerOption[] is present. Use the answer option\'s "Initially selected" setting instead. The initial value will be omitted from the export.' });
    }

    // que-7: enableWhen operator 'exists' must have a boolean answer (R4 invariant)
    if (Array.isArray(node.enableWhen)) {
      for (const ew of node.enableWhen) {
        if (ew.operator === 'exists' && typeof ew.answerBoolean !== 'boolean') {
          issues.push({ severity: 'error', nodeId: id, message: 'A Show When condition uses operator "exists" but the answer is not a boolean — R4 invariant que-7 requires answerBoolean: true or false.' });
        }
      }
    }

    // The R4 rules the export enforces (que-1, 3, 5, 6, 9, 10): what the export leaves out, said before it happens
    for (const { severity, message } of itemInvariants.issues(node)) issues.push({ severity, nodeId: id, message });

    // What the chosen FHIR version will omit or change (slider step, display category, minOccurs, ...)
    for (const message of itemExtensions.warnings(node, target)) issues.push({ severity: 'warning', nodeId: id, message });

    // ── Warnings ──────────────────────────────────────────────────────────────
    if (node.type !== 'group' && (!node.title || !node.title.trim())) {
      const shown = node.itemType === 'display' ? 'a display item shows nothing without text' : 'respondents will see no label for it';
      issues.push({ severity: 'warning', nodeId: id || '(empty)', message: `Item has no text — ${shown}. The text is left out of the export.` });
    }
    if (node.type === 'group' && !node.children?.length && !node._helpText) {
      issues.push({ severity: 'warning', nodeId: id || '(empty)', message: 'Group has no items — nothing is shown for it. It is exported without an item list.' });
    }

    if (node.type === 'item' &&
        (node.itemType === 'select' || node.itemType === 'radio' || node.itemType === 'open-choice') &&
        !node._rawAnswerOptions?.length &&
        !node._answerValueSet &&
        !node._answerExpression &&
        !node._candidateExpression) {
      issues.push({ severity: 'warning', nodeId: id, message: `Item type "${node.itemType}" has no answer options — answerOption will be empty in the export.` });
    }

    // reference type: validate referenceResource definition
    if (node.type === 'item' && node.itemType === 'reference') {
      if (!node.referenceResource || !node.referenceResource.trim()) {
        issues.push({ severity: 'warning', nodeId: id, message: 'Reference item has no allowed resource type — add a referenceResource (e.g. Patient, Practitioner).' });
      } else if (!FHIR_R4_RESOURCES.has(node.referenceResource.trim())) {
        issues.push({ severity: 'warning', nodeId: id, message: `referenceResource "${node.referenceResource}" is not a known FHIR R4 resource type.` });
      }
    }

  }

  // ── Circular dependency detection ─────────────────────────────────────────
  // Build a dependency graph across enableWhen / enableWhenExpression /
  // calculatedExpression / initialExpression references and report any cycles.
  // A circular dependency causes calculatedExpression chains to never converge.
  const cycles = detectCycles(buildDepGraph(tree, questMeta?.variables || []));
  const seenCycles = new Set();
  for (const cycle of cycles) {
    // Normalize the cycle to a canonical key so the same loop isn't reported twice.
    const ring = cycle.slice(0, -1); // drop the repeated entry point
    const key = [...ring].sort().join('|');
    if (seenCycles.has(key)) continue;
    seenCycles.add(key);
    issues.push({
      severity: 'error',
      nodeId: cycle[0],
      message: `Circular dependency between items: ${cycle.join(' → ')}. Calculated/conditional expressions that reference each other in a loop can never be resolved.`,
    });
  }

  return issues;
}
