// What a populate dialog's search box means as a Patient reference: "Patient/123", or a bare id; anything else is not one.
const TYPED = /^[A-Z][A-Za-z]+\/[^\s/]{1,128}$/; // servers do hand out ids beyond the strict FHIR set
const BARE_ID = /^[^\s/]{1,128}$/;

/** @returns {string} 'Type/id', or '' when the text is neither a reference nor an id */
export function asPatientRef(text) {
  const t = (text || '').trim();
  if (TYPED.test(t)) return t;
  return BARE_ID.test(t) ? 'Patient/' + t : '';
}
