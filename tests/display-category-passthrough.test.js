// questionnaire-displayCategory on a question has no builder field: it is passed through, and the version still decides.
import { describe, it, expect, vi } from 'vitest';

globalThis.CustomEvent = class CustomEvent { constructor(t, i) { this.type = t; this.detail = i?.detail; } };
globalThis.document = { dispatchEvent() {}, addEventListener() {} };
const questDoc = { tree: [], meta: {}, rawFhir: null, variables: [], contained: [], translations: {} };
vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));
vi.mock('../js/builder/index.js', () => ({ renderTree: vi.fn() }));

const { importFHIR } = await import('../js/fhir/import.js');
const { buildFHIRObject, buildFHIRObjectVersioned } = await import('../js/fhir/export.js');
const { FHIR } = await import('../js/fhir/urls/fhir.js');
const { AppEvents, EventState } = await import('../js/events.js');
EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc });

const cat = (code) => ({ url: FHIR.displayCategory, valueCodeableConcept: { coding: [{ system: FHIR.displayCategoryCS, code }] } });
const load = (item) => importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [item] });
const categoryOf = (item) => (item.extension || []).find(e => e.url === FHIR.displayCategory)?.valueCodeableConcept.coding[0].code;

describe('displayCategory on a question', () => {
  const question = { linkId: 'a', type: 'string', text: 'A', extension: [cat('help')] };

  it('is not read into a node field (the builder has no use for it there)', () => {
    load(question);
    expect(questDoc.tree[0]._displayCategory).toBeUndefined();
  });

  it('is exported as it was written (R4 allows it on a non-display item)', () => {
    load(question);
    expect(categoryOf(buildFHIRObject().item[0])).toBe('help');
    expect(categoryOf(buildFHIRObjectVersioned('R4').item[0])).toBe('help');
  });

  it('is still dropped where the version does not allow it (R4B: display items only)', () => {
    load(question);
    expect(categoryOf(buildFHIRObjectVersioned('R4B').item[0])).toBeUndefined();
  });

  it('is kept once, not duplicated', () => {
    load(question);
    expect((buildFHIRObject().item[0].extension || []).filter(e => e.url === FHIR.displayCategory)).toHaveLength(1);
  });
});

describe('a question turned into a display item', () => {
  it('exports the category the node now holds, not the stale pass-through copy as well', () => {
    load({ linkId: 'a', type: 'string', text: 'A', extension: [cat('help')] });
    const node = questDoc.tree[0];
    node.itemType = 'display';
    node._displayCategory = 'instructions';
    const exts = (buildFHIRObject().item[0].extension || []).filter(e => e.url === FHIR.displayCategory);
    expect(exts).toHaveLength(1);
    expect(exts[0].valueCodeableConcept.coding[0].code).toBe('instructions');
  });
});

describe('displayCategory on a display item and a group is unchanged', () => {
  it('display and group still read it into _displayCategory', () => {
    load({ linkId: 'd', type: 'display', text: 'D', extension: [cat('instructions')] });
    expect(questDoc.tree[0]._displayCategory).toBe('instructions');
    load({ linkId: 'g', type: 'group', text: 'G', extension: [cat('security')], item: [{ linkId: 'c', type: 'string', text: 'C' }] });
    expect(questDoc.tree[0]._displayCategory).toBe('security');
  });
});
