// A constraint message translated in FHIR (_valueString on `human`) survives import → export and is shown in the language chosen.
import { describe, it, expect, vi } from 'vitest';

globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
const _listeners = {};
globalThis.document = {
  dispatchEvent(e) { (_listeners[e.type] || []).forEach((fn) => fn(e)); },
  addEventListener(type, fn) { (_listeners[type] = _listeners[type] || []).push(fn); },
};
const questDoc = { tree: [], meta: {}, rawFhir: null, variables: [], contained: [], translations: {} };
vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));
vi.mock('../js/builder/index.js', () => ({ renderTree: vi.fn() }));

const { importFHIR } = await import('../js/fhir/import.js');
const { buildFHIRObject } = await import('../js/fhir/export.js');
const { FHIR } = await import('../js/fhir/urls/fhir.js');
const { AppEvents, EventState } = await import('../js/events.js');
EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc });

const tr = (lang, text) => ({ url: FHIR.translation, extension: [{ url: 'lang', valueCode: lang }, { url: 'content', valueString: text }] });
const rule = (key, human, translations = []) => ({ url: FHIR.constraint, extension: [
  { url: 'key', valueId: key }, { url: 'severity', valueCode: 'error' }, { url: 'expression', valueString: 'true' },
  { url: 'human', valueString: human, ...(translations.length ? { _valueString: { extension: translations } } : {}) },
] });
const cycle = (items) => { importFHIR({ resourceType: 'Questionnaire', status: 'draft', title: 't', item: items }); return buildFHIRObject(); };
const humanOf = (item, key) => item.extension.find((e) => e.url === FHIR.constraint && e.extension.find((x) => x.url === 'key').valueId === key).extension.find((x) => x.url === 'human');

describe('constraint message translations', () => {
  const items = [{ linkId: 'age', type: 'integer', text: 'Age', extension: [rule('c1', 'Too old', [tr('fr', 'Trop âgé'), tr('de', 'Zu alt')]), rule('c2', 'No translation')] }];
  it('are read into the language store, keyed by item and rule', () => {
    cycle(items);
    expect(questDoc.translations.fr.msgs).toEqual({ age__c1: 'Trop âgé' });
    expect(questDoc.translations.de.msgs).toEqual({ age__c1: 'Zu alt' });
    expect(questDoc.translations.fr.items).toEqual({});
  });
  it('are written back on the message they belong to, and only there', () => {
    const q = cycle(items);
    expect(humanOf(q.item[0], 'c1')._valueString.extension.map((e) => e.extension[1].valueString).sort()).toEqual(['Trop âgé', 'Zu alt']);
    expect(humanOf(q.item[0], 'c2')._valueString).toBeUndefined();
  });
  it('an edit of the stored text is exported', () => {
    cycle(items);
    questDoc.translations.fr.msgs.age__c1 = 'Âge dépassé';
    const q = buildFHIRObject();
    expect(humanOf(q.item[0], 'c1')._valueString.extension.find((e) => e.extension[0].valueCode === 'fr').extension[1].valueString).toBe('Âge dépassé');
  });
  it('a stored text of a rule that is gone is not written', () => {
    const q = cycle([{ linkId: 'age', type: 'integer', text: 'Age', extension: [rule('c1', 'Too old')] }]);
    expect(humanOf(q.item[0], 'c1')._valueString).toBeUndefined();
  });
});
