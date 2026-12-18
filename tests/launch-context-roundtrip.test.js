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

const lc = (name, types, extra = []) => ({
  url: FHIR.launchContext,
  extension: [{ url: 'name', valueCoding: name }, ...types.map(valueCode => ({ url: 'type', valueCode })), ...extra],
});
const cycle = (extension) => {
  importFHIR({ resourceType: 'Questionnaire', status: 'draft', extension, item: [] });
  return buildFHIRObject().extension.filter(e => e.url === FHIR.launchContext);
};

describe('launchContext round trip', () => {
  it('keeps every declared type, not only the first', () => {
    const [out] = cycle([lc({ system: FHIR.launchContextCS, code: 'patient' }, ['Patient', 'RelatedPerson'])]);
    expect(out.extension.filter(e => e.url === 'type').map(e => e.valueCode)).toEqual(['Patient', 'RelatedPerson']);
  });

  it("keeps the name's own coding system and display", () => {
    const name = { system: 'http://example.org/contexts', code: 'subject', display: 'The subject' };
    const [out] = cycle([lc(name, ['Patient'])]);
    expect(out.extension.find(e => e.url === 'name').valueCoding).toEqual(name);
  });

  it('a renamed context gets the standard coding system again', () => {
    importFHIR({ resourceType: 'Questionnaire', status: 'draft', extension: [lc({ system: 'http://example.org/c', code: 'old', display: 'Old' }, ['Patient'])], item: [] });
    questDoc.meta.launchContexts[0].name = 'renamed';
    const out = buildFHIRObject().extension.find(e => e.url === FHIR.launchContext);
    expect(out.extension.find(e => e.url === 'name').valueCoding).toEqual({ system: FHIR.launchContextCS, code: 'renamed' });
  });

  it('a plain one-type context is unchanged', () => {
    const [out] = cycle([lc({ system: FHIR.launchContextCS, code: 'user' }, ['Practitioner'], [{ url: 'description', valueString: 'who' }])]);
    expect(out.extension.map(e => e.url)).toEqual(['name', 'type', 'description']);
  });
});
