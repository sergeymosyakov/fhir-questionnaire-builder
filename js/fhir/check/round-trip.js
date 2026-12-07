// What the builder writes back for a Questionnaire it has just read, in the same FHIR version, next to what it was given.
import { loadForm } from './load-form.js';
import { formatRegistry } from '../format-registry.js';
import { compareStructure } from './structure.js';

/**
 * @param {string|object} input Questionnaire JSON
 * @returns {{ source: object, exported: object, version: string, diff: object }} version: the FHIR version it was written in; diff as in compareStructure
 * @throws {Error} when the Questionnaire cannot be loaded
 */
export function roundTrip(input) {
  const source = typeof input === 'string' ? JSON.parse(input) : input;
  const { base } = loadForm(source);
  const version = formatRegistry.detectVersion(source);
  const format = formatRegistry.get(version);
  const exported = format?.isBuilderVersion && format.build ? format.build(base) : base;
  return { source, exported, version, diff: compareStructure(source, exported, { version }) };
}
