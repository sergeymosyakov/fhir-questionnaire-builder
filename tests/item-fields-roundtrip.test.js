// displayCategory and the R5 disabledDisplay survive import -> export on every item kind that may carry them.
import { describe, it, expect, vi } from 'vitest';

globalThis.CustomEvent = class CustomEvent { constructor(t, i) { this.type = t; this.detail = i?.detail; } };
globalThis.document = { dispatchEvent() {}, addEventListener() {} };
const questDoc = { tree: [], meta: {}, rawFhir: null, variables: [], contained: [], translations: {} };
vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));
vi.mock('../js/builder/index.js', () => ({ renderTree: vi.fn() }));

const { importFHIR } = await import('../js/fhir/import.js');
const { buildFHIRObject } = await import('../js/fhir/export.js');
const { FHIR } = await import('../js/fhir/urls/fhir.js');
const { AppEvents, EventState } = await import('../js/events.js');
EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc });

const cat = (code) => ({ url: FHIR.displayCategory, valueCodeableConcept: { coding: [{ system: FHIR.displayCategoryCS, code }] } });
const cycle = (item) => {
  importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [item] });
  return buildFHIRObject().item[0];
};
const categoryOf = (item) => (item.extension || []).find(e => e.url === FHIR.displayCategory)?.valueCodeableConcept.coding[0].code;

describe('displayCategory round trip', () => {
  it.each([
    ['a question (R4 allows it on any non-display item)', { linkId: 'a', type: 'string', text: 'A', extension: [cat('help')] }],
    ['a choice question', { linkId: 'a', type: 'choice', text: 'A', answerOption: [{ valueCoding: { code: 'x' } }], extension: [cat('instructions')] }],
    ['a group', { linkId: 'g', type: 'group', text: 'G', extension: [cat('security')], item: [{ linkId: 'c', type: 'string', text: 'C' }] }],
    ['a display item', { linkId: 'd', type: 'display', text: 'D', extension: [cat('help')] }],
  ])('is kept on %s', (_n, item) => {
    expect(categoryOf(cycle(item))).toBe(categoryOf(item));
  });
});

describe('R5 disabledDisplay round trip', () => {
  it.each([
    ['a group', { linkId: 'g', type: 'group', text: 'G', disabledDisplay: 'hidden', item: [{ linkId: 'c', type: 'string', text: 'C' }] }],
    ['a question', { linkId: 'a', type: 'string', text: 'A', disabledDisplay: 'protected' }],
    ['a display item', { linkId: 'd', type: 'display', text: 'D', disabledDisplay: 'hidden' }],
  ])('is kept on %s', (_n, item) => {
    expect(cycle(item).disabledDisplay).toBe(item.disabledDisplay);
  });
});
