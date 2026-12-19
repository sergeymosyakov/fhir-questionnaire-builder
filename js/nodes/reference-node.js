// ── ReferenceNode ─────────────────────────────────────────────────────────────
// FHIR resource reference input. itemType: 'reference'
// Optional FHIR-imported: referenceResource (allowed type, e.g. 'Patient')
import { ItemNode } from './item-node.js';
import { NODE_REGISTRY } from './registry.js';
import { BaseNode, createWrap } from './base-node.js';
import { createCustomSelect } from '../ui/custom-select.js';
import { createRefSearchAutocomplete } from '../ui/ref-search.js';
import { refTypeMismatch, parseRelativeRef } from '../fhir/form-checks.js';

const FHIR_R4_RESOURCES = [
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
  'VerificationResult','VisionPrescription',
];

export class ReferenceNode extends ItemNode {
  constructor(data = {}) {
    super(data);
    this.itemType = 'reference';
  }

  buildControl(ctx) {
    const node = this;
    const { getValue, setValue, onChange, _reCalc } = ctx;
    const wrap = createWrap();
    wrap.classList.add('ctrl-wrap--joined');

    const current  = getValue(node.id);
    const existing = current ? (current.reference || '') : '';
    const rel      = parseRelativeRef(existing);
    const initType = rel ? rel.type : (node.referenceResource || '');
    const initId   = rel ? rel.id : existing; // an absolute, urn: or #contained reference is shown whole

    const typeItems = node.referenceResource
      ? [{ value: node.referenceResource, label: node.referenceResource }]
      : [{ value: '', label: '\u2014 type \u2014' }, ...FHIR_R4_RESOURCES.map(r => ({ value: r, label: r }))];

    const sel = createCustomSelect({
      items:     typeItems,
      value:     initType || '',
      className: 'ref-type-sel',
      onChange:  () => { update(); BaseNode.notifyChanged(ctx.bus); },
    });

    const sep = document.createElement('span');
    sep.textContent = '/';
    sep.className = 'ref-sep';

    const idInput = document.createElement('input');
    idInput.type        = 'text';
    idInput.placeholder = ctx.fhirBase ? 'search or enter id' : 'id';
    idInput.value       = initId;
    idInput.className   = 'ref-id-input';

    const errMsg = document.createElement('span');
    errMsg.className   = 'ctrl-err ctrl-err--ml';
    errMsg.textContent = 'id is required';

    // Type-mismatch error — shown when the current reference points at a resource
    // type other than the item's allowed type (e.g. from import or an expression).
    const typeErr = document.createElement('span');
    typeErr.className = 'ctrl-err ctrl-err--ml';
    typeErr.dataset.testid = 'ref-type-error';
    typeErr.style.display = 'none';
    const refreshTypeErr = () => {
      const cur = getValue(node.id);
      const mismatch = !!node.referenceResource && refTypeMismatch(cur, node.referenceResource);
      typeErr.textContent  = mismatch ? `Expected ${node.referenceResource}` : '';
      typeErr.style.display = mismatch ? 'inline' : 'none';
    };

    const update = () => {
      const type = sel.getValue();
      const id   = idInput.value.trim();
      const whole = /^(https?:|urn:|#)/i.test(id); // typed or kept as a full reference: the type does not apply
      errMsg.style.display = (type && !id) ? 'inline' : 'none';
      const reference = whole ? id : (type && id) ? type + '/' + id : '';
      const prev = getValue(node.id);
      // an unchanged reference keeps its display, type and identifier; another one starts clean
      setValue(node.id, !reference ? undefined : (prev && prev.reference === reference) ? prev : { reference });
      refreshTypeErr();
      _reCalc(); onChange();
    };

    idInput.oninput  = update;
    idInput.onchange = () => { BaseNode.notifyChanged(ctx.bus); };

    // ── Search autocomplete (when fhirBaseUrl is configured) ─────────────────
    if (ctx.fhirBase) {
      const searchWrap = document.createElement('div');
      searchWrap.className = 'ref-search-wrap';

      // dropdowns of controls that have left the page (a rebuilt row) are removed; those of rows still shown (repeats) stay
      node._refAutocompletes = (node._refAutocompletes || []).filter(({ input, ac }) => input.isConnected || (ac.destroy(), false));
      const autocomplete = createRefSearchAutocomplete(idInput, {
        getResourceType: () => sel.getValue(),
        getContext: () => ({ fhirBase: ctx.fhirBase, corsProxy: ctx.corsProxy }),
        searchOnFocus: true,
        positionDrop: (input, dropdown) => {
          const r = input.getBoundingClientRect();
          const dropW = 240;
          dropdown.style.top  = (r.bottom + 4) + 'px';
          dropdown.style.width = dropW + 'px';
          // flip left if would overflow viewport
          const left = r.right - dropW;
          dropdown.style.left = Math.max(4, left) + 'px';
        },
        onSelect: (r) => {
          idInput.value = r.id;
          update();
          BaseNode.notifyChanged(ctx.bus);
        },
      });

      node._refAutocompletes.push({ input: idInput, ac: autocomplete });
      // Clean up portal element when node is destroyed (AbortController signal)
      if (node._ac?.signal) {
        node._ac.signal.addEventListener('abort', () => autocomplete.destroy(), { once: true });
      }

      searchWrap.appendChild(idInput);
      wrap.appendChild(sel.el);
      wrap.appendChild(sep);
      wrap.appendChild(searchWrap);
    } else {
      wrap.appendChild(sel.el);
      wrap.appendChild(sep);
      wrap.appendChild(idInput);
    }

    wrap.appendChild(errMsg);
    wrap.appendChild(typeErr);
    refreshTypeErr();

    if (node._referenceProfiles?.length) {
      const info = document.createElement('span');
      info.className = 'ctrl-ref-info';
      info.textContent = 'Profile: ' + node._referenceProfiles.join(', ');
      info.dataset.tipTitle = 'questionnaire-referenceProfile';
      info.dataset.tipBody  = 'Allowed profiles:\n' + node._referenceProfiles.join('\n');
      info.dataset.tipFhir  = 'item.extension[questionnaire-referenceProfile].valueCanonical';
      info.dataset.tipSpec  = 'R4';
      wrap.appendChild(info);
    }

    if (node._referenceFilter) {
      const info = document.createElement('span');
      info.className = 'ctrl-ref-info';
      info.textContent = 'Filter: ' + node._referenceFilter;
      info.dataset.tipTitle = 'questionnaire-referenceFilter';
      info.dataset.tipBody  = 'Server-side filter expression:\n' + node._referenceFilter;
      info.dataset.tipFhir  = 'item.extension[questionnaire-referenceFilter].valueString';
      info.dataset.tipSpec  = 'R4';
      wrap.appendChild(info);
    }

    return wrap;
  }
}

NODE_REGISTRY.set('reference',   ReferenceNode);
