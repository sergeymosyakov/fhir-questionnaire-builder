// A questionnaire that throws while its nodes are built must leave the open form untouched.
import { describe, it, expect, vi } from 'vitest';

globalThis.CustomEvent = class CustomEvent { constructor(t, i) { this.type = t; this.detail = i?.detail; } };
const _listeners = {};
globalThis.document = {
  dispatchEvent(e) { (_listeners[e.type] || []).forEach(fn => fn(e)); },
  addEventListener(type, fn) { (_listeners[type] = _listeners[type] || []).push(fn); },
};
const questDoc = { tree: [], meta: { title: 'Open form' }, rawFhir: { marker: 1 }, variables: [], contained: [], translations: { en: { items: {} } } };
vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));
vi.mock('../js/builder/index.js', () => ({ renderTree: vi.fn() }));

const { importFHIR } = await import('../js/fhir/import.js');
const { AppEvents, EventState } = await import('../js/events.js');
EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc });
const notify = vi.fn();
document.addEventListener(AppEvents.NOTIFY_REQUESTED, e => { if (e.detail.type === 'error') notify(e.detail.message); });

const bad = {
  'enableWhen that is not a list': { linkId: 'a', type: 'string', enableWhen: 5 },
  'a null enableWhen entry': { linkId: 'a', type: 'string', enableWhen: [null] },
  'a null answerOption': { linkId: 'a', type: 'choice', answerOption: [null] },
  'a null initial entry': { linkId: 'a', type: 'string', initial: [null] },
  'a _text extension that is not a list': { linkId: 'a', type: 'string', _text: { extension: 5 } },
};

const badMeta = {
  'a launchContext whose extension is not a list': { extension: [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-launchContext', extension: 5 }] },
  'a launchContext with a null sub-extension': { extension: [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-launchContext', extension: [null] }] },
  'extension that is not a list': { extension: 5 },
  'a null extension entry': { extension: [null] },
  'a _title whose extension is not a list': { _title: { extension: 5 } },
};

describe('import of malformed questionnaire-level extensions', () => {
  it.each(Object.entries(badMeta))('%s: refused, the open form stays', (_name, extra) => {
    const sentinel = { id: 'keep', children: [], destroy: vi.fn() };
    questDoc.tree.length = 0;
    questDoc.tree.push(sentinel);
    notify.mockClear();
    const result = importFHIR({ resourceType: 'Questionnaire', status: 'draft', title: 'New', item: [], ...extra });
    expect(result).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(questDoc.tree).toEqual([sentinel]);
    expect(sentinel.destroy).not.toHaveBeenCalled();
    expect(questDoc.meta.title).toBe('Open form');
    expect(questDoc.rawFhir).toEqual({ marker: 1 });
  });
});

describe('import of content that throws while building', () => {
  it.each(Object.entries(bad))('%s: refused, the open form stays', (_name, item) => {
    const destroyed = vi.fn();
    const sentinel = { id: 'keep', children: [], destroy: destroyed };
    questDoc.tree.length = 0;
    questDoc.tree.push(sentinel);
    notify.mockClear();
    const result = importFHIR({ resourceType: 'Questionnaire', status: 'draft', title: 'New', item: [item] });
    expect(result).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(questDoc.tree).toEqual([sentinel]);
    expect(destroyed).not.toHaveBeenCalled();
    expect(questDoc.meta.title).toBe('Open form');
    expect(questDoc.rawFhir).toEqual({ marker: 1 });
    expect(questDoc.translations).toEqual({ en: { items: {} } });
  });

  it('a valid questionnaire still imports', () => {
    questDoc.tree.length = 0;
    const result = importFHIR({ resourceType: 'Questionnaire', status: 'draft', title: 'New', item: [{ linkId: 'a', type: 'string', text: 'A' }] });
    expect(result).toBe(true);
    expect(questDoc.tree).toHaveLength(1);
    expect(questDoc.meta.title).toBe('New');
  });
});
