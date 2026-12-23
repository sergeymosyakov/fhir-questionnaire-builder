// What a questionnaire says, without the values the export itself stamps on it.
export const EDITOR_SYSTEM = 'https://fhir-qb.app/editor'; // identifier autosave adds to forms without a url

export function contentKey(q, { dateIsGenerated = false } = {}) {
  const out = { ...q };
  const identifier = (q.identifier || []).filter(i => i.system !== EDITOR_SYSTEM);
  out.identifier = identifier.length ? identifier : undefined;
  if (dateIsGenerated) delete out.date;
  if (q.meta) {
    const { lastUpdated: _now, ...meta } = q.meta;
    out.meta = Object.keys(meta).length ? meta : undefined;
  }
  return JSON.stringify(out);
}
