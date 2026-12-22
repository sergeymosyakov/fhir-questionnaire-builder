// questionnaire-itemMedia survives import -> export on every item kind (a group is not drawn with its media, but must keep it).
import { describe, it, expect, vi } from 'vitest';

globalThis.CustomEvent = class CustomEvent { constructor(t, i) { this.type = t; this.detail = i?.detail; } };
globalThis.document = { dispatchEvent() {}, addEventListener() {} };
const questDoc = { tree: [], meta: {}, rawFhir: null, variables: [], contained: [], translations: {} };
vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));
vi.mock('../js/builder/index.js', () => ({ renderTree: vi.fn() }));

const { importFHIR } = await import('../js/fhir/import.js');
const { buildFHIRObject } = await import('../js/fhir/export.js');
const { AppEvents, EventState } = await import('../js/events.js');
const { FHIR } = await import('../js/fhir/urls/fhir.js');
EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc });

const att = { contentType: 'image/png', url: 'logo.png', title: 'logo.png' };
const cycle = (item) => {
  importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [{ ...item, extension: [{ url: FHIR.itemMedia, valueAttachment: att }] }] });
  return buildFHIRObject().item[0];
};

describe('itemMedia round trip', () => {
  it.each([
    ['a question', { linkId: 'a', type: 'string', text: 'A' }],
    ['a display item', { linkId: 'd', type: 'display', text: 'D' }],
    ['a group', { linkId: 'g', type: 'group', text: 'G', item: [{ linkId: 'c', type: 'string', text: 'C' }] }],
  ])('is kept on %s', (_n, item) => {
    const out = cycle(item);
    expect(out.extension.filter((e) => e.url === FHIR.itemMedia).map((e) => e.valueAttachment)).toEqual([att]);
  });
});
