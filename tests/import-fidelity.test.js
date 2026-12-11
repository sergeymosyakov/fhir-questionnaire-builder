// Import/export fidelity regressions: group attributes, open-choice controls, R5 open answers, prototype-named languages.
import { describe, it, expect, vi } from 'vitest';

globalThis.CustomEvent = class CustomEvent {
  constructor(type, init) { this.type = type; this.detail = init?.detail; }
};
const _listeners = {};
globalThis.document = {
  dispatchEvent(e) { (_listeners[e.type] || []).forEach(fn => fn(e)); },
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

const U = 'http://hl7.org/fhir/StructureDefinition/';
const roundTrip = items => {
  importFHIR({ resourceType: 'Questionnaire', status: 'draft', title: 't', item: items });
  return buildFHIRObject();
};
const control = code => ({ url: U + 'questionnaire-itemControl', valueCodeableConcept: { coding: [{ code }] } });
const opt = [{ valueCoding: { code: 'a', display: 'A' } }];

describe('import fidelity', () => {
  it('group keeps readOnly and usageMode', () => {
    const out = roundTrip([{
      linkId: 'g', type: 'group', text: 'G', readOnly: true,
      extension: [{ url: FHIR.usageMode, valueCode: 'capture' }],
      item: [{ linkId: 'a', type: 'string', text: 'A' }],
    }]);
    expect(out.item[0].readOnly).toBe(true);
    expect(out.item[0].extension).toContainEqual({ url: FHIR.usageMode, valueCode: 'capture' });
  });

  it.each(['radio-button', 'check-box'])('open-choice with %s control stays open-choice', code => {
    const out = roundTrip([{ linkId: 'o', type: 'open-choice', text: 'O', extension: [control(code)], answerOption: opt }]);
    expect(out.item[0].type).toBe('open-choice');
  });

  it('choice with a radio control stays choice', () => {
    const out = roundTrip([{ linkId: 'c', type: 'choice', text: 'C', extension: [control('radio-button')], answerOption: opt }]);
    expect(out.item[0].type).toBe('choice');
  });

  it('R5 coding + optionsOrString imports as open-choice', () => {
    const out = roundTrip([{ linkId: 'r', type: 'coding', text: 'R', answerConstraint: 'optionsOrString', answerOption: opt }]);
    expect(out.item[0].type).toBe('open-choice');
  });

  it('item with a prototype-named linkId exports no phantom translation', () => {
    const ext = { url: U + 'translation', extension: [{ url: 'lang', valueCode: 'es' }, { url: 'content', valueString: 'Hola' }] };
    const out = roundTrip([
      { linkId: 'toString', type: 'string', text: 'T' },
      { linkId: 'ok', type: 'string', text: 'Q', _text: { extension: [ext] } },
    ]);
    expect(out.item[0]._text).toBeUndefined();
    expect(out.item[1]._text.extension.length).toBe(1);
  });

  it.each(['valueOf', 'toString', 'constructor'])('translation language "%s" does not break import', lang => {
    const ext = { url: U + 'translation', extension: [{ url: 'lang', valueCode: lang }, { url: 'content', valueString: 'X' }] };
    const out = roundTrip([{ linkId: 'q', type: 'string', text: 'Q', _text: { extension: [ext] } }]);
    expect(out.item[0].text).toBe('Q');
  });

  it('item modifierExtension survives a round trip', () => {
    const mod = [{ url: 'http://x/mod', valueBoolean: true }];
    const out = roundTrip([
      { linkId: 'a', type: 'string', text: 'A', modifierExtension: mod },
      { linkId: 'g', type: 'group', text: 'G', modifierExtension: mod, item: [{ linkId: 'b', type: 'string', text: 'B' }] },
    ]);
    expect(out.item[0].modifierExtension).toEqual(mod);
    expect(out.item[1].modifierExtension).toEqual(mod);
  });

  it('an item whose extension list holds a null is refused before the open form is destroyed', () => {
    importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'keep', type: 'string', text: 'K' }] });
    const ok = importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'a', type: 'string', extension: [null] }] });
    expect(ok).toBe(false);
    expect(questDoc.tree.map(n => n.id)).toEqual(['keep']);
    expect(importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'a', type: 'string', modifierExtension: [null] }] })).toBe(false);
  });

  it('an item with a non-list extension is refused before the open form is destroyed', () => {
    importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'keep', type: 'string', text: 'K' }] });
    const ok = importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'a', type: 'string', extension: { url: 'x' } }] });
    expect(ok).toBe(false);
    expect(questDoc.tree.map(n => n.id)).toEqual(['keep']);
  });

  it('a signatureRequired coding without system or display does not gain empty strings', () => {
    const out = roundTrip([{ linkId: 'a', type: 'string', text: 'A', extension: [{ url: FHIR.signatureRequired, valueCodeableConcept: { coding: [{ code: 'x' }] } }] }]);
    expect(out.item[0].extension.find(e => e.url === FHIR.signatureRequired).valueCodeableConcept.coding[0]).toEqual({ code: 'x' });
  });
});
