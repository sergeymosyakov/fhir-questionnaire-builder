// The only importer of fhir-structuremap-js: wires its injected-evaluator engine to this app's FHIRPath + R4 model.
// Vendored locally (lib/fhir-structuremap-js.esm.js, via `npm run vendor:structuremap`) —
// CSP's script-src allowlist blocks arbitrary CDNs, so it can't be loaded from one at runtime.
import { StructureMapEngine, StructureMapDocument } from '../../lib/fhir-structuremap-js.esm.js';
import { fhirModel, getFhirpath } from '../core/fhirpath.js';

/** Builds a StructureMapEngine; pass `overrides.evaluator` to replace the default FHIRPath wiring (e.g. in tests). */
export function createStructureMapEngine(overrides = {}) {
  return new StructureMapEngine({
    evaluator: { evaluate: (resource, expr, env) => getFhirpath().evaluate(resource, expr, env, fhirModel()) }, // read when used: the script may load after this module
    ...overrides,
  });
}

/** StructureMap JSON → parsed document; throws when it is not a usable StructureMap. */
export const parseStructureMap = (json) => StructureMapDocument.fromJSON(json);
