// ── The help text of a question as a FHIR item, shared by the converters ──
import { FHIR } from '../urls/fhir.js';

/** The linkId of the help child that a node's `_helpText` stands for: the key of its translations. */
export const helpKeyOf = (node) => node._helpLinkId || node.id + '-help';

/** A nested help button that is nothing but its text: it can be carried as a field of the question. */
export const isHelp = (c) => c.type === 'display' && !c.enableWhen?.length && !!c.extension?.length
  && c.extension.every((e) => e?.url === FHIR.itemControl && e.valueCodeableConcept?.coding?.some((k) => k.code === 'help'));

export const helpItem = (linkId, text) => ({ linkId, text, type: 'display', extension: [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'help' }] } }] });
