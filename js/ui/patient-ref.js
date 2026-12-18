// What a populate dialog's search box means as a Patient reference: "Patient/123", or a bare id; anything else is not one.
const TYPED = /^[A-Z][A-Za-z]+\/[A-Za-z0-9\-.]{1,64}$/;
const BARE_ID = /^[A-Za-z0-9\-.]{1,64}$/;

/** @returns {string} 'Type/id', or '' when the text is neither a reference nor an id */
export function asPatientRef(text) {
  const t = (text || '').trim();
  if (TYPED.test(t)) return t;
  return BARE_ID.test(t) ? 'Patient/' + t : '';
}
