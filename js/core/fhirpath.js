// ── FHIRPath access behind one seam — the only module that reads the fhirpath.js globals ──

/** fhirpath.js API (`evaluate`, `parse`, `compile`); undefined outside a browser or before its script has loaded. */
export const getFhirpath = () => (typeof window !== 'undefined' ? window.fhirpath : undefined);

// R4 model: enables value[x], `.ofType()` and resource-aware navigation; undefined in Node tests, where fhirpath runs model-less.
export const fhirModel = () => (typeof window !== 'undefined' ? window.fhirpath_r4_model : undefined);
