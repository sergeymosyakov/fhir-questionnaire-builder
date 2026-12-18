// The R5 disabledDisplay survives import -> export on every item kind, in the native and the R4/R4B-extension form.
import { describe, it, expect, vi } from 'vitest';

globalThis.CustomEvent = class CustomEvent { constructor(t, i) { this.type = t; this.detail = i?.detail; } };
globalThis.document = { dispatchEvent() {}, addEventListener() {} };
const questDoc = { tree: [], meta: {}, rawFhir: null, variables: [], contained: [], translations: {} };
vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));
vi.mock('../js/builder/index.js', () => ({ renderTree: vi.fn() }));

const { importFHIR } = await import('../js/fhir/import.js');
const { buildFHIRObject, buildFHIRObjectVersioned } = await import('../js/fhir/export.js');
const { AppEvents, EventState } = await import('../js/events.js');
EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc });

const cycle = (item) => {
  importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [item] });
  return buildFHIRObject().item[0];
};

describe('R5 disabledDisplay round trip', () => {
  it.each([
    ['a group', { linkId: 'g', type: 'group', text: 'G', disabledDisplay: 'hidden', item: [{ linkId: 'c', type: 'string', text: 'C' }] }],
    ['a question', { linkId: 'a', type: 'string', text: 'A', disabledDisplay: 'protected' }],
    ['a display item', { linkId: 'd', type: 'display', text: 'D', disabledDisplay: 'hidden' }],
  ])('is kept on %s', (_n, item) => {
    expect(cycle(item).disabledDisplay).toBe(item.disabledDisplay);
  });
});

describe('R5 disabledDisplay through an R4 / R4B file', () => {
  it.each(['R4', 'R4B'])('a group keeps it after an %s export and re-import', (version) => {
    importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [
      { linkId: 'g', type: 'group', text: 'G', disabledDisplay: 'hidden', item: [{ linkId: 'c', type: 'string', text: 'C' }] },
    ] });
    const exported = buildFHIRObjectVersioned(version);
    const group = exported.item[0];
    expect(group.disabledDisplay).toBeUndefined(); // R4/R4B has no native field
    expect(group.extension.filter(e => e.url.endsWith('item-disabledDisplay'))).toHaveLength(1);
    importFHIR(exported);
    expect(questDoc.tree[0]._disabledDisplay).toBe('hidden');
    expect(questDoc.tree[0]._unknownExtensions).toBeUndefined();
  });
});
